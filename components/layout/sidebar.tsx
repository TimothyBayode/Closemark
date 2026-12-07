'use client'

import { Link, useLocation } from 'react-router-dom'
import {
  Home,
  MessagesSquare,
  TrendingUp,
  Briefcase,
  Trophy,
  X,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface NavItem {
  label: string
  href: string
  icon: LucideIcon
}

interface NavSection {
  title: string
  items: NavItem[]
}

const sections: NavSection[] = [
  {
    title: 'Discover',
    items: [
      { label: 'News', href: '/feed', icon: Home },
      { label: 'Discussions', href: '/discussions', icon: MessagesSquare },
    ],
  },
  {
    title: 'Markets',
    items: [{ label: 'Markets', href: '/markets', icon: TrendingUp }],
  },
  {
    title: 'My Closemark',
    items: [
      { label: 'Portfolio', href: '/portfolio', icon: Briefcase },
      { label: 'Leaderboard', href: '/leaderboard', icon: Trophy },
    ],
  },
]

export function Sidebar({
  collapsed,
  onClose,
  onCollapse,
}: {
  collapsed: boolean
  onClose?: () => void
  onCollapse?: () => void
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
          <Link
            to="/"
            aria-label="Closemark home"
            className={cn('flex items-center', collapsed ? 'justify-center' : 'min-w-0')}
            onClick={onClose}
          >
            {collapsed ? (
              <>
                <img src="/favicon.png" alt="Closemark" className="h-8 w-8 rounded-md object-contain light:hidden" />
                <img src="/black.png" alt="Closemark" className="hidden h-8 w-8 rounded-md object-contain light:block" />
              </>
            ) : (
              <>
                <img src="/logo-dark-theme.png" alt="Closemark" className="h-6 w-auto max-w-[150px] object-contain light:hidden" />
                <img src="/logo-light-theme.png" alt="Closemark" className="hidden h-6 w-auto max-w-[150px] object-contain light:block" />
              </>
            )}
          </Link>
          <div className="flex items-center gap-1">
            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground md:hidden"
                aria-label="Close menu"
              >
                <X className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onCollapse}
                className={cn(
                  'flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground',
                  collapsed && 'hidden',
                )}
                aria-label="Collapse sidebar"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Navigation */}
        <nav className={cn('flex-1 overflow-y-auto pb-4 no-scrollbar', collapsed ? 'px-2' : 'px-3')}>
          {sections.map((section) => (
            <div key={section.title} className="mb-5">
              {collapsed ? null : (
                <p className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
                  {section.title}
                </p>
              )}
              <ul className="space-y-1.5">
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
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
  )
}
