import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, CalendarClock, Newspaper, RefreshCw, Rss, TrendingUp } from 'lucide-react'
import { PageHeader, PageLayout } from '@/components/layout/page-layout'
import { useMarketNews } from '@/hooks/use-market-news'
import { usePredictMarkets } from '@/hooks/use-predict-markets'
import { useDeadlineSeries } from '@/hooks/use-deadline-series'
import { useRefreshFeedback } from '@/hooks/use-refresh-feedback'
import { QUOTE_TTL_SECONDS, windowCopyFor } from '@/lib/deadline-freshness'
import { MARKET_CATALOG, FED_MARKET_SLUG } from '@/lib/market-catalog'
import { marketLabelFor, newsAge } from '@/lib/market-news'
import { TOKEN_SCALE } from '@/lib/predict-market'
import { cn } from '@/lib/utils'
import { formatMarketTime, formatOutcomePrice } from '@/utils/format'

const addresses = MARKET_CATALOG.map(market => market.address)

const CALENDAR = [
  {
    title: 'November jobs report',
    when: '2026-12-04T13:30:00.000Z',
    detail: 'Bureau of Labor Statistics',
    href: 'https://www.bls.gov/schedule/news_release/empsit.htm',
  },
  {
    title: 'FOMC rate decision',
    when: '2026-12-09T19:00:00.000Z',
    detail: 'Federal Reserve',
    href: 'https://www.federalreserve.gov/newsevents/2026-december.htm',
  },
  {
    title: 'December pools settle',
    when: '2026-12-14T20:00:00.000Z',
    detail: 'Cutoff for the crypto and gold pools',
    href: '/markets',
  },
]

