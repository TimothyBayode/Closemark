'use client'

import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ArrowUpRight } from 'lucide-react'
import type { Match } from '@/types'
import { getCompetition } from '@/mock'
import { TeamCrest } from './team-crest'
import { StatusBadge } from './status-badge'
import { formatKickoff } from '@/utils/format'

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
        <div className="mb-3 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: comp?.color }}
            />
            {comp?.shortName}
          </span>
          <StatusBadge status={match.status} minute={match.minute} kickoff={match.kickoff} />
        </div>

        <div className="space-y-2.5">
          <TeamRow team={match.home} score={match.homeScore} show={showScore} />
          <TeamRow team={match.away} score={match.awayScore} show={showScore} />
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-border/70 pt-3">
          <span className="text-[11px] text-muted-foreground">
            {match.status === 'upcoming' ? formatKickoff(match.kickoff) : match.venue}
          </span>
          <span className="flex items-center gap-1 text-[11px] font-medium text-primary opacity-0 transition-opacity group-hover:opacity-100">
            Open Match <ArrowUpRight className="h-3 w-3" />
          </span>
        </div>
      </Link>
    </motion.div>
  )
}

function TeamRow({
  team,
  score,
  show,
}: {
  team: Match['home']
  score: number
  show: boolean
}) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2.5">
        <TeamCrest team={team} size="sm" />
        <span className="text-sm font-medium text-foreground">{team.name}</span>
      </div>
      <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
        {show ? score : '–'}
      </span>
    </div>
  )
}
