import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bell,
  Briefcase,
  Home,
  MessagesSquare,
  Search,
  Settings,
  TrendingUp,
  Trophy,
  User,
  type LucideIcon,
} from 'lucide-react'
import { MARKET_CATALOG } from '@/lib/market-catalog'
import { cn } from '@/lib/utils'

interface Result {
  label: string
  detail: string
  href: string
  icon: LucideIcon
}

const PAGES: Result[] = [
  { label: 'News', detail: 'Discover', href: '/feed', icon: Home },
  { label: 'Discussions', detail: 'Discover', href: '/discussions', icon: MessagesSquare },
  { label: 'Markets', detail: 'Exchange', href: '/markets', icon: TrendingUp },
  { label: 'Sample markets', detail: 'Demo', href: '/matches', icon: TrendingUp },
  { label: 'Portfolio', detail: 'My Closemark', href: '/portfolio', icon: Briefcase },
  { label: 'Leaderboard', detail: 'My Closemark', href: '/leaderboard', icon: Trophy },
  { label: 'Notifications', detail: 'My Closemark', href: '/notifications', icon: Bell },
  { label: 'Profile', detail: 'My Closemark', href: '/profile', icon: User },
  { label: 'Settings', detail: 'System', href: '/settings', icon: Settings },
]

const MARKET_RESULTS: Result[] = MARKET_CATALOG.map((market) => ({
  label: market.title,
  detail: `${market.category} · ${market.label}`,
  href: `/markets/${market.slug}`,
  icon: TrendingUp,
}))

function matches(result: Result, query: string) {
  return `${result.label} ${result.detail}`.toLowerCase().includes(query)
}

/** Header search with a live results popover anchored under the input. */
export function HeaderSearch() {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()

  const trimmed = query.trim().toLowerCase()
  const results = useMemo(
    () => (trimmed ? [...MARKET_RESULTS, ...PAGES].filter((result) => matches(result, trimmed)) : []),
    [trimmed],
  )

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const go = (href: string) => {
    setOpen(false)
    navigate(href)
  }

  return (
    <div ref={container} className="relative w-full">
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault()
          if (results[0]) go(results[0].href)
        }}
      >
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls="header-search-results"
          aria-autocomplete="list"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          placeholder="Search markets…"
          aria-label="Search markets"
          className="h-9 w-full appearance-none rounded-none border border-border bg-surface/60 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus:border-border focus:outline-none focus-visible:outline-none focus:ring-0 [&:focus]:shadow-none"
        />
      </form>

      {open && (
        <div
          id="header-search-results"
          role="listbox"
          aria-label="Search results"
          className="absolute left-0 right-0 top-full z-40 mt-2 max-h-80 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {!trimmed ? (
            <p className="px-3 py-4 text-sm text-muted-foreground">Type something...</p>
          ) : results.length ? (
            results.map((result) => {
              const Icon = result.icon
              return (
                <button
                  key={`${result.href}-${result.label}`}
                  type="button"
                  role="option"
                  aria-selected="false"
                  onClick={() => go(result.href)}
                  className="flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{result.label}</span>
                    <span className={cn('block truncate text-xs text-muted-foreground')}>{result.detail}</span>
                  </span>
                </button>
              )
            })
          ) : (
            <p className="px-3 py-4 text-sm text-muted-foreground">No results for “{query.trim()}”</p>
          )}
        </div>
      )}
    </div>
  )
}
