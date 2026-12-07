'use client'

import { motion } from 'framer-motion'
import type { MatchStatus } from '@/types'
import { cn } from '@/lib/utils'

/** Pulsing dot used to mark a market that is actively trading. */
export function LiveDot({ className }: { className?: string }) {
  return (
    <span className={cn('relative inline-flex h-1.5 w-1.5', className)}>
      <motion.span
        className="absolute inline-flex h-full w-full rounded-full bg-danger"
        animate={{ scale: [1, 2.4], opacity: [0.6, 0] }}
        transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
      />
      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-danger" />
    </span>
  )
}

export function StatusBadge({ status, kickoff }: { status: MatchStatus; minute?: number; kickoff?: string }) {
  if (status === 'live') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-danger/10 px-1.5 py-0.5 text-[11px] font-medium text-danger">
        <LiveDot />
        TRADING
      </span>
    )
  }
  if (status === 'finished') {
    return (
      <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
        SETTLED
      </span>
    )
  }

  const label = getDayLabel(kickoff)
  if (!label) return null

  return (
    <span className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
      {label}
    </span>
  )
}

function getDayLabel(kickoff?: string): string | null {
  if (!kickoff) return 'SOON'
  const d = new Date(kickoff)
  const now = new Date()

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const tomorrow = new Date(today)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const kickoffDate = new Date(d.getFullYear(), d.getMonth(), d.getDate())

  if (kickoffDate.getTime() === today.getTime()) return 'Today'
  if (kickoffDate.getTime() === tomorrow.getTime()) return 'Tomorrow'
  if (Number.isNaN(kickoffDate.getTime())) return null
  return kickoffDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
