const assert = require('node:assert/strict')
const { test } = require('node:test')
const { Transaction } = require('@solana/web3.js')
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
