import { useEffect, useState } from 'react'
import { readMarketHistory, type MarketHistory } from '@/lib/market-history'

const POLL_MS = 10_000

/**
 * Confirmed-sample history for one pool. The server records a sample at most
 * every 12 seconds, so polling faster than that only adds noise.
 */
export function useMarketHistory(pool: string | null) {
  const [history, setHistory] = useState<MarketHistory | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(Boolean(pool))

  useEffect(() => {
    if (!pool) {
      setHistory(null)
      setError(null)
      setLoading(false)
      return
    }

    let cancelled = false
    const controller = new AbortController()
    setHistory(null)
    setError(null)
    setLoading(true)

    const load = async () => {
      if (document.hidden) return
      try {
        const next = await readMarketHistory(pool, { signal: controller.signal })
        if (cancelled) return
        // Never replace a longer series with a shorter one from an older read.
        setHistory(previous => previous && previous.pool === next.pool && next.samples.length < previous.samples.length ? previous : next)
        setError(null)
      } catch (cause) {
        if (cancelled || controller.signal.aborted) return
        setError(cause instanceof Error ? cause.message : 'Could not load price history.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    const onVisible = () => { void load() }
    void load()
    const timer = window.setInterval(onVisible, POLL_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [pool])

  return { history, error, loading }
}
