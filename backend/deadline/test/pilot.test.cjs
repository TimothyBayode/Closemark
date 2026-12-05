const assert = require('node:assert/strict')
const { createPrivateKey, sign } = require('node:crypto')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { utils } = require('@anchor-lang/core')
const { getAssociatedTokenAddressSync } = require('@solana/spl-token')
const { Keypair, Transaction } = require('@solana/web3.js')
const { COLLATERAL, ONE_USDC, decodePosition } = require('../../../scripts/lib/deadline.cjs')
const { apiClient, runAcceptance, validateQuote } = require('../accept-devnet.cjs')
const { createAdmission } = require('../admission.cjs')
const { listenPilot, pilotAdmission } = require('../pilot.cjs')
const { loadApprovedSeries } = require('../series.cjs')
const { createDeadlineService } = require('../service.cjs')
const { openQuoteStore } = require('../store.cjs')
const { createApprovedConfig, createFixture, curveMarket } = require('./fixture.cjs')

function setup(t) {
  const fixture = createFixture()
  const config = createApprovedConfig({ maker: fixture.maker.publicKey, resolver: fixture.resolver.publicKey, time: fixture.state.time })
  const { binding } = loadApprovedSeries(config)
  const dir = mkdtempSync(join(tmpdir(), 'closemark-pilot-test-'))
  const path = join(dir, 'pilot.sqlite')
  let store = openQuoteStore(path, { binding })
  t.after(() => {
    store?.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const chain = { ...fixture.chain, kind: 'devnet-execution', readMarket: async pool => {
    const sample = await fixture.chain.readMarket(pool)
    const market = curveMarket(-0.35)
    return { ...sample, ...market, minReserveBaseUnits: BigInt(Math.floor(Math.min(market.yes, market.no))) }
  } }
  return { ...fixture, config, chain, path, binding, get store() { return store }, close() { store.close(); store = null } }
}

test('approved execution needs a matching maker, devnet port and exclusive database bound to those terms', t => {
  const pilot = setup(t)
  assert.throws(() => createDeadlineService({ ...pilot, store: undefined }), /verified devnet executor and a quote store/)
  assert.throws(() => createDeadlineService({ ...pilot, chain: { kind: 'devnet-readonly' } }), /verified devnet executor/)
  assert.throws(() => createDeadlineService({ ...pilot, maker: Keypair.generate() }), /not the approved maker/)
  assert.throws(() => openQuoteStore(':memory:', { binding: pilot.binding }), /must be persistent/)
  assert.throws(() => openQuoteStore(pilot.path, { binding: pilot.binding }), /database is locked/)

  pilot.close()
  assert.throws(() => openQuoteStore(pilot.path), /requires approved terms/)
  const config = structuredClone(pilot.config)
  config.schedule.cutoff--
  assert.throws(() => openQuoteStore(pilot.path, { binding: loadApprovedSeries(config).binding }), /different or unbound terms/)
  openQuoteStore(pilot.path, { binding: pilot.binding }).close()
})

test('the authenticated loopback pilot quotes and fills both sides with exact simulated transfers', async t => {
  const pilot = setup(t)
  const token = 'fake_pilot_token_used_for_local_testing_only'
  const server = await listenPilot(createDeadlineService(pilot), { token, port: 0 })
  t.after(() => new Promise(resolve => server.close(resolve)))
  assert.equal(server.address().address, '127.0.0.1')
  const base = `http://127.0.0.1:${server.address().port}/api/v1/deadline`
  async function call(path, payload, authorization = `Bearer ${token}`) {
    const body = payload === undefined ? undefined : JSON.stringify(payload)
    const response = await fetch(`${base}${path}`, { method: body === undefined ? 'GET' : 'POST',
      body, headers: { authorization, 'content-type': 'application/json' } })
    return { status: response.status, body: await response.json() }
  }
  const { seriesId } = pilot.config
  assert.equal((await call(`/series/${seriesId}`, undefined, '')).status, 401)
  assert.equal((await call('/quotes', { large: 'x'.repeat(4096) })).status, 400)
  const series = await call(`/series/${seriesId}`)
  assert.equal(series.body.state, 'open')
  assert.deepEqual(series.body.availableContracts, { long: '10', short: '10' })

  const trader = pilot.wallet()
  for (const side of ['long', 'short']) {
    const request = { seriesId, side, trader: String(trader.publicKey), quantity: '2' }
    const { status, body: quote } = await call('/quotes', request)
    assert.equal(status, 201, JSON.stringify(quote))
    const entry = BigInt(quote.entryYesPriceBaseUnits)
    const mark = BigInt(quote.referenceYesPriceBaseUnits)
    assert.ok(side === 'long' ? entry > mark : entry < mark)
    const traderBefore = pilot.balance(trader.publicKey)
    const makerBefore = pilot.balance(pilot.maker.publicKey)
    const tx = Transaction.from(Buffer.from(quote.transactionBase64, 'base64'))
    tx.partialSign(trader)
    const payload = { signedTransactionBase64: tx.serialize({ requireAllSignatures: false }).toString('base64') }
    const fillPath = `/quotes/${quote.quoteId}/fill`
    const fill = await call(fillPath, payload)
    assert.equal(fill.body.status, 'confirmed', JSON.stringify(fill))
    assert.equal(fill.body.positionAddress, quote.positionAddress)
    const position = decodePosition(pilot.state.positions.get(fill.body.positionAddress).data)
    assert.ok(position[side].equals(trader.publicKey))
    assert.ok(position.resolver.equals(pilot.resolver.publicKey))
    assert.equal(position.entry, entry)
    assert.equal(position.quantity, 2n)
    assert.equal(pilot.balance(position.vault), 2n * ONE_USDC)
    assert.equal(pilot.balance(trader.publicKey), traderBefore - BigInt(quote.traderCollateralBaseUnits))
    assert.equal(pilot.balance(pilot.maker.publicKey), makerBefore - BigInt(quote.makerCollateralBaseUnits))
    assert.deepEqual(await call(fillPath, payload), fill)
  }
  assert.equal(pilot.state.attempts.length, 2)
})

const ROOT = '/api/v1/deadline'
const origin = 'https://closemark.test'
const clientIp = '192.0.2.1'
const token = 'fake_pilot_token_used_for_local_testing_only'

async function publicServer(t, pilot, service = createDeadlineService(pilot), walletAllowlist) {
  const server = await listenPilot(service, { token, port: 0, admission: createAdmission({ origin, walletAllowlist, now: pilot.now }) })
  t.after(() => new Promise(resolve => server.close(resolve)))
  const endpoint = `http://127.0.0.1:${server.address().port}`
  const proxyFetch = (url, options) => fetch(`${endpoint}${new URL(url).pathname}`, { ...options, headers: { origin,
    'x-closemark-proxy-token': token, 'x-closemark-client-ip': clientIp, ...options.headers } })
  async function call(path, payload, headers) {
    const response = await proxyFetch(`${origin}${ROOT}${path}`, { method: payload === undefined ? 'GET' : 'POST',
      body: JSON.stringify(payload), headers })
    return { status: response.status, body: await response.json() }
  }
  return { endpoint, proxyFetch, call }
}

function signMessage(messageBase64, wallet, suffix = '') {
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), wallet.secretKey.slice(0, 32)]),
    type: 'pkcs8', format: 'der' })
  return sign(null, Buffer.concat([Buffer.from(messageBase64, 'base64'), Buffer.from(suffix)]), key).toString('base64')
}

