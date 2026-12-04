import { useCallback, useEffect, useRef, useState } from 'react'
import { DeadlineApiError, ERROR_COPY, deadline, errorMessage, type Position } from '@/lib/deadline-quote'

const REFRESH_MS = 15_000

export type PositionsStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error'

export interface ClaimState {
  phase: 'idle' | 'building' | 'submitting' | 'pending' | 'confirmed' | 'failed'
  positionAddress: string | null
  signature: string | null
  error: string | null
}

const IDLE_CLAIM: ClaimState = { phase: 'idle', positionAddress: null, signature: null, error: null }

/**
 * Reads a wallet's live deadline positions and walks a payout claim through
 * build → wallet signature → submit → confirmation. The read endpoint is a
 * proposed extension of the service; until it answers, `status` is
 * "unavailable" and the UI says so rather than implying there are no positions.
 */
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
  const pending = useRef(false)
  const signer = useRef(signTransaction)
  signer.current = signTransaction

  const refresh = useCallback(async () => {
    if (!trader) {
      setPositions([])
      setStatus('idle')
      return
    }
    if (pending.current) return
    pending.current = true
    try {
      const result = await deadline.getPositions(trader)
      setPositions(Array.isArray(result.positions) ? result.positions : [])
      setStatus('ready')
      setError(null)
    } catch (reason) {
      if (reason instanceof DeadlineApiError && (reason.status === 404 || reason.status === 501 || reason.code === 'POSITIONS_UNAVAILABLE')) {
        setStatus('unavailable')
        setError(null)
      } else {
        setStatus('error')
        setError(errorMessage(reason))
      }
    } finally {
      pending.current = false
    }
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

  return {
    positions,
    status,
    error,
    refresh,
    claim,
    claimPayout,
    resetClaim: () => setClaim(IDLE_CLAIM),
  }
}
