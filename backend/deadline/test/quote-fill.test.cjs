const assert = require('node:assert/strict')
const { createPrivateKey, sign } = require('node:crypto')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { SystemProgram, Transaction } = require('@solana/web3.js')
const { decodePosition, vaultAccounts } = require('../../../scripts/lib/deadline.cjs')
const draft = require('../fed-series.devnet.draft.json')
const { createDeadlineHandler } = require('../http.cjs')
const { createDeadlineService } = require('../service.cjs')
const { openQuoteStore } = require('../store.cjs')
const { createFixture } = require('./fixture.cjs')

function client(options) {
  const handler = createDeadlineHandler(createDeadlineService(options))
  return async (path, body) => {
    const request = new Request(`http://offline.test/api/v1/deadline${path}`, body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
    })
    const response = await handler(request)
    return { status: response.status, body: await response.json() }
  }
}

function setup(t, fixture = createFixture(), storePath = ':memory:') {
  const store = openQuoteStore(storePath)
  const call = client({ ...fixture, store })
  let closed = false
  function close() {
    if (!closed) store.close()
    closed = true
  }
  t.after(close)
  const quote = (trader, side = 'long', quantity = '10') => call('/quotes', {
    seriesId: fixture.config.seriesId, trader: trader.publicKey.toBase58(), side, quantity,
  })
  const series = () => call(`/series/${fixture.config.seriesId}`)
  return { ...fixture, call, quote, series, close, store }
}

const fillPath = quote => `/quotes/${quote.quoteId}/fill`
const unsigned = quote => Transaction.from(Buffer.from(quote.transactionBase64, 'base64'))
const partial = tx => ({ signedTransactionBase64: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64') })
function approve(quote, trader) {
  const tx = unsigned(quote)
  tx.partialSign(trader)
  return partial(tx)
}

async function issued(result) {
  const { status, body } = await result
  assert.equal(status, 201, JSON.stringify(body))
  return body
}

async function rejected(result, status, code) {
  const response = await result
  assert.equal(response.status, status, JSON.stringify(response.body))
  assert.equal(response.body.error?.code, code)
}

test('the checked-in draft exposes zero size and cannot issue quotes', async () => {
  const call = client({ config: draft })
  const { status, body } = await call(`/series/${draft.seriesId}`)
  assert.equal(status, 200)
  assert.equal(body.state, 'draft')
  assert.equal(body.schedule, null)
  assert.deepEqual(body.availableContracts, { long: '0', short: '0' })
  await rejected(call('/quotes', { seriesId: draft.seriesId }), 409, 'SERIES_NOT_OPEN')
  assert.throws(() => createDeadlineService({ config: { ...draft, status: 'approved' } }), /pilot terms are incomplete/i)
})

test('a wallet signs once to open a long and a short with exact simulated deposits', async t => {
  const app = setup(t)
  const trader = app.wallet()
  for (const [side, entry, traderCost, makerCost] of [['long', '600000', 6_000_000n, 4_000_000n], ['short', '580000', 4_200_000n, 5_800_000n]]) {
    const view = await app.series()
    assert.equal(view.body.state, 'open')
    assert.equal(view.body.availableContracts[side], '10')
    const quote = await issued(app.quote(trader, side))
    assert.equal(quote.entryYesPriceBaseUnits, entry)
    assert.equal(quote.referenceYesPriceBaseUnits, '590000')
    assert.equal(quote.traderCollateralBaseUnits, String(traderCost))
    assert.equal(quote.makerCollateralBaseUnits, String(makerCost))
    assert.equal(quote.expiresAt, app.state.time + 30)
    const tx = unsigned(quote)
    assert.equal(tx.signatures.length, 3)
    assert.ok(tx.signatures.every(item => item.signature === null))
    assert.ok(tx.feePayer.equals(app.maker.publicKey))
    await rejected(app.call(fillPath(quote)), 404, 'FILL_NOT_FOUND')

    const traderBefore = app.balance(trader.publicKey)
    const makerBefore = app.balance(app.maker.publicKey)
    const { status, body: fill } = await app.call(fillPath(quote), approve(quote, trader))
    assert.equal(status, 200, JSON.stringify(fill))
    assert.equal(fill.status, 'confirmed')
    assert.equal(fill.positionAddress, quote.positionAddress)
    assert.match(fill.transactionSignature, /^[1-9A-HJ-NP-Za-km-z]{64,88}$/)
    assert.deepEqual((await app.call(fillPath(quote))).body, fill)
    const position = decodePosition(app.state.positions.get(fill.positionAddress).data)
    assert.ok(position[side].equals(trader.publicKey))
    assert.ok(position[side === 'long' ? 'short' : 'long'].equals(app.maker.publicKey))
    assert.ok(position.resolver.equals(app.resolver.publicKey))
    assert.equal(position.quantity, 10n)
    assert.equal(position.entry, BigInt(entry))
    assert.equal(app.balance(trader.publicKey), traderBefore - traderCost)
    assert.equal(app.balance(app.maker.publicKey), makerBefore - makerCost)
    assert.equal(app.balance(position.vault), 10_000_000n)
  }
  assert.equal(app.state.positions.size, 2)
  assert.equal(app.state.attempts.length, 2)
  assert.ok(app.state.fundingSlots.includes(2), 'Released reservations require a balance read at or after confirmation')
})

test('message edits, missing signatures, and signatures from other wallets never reach the maker', async t => {
  const app = setup(t)
  const trader = app.wallet()
  const wrong = app.wallet()
  const quote = await issued(app.quote(trader))
  const altered = unsigned(quote)
  altered.instructions.at(-1).data.writeBigUInt64LE(500_000n, 10)
  altered.partialSign(trader)
  await rejected(app.call(fillPath(quote), partial(altered)), 409, 'QUOTE_MISMATCH')
  await rejected(app.call(fillPath(quote), partial(unsigned(quote))), 403, 'INVALID_TRADER_SIGNATURE')

  const unowned = unsigned(quote)
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), wrong.secretKey.slice(0, 32)]),
    format: 'der', type: 'pkcs8' })
  unowned.addSignature(trader.publicKey, sign(null, unowned.serializeMessage(), key))
  await rejected(app.call(fillPath(quote), partial(unowned)), 403, 'INVALID_TRADER_SIGNATURE')
  assert.equal(app.store.get(quote.quoteId).status, 'quoted')
  assert.equal(app.state.attempts.length, 0)
})

