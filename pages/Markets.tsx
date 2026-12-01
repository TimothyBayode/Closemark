import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Landmark, RefreshCw, TrendingUp } from 'lucide-react'
import { PageHeader, PageLayout } from '@/components/layout/page-layout'
import { DeadlineContract } from '@/components/markets/deadline-contract'
import { SpotTradeTicket } from '@/components/markets/spot-trade-ticket'
import { Button } from '@/components/ui/button'
import { FED_MARKET_EXPLORER, readFedMarket, type FedMarket } from '@/lib/predict-market'
import { cn } from '@/lib/utils'

const UTC = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })

export default function MarketsPage() {
  const [market, setMarket] = useState<FedMarket | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const pending = useRef<Promise<void> | null>(null)

  const refreshMarket = useCallback(() => {
    if (pending.current) return pending.current
    setLoading(true)
    pending.current = readFedMarket().then(snapshot => {
      setMarket(snapshot)
      setError(null)
    }).catch(reason => {
      setError(reason instanceof Error ? reason.message.split('\n')[0] : 'Could not load the PREDICT market.')
    }).finally(() => {
      setLoading(false)
      pending.current = null
    })
    return pending.current
  }, [])

  useEffect(() => {
    const title = document.title
    document.title = 'Fed rate-cut market · Closemark'
    const whenVisible = () => { if (!document.hidden) void refreshMarket() }
    whenVisible()
    const timer = window.setInterval(whenVisible, 20_000)
    document.addEventListener('visibilitychange', whenVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', whenVisible)
      document.title = title
    }
  }, [refreshMarket])

  const yes = market?.yesPrice == null ? null : market.yesPrice * 100
  const status = error ? market ? 'Last confirmed mark' : 'Market unavailable'
    : market?.status === 'resolved' ? `Resolved${market.winner ? ` · ${market.winner.toUpperCase()}` : ''}`
      : market?.status === 'open' ? 'Live on devnet' : market ? 'Trading closed' : 'Loading market…'

  return (
    <PageLayout>
      <PageHeader breadcrumb={<span className="flex items-center gap-2"><TrendingUp className="size-4" /> Markets <span className="text-border">/</span> Fed rate cut</span>}
        actions={<span className="hidden rounded-full border border-primary/25 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary sm:inline">Solana devnet</span>} />
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase"><Landmark className="size-4 text-primary" /> Closemark · Macroeconomics</div>
            <h1 className="max-w-3xl text-2xl font-semibold tracking-tight sm:text-3xl">Will the Fed cut rates in December 2026?</h1>
            <p className="mt-2 text-sm text-muted-foreground">Follow the PREDICT market and see how a deadline contract would settle before the Fed decision.</p>
          </div>
          <Button type="button" variant="outline" disabled={loading} onClick={() => void refreshMarket()}>
            <RefreshCw className={cn(loading && 'animate-spin')} /> Refresh
          </Button>
        </header>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_310px] lg:grid-rows-[auto_1fr] xl:grid-cols-[minmax(0,1fr)_350px]">
            <section aria-labelledby="predict-market-title" className="rounded-xl border border-border bg-linear-to-br from-surface/90 to-background p-5 sm:p-6 lg:col-start-1 lg:row-start-1">
              <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
                <h2 id="predict-market-title" className="text-sm font-semibold">PREDICT · Live market</h2>
                <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
                  !error && market?.status === 'open' ? 'border-success/30 bg-success/10 text-success' : 'text-muted-foreground')}>
                  <span className="size-1.5 rounded-full bg-current" /> {status}
                </span>
              </div>
              <div className="mb-4 flex items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">YES reference price</p>
                  <p className="mt-1 font-mono text-4xl font-semibold tracking-tight text-success sm:text-5xl">{yes === null ? '—' : `${yes.toFixed(2)}¢`}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-medium text-muted-foreground">NO reference price</p>
                  <p className="mt-1 font-mono text-2xl font-semibold text-danger sm:text-3xl">{yes === null ? '—' : `${(100 - yes).toFixed(2)}¢`}</p>
                </div>
              </div>
              <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-full bg-muted">
                {yes !== null && <><div className="bg-success/80" style={{ width: `${yes}%` }} /><div className="flex-1 bg-danger/70" /></>}
              </div>
              {error && <p role="status" className="mt-3 text-xs text-warning">{error} {market && 'Trading is paused until a fresh quote is available.'}</p>}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
                {market ? <span>Confirmed slot {market.slot.toLocaleString('en-US')} · {UTC.format(market.observedAt)} UTC</span> : <span>Source: PREDICT devnet pool</span>}
                <a href={FED_MARKET_EXPLORER} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">Market on Explorer <ArrowUpRight className="size-3.5" /></a>
              </div>
            </section>
          <div className="space-y-5 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <SpotTradeTicket market={error ? null : market} refreshMarket={refreshMarket} />
            <aside className="space-y-3 rounded-xl border bg-surface/40 p-5 text-sm">
              <h2 className="font-semibold">Key dates</h2>
              <a href="https://www.bls.gov/schedule/news_release/empsit.htm" target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 text-xs text-muted-foreground hover:text-foreground">
                <span>U.S. jobs report <span className="ml-1 font-mono text-foreground">Dec 4</span></span><ArrowUpRight className="size-3.5 shrink-0" />
              </a>
              <a href="https://www.federalreserve.gov/newsevents/2026-december.htm" target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 text-xs text-muted-foreground hover:text-foreground">
                <span>Scheduled Fed decision <span className="ml-1 font-mono text-foreground">Dec 9</span></span><ArrowUpRight className="size-3.5 shrink-0" />
              </a>
              {market && <p className="border-t pt-3 text-xs text-muted-foreground">PREDICT pool trading cutoff: {UTC.format(market.closesAt)} UTC</p>}
            </aside>
          </div>
          <div className="lg:col-start-1 lg:row-start-2"><DeadlineContract referencePrice={error || market?.status !== 'open' ? null : market.yesPrice} /></div>
        </div>
      </div>
    </PageLayout>
  )
}
