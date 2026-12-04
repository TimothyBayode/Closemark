import { Keypair, PublicKey } from '@solana/web3.js'
import { TOKEN_SCALE } from '@/lib/predict-market'
import type { Address, Fill, Quote, Series, Side, UInt } from '@/lib/deadline-quote'

/**
 * Local stand-in for the deadline quote service.
 *
 * The backend only issues quotes for offline fixtures, so until a funded maker
 * and an agreed schedule exist there is nothing live to call. This simulator
 * exists so the ticket, signing gate, fill polling and position states can be
 * built and reviewed against the real response shapes. Everything it produces
 * is labelled "simulated" in the UI: no transaction is built, nothing is signed
 * by the wallet and no funds move.
 */

const STORAGE_KEY = 'closemark-deadline-sim-v1'

/**
 * The simulator is a development tool. It is compiled in only for `vite dev`
 * builds, or when `VITE_DEADLINE_SIM=1` is set for a deliberate preview build,
 * so a production demo can never show a fabricated fill next to real trading.
 */
export const SIMULATION_ENABLED = Boolean(import.meta.env.DEV) || import.meta.env.VITE_DEADLINE_SIM === '1'

const SERIES_ID = 'fed-cut-dec-2026-devnet-v1'
const POOL = '4agFD9gMMkMZQxnJQZY5LSf5wyzgQgisG3Eanj1J4Qeq'
const ESCROW = '6ufYtSkbXJmPu6Eq2y8qs3PXX9Z7ch9oXa9ABKx1hb2s'
const MINT = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ'

const TRADING_MINUTES = 10
const WINDOW_MINUTES = 5
const REFUND_GRACE_SECONDS = 90
const QUOTE_TTL_SECONDS = 30
const MAX_CONTRACTS = 10n

interface SimPosition {
  quoteId: string
  side: Side
  quantity: UInt
  entryYesPriceBaseUnits: UInt
  traderCollateralBaseUnits: UInt
  makerCollateralBaseUnits: UInt
  positionAddress: Address
  transactionSignature: string
  confirmedAt: number
}

interface SimState {
  schedule: { cutoff: number; start: number; end: number; refundAfter: number }
  positions: SimPosition[]
  quotes: Record<string, { quote: Quote; submittedAt: number | null }>
}

function freshSchedule(now = Date.now()) {
  const cutoff = Math.floor(now / 1000) + TRADING_MINUTES * 60
  const start = cutoff + 60
  return { cutoff, start, end: start + WINDOW_MINUTES * 60, refundAfter: start + WINDOW_MINUTES * 60 + REFUND_GRACE_SECONDS }
}

function read(): SimState {
  const fallback: SimState = { schedule: freshSchedule(), positions: [], quotes: {} }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as SimState
    if (!parsed?.schedule || !Array.isArray(parsed.positions) || typeof parsed.quotes !== 'object') return fallback
    return parsed
  } catch {
    return fallback
  }
}

function write(state: SimState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Private mode; the in-memory state still drives the current view.
  }
}

function scheduleState(state: SimState, now = Date.now()): 'open' | 'closed' {
  return now / 1000 < state.schedule.cutoff ? 'open' : 'closed'
}

function availableContracts(state: SimState): bigint {
  const used = state.positions.reduce((total, position) => total + BigInt(position.quantity), 0n)
  const remaining = MAX_CONTRACTS - used
  return remaining > 0n ? remaining : 0n
}

export function simulatedSeries(referenceYesPriceBaseUnits: UInt | null): Series {
  const state = read()
  const now = Date.now()
  const open = scheduleState(state, now) === 'open'
  const remaining = open ? availableContracts(state).toString() : '0'
  return {
    seriesId: SERIES_ID,
    cluster: 'devnet',
    state: open ? 'open' : 'closed',
    escrowProgram: ESCROW,
    referencePool: POOL,
    collateralMint: MINT,
    collateralDecimals: 6,
    schedule: state.schedule,
    resolver: 'SimResolver1111111111111111111111111111111111',
    maker: 'SimMaker1111111111111111111111111111111111111',
    feePayer: 'SimMaker1111111111111111111111111111111111111',
    referenceYesPriceBaseUnits,
    referenceObservedAt: referenceYesPriceBaseUnits ? Math.floor(now / 1000) : null,
    availableContracts: { long: remaining, short: remaining },
  }
}