test('TTL, blockhash validity, and the entry cutoff are enforced before co-signing', async t => {
  for (const expiry of ['ttl', 'blockhash', 'cutoff']) {
    const app = setup(t)
    const trader = app.wallet()
    if (expiry === 'cutoff') app.state.time = app.config.schedule.cutoff - 2
    const quote = await issued(app.quote(trader))
    if (expiry === 'ttl') app.state.time = quote.expiresAt
    if (expiry === 'blockhash') app.state.height = quote.lastValidBlockHeight + 1
    if (expiry === 'cutoff') {
      assert.equal(quote.expiresAt, app.config.schedule.cutoff - 1)
      app.state.time = app.config.schedule.cutoff
      await rejected(app.quote(app.wallet()), 409, 'SERIES_NOT_OPEN')
    }
    await rejected(app.call(fillPath(quote), approve(quote, trader)), 409, 'QUOTE_EXPIRED')
    assert.equal(app.store.get(quote.quoteId).status, 'quoted')
    assert.equal(app.state.attempts.length, 0)
  }
})

test('concurrent quotes cannot overbook maker collateral or fees and rent', async t => {
  for (const budget of ['collateral', 'lamports']) {
    const app = setup(t, createFixture({ reservationCap: budget === 'collateral' ? '6000000' : '10000000' }))
    if (budget === 'lamports') app.state.makerLamports = 8_000_000n
    const first = app.wallet()
    const replies = await Promise.all([app.quote(first), app.quote(app.wallet())])
    assert.deepEqual(replies.map(item => item.status), [201, 409])
    assert.equal(replies[1].body.error.code, 'MAKER_CAPACITY')
    await rejected(app.quote(first), 429, 'RATE_LIMITED')
    app.state.time = replies[0].body.expiresAt
    await issued(app.quote(app.wallet())) // Unsubmitted, expired offers release their reservation.
  }
})

