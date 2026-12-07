'use client'

import { motion } from 'framer-motion'
import type { MatchStat } from '@/types'

/** Horizontal comparison bar for a single match statistic. */
export function StatBar({ stat }: { stat: MatchStat }) {
  const total = stat.home + stat.away || 1
  const homePct = (stat.home / total) * 100

  const fmt = (v: number) =>
    stat.unit === '%'
      ? `${v}%`
      : stat.unit === 'xg'
        ? v.toFixed(1)
        : v.toLocaleString('en-US')

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-sm">
        <span className="font-mono font-medium tabular-nums text-foreground">
          {fmt(stat.home)}
        </span>
        <span className="text-xs text-muted-foreground">{stat.label}</span>
        <span className="font-mono font-medium tabular-nums text-foreground">
          {fmt(stat.away)}
        </span>
      </div>
      <div className="flex h-1.5 gap-1 overflow-hidden rounded-full">
        <motion.div
          className="rounded-full bg-primary"
          initial={{ width: 0 }}
          animate={{ width: `${homePct}%` }}
          transition={{ duration: 0.7, ease: 'easeOut' }}
        />
        <motion.div
          className="flex-1 rounded-full bg-muted-foreground/40"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.7 }}
        />
      </div>
    </div>
  )
}
