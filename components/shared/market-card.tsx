'use client'

import { useState } from 'react'
import { motion } from 'framer-motion'
import { X } from 'lucide-react'
import type { Market, MarketOutcome } from '@/types'
import { getMatch, getCompetition } from '@/mock'
import { formatCompact } from '@/utils/format'
import { cn } from '@/lib/utils'

const PRESETS = [10, 20, 50, 100]

export function MarketCard({ market }: { market: Market }) {
  const match = getMatch(market.matchId)
  const comp = match ? getCompetition(match.competitionId) : undefined
  const [picking, setPicking] = useState<MarketOutcome | null>(null)

  return (
    <>
      <motion.div
        whileHover={{ y: -2 }}
        transition={{ type: 'spring', stiffness: 400, damping: 30 }}
        className="rounded-lg border border-border bg-card p-4"
      >
        <div className="mb-3 flex items-start justify-between">
          <div className="min-w-0">
            <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
              {match?.title ?? (match ? `${match.home.name} vs ${match.away.name}` : 'Sample market')}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: comp?.color }}
              />
              {comp?.shortName} · {market.type}
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          {market.outcomes.map((o) => (
            <button
              key={o.id}
              onClick={() => setPicking(o)}
              className={cn(
                'flex w-full items-center justify-between rounded-md border border-border bg-background/40 px-3 py-2 text-left transition-colors',
                'hover:border-primary/50 hover:bg-primary/5',
              )}
            >
              <div className="flex items-center gap-2">
                <span className="text-sm text-foreground">{o.label}</span>
                <span className="text-[11px] text-muted-foreground">
                  {(o.probability * 100).toFixed(0)}%
                </span>
              </div>
              <span className="font-mono text-sm font-semibold tabular-nums text-primary">
                {o.odds.toFixed(2)}
              </span>
            </button>
          ))}
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-border/70 pt-3 text-[11px] text-muted-foreground">
          <span>Sample market · demo data</span>
          <span>Liquidity {formatCompact(market.liquidity)}</span>
        </div>
      </motion.div>

      {picking && (
        <PredictModal
          matchLabel={match?.title ?? 'Sample market'}
          compColor={comp?.color}
          outcome={picking}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  )
}

function PredictModal({
  matchLabel,
  compColor,
  outcome,
  onClose,
}: {
  matchLabel: string
  compColor?: string
  outcome: MarketOutcome
  onClose: () => void
}) {
  const [stake, setStake] = useState<number | ''>(10)

  const parsed = stake === '' ? 0 : stake
  const payout = parsed * outcome.odds
  const profit = payout - parsed

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="relative w-full max-w-sm rounded-lg border border-border bg-background p-6 shadow-lg">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 className="text-lg font-semibold text-foreground">Place prediction (demo)</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Sample ticket. Nothing is submitted and no funds move.
        </p>

        {/* Match + outcome summary */}
        <div className="mt-4 rounded-md border border-border bg-card p-3">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {compColor && (
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: compColor }} />
            )}
            {matchLabel}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-sm font-medium text-foreground">{outcome.label}</span>
            <span className="font-mono text-sm font-semibold tabular-nums text-primary">
              {outcome.odds.toFixed(2)}
            </span>
          </div>
        </div>

        {/* Stake input */}
        <div className="mt-4">
          <label className="mb-1.5 block text-sm font-medium text-foreground">
            Stake (USDC)
          </label>
          <input
            type="number"
            min={0}
            step={1}
            value={stake}
            onChange={(e) => {
              const v = e.target.value
              setStake(v === '' ? '' : Math.max(0, Number(v)))
            }}
            placeholder="Enter amount"
            className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </div>

        {/* Preset chips */}
        <div className="mt-3 flex gap-2">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setStake(p)}
              className={cn(
                'flex-1 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors',
                stake === p
                  ? 'border-primary/50 bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              ${p}
            </button>
          ))}
        </div>

        {/* Potential payout */}
        <div className="mt-4 space-y-1.5 rounded-md border border-border bg-card p-3">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Potential payout</span>
            <span className="font-mono font-semibold tabular-nums text-foreground">
              ${payout.toFixed(2)}
            </span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Profit</span>
            <span className="font-mono font-semibold tabular-nums text-success">
              +${profit.toFixed(2)}
            </span>
          </div>
        </div>

        {/* Predict button */}
        <button
          type="button"
          disabled={parsed <= 0}
          onClick={() => {
            // TODO: submit prediction
            onClose()
          }}
          className="mt-5 w-full rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Close demo ticket
        </button>
      </div>
    </div>
  )
}