test('funding is rechecked for both sides after wallet approval', async t => {
  for (const side of ['maker', 'trader']) {
    const app = setup(t)
    const trader = app.wallet()
    const quote = await issued(app.quote(trader))
    app.state.balances.set(String(side === 'maker' ? app.maker.publicKey : trader.publicKey), 0n)
    await rejected(app.call(fillPath(quote), approve(quote, trader)), 409, side === 'maker' ? 'MAKER_CAPACITY' : 'TRADER_UNFUNDED')
    assert.equal(app.state.attempts.length, 0)
  }
})

test('quotes and pending bytes survive restarts, and retry uses only the same transaction', async t => {
  const path = mkdtempSync(join(tmpdir(), 'closemark-quote-test-'))
  const file = join(path, 'quotes.sqlite')
  const fixture = createFixture()
  const issuing = setup(t, fixture, file)
  let first, restarted
  t.after(() => {
    issuing.close()
    first?.close()
    restarted?.close()
    rmSync(path, { recursive: true, force: true })
  })
  const trader = issuing.wallet()
  const quote = await issued(issuing.quote(trader))
  const signed = approve(quote, trader)
  issuing.close()
  first = setup(t, fixture, file)
  let beforeSend
  first.state.beforeSend = () => { beforeSend = first.store.get(quote.quoteId) }
  first.state.sendMode = 'drop-before'
  const initial = await first.call(fillPath(quote), signed)
  assert.equal(initial.status, 202)
  assert.equal(beforeSend.status, 'pending')
  assert.equal(beforeSend.signedBase64, first.state.attempts[0])
  assert.equal(beforeSend.transactionSignature, initial.body.transactionSignature)

  first.close()
  restarted = setup(t, fixture, file)
  first.state.beforeSend = null
  first.state.sendMode = 'confirm'
  assert.equal((await restarted.call(fillPath(quote))).body.status, 'pending')
  assert.equal(first.state.attempts.length, 1, 'Polling does not broadcast')
  const [fill, replay] = await Promise.all([restarted.call(fillPath(quote), signed), restarted.call(fillPath(quote), signed)])
  assert.equal(fill.body.status, 'confirmed')
  assert.deepEqual(fill, replay)
  assert.equal(fill.body.positionAddress, quote.positionAddress)
  assert.equal(fill.body.transactionSignature, initial.body.transactionSignature)
  assert.deepEqual(first.state.attempts, [beforeSend.signedBase64, beforeSend.signedBase64])
  assert.equal(first.state.positions.size, 1)
})

test('a timeout after landing confirms without resending; an unexpected account stays pending', async t => {
  const app = setup(t)
  const trader = app.wallet()
  const quote = await issued(app.quote(trader))
  const signed = approve(quote, trader)
  app.state.sendMode = 'drop-after'
  app.state.inspectDown = true
  const initial = await app.call(fillPath(quote), signed)
  assert.equal(initial.status, 202)
  app.state.inspectDown = false

  const account = app.state.positions.get(quote.positionAddress)
  const position = decodePosition(account.data)
  const program = account.owner
  const keys = unsigned(quote).instructions.at(-1).keys
  assert.ok(vaultAccounts(program, keys[0].pubkey).vault.equals(position.vault))
  const correct = Buffer.from(account.data)
  account.data.writeBigUInt64LE(position.entry + 1n, 172)
  assert.equal((await app.call(fillPath(quote), signed)).body.status, 'pending')
  account.data = correct
  assert.equal((await app.call(fillPath(quote), signed)).body.status, 'confirmed')
  assert.equal(app.state.attempts.length, 1)
  assert.equal(app.state.positions.size, 1)
})

