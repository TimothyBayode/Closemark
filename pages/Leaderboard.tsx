'use client'

import { useState, useEffect } from 'react'
import { Trophy, Flame, Loader2 } from 'lucide-react'
import { PageLayout, PageHeader, TabBar } from '@/components/layout/page-layout'
import { ContextPanel, PanelDivider, PanelMetric } from '@/components/panels/context-panel'
import { fetchCommunity } from '@/services'
import type { User } from '@/types'
import { cn } from '@/lib/utils'

const TABS = ['ROI', 'Accuracy', 'Volume']

const rankColor = ['text-warning', 'text-muted-foreground', 'text-amber-600']

export default function LeaderboardPage() {
  const [tab, setTab] = useState('ROI')
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchCommunity()
      .then((data) => setUsers(data.users))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const ranked = [...users].sort((a, b) => {
    if (tab === 'Accuracy') return b.accuracy - a.accuracy
    if (tab === 'Volume') return b.predictions - a.predictions
    return b.roi - a.roi
  })

  return (
    <PageLayout panel={<LeaderboardPanel topUsers={ranked} />}>
      <PageHeader breadcrumb={<span>My GoalScape</span>} title="Leaderboard" />

      <TabBar tabs={TABS} active={tab} onSelect={setTab} className="mt-2" />

      <div className="px-6 py-6">
        {loading ? (
          <div className="flex items-center justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          <div className="grid grid-cols-[48px_1fr_repeat(3,minmax(0,90px))] gap-2 border-b border-border bg-muted/40 px-4 py-2.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            <span>Rank</span>
            <span>Predictor</span>
            <span className="text-right">ROI</span>
            <span className="text-right">Accuracy</span>
            <span className="text-right">Preds</span>
          </div>
          {ranked.length === 0 ? (
            <div className="flex items-center justify-center py-8"><p className="text-sm text-muted-foreground">No data.</p></div>
          ) : ranked.map((u, i) => (
            <div
              key={u.id}
              className={cn(
                'grid grid-cols-[48px_1fr_repeat(3,minmax(0,90px))] items-center gap-2 px-4 py-3 text-sm transition-colors hover:bg-muted/30',
                i !== ranked.length - 1 && 'border-b border-border',
              )}
            >
              <span className={cn('font-mono font-semibold', rankColor[i] ?? 'text-muted-foreground')}>
                {i < 3 ? <Trophy className="h-4 w-4" /> : `#${i + 1}`}
              </span>
              <div className="flex items-center gap-2.5">
                <span
                  className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold text-background"
                  style={{ backgroundColor: u.avatarColor }}
                >
                  {u.username.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <p className="font-medium text-foreground">{u.username}</p>
                  <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Flame className="h-3 w-3 text-primary" />
                    {u.winStreak} streak
                  </p>
                </div>
              </div>
              <span className="text-right font-mono font-medium text-success">+{u.roi}%</span>
              <span className="text-right font-mono text-foreground">{u.accuracy}%</span>
              <span className="text-right font-mono text-muted-foreground">{u.predictions}</span>
            </div>
          ))}
        </div>
        )}
      </div>
    </PageLayout>
  )
}

function LeaderboardPanel({ topUsers }: { topUsers: User[] }) {
  const top: User = topUsers.length > 0 ? topUsers[0] : { id: '', username: '—', avatarColor: '#6b7280', roi: 0, accuracy: 0, predictions: 0, winStreak: 0, followers: 0, following: 0 }
  return (
    <ContextPanel title="Season Leader">
      <div className="rounded-lg border border-border bg-card p-4 text-center">
        <span
          className="mx-auto flex h-14 w-14 items-center justify-center rounded-full text-lg font-semibold text-background"
          style={{ backgroundColor: top.avatarColor }}
        >
          {top.username.slice(0, 1).toUpperCase()}
        </span>
        <p className="mt-3 text-base font-semibold text-foreground">{top.username}</p>
        <p className="text-[12px] text-muted-foreground">{top.followers.toLocaleString()} followers</p>
      </div>

      <PanelDivider />

      <div className="grid grid-cols-2 gap-4">
        <PanelMetric label="ROI" value={`+${top.roi}%`} accent="#22c55e" />
        <PanelMetric label="Accuracy" value={`${top.accuracy}%`} accent="#3b82f6" />
        <PanelMetric label="Predictions" value={String(top.predictions)} />
        <PanelMetric label="Streak" value={String(top.winStreak)} accent="#facc15" />
      </div>

      <PanelDivider />

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Rankings are computed from settled on-chain positions. Rewards for the top
        10 predictors are distributed at season end.
      </p>
    </ContextPanel>
  )
}
