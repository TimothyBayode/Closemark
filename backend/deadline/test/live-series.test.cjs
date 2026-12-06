const assert = require('node:assert/strict')
const { test } = require('node:test')
const { ComputeBudgetProgram, Transaction } = require('@solana/web3.js')
const draft = require('../fed-series.devnet.draft.json')
const { createDevnetExecutor, createLiveDevnetExecutor } = require('../devnet-chain.cjs')
const { createDeadlineHandler } = require('../http.cjs')
const { readCandidate } = require('../readiness.cjs')
const { createDeadlineService } = require('../service.cjs')
const { openQuoteStore } = require('../store.cjs')
const { createFixture } = require('./fixture.cjs')

const live = require('../fed-series.devnet.live.json')

/** Turns the offline fixture into the live series shape, keeping its chain. */
function liveSetup({ reservationCap = '10000000' } = {}) {
  const fixture = createFixture()
  const config = structuredClone(draft)
  config.status = 'live'
  config.resolver = fixture.resolver.publicKey.toBase58()
  config.schedule = { cutoff: fixture.state.time + 120, start: fixture.state.time + 125,
    end: fixture.state.time + 425, refundAfter: fixture.state.time + 515 }
  config.execution = {
    ...config.execution,
    maker: fixture.maker.publicKey.toBase58(),
    maxReservedMakerCollateralBaseUnits: reservationCap,
    pricingPolicy: { kind: 'predict-fee-aware', makerBufferBaseUnits: '5000', maxReferenceAgeSeconds: 40 },
  }
  const chain = { ...fixture.chain, kind: 'devnet' }
  const store = openQuoteStore(':memory:')
  const service = createDeadlineService({ config, maker: fixture.maker, chain, store, now: fixture.now })
  return { ...fixture, config, chain, store, service }
}

const fillPath = quote => `/quotes/${quote.quoteId}/fill`
const unsigned = quote => Transaction.from(Buffer.from(quote.transactionBase64, 'base64'))
function approve(quote, trader) {
  const tx = unsigned(quote)
  tx.partialSign(trader)
  return { signedTransactionBase64: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64') }
}

test('the live terms file keeps the pinned devnet identity and is accepted by the preflight reader', () => {
  const terms = readCandidate(live)
  assert.equal(terms.config.status, 'live')
  assert.equal(terms.reference.toBase58(), draft.reference.pool)
})

test('the existing live mount and wallet pilot cannot exchange terms or enable pilot CORS', async () => {
  await assert.rejects(createLiveDevnetExecutor({ config: { ...live, status: 'approved' }, connection: {} }), /requires live terms/)
  await assert.rejects(createDevnetExecutor({ config: live, connection: {} }), /locally approved series/)
  assert.throws(() => createDeadlineHandler({}, { admission: {}, allowOrigin: '*' }), /same-origin mount/)
})

test('a live series needs a writable devnet chain, and the maker key must match the terms', () => {
  const { chain, config, maker, store } = liveSetup()
  assert.throws(() => createDeadlineService({ config, maker, chain: { ...chain, kind: 'devnet-readonly' }, store }),
    /writable devnet connection/)
  const stranger = createFixture().maker
  assert.throws(() => createDeadlineService({ config, maker: stranger, chain, store }), /maker wallet/)
})

test('a live quote prices both sides from the confirmed mark plus the maker buffer', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const view = await app.service.getSeries(app.config.seriesId)
  assert.equal(view.state, 'open')
  assert.equal(view.maker, app.maker.publicKey.toBase58())
  assert.equal(view.referenceYesPriceBaseUnits, '590000')
  assert.deepEqual(view.schedule, app.config.schedule)
  assert.deepEqual(view.availableContracts, { long: '10', short: '10' })

  const done = []
  for (const [side, entry, traderCost, makerCost] of [['long', '595000', 5_950_000n, 4_050_000n], ['short', '585000', 4_150_000n, 5_850_000n]]) {
    const trader = app.wallet()
    const quote = await app.service.quote({ seriesId: app.config.seriesId, trader: trader.publicKey.toBase58(), side, quantity: '10' })
    assert.equal(quote.referenceYesPriceBaseUnits, '590000')
    assert.equal(quote.entryYesPriceBaseUnits, entry)
    assert.equal(quote.traderCollateralBaseUnits, String(traderCost))
    assert.equal(quote.makerCollateralBaseUnits, String(makerCost))
    const fill = await app.service.fill(quote.quoteId, approve(quote, trader))
    assert.equal(fill.status, 'confirmed')
    assert.equal(app.balance(trader.publicKey), 100_000_000n - traderCost)
    done.push(fill)
  }
  assert.equal(done.length, 2)
  assert.equal(app.state.attempts.length, 2)
})

