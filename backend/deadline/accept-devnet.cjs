const { createPrivateKey, sign } = require('node:crypto')
const { readFile, realpath, stat } = require('node:fs/promises')
const { join, sep } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { parseArgs } = require('node:util')
const { utils } = require('@anchor-lang/core')
const { PACKET_DATA_SIZE, Transaction } = require('@solana/web3.js')
const { COLLATERAL, ONE_USDC } = require('../../scripts/lib/deadline.cjs')
const { explorer, loadKeypair, readReceipt, tokenBalances, tokenBalancesAt } = require('../../scripts/lib/devnet.cjs')
const { publicOrigin, challengeMessage } = require('./admission.cjs')
const { defaultConnection, createDevnetReader, DevnetReadError } = require('./devnet-chain.cjs')
const { address, isSecond, loadApprovedSeries, uint, walletAddress } = require('./series.cjs')
const { createOpenTransaction, matchesPosition } = require('./transactions.cjs')

const ROOT = '/api/v1/deadline'
const seconds = () => Math.floor(Date.now() / 1000)
const ED25519_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex')
const code = value => typeof value === 'string' && /^[A-Z_]{1,40}$/.test(value) ? value : 'UNKNOWN_ERROR'
const validSide = side => ['long', 'short', 'both'].includes(side)

class AcceptanceError extends Error {}
class ApiError extends AcceptanceError {
  constructor(status, reason) {
    super(`Deadline API returned ${status} ${code(reason)}`)
    this.status = status
  }
}

function apiClient({ origin, pilotToken, fetcher = fetch, now = seconds }) {
  let token = pilotToken
  async function call(path, payload) {
    const method = payload === undefined ? 'GET' : 'POST'
    const headers = { 'content-type': 'application/json' }
    if (token) headers.authorization = `Bearer ${token}`
    const response = await fetcher(`${origin}${ROOT}${path}`, { method, headers, body: JSON.stringify(payload),
      redirect: 'error', signal: AbortSignal.timeout(12_000) })
    const body = await response.json().catch(() => null)
    if (!response.ok) throw new ApiError(response.status, body?.error?.code)
    if (!body || typeof body !== 'object') throw new AcceptanceError('Unexpected deadline API response')
    return body
  }

  async function login(signer) {
    if (pilotToken) return
    const trader = signer.publicKey.toBase58()
    const challenge = await call('/auth/challenge', { trader })
    if (challenge.trader !== trader || typeof challenge.challengeId !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(challenge.challengeId)
        || !isSecond(challenge.expiresAt) || challenge.expiresAt <= now() || challenge.expiresAt > now() + 120) {
      throw new AcceptanceError('Unexpected wallet challenge')
    }
    const message = challengeMessage({ ...challenge, origin })
    if (challenge.messageBase64 !== message.toString('base64')) throw new AcceptanceError('Refusing to sign a different login message')
    const key = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8, signer.secretKey.slice(0, 32)]), type: 'pkcs8', format: 'der' })
    const session = await call('/auth/session', { challengeId: challenge.challengeId, signatureBase64: sign(null, message, key).toString('base64') })
    if (session.trader !== trader || typeof session.token !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(session.token)) {
      throw new AcceptanceError('Unexpected wallet session')
    }
    token = session.token
  }
  return { call, login }
}

function validateSeries(series, { config, makerKey, resolver }) {
  if (series.seriesId !== config.seriesId || series.cluster !== 'devnet' || series.state !== 'open'
      || series.escrowProgram !== config.escrowProgram || series.referencePool !== config.reference.pool
      || series.collateralMint !== config.collateral.mint || series.collateralDecimals !== 6
      || series.maker !== String(makerKey) || series.feePayer !== String(makerKey) || series.resolver !== String(resolver)
      || !Object.entries(config.schedule).every(([key, value]) => series.schedule?.[key] === value)) {
    throw new AcceptanceError('API series is not open or differs from approved devnet terms')
  }
}