test('unknown fills stay reserved through quote expiry until blockhash expiry rules out landing', async t => {
  const app = setup(t, createFixture({ reservationCap: '6000000' }))
  const trader = app.wallet()
  const quote = await issued(app.quote(trader))
  const signed = approve(quote, trader)
  app.state.sendMode = 'drop-before'
  assert.equal((await app.call(fillPath(quote), signed)).status, 202)
  app.state.time = quote.expiresAt
  assert.equal((await app.call(fillPath(quote), signed)).body.status, 'pending')
  await rejected(app.quote(app.wallet()), 409, 'MAKER_CAPACITY')
  app.state.height = quote.lastValidBlockHeight + 1
  const { body } = await app.call(fillPath(quote))
  assert.equal(body.status, 'failed')
  assert.equal(body.error.code, 'BLOCKHASH_EXPIRED')
  assert.deepEqual((await app.call(fillPath(quote), signed)).body, body)
  assert.equal(app.state.attempts.length, 1)
  assert.equal(app.state.positions.size, 0)
})

test('a retry holds its reservation and does not rebroadcast if maker funds have gone down', async t => {
  const app = setup(t)
  const trader = app.wallet()
  const quote = await issued(app.quote(trader))
  const signed = approve(quote, trader)
  app.state.sendMode = 'drop-before'
  assert.equal((await app.call(fillPath(quote), signed)).status, 202)
  app.state.balances.set(String(app.maker.publicKey), 0n)
  app.state.sendMode = 'confirm'
  assert.equal((await app.call(fillPath(quote), signed)).status, 202)
  assert.equal(app.state.attempts.length, 1)
  assert.equal(app.store.get(quote.quoteId).status, 'pending')
})

test('a foreign account does not permit rebroadcast or keep a reservation after finalized expiry', async t => {
  const app = setup(t, createFixture({ reservationCap: '4000000' }))
  const trader = app.wallet()
  const quote = await issued(app.quote(trader))
  const signed = approve(quote, trader)
  app.state.sendMode = 'drop-before'
  assert.equal((await app.call(fillPath(quote), signed)).status, 202)
  app.state.positions.set(quote.positionAddress, { owner: SystemProgram.programId, data: Buffer.alloc(0) })
  assert.equal((await app.call(fillPath(quote), signed)).status, 202)
  assert.equal(app.state.attempts.length, 1)

  app.state.height = quote.lastValidBlockHeight + 1
  const { body } = await app.call(fillPath(quote))
  assert.equal(body.status, 'failed')
  assert.equal(body.error.code, 'BLOCKHASH_EXPIRED')
  await issued(app.quote(app.wallet()))
})

test('the next series view recovers an abandoned landed fill after restart without resending', async t => {
  const path = mkdtempSync(join(tmpdir(), 'closemark-recovery-test-'))
  const file = join(path, 'quotes.sqlite')
  const fixture = createFixture({ reservationCap: '4000000' })
  const first = setup(t, fixture, file)
  let restarted
  t.after(() => {
    first.close()
    restarted?.close()
    rmSync(path, { recursive: true, force: true })
  })
  const trader = first.wallet()
  const quote = await issued(first.quote(trader))
  fixture.state.sendMode = 'drop-after'
  fixture.state.inspectDown = true
  const pending = await first.call(fillPath(quote), approve(quote, trader))
  assert.equal(pending.status, 202)
  assert.equal((await first.series()).body.availableContracts.long, '0')
  first.close()

  restarted = setup(t, fixture, file)
  fixture.state.inspectDown = false
  assert.equal(restarted.store.get(quote.quoteId).status, 'pending')
  const view = await restarted.series()
  assert.equal(view.status, 200)
  assert.equal(view.body.availableContracts.long, '10')
  const recovered = restarted.store.get(quote.quoteId)
  assert.equal(recovered.status, 'confirmed')
  assert.equal(recovered.transactionSignature, pending.body.transactionSignature)
  assert.equal(recovered.checkedAtSlot, fixture.state.slot)
  assert.equal(fixture.state.fundingSlots.at(-1), recovered.checkedAtSlot)

  const next = await issued(restarted.quote(restarted.wallet()))
  assert.notEqual(next.positionAddress, quote.positionAddress)
  assert.equal(fixture.state.attempts.length, 1)
  assert.equal(fixture.state.positions.size, 1)
})