test('compute-budget instructions added by the wallet still fill the quoted terms', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const trader = app.wallet()
  const quote = await app.service.quote({ seriesId: app.config.seriesId, trader: trader.publicKey.toBase58(), side: 'short', quantity: '1' })

  const tx = unsigned(quote)
  // Phantom adds a CU limit and a CU price while signing.
  tx.instructions = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000 }),
    ...tx.instructions,
  ]
  tx.partialSign(trader)
  const fill = await app.service.fill(quote.quoteId, {
    signedTransactionBase64: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'),
  })

  assert.equal(fill.status, 'confirmed')
  assert.equal(fill.quoteId, quote.quoteId)
  assert.equal(app.state.attempts.length, 1)
})

test('the positions route lists what a wallet actually holds, and only for that wallet', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const trader = app.wallet()
  const other = app.wallet()
  const quote = await app.service.quote({ seriesId: app.config.seriesId, trader: trader.publicKey.toBase58(), side: 'long', quantity: '2' })
  const fill = await app.service.fill(quote.quoteId, approve(quote, trader))
  assert.equal(fill.status, 'confirmed')

  const handler = createDeadlineHandler(app.service)
  const read = async query => {
    const response = await handler(new Request(`http://offline.test/api/v1/deadline/positions?${query}`))
    return { status: response.status, body: await response.json() }
  }
  const listed = await read(`trader=${trader.publicKey.toBase58()}&seriesId=${app.config.seriesId}`)
  assert.equal(listed.status, 200)
  assert.equal(listed.body.positions.length, 1)
  const [position] = listed.body.positions
  assert.equal(position.positionAddress, quote.positionAddress)
  assert.equal(position.side, 'long')
  assert.equal(position.quantity, '2')
  assert.equal(position.entryYesPriceBaseUnits, quote.entryYesPriceBaseUnits)
  assert.equal(position.traderCollateralBaseUnits, quote.traderCollateralBaseUnits)
  assert.equal(position.makerCollateralBaseUnits, quote.makerCollateralBaseUnits)
  assert.equal(position.transactionSignature, fill.transactionSignature)
  assert.equal(position.openedAt, app.state.time, 'the quote time is recorded when the quote is issued')
  assert.equal(position.settlement, null)
  assert.deepEqual(position.claim, { claimable: false, payoutBaseUnits: null, claimed: false, claimSignature: null })
  assert.deepEqual(position.refund, { eligible: false, refunded: false, refundSignature: null })

  const stranger = await read(`trader=${other.publicKey.toBase58()}&seriesId=${app.config.seriesId}`)
  assert.equal(stranger.status, 200)
  assert.deepEqual(stranger.body.positions, [])
  assert.equal((await read(`trader=${trader.publicKey.toBase58()}&seriesId=other-series`)).status, 404)
  assert.equal((await read('trader=not-a-wallet')).status, 400)

  // The chain decides: an address the escrow program does not hold is not listed.
  app.state.positions.delete(quote.positionAddress)
  assert.deepEqual((await read(`trader=${trader.publicKey.toBase58()}&seriesId=${app.config.seriesId}`)).body.positions, [])
})