export default function FeedPage() {
  const news = useMarketNews()
  const { refreshing, onRefresh } = useRefreshFeedback(news.refresh, news.loading)
  const { markets } = usePredictMarkets(addresses)
  const [filter, setFilter] = useState<'all' | string>('all')
  const [now, setNow] = useState(() => Date.now())

  const fedListing = MARKET_CATALOG.find(listing => listing.slug === FED_MARKET_SLUG)
  const fedPrice = fedListing ? markets.get(fedListing.address)?.yesPrice ?? null : null
  const referenceYesPriceBaseUnits = fedPrice === null ? null : String(BigInt(Math.round(fedPrice * Number(TOKEN_SCALE))))
  const series = useDeadlineSeries({ referenceYesPriceBaseUnits })
  // A headline is only tradable if a quote issued now would still clear the cutoff.
  const tradableWindow = windowCopyFor(series.series, now)

  useEffect(() => {
    const title = document.title
    document.title = 'News · Closemark'
    return () => { document.title = title }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const visible = useMemo(
    () => (filter === 'all' ? news.items : news.items.filter(item => item.markets.includes(filter))),
    [filter, news.items],
  )

  return (
    <PageLayout>
      <PageHeader />

      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">News</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Headlines that move the odds on Closemark markets. Each story is read from a public news feed and matched
              to the open pools it plausibly touches — the price is the pool's, not the article's.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
                news.live ? 'border-success/30 bg-success/10 text-success' : 'border-warning/30 bg-warning/10 text-warning',
              )}
              title={news.live ? 'Reading the news feeds through the server route' : 'Showing the saved headline set'}
            >
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              {news.live ? 'Live feeds' : 'Saved headlines'}
            </span>
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={refreshing}
              aria-busy={refreshing}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw className={cn('size-3.5', refreshing && 'motion-safe:animate-spin')} aria-hidden />
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </header>

        <div className="mt-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter headlines by market">
          <button
            type="button"
            onClick={() => setFilter('all')}
            aria-pressed={filter === 'all'}
            className={cn(
              'cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
              filter === 'all' ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground',
            )}
          >
            All headlines
          </button>
          {MARKET_CATALOG.map(listing => (
            <button
              key={listing.slug}
              type="button"
              onClick={() => setFilter(listing.slug)}
              aria-pressed={filter === listing.slug}
              className={cn(
                'cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                filter === listing.slug ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {listing.label}
            </button>
          ))}
        </div>

        {!news.live && (
          <p role="status" className="mt-4 rounded-lg border border-warning/20 bg-warning/5 px-4 py-3 text-xs text-warning">
            Live headlines are unavailable right now, so this is the saved set captured on Dec. 4, 2026.
            {news.error && <span className="mt-1 block font-mono text-[11px] opacity-70">{news.error}</span>}
          </p>
        )}

        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
          <section aria-labelledby="headlines-title">
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 id="headlines-title" className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
                <Newspaper className="size-3.5" aria-hidden /> Latest headlines
              </h2>
              <span className="text-xs text-muted-foreground">
                {visible.length} {visible.length === 1 ? 'story' : 'stories'}
              </span>
            </div>

            {visible.length === 0 ? (
              <p className="rounded-xl border border-border bg-surface/50 px-4 py-6 text-sm text-muted-foreground">
                {filter === 'all'
                  ? 'No headlines are available right now. Refresh in a moment.'
                  : `No headline in this set mentions ${marketLabelFor(filter)}. Try another filter or refresh after the next release.`}
              </p>
            ) : (
              <ul className="space-y-3">
                {visible.map(item => (
                  <li key={item.id}>
                    <article className="rounded-xl border border-border bg-surface/50 p-4 transition-colors hover:border-primary/30">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                          <Rss className="size-3.5" aria-hidden /> {item.source}
                        </span>
                        <span aria-hidden>·</span>
                        <time dateTime={item.publishedAt}>{newsAge(item.publishedAt, now)}</time>
                        {item.topics.slice(0, 2).map(topic => (
                          <span key={topic} className="rounded-full border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-wide">
                            {topic}
                          </span>
                        ))}
                      </div>

                      <h3 className="mt-2 text-sm leading-snug font-semibold tracking-tight">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-start gap-1 hover:text-primary"
                        >
                          {item.title}
                          <ArrowUpRight className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                        </a>
                      </h3>

                      {item.summary && (
                        <p className="mt-1.5 line-clamp-2 text-sm text-muted-foreground">{item.summary}</p>
                      )}

                      {item.markets.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          {item.markets.map(slug => {
                            const price = formatOutcomePrice(
                              markets.get(MARKET_CATALOG.find(listing => listing.slug === slug)?.address ?? '')?.yesPrice ?? null,
                            )
                            return (
                              <span key={slug} className="inline-flex items-center gap-1.5">
                                <Link
                                  to={`/markets/${slug}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                                >
                                  {marketLabelFor(slug)}
                                  <span className="font-mono tabular-nums text-foreground">{price}</span>
                                </Link>
                                {slug === FED_MARKET_SLUG && (
                                  <span className="inline-flex flex-wrap items-center gap-1.5">
                                    <span
                                      title={tradableWindow.tradable
                                        ? `A quote issued now is valid for ${QUOTE_TTL_SECONDS} seconds and clears the ${tradableWindow.label}.`
                                        : tradableWindow.label}
                                      className={cn(
                                        'rounded-md border px-2 py-1 text-[10px] font-medium',
                                        tradableWindow.tone === 'open'
                                          ? 'border-success/30 bg-success/5 text-success'
                                          : tradableWindow.tone === 'warning'
                                            ? 'border-warning/30 bg-warning/5 text-warning'
                                            : 'border-border text-muted-foreground',
                                      )}
                                    >
                                      {tradableWindow.label}
                                    </span>
                                    {tradableWindow.tradable ? (
                                      <>
                                        <Link
                                          to={`/markets/${slug}?side=long`}
                                          title={`Quote a long on the Fed deadline future · entry fixed for ${QUOTE_TTL_SECONDS}s`}
                                          className="inline-flex items-center rounded-md border border-success/30 bg-success/5 px-2 py-1 text-[11px] font-medium text-success transition-colors hover:bg-success/10"
                                        >
                                          Long
                                        </Link>
                                        <Link
                                          to={`/markets/${slug}?side=short`}
                                          title={`Quote a short on the Fed deadline future · entry fixed for ${QUOTE_TTL_SECONDS}s`}
                                          className="inline-flex items-center rounded-md border border-danger/30 bg-danger/5 px-2 py-1 text-[11px] font-medium text-danger transition-colors hover:bg-danger/10"
                                        >
                                          Short
                                        </Link>
                                      </>
                                    ) : (
                                      <>
                                        <span title={tradableWindow.label} aria-disabled className="inline-flex cursor-not-allowed items-center rounded-md border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground/60">
                                          Long
                                        </span>
                                        <span title={tradableWindow.label} aria-disabled className="inline-flex cursor-not-allowed items-center rounded-md border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground/60">
                                          Short
                                        </span>
                                      </>
                                    )}
                                  </span>
                                )}
                              </span>
                            )
                          })}
                        </div>
                      )}
                    </article>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <aside className="space-y-3">
            <div className="rounded-xl border border-border bg-surface/50 p-4">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <CalendarClock className="size-3.5" aria-hidden /> On the calendar
              </p>
              <ul className="mt-3 space-y-3">
                {CALENDAR.map(entry => {
                  const external = entry.href.startsWith('http')
                  const body = (
                    <>
                      <p className="text-sm font-medium text-foreground">{entry.title}</p>
                      <p className="text-xs text-muted-foreground">{formatMarketTime(Date.parse(entry.when))} · {entry.detail}</p>
                    </>
                  )
                  return (
                    <li key={entry.title}>
                      {external ? (
                        <a href={entry.href} target="_blank" rel="noreferrer noopener" className="block hover:text-primary">
                          {body}
                        </a>
                      ) : (
                        <Link to={entry.href} className="block hover:text-primary">{body}</Link>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>

            <div className="rounded-xl border border-border bg-surface/50 p-4">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <TrendingUp className="size-3.5" aria-hidden /> Market reaction
              </p>
              <ul className="mt-3 space-y-2.5">
                {MARKET_CATALOG.map(listing => {
                  const market = markets.get(listing.address)
                  return (
                    <li key={listing.slug}>
                      <Link to={`/markets/${listing.slug}`} className="flex items-center justify-between gap-2 text-sm hover:text-primary">
                        <span className="min-w-0 truncate">{listing.label}</span>
                        <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                          {formatOutcomePrice(market?.yesPrice ?? null)}
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>

            <div className="rounded-xl border border-border bg-surface/50 p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Where this comes from</p>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                Headlines are read server-side from the CoinDesk, Cointelegraph and Federal Reserve RSS feeds, so the
                browser never hits a third-party feed directly. Prices come from PREDICT devnet pools. OrbitFlare supplies
                RPC and streaming for chain data, not editorial news.
              </p>
              <p className="mt-2 text-[11px] text-muted-foreground">
                {news.live ? 'Refreshes every 5 minutes.' : 'Saved set captured on Dec. 4, 2026.'}
              </p>
            </div>
          </aside>
        </div>
      </div>
    </PageLayout>
  )
}
