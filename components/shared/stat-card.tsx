'use client'

import { motion } from 'framer-motion'
import { useCountUp } from '@/hooks/use-count-up'
import { cn } from '@/lib/utils'

/**
 * Compact metric tile with an animated count-up value.
 * `format` lets callers control how the animated number renders.
 */
export function StatCard({
  label,
  value,
  suffix,
  prefix,
  format = (n) => Math.round(n).toLocaleString(),
  trend,
  className,
}: {
  label: string
  value: number
  suffix?: string
  prefix?: string
  format?: (n: number) => string
  trend?: { value: string; positive: boolean }
  className?: string
}) {
  const animated = useCountUp(value)

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className={cn(
        'rounded-lg border border-border bg-card p-4',
        className,
      )}
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="font-mono text-xl font-semibold tabular-nums tracking-tight text-foreground">
          {prefix}
          {format(animated)}
          {suffix}
        </span>
        {trend ? (
          <span
            className={cn(
              'text-xs font-medium',
              trend.positive ? 'text-success' : 'text-danger',
            )}
          >
            {trend.value}
          </span>
        ) : null}
      </div>
    </motion.div>
  )
}