test('public quotes require a proved wallet and a trusted proxy; fills cannot be read or made by another wallet', async t => {
  const pilot = setup(t)
  const { endpoint, proxyFetch, call } = await publicServer(t, pilot)
  const trader = pilot.wallet()
  const other = pilot.wallet()
  const series = `/series/${pilot.config.seriesId}`
  const quoteRequest = { seriesId: pilot.config.seriesId, side: 'long', trader: String(trader.publicKey), quantity: '1' }
  const direct = await fetch(`${endpoint}${ROOT}${series}`, { headers: { authorization: `Bearer ${token}`, 'x-closemark-client-ip': clientIp } })
  assert.equal(direct.status, 401)
  await direct.arrayBuffer()
  assert.equal((await call(series, undefined, { 'x-closemark-client-ip': '192.0.2.1, 192.0.2.2' })).body.error.code, 'PROXY_REQUIRED')
  assert.equal((await call(series, undefined, { origin: 'https://elsewhere.test' })).body.error.code, 'ORIGIN_NOT_ALLOWED')
  assert.equal((await call(series)).status, 200)
  assert.equal((await call('/quotes', quoteRequest)).body.error.code, 'WALLET_AUTH_REQUIRED')

  const challenge = await call('/auth/challenge', { trader: quoteRequest.trader })
  assert.equal(challenge.status, 201)
  const { challengeId, messageBase64 } = challenge.body
  const message = Buffer.from(messageBase64, 'base64').toString('utf8')
  assert.ok(message.includes(`Origin: ${origin}\nWallet: ${quoteRequest.trader}\nChain: solana:devnet`))
  assert.ok(message.includes(challengeId))
  for (const signatureBase64 of [signMessage(messageBase64, other), signMessage(messageBase64, trader, 'unapproved')]) {
    assert.equal((await call('/auth/session', { challengeId, signatureBase64 })).body.error.code, 'INVALID_WALLET_PROOF')
  }
  const proof = { challengeId, signatureBase64: signMessage(messageBase64, trader) }
  const session = await call('/auth/session', proof)
  assert.equal(session.status, 201)
  assert.equal((await call('/auth/session', proof)).body.error.code, 'CHALLENGE_EXPIRED')
  const auth = { authorization: `Bearer ${session.body.token}` }
  assert.equal((await call('/quotes', { ...quoteRequest, trader: String(other.publicKey) }, auth)).body.error.code, 'WALLET_MISMATCH')

  const wrong = apiClient({ origin, fetcher: proxyFetch, now: pilot.now })
  await wrong.login(other)
  const right = await call('/quotes', quoteRequest, auth)
  assert.equal(right.status, 201, JSON.stringify(right.body))
  const tx = Transaction.from(Buffer.from(right.body.transactionBase64, 'base64'))
  tx.partialSign(trader)
  const payload = { signedTransactionBase64: tx.serialize({ requireAllSignatures: false }).toString('base64') }
  const fillPath = `/quotes/${right.body.quoteId}/fill`
  await assert.rejects(wrong.call(fillPath, payload), /404 QUOTE_NOT_FOUND/)
  assert.equal(pilot.state.attempts.length, 0)
  assert.equal((await call(fillPath, payload, auth)).body.status, 'confirmed')
  await assert.rejects(wrong.call(fillPath), /404 FILL_NOT_FOUND/)
  assert.equal((await call(fillPath, undefined, auth)).body.status, 'confirmed')
  assert.equal((await call(fillPath)).body.error.code, 'WALLET_AUTH_REQUIRED')

  pilot.state.time = session.body.expiresAt
  assert.equal((await call(fillPath, undefined, auth)).body.error.code, 'WALLET_AUTH_REQUIRED')
})

