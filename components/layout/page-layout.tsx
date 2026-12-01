'use client'

import { useState, type ReactNode } from 'react'
import { PanelRightClose, PanelRightOpen, Menu } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useMobileMenu } from './mobile-menu-context'

/**
 * Two-column workspace: a scrollable main column and an optional right
 * context panel (like the reference's progress/assignees panel).
 */
export function PageLayout({
  children,
  panel,
}: {
  children: ReactNode
  panel?: ReactNode
}) {
  const [panelCollapsed, setPanelCollapsed] = useState(false)

  return (
    <div className="flex h-full overflow-hidden">
      <div className="flex-1 overflow-x-hidden overflow-y-auto">{children}</div>
      {panel ? (
        <div className="relative hidden min-w-0 xl:block">
          <button
            type="button"
            onClick={() => setPanelCollapsed((v) => !v)}
            className="absolute -left-2.5 top-1/2 z-10 flex h-6 w-5 -translate-y-1/2 items-center justify-center rounded-l-md border border-r-0 border-border bg-background text-muted-foreground shadow-sm transition-all duration-200 ease-out hover:bg-accent hover:text-foreground"
            aria-label={panelCollapsed ? 'Show panel' : 'Hide panel'}
          >
            {panelCollapsed ? (
              <PanelRightOpen className="h-3.5 w-3.5" />
            ) : (
              <PanelRightClose className="h-3.5 w-3.5" />
            )}
          </button>
          <aside
            className={cn(
              'overflow-y-auto border-l border-border bg-background transition-[width] duration-200 ease-out',
              panelCollapsed ? 'w-0 overflow-hidden' : 'w-[340px]',
            )}
          >
            {panel}
          </aside>
        </div>
      ) : null}
    </div>
  )
}

/** Header row used at the top of each workspace page. */
export function PageHeader({
  breadcrumb,
  title,
  actions,
}: {
  breadcrumb?: ReactNode
  title?: ReactNode
  actions?: ReactNode
}) {
  const { open, isOpen } = useMobileMenu()
  return (
    <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-border bg-background/80 px-6 backdrop-blur">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <button
          type="button"
          onClick={open}
          className={cn('md:hidden', isOpen && 'hidden')}
          aria-label="Open menu"
        >
          <Menu className="h-4 w-4" />
        </button>
        {breadcrumb}
        {title ? <span className="font-medium text-foreground">{title}</span> : null}
      </div>
      <div className="flex items-center gap-2">{actions}</div>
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
