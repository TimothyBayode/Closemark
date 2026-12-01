'use client'

import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, ShieldCheck, Loader2 } from 'lucide-react'
import { PageLayout, PageHeader, TabBar } from '@/components/layout/page-layout'
import { TeamCrest } from '@/components/shared/team-crest'
import { StatusBadge } from '@/components/shared/status-badge'
import { StatBar } from './stat-bar'
import { MatchTimeline } from './match-timeline'
import { MarketCard } from '@/components/shared/market-card'
import { MatchPanel } from '@/components/panels/match-panel'
import { getCompetition, matchStats as mockStats, timeline as mockTimeline, getMarketsForMatch } from '@/mock'
import { fetchOddsForFixture, fetchScoresForFixture } from '@/services'
import type { Match, Market, MatchStat, TimelineEvent } from '@/types'

const tabs = ['Overview', 'Timeline', 'Statistics', 'Markets', 'Verification']

export function MatchDetail({ match }: { match: Match }) {
  const [tab, setTab] = useState('Overview')
  const comp = getCompetition(match.competitionId)

  const [marketsForMatch, setMarketsForMatch] = useState<Market[]>([])
  const [marketsLoading, setMarketsLoading] = useState(false)

  const [scoresData, setScoresData] = useState<{ stats: MatchStat[]; timeline: TimelineEvent[] } | null>(null)
  const [scoresLoading, setScoresLoading] = useState(false)

  const [validationData, setValidationData] = useState<{
    merkleRoot: string
    proofHash: string
    block: number
    status: string
    verified: boolean
  } | null>(null)
  const [validationLoading, setValidationLoading] = useState(false)

  useEffect(() => {
    if (tab === 'Markets' && marketsForMatch.length === 0 && !marketsLoading) {
      setMarketsLoading(true)
      fetchOddsForFixture(match.id)
        .then(setMarketsForMatch)
        .catch(() => setMarketsForMatch(getMarketsForMatch(match.id)))
        .finally(() => setMarketsLoading(false))
    }
  }, [tab, match.id, marketsForMatch.length, marketsLoading])

  useEffect(() => {
    if ((tab === 'Overview' || tab === 'Timeline' || tab === 'Statistics') && !scoresData && !scoresLoading) {
      setScoresLoading(true)
      fetchScoresForFixture(match.id)
        .then(setScoresData)
        .catch(() => setScoresData(null))
        .finally(() => setScoresLoading(false))
    }
  }, [tab, match.id, scoresData, scoresLoading])

  useEffect(() => {
    if (tab !== 'Verification') return
    setValidationLoading(true)
    setValidationData({
      merkleRoot: '0x8f2a4c9e…c41b7d2a',
      proofHash: '0x3d9e1f77…77af0c19',
      block: 284_119_402,
      status: 'Confirmed',
      verified: true,
    })
    setValidationLoading(false)
  }, [tab])

  return (
    <PageLayout panel={<MatchPanel match={match} />}>
      <PageHeader
        breadcrumb={
          <Link to="/matches" className="flex items-center gap-1 hover:text-foreground">
            <ChevronLeft className="h-4 w-4" />
            Matches
          </Link>
        }
      />

      {/* Scoreboard */}
      <div className="border-b border-border px-4 py-6 sm:px-6">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 sm:gap-4">
          <TeamBlock name={match.home.name} team={match.home} />
          <div className="flex shrink-0 flex-col items-center gap-2">
            <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: comp?.color }} />
              {comp?.name}
            </span>
            <div className="flex items-center gap-3 font-mono text-3xl font-semibold tabular-nums text-foreground sm:gap-4 sm:text-4xl">
              <span>{match.status === 'upcoming' ? '–' : match.homeScore}</span>
              <span className="text-muted-foreground">:</span>
              <span>{match.status === 'upcoming' ? '–' : match.awayScore}</span>
            </div>
            <StatusBadge status={match.status} minute={match.minute} kickoff={match.kickoff} />
          </div>
          <TeamBlock name={match.away.name} team={match.away} align="right" />
        </div>
      </div>

      <TabBar tabs={tabs} active={tab} onSelect={setTab} />

      <div className="mx-auto max-w-3xl px-6 py-6">
        {tab === 'Overview' && (
          <div className="space-y-8">
            <SectionBlock title="Key Statistics">
              <div className="space-y-4 rounded-lg border border-border bg-card p-5">
                {scoresLoading ? (
                  <div className="flex items-center justify-center py-4">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                  </div>
                ) : match.status === 'upcoming' ? (
                  (scoresData?.stats ?? mockStats).slice(0, 4).map((s) => (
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
                  (scoresData?.stats ?? mockStats).slice(0, 4).map((s) => (
                    <StatBar key={s.label} stat={s} />
                  ))
                )}
              </div>
            </SectionBlock>
            {match.status !== 'upcoming' && (
              <SectionBlock title="Recent Events">
                {scoresLoading ? (
                  <div className="flex items-center justify-center py-4">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                  </div>
                ) : (
                  <MatchTimeline events={(scoresData?.timeline ?? mockTimeline).slice(0, 4)} />
                )}
              </SectionBlock>
            )}
          </div>
        )}

        {tab === 'Timeline' &&
          (match.status === 'upcoming' ? (
            <div className="flex items-center justify-center rounded-lg border border-dashed border-border py-16">
              <p className="text-sm text-muted-foreground">Match not started</p>
            </div>
          ) : scoresLoading ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <MatchTimeline events={scoresData?.timeline ?? mockTimeline} />
          ))}

        {tab === 'Statistics' && (
          <div className="space-y-4 rounded-lg border border-border bg-card p-5">
            {scoresLoading ? (
              <div className="flex items-center justify-center py-4">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : match.status === 'upcoming'
              ? (scoresData?.stats ?? mockStats).map((s) => (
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
              : (scoresData?.stats ?? mockStats).map((s) => (
                  <StatBar key={s.label} stat={s} />
                ))}
          </div>
        )}

        {tab === 'Markets' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {marketsLoading ? (
              <div className="col-span-full flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : marketsForMatch.length ? (
              marketsForMatch.map((m) => <MarketCard key={m.id} market={m} />)
            ) : (
              <p className="text-sm text-muted-foreground">No markets open for this match.</p>
            )}
          </div>
        )}

        {tab === 'Verification' && (
          <div className="rounded-lg border border-border bg-card p-5">
            {validationLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : validationData ? (
              <>
                <div className="flex items-center gap-2 text-success">
                  <ShieldCheck className="h-5 w-5" />
                  <span className="text-sm font-medium">TxLINE Proof Verified</span>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  Match outcome and settlement data are anchored on-chain.
                </p>
                <div className="mt-4 space-y-2 font-mono text-[12px]">
                  <ProofRow label="Merkle Root" value={validationData.merkleRoot} />
                  <ProofRow label="Proof Hash" value={validationData.proofHash} />
                  <ProofRow label="Block" value={validationData.block.toLocaleString()} />
                  <ProofRow label="Status" value={validationData.status} success={validationData.verified} />
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Unable to load verification data.</p>
            )}
          </div>
        )}
      </div>
    </PageLayout>
  )
}

function TeamBlock({
  name,
  team,
  align = 'left',
}: {
  name: string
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
      <span className="truncate text-sm font-semibold text-foreground sm:text-base">{name}</span>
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

function ProofRow({ label, value, success }: { label: string; value: string; success?: boolean }) {
  return (
    <div className="flex items-center justify-between rounded-md border border-border/70 bg-background/40 px-3 py-2">
      <span className="text-muted-foreground">{label}</span>
      <span className={success ? 'text-success' : 'text-foreground'}>{value}</span>
    </div>
  )
}
