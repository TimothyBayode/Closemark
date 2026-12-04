import type { Series } from '@/lib/deadline-quote'

/** The service's quote lifetime, in seconds; a quote must survive the cutoff. */
export const QUOTE_TTL_SECONDS = 30
/** Extra headroom so a quote is not issued into a cutoff it cannot clear. */
const CUTOFF_BUFFER_SECONDS = 15

export interface Tradability {
  tradable: boolean
  reason: string | null
  /** Series cutoff in epoch seconds, when one is scheduled. */
  cutoff: number | null
  secondsToCutoff: number | null
}

/**
 * Decides whether a new long/short may be quoted right now. Deliberately strict:
 * a quote that cannot clear the cutoff is worse than no button at all.
 */
export function tradabilityFor(series: Series | null, now = Date.now()): Tradability {
  if (!series) return { tradable: false, reason: 'No series available.', cutoff: null, secondsToCutoff: null }
  const cutoff = series.schedule?.cutoff ?? null
  const secondsToCutoff = cutoff === null ? null : cutoff - Math.floor(now / 1000)

  if (series.state === 'draft') {
    return { tradable: false, reason: 'Series is still a draft.', cutoff, secondsToCutoff }
  }
  if (series.state === 'closed') return { tradable: false, reason: 'Series closed.', cutoff, secondsToCutoff }
  if (series.state !== 'open') {
    return { tradable: false, reason: 'Series unavailable.', cutoff, secondsToCutoff }
  }
  if (cutoff === null) return { tradable: false, reason: 'No approved schedule.', cutoff, secondsToCutoff }
  if (secondsToCutoff !== null && secondsToCutoff < QUOTE_TTL_SECONDS + CUTOFF_BUFFER_SECONDS) {
    return { tradable: false, reason: 'Too close to the cutoff to quote safely.', cutoff, secondsToCutoff }
  }
  const long = BigInt(series.availableContracts.long)
  const short = BigInt(series.availableContracts.short)
  if (long === 0n && short === 0n) return { tradable: false, reason: 'No contracts available.', cutoff, secondsToCutoff }
  return { tradable: true, reason: null, cutoff, secondsToCutoff }
}

/** "6h 12m" style countdown for a cutoff, or null when there is none. */
export function formatCutoffIn(seconds: number | null): string | null {
  if (seconds === null) return null
  if (seconds <= 0) return 'closed'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m ${seconds % 60}s`
  return `${seconds}s`
}

export interface WindowCopy {
  label: string
  tone: 'open' | 'warning' | 'muted'
  /** True only when a quote issued now would still clear the cutoff. */
  tradable: boolean
}

/**
 * One line describing whether a headline can be traded right now. The cutoff is
 * the only thing that decides it: a story published after a window closed (or a
 * story about a series with no approved window) is informational, not tradable.
 */
export function windowCopyFor(series: Series | null, now = Date.now()): WindowCopy {
  const tradability = tradabilityFor(series, now)
  if (!series) return { label: 'Deadline future unavailable', tone: 'muted', tradable: false }
  if (series.state === 'draft') return { label: 'Draft · no tradable window', tone: 'muted', tradable: false }
  if (series.state === 'closed') return { label: 'Deadline window closed', tone: 'muted', tradable: false }
  if (tradability.cutoff === null) return { label: 'No approved schedule', tone: 'muted', tradable: false }
  const timeLeft = formatCutoffIn(tradability.secondsToCutoff)
  const closesAt = new Date(tradability.cutoff * 1000)
  const clock = `${String(closesAt.getUTCHours()).padStart(2, '0')}:${String(closesAt.getUTCMinutes()).padStart(2, '0')} UTC`
  if (!tradability.tradable) {
    return { label: `Cutoff ${clock} · too close to quote`, tone: 'warning', tradable: false }
  }
  return { label: `Tradable until ${clock} · ${timeLeft} left`, tone: 'open', tradable: true }
}