test('public wallet and trusted-IP quote limits reject before the maker checks funding', async t => {
  const pilot = setup(t)
  let quoteCalls = 0
  const { call } = await publicServer(t, pilot, { quote: async () => ({ requestNumber: ++quoteCalls }) })
  const wallets = [pilot.wallet(), pilot.wallet(), pilot.wallet()]
  async function walletAuth(wallet) {
    const { body: challenge } = await call('/auth/challenge', { trader: String(wallet.publicKey) })
    const { body } = await call('/auth/session', { challengeId: challenge.challengeId, signatureBase64: signMessage(challenge.messageBase64, wallet) })
    return { authorization: `Bearer ${body.token}` }
  }
  const [a, b, c] = await Promise.all(wallets.map(walletAuth))
  for (const [i, headers] of [[0, a], [1, b]]) {
    for (let count = 0; count < 4; count++) assert.equal((await call('/quotes', { trader: String(wallets[i].publicKey) }, headers)).status, 201)
  }
  const cRequest = { trader: String(wallets[2].publicKey) }
  assert.equal((await call('/quotes', cRequest, c)).status, 429, 'IP quota spans wallets')
  const newIp = { 'x-closemark-client-ip': '192.0.2.2' }
  assert.equal((await call('/quotes', { trader: String(wallets[0].publicKey) }, { ...a, ...newIp })).status, 429, 'Wallet quota spans IPs')
  assert.equal((await call('/quotes', cRequest, { ...c, ...newIp })).status, 201)
  assert.equal(quoteCalls, 9)

  const challenge = await call('/auth/challenge', cRequest)
  pilot.state.time = challenge.body.expiresAt
  const expired = await call('/auth/session', { challengeId: challenge.body.challengeId, signatureBase64: signMessage(challenge.body.messageBase64, wallets[2]) })
  assert.equal(expired.body.error.code, 'CHALLENGE_EXPIRED')
  assert.equal((await call('/quotes', cRequest, c)).status, 201, 'Rate limits reset in the next minute')
})

