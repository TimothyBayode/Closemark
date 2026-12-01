'use client'

import { useState, useEffect, type ReactNode } from 'react'
import { useMatch } from 'react-router-dom'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { Sidebar } from './sidebar'
import { MatchTicker } from './match-ticker'
import { MobileMenuProvider } from './mobile-menu-context'
import { SearchModal } from '@/components/shared/search-modal'
import { cn } from '@/lib/utils'

export function AppShell({ children }: { children: ReactNode }) {
  const isEventMarket = useMatch('/markets')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const searchOpen = !isEventMarket && showSearch
  const openSearch = isEventMarket ? undefined : () => setShowSearch(true)

  useEffect(() => {
    if (isEventMarket) return
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setShowSearch((v) => !v)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [isEventMarket])

  return (
    <>
      <div
        className={cn(
          'flex h-screen flex-col overflow-hidden bg-background text-foreground transition-[filter] duration-200',
          (searchOpen || mobileMenuOpen) && 'blur-sm',
        )}
      >
        {!isEventMarket && <MatchTicker />}
        <div className="flex flex-1 overflow-hidden">
          {/* Desktop sidebar toggle */}
          <div className="relative hidden md:block">
            <Sidebar collapsed={sidebarCollapsed} eventMarket={Boolean(isEventMarket)} onSearchOpen={openSearch} />
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              className="absolute -right-2.5 top-[72px] z-10 flex h-6 w-5 -translate-y-1/2 items-center justify-center rounded-r-md border border-l-0 border-sidebar-border bg-sidebar text-muted-foreground shadow-sm transition-all duration-200 ease-out hover:bg-sidebar-accent hover:text-foreground"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!sidebarCollapsed}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-3.5 w-3.5" />
              ) : (
                <PanelLeftClose className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          <MobileMenuProvider
            value={{
              open: () => setMobileMenuOpen(true),
              close: () => setMobileMenuOpen(false),
              isOpen: mobileMenuOpen,
            }}
          >
            <main className="flex-1 overflow-hidden">{children}</main>
          </MobileMenuProvider>
        </div>
      </div>

      {/* Mobile sidebar overlay — outside blurred container */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div
            className="absolute inset-0 bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="absolute left-0 top-0 h-full">
            <Sidebar collapsed={false} eventMarket={Boolean(isEventMarket)} onClose={() => setMobileMenuOpen(false)} onSearchOpen={openSearch} />
          </div>
        </div>
      )}

      {searchOpen && <SearchModal onClose={() => setShowSearch(false)} />}
    </>
  )
}
