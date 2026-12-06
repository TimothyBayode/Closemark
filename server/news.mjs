// Server-side headline collector for the Closemark news page.
//
// The public RSS feeds we read do not send CORS headers, so the browser cannot
// fetch them directly. This module runs in both places we need it: the Vite dev
// server (see vite.config.ts) and the deployed function (api/news.mjs). Results
// are cached in memory so the feeds are hit at most once every few minutes.

const FEEDS = [
  {
    id: 'coindesk',
    source: 'CoinDesk',
    url: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
  },
  {
    id: 'cointelegraph',
    source: 'Cointelegraph',
    url: 'https://cointelegraph.com/rss',
  },
  {
    id: 'federalreserve',
    source: 'Federal Reserve',
    url: 'https://www.federalreserve.gov/feeds/press_all.xml',
  },
]

const CACHE_TTL_MS = 5 * 60 * 1000
const FETCH_TIMEOUT_MS = 8000
const MAX_ITEMS = 40

/** Keyword rules mapping a headline onto the markets it plausibly moves. */
const MARKET_RULES = [
  {
    slug: 'fed-rate-cut',
    topics: ['Rates'],
    pattern: /federal reserve|fomc|rate cut|rate hike|powell|interest rate|monetary policy|inflation|cpi/i,
  },
  {
    slug: 'bitcoin-december-14',
    topics: ['Crypto'],
    pattern: /\bbitcoin\b|\bbtc\b/i,
  },
  {
    slug: 'ethereum-december-14',
    topics: ['Crypto'],
    pattern: /\bethereum\b|\bether\b|\beth\b/i,
  },
  {
    slug: 'solana-december-14',
    topics: ['Solana'],
    pattern: /\bsolana\b|\bsol\b/i,
  },
  {
    slug: 'gold-december-14',
    topics: ['Commodities'],
    pattern: /\bgold\b|bullion/i,
  },
]

const TOPIC_RULES = [
  { topic: 'Jobs', pattern: /payroll|jobs report|unemployment|nonfarm/i },
  { topic: 'Policy', pattern: /treasury|white house|congress|regulation|sec\b/i },
  { topic: 'Markets', pattern: /stocks|equit|selloff|rally|nasdaq|s&p/i },
]

let cache = { at: 0, payload: null }
let refreshInFlight = null

function decodeEntities(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, reference) => {
      const code = reference[0].toLowerCase() === 'x' ? Number.parseInt(reference.slice(1), 16) : Number(reference)
      const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
      // Keep a broken reference from throwing away every headline in the feed.
      return valid ? String.fromCodePoint(code) : '\uFFFD'
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function firstTag(block, tag) {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'))
  return match ? decodeEntities(match[1]) : ''
}

/** Parses an RSS 2.0 or Atom document into plain headline objects. */
export function parseFeed(xml, source) {
  const blocks = [...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi)].map((match) => match[0])
  const entries = blocks.length
    ? blocks
    : [...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)].map((match) => match[0])

  const items = []
  for (const block of entries) {
    const title = firstTag(block, 'title')
    let url = firstTag(block, 'link')
    if (!url) {
      const href = block.match(/<link[^>]*href="([^"]+)"/i)
      url = href ? decodeEntities(href[1]) : ''
    }
    const published = firstTag(block, 'pubDate') || firstTag(block, 'published') || firstTag(block, 'updated')
    const description = firstTag(block, 'description') || firstTag(block, 'summary')
    const timestamp = Date.parse(published)
    if (!title || !url || !Number.isFinite(timestamp)) continue
    // Strip tracking parameters so the links stay readable.
    let clean = url
    try {
      const parsed = new URL(url)
      for (const key of [...parsed.searchParams.keys()]) {
        if (key.startsWith('utm_') || key === 'partner') parsed.searchParams.delete(key)
      }
      clean = parsed.toString()
    } catch {
      // Keep the original URL when it does not parse.
    }
    items.push({
      title,
      url: clean,
      source,
      publishedAt: new Date(timestamp).toISOString(),
      summary: description.slice(0, 240),
    })
  }
  return items
}

function classify(item) {
  const haystack = `${item.title} ${item.summary}`
  const markets = []
  const topics = []
  for (const rule of MARKET_RULES) {
    if (rule.pattern.test(haystack)) {
      markets.push(rule.slug)
      for (const topic of rule.topics) if (!topics.includes(topic)) topics.push(topic)
    }
  }
  for (const rule of TOPIC_RULES) {
    if (rule.pattern.test(haystack) && !topics.includes(rule.topic)) topics.push(rule.topic)
  }
  return { ...item, markets, topics }
}

async function readFeed(feed) {
  const response = await fetch(feed.url, {
    headers: { 'user-agent': 'Closemark/0.1 (+https://closemark.xyz)' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`${feed.source} responded ${response.status}`)
  return parseFeed(await response.text(), feed.source)
}

/**
 * Returns recent headlines from every configured feed, newest first.
 * Individual feeds are allowed to fail; the caller only sees an error when
 * none of them produced anything.
 */
export async function getNews() {
  const now = Date.now()
  if (cache.payload && now - cache.at < CACHE_TTL_MS) {
    return { ...cache.payload, cached: true }
  }
  refreshInFlight ??= refreshNews(now).finally(() => { refreshInFlight = null })
  return refreshInFlight
}

async function refreshNews(now) {
  const results = await Promise.allSettled(FEEDS.map(readFeed))
  const items = []
  const failed = []
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') items.push(...result.value.map(classify))
    else failed.push(FEEDS[index].source)
  })

  if (!items.length) {
    throw new Error(`No headlines available (${failed.join(', ') || 'all feeds empty'})`)
  }

  const seen = new Set()
  const deduped = items
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .filter((item) => {
      const key = item.title.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, MAX_ITEMS)

  cache = {
    at: now,
    payload: {
      items: deduped,
      fetchedAt: new Date(now).toISOString(),
      sources: FEEDS.filter((feed) => !failed.includes(feed.source)).map((feed) => feed.source),
      failed,
    },
  }
  return { ...cache.payload, cached: false }
}

export const NEWS_FEEDS = FEEDS.map(({ source, url }) => ({ source, url }))
