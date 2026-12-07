'use client'

import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { PageLayout, PageHeader, TabBar } from '@/components/layout/page-layout'
import { TeamCrest } from '@/components/shared/team-crest'
import { StatusBadge } from '@/components/shared/status-badge'
import { StatBar } from './stat-bar'
import { MatchTimeline } from './match-timeline'
import { MarketCard } from '@/components/shared/market-card'
import {
  getCompetition,
  getMarketsForMatch,
  matchStats as mockStats,
  timeline as mockTimeline,
} from '@/mock'
import type { Match } from '@/types'

const tabs = ['Overview', 'Activity', 'Statistics', 'Markets', 'Verification']

/**
 * Demo detail view for a sample event market. All values come from the mock
 * dataset: nothing here quotes a live price or claims an on-chain settlement.
 */
export function MatchDetail({ match }: { match: Match }) {
  const [tab, setTab] = useState('Overview')
  const comp = getCompetition(match.competitionId)
  const marketsForMatch = getMarketsForMatch(match.id)

  return (
    <PageLayout>
      <PageHeader />

      <div className="border-b border-warning/30 bg-warning/10 px-4 py-2 text-center text-[11px] text-warning sm:text-xs">
        Sample market · demo data for the planned event-market screens, not a live quote
      </div>

      {/* Market header */}
      <div className="border-b border-border px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-3xl">
          <h1 className="mb-5 text-center text-lg font-semibold leading-snug text-foreground sm:text-xl">
            {match.title ?? `${match.home.name} vs ${match.away.name}`}
          </h1>
          <div className="flex items-center justify-between gap-2 sm:gap-4">
            <OutcomeBlock team={match.home} />
            <div className="flex shrink-0 flex-col items-center gap-2">
              <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: comp?.color }} />
                {comp?.name}
              </span>
              <div className="flex items-center gap-2 font-mono text-3xl font-semibold tabular-nums text-foreground sm:gap-3 sm:text-4xl">
                <span>{match.status === 'upcoming' ? '–' : `${match.homeScore}¢`}</span>
                <span className="text-muted-foreground">/</span>
                <span>{match.status === 'upcoming' ? '–' : `${match.awayScore}¢`}</span>
              </div>
              <StatusBadge status={match.status} minute={match.minute} kickoff={match.kickoff} />
            </div>
            <OutcomeBlock team={match.away} align="right" />
          </div>
          <p className="mt-5 text-center text-[11px] text-muted-foreground">{match.venue}</p>
        </div>
      </div>

      <TabBar tabs={tabs} active={tab} onSelect={setTab} />

      <div className="mx-auto max-w-3xl px-6 py-6">
        {tab === 'Overview' && (
          <div className="space-y-8">
            <SectionBlock title="Market statistics">
              <div className="space-y-4 rounded-lg border border-border bg-card p-5">
                {match.status === 'upcoming' ? (
                  mockStats.slice(0, 4).map((s) => (
                    <div key={s.label}>
                      <div className="mb-1.5 flex items-center justify-between text-sm">
                        <span className="font-mono font-medium tabular-nums text-foreground">–</span>
                        <span className="text-xs text-muted-foreground">{s.label}</span>
                        <span className="font-mono font-medium tabular-nums text-foreground">–</span>
                      </div>
                      <div className="flex h-1.5 gap-1 overflow-hidden rounded-full">
                        <div className="flex-1 rounded-full bg-muted-foreground/20" />
                      </div>
                    </div>
                  ))
                ) : (
                  mockStats.slice(0, 4).map((s) => <StatBar key={s.label} stat={s} />)
                )}
              </div>
            </SectionBlock>
            {match.status !== 'upcoming' && (
              <SectionBlock title="Recent activity">
                <MatchTimeline events={mockTimeline.slice(0, 4)} />
              </SectionBlock>
            )}
          </div>
        )}

        {tab === 'Activity' &&
          (match.status === 'upcoming' ? (
            <div className="flex items-center justify-center rounded-lg border border-dashed border-border py-16">
              <p className="text-sm text-muted-foreground">Market not open yet</p>
            </div>
          ) : (
            <MatchTimeline events={mockTimeline} />
          ))}

        {tab === 'Statistics' && (
          <div className="space-y-4 rounded-lg border border-border bg-card p-5">
            {match.status === 'upcoming'
              ? mockStats.map((s) => (
                  <div key={s.label}>
                    <div className="mb-1.5 flex items-center justify-between text-sm">
                      <span className="font-mono font-medium tabular-nums text-foreground">–</span>
                      <span className="text-xs text-muted-foreground">{s.label}</span>
                      <span className="font-mono font-medium tabular-nums text-foreground">–</span>
                    </div>
                    <div className="flex h-1.5 gap-1 overflow-hidden rounded-full">
                      <div className="flex-1 rounded-full bg-muted-foreground/20" />
                    </div>
                  </div>
                ))
              : mockStats.map((s) => <StatBar key={s.label} stat={s} />)}
          </div>
        )}

        {tab === 'Markets' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {marketsForMatch.length ? (
              marketsForMatch.map((m) => <MarketCard key={m.id} market={m} />)
            ) : (
              <p className="text-sm text-muted-foreground">No sample markets for this event.</p>
            )}
          </div>
        )}

        {tab === 'Verification' && (
          <div className="rounded-lg border border-border bg-card p-5">
            <div className="flex items-center gap-2 text-muted-foreground">
              <ShieldCheck className="h-5 w-5" />
              <span className="text-sm font-medium">Settlement proof (sample)</span>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              In production a designated resolver attests the observation window and the payout is
              verifiable on chain. These values are demo data for this screen.
            </p>
            <div className="mt-4 space-y-2 font-mono text-[12px]">
              <ProofRow label="Merkle root" value="0x8f2a…c41b" />
              <ProofRow label="Proof hash" value="0x3d9e…77af" />
              <ProofRow label="Network" value="Solana devnet" />
              <ProofRow label="Status" value="Demo record" />
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              Live settlement evidence for the Fed contract is on its market page.
            </p>
          </div>
        )}
      </div>
    </PageLayout>
  )
}

function OutcomeBlock({
  team,
  align = 'left',
}: {
  team: Match['home']
  align?: 'left' | 'right'
}) {
  return (
    <div
      className={`flex min-w-0 flex-1 items-center gap-2 sm:gap-3 ${
        align === 'right' ? 'flex-row-reverse text-right' : ''
      }`}
    >
      <TeamCrest team={team} size="lg" />
      <span className="truncate text-sm font-semibold text-foreground sm:text-base">{team.name}</span>
    </div>
  )
}

function SectionBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h2>
      {children}
    </div>
  )
}

function ProofRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between rounded-md border border-border/70 bg-background/40 px-3 py-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-foreground">{value}</span>
    </div>
  )
}
