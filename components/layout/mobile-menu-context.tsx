'use client'

import { createContext, useContext, type ReactNode } from 'react'

interface MobileMenuContextValue {
  open: () => void
  close: () => void
  openSidebar: () => void
  openSearch: (query?: string) => void
  toggle: () => void
  isOpen: boolean
  sidebarOpen: boolean
}

const MobileMenuContext = createContext<MobileMenuContextValue | null>(null)

export function MobileMenuProvider({
  children,
  value,
}: {
  children: ReactNode
  value: MobileMenuContextValue
}) {
  return <MobileMenuContext.Provider value={value}>{children}</MobileMenuContext.Provider>
}

export function useMobileMenu(): MobileMenuContextValue {
  const ctx = useContext(MobileMenuContext)
  if (!ctx) throw new Error('useMobileMenu must be used within MobileMenuProvider')
  return ctx
}
