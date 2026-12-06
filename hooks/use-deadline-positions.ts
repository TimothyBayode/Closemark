import { useCallback, useEffect, useRef, useState } from 'react'
import { DeadlineApiError, ERROR_COPY, deadline, errorMessage, type CloseQuote, type Fill, type Position } from '@/lib/deadline-quote'

const REFRESH_MS = 15_000
const CLOSE_STATUS_MS = 2_000

export type PositionsStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error'

export interface ClaimState {
  phase: 'idle' | 'building' | 'submitting' | 'pending' | 'confirmed' | 'failed'
  positionAddress: string | null
  signature: string | null
  error: string | null
}

/** quote → sign → submit, so the trader sees the close price before signing. */
export interface CloseState {
  phase: 'idle' | 'quoting' | 'quoted' | 'submitting' | 'pending' | 'confirmed' | 'failed'
  positionAddress: string | null
  quote: CloseQuote | null
  signature: string | null
  error: string | null
}

const IDLE_CLAIM: ClaimState = { phase: 'idle', positionAddress: null, signature: null, error: null }
const IDLE_CLOSE: CloseState = { phase: 'idle', positionAddress: null, quote: null, signature: null, error: null }

export function useDeadlinePositions({
  trader,
  signTransaction,
}: {
  trader: string | null
  signTransaction: (transactionBase64: string) => Promise<string>
}) {
  const [positions, setPositions] = useState<Position[]>([])
  const [status, setStatus] = useState<PositionsStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [claim, setClaim] = useState<ClaimState>(IDLE_CLAIM)
  const [close, setClose] = useState<CloseState>(IDLE_CLOSE)
  const [now, setNow] = useState(Date.now)
  const pending = useRef<Promise<void> | null>(null)
  const active = useRef(true)
  const closeRequestInFlight = useRef(false)
  const signedClose = useRef<string | null>(null)
  const signer = useRef(signTransaction)
  signer.current = signTransaction

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  const refresh = useCallback(async () => {
    if (!trader) {
      setPositions([])
      setStatus('idle')
      return
    }
    if (pending.current) return pending.current
    pending.current = deadline.getPositions(trader).then(result => {
      setPositions(Array.isArray(result.positions) ? result.positions : [])
      setStatus('ready')
      setError(null)
    }).catch(reason => {
      if (reason instanceof DeadlineApiError && (reason.status === 404 || reason.status === 501 || reason.code === 'POSITIONS_UNAVAILABLE')) {
        setStatus('unavailable')
        setError(null)
      } else {
        setStatus('error')
        setError(errorMessage(reason))
      }
    }).finally(() => {
      pending.current = null
    })
    return pending.current
  }, [trader])

  useEffect(() => {
    void refresh()
    if (!trader) return
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh()
    }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh, trader])

  // A submitted claim confirms on a later poll, not on the submit response.
  useEffect(() => {
    if (claim.phase !== 'pending' || !claim.positionAddress) return
    const position = positions.find(entry => entry.positionAddress === claim.positionAddress)
    if (position?.claim?.claimed) {
      setClaim(current => ({ ...current, phase: 'confirmed', signature: position.claim?.claimSignature ?? current.signature }))
    }
  }, [claim.phase, claim.positionAddress, positions])

  const claimPayout = useCallback(async (positionAddress: string) => {
    if (!trader) return
    setClaim({ phase: 'building', positionAddress, signature: null, error: null })
    try {
      const intent = await deadline.requestClaim(positionAddress, trader)
      setClaim({ phase: 'submitting', positionAddress, signature: null, error: null })
      const signed = await signer.current(intent.transactionBase64)
      setClaim({ phase: 'pending', positionAddress, signature: null, error: null })
      const result = await deadline.submitClaim(positionAddress, signed)
      if (result.status === 'failed') {
        const detail = result.error
        setClaim({
          phase: 'failed',
          positionAddress,
          signature: null,
          error: (detail && (ERROR_COPY[detail.code] ?? detail.message)) ?? 'The claim failed.',
        })
        return
      }
      if (result.status === 'confirmed') {
        setClaim({ phase: 'confirmed', positionAddress, signature: result.transactionSignature, error: null })
        await refresh()
        return
      }
      setClaim({ phase: 'pending', positionAddress, signature: result.transactionSignature, error: null })
    } catch (reason) {
      setClaim({ phase: 'failed', positionAddress, signature: null, error: errorMessage(reason) })
    }
  }, [refresh, trader])

  const applyCloseFill = useCallback((fill: Fill) => {
    setClose(current => current.quote?.quoteId === fill.quoteId ? {
      ...current,
      phase: fill.status,
      signature: fill.transactionSignature,
      error: fill.error ? ERROR_COPY[fill.error.code] ?? fill.error.message : null,
    } : current)
    if (fill.status === 'confirmed') void refresh()
  }, [refresh])

  useEffect(() => {
    if (close.phase !== 'pending' || !close.quote) return
    const { quoteId, expiresAt } = close.quote
    let cancelled = false
    let timer: number | undefined
    const poll = async () => {
      try {
        const status = await deadline.getCloseFill(quoteId)
        if (cancelled) return
        applyCloseFill(status)
        if (status.status !== 'pending') return
      } catch (reason) {
        if (cancelled) return
        if (reason instanceof DeadlineApiError && reason.code === 'FILL_NOT_FOUND' && Date.now() >= expiresAt * 1000) {
          setClose(current => ({ ...current, phase: 'failed', error: 'The quote expired before a close was submitted.' }))
          return
        }
      }
      timer = window.setTimeout(() => void poll(), CLOSE_STATUS_MS)
    }
    void poll()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [applyCloseFill, close.phase, close.quote])

  useEffect(() => {
    if (close.phase !== 'quoted' && close.phase !== 'pending') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [close.phase])

  const closeBusy = close.phase === 'quoting' || close.phase === 'submitting' || close.phase === 'pending'
  const requestClose = useCallback(async (positionAddress: string) => {
    if (!trader || closeBusy || closeRequestInFlight.current) return
    closeRequestInFlight.current = true
    signedClose.current = null
    setClose({ phase: 'quoting', positionAddress, quote: null, signature: null, error: null })
    try {
      const quote = await deadline.requestCloseQuote(positionAddress, trader)
      if (!active.current) return
      if (quote.trader !== trader || quote.positionAddress !== positionAddress) {
        throw new Error('The close quote did not match this wallet and position.')
      }
      setNow(Date.now())
      setClose({ phase: 'quoted', positionAddress, quote, signature: null, error: null })
    } catch (reason) {
      setClose({ phase: 'failed', positionAddress, quote: null, signature: null, error: errorMessage(reason) })
    } finally {
      closeRequestInFlight.current = false
    }
  }, [closeBusy, trader])

  const confirmClose = useCallback(async () => {
    const { quote } = close
    if (!quote || quote.trader !== trader || closeRequestInFlight.current
        || (close.phase !== 'quoted' && close.phase !== 'pending')) return
    if (Date.now() >= quote.expiresAt * 1000) {
      setNow(Date.now())
      return
    }
    closeRequestInFlight.current = true
    setClose(current => ({ ...current, phase: 'submitting', error: null }))
    try {
      const signed = signedClose.current ?? await signer.current(quote.transactionBase64)
      if (!active.current) return
      if (Date.now() >= quote.expiresAt * 1000 && !signedClose.current) throw new Error(ERROR_COPY.QUOTE_EXPIRED)
      signedClose.current = signed
      // Keep the quote ID and signed bytes after a dropped response. Retry
      // sends the same approval; it never signs or creates a new transaction.
      const result = await deadline.submitClose(quote.quoteId, signed)
      if (active.current) applyCloseFill(result)
    } catch (reason) {
      if (!active.current) return
      const rejected = reason instanceof DeadlineApiError && reason.status >= 400 && reason.status < 500
      const uncertain = signedClose.current !== null && !rejected
      setNow(Date.now())
      setClose(current => ({ ...current, phase: uncertain ? 'pending' : 'failed',
        error: uncertain ? 'Checking whether the close was submitted.' : errorMessage(reason) }))
      if (!uncertain) void refresh()
    } finally {
      closeRequestInFlight.current = false
    }
  }, [applyCloseFill, close, refresh, trader])

  const resetClose = () => { if (!closeBusy && !closeRequestInFlight.current) setClose(IDLE_CLOSE) }
  const closeExpiresIn = close.quote ? Math.max(0, close.quote.expiresAt - Math.floor(now / 1000)) : 0

  return {
    positions,
    status,
    error,
    refresh,
    claim,
    claimPayout,
    resetClaim: () => setClaim(IDLE_CLAIM),
    close,
    closeBusy,
    closeExpiresIn,
    requestClose,
    confirmClose,
    resetClose,
  }
}
