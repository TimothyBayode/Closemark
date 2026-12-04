import type { PredictMarket } from '@/lib/predict-market'
import { cn } from '@/lib/utils'

export function MarketStatus({ market, loading, stale }: { market: PredictMarket | null; loading: boolean; stale: boolean }) {
  let label: string
  if (!market) label = loading ? 'Loading price…' : 'Price unavailable'
  else if (stale) label = 'Last confirmed mark'
  else if (market.status === 'resolved') label = market.winner ? `Resolved · ${market.winner.toUpperCase()}` : 'Resolved'
  else if (market.status === 'scheduled') label = 'Scheduled'
  else if (market.status === 'closed') label = 'Trading closed'
  else label = market.yesPrice === null ? 'No liquidity' : 'Live on devnet'

  const live = label === 'Live on devnet'
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
      live ? 'border-success/30 bg-success/10 text-success' : 'text-muted-foreground')}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" /> {label}
    </span>
  )
}
