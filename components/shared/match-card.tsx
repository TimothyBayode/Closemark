'use client'

import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ArrowUpRight } from 'lucide-react'
import type { Match } from '@/types'
import { getCompetition } from '@/mock'
import { TeamCrest } from './team-crest'
import { StatusBadge } from './status-badge'

export function MatchCard({ match }: { match: Match }) {
  const comp = getCompetition(match.competitionId)
  const showScore = match.status !== 'upcoming'

  return (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
    >
      <Link
        to={`/matches/${match.id}`}
        className="group block rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary/40"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
              {match.title ?? `${match.home.name} vs ${match.away.name}`}
            </p>
            <span className="mt-1 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: comp?.color }}
              />
              {comp?.shortName}
            </span>
          </div>
          <StatusBadge status={match.status} minute={match.minute} kickoff={match.kickoff} />
        </div>

        <div className="space-y-2.5">
          <OutcomeRow team={match.home} mark={match.homeScore} show={showScore} />
          <OutcomeRow team={match.away} mark={match.awayScore} show={showScore} />
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-3">
          <span className="truncate text-[11px] text-muted-foreground">{match.venue}</span>
          <span className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary opacity-0 transition-opacity group-hover:opacity-100">
            Open market <ArrowUpRight className="h-3 w-3" />
          </span>
        </div>
      </Link>
    </motion.div>
  )
}

function OutcomeRow({
  team,
  mark,
  show,
}: {
  team: Match['home']
  mark: number
  show: boolean
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2.5">
        <TeamCrest team={team} size="sm" />
        <span className="text-sm font-medium text-foreground">{team.name}</span>
      </div>
      <span
        className={
          show
            ? team.id === 'yes'
              ? 'font-mono text-sm font-semibold tabular-nums text-success'
              : 'font-mono text-sm font-semibold tabular-nums text-danger'
            : 'font-mono text-sm font-semibold tabular-nums text-muted-foreground'
        }
      >
        {show ? `${mark}¢` : '–'}
      </span>
    </div>
  )
}
