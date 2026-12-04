import { useCallback, useEffect, useState } from 'react'

export type Theme = 'dark' | 'light'

const STORAGE_KEY = 'closemark-theme'

function readTheme(): Theme {
  if (typeof document === 'undefined') return 'light'
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === 'dark' || stored === 'light') return stored
  } catch {
    // Storage can be unavailable; fall through to the class on <html>.
  }
  return document.documentElement.classList.contains('light') ? 'light' : 'dark'
}

/** Switches between the light and dark palettes by toggling `.light` on <html>. Light is the default. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme)

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('light', theme === 'light')
    try {
      window.localStorage.setItem(STORAGE_KEY, theme)
    } catch {
      // Private mode can reject storage; the class on <html> still applies.
    }
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme)
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'light' ? '#f7f8fa' : '#09090b')
  }, [theme])

  const toggle = useCallback(() => {
    setTheme((previous) => (previous === 'dark' ? 'light' : 'dark'))
  }, [])

  return { theme, toggle }
}