test('a settled position lists its mark, evidence link and claimable payout', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const trader = app.wallet()
  const quote = await app.service.quote({ seriesId: app.config.seriesId, trader: trader.publicKey.toBase58(), side: 'long', quantity: '1' })
  await app.service.fill(quote.quoteId, approve(quote, trader))

  const stored = app.state.positions.get(quote.positionAddress)
  const data = Buffer.from(stored.data)
  data[1] = 2
  data.writeBigUInt64LE(520_000n, 212)
  data.fill(7, 220, 252)
  app.state.positions.set(quote.positionAddress, { ...stored, data })

  const { positions: [position] } = await app.service.listPositions({ trader: trader.publicKey.toBase58(), seriesId: app.config.seriesId })
  assert.equal(position.settlement.markBaseUnits, '520000')
  assert.equal(position.settlement.observationHash, '07'.repeat(32))
  assert.equal(position.settlement.settledAt, null)
  assert.equal(position.settlement.transactionSignature, null)
  assert.equal(position.settlement.evidenceUrl, `/api/v1/deadline/positions/${quote.positionAddress}/evidence`)
  assert.equal(position.claim.claimable, true)
  assert.equal(position.claim.payoutBaseUnits, String(1n * 520_000n))
})

test('an edited live quote never reaches the maker, and a draft still refuses quotes', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const trader = app.wallet()
  const quote = await app.service.quote({ seriesId: app.config.seriesId, trader: trader.publicKey.toBase58(), side: 'long', quantity: '1' })
  const altered = unsigned(quote)
  altered.instructions.at(-1).data.writeBigUInt64LE(500_000n, 10)
  altered.partialSign(trader)
  await assert.rejects(
    app.service.fill(quote.quoteId, { signedTransactionBase64: altered.serialize({ requireAllSignatures: false }).toString('base64') }),
    error => error.code === 'QUOTE_MISMATCH')

  const draftStore = openQuoteStore(':memory:')
  t.after(() => draftStore.close())
  const draftService = createDeadlineService({ config: draft, store: draftStore })
  await assert.rejects(draftService.quote({ seriesId: draft.seriesId, trader: trader.publicKey.toBase58(), side: 'long', quantity: '1' }),
    error => error.code === 'SERIES_NOT_OPEN')
})

test('the HTTP handler answers CORS preflight and exposes the live series when configured', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const handler = createDeadlineHandler(app.service, { allowOrigin: 'http://localhost:5173' })
  const preflight = await handler(new Request(`http://offline.test/api/v1/deadline/series/${app.config.seriesId}`, { method: 'OPTIONS' }))
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:5173')

  const response = await handler(new Request(`http://offline.test/api/v1/deadline/series/${app.config.seriesId}`))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:5173')
  assert.equal((await response.json()).state, 'open')
})

test('a live quote cannot exceed the reservation cap or the maker balance', async t => {
  const app = liveSetup({ reservationCap: '1000000' })
  t.after(() => app.store.close())
  const view = await app.service.getSeries(app.config.seriesId)
  assert.deepEqual(view.availableContracts, { long: '2', short: '1' })
  const trader = app.wallet()
  await assert.rejects(app.service.quote({ seriesId: app.config.seriesId, trader: trader.publicKey.toBase58(), side: 'long', quantity: '10' }),
    error => error.code === 'MAKER_CAPACITY')
})

/** Opens one confirmed position and returns the trader that can close it. */
async function openPosition(app, side = 'long', quantity = '2') {
  const trader = app.wallet()
  const quote = await app.service.quote({ seriesId: app.config.seriesId, trader: trader.publicKey.toBase58(), side, quantity })
  const fill = await app.service.fill(quote.quoteId, approve(quote, trader))
  assert.equal(fill.status, 'confirmed')
  return { trader, quote, fill }
}

