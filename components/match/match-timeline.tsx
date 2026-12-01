import { Goal, Square, ArrowLeftRight, Video, Play, Flag } from 'lucide-react'
import type { TimelineEvent } from '@/types'
import { cn } from '@/lib/utils'

const config: Record<
  TimelineEvent['type'],
  { icon: typeof Goal; color: string; label: string }
> = {
  goal: { icon: Goal, color: 'text-success', label: 'Goal' },
  yellow: { icon: Square, color: 'text-warning', label: 'Yellow Card' },
  red: { icon: Square, color: 'text-danger', label: 'Red Card' },
  sub: { icon: ArrowLeftRight, color: 'text-primary', label: 'Substitution' },
  var: { icon: Video, color: 'text-muted-foreground', label: 'VAR' },
  'match-start': { icon: Play, color: 'text-primary', label: 'Kick-off' },
  'match-end': { icon: Flag, color: 'text-muted-foreground', label: 'Full Time' },
}

export function MatchTimeline({ events }: { events: TimelineEvent[] }) {
  const ordered = [...events].sort((a, b) => b.minute - a.minute)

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
            <div className="flex items-center justify-between">
              <div>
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
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {e.minute}&apos;
              </span>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
