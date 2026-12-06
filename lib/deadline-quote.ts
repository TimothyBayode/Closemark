import { TOKEN_SCALE } from '@/lib/predict-market'

/**
 * Typed client for the deadline future quote/fill API agreed in
 * backend/deadline/quote-fill-api.md. Amounts stay as integer base-unit
 * strings across this boundary; only display code turns them into decimals.
 */

export type Address = string
export type UInt = string
export type UnixSeconds = number
export type Side = 'long' | 'short'

export interface Schedule {
  cutoff: UnixSeconds
  start: UnixSeconds
  end: UnixSeconds
  refundAfter: UnixSeconds
}

export type SeriesState = 'draft' | 'open' | 'closed' | 'unavailable'

export interface Series {
  seriesId: string
  cluster: 'devnet'
  state: SeriesState
  escrowProgram: Address
  referencePool: Address
  collateralMint: Address
  collateralDecimals: number
  schedule: Schedule | null
  resolver: Address | null
  maker: Address | null
  feePayer: Address | null
  referenceYesPriceBaseUnits: UInt | null
  referenceObservedAt: UnixSeconds | null
  availableContracts: Record<Side, UInt>
}

export interface Quote {
  quoteId: string
  seriesId: string
  trader: Address
  side: Side
  quantity: UInt
  referenceYesPriceBaseUnits: UInt
  entryYesPriceBaseUnits: UInt
  traderCollateralBaseUnits: UInt
  makerCollateralBaseUnits: UInt
  expiresAt: UnixSeconds
  lastValidBlockHeight: number
  positionAddress: Address
  transactionBase64: string
}

export interface Fill {
  quoteId: string
  positionAddress: Address
  status: 'pending' | 'confirmed' | 'failed'
  transactionSignature: string | null
  error: { code: string; message: string } | null
}

export interface Settlement {
  markBaseUnits: UInt
  /** Null when the quote service has not seen the settlement transaction. */
  settledAt: UnixSeconds | null
  transactionSignature: string | null
  /** SHA-256 of the canonical observation JSON the resolver signed over. */
  observationHash: string
  observations: SettlementObservation[] | null
  evidenceUrl: string | null
}

export interface SettlementObservation {
  slot: number
  time: UnixSeconds
  minReserve: number
  yesMicros: number
}

export interface Position {
  positionAddress: Address
  seriesId: string
  trader: Address
  side: Side
  status?: 'open' | 'settled' | 'refunded' | 'closed'
  quantity: UInt
  entryYesPriceBaseUnits: UInt
  traderCollateralBaseUnits: UInt
  makerCollateralBaseUnits: UInt
  openedAt: UnixSeconds | null
  /** Whether an open position is still within its early-close window. */
  closable?: boolean
  transactionSignature: string | null
  settlement: Settlement | null
  close?: { priceBaseUnits: UInt; transactionSignature: string | null } | null
  claim: {
    claimable: boolean
    payoutBaseUnits: UInt | null
    claimed: boolean
    claimSignature: string | null
  } | null
  refund: {
    eligible: boolean
    refunded: boolean
    refundSignature: string | null
  } | null
}

/**
 * A firm, wallet-bound offer to end one open position at an agreed mark. The
 * maker takes the other side, so both participants sign the transaction.
 */
export interface CloseQuote {
  quoteId: string
  seriesId: string
  positionAddress: Address
  trader: Address
  side: Side
  quantity: UInt
  closeYesPriceBaseUnits: UInt
  payoutBaseUnits: UInt
  expiresAt: UnixSeconds
  lastValidBlockHeight: number
  transactionBase64: string
}

export interface PositionsResponse {
  positions: Position[]
  observedAt: UnixSeconds
}

export interface ClaimIntent {
  positionAddress: Address
  transactionBase64: string
  expiresAt: UnixSeconds
}

export interface ClaimResult {
  positionAddress: Address
  status: 'pending' | 'confirmed' | 'failed'
  transactionSignature: string | null
  error: { code: string; message: string } | null
}

export interface SeriesView {
  series: Series
  /** Where the numbers came from: the quote service, or the local simulator. */
  transport: 'live' | 'simulated'
  /** Set when the live route failed and the simulator took over. */
  transportNote: string | null
}

const API_BASE = import.meta.env.VITE_DEADLINE_API_URL ?? '/api/v1/deadline'
const SERIES_ID = 'fed-cut-dec-2026-devnet-v1'
const TIMEOUT_MS = 6000

export class DeadlineApiError extends Error {
  code: string
  status: number

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'DeadlineApiError'
    this.code = code
    this.status = status
  }
}

