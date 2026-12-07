'use client'

import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, X, TrendingUp, type LucideIcon } from 'lucide-react'
import { matches, markets } from '@/mock'
import { cn } from '@/lib/utils'
import type { Match } from '@/types'

interface SuggestionGroup {
  label: string
  icon: LucideIcon
  items: { label: string; href: string; detail?: string }[]
}

export function SearchModal({ onClose, initialQuery = '' }: { onClose: () => void; initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery)
  const inputRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  const q = query.toLowerCase().trim()

  const groups: SuggestionGroup[] = []

  if (q) {
    const matching = (status: Match['status']) => matches.filter(
      (m) => m.status === status
        && ((m.title ?? '').toLowerCase().includes(q)
          || m.home.name.toLowerCase().includes(q)
          || m.away.name.toLowerCase().includes(q)),
    )

    const liveMatches = matching('live')
    if (liveMatches.length) {
      groups.push({
        label: 'Trading sample markets',
        icon: TrendingUp,
        items: liveMatches.map((m) => ({
          label: m.title ?? `${m.home.name} / ${m.away.name}`,
          href: `/matches/${m.id}`,
          detail: `YES ${m.homeScore}¢ · NO ${m.awayScore}¢`,
        })),
      })
    }

    const upcomingMatches = matching('upcoming')
    if (upcomingMatches.length) {
      groups.push({
        label: 'Upcoming sample markets',
        icon: TrendingUp,
        items: upcomingMatches.map((m) => ({
          label: m.title ?? `${m.home.name} / ${m.away.name}`,
          href: `/matches/${m.id}`,
          detail: new Date(m.kickoff).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
        })),
      })
    }

    const finishedMatches = matching('finished')
    if (finishedMatches.length) {
      groups.push({
        label: 'Settled sample markets',
        icon: TrendingUp,
        items: finishedMatches.map((m) => ({
          label: m.title ?? `${m.home.name} / ${m.away.name}`,
          href: `/matches/${m.id}`,
          detail: m.venue,
        })),
      })
    }

    const matchedMarkets = markets.filter(
      (m) =>
        m.type.toLowerCase().includes(q) ||
        m.outcomes.some((o) => o.label.toLowerCase().includes(q)),
    )
    if (matchedMarkets.length) {
      groups.push({
        label: 'Markets',
        icon: TrendingUp,
        items: matchedMarkets.map((m) => ({
          label: `${m.type} — ${m.outcomes.map((o) => o.label).join(', ')}`,
          href: `/matches/${m.matchId}`,
        })),
      })
    }
  }

  const handleSelect = (href: string) => {
    navigate(href)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-[12vh]">
      <div className="w-full max-w-lg rounded-lg border border-border bg-background shadow-lg">
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search markets and events..."
            className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto">
          {groups.length === 0 && q && (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              No results for &ldquo;{query}&rdquo;
            </p>
          )}
          {groups.map((group) => (
            <div key={group.label} className="border-b border-border last:border-b-0">
              <div className="flex items-center gap-1.5 px-4 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                <group.icon className="h-3 w-3" />
                {group.label}
              </div>
              {group.items.map((item, i) => (
                <button
                  key={`${item.href}-${i}`}
                  onClick={() => handleSelect(item.href)}
                  className="flex w-full items-center justify-between px-4 py-2 text-left transition-colors hover:bg-accent"
                >
                  <span className="text-sm text-foreground">{item.label}</span>
                  {item.detail ? (
                    <span className="shrink-0 text-[11px] text-muted-foreground">{item.detail}</span>
                  ) : null}
                </button>
              ))}
            </div>
          ))}
        </div>

        {!q && (
          <div className="px-4 py-5 text-center text-sm text-muted-foreground">
            Type to search matches, markets, or teams
          </div>
        )}
      </div>
    </div>
  )
}
