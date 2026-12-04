import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DeadlineApiError, deadline, errorMessage, type Fill, type Quote, type Side, type UInt,
} from '@/lib/deadline-quote'
import { simulatedQuote, submitSimulatedFill } from '@/lib/deadline-sim'

export type TradePhase = 'idle' | 'quoting' | 'quoted' | 'submitting' | 'pending' | 'confirmed' | 'failed'

const POLL_MS = 2000
const MAX_POLLS = 20

/** Drives one quote → sign → submit → confirm cycle, with safe retries. */
export function useDeadlineTrade(input: {
  trader: string | null
  transport: 'live' | 'simulated'
  referenceYesPriceBaseUnits: string | null
  /** Signs the quoted transaction and returns the serialized signed bytes. */
  signTransaction?: (transactionBase64: string) => Promise<string>
}) {
  const [phase, setPhase] = useState<TradePhase>('idle')
  const [quote, setQuote] = useState<Quote | null>(null)
  const [fill, setFill] = useState<Fill | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const signed = useRef<string | null>(null)
  const timer = useRef<number | null>(null)
  const polls = useRef(0)

  const stopPolling = useCallback(() => {
    if (timer.current !== null) window.clearInterval(timer.current)
    timer.current = null
  }, [])

  useEffect(() => stopPolling, [stopPolling])

  useEffect(() => {
    if (phase !== 'quoted') return
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(tick)
  }, [phase])

  const reset = useCallback(() => {
    stopPolling()
    signed.current = null
    polls.current = 0
    setQuote(null)
    setFill(null)
    setError(null)
    setPhase('idle')
  }, [stopPolling])

  const poll = useCallback((quoteId: string, transport: 'live' | 'simulated') => {
    stopPolling()
    polls.current = 0
    timer.current = window.setInterval(() => {
      polls.current += 1
      const read = transport === 'simulated' ? Promise.resolve(submitSimulatedFill(quoteId)) : deadline.getFill(quoteId)
      void read
        .then(next => {
          setFill(next)
          if (next.status === 'confirmed') {
            stopPolling()
            setPhase('confirmed')
          } else if (next.status === 'failed') {
            stopPolling()
            setPhase('failed')
            setError(next.error ? errorMessage(new DeadlineApiError(400, next.error.code, next.error.message)) : 'The transaction failed.')
          } else if (polls.current >= MAX_POLLS) {
            stopPolling()
            setPhase('pending')
          }
        })
        .catch(reason => {
          if (polls.current >= MAX_POLLS) {
            stopPolling()
            setPhase('pending')
          }
          setError(errorMessage(reason))
        })
    }, POLL_MS)
  }, [stopPolling])

  const requestQuote = useCallback(async (side: Side, quantity: UInt) => {
    if (!input.trader) {
      setError('Connect a devnet wallet first.')
      return
    }
    setError(null)
    setFill(null)
    signed.current = null
    setPhase('quoting')
    try {
      const next = input.transport === 'simulated'
        ? simulatedQuote({
          trader: input.trader,
          side,
          quantity,
          referenceYesPriceBaseUnits: input.referenceYesPriceBaseUnits ?? '0',
        })
        : await deadline.requestQuote({ trader: input.trader, side, quantity })
      setQuote(next)
      setNow(Date.now())
      setPhase('quoted')
    } catch (reason) {
      setPhase('idle')
      setError(errorMessage(reason))
    }
  }, [input.trader, input.transport, input.referenceYesPriceBaseUnits])

  const submit = useCallback(async () => {
    if (!quote) return
    setError(null)
    setPhase('submitting')
    try {
      let next: Fill
      if (input.transport === 'simulated') {
        next = submitSimulatedFill(quote.quoteId)
      } else {
        if (!signed.current) {
          if (!input.signTransaction) throw new Error('The wallet cannot sign this quote.')
          signed.current = await input.signTransaction(quote.transactionBase64)
        }
        next = await deadline.submitFill(quote.quoteId, signed.current)
      }
      setFill(next)
      if (next.status === 'confirmed') {
        setPhase('confirmed')
        return
      }
      if (next.status === 'failed') {
        setPhase('failed')
        setError(next.error ? errorMessage(new DeadlineApiError(400, next.error.code, next.error.message)) : 'The transaction failed.')
        return
      }
      setPhase('pending')
      poll(quote.quoteId, input.transport)
    } catch (reason) {
      setPhase('quoted')
      setError(errorMessage(reason))
    }
  }, [input.signTransaction, input.transport, poll, quote])

  /** Re-posts the exact same signed bytes; the service dedupes by quote ID. */
  const retry = useCallback(() => {
    if (!quote) return
    void submit()
  }, [quote, submit])

  const expiresIn = quote ? Math.max(0, quote.expiresAt - Math.floor(now / 1000)) : null
  const expired = expiresIn !== null && expiresIn === 0 && phase === 'quoted'

  return { phase, quote, fill, error, now, expiresIn, expired, requestQuote, submit, retry, reset, setError }
}
