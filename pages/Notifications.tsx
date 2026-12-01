'use client'

import { useState, useEffect } from 'react'
import { Loader2, CheckCheck, ShieldCheck, Goal, TrendingUp, MessageCircle, Clock } from 'lucide-react'
import { PageLayout, PageHeader } from '@/components/layout/page-layout'
import { ContextPanel, PanelDivider } from '@/components/panels/context-panel'
import { ProofCard } from '@/components/shared/proof-card'
import { fetchNotifications, fetchSettlements } from '@/services'
import type { AppNotification, NotificationType, Settlement } from '@/types'
import { cn } from '@/lib/utils'

const iconMap: Record<NotificationType, React.ReactNode> = {
  settled: <ShieldCheck className="h-4 w-4 text-success" />,
  goal: <Goal className="h-4 w-4 text-primary" />,
  odds: <TrendingUp className="h-4 w-4 text-warning" />,
  reply: <MessageCircle className="h-4 w-4 text-primary" />,
  'match-start': <Clock className="h-4 w-4 text-primary" />,
}

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const [settlements, setSettlements] = useState<Settlement[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      fetchNotifications(),
      fetchSettlements(),
    ])
      .then(([n, s]) => {
        setNotifications(n)
        setSettlements(s)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const unread = notifications.filter((n) => !n.read).length

  return (
    <PageLayout panel={<SettlementsPanel settlements={settlements} />}>
      <PageHeader
        breadcrumb={<span>My GoalScape</span>}
        title="Notifications"
        actions={
          unread > 0 ? (
            <button className="flex items-center gap-1.5 text-xs text-primary hover:text-primary/80">
              <CheckCheck className="h-4 w-4" />
              Mark all read
            </button>
          ) : undefined
        }
      />

      <div className="mx-auto max-w-3xl px-6 py-6">
        {loading ? (
          <div className="flex items-center justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : notifications.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border py-16 text-center">
            <p className="text-sm text-muted-foreground">No notifications yet.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={cn(
                  'flex items-start gap-3 rounded-lg border px-4 py-3 transition-colors',
                  n.read ? 'border-border bg-card' : 'border-primary/20 bg-primary/5',
                )}
              >
                <span className="mt-0.5 shrink-0">{iconMap[n.type]}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">{n.title}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{n.body}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">{n.time}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </PageLayout>
  )
}

function SettlementsPanel({ settlements }: { settlements: Settlement[] }) {
  return (
    <ContextPanel title="Recent Settlements">
      {settlements.length === 0 ? (
        <p className="text-sm text-muted-foreground">No settlements yet.</p>
      ) : (
        <div className="space-y-3">
          {settlements.map((s) => (
            <ProofCard key={s.id} settlement={s} />
          ))}
        </div>
      )}
      <PanelDivider />
      <button className="text-xs text-primary hover:text-primary/80">View all settlements</button>
    </ContextPanel>
  )
}