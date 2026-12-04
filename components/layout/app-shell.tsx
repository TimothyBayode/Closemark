'use client'

import { useState, useEffect, type ReactNode } from 'react'
import { Sidebar } from './sidebar'
import { TokenTicker } from './token-ticker'
import { MobileMenuProvider } from './mobile-menu-context'
import { SearchModal } from '@/components/shared/search-modal'
import { cn } from '@/lib/utils'

export function AppShell({ children }: { children: ReactNode }) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const searchOpen = showSearch
  const openSearch = (query = '') => {
    setSearchQuery(query)
    setShowSearch(true)
  }

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        if (showSearch) {
          setShowSearch(false)
        } else {
          openSearch()
        }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [showSearch])

  return (
    <>
      <div
        className={cn(
          'flex h-screen flex-col overflow-hidden bg-background text-foreground transition-[filter] duration-200',
          (searchOpen || mobileMenuOpen) && 'blur-sm',
        )}
      >
        <TokenTicker />
        <div className="flex flex-1 overflow-hidden">
          {/* Desktop sidebar */}
          <div className="relative hidden md:block">
            <Sidebar collapsed={sidebarCollapsed} onCollapse={() => setSidebarCollapsed(true)} />
          </div>

          <MobileMenuProvider
            value={{
              open: () => setMobileMenuOpen(true),
              close: () => setMobileMenuOpen(false),
              openSidebar: () => {
                if (window.matchMedia('(min-width: 768px)').matches) {
                  setSidebarCollapsed(false)
                } else {
                  setMobileMenuOpen(true)
                }
              },
              openSearch,
              toggle: () => {
                if (window.matchMedia('(min-width: 768px)').matches) {
                  setSidebarCollapsed((v) => !v)
                } else {
                  setMobileMenuOpen(true)
                }
              },
              isOpen: mobileMenuOpen,
              sidebarOpen: !sidebarCollapsed,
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
            <Sidebar collapsed={false} onClose={() => setMobileMenuOpen(false)} />
          </div>
        </div>
      )}

      {searchOpen && <SearchModal key={searchQuery} initialQuery={searchQuery} onClose={() => setShowSearch(false)} />}
    </>
  )
}
