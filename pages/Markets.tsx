import { useEffect, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownRight, ArrowRight, ArrowUpRight, RefreshCw } from 'lucide-react'
import { PageHeader, PageLayout } from '@/components/layout/page-layout'
import { MarketStatus } from '@/components/markets/market-status'
import { Button } from '@/components/ui/button'
import { useDeadlineSeries } from '@/hooks/use-deadline-series'
import { formatCutoffIn, tradabilityFor } from '@/lib/deadline-freshness'
import { usePredictMarkets } from '@/hooks/use-predict-markets'
import { useRefreshFeedback } from '@/hooks/use-refresh-feedback'
import { FED_MARKET_SLUG, MARKET_CATALOG } from '@/lib/market-catalog'
import { TOKEN_SCALE } from '@/lib/predict-market'
import { cn } from '@/lib/utils'
import { formatMarketTime, formatOutcomePrice } from '@/utils/format'

const addresses = MARKET_CATALOG.map(market => market.address)

function futuresStateLabel(series: ReturnType<typeof useDeadlineSeries>) {
  if (series.transport === 'simulated') return { label: 'Simulated', tone: 'warning' as const }
  const state = series.series?.state
  if (state === 'open') return { label: 'Series open', tone: 'success' as const }
  if (state === 'draft') return { label: 'Draft', tone: 'muted' as const }
  if (state === 'closed') return { label: 'Closed', tone: 'muted' as const }
  return { label: 'Unavailable', tone: 'muted' as const }
}

export default function MarketsPage() {
  const { markets, error, loading, refresh } = usePredictMarkets(addresses)
  const { refreshing, onRefresh } = useRefreshFeedback(refresh, loading)
  const fedListing = MARKET_CATALOG.find(market => market.slug === FED_MARKET_SLUG)
  const fedMarket = fedListing ? markets.get(fedListing.address) ?? null : null
  const referenceYesPriceBaseUnits = fedMarket?.yesPrice == null
    ? null
    : String(BigInt(Math.round(fedMarket.yesPrice * Number(TOKEN_SCALE))))
  const series = useDeadlineSeries({ referenceYesPriceBaseUnits })
  const futures = futuresStateLabel(series)
  const schedule = series.series?.schedule ?? null
  const tradability = tradabilityFor(series.series, Date.now())
  const cutoffIn = formatCutoffIn(tradability.secondsToCutoff)

  useEffect(() => {
    const title = document.title
    document.title = 'Markets · Closemark'
    return () => { document.title = title }
  }, [])

  const fedLongReference = useMemo(() => {
    const price = series.series?.referenceYesPriceBaseUnits ?? referenceYesPriceBaseUnits
    return price === null ? null : Number(BigInt(price)) / Number(TOKEN_SCALE)
  }, [series.series?.referenceYesPriceBaseUnits, referenceYesPriceBaseUnits])

  return (
    <PageLayout>
      <PageHeader />
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Markets</h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Browse PREDICT markets and open an event to see live prices, trade outcome shares, and — on the Fed event —
              quote a long or short on the deadline future.
            </p>
          </div>
          <Button type="button" variant="outline" disabled={refreshing} aria-busy={refreshing} onClick={() => void onRefresh()}>
            <RefreshCw className={refreshing ? 'motion-safe:animate-spin' : undefined} aria-hidden />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </Button>
        </header>

        {error && <p role="status" className="rounded-lg border border-warning/20 bg-warning/5 px-4 py-3 text-xs text-warning">
          Could not refresh prices. {markets.size > 0 && 'Showing the last confirmed marks. '}{error}
        </p>}

        <ul aria-label="Event markets" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {MARKET_CATALOG.map(listing => {
            const market = markets.get(listing.address) ?? null
            const yes = market?.yesPrice ?? null
            const titleId = `market-${listing.slug}-title`
            const hasFutures = listing.slug === FED_MARKET_SLUG

            return (
              <li key={listing.slug} className="min-w-0 self-start">
                <div className="group flex flex-col gap-4 rounded-xl border border-border bg-surface/50 p-5 transition-colors hover:border-primary/40 hover:bg-surface/80">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{listing.category}</p>
                    <MarketStatus market={market} loading={loading} stale={Boolean(error)} />
                  </div>
                  <h2 id={titleId} className="flex-1 text-base leading-snug font-semibold tracking-tight">
                    <Link to={`/markets/${listing.slug}`} className="outline-offset-4 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">
                      {listing.title}
                    </Link>
                  </h2>

                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg border border-success/20 bg-success/5 px-3 py-2">
                      <dt className="font-medium text-muted-foreground">YES</dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-success">{formatOutcomePrice(yes)}</dd>
                    </div>
                    <div className="rounded-lg border border-danger/20 bg-danger/5 px-3 py-2">
                      <dt className="font-medium text-muted-foreground">NO</dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-danger">{formatOutcomePrice(yes === null ? null : 1 - yes)}</dd>
                    </div>
                  </dl>

                  {hasFutures && (
                    <div className="rounded-lg border border-border bg-background/60 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Deadline future</p>
                        <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium',
                          futures.tone === 'success' ? 'border-success/30 bg-success/10 text-success'
                            : futures.tone === 'warning' ? 'border-warning/30 bg-warning/5 text-warning'
                              : 'text-muted-foreground')}>{futures.label}</span>
                      </div>
                      <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <dt className="text-muted-foreground">Long · ref.</dt>
                          <dd className="mt-0.5 font-mono text-sm font-semibold text-success">{formatOutcomePrice(fedLongReference)}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Short · ref.</dt>
                          <dd className="mt-0.5 font-mono text-sm font-semibold text-danger">{formatOutcomePrice(fedLongReference === null ? null : 1 - fedLongReference)}</dd>
                        </div>
                      </dl>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span>{schedule ? `Cutoff ${formatMarketTime(schedule.cutoff * 1000)}${cutoffIn ? ` · ${cutoffIn}` : ''}` : 'No approved schedule'}</span>
                        <span>{series.series ? `${series.series.availableContracts.long} contracts` : '—'}</span>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <Link to={`/markets/${listing.slug}?side=long`}
                          title={tradability.tradable ? 'Quote a long on the deadline future' : `Not tradable now: ${tradability.reason ?? 'no open series'}`}
                          className="inline-flex items-center justify-center gap-1 rounded-md border border-success/30 bg-success/5 px-2 py-1.5 text-xs font-medium text-success transition-colors hover:bg-success/10">
                          <ArrowUpRight className="size-3.5" aria-hidden /> Long
                        </Link>
                        <Link to={`/markets/${listing.slug}?side=short`}
                          title={tradability.tradable ? 'Quote a short on the deadline future' : `Not tradable now: ${tradability.reason ?? 'no open series'}`}
                          className="inline-flex items-center justify-center gap-1 rounded-md border border-danger/30 bg-danger/5 px-2 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger/10">
                          <ArrowDownRight className="size-3.5" aria-hidden /> Short
                        </Link>
                      </div>
                      <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
                        Reference price only. A firm long/short entry comes from the maker quote on the market page.
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs">
                    <span className="text-muted-foreground">{market ? `Cutoff: ${formatMarketTime(market.closesAt)}` : 'PREDICT spot'}</span>
                    <Link to={`/markets/${listing.slug}`} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                      View market <ArrowRight className="size-3.5" aria-hidden />
                    </Link>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </PageLayout>
  )
}
