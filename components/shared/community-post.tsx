'use client'

import { useState, useRef, useEffect } from 'react'
import { Heart, MessageCircle, Repeat2, Share2, MoreHorizontal } from 'lucide-react'
import type { CommunityPost } from '@/types'

export function CommunityPostCard({
  post,
  showOptions,
  onDelete,
  onEdit,
  onPin,
}: {
  post: CommunityPost
  showOptions?: boolean
  onDelete?: () => void
  onEdit?: () => void
  onPin?: () => void
}) {
  return (
    <article className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-center gap-2.5">
        <span
          className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold text-background"
          style={{ backgroundColor: post.author.avatarColor }}
        >
          {post.author.username.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">
            {post.author.username}
            <span className="ml-2 font-normal text-muted-foreground">
              {post.createdAt}
            </span>
          </p>
          {post.matchLabel ? (
            <p className="text-[11px] text-primary">{post.matchLabel}</p>
          ) : null}
        </div>
        {showOptions && <PostOptions onDelete={onDelete} onEdit={onEdit} onPin={onPin} />}
      </div>

      <p className="mt-3 text-[14px] leading-relaxed text-foreground/90">
        {post.content}
      </p>

      <div className="mt-3 flex items-center gap-6 text-muted-foreground">
        <PostAction icon={<Heart className="h-4 w-4" />} value={post.likes} />
        <PostAction icon={<MessageCircle className="h-4 w-4" />} value={post.comments} />
        <PostAction icon={<Repeat2 className="h-4 w-4" />} value={post.reposts} />
        <button className="ml-auto transition-colors hover:text-foreground" aria-label="Share">
          <Share2 className="h-4 w-4" />
        </button>
      </div>
    </article>
  )
}

function PostOptions({
  onDelete,
  onEdit,
  onPin,
}: {
  onDelete?: () => void
  onEdit?: () => void
  onPin?: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handle = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handle)
    return () => document.removeEventListener('mousedown', handle)
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-foreground"
        aria-label="Post options"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-20 mt-1 w-40 rounded-md border border-border bg-background py-1 shadow-lg">
          {[
            { label: 'Edit', onClick: onEdit },
            { label: 'Pin to profile', onClick: onPin },
            { label: 'Delete', onClick: onDelete, danger: true },
          ].map(
            (item) =>
              item.onClick && (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    item.onClick!()
                    setOpen(false)
                  }}
                  className={`flex w-full items-center px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent ${
                    item.danger ? 'text-danger' : 'text-foreground'
                  }`}
                >
                  {item.label}
                </button>
              ),
          )}
        </div>
      )}
    </div>
  )
}

function PostAction({ icon, value }: { icon: React.ReactNode; value: number }) {
  return (
    <button className="flex items-center gap-1.5 text-xs transition-colors hover:text-foreground">
      {icon}
      <span className="tabular-nums">{value}</span>
    </button>
  )
}