/** Builds a quote priced off the live reference mark, with no maker buffer. */
export function simulatedQuote(input: {
  trader: Address
  side: Side
  quantity: UInt
  referenceYesPriceBaseUnits: UInt
}): Quote {
  const state = read()
  const quantity = BigInt(input.quantity)
  if (quantity <= 0n || quantity > availableContracts(state)) {
    throw new Error(`Simulated capacity allows at most ${availableContracts(state)} contracts.`)
  }
  const entry = BigInt(input.referenceYesPriceBaseUnits)
  const deposit = input.side === 'long' ? entry : TOKEN_SCALE - entry
  const quote: Quote = {
    quoteId: `sim-${crypto.randomUUID()}`,
    seriesId: SERIES_ID,
    trader: input.trader,
    side: input.side,
    quantity: input.quantity,
    referenceYesPriceBaseUnits: input.referenceYesPriceBaseUnits,
    entryYesPriceBaseUnits: String(entry),
    traderCollateralBaseUnits: String(quantity * deposit),
    makerCollateralBaseUnits: String(quantity * (TOKEN_SCALE - deposit)),
    expiresAt: Math.floor(Date.now() / 1000) + QUOTE_TTL_SECONDS,
    lastValidBlockHeight: 0,
    positionAddress: Keypair.generate().publicKey.toBase58(),
    // The simulator builds nothing: there is no transaction to sign.
    transactionBase64: '',
  }
  state.quotes[quote.quoteId] = { quote, submittedAt: null }
  write(state)
  return quote
}

/** Marks a simulated quote as submitted; the fill confirms on a later poll. */
export function submitSimulatedFill(quoteId: string): Fill {
  const state = read()
  const record = state.quotes[quoteId]
  if (!record) return { quoteId, positionAddress: '', status: 'failed', transactionSignature: null, error: { code: 'QUOTE_NOT_FOUND', message: 'Unknown simulated quote.' } }
  if (!record.submittedAt) {
    record.submittedAt = Date.now()
    write(state)
    return { quoteId, positionAddress: record.quote.positionAddress, status: 'pending', transactionSignature: null, error: null }
  }
  // Confirm on the next poll, mimicking a landed transaction.
  const signature = `sim-${PublicKey.default.toBase58().slice(0, 8)}-${quoteId.slice(4, 12)}`
  if (!state.positions.some(position => position.quoteId === quoteId)) {
    state.positions.push({
      quoteId,
      side: record.quote.side,
      quantity: record.quote.quantity,
      entryYesPriceBaseUnits: record.quote.entryYesPriceBaseUnits,
      traderCollateralBaseUnits: record.quote.traderCollateralBaseUnits,
      makerCollateralBaseUnits: record.quote.makerCollateralBaseUnits,
      positionAddress: record.quote.positionAddress,
      transactionSignature: signature,
      confirmedAt: Date.now(),
    })
    write(state)
  }
  return { quoteId, positionAddress: record.quote.positionAddress, status: 'confirmed', transactionSignature: signature, error: null }
}

export interface SimulatedPosition extends SimPosition {
  settlementMarkBaseUnits: UInt | null
}

export function simulatedPositions(): SimulatedPosition[] {
  const state = read()
  return [...state.positions].reverse().map(position => ({ ...position, settlementMarkBaseUnits: null }))
}

export function resetSimulation() {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing to clear.
  }
}

export function simulatedSchedule(): SimState['schedule'] {
  return read().schedule
}