test('pilot wallet mode requires explicit admission scope; only authorized wallets can request fills or prepare payout transactions', async t => {
  const pilot = setup(t)
  const tester = pilot.wallet()
  const observer = pilot.wallet()
  const wallet = String(tester.publicKey)
  const outsider = String(observer.publicKey)
  assert.throws(() => pilotAdmission({ origin }), /Choose --allow-wallet/)
  assert.throws(() => pilotAdmission({ origin, wallets: [wallet], publicWallets: true }), /not both/)
  assert.throws(() => pilotAdmission({ wallets: [wallet] }), /require --public-origin/)
  assert.throws(() => pilotAdmission({ origin, wallets: ['not-a-public-wallet'] }), /valid public wallet/)
  assert.ok(pilotAdmission({ origin, wallets: [wallet] }))
  assert.ok(pilotAdmission({ origin, publicWallets: true }))

  const { call } = await publicServer(t, pilot, undefined, [wallet])
  assert.equal((await call('/auth/challenge', { trader: outsider })).body.error.code, 'WALLET_NOT_ALLOWED')
  const { body: challenge } = await call('/auth/challenge', { trader: wallet })
  const { body: session } = await call('/auth/session', { challengeId: challenge.challengeId, signatureBase64: signMessage(challenge.messageBase64, tester) })
  const auth = { authorization: `Bearer ${session.token}` }
  const quote = await call('/quotes', { seriesId: pilot.config.seriesId, trader: wallet, side: 'long', quantity: '1' }, auth)
  assert.equal(quote.status, 201)
  const path = `/positions/${quote.body.positionAddress}/refund-transaction`
  assert.equal((await call(path, { wallet })).body.error.code, 'WALLET_AUTH_REQUIRED')
  assert.equal((await call(path, { wallet: outsider }, auth)).body.error.code, 'WALLET_MISMATCH')
  assert.equal((await call(path, { wallet }, auth)).body.error.code, 'POSITION_NOT_FOUND')
  assert.equal(pilot.state.attempts.length, 0)
})

test('one-sided acceptance refuses invalid scope before using the API', async () => {
  await assert.rejects(runAcceptance({ side: 'invalid' }), /Choose --side/)
})

