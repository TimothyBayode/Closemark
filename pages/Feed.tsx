import { useState, useEffect } from 'react'
import { Home, TrendingUp, TrendingDown, Loader2 } from 'lucide-react'
import { PageLayout, PageHeader } from '@/components/layout/page-layout'
import { DashboardPanel } from '@/components/panels/dashboard-panel'
import { Section } from '@/components/shared/section'
import { MatchCard } from '@/components/shared/match-card'
import { MarketCard } from '@/components/shared/market-card'
import { CommunityPostCard } from '@/components/shared/community-post'
import { ProofCard } from '@/components/shared/proof-card'
import { fetchFixtures, fetchOddsForFixture } from '@/services'
import { posts, settlements } from '@/mock'
import type { Match, Market } from '@/types'

const oddsChanges = [
  { label: 'MCI vs LIV · Over 2.5', from: 1.95, to: 2.05, up: true },
  { label: 'BAR vs MAD · BTTS Yes', from: 1.34, to: 1.28, up: false },
  { label: 'MUN vs CHE · Man Utd', from: 1.5, to: 1.42, up: false },
  { label: 'BAY vs DOR · Draw', from: 3.0, to: 3.2, up: true },
]

export default function FeedPage() {
  const [fixtures, setFixtures] = useState<Match[]>([])
  const [fixturesLoading, setFixturesLoading] = useState(true)
  const [trendingMarkets, setTrendingMarkets] = useState<Market[]>([])
  const [marketsLoading, setMarketsLoading] = useState(true)

  useEffect(() => {
    setFixturesLoading(true)
    fetchFixtures()
      .then(setFixtures)
      .catch(() => setFixtures([]))
      .finally(() => setFixturesLoading(false))
  }, [])

  useEffect(() => {
    setMarketsLoading(true)
    fetchFixtures()
      .then((all) => {
        const ids = all.slice(0, 2).map((m) => m.id)
        return Promise.all(
          ids.map((id) =>
            fetchOddsForFixture(id).catch(() => [] as Market[]),
          ),
        )
      })
      .then((results) => setTrendingMarkets(results.flat()))
      .catch(() => setTrendingMarkets([]))
      .finally(() => setMarketsLoading(false))
  }, [])

  const liveMatches = fixtures.filter((m) => m.status === 'live')

  return (
    <PageLayout panel={<DashboardPanel />}>
      <PageHeader
        breadcrumb={
          <span className="flex items-center gap-2">
            <Home className="h-4 w-4" />
            Feed
          </span>
        }
      />

      <div className="mx-auto max-w-3xl px-6 py-6">
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Good afternoon, bcb
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Here&apos;s what&apos;s moving across football prediction markets today.
          </p>
        </div>

        <Section title="Featured Live Matches">
          {fixturesLoading ? (
            <div className="flex items-center justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : liveMatches.length === 0 ? (
            <p className="text-sm text-muted-foreground">No live matches right now.</p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {liveMatches.map((m) => (
                <MatchCard key={m.id} match={m} />
              ))}
            </div>
          )}
        </Section>

        <Section title="Trending Prediction Markets">
          {marketsLoading ? (
            <div className="flex items-center justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : trendingMarkets.length === 0 ? (
            <p className="text-sm text-muted-foreground">No markets available.</p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {trendingMarkets.slice(0, 2).map((m) => (
                <MarketCard key={m.id} market={m} />
              ))}
            </div>
          )}
        </Section>

        <Section title="Latest Odds Changes">
          <div className="divide-y divide-border rounded-lg border border-border bg-card">
            {oddsChanges.map((o) => (
              <div key={o.label} className="flex items-center justify-between px-4 py-3">
                <span className="text-sm text-foreground">{o.label}</span>
                <span
                  className={`flex items-center gap-1.5 font-mono text-sm tabular-nums ${
                    o.up ? 'text-success' : 'text-danger'
                  }`}
                >
                  <span className="text-muted-foreground">{o.from.toFixed(2)}</span>
                  {o.up ? (
                    <TrendingUp className="h-3.5 w-3.5" />
                  ) : (
                    <TrendingDown className="h-3.5 w-3.5" />
                  )}
                  {o.to.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Community Activity">
          <div className="space-y-3">
            {posts.map((p) => (
              <CommunityPostCard key={p.id} post={p} />
            ))}
          </div>
        </Section>

        <Section title="Recent Settlements">
          <div className="grid grid-cols-1 gap-3">
            {settlements.map((s) => (
              <ProofCard key={s.id} settlement={s} />
            ))}
          </div>
        </Section>
      </div>
    </PageLayout>
  )
}