'use client'

import { useState, useEffect } from 'react'
import { Goal, Loader2 } from 'lucide-react'
import { PageLayout, PageHeader, TabBar } from '@/components/layout/page-layout'
import { MatchCard } from '@/components/shared/match-card'
import { DashboardPanel } from '@/components/panels/dashboard-panel'
import { competitions } from '@/mock'
import { fetchFixtures } from '@/services'
import type { Match, MatchStatus } from '@/types'
import { cn } from '@/lib/utils'

const statusTabs: { label: string; value: MatchStatus }[] = [
  { label: 'Live', value: 'live' },
  { label: 'Upcoming', value: 'upcoming' },
  { label: 'Finished', value: 'finished' },
]

export default function MatchesPage() {
  const [status, setStatus] = useState('Live')
  const [competition, setCompetition] = useState<string | null>(null)
  const [fixtures, setFixtures] = useState<Match[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    fetchFixtures()
      .then(setFixtures)
      .catch(() => setFixtures([]))
      .finally(() => setLoading(false))
  }, [])

  const activeStatus = statusTabs.find((t) => t.label === status)!.value

  const filtered = fixtures.filter(
    (m) =>
      m.status === activeStatus &&
      (competition === null || m.competitionId === competition),
  )

  return (
    <PageLayout panel={<DashboardPanel />}>
      <PageHeader
        breadcrumb={
          <span className="flex items-center gap-2">
            <Goal className="h-4 w-4" />
            Matches
          </span>
        }
      />
      <TabBar
        tabs={statusTabs.map((t) => t.label)}
        active={status}
        onSelect={setStatus}
      />

      <div className="mx-auto max-w-4xl px-6 py-6">
        <div className="mb-6 flex flex-wrap gap-2">
          <FilterChip
            label="All"
            active={competition === null}
            onClick={() => setCompetition(null)}
          />
          {competitions.map((c) => (
            <FilterChip
              key={c.id}
              label={c.shortName}
              color={c.color}
              active={competition === c.id}
              onClick={() => setCompetition(c.id)}
            />
          ))}
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border py-16 text-center text-sm text-muted-foreground">
            No {status.toLowerCase()} matches for this competition.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {filtered.map((m) => (
              <MatchCard key={m.id} match={m} />
            ))}
          </div>
        )}
      </div>
    </PageLayout>
  )
}

function FilterChip({
  label,
  color,
  active,
  onClick,
}: {
  label: string
  color?: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] transition-colors',
        active
          ? 'border-primary/50 bg-primary/10 text-primary'
          : 'border-border bg-card text-muted-foreground hover:text-foreground',
      )}
    >
      {color ? (
        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
      ) : null}
      {label}
    </button>
  )
}
