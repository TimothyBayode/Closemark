'use client'

import { Link } from 'react-router-dom'
import { matches, getCompetition } from '@/mock'
import type { Match } from '@/types'
import { LiveDot } from '@/components/shared/status-badge'
import { cn } from '@/lib/utils'

function TickerItem({ match }: { match: Match }) {
  const comp = getCompetition(match.competitionId)
  const isLive = match.status === 'live'

  return (
    <Link
      to={`/matches/${match.id}`}
      className={cn(
        'group flex shrink-0 items-center gap-2 border-r border-border/60 px-4 py-2 text-[13px] transition-colors hover:bg-card/60',
      )}
    >
      <span
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: comp?.color }}
        aria-hidden
      />
      <span className="font-medium text-foreground">{match.home.shortName}</span>
      <span className="font-mono font-semibold tabular-nums text-foreground">
        {match.status === 'upcoming' ? '–' : match.homeScore}
      </span>
      <span className="text-muted-foreground">-</span>
      <span className="font-mono font-semibold tabular-nums text-foreground">
        {match.status === 'upcoming' ? '–' : match.awayScore}
      </span>
      <span className="font-medium text-foreground">{match.away.shortName}</span>

      {isLive ? (
        <span className="ml-1 flex items-center gap-1 font-medium text-danger">
          <LiveDot />
          {match.minute}&apos;
        </span>
      ) : match.status === 'finished' ? (
        <span className="ml-1 rounded bg-muted px-1 text-[10px] font-semibold text-muted-foreground">
          FT
        </span>
      ) : (
        <span className="ml-1 text-[11px] text-muted-foreground">
          {new Date(match.kickoff).toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            timeZone: 'UTC',
          })}
        </span>
      )}
    </Link>
  )
}

export function MatchTicker() {
  // Duplicate the list so the horizontal marquee scroll feels continuous.
  const loop = [...matches, ...matches]

  return (
    <div className="relative hidden h-11 items-center overflow-hidden border-b border-border bg-background/80 backdrop-blur md:flex">
      <div className="group flex overflow-x-auto no-scrollbar">
        <div className="flex animate-[ticker_45s_linear_infinite] hover:[animation-play-state:paused]">
          {loop.map((m, i) => (
            <TickerItem key={`${m.id}-${i}`} match={m} />
          ))}
        </div>
      </div>
      {/* edge fade masks */}
      <div className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-background to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent" />
    </div>
  )
}
