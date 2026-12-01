'use client'

import { useState, useRef } from 'react'
import { Pencil, Users, Copy, Check, X } from 'lucide-react'
import { PageLayout, PageHeader, TabBar } from '@/components/layout/page-layout'
import { ContextPanel, PanelDivider } from '@/components/panels/context-panel'
import { StatCard } from '@/components/shared/stat-card'
import { PredictionCard } from '@/components/shared/prediction-card'
import { CommunityPostCard } from '@/components/shared/community-post'
import { MiniChart } from '@/components/shared/mini-chart'
import { Section } from '@/components/shared/section'
import { currentUser, users, predictions, posts } from '@/mock'
import type { User } from '@/types'
import type { CommunityPost } from '@/types'

const TABS = ['Predictions', 'Posts', 'Stats']

const ROLLING_DATA: Record<string, number[]> = {
  '1H': [2, 5, 3, 8, 6, 10, 7],
  '4H': [8, 12, 10, 18, 22, 20, 26, 30],
  '1D': [14, 18, 22, 28, 24, 34, 30, 38, 42, 40, 48, 52],
  '7D': [25, 32, 28, 38, 42, 36, 48, 52, 50, 58, 62, 55, 60, 68],
  '1W': [10, 18, 22, 20, 30, 36, 34, 44, 52, 62, 58, 66, 70, 64, 72, 78, 82],
  '1M': [8, 12, 10, 18, 22, 20, 30, 36, 34, 44, 52, 62, 58, 66, 70, 64, 72, 78, 82, 76, 84, 90, 88, 92],
}

const TIMEFRAMES = ['1H', '4H', '1D', '7D', '1W', '1M']

