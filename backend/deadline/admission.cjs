const { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } = require('node:crypto')
const { isIP } = require('node:net')
const { DeadlineError } = require('./errors.cjs')
const { walletAddress } = require('./series.cjs')

const CHALLENGE_TTL = 90
const SESSION_TTL = 600
const MAX_CHALLENGES = 1024
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex')
const SESSION = /^Bearer ([1-9A-HJ-NP-Za-km-z]{32,44}\.[1-9][0-9]{0,15})\.([a-zA-Z0-9_-]{43})$/
const invalid = () => new DeadlineError(400, 'INVALID_REQUEST', 'Expected a trader wallet, or a challenge ID and a base64 message signature')
const rateLimited = () => new DeadlineError(429, 'RATE_LIMITED', 'Too many deadline API requests; try again shortly')
const authRequired = () => new DeadlineError(401, 'WALLET_AUTH_REQUIRED', 'Sign in with the trader wallet')

function publicOrigin(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError('Expected a public HTTPS origin without a path or credentials')
  }
  return url.origin
}

function challengeMessage({ origin, trader, challengeId, expiresAt }) {
  return Buffer.from([
    'Closemark devnet wallet sign-in',
    `Origin: ${origin}`,
    `Wallet: ${trader}`,
    'Chain: solana:devnet',
    `Nonce: ${challengeId}`,
    `Expires: ${new Date(expiresAt * 1000).toISOString()}`,
    'Sign in to request deadline futures quotes. This does not authorize a transaction.',
  ].join('\n'))
}

function windowLimit(now, max) {
  let epoch
  const counts = new Map()
  return key => {
    const minute = Math.floor(now() / 60)
    if (minute !== epoch) {
      counts.clear()
      epoch = minute
    }
    const count = counts.get(key) ?? 0
    if (count >= max || (count === 0 && counts.size >= 2048)) throw rateLimited()
    counts.set(key, count + 1)
  }
}

function createAdmission({ origin: url, walletAllowlist, now = () => Math.floor(Date.now() / 1000) }) {
  const origin = publicOrigin(url)
  let allowed
  if (walletAllowlist !== undefined) {
    if (!Array.isArray(walletAllowlist) || !walletAllowlist.length || walletAllowlist.some(value => !walletAddress(value))) {
      throw new TypeError('Expected a nonempty allowlist of devnet wallet public addresses')
    }
    allowed = new Set(walletAllowlist)
  }
  const challenges = new Map()
  const secret = randomBytes(32)
  const mac = body => createHmac('sha256', secret).update(body).digest('base64url')
  const requestLimit = windowLimit(now, 90)
  const authLimit = windowLimit(now, 12)
  const ipQuoteLimit = windowLimit(now, 8)
  const walletQuoteLimit = windowLimit(now, 4)

  function requireAllowed(trader) {
    if (allowed && !allowed.has(trader)) throw new DeadlineError(403, 'WALLET_NOT_ALLOWED', 'This wallet is not authorized for the pilot')
  }

  function checkRequest(request, clientIp) {
    // Only the authenticated proxy adapter supplies the client IP.
    if (!isIP(clientIp)) throw new DeadlineError(403, 'PROXY_REQUIRED', 'The public route requires a trusted proxy')
    const source = request.headers.get('origin')
    if (source !== null && source !== origin) throw new DeadlineError(403, 'ORIGIN_NOT_ALLOWED', 'Use the Closemark origin')
    requestLimit(clientIp)
  }

  function challenge({ trader }, clientIp) {
    authLimit(clientIp)
    const wallet = walletAddress(trader)
    if (!wallet) throw invalid()
    requireAllowed(trader)
    const at = now()
    for (const [id, pending] of challenges) if (pending.expiresAt <= at) challenges.delete(id)
    if (challenges.size >= MAX_CHALLENGES) throw rateLimited()

    const challengeId = randomBytes(24).toString('base64url')
    const expiresAt = at + CHALLENGE_TTL
    const message = challengeMessage({ origin, trader: wallet.toBase58(), challengeId, expiresAt })
    challenges.set(challengeId, { wallet, message, expiresAt })
    return { challengeId, trader, messageBase64: message.toString('base64'), expiresAt }
  }

  function session({ challengeId, signatureBase64 }, clientIp) {
    authLimit(clientIp)
    if (typeof challengeId !== 'string' || !/^[a-zA-Z0-9_-]{32}$/.test(challengeId)
        || typeof signatureBase64 !== 'string' || signatureBase64.length !== 88) throw invalid()
    const signature = Buffer.from(signatureBase64, 'base64')
    if (signature.length !== 64 || signature.toString('base64') !== signatureBase64) throw invalid()

    const pending = challenges.get(challengeId)
    const at = now()
    if (!pending || pending.expiresAt <= at) throw new DeadlineError(409, 'CHALLENGE_EXPIRED', 'Request a new wallet challenge')
    requireAllowed(pending.wallet.toBase58())
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI, pending.wallet.toBuffer()]), type: 'spki', format: 'der' })
    if (!verify(null, pending.message, key, signature)) {
      throw new DeadlineError(403, 'INVALID_WALLET_PROOF', 'The quoted wallet must sign the exact challenge message')
    }
    challenges.delete(challengeId)

    const trader = pending.wallet.toBase58()
    const expiresAt = at + SESSION_TTL
    const body = `${trader}.${expiresAt}`
    return { trader, token: `${body}.${mac(body)}`, expiresAt }
  }

  function wallet(request) {
    const match = SESSION.exec(request.headers.get('authorization') ?? '')
    if (!match) throw authRequired()
    const [, body, signature] = match
    const [trader, expiry] = body.split('.')
    if (Number(expiry) <= now() || !timingSafeEqual(Buffer.from(signature), Buffer.from(mac(body)))) throw authRequired()
    requireAllowed(trader)
    return trader
  }

  function checkQuote(trader, requestTrader, clientIp) {
    if (trader !== requestTrader) throw new DeadlineError(403, 'WALLET_MISMATCH', 'Request the quote with the signed-in wallet')
    ipQuoteLimit(clientIp)
    walletQuoteLimit(trader)
  }

  return { checkRequest, challenge, session, wallet, checkQuote }
}

module.exports = { createAdmission, publicOrigin, challengeMessage }
