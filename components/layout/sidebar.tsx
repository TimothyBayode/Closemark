'use client'

import { Link, useLocation } from 'react-router-dom'
import {
  Home,
  MessagesSquare,
  Goal,
  TrendingUp,
  Briefcase,
  Trophy,
  Bell,
  User,
  Settings,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface NavItem {
  label: string
  href: string
  icon: LucideIcon
  badge?: number
}

interface NavSection {
  title: string
  items: NavItem[]
}

const sections: NavSection[] = [
  {
    title: 'Discover',
    items: [
      { label: 'Feed', href: '/', icon: Home },
      { label: 'Discussions', href: '/discussions', icon: MessagesSquare },
    ],
  },
  {
    title: 'Football',
    items: [
      { label: 'Matches', href: '/matches', icon: Goal },
      { label: 'Markets', href: '/markets', icon: TrendingUp },
    ],
  },
  {
    title: 'My GoalScape',
    items: [
      { label: 'Portfolio', href: '/portfolio', icon: Briefcase },
      { label: 'Leaderboard', href: '/leaderboard', icon: Trophy },
      { label: 'Notifications', href: '/notifications', icon: Bell, badge: 3 },
      { label: 'Profile', href: '/profile', icon: User },
    ],
  },
  {
    title: 'System',
    items: [{ label: 'Settings', href: '/settings', icon: Settings }],
  },
]

const eventSections: NavSection[] = [
  { title: 'Exchange', items: [{ label: 'Fed rate-cut market', href: '/markets', icon: TrendingUp }] },
  {
    title: 'Prototype workspace',
    items: [
      { label: 'Feed', href: '/', icon: Home },
      { label: 'Portfolio', href: '/portfolio', icon: Briefcase },
      { label: 'Notifications', href: '/notifications', icon: Bell },
    ],
  },
]

export function Sidebar({
  collapsed,
  eventMarket = false,
  onClose,
  onSearchOpen,
}: {
  collapsed: boolean
  eventMarket?: boolean
  onClose?: () => void
  onSearchOpen?: () => void
}) {
  const pathname = useLocation().pathname

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname.startsWith(href)

  return (
    <aside
        className={cn(
          'flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 ease-out',
          collapsed ? 'w-16' : 'w-60',
        )}
      >
        {/* Brand */}
        <div className={cn('flex items-center py-4', collapsed ? 'justify-center px-2' : 'justify-between px-4')}>
          <Link to={eventMarket ? '/markets' : '/'} className={cn('flex items-center gap-2', collapsed && 'justify-center')} onClick={onClose}>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-primary">
              {eventMarket ? <TrendingUp className="h-4 w-4" /> : <Goal className="h-4 w-4" />}
            </span>
            {collapsed ? null : (
              <span className="text-[15px] font-semibold tracking-tight text-foreground">
                {eventMarket ? 'Closemark' : 'GoalScape'}
              </span>
            )}
          </Link>
          <div className="flex items-center gap-1">
            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground md:hidden"
                aria-label="Close menu"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
            {onSearchOpen && <button
              type="button"
              onClick={onSearchOpen}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground',
                collapsed && 'hidden',
              )}
              aria-label="Search"
            >
              <Search className="h-4 w-4" />
            </button>}
          </div>
        </div>

        {/* Navigation */}
        <nav className={cn('flex-1 overflow-y-auto pb-4 no-scrollbar', collapsed ? 'px-2' : 'px-3')}>
          {(eventMarket ? eventSections : sections).map((section) => (
            <div key={section.title} className="mb-5">
              {collapsed ? null : (
                <p className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
                  {section.title}
                </p>
              )}
              <ul className="space-y-0.5">
                {section.items.map((item) => {
                  const active = isActive(item.href)
                  const Icon = item.icon
                  return (
                    <li key={item.href}>
                      <Link
                        to={item.href}
                        onClick={onClose}
                        className={cn(
                          'group flex items-center rounded-md py-1.5 text-sm transition-colors',
                          collapsed ? 'justify-center px-2' : 'gap-2.5 px-2',
                          active
                            ? 'bg-sidebar-accent text-foreground'
                            : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
                        )}
                      >
                        <Icon
                          className={cn(
                            'h-[18px] w-[18px] shrink-0',
                            active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground',
                          )}
                        />
                        {collapsed ? null : <span className="flex-1 truncate">{item.label}</span>}
                        {collapsed || !item.badge ? null : (
                          <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                            {item.badge}
                          </span>
                        )}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Footer user chip */}
        {!eventMarket && <div className={cn('border-t border-sidebar-border', collapsed ? 'p-2' : 'p-3')}>
          <Link
            to="/profile"
            onClick={onClose}
            className={cn(
              'flex items-center rounded-md py-1.5 transition-colors hover:bg-sidebar-accent',
              collapsed ? 'justify-center px-2' : 'gap-2.5 px-2',
            )}
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/20 text-xs font-semibold text-primary">
              B
            </span>
            {collapsed ? null : (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">bcb</p>
                <p className="truncate text-[11px] text-muted-foreground">+62.4% ROI</p>
              </div>
            )}
          </Link>
        </div>}
      </aside>
  )
}