test('a new quote reuses abandoned capacity only after finalized expiry rules out landing', async t => {
  const app = setup(t, createFixture({ reservationCap: '4000000' }))
  const trader = app.wallet()
  const nextTrader = app.wallet()
  const quote = await issued(app.quote(trader))
  app.state.sendMode = 'drop-before'
  assert.equal((await app.call(fillPath(quote), approve(quote, trader))).status, 202)

  app.state.time = quote.expiresAt
  app.state.height = quote.lastValidBlockHeight
  await rejected(app.quote(nextTrader), 409, 'MAKER_CAPACITY')
  assert.equal(app.store.get(quote.quoteId).status, 'pending')

  app.state.time += 5
  app.state.height++
  app.state.slot++
  await issued(app.quote(nextTrader))
  const recovered = app.store.get(quote.quoteId)
  assert.equal(recovered.status, 'failed')
  assert.equal(recovered.error.code, 'BLOCKHASH_EXPIRED')
  assert.equal(app.state.fundingSlots.at(-1), app.state.slot)
  assert.equal(app.state.attempts.length, 1)
  assert.equal(app.state.positions.size, 0)
})

test('request-triggered recovery is rate limited and rotates past unresolved submissions', async t => {
  const app = setup(t)
  const submissions = []
  for (let index = 0; index < 6; index++) {
    const trader = app.wallet()
    const quote = await issued(app.quote(trader, 'long', '1'))
    submissions.push({ quote, signed: approve(quote, trader) })
  }
  app.state.sendMode = 'drop-before'
  const signatures = []
  for (const { quote, signed } of submissions) {
    const pending = await app.call(fillPath(quote), signed)
    assert.equal(pending.status, 202)
    signatures.push(pending.body.transactionSignature)
  }

  const checked = []
  const inspectFill = app.chain.inspectFill
  app.chain.inspectFill = request => {
    checked.push(request.signature)
    return inspectFill(request)
  }
  assert.equal((await app.series()).status, 200)
  assert.equal(checked.length, 4)
  assert.equal((await app.series()).status, 200)
  assert.equal(checked.length, 4)
  app.state.time += 5
  assert.equal((await app.series()).status, 200)
  assert.equal(checked.length, 8)
  assert.deepEqual(new Set(checked), new Set(signatures))
  assert.ok(app.store.all().every(record => record.status === 'pending'))
  assert.equal(app.state.attempts.length, submissions.length)
})

test('recovery that reaches cutoff cannot issue a quote or start a new funding read', async t => {
  const app = setup(t)
  const trader = app.wallet()
  const quote = await issued(app.quote(trader))
  app.state.sendMode = 'drop-before'
  assert.equal((await app.call(fillPath(quote), approve(quote, trader))).status, 202)

  const fundingReads = app.state.fundingSlots.length
  const inspectFill = app.chain.inspectFill
  app.chain.inspectFill = request => {
    app.state.time = app.config.schedule.cutoff
    return inspectFill(request)
  }
  await rejected(app.quote(app.wallet()), 409, 'SERIES_NOT_OPEN')
  assert.equal(app.state.fundingSlots.length, fundingReads)
  assert.equal(app.store.all().length, 1)
  assert.equal(app.state.attempts.length, 1)
})

test('incomplete reference data and invalid HTTP inputs do not create quotes', async t => {
  const app = setup(t)
  const trader = app.wallet()
  await rejected(app.call('/quotes', '{'), 400, 'INVALID_REQUEST')
  await rejected(app.call('/quotes', JSON.stringify({ oversized: 'a'.repeat(4200) })), 400, 'INVALID_REQUEST')
  await rejected(app.quote(trader, 'long', 2), 400, 'INVALID_REQUEST')
  await rejected(app.quote(trader, 'long', '11'), 400, 'INVALID_REQUEST')
  await rejected(app.quote(app.resolver), 400, 'INVALID_REQUEST')
  app.state.referenceAge = 16
  await rejected(app.quote(trader), 503, 'REFERENCE_UNAVAILABLE')
  app.state.referenceAge = 0
  app.state.referenceEnd = app.config.schedule.end
  await rejected(app.quote(trader), 503, 'REFERENCE_UNAVAILABLE')
  assert.equal((await app.series()).body.state, 'unavailable')
  assert.equal(app.store.all().length, 0)
})
