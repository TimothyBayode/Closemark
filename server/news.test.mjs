import assert from 'node:assert/strict'
import test from 'node:test'
import newsHandler from '../api/news.mjs'
import { NEWS_FEEDS, parseFeed } from './news.mjs'

const item = (title, { slug, summary = '' }) => `<item><title>${title}</title>
  <link>https://example.test/${slug}</link><pubDate>Sun, 06 Dec 2026 12:00:00 GMT</pubDate>
  <description>${summary}</description></item>`
const rss = (...items) => `<rss><channel>${items.join('')}</channel></rss>`

async function requestNews() {
  const response = {
    setHeader() {},
    status(status) { this.statusCode = status; return this },
    send(body) { this.body = JSON.parse(body) },
    json(body) { this.body = body },
  }
  await newsHandler({ method: 'GET' }, response)
  return { status: response.statusCode, body: response.body }
}

test('malformed numeric entities do not drop the other headlines in a feed', () => {
  const items = parseFeed(rss(
    item('Federal Reserve &#1114112; statement', { slug: 'fed', summary: 'Invalid references: &#x110000; &#xD800;' }),
    item('Bitcoin &#8212; market update &#x1F4C8;', { slug: 'bitcoin' }),
  ), 'Fixture')
  assert.deepEqual(items.map(({ title }) => title), [
    'Federal Reserve \uFFFD statement',
    'Bitcoin \u2014 market update \u{1F4C8}',
  ])
  assert.equal(items[0].summary, 'Invalid references: \uFFFD \uFFFD')
})

test('concurrent news API requests refresh each source once and keep healthy headlines', async t => {
  const [unavailable, ...healthy] = NEWS_FEEDS
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url)
    if (url === unavailable.url) return new Response(null, { status: 503 })
    const feed = healthy.find(candidate => candidate.url === url)
    assert.ok(feed)
    return new Response(rss(item(`${feed.source}: Fed rate cut outlook`, { slug: 'fed' })))
  })

  const results = await Promise.all([requestNews(), requestNews(), requestNews()])
  assert.deepEqual(calls, NEWS_FEEDS.map(({ url }) => url))
  for (const { status, body } of results) {
    assert.equal(status, 200)
    assert.equal(body.cached, false)
    assert.deepEqual(body.sources, healthy.map(({ source }) => source))
    assert.deepEqual(body.failed, [unavailable.source])
    assert.equal(body.items.length, healthy.length)
    assert.ok(body.items.every(headline => headline.markets.includes('fed-rate-cut')))
  }

  const cached = await requestNews()
  assert.equal(cached.body.cached, true)
  assert.equal(calls.length, NEWS_FEEDS.length)
})

test('a shared refresh can be retried after all sources fail', async t => {
  const { getNews } = await import('./news.mjs?retry-fixture')
  let unavailable = true
  let reads = 0
  t.mock.method(globalThis, 'fetch', async () => {
    reads++
    if (unavailable) return new Response(null, { status: 503 })
    return new Response(rss(item('Federal Reserve policy update', { slug: 'fed' })))
  })

  const failed = await Promise.allSettled([getNews(), getNews()])
  assert.ok(failed.every(result => result.status === 'rejected' && /No headlines available/.test(result.reason.message)))
  assert.equal(reads, NEWS_FEEDS.length)

  unavailable = false
  const recovered = await getNews()
  assert.deepEqual(recovered.failed, [])
  assert.equal(recovered.items[0].title, 'Federal Reserve policy update')
  assert.equal(reads, NEWS_FEEDS.length * 2)
})