function validateQuote(quote, { terms, trader, side, positionRent, now }) {
  const { config, program, reference, resolver, makerKey } = terms
  const position = walletAddress(quote.positionAddress)
  const entry = uint(quote.entryYesPriceBaseUnits, ONE_USDC - 1n)
  const traderCost = side === 'long' ? entry : entry && ONE_USDC - entry
  if (!position || !entry || typeof quote.quoteId !== 'string' || !/^[a-f0-9-]{36}$/.test(quote.quoteId) || quote.seriesId !== config.seriesId
      || quote.trader !== String(trader) || quote.side !== side || quote.quantity !== '1'
      || !isSecond(quote.expiresAt) || quote.expiresAt <= now || quote.expiresAt >= config.schedule.cutoff
      || !isSecond(quote.lastValidBlockHeight)
      || quote.traderCollateralBaseUnits !== String(traderCost) || quote.makerCollateralBaseUnits !== String(ONE_USDC - traderCost)
      || typeof quote.transactionBase64 !== 'string' || quote.transactionBase64.length > 4 * Math.ceil(PACKET_DATA_SIZE / 3)) {
    throw new AcceptanceError('Quote terms do not match the one-contract devnet request')
  }
  let tx
  try { tx = Transaction.from(Buffer.from(quote.transactionBase64, 'base64')) } catch {
    throw new AcceptanceError('Refusing to sign an invalid transaction')
  }
  if (!address(tx.recentBlockhash) || !tx.signatures.every(item => item.signature === null)
      || [trader, makerKey, resolver].some(wallet => position.equals(wallet))) {
    throw new AcceptanceError('Unexpected blockhash or accounts in the unsigned quote')
  }

  const expected = createOpenTransaction({ program, reference, resolver, maker: makerKey, trader, side, quantity: 1n,
    entry, schedule: config.schedule, position, positionRent,
    latest: { blockhash: tx.recentBlockhash, lastValidBlockHeight: quote.lastValidBlockHeight } })
  if (!expected.tx.serializeMessage().equals(tx.serializeMessage())) {
    throw new AcceptanceError('Refusing to sign a transaction different from the approved escrow open')
  }
  const expectedPosition = Object.fromEntries(Object.entries({ ...expected.terms, vault: expected.vault }).map(([key, value]) => [key, String(value)]))
  return { tx, position, vault: expected.vault, expectedPosition, traderCost }
}

function checkFill(fill, quote, signature) {
  const next = fill.transactionSignature
  if (fill.quoteId !== quote.quoteId || fill.positionAddress !== quote.positionAddress
      || !['pending', 'confirmed', 'failed'].includes(fill.status) || (signature && next !== signature)
      || typeof next !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(next) || utils.bytes.bs58.decode(next).length !== 64) {
    throw new AcceptanceError('Fill does not match the submitted quote or transaction signature')
  }
  if (fill.status === 'failed') throw new AcceptanceError(`Fill failed: ${code(fill.error?.code)}`)
  return fill
}

async function verifyReceipt({ connection, signature, terms, trader, opened }) {
  const receipt = await readReceipt(connection, signature, { commitment: 'finalized' })
  const { context, value } = await connection.getAccountInfoAndContext(opened.position, { commitment: 'finalized', minContextSlot: receipt.slot })
  if (context.slot < receipt.slot || !matchesPosition(value, terms.program, opened.expectedPosition)) {
    throw new AcceptanceError('Finalized escrow position does not match the quoted terms')
  }
  const traderSignature = opened.tx.signatures.find(item => item.publicKey.equals(trader))?.signature
  if (receipt.transaction.signatures[0] !== signature || !receipt.transaction.message.accountKeys[0]?.pubkey.equals(terms.makerKey)
      || !traderSignature || !receipt.transaction.signatures.includes(utils.bytes.bs58.encode(traderSignature))) {
    throw new AcceptanceError('Finalized receipt does not identify the original trader signature and maker fee payer')
  }
  const traderTokens = tokenBalances(receipt, COLLATERAL, trader)
  const makerTokens = tokenBalances(receipt, COLLATERAL, terms.makerKey)
  const vaultTokens = tokenBalancesAt(receipt, COLLATERAL, opened.vault, true)
  const makerDebit = ONE_USDC - opened.traderCost
  if (traderTokens.before - traderTokens.after !== opened.traderCost || makerTokens.before - makerTokens.after !== makerDebit
      || vaultTokens.after - vaultTokens.before !== ONE_USDC) {
    throw new AcceptanceError('Finalized receipt does not contain the expected trader, maker and vault collateral changes')
  }
  return { traderDebitBaseUnits: String(opened.traderCost), makerDebitBaseUnits: String(makerDebit), vaultCreditBaseUnits: String(ONE_USDC) }
}

