import { useCallback, useEffect, useRef, useState } from 'react'
import { deadline, errorMessage, type Series } from '@/lib/deadline-quote'
import { SIMULATION_ENABLED, simulatedSeries } from '@/lib/deadline-sim'

const REFRESH_MS = 20_000

/**
 * Reads the Fed deadline series. Live numbers come from the quote service; when
 * it reports a draft or unavailable series the simulator can be switched on to
 * review the trade flow, and the UI labels every simulated number.
 */
export function useDeadlineSeries({ referenceYesPriceBaseUnits }: { referenceYesPriceBaseUnits: string | null }) {
  const [live, setLive] = useState<Series | null>(null)
  const [liveError, setLiveError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [simulated, setSimulated] = useState(false)
  const pending = useRef<Promise<void> | null>(null)
  const reference = useRef(referenceYesPriceBaseUnits)
  reference.current = referenceYesPriceBaseUnits

  const refresh = useCallback(() => {
    if (pending.current) return pending.current
    setLoading(true)
    pending.current = deadline.getSeries()
      .then(series => {
        setLive(series)
        setLiveError(null)
      })
      .catch(reason => {
        setLiveError(errorMessage(reason))
      })
      .finally(() => {
        setLoading(false)
        pending.current = null
      })
    return pending.current
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh()
    }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh])

  const series = simulated ? simulatedSeries(reference.current) : live

  return {
    series,
    transport: simulated ? 'simulated' as const : 'live' as const,
    liveError,
    loading,
    refresh,
    /** No-op outside a development build: the simulator is not a demo path. */
    simulate: () => { if (SIMULATION_ENABLED) setSimulated(true) },
    stopSimulating: () => setSimulated(false),
    simulationAvailable: SIMULATION_ENABLED,
  }
}