export default function ProfilePage() {
  const [tab, setTab] = useState('Predictions')
  const [editing, setEditing] = useState(false)
  const [listModal, setListModal] = useState<'followers' | 'following' | null>(null)
  const [profile, setProfile] = useState({
    displayName: currentUser.username,
    avatarUrl: '',
  })
  const [profilePosts, setProfilePosts] = useState(
    posts.map((p) => ({ ...p, author: currentUser })),
  )
  const [roiRange, setRoiRange] = useState('1D')
  const [editingPost, setEditingPost] = useState<CommunityPost | null>(null)
  const [deletingPost, setDeletingPost] = useState<CommunityPost | null>(null)
  const avatarInitial = profile.displayName.slice(0, 1).toUpperCase()

  const savedAvatar = profile.avatarUrl || undefined
  const otherUsers = users.filter((u) => u.id !== currentUser.id)

  return (
    <PageLayout panel={<ProfilePanel />}>
      <PageHeader breadcrumb={<span>My GoalScape</span>} title="Profile" />

      <div className="border-b border-border px-6 py-6">
        <div className="flex items-center gap-4">
          {savedAvatar ? (
            <img
              src={savedAvatar}
              alt=""
              className="h-16 w-16 rounded-full object-cover"
            />
          ) : (
            <span
              className="flex h-16 w-16 items-center justify-center rounded-full text-xl font-semibold text-background"
              style={{ backgroundColor: currentUser.avatarColor }}
            >
              {avatarInitial}
            </span>
          )}
          <div className="flex-1">
            <h1 className="text-xl font-semibold text-foreground">{profile.displayName}</h1>
            <p className="text-sm text-muted-foreground">
              <button
                onClick={() => setListModal('followers')}
                className="hover:text-foreground transition-colors"
              >
                <span className="font-medium text-foreground">{currentUser.followers.toLocaleString()}</span> followers
              </button>
              {' · '}
              <button
                onClick={() => setListModal('following')}
                className="hover:text-foreground transition-colors"
              >
                <span className="font-medium text-foreground">{currentUser.following.toLocaleString()}</span> following
              </button>
            </p>
          </div>
          <button
            onClick={() => setEditing(true)}
            className="flex items-center gap-1.5 rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            <Pencil className="h-4 w-4" />
            Edit
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="ROI" value={currentUser.roi} suffix="%" format={(n) => n.toFixed(1)} trend={{ value: '+4.2%', positive: true }} />
          <StatCard label="Accuracy" value={currentUser.accuracy} suffix="%" />
          <StatCard label="Predictions" value={currentUser.predictions} />
          <StatCard label="Win Streak" value={currentUser.winStreak} />
        </div>
      </div>

      <TabBar tabs={TABS} active={tab} onSelect={setTab} />

      <div className="px-6 py-6">
        {tab === 'Predictions' && (
          <Section title="Recent Predictions">
            <div className="grid gap-3 sm:grid-cols-2">
              {predictions.map((p) => (
                <PredictionCard key={p.id} prediction={p} />
              ))}
            </div>
          </Section>
        )}

        {tab === 'Posts' && (
          <Section title="Posts">
            <div className="grid gap-3">
              {profilePosts.map((p) => (
                <CommunityPostCard
                  key={p.id}
                  post={p}
                  showOptions
                  onEdit={() => setEditingPost(p)}
                  onDelete={() => setDeletingPost(p)}
                />
              ))}
            </div>
          </Section>
        )}

        {tab === 'Stats' && (
          <Section title="Performance">
            <div className="rounded-lg border border-border bg-card p-5">
              <div className="mb-4 flex items-center justify-between">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  ROI over time
                </p>
                <div className="flex gap-1">
                  {TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => setRoiRange(tf)}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                        roiRange === tf
                          ? 'bg-primary/15 text-primary'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>
              </div>
              <MiniChart data={ROLLING_DATA[roiRange]} color="#22c55e" height={120} />
            </div>
          </Section>
        )}
      </div>

      {editing && (
        <EditProfileModal
          initialDisplayName={profile.displayName}
          initialAvatarUrl={profile.avatarUrl}
          onSave={({ displayName, avatarUrl }) => {
            setProfile({ displayName, avatarUrl })
            setEditing(false)
          }}
          onClose={() => setEditing(false)}
        />
      )}

      {listModal && (
        <UserListModal
          title={listModal === 'followers' ? 'Followers' : 'Following'}
          users={otherUsers}
          onClose={() => setListModal(null)}
        />
      )}

      {editingPost && (
        <EditPostModal
          post={editingPost}
          onSave={(content) => {
            setProfilePosts((prev) =>
              prev.map((x) => (x.id === editingPost.id ? { ...x, content } : x)),
            )
            setEditingPost(null)
          }}
          onClose={() => setEditingPost(null)}
        />
      )}

      {deletingPost && (
        <DeletePostModal
          onConfirm={() => {
            setProfilePosts((prev) => prev.filter((x) => x.id !== deletingPost.id))
            setDeletingPost(null)
          }}
          onClose={() => setDeletingPost(null)}
        />
      )}
    </PageLayout>
  )
}

