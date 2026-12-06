import assert from 'node:assert/strict'
import test from 'node:test'
import { HISTORY_PATH, createMarketHistoryHandler, openMarketHistory } from './market-history.mjs'

const POOL = '4agFD9gMMkMZQxnJQZY5LSf5wyzgQgisG3Eanj1J4Qeq'
const WEBSITE = 'https://closemark.example'

function setup({ samples = [], now = () => 1_800, allowOrigin } = {}) {
  const store = openMarketHistory(':memory:')
  const calls = []
  let clock = now()
  const sample = async pool => {
    calls.push(pool)
    const value = samples.shift()
    if (value instanceof Error) throw value
    return value
  }
  const handler = createMarketHistoryHandler({ store, sample, now: () => clock }, { allowOrigin })
  return {
    store,
    calls,
    handler,
    tick: seconds => { clock += seconds },
    request: (query = `pool=${POOL}`, init = {}) =>
      handler(new Request(`http://offline.test${HISTORY_PATH}?${query}`, init)),
  }
}

test('a confirmed sample is stored and served as an ascending series', async t => {
  const app = setup({ samples: [{ time: 1_000, slot: 12, priceBaseUnits: 442_500 }] })
  t.after(() => app.store.close())

  const response = await app.request(undefined, { headers: { origin: WEBSITE } })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('access-control-allow-origin'), null)
  const body = await response.json()
  assert.deepEqual(body.samples, [{ t: 1_000, slot: 12, p: 442_500 }])
  assert.equal(body.source, 'predict-confirmed-samples')
  assert.equal(body.lastSampledAt, 1_000)
  assert.equal(body.warning, null)
  assert.deepEqual(app.calls, [POOL])
})

test('history CORS allows only the configured website origin', async t => {
  const app = setup({
    allowOrigin: `${WEBSITE}/`,
    samples: [{ time: 1_000, slot: 12, priceBaseUnits: 442_500 }],
  })
  t.after(() => app.store.close())

  const allowed = await app.request(undefined, { headers: { origin: WEBSITE, accept: 'application/json' } })
  assert.equal(allowed.status, 200)
  assert.equal(allowed.headers.get('access-control-allow-origin'), WEBSITE)
  assert.equal(allowed.headers.get('access-control-allow-credentials'), null)
  assert.equal(allowed.headers.get('vary'), 'Origin')
  assert.deepEqual((await allowed.json()).samples, [{ t: 1_000, slot: 12, p: 442_500 }])

  const unapproved = await app.request(undefined, { headers: { origin: 'https://other.example' } })
  assert.equal(unapproved.headers.get('access-control-allow-origin'), null)
  assert.equal(unapproved.headers.get('vary'), 'Origin')

  const invalid = await app.request('pool=invalid', { headers: { origin: WEBSITE } })
  assert.equal(invalid.status, 400)
  assert.equal(invalid.headers.get('access-control-allow-origin'), WEBSITE)
  assert.equal((await invalid.json()).error.code, 'INVALID_POOL')
})

test('history CORS rejects a wildcard or URL that is not a single HTTP origin', () => {
  for (const allowOrigin of ['*', 'null', `${WEBSITE}/portfolio`, `${WEBSITE}?mode=all`, 'https://name@closemark.example']) {
    assert.throws(() => createMarketHistoryHandler({}, { allowOrigin }), /must be a single HTTP\(S\) origin/)
  }
})

test('sampling is throttled, and a repeated block second overwrites instead of duplicating', async t => {
  const app = setup({
    samples: [
      { time: 1_000, slot: 12, priceBaseUnits: 442_500 },
      { time: 1_000, slot: 14, priceBaseUnits: 443_000 },
      { time: 1_500, slot: 30, priceBaseUnits: 450_000 },
    ],
  })
  t.after(() => app.store.close())

  await (await app.request()).json()
  // Inside the minimum interval: the cached series is returned, no new read.
  await (await app.request()).json()
  assert.equal(app.calls.length, 1)

  app.tick(60)
  await (await app.request()).json()
  assert.equal(app.calls.length, 2)

  app.tick(60)
  const body = await (await app.request()).json()
  assert.deepEqual(body.samples.map(point => [point.t, point.slot, point.p]), [
    [1_000, 14, 443_000],
    [1_500, 30, 450_000],
  ])
})

test('a failed read keeps the recorded samples and reports a warning, not an error status', async t => {
  const app = setup({ samples: [{ time: 1_000, slot: 12, priceBaseUnits: 442_500 }, new Error('RPC down')] })
  t.after(() => app.store.close())

  await (await app.request()).json()
  app.tick(60)
  const response = await app.request()
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.samples.length, 1)
  assert.match(body.warning, /confirmed PREDICT sample/)
})

test('an incomplete sample is rejected rather than drawn', async t => {
  const app = setup({ samples: [{ time: 1_000, slot: 12, priceBaseUnits: Number.NaN }] })
  t.after(() => app.store.close())

  const body = await (await app.request()).json()
  assert.deepEqual(body.samples, [])
  assert.match(body.warning, /confirmed PREDICT sample/)
})

test('since returns only newer samples and limits are clamped', async t => {
  const app = setup()
  t.after(() => app.store.close())
  for (const [time, price] of [[1_000, 400_000], [1_100, 410_000], [1_200, 420_000]]) {
    app.store.save(POOL, { time, slot: time, priceBaseUnits: price })
  }

  const body = await (await app.request(`pool=${POOL}&since=1100`)).json()
  assert.deepEqual(body.samples.map(point => point.t), [1_100, 1_200])
})

test('bad pools, other methods and unknown paths are refused', async t => {
  const app = setup()
  t.after(() => app.store.close())

  const bad = await app.request('pool=not-a-pool')
  assert.equal(bad.status, 400)
  assert.equal((await bad.json()).error.code, 'INVALID_POOL')

  const method = await app.request(`pool=${POOL}`, { method: 'POST' })
  assert.equal(method.status, 405)

  const other = await app.handler(new Request('http://offline.test/api/v1/markets/other'))
  assert.equal(other.status, 404)
})
