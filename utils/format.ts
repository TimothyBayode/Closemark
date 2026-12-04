// Small formatting helpers used across the app.

export function formatCurrency(value: number, currency = 'USDC'): string {
  const formatted = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: value >= 1000 ? 0 : 2,
  }).format(value)
  return `${formatted} ${currency}`
}

export function formatCompact(value: number): string {
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value)
}

export function formatPercent(value: number, digits = 0): string {
  return `${value.toFixed(digits)}%`
}

const marketTime = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC',
})

export function formatMarketTime(timestamp: number): string {
  return `${marketTime.format(timestamp)} UTC`
}

export function formatOutcomePrice(price: number | null): string {
  return price === null ? '—' : `${(price * 100).toFixed(2)}¢`
}

export function formatKickoff(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleString('en-US', {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function oddsToProbability(odds: number): number {
  return odds > 0 ? 1 / odds : 0
}
