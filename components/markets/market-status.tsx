import type { PredictMarket } from '@/lib/predict-market'

/** Shows a pill only when the market needs a caveat; a healthy open market renders nothing. */
export function MarketStatus({ market, loading, stale }: { market: PredictMarket | null; loading: boolean; stale: boolean }) {
  let label: string | null
  if (!market) label = loading ? 'Loading price…' : 'Price unavailable'
  else if (stale) label = 'Last confirmed mark'
  else if (market.status === 'resolved') label = market.winner ? `Resolved · ${market.winner.toUpperCase()}` : 'Resolved'
  else if (market.status === 'scheduled') label = 'Scheduled'
  else if (market.status === 'closed') label = 'Trading closed'
  else label = market.yesPrice === null ? 'No liquidity' : null

  if (!label) return null
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium text-muted-foreground">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" /> {label}
    </span>
  )
}
