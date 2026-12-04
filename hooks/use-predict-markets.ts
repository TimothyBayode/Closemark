import { useCallback, useEffect, useRef, useState } from 'react'
import { readPredictMarkets, type PredictMarket } from '@/lib/predict-market'

export function usePredictMarkets(addresses: readonly string[]) {
  const [markets, setMarkets] = useState<ReadonlyMap<string, PredictMarket>>(() => new Map())
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const pending = useRef<Promise<void> | null>(null)

  const refresh = useCallback(() => {
    if (pending.current) return pending.current
    setLoading(true)
    pending.current = readPredictMarkets(addresses).then(snapshots => {
      setMarkets(snapshots)
      setError(null)
    }).catch(reason => {
      setError(reason instanceof Error ? reason.message.split('\n')[0] : 'Could not load the PREDICT markets.')
    }).finally(() => {
      setLoading(false)
      pending.current = null
    })
    return pending.current
  }, [addresses])

  useEffect(() => {
    const whenVisible = () => { if (!document.hidden) void refresh() }
    whenVisible()
    const timer = window.setInterval(whenVisible, 20_000)
    document.addEventListener('visibilitychange', whenVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', whenVisible)
    }
  }, [refresh])

  return { markets, error, loading, refresh }
}