async function exerciseAcceptance(t, side) {
  const pilot = setup(t)
  const terms = loadApprovedSeries(pilot.config)
  const trader = pilot.wallet()
  const { proxyFetch } = await publicServer(t, pilot)
  const receipts = new Map()
  const send = pilot.chain.send
  pilot.chain.send = async bytes => {
    const tx = Transaction.from(bytes)
    const [, long, short, , , vault] = tx.instructions.at(-1).keys.map(key => key.pubkey)
    const keys = tx.compileMessage().accountKeys
    const tokenBalances = includeVault => [long, short, ...(includeVault ? [vault] : [])].map(wallet => {
      const ata = wallet.equals(vault) ? vault : getAssociatedTokenAddressSync(COLLATERAL, wallet)
      return { accountIndex: keys.findIndex(key => key.equals(ata)), mint: String(COLLATERAL), uiTokenAmount: { amount: String(pilot.balance(wallet)) } }
    })
    const preTokenBalances = tokenBalances(false)
    await send(bytes)
    const signatures = tx.signatures.map(item => utils.bytes.bs58.encode(item.signature))
    receipts.set(signatures[0], { slot: pilot.state.slot, transaction: { signatures, message: { accountKeys: keys.map(pubkey => ({ pubkey })) } },
      meta: { err: null, preTokenBalances, postTokenBalances: tokenBalances(true) } })
  }
  const connection = {
    getParsedTransaction: async (signature, options) => {
      assert.equal(options.commitment, 'finalized')
      return receipts.get(signature)
    },
    getAccountInfoAndContext: async (position, options) => {
      assert.equal(options.commitment, 'finalized')
      assert.equal(options.minContextSlot, pilot.state.slot)
      return { context: { slot: pilot.state.slot }, value: pilot.state.positions.get(String(position)) }
    },
  }
  let lostResponse = false
  const fetcher = async (url, options) => {
    const response = await proxyFetch(url, options)
    if (!lostResponse && url.endsWith('/fill') && options.method === 'POST') {
      assert.equal(response.status, 200)
      await response.arrayBuffer()
      lostResponse = true
      throw new TypeError('Lost response after a simulated open')
    }
    return response
  }
  const api = apiClient({ origin, fetcher, now: pilot.now })
  const result = await runAcceptance({ terms, trader, api, chain: pilot.chain, connection, side, now: pilot.now, progress: () => {} })
  assert.ok(lostResponse)
  const sides = side === 'both' ? ['long', 'short'] : [side]
  assert.deepEqual(result.fills.map(item => item.side), sides)
  assert.equal(pilot.state.attempts.length, sides.length, 'POST replays return the same fill without another send')
  assert.equal(new Set(result.fills.map(fill => fill.positionAddress)).size, sides.length)
  for (const fill of result.fills) {
    assert.ok(receipts.has(fill.transactionSignature))
    assert.equal(fill.vaultCreditBaseUnits, String(ONE_USDC))
    assert.equal(BigInt(fill.traderDebitBaseUnits) + BigInt(fill.makerDebitBaseUnits), ONE_USDC)
  }

  const quote = await api.call('/quotes', { seriesId: pilot.config.seriesId, side: 'long', trader: String(trader.publicKey), quantity: '1' })
  const altered = Transaction.from(Buffer.from(quote.transactionBase64, 'base64'))
  altered.instructions.at(-1).data.writeBigUInt64LE(123n, 10)
  quote.transactionBase64 = altered.serialize({ requireAllSignatures: false }).toString('base64')
  const { positionRent } = await pilot.chain.getRent()
  assert.throws(() => validateQuote(quote, { terms, trader: trader.publicKey, side: 'long', positionRent, now: pilot.now() }), /different from the approved escrow open/)
  assert.equal(pilot.state.attempts.length, sides.length)
}

test('acceptance through the wallet API verifies both finalized receipts and a lost-response replay', t => exerciseAcceptance(t, 'both'))
test('Short-only acceptance does not open a Long', t => exerciseAcceptance(t, 'short'))
