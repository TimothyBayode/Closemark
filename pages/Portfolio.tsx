'use client'

import { useState, useEffect } from 'react'
import { Loader2 } from 'lucide-react'
import { PageLayout, PageHeader, TabBar } from '@/components/layout/page-layout'
import { PortfolioPanel } from '@/components/panels/portfolio-panel'
import { Section } from '@/components/shared/section'
import { StatCard } from '@/components/shared/stat-card'
import { PredictionCard } from '@/components/shared/prediction-card'
import { fetchPortfolio } from '@/services'
import type { Prediction } from '@/types'

const TABS = ['Open', 'Won', 'Lost', 'All']

const filterMap: Record<string, (p: Prediction) => boolean> = {
  Open: (p) => p.status === 'open',
  Won: (p) => p.status === 'won',
  Lost: (p) => p.status === 'lost',
  All: () => true,
}

export default function PortfolioPage() {
  const [tab, setTab] = useState('Open')
  const [predictions, setPredictions] = useState<Prediction[]>([])
  const [stats, setStats] = useState({ totalStaked: 0, totalPnl: 0, winRate: 0 })
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchPortfolio()
      .then((data) => {
        setPredictions(data.predictions)
        setStats(data.stats)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const filtered = predictions.filter(filterMap[tab])

  return (
    <PageLayout panel={<PortfolioPanel />}>
      <PageHeader breadcrumb={<span>My GoalScape</span>} title="Portfolio" />

      <TabBar tabs={TABS} active={tab} onSelect={setTab} className="mt-2" />

      <div className="mx-auto max-w-3xl px-6 py-6">
        {loading ? (
          <div className="flex items-center justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <>
            <div className="mb-8 grid grid-cols-3 gap-4">
              <StatCard label="Total Staked" value={stats.totalStaked} prefix="$" />
              <StatCard label="Total P&L" value={Math.abs(stats.totalPnl)} prefix={stats.totalPnl >= 0 ? '+$' : '-$'} trend={{ value: `${stats.totalPnl >= 0 ? '+' : '-'}$${Math.abs(stats.totalPnl)}`, positive: stats.totalPnl >= 0 }} />
              <StatCard label="Win Rate" value={stats.winRate} suffix="%" />
            </div>

            <Section title={`${tab} Predictions`}>
              <div className="grid gap-3">
                {filtered.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No {tab.toLowerCase()} predictions yet.</p>
                ) : (
                  filtered.map((p) => (
                    <PredictionCard key={p.id} prediction={p} />
                  ))
                )}
              </div>
            </Section>
          </>
        )}
      </div>
    </PageLayout>
  )
}