import { useEffect, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Clock3, ShieldCheck } from 'lucide-react'
import { formatTokenAmount, parseTokenAmount, TOKEN_SCALE } from '@/lib/predict-market'
import { cn } from '@/lib/utils'
import evidence from '@/programs/deadline-escrow/fed-devnet-observations.json'

const CUTOFF = Date.parse('2026-12-04T13:29:00Z')
const WINDOW_START = Date.parse('2026-12-04T13:30:00Z')
const WINDOW_END = Date.parse('2026-12-04T13:35:00Z')
const PROOF_URL = `https://explorer.solana.com/address/${evidence.position}?cluster=devnet`

function formatCountdown(ms: number) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000)
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor(seconds / 3600) % 24
  const minutes = Math.floor(seconds / 60) % 60
  const clock = [hours, minutes, seconds % 60].map(value => String(value).padStart(2, '0')).join(':')
  return days > 0 ? `${days}d ${clock}` : clock
}

export function DeadlineContract({ referencePrice }: { referencePrice: number | null }) {
  const [now, setNow] = useState(Date.now)
  const [side, setSide] = useState<'long' | 'short'>('long')
  const [quantity, setQuantity] = useState('100')
  const [scenario, setScenario] = useState('52')
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const milestone = now < CUTOFF ? { label: 'Planned cutoff in', time: CUTOFF }
    : now < WINDOW_START ? { label: 'Observation starts in', time: WINDOW_START }
      : now < WINDOW_END ? { label: 'Observation ends in', time: WINDOW_END } : null
  const size = /^\d{1,7}$/.test(quantity) && Number(quantity) > 0 ? BigInt(quantity) : null
  const entry = referencePrice === null ? null : BigInt(Math.round(referencePrice * Number(TOKEN_SCALE)))
  const scenarioCents = parseTokenAmount(scenario)
  const settlement = scenarioCents !== null && scenarioCents <= 100n * TOKEN_SCALE && scenarioCents % 100n === 0n
    ? scenarioCents / 100n : null
  const forSide = (price: bigint) => side === 'long' ? price : TOKEN_SCALE - price
  const collateral = size !== null && entry !== null ? size * forSide(entry) : null
  const payout = size !== null && settlement !== null ? size * forSide(settlement) : null
  const pnl = payout !== null && collateral !== null ? payout - collateral : null

  return (
    <section aria-labelledby="deadline-title" className="overflow-hidden rounded-xl border border-border bg-surface/50">
      <div className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="mb-2 flex items-center gap-2 text-[11px] font-semibold tracking-wide text-primary uppercase"><Clock3 className="size-4" /> Deadline futures</p>
            <h2 id="deadline-title" className="text-xl font-semibold tracking-tight">Trade the move around the jobs report</h2>
            <p className="mt-1.5 text-sm text-muted-foreground">A separate contract on the average YES price during the scheduled window.</p>
          </div>
          <span className="rounded-full border border-warning/30 bg-warning/5 px-2.5 py-1 text-xs font-medium text-warning">Preview · trading pending</span>
        </div>

        <div className="grid gap-4 rounded-lg border bg-background/60 p-4 text-sm sm:grid-cols-3">
          <div>
            <p className="text-xs text-muted-foreground">{milestone?.label ?? 'Scheduled window ended'}</p>
            <p className="mt-1 font-mono text-base font-semibold tabular-nums">{milestone ? formatCountdown(milestone.time - now) : 'Ended'}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Trading cutoff</p>
            <time dateTime="2026-12-04T13:29:00Z" className="mt-1 block font-medium">Dec 4, 13:29 UTC</time>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Observation window</p>
            <p className="mt-1 font-medium">13:30–13:35 UTC · Dec 4</p>
          </div>
        </div>

        <div className="grid gap-5 2xl:grid-cols-2">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2" aria-label="Position side for calculator">
              {(['long', 'short'] as const).map(value => {
                const Icon = value === 'long' ? ArrowUpRight : ArrowDownRight
                return (
                  <button type="button" key={value} aria-pressed={side === value} onClick={() => setSide(value)}
                    className={cn('flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-medium transition-colors', side === value
                      ? value === 'long' ? 'border-success/50 bg-success/10 text-success' : 'border-danger/50 bg-danger/10 text-danger'
                      : 'text-muted-foreground hover:text-foreground')}>
                    <Icon className="size-3.5 shrink-0" /> {value === 'long' ? 'Long · Odds Up' : 'Short · Odds Down'}
                  </button>
                )
              })}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label htmlFor="deadline-size" className="min-w-0 text-xs text-muted-foreground">Contracts
                <input id="deadline-size" value={quantity} inputMode="numeric" maxLength={7} aria-invalid={size === null}
                  onChange={event => setQuantity(event.target.value)} className="mt-1.5 w-full rounded-md border bg-background px-2.5 py-2 font-mono text-sm text-foreground outline-none focus:border-ring" />
              </label>
              <label htmlFor="deadline-mark" className="min-w-0 text-xs text-muted-foreground">Settlement scenario (¢)
                <input id="deadline-mark" value={scenario} inputMode="decimal" maxLength={8} aria-invalid={settlement === null}
                  onChange={event => setScenario(event.target.value)} className="mt-1.5 w-full rounded-md border bg-background px-2.5 py-2 font-mono text-sm text-foreground outline-none focus:border-ring" />
              </label>
            </div>
            {(size === null || settlement === null) && <p className="text-xs text-warning">Use a positive whole number of contracts and a mark from 0¢ to 100¢, with up to four decimals.</p>}
          </div>
          <dl className="space-y-3 rounded-lg border bg-background/60 p-4 text-xs">
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Reference entry (YES)</dt><dd className="shrink-0 font-mono">{referencePrice === null ? '—' : `${(referencePrice * 100).toFixed(2)}¢`}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Estimated collateral</dt><dd className="shrink-0 font-mono">{collateral === null ? '—' : `${formatTokenAmount(collateral)} mUSDC`}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Payout at scenario</dt><dd className="shrink-0 font-mono">{payout === null ? '—' : `${formatTokenAmount(payout)} mUSDC`}</dd></div>
            <div className="flex justify-between gap-3 border-t pt-2.5"><dt className="text-muted-foreground">P&L before fees</dt><dd className={cn('shrink-0 font-mono font-semibold', pnl !== null && pnl !== 0n && (pnl > 0n ? 'text-success' : 'text-danger'))}>
              {pnl === null ? '—' : `${pnl > 0n ? '+' : ''}${formatTokenAmount(pnl)} mUSDC`}
            </dd></div>
          </dl>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">Calculator uses the live YES mark as an illustrative entry. At settlement each matched pair pays out 1 mUSDC in total, split between long and short using the time-weighted YES price. Public futures quotes are pending.</p>
      </div>
      <a href={PROOF_URL} target="_blank" rel="noreferrer" className="flex items-center gap-2 border-t bg-background/50 px-5 py-3 text-xs font-medium text-primary hover:bg-primary/5 sm:px-6">
        <ShieldCheck className="size-4" /> View the verified devnet deadline settlement <ArrowUpRight className="size-3" />
      </a>
    </section>
  )
}
