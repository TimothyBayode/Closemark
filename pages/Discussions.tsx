'use client'

import { useState, useEffect } from 'react'
import { TrendingUp, Flame, Clock, Loader2 } from 'lucide-react'
import { PageLayout, PageHeader, TabBar } from '@/components/layout/page-layout'
import { ContextPanel, PanelDivider } from '@/components/panels/context-panel'
import { Section } from '@/components/shared/section'
import { CommunityPostCard } from '@/components/shared/community-post'
import { fetchCommunity } from '@/services'
import type { CommunityPost, User } from '@/types'

const TABS = ['Trending', 'Latest', 'Following']

const topics = [
  { tag: '#ElClasico', posts: '4.2k' },
  { tag: '#PremierLeague', posts: '9.1k' },
  { tag: '#BTTS', posts: '1.8k' },
  { tag: '#UCL', posts: '3.4k' },
  { tag: '#ValueBets', posts: '920' },
]

export default function DiscussionsPage() {
  const [tab, setTab] = useState('Trending')
  const [posts, setPosts] = useState<CommunityPost[]>([])
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchCommunity()
      .then((data) => {
        setPosts(data.posts)
        setUsers(data.users)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  return (
    <PageLayout panel={<DiscussionsPanel users={users} />}>
      <PageHeader breadcrumb={<span>Discover</span>} title="Discussions" />

      <div className="px-6 pt-6">
        <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/20 text-sm font-semibold text-primary">
            B
          </span>
          <input
            className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            placeholder="Share a prediction or take..."
          />
          <button className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90">
            Post
          </button>
        </div>
      </div>

      <TabBar tabs={TABS} active={tab} onSelect={setTab} className="mt-6" />

      <div className="px-6 py-6">
        <Section title={`${tab} Posts`}>
          {loading ? (
            <div className="flex items-center justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : (
            <div className="grid gap-3">
              {posts.map((p) => (
                <CommunityPostCard key={p.id} post={p} />
              ))}
            </div>
          )}
        </Section>
      </div>
    </PageLayout>
  )
}

function DiscussionsPanel(props: { users: User[] }) {
  const panelUsers = props.users

  return (
    <ContextPanel title="Trending Topics">
      <ul className="space-y-1">
        {topics.map((t, i) => (
          <li key={t.tag}>
            <button className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left transition-colors hover:bg-muted">
              <span className="flex items-center gap-2 text-sm text-foreground">
                {i === 0 ? (
                  <Flame className="h-4 w-4 text-primary" />
                ) : (
                  <TrendingUp className="h-4 w-4 text-muted-foreground" />
                )}
                {t.tag}
              </span>
              <span className="text-[11px] text-muted-foreground">{t.posts} posts</span>
            </button>
          </li>
        ))}
      </ul>

      <PanelDivider />

      <h3 className="mb-3 text-sm font-medium text-foreground">Top Predictors</h3>
      <ul className="space-y-3">
        {panelUsers.slice(0, 4).map((u) => (
          <li key={u.id} className="flex items-center gap-3">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold text-background"
              style={{ backgroundColor: u.avatarColor }}
            >
              {u.username.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-foreground">{u.username}</p>
              <p className="text-[11px] text-muted-foreground">
                {u.followers.toLocaleString()} followers
              </p>
            </div>
            <span className="font-mono text-xs font-medium text-success">+{u.roi}%</span>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Clock className="h-3 w-3" />
        Updated live
      </div>
    </ContextPanel>
  )
}