const closeRequest = (app, trader, positionAddress) => ({
  seriesId: app.config.seriesId, trader: trader.publicKey.toBase58(), positionAddress,
})

test('a live trader closes a long at the bid and both sides are paid, even after a lost response', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const { trader, quote } = await openPosition(app, 'long', '2')
  assert.equal(quote.entryYesPriceBaseUnits, '595000')

  const close = await app.service.closeQuote(closeRequest(app, trader, quote.positionAddress))
  assert.equal(close.side, 'long')
  // A long exits at the price a new short would enter: mark minus the buffer.
  assert.equal(close.closeYesPriceBaseUnits, '585000')
  assert.equal(close.payoutBaseUnits, String(2n * 585_000n))
  assert.equal(close.positionAddress, quote.positionAddress)

  const traderBefore = app.balance(trader.publicKey)
  const makerBefore = app.balance(app.maker.publicKey)
  const signed = approve(close, trader)
  app.state.sendMode = 'drop-after'
  app.state.inspectDown = true
  const pending = await app.service.closeFill(close.quoteId, signed)
  assert.equal(pending.status, 'pending')
  app.state.inspectDown = false
  const fill = await app.service.getCloseFill(close.quoteId)
  assert.equal(fill.status, 'confirmed')
  assert.equal(fill.transactionSignature, pending.transactionSignature)
  assert.equal(app.balance(trader.publicKey) - traderBefore, 1_170_000n)
  assert.equal(app.balance(app.maker.publicKey) - makerBefore, 830_000n)

  const stored = app.state.positions.get(quote.positionAddress)
  assert.equal(stored.data[1], 4)
  assert.equal(stored.data.readBigUInt64LE(212), 585_000n)

  const { positions } = await app.service.listPositions({ trader: trader.publicKey.toBase58(), seriesId: app.config.seriesId })
  assert.equal(positions.length, 1, 'the close must not be listed as a second position')
  const [position] = positions
  assert.equal(position.status, 'closed')
  assert.equal(position.closable, false)
  assert.equal(position.settlement, null)
  assert.deepEqual(position.close, { priceBaseUnits: '585000', transactionSignature: fill.transactionSignature })
  assert.equal(position.claim.claimable, false)
  assert.equal(position.claim.claimed, true)
  assert.equal(position.claim.payoutBaseUnits, String(2n * 585_000n))
  assert.deepEqual(position.refund, { eligible: false, refunded: false, refundSignature: null })

  // Re-posting the same signed close is idempotent and never rebroadcasts.
  const attempts = app.state.attempts.length
  const replay = await app.service.closeFill(close.quoteId, signed)
  assert.equal(replay.status, 'confirmed')
  assert.equal(app.state.attempts.length, attempts)
  await assert.rejects(app.service.closeQuote(closeRequest(app, trader, quote.positionAddress)),
    error => error.code === 'POSITION_NOT_OPEN')
})

test('a short closes at the ask and the mark is bound to the trader and the quote', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const { trader, quote } = await openPosition(app, 'short', '1')
  app.state.time = app.config.schedule.start
  const series = await app.service.getSeries(app.config.seriesId)
  assert.equal(series.state, 'closed', 'entries are closed while early exits are still available')
  assert.equal(series.referenceYesPriceBaseUnits, '590000')
  const close = await app.service.closeQuote(closeRequest(app, trader, quote.positionAddress))
  assert.equal(close.closeYesPriceBaseUnits, '595000')
  assert.equal(close.payoutBaseUnits, '405000')

  const altered = unsigned(close)
  altered.instructions[0].data.writeBigUInt64LE(500_000n, 1)
  altered.partialSign(trader)
  await assert.rejects(
    app.service.closeFill(close.quoteId, { signedTransactionBase64: altered.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64') }),
    error => error.code === 'QUOTE_MISMATCH')

  const stranger = app.wallet()
  await assert.rejects(app.service.closeQuote(closeRequest(app, stranger, quote.positionAddress)),
    error => error.code === 'POSITION_WALLET_MISMATCH')

  // The quote is firm for its TTL only.
  app.state.time = close.expiresAt + 1
  await assert.rejects(app.service.closeFill(close.quoteId, approve(close, trader)),
    error => error.code === 'QUOTE_EXPIRED')

  app.state.time = app.config.schedule.end
  await assert.rejects(app.service.closeQuote(closeRequest(app, trader, quote.positionAddress)),
    error => error.code === 'CLOSE_NOT_OPEN')
})

test('a pending close cannot be replaced before finality, and expires even though its position exists', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const { trader, quote } = await openPosition(app)
  const request = closeRequest(app, trader, quote.positionAddress)
  const first = await app.service.closeQuote(request)
  const competing = await app.service.closeQuote(request)
  app.state.sendMode = 'drop-before'
  const signed = approve(first, trader)
  assert.equal((await app.service.closeFill(first.quoteId, signed)).status, 'pending')
  await assert.rejects(app.service.closeFill(competing.quoteId, approve(competing, trader)), { code: 'CLOSE_PENDING' })
  assert.equal((await app.service.closeFill(first.quoteId, signed)).status, 'pending')
  assert.equal(app.state.attempts.at(-1), app.state.attempts.at(-2), 'retry reuses the same signed transaction')

  app.state.height = first.lastValidBlockHeight + 1
  const expired = await app.service.getCloseFill(first.quoteId)
  assert.equal(expired.status, 'failed')
  assert.equal(expired.error.code, 'BLOCKHASH_EXPIRED')
  assert.equal((await app.service.getPosition(quote.positionAddress)).status, 'open')
})

test('wallet compute-budget differences do not let a close spend beyond the maker fee budget', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const { trader, quote } = await openPosition(app, 'short')
  const close = await app.service.closeQuote(closeRequest(app, trader, quote.positionAddress))
  const tx = unsigned(close)
  tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000 }))
  tx.partialSign(trader)
  const signed = { signedTransactionBase64: tx.serialize({ requireAllSignatures: false }).toString('base64') }

  const getFee = app.chain.getFee
  app.chain.getFee = async () => 1_000_000n
  await assert.rejects(app.service.closeFill(close.quoteId, signed), { code: 'CLOSE_FEE_TOO_HIGH' })
  assert.equal(app.state.attempts.length, 1, 'only the opening fill was broadcast')
  app.chain.getFee = getFee
  assert.equal((await app.service.closeFill(close.quoteId, signed)).status, 'confirmed')
})

test('the service refuses to quote a close the deployed program cannot execute', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  app.state.supportsClose = false
  const { trader, quote } = await openPosition(app, 'long', '1')
  await assert.rejects(app.service.closeQuote(closeRequest(app, trader, quote.positionAddress)),
    error => error.code === 'CLOSE_UNAVAILABLE')
  assert.equal(app.store.all().filter(record => record.kind === 'close').length, 0)
  assert.equal(app.state.attempts.length, 1, 'only the open was ever broadcast')
})

test('the HTTP handler serves the close quote and its fill', async t => {
  const app = liveSetup()
  t.after(() => app.store.close())
  const handler = createDeadlineHandler(app.service)
  const post = (path, body) => handler(new Request(`http://offline.test/api/v1/deadline${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }))
  const { trader, quote } = await openPosition(app, 'long', '1')

  const response = await post('/close-quotes', { ...closeRequest(app, trader, quote.positionAddress) })
  assert.equal(response.status, 201)
  const close = await response.json()
  const filled = await post(`/close-quotes/${close.quoteId}/fill`, approve(close, trader))
  assert.equal(filled.status, 200)
  assert.equal((await filled.json()).status, 'confirmed')
})