function EditProfileModal({
  initialDisplayName,
  initialAvatarUrl,
  onSave,
  onClose,
}: {
  initialDisplayName: string
  initialAvatarUrl: string
  onSave: (data: { displayName: string; avatarUrl: string }) => void
  onClose: () => void
}) {
  const [displayName, setDisplayName] = useState(initialDisplayName)
  const [avatarUrl, setAvatarUrl] = useState(initialAvatarUrl)
  const fileRef = useRef<HTMLInputElement>(null)

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setAvatarUrl(reader.result as string)
    reader.readAsDataURL(file)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="w-full max-w-md rounded-lg border border-border bg-background p-6 shadow-lg">
        <h2 className="text-lg font-semibold text-foreground">Edit Profile</h2>

        <div className="mt-6 flex flex-col items-center gap-3">
          {avatarUrl ? (
            <img src={avatarUrl} alt="" className="h-20 w-20 rounded-full object-cover" />
          ) : (
            <span className="flex h-20 w-20 items-center justify-center rounded-full text-2xl font-semibold text-background"
              style={{ backgroundColor: currentUser.avatarColor }}
            >
              {displayName.slice(0, 1).toUpperCase()}
            </span>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleFile}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="text-sm text-primary hover:underline"
          >
            Upload avatar
          </button>
        </div>

        <div className="mt-5">
          <label className="mb-1.5 block text-sm font-medium text-foreground">Display name</label>
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-border px-4 py-2 text-sm text-foreground transition-colors hover:bg-accent"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave({ displayName, avatarUrl })}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  )
}

function EditPostModal({
  post,
  onSave,
  onClose,
}: {
  post: CommunityPost
  onSave: (content: string) => void
  onClose: () => void
}) {
  const [content, setContent] = useState(post.content)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="relative w-full max-w-lg rounded-lg border border-border bg-background p-6 shadow-lg">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 className="text-lg font-semibold text-foreground">Edit Post</h2>

        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={5}
          className="mt-4 w-full resize-none rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        />

        <div className="mt-5 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-border px-4 py-2 text-sm text-foreground transition-colors hover:bg-accent"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(content)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  )
}

function DeletePostModal({
  onConfirm,
  onClose,
}: {
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="w-full max-w-sm rounded-lg border border-border bg-background p-6 shadow-lg">
        <h2 className="text-lg font-semibold text-foreground">Delete Post</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Are you sure you want to delete this post? This action cannot be undone.
        </p>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-border px-4 py-2 text-sm text-foreground transition-colors hover:bg-accent"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-md bg-danger px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}

function UserListModal({
  title,
  users: list,
  onClose,
}: {
  title: string
  users: User[]
  onClose: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="w-full max-w-sm rounded-lg border border-border bg-background p-6 shadow-lg">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-foreground">{title}</h2>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Users className="h-4 w-4" />
          </span>
        </div>

        <div className="mt-4 max-h-72 space-y-1 overflow-y-auto">
          {list.map((u) => (
            <div
              key={u.id}
              className="flex items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-accent"
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-background"
                style={{ backgroundColor: u.avatarColor }}
              >
                {u.username.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{u.username}</p>
                <p className="text-[11px] text-muted-foreground">
                  {u.followers.toLocaleString()} followers
                </p>
              </div>
              <span className="font-mono text-xs font-medium text-success">+{u.roi}%</span>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-md border border-border px-4 py-2 text-sm text-foreground transition-colors hover:bg-accent"
        >
          Close
        </button>
      </div>
    </div>
  )
}

function ProfilePanel() {
  const u = currentUser
  const [copied, setCopied] = useState(false)
  const WALLET = '7xKX…9fQ2'

  const copy = async () => {
    await navigator.clipboard.writeText('7xKX9fQ2abc123xyz456def789ghi')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <ContextPanel title="Wallet & Identity">
      <div className="rounded-lg border border-border bg-card p-4">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Connected Wallet</p>
        <div className="mt-1 flex items-center gap-1.5">
          <span className="truncate font-mono text-sm text-foreground">{WALLET}</span>
          <button
            type="button"
            onClick={copy}
            className="shrink-0 transition-colors hover:text-foreground"
            aria-label="Copy wallet address"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      <PanelDivider />

      <h3 className="mb-3 text-sm font-medium text-foreground">Badges</h3>
      <div className="flex flex-wrap gap-2">
        {['Top 1% ROI', `${u.winStreak}-win streak`, 'Early Adopter', 'Verified'].map((b) => (
          <span
            key={b}
            className="rounded-md border border-border bg-muted px-2 py-1 text-[11px] text-foreground"
          >
            {b}
          </span>
        ))}
      </div>

      <PanelDivider />

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Member since Jan 2026 · All stats derived from on-chain settled positions.
      </p>
    </ContextPanel>
  )
}
