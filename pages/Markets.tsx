import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, RefreshCw, TrendingUp } from 'lucide-react'
import { PageHeader, PageLayout } from '@/components/layout/page-layout'
import { MarketStatus } from '@/components/markets/market-status'
import { Button } from '@/components/ui/button'
import { usePredictMarkets } from '@/hooks/use-predict-markets'
import { MARKET_CATALOG } from '@/lib/market-catalog'
import { cn } from '@/lib/utils'
import { formatMarketTime, formatOutcomePrice } from '@/utils/format'

const addresses = MARKET_CATALOG.map(market => market.address)

export default function MarketsPage() {
  const { markets, error, loading, refresh } = usePredictMarkets(addresses)

  useEffect(() => {
    const title = document.title
    document.title = 'Markets · Closemark'
    return () => { document.title = title }
  }, [])

  return (
    <PageLayout>
      <PageHeader
        actions={<span className="hidden rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary whitespace-nowrap 2xl:inline">Solana devnet</span>} />
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Markets</h1>
            <p className="mt-2 text-sm text-muted-foreground">Browse PREDICT markets and open an event to see live prices and trade outcome shares on Solana devnet.</p>
          </div>
          <Button type="button" variant="outline" disabled={loading} onClick={() => void refresh()}>
            <RefreshCw className={cn(loading && 'animate-spin')} /> Refresh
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

            return (
              <li key={listing.slug} className="min-w-0">
                <Link to={`/markets/${listing.slug}`} aria-labelledby={titleId}
                  className="group flex h-full flex-col gap-4 rounded-xl border border-border bg-surface/50 p-5 transition-colors hover:border-primary/40 hover:bg-surface/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{listing.category}</p>
                    <MarketStatus market={market} loading={loading} stale={Boolean(error)} />
                  </div>
                  <h2 id={titleId} className="flex-1 text-base leading-snug font-semibold tracking-tight group-hover:text-primary">{listing.title}</h2>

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

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs">
                    <span className="text-muted-foreground">{market ? `Cutoff: ${formatMarketTime(market.closesAt)}` : 'PREDICT spot'}</span>
                    <span className="inline-flex items-center gap-1 font-medium text-primary">View market <ArrowRight className="size-3.5" aria-hidden /></span>
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </PageLayout>
  )
}
