'use client'

import { useState } from 'react'
import { PageLayout, PageHeader, TabBar } from '@/components/layout/page-layout'
import { MatchCard } from '@/components/shared/match-card'
import { competitions, matches } from '@/mock'
import type { MatchStatus } from '@/types'
import { cn } from '@/lib/utils'

const statusTabs: { label: string; value: MatchStatus }[] = [
  { label: 'Live', value: 'live' },
  { label: 'Upcoming', value: 'upcoming' },
  { label: 'Settled', value: 'finished' },
]

export default function MatchesPage() {
  const [status, setStatus] = useState('Live')
  const [competition, setCompetition] = useState<string | null>(null)

  const activeStatus = statusTabs.find((t) => t.label === status)!.value

  const filtered = matches.filter(
    (m) =>
      m.status === activeStatus &&
      (competition === null || m.competitionId === competition),
  )

  return (
    <PageLayout>
      <PageHeader />
      <TabBar
        tabs={statusTabs.map((t) => t.label)}
        active={status}
        onSelect={setStatus}
      />

      <div className="border-b border-warning/30 bg-warning/10 px-6 py-2 text-center text-[11px] text-warning sm:text-xs">
        Sample markets · demo data for the planned event-market screens, not live quotes
      </div>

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

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border py-16 text-center text-sm text-muted-foreground">
            No {status.toLowerCase()} sample markets for this category.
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
