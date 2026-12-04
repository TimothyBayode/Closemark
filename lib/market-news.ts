import { MARKET_CATALOG } from '@/lib/market-catalog'

export interface NewsItem {
  id: string
  title: string
  url: string
  source: string
  publishedAt: string
  summary: string
  markets: string[]
  topics: string[]
}

export interface NewsResult {
  items: NewsItem[]
  fetchedAt: string | null
  /** True when the headlines came from the server route rather than the bundled set. */
  live: boolean
  error: string | null
}

const MARKET_RULES: Array<{ slug: string; patterns: RegExp[] }> = [
  { slug: 'fed-rate-cut', patterns: [/federal reserve/i, /fomc/i, /\bfed\b/i, /rate cut/i, /rate hike/i, /powell/i, /interest rate/i, /inflation/i] },
  { slug: 'bitcoin-december-14', patterns: [/\bbitcoin\b/i, /\bbtc\b/i] },
  { slug: 'ethereum-december-14', patterns: [/\bethereum\b/i, /\bether\b/i] },
  { slug: 'solana-december-14', patterns: [/\bsolana\b/i, /\bsol\b/i] },
  { slug: 'gold-december-14', patterns: [/\bgold\b/i, /bullion/i] },
]

const TOPIC_RULES: Array<{ topic: string; patterns: RegExp[] }> = [
  { topic: 'Jobs', patterns: [/payroll/i, /jobs report/i, /unemployment/i] },
  { topic: 'Rates', patterns: [/federal reserve/i, /fomc/i, /\bfed\b/i, /inflation/i, /cpi/i] },
  { topic: 'Markets', patterns: [/stocks/i, /selloff/i, /rally/i, /nasdaq/i] },
  { topic: 'Crypto', patterns: [/\bbitcoin\b/i, /\bethereum\b/i, /crypto/i, /\bbtc\b/i] },
]

/** Tags a headline with the catalog markets and topics it plausibly touches. */
export function classifyHeadline(title: string, summary = '') {
  const haystack = `${title} ${summary}`
  const markets = MARKET_RULES.filter(rule => rule.patterns.some(pattern => pattern.test(haystack))).map(rule => rule.slug)
  const topics = TOPIC_RULES.filter(rule => rule.patterns.some(pattern => pattern.test(haystack))).map(rule => rule.topic)
  return { markets, topics }
}

/**
 * Real headlines captured from the same public feeds the server route reads.
 * They keep the page useful when the news route is unreachable, and they are
 * labelled as a saved set so nothing looks live that isn't.
 */
const SEED: Array<Omit<NewsItem, 'id' | 'markets' | 'topics'>> = [
  {
    title: 'U.S. unexpectedly lost 6,000 jobs in November even as unemployment rate dropped to 4%',
    url: 'https://www.coindesk.com/markets/2026/12/04/u-s-lost-6-000-jobs-in-november-even-as-unemployment-rate-dropped-to-4',
    source: 'CoinDesk',
    publishedAt: '2026-12-04T13:32:32.000Z',
    summary: 'The November payrolls print landed below expectations while the unemployment rate fell, the first read on the data behind the Fed decision.',
  },
  {
    title: 'Bitcoin extends decline, tests $50,000 amid AI stock selloff, quantum-resistant tokens rally',
    url: 'https://www.coindesk.com/markets/2026/12/04/bitcoin-extends-decline-tests-usd50-000-amid-ai-stock-selloff-quantum-resistant-tokens-rally',
    source: 'CoinDesk',
    publishedAt: '2026-12-04T11:55:07.000Z',
    summary: 'Spot bitcoin traded near $50,000, well below the $56,000 strike on the December pool.',
  },
  {
    title: 'BlackRock says L2 fee sharing may improve Ether value accrual',
    url: 'https://cointelegraph.com/news/blackrock-l2-fee-sharing-improve-ether-value-accrual',
    source: 'Cointelegraph',
    publishedAt: '2026-12-04T13:01:00.000Z',
    summary: 'The asset manager argued that routing layer-2 fees back to ether changes the case for holding the asset.',
  },
  {
    title: 'Metaplanet drops 100K Bitcoin target, may sell about 15% of holdings',
    url: 'https://cointelegraph.com/news/metaplanet-withdraws-bitcoin-accumulation-target-btc-sales',
    source: 'Cointelegraph',
    publishedAt: '2026-12-04T07:52:32.000Z',
    summary: 'The treasury company pulled its accumulation target and flagged a possible sale of part of its bitcoin stack.',
  },
  {
    title: 'Early bitcoin miners move $183 million in BTC to new addresses in apparent defensive shift',
    url: 'https://www.coindesk.com/markets/2026/12/04/early-bitcoin-miners-move-usd183-million-in-btc-to-secure-addresses-in-apparent-defensive-shift',
    source: 'CoinDesk',
    publishedAt: '2026-12-04T11:20:46.000Z',
    summary: 'Long-dormant coins moved for the first time in years, a flow traders watch as a possible prelude to selling.',
  },
  {
    title: 'Minutes of the Federal Open Market Committee, October 27-28, 2026',
    url: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261118a.htm',
    source: 'Federal Reserve',
    publishedAt: '2026-11-18T19:00:00.000Z',
    summary: 'The official minutes from the last FOMC meeting, the primary source for how the committee framed the December decision.',
  },
]

export const SAVED_NEWS: NewsItem[] = SEED.map((item, index) => {
  const tags = classifyHeadline(item.title, item.summary)
  return { ...item, id: `saved-${index}`, markets: tags.markets, topics: tags.topics }
})

function isNewsItem(value: unknown): value is NewsItem {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<NewsItem>
  return typeof item.title === 'string' && typeof item.url === 'string' && typeof item.source === 'string' && typeof item.publishedAt === 'string'
}

/** Reads headlines from the server route, falling back to the saved set. */
export async function loadMarketNews(timeoutMs = 8000): Promise<NewsResult> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch('/api/news', { signal: controller.signal })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      throw new Error(typeof payload?.error === 'string' ? payload.error : 'The news route is unavailable.')
    }
    const items = Array.isArray(payload?.items) ? payload.items.filter(isNewsItem) : []
    if (!items.length) throw new Error('The news route returned no headlines.')
    const tagged: NewsItem[] = items.map((item: NewsItem, index: number) => {
      const tags = classifyHeadline(item.title, item.summary)
      return {
        ...item,
        id: `${item.source}-${index}`,
        summary: typeof item.summary === 'string' ? item.summary : '',
        markets: tags.markets,
        topics: tags.topics,
      }
    })
    return {
      items: tagged,
      fetchedAt: typeof payload?.fetchedAt === 'string' ? payload.fetchedAt : new Date().toISOString(),
      live: true,
      error: null,
    }
  } catch (error) {
    return {
      items: SAVED_NEWS,
      fetchedAt: null,
      live: false,
      error: error instanceof Error ? error.message : 'Could not read the live news feeds.',
    }
  } finally {
    window.clearTimeout(timer)
  }
}

export function marketLabelFor(slug: string): string {
  return MARKET_CATALOG.find(listing => listing.slug === slug)?.label ?? slug
}

export function newsAge(publishedAt: string, now = Date.now()): string {
  const timestamp = Date.parse(publishedAt)
  if (!Number.isFinite(timestamp)) return ''
  const minutes = Math.max(0, Math.round((now - timestamp) / 60_000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? '1d ago' : `${days}d ago`
}
