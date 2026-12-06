import { useEffect, useMemo } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowUpRight, Landmark, RefreshCw, TrendingUp } from 'lucide-react'
import { PageHeader, PageLayout } from '@/components/layout/page-layout'
import { DeadlineContract } from '@/components/markets/deadline-contract'
import { DeadlinePositions } from '@/components/markets/deadline-positions'
import { MarketChart } from '@/components/markets/market-chart'
import { MarketStatus } from '@/components/markets/market-status'
import { SettlementEvidence } from '@/components/markets/settlement-evidence'
import { SpotTradeTicket } from '@/components/markets/spot-trade-ticket'
import { Button } from '@/components/ui/button'
import { usePredictMarkets } from '@/hooks/use-predict-markets'
import { useRefreshFeedback } from '@/hooks/use-refresh-feedback'
import { FED_MARKET_SLUG, MARKET_CATALOG, type MarketListing } from '@/lib/market-catalog'
import { marketExplorer } from '@/lib/predict-market'
import { formatMarketTime, formatOutcomePrice } from '@/utils/format'

export default function MarketDetailPage() {
  const { slug } = useParams()
  const listing = MARKET_CATALOG.find(item => item.slug === slug)

  if (!listing) {
    return (
      <PageLayout>
        <PageHeader />
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <h1 className="text-2xl font-semibold tracking-tight">Market not found</h1>
          <Link to="/markets" className="mt-3 inline-block text-sm text-primary hover:underline">Back to markets</Link>
        </div>
      </PageLayout>
    )
  }

  return <MarketDetail key={listing.slug} listing={listing} />
}

function MarketDetail({ listing }: { listing: MarketListing }) {
  const addresses = useMemo(() => [listing.address], [listing.address])
  const { markets, error, loading, refresh } = usePredictMarkets(addresses)
  const { refreshing, onRefresh } = useRefreshFeedback(refresh, loading)
  const [params] = useSearchParams()
  const market = markets.get(listing.address) ?? null
  const isFedMarket = listing.slug === FED_MARKET_SLUG
  const Icon = isFedMarket ? Landmark : TrendingUp
  const sideParam = params.get('side')
  const preselectedSide = sideParam === 'long' || sideParam === 'short' ? sideParam : null

  useEffect(() => {
    const title = document.title
    document.title = `${listing.label} market · Closemark`
    return () => { document.title = title }
  }, [listing.label])

  const yes = market?.yesPrice ?? null
  const no = yes === null ? null : 1 - yes

  // Spot is the secondary product on a market that has a deadline future, so
  // it renders below the futures block; markets without a future keep it first.
  const spotMarket = (
    <section aria-labelledby="predict-market-title" className="rounded-xl border border-border bg-linear-to-br from-surface/90 to-background p-5 sm:p-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <h2 id="predict-market-title" className="text-sm font-semibold">PREDICT · Spot market</h2>
        <MarketStatus market={market} loading={loading} stale={Boolean(error)} />
      </div>
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-muted-foreground">YES reference price</p>
          <p className="mt-1 font-mono text-4xl font-semibold tracking-tight text-success sm:text-5xl">{formatOutcomePrice(yes)}</p>
        </div>
        <div className="text-right">
          <p className="text-xs font-medium text-muted-foreground">NO reference price</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-danger sm:text-3xl">{formatOutcomePrice(no)}</p>
        </div>
      </div>
      <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-full bg-muted">
        {yes !== null && <><div className="bg-success/80" style={{ width: `${yes * 100}%` }} /><div className="flex-1 bg-danger/70" /></>}
      </div>
      {error && <p role="status" className="mt-3 text-xs text-warning">{error} {market && 'Trading is paused until a fresh quote is available.'}</p>}
      {!error && !loading && !market && <p role="status" className="mt-3 text-xs text-warning">This PREDICT pool is unavailable on devnet.</p>}
      {market && <p className="mt-4 text-xs text-muted-foreground">Trading cutoff: {formatMarketTime(market.closesAt)}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        {market ? <span>Confirmed slot {market.slot.toLocaleString('en-US')} · {formatMarketTime(market.observedAt)}</span> : <span>Source: PREDICT devnet pool</span>}
        <a href={marketExplorer(listing.address)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">Market on Explorer <ArrowUpRight className="size-3.5" /></a>
      </div>
    </section>
  )

  return (
    <PageLayout>
      <PageHeader />
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase"><Icon className="size-4 text-primary" /> Closemark · {listing.category}</div>
            <h1 className="max-w-3xl text-2xl font-semibold tracking-tight sm:text-3xl">{listing.title}</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {isFedMarket ? 'Follow the PREDICT market and see how a deadline contract would settle before the Fed decision.' : 'Follow the live PREDICT price and trade YES or NO shares on Solana devnet.'}
            </p>
          </div>
          <Button type="button" variant="outline" disabled={refreshing} aria-busy={refreshing} onClick={() => void onRefresh()}>
            <RefreshCw className={refreshing ? 'motion-safe:animate-spin' : undefined} aria-hidden />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </Button>
        </header>

        <MarketChart pool={listing.address} className="rounded-xl border border-border bg-surface/40 p-5 sm:p-6" />

        {isFedMarket && (
          <>
            <DeadlineContract referencePrice={error || market?.status !== 'open' ? null : market.yesPrice} preselectedSide={preselectedSide} />
            <DeadlinePositions />
          </>
        )}

        {spotMarket}
        <SpotTradeTicket market={error ? null : market} refreshMarket={refresh} />

        {isFedMarket && (
          <>
            <SettlementEvidence />
            <section aria-labelledby="market-key-dates" className="space-y-3 rounded-xl border bg-surface/40 p-5 text-sm">
              <h2 id="market-key-dates" className="font-semibold">Key dates</h2>
              <a href="https://www.bls.gov/schedule/news_release/empsit.htm" target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 text-xs text-muted-foreground hover:text-foreground">
                <span>U.S. jobs report <span className="ml-1 font-mono text-foreground">Dec 4</span></span><ArrowUpRight className="size-3.5 shrink-0" />
              </a>
              <a href="https://www.federalreserve.gov/newsevents/2026-december.htm" target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 text-xs text-muted-foreground hover:text-foreground">
                <span>Scheduled Fed decision <span className="ml-1 font-mono text-foreground">Dec 9</span></span><ArrowUpRight className="size-3.5 shrink-0" />
              </a>
            </section>
          </>
        )}
      </div>
    </PageLayout>
  )
}