/** Plain-language copy for every documented API error code. */
export const ERROR_COPY: Record<string, string> = {
  INVALID_REQUEST: 'That request was rejected. Check the size and try again.',
  INVALID_TRADER_SIGNATURE: 'The signature did not match the quoted transaction. Nothing was submitted.',
  SERIES_NOT_FOUND: 'This future series no longer exists.',
  QUOTE_NOT_FOUND: 'That quote has expired or was already closed.',
  FILL_NOT_FOUND: 'No fill was recorded for that quote.',
  SERIES_NOT_OPEN: 'This series is not accepting trades.',
  QUOTE_EXPIRED: 'The quote expired before it was signed. Request a fresh one.',
  QUOTE_MISMATCH: 'The signed transaction did not match the quote. Request a fresh one.',
  TRADER_UNFUNDED: 'The wallet does not have enough mUSDC and SOL for this size.',
  MAKER_CAPACITY: 'The maker is fully committed right now. Try a smaller size or wait.',
  RATE_LIMITED: 'Too many requests. Wait a moment and retry.',
  RPC_UNAVAILABLE: 'The chain could not be read. Retry shortly.',
  REFERENCE_UNAVAILABLE: 'No fresh PREDICT reference price, so the maker cannot quote.',
  TRANSACTION_FAILED: 'The transaction failed on chain.',
  BLOCKHASH_EXPIRED: 'The blockhash expired before the transaction landed. Request a new quote.',
  POSITIONS_UNAVAILABLE: 'The service does not publish positions yet, so only positions opened in this session are shown.',
  NOTHING_TO_CLAIM: 'There is no payout to claim on this position yet.',
  ALREADY_CLAIMED: 'This position has already paid out.',
  CLAIM_EXPIRED: 'The claim transaction expired. Request a new one.',
  REFUND_NOT_DUE: 'The refund window opens after the observation window closes.',
  POSITION_NOT_FOUND: 'No position matches this series at that address.',
  POSITION_WALLET_MISMATCH: 'Only a wallet in this position can close or claim it.',
  POSITION_NOT_OPEN: 'This position is already settled, closed or refunded.',
  CLOSE_NOT_OPEN: 'Early close is only available until the observation window ends.',
  CLOSE_UNAVAILABLE: 'Early close needs the escrow program upgrade. Nothing was submitted.',
  CLOSE_REJECTED: 'The close transaction did not pass preflight. Nothing was submitted.',
  CLOSE_PENDING: 'A close for this position is already awaiting confirmation.',
  CLOSE_FEE_TOO_HIGH: 'The wallet added a priority fee above the maker’s limit. Lower the fee in your wallet and try again.',
}

export function errorMessage(error: unknown): string {
  if (error instanceof DeadlineApiError) return ERROR_COPY[error.code] ?? error.message
  if (error instanceof Error) return error.message
  return 'Something went wrong.'
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      const detail = payload?.error
      throw new DeadlineApiError(
        response.status,
        typeof detail?.code === 'string' ? detail.code : 'INVALID_REQUEST',
        typeof detail?.message === 'string' ? detail.message : `The quote service returned ${response.status}.`,
      )
    }
    return payload as T
  } finally {
    window.clearTimeout(timer)
  }
}

export const deadline = {
  seriesId: SERIES_ID,

  getSeries: (seriesId = SERIES_ID) => request<Series>(`/series/${seriesId}`),

  requestQuote: (input: { seriesId?: string; trader: Address; side: Side; quantity: UInt }) =>
    request<Quote>('/quotes', {
      method: 'POST',
      body: JSON.stringify({
        seriesId: input.seriesId ?? SERIES_ID,
        trader: input.trader,
        side: input.side,
        quantity: input.quantity,
      }),
    }),

  submitFill: (quoteId: string, signedTransactionBase64: string) =>
    request<Fill>(`/quotes/${quoteId}/fill`, {
      method: 'POST',
      body: JSON.stringify({ signedTransactionBase64 }),
    }),

  getFill: (quoteId: string) => request<Fill>(`/quotes/${quoteId}/fill`),

  getPositions: (trader: Address, seriesId = SERIES_ID) =>
    request<PositionsResponse>(`/positions?trader=${encodeURIComponent(trader)}&seriesId=${encodeURIComponent(seriesId)}`),

  /** Quotes an early close of one open position at the maker's current bid/ask. */
  requestCloseQuote: (positionAddress: Address, trader: Address) =>
    request<CloseQuote>('/close-quotes', {
      method: 'POST',
      body: JSON.stringify({ seriesId: SERIES_ID, trader, positionAddress }),
    }),

  submitClose: (quoteId: string, signedTransactionBase64: string) =>
    request<Fill>(`/close-quotes/${quoteId}/fill`, {
      method: 'POST',
      body: JSON.stringify({ signedTransactionBase64 }),
    }),

  getCloseFill: (quoteId: string) => request<Fill>(`/close-quotes/${quoteId}/fill`),

  /** Builds the wallet-signed payout (or refund) transaction for one position. */
  requestClaim: (positionAddress: Address, trader: Address) =>
    request<ClaimIntent>(`/positions/${positionAddress}/claim`, {
      method: 'POST',
      body: JSON.stringify({ trader }),
    }),

  submitClaim: (positionAddress: Address, signedTransactionBase64: string) =>
    request<ClaimResult>(`/positions/${positionAddress}/claim/fill`, {
      method: 'POST',
      body: JSON.stringify({ signedTransactionBase64 }),
    }),
}

export function baseUnitsToNumber(value: UInt): number {
  return Number(BigInt(value)) / Number(TOKEN_SCALE)
}

/** YES price in cents for display, from base units. */
export function baseUnitsToCents(value: UInt | null): string {
  if (value === null) return '—'
  return `${(baseUnitsToNumber(value) * 100).toFixed(2)}¢`
}

export function sideDeposit(side: Side, entryYesPrice: UInt): bigint {
  const price = BigInt(entryYesPrice)
  return side === 'long' ? price : TOKEN_SCALE - price
}
