import { TrendingUp, TrendingDown, Minus, ArrowLeftRight, Newspaper, Play, Flag } from 'lucide-react'
import type { TimelineEvent } from '@/types'
import { cn } from '@/lib/utils'

/**
 * The stored event types are the legacy football ones; here they describe
 * market activity: large and small marks, positions, source updates and the
 * open/settle bookends.
 */
const config: Record<
  TimelineEvent['type'],
  { icon: typeof TrendingUp; color: string; label: string }
> = {
  goal: { icon: TrendingUp, color: 'text-success', label: 'Big move' },
  yellow: { icon: Minus, color: 'text-warning', label: 'Small move' },
  red: { icon: TrendingDown, color: 'text-danger', label: 'Move down' },
  sub: { icon: ArrowLeftRight, color: 'text-primary', label: 'Position' },
  var: { icon: Newspaper, color: 'text-muted-foreground', label: 'Source' },
  'match-start': { icon: Play, color: 'text-primary', label: 'Market opened' },
  'match-end': { icon: Flag, color: 'text-muted-foreground', label: 'Market settled' },
}

export function MatchTimeline({ events }: { events: TimelineEvent[] }) {
  const ordered = [...events].sort((a, b) => a.minute - b.minute)

  return (
    <ol className="relative space-y-4 border-l border-border pl-6">
      {ordered.map((e) => {
        const c = config[e.type]
        const Icon = c.icon
        const isBookend = e.type === 'match-start' || e.type === 'match-end'
        return (
          <li key={e.id} className="relative">
            <span
              className={cn(
                'absolute -left-[31px] flex h-5 w-5 items-center justify-center rounded-full border border-border',
                isBookend ? 'bg-background' : 'bg-card',
                c.color,
              )}
            >
              <Icon className="h-3 w-3" />
            </span>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                {isBookend ? (
                  <p className="text-sm font-medium text-foreground">{c.label}</p>
                ) : (
                  <>
                    <p className="text-sm font-medium text-foreground">
                      {e.player}
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        {c.label}
                      </span>
                    </p>
                    {e.detail ? (
                      <p className="text-xs text-muted-foreground">{e.detail}</p>
                    ) : null}
                  </>
                )}
              </div>
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                {ago(e.minute)}
              </span>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** `minute` is minutes before now, so it reads as an age rather than a clock. */
function ago(minute: number): string {
  if (minute < 60) return `${minute}m ago`
  const hours = Math.floor(minute / 60)
  const rest = minute % 60
  return rest ? `${hours}h ${rest}m ago` : `${hours}h ago`
}
