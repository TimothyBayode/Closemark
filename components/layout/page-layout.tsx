'use client'

import { Fragment, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ChevronRight, Menu } from 'lucide-react'
import { MARKET_CATALOG } from '@/lib/market-catalog'
import { HeaderActions } from './header-actions'
import { HeaderSearch } from './header-search'
import { cn } from '@/lib/utils'
import { useMobileMenu } from './mobile-menu-context'

export function PageLayout({ children }: { children: ReactNode }) {
  return <div className="h-full overflow-x-hidden overflow-y-auto">{children}</div>
}

interface Crumb {
  label: string
  href?: string
}

const STATIC_CRUMBS: Record<string, Crumb[]> = {
  '/feed': [{ label: 'Discover' }, { label: 'News' }],
  '/discussions': [{ label: 'Discover' }, { label: 'Discussions' }],
  '/matches': [{ label: 'Discover' }, { label: 'Matches' }],
  '/markets': [{ label: 'Markets' }],
  '/portfolio': [{ label: 'My Closemark' }, { label: 'Portfolio' }],
  '/leaderboard': [{ label: 'My Closemark' }, { label: 'Leaderboard' }],
  '/notifications': [{ label: 'My Closemark' }, { label: 'Notifications' }],
  '/profile': [{ label: 'My Closemark' }, { label: 'Profile' }],
  '/settings': [{ label: 'System' }, { label: 'Settings' }],
}

function breadcrumbsFor(pathname: string): Crumb[] {
  const trail = STATIC_CRUMBS[pathname]
  if (trail) return trail
  if (pathname.startsWith('/markets/')) {
    const slug = pathname.slice('/markets/'.length)
    const listing = MARKET_CATALOG.find((market) => market.slug === slug)
    return [{ label: 'Markets', href: '/markets' }, { label: listing?.label ?? 'Market' }]
  }
  if (pathname.startsWith('/matches/')) {
    return [{ label: 'Discover' }, { label: 'Matches', href: '/matches' }, { label: 'Match' }]
  }
  return [{ label: 'Closemark' }]
}

/** Header row used at the top of each workspace page. */
export function PageHeader({ actions }: { actions?: ReactNode }) {
  const { openSidebar, isOpen, sidebarOpen } = useMobileMenu()
  const { pathname } = useLocation()
  const crumbs = breadcrumbsFor(pathname)
  const sidebarVisible = sidebarOpen

  return (
    <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-border bg-background/80 px-4 backdrop-blur lg:grid lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] xl:gap-4 xl:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-2 text-sm lg:flex-none">
        <button
          type="button"
          onClick={openSidebar}
          className={cn(
            'flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-white transition-colors hover:bg-sidebar-accent hover:text-white light:text-foreground light:hover:text-foreground',
            isOpen && 'hidden md:flex',
          )}
          aria-label="Open sidebar"
          aria-expanded={sidebarVisible || isOpen}
        >
          <Menu className="h-5 w-5" aria-hidden />
        </button>

        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          {crumbs.map((crumb, index) => {
            const current = index === crumbs.length - 1
            return (
              <Fragment key={`${crumb.label}-${index}`}>
                {index > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" aria-hidden />}
                {crumb.href && !current ? (
                  <Link to={crumb.href} className="min-w-0 truncate text-muted-foreground transition-colors hover:text-foreground">
                    {crumb.label}
                  </Link>
                ) : (
                  <span
                    className={cn('truncate text-muted-foreground', current && 'shrink-0 font-medium')}
                    aria-current={current ? 'page' : undefined}
                  >
                    {crumb.label}
                  </span>
                )}
              </Fragment>
            )
          })}
        </nav>
      </div>

      <div className="hidden w-full items-center lg:flex lg:w-[22rem] xl:w-[30rem] 2xl:w-[36rem]">
        <HeaderSearch />
      </div>

      <div className="ml-auto flex shrink-0 items-center justify-end gap-2 whitespace-nowrap lg:ml-0">
        {actions}
        <HeaderActions />
      </div>
    </header>
  )
}

/** Simple tab bar matching the reference's Overview / Updates / Issues row. */
export function TabBar({
  tabs,
  active,
  onSelect,
  className,
}: {
  tabs: string[]
  active: string
  onSelect: (t: string) => void
  className?: string
}) {
  return (
    <div className={cn('flex items-center gap-1 border-b border-border px-6', className)}>
      {tabs.map((tab) => (
        <button
          key={tab}
          onClick={() => onSelect(tab)}
          className={cn(
            'relative px-3 py-2.5 text-sm transition-colors',
            active === tab
              ? 'text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {tab}
          {active === tab ? (
            <span className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-primary" />
          ) : null}
        </button>
      ))}
    </div>
  )
}
