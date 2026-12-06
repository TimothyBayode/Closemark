import { useRef, useState } from 'react'

const SPIN_DURATION_MS = 1000

export function useRefreshFeedback(refresh: () => Promise<void>, loading = false) {
  const [requested, setRequested] = useState(false)
  const inProgress = useRef(false)
  const refreshing = loading || requested

  async function onRefresh() {
    if (refreshing || inProgress.current) return
    inProgress.current = true
    setRequested(true)

    // Keep feedback visible for one turn even when the request is cached.
    const minimumFeedback = new Promise<void>(resolve => window.setTimeout(resolve, SPIN_DURATION_MS))
    try {
      await refresh()
    } finally {
      await minimumFeedback
      inProgress.current = false
      setRequested(false)
    }
  }

  return { refreshing, onRefresh }
}
