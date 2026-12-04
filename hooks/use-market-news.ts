import { useCallback, useEffect, useRef, useState } from 'react'
import { loadMarketNews, SAVED_NEWS, type NewsItem } from '@/lib/market-news'

export function useMarketNews(refreshMs = 5 * 60 * 1000) {
  const [items, setItems] = useState<NewsItem[]>(SAVED_NEWS)
  const [live, setLive] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const pending = useRef<Promise<void> | null>(null)

  const refresh = useCallback(() => {
    if (pending.current) return pending.current
    setLoading(true)
    pending.current = loadMarketNews()
      .then(result => {
        setItems(result.items)
        setLive(result.live)
        setError(result.error)
      })
      .finally(() => {
        setLoading(false)
        pending.current = null
      })
    return pending.current
  }, [])

  useEffect(() => {
    void refresh()
    if (!refreshMs) return
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh()
    }, refreshMs)
    return () => window.clearInterval(timer)
  }, [refresh, refreshMs])

  return { items, live, error, loading, refresh }
}