async function runAcceptance({ terms, trader, api, chain, connection, side: scope = 'both', now = seconds, pause = delay, progress = console.error }) {
  if (!validSide(scope)) throw new AcceptanceError('Choose --side long, short or both')
  if ([terms.makerKey, terms.resolver].some(key => trader.publicKey.equals(key))) {
    throw new AcceptanceError('Use a funded trader distinct from the maker and resolver')
  }
  const { config } = terms
  validateSeries(await api.call(`/series/${config.seriesId}`), terms)
  await api.login(trader)
  const { positionRent } = await chain.getRent()
  const results = []
  for (const side of (scope === 'both' ? ['long', 'short'] : [scope])) {
    const quote = await api.call('/quotes', { seriesId: config.seriesId, side, trader: String(trader.publicKey), quantity: '1' })
    const opened = validateQuote(quote, { terms, trader: trader.publicKey, side, positionRent, now: now() })
    if (results.some(result => result.quoteId === quote.quoteId || result.positionAddress === quote.positionAddress)) {
      throw new AcceptanceError('API reused a quote ID or position address for a different side')
    }
    if (!await chain.isBlockhashValid(opened.tx.recentBlockhash) || now() >= quote.expiresAt) {
      throw new AcceptanceError('The quote is no longer signable on devnet')
    }
    opened.tx.partialSign(trader)
    const payload = { signedTransactionBase64: opened.tx.serialize({ requireAllSignatures: false }).toString('base64') }
    const path = `/quotes/${quote.quoteId}/fill`
    progress(`${side}: submitting quote ${quote.quoteId} for ${explorer('address', quote.positionAddress)}`)
    let reply
    try { reply = await api.call(path, payload) } catch (error) {
      if (error instanceof ApiError && error.status < 500) throw error
      // A lost response is ambiguous. Retry only the same ID and signed bytes.
      reply = await api.call(path, payload)
    }
    let fill = checkFill(reply, quote)
    const { transactionSignature: signature } = fill
    progress(`${side}: ${explorer('tx', signature)}`)
    const deadline = now() + 120
    while (fill.status === 'pending' && now() < deadline) {
      await pause(2500)
      let status
      try { status = await api.call(path) } catch (error) {
        if (error instanceof ApiError && error.status !== 429 && error.status < 500) throw error
        continue
      }
      fill = checkFill(status, quote, signature)
    }
    if (fill.status !== 'confirmed') throw new AcceptanceError('Fill is still pending. Check the printed receipt; do not request a replacement quote.')

    const collateral = await verifyReceipt({ connection, signature, terms, trader: trader.publicKey, opened })
    const replay = checkFill(await api.call(path, payload), quote, signature)
    if (replay.status !== 'confirmed') throw new AcceptanceError('Replay did not return the original confirmed fill')
    results.push({ side, quoteId: quote.quoteId, positionAddress: quote.positionAddress, transactionSignature: signature,
      positionUrl: explorer('address', quote.positionAddress), transactionUrl: explorer('tx', signature), ...collateral })
  }
  return { seriesId: config.seriesId, cluster: 'devnet', quantityPerSide: '1', fills: results }
}

const usage = `Usage: npm run deadline:devnet:accept -- --submit --api <HTTPS app origin> --terms <approved.json> --trader-keypair <devnet.json> [--side long|short|both]
Opens one contract per selected side and checks finalized devnet receipts. Default: both, Long then Short.
For a local trusted pilot, instead use --local-pilot --api http://127.0.0.1:8787 with CLOSEMARK_DEADLINE_PILOT_TOKEN.
Run the read-only deadline:devnet:check first. The trader signs in public mode and signs each open; this command does not settle or refund.`

async function main() {
  const { values } = parseArgs({ options: { submit: { type: 'boolean' }, api: { type: 'string' }, terms: { type: 'string' },
    'trader-keypair': { type: 'string' }, 'local-pilot': { type: 'boolean' }, side: { type: 'string', default: 'both' }, help: { type: 'boolean', short: 'h' } } })
  if (values.help) return console.log(usage)
  if (!values.submit || !values.api || !values.terms || !values['trader-keypair']) {
    throw new AcceptanceError('Explicit --submit, --api, --terms and --trader-keypair are required; see --help')
  }
  if (!validSide(values.side)) throw new AcceptanceError('Choose --side long, short or both')
  let origin, pilotToken
  try {
    if (values['local-pilot']) {
      const url = new URL(values.api)
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.pathname !== '/' || url.search || url.hash
          || url.username || url.password) throw new Error()
      origin = url.origin
      pilotToken = process.env.CLOSEMARK_DEADLINE_PILOT_TOKEN
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(pilotToken ?? '')) throw new Error()
    } else origin = publicOrigin(values.api)
  } catch {
    throw new AcceptanceError('Use an HTTPS app origin, or an authenticated 127.0.0.1 URL with --local-pilot')
  }
  const terms = loadApprovedSeries(JSON.parse(await readFile(values.terms, 'utf8')))
  const connection = defaultConnection()
  const chain = await createDevnetReader({ config: terms.config, connection })
  const path = await realpath(values['trader-keypair'])
  const root = await realpath(join(__dirname, '../..'))
  const file = await stat(path)
  if (path.startsWith(root + sep) || !file.isFile() || (file.mode & 0o077)) {
    throw new AcceptanceError('Use a private devnet trader keypair outside the repo (mode 600)')
  }
  const trader = await loadKeypair(path)
  const result = await runAcceptance({ terms, trader, api: apiClient({ origin, pilotToken }), chain, connection, side: values.side })
  console.log(JSON.stringify(result, null, 2))
}

if (require.main === module) {
  main().catch(error => {
    const safe = error instanceof AcceptanceError || error instanceof DevnetReadError || error.message === 'The RPC is not a Solana devnet endpoint'
    console.error(`Devnet acceptance incomplete: ${safe ? error.message : 'Check the local files, API and devnet RPC. If a fill was attempted, inspect its printed position before rerunning.'}`)
    process.exitCode = 1
  })
}

module.exports = { apiClient, runAcceptance, validateQuote, verifyReceipt }
