/**
 * Client-side re-derivation of a deadline settlement, mirroring the resolver's
 * published rules in scripts/lib/deadline.cjs. The point is auditability: the
 * page recomputes the time-weighted mark and the observation hash from the same
 * JSON the resolver published, so a reader can check the payout instead of
 * trusting it.
 */

export interface ObservationSample {
  slot: number
  /** Confirmed block time, epoch seconds. */
  time: number
  /** Smallest time-adjusted reserve on either side, in token base units. */
  minReserve: number
  /** YES price in micro-mUSDC (base units). */
  yesMicros: number
}

export interface ObservationReport {
  position: string
  reference: string
  start: number
  end: number
  maxGapSeconds: number
  minimumReserveMicros: number
  samples: ObservationSample[]
}

export interface TwapResult {
  ok: boolean
  markMicros: bigint | null
  contributing: number
  error: string | null
}

const ONE_USDC_MICROS = 1_000_000n

/**
 * Time-weighted YES price over [start, end]. Each confirmed observation holds
 * until the next one, or until the window ends. Integer division rounds the
 * average down to one micro-mUSDC, exactly as the resolver does.
 */
export function calculateTwap(
  samples: ObservationSample[],
  start: number,
  end: number,
  { maxGapSeconds = 40, minimumReserveMicros = 5_000_000 }: { maxGapSeconds?: number; minimumReserveMicros?: number } = {},
): TwapResult {
  const ordered: ObservationSample[] = []
  for (const sample of samples) {
    const previous = ordered.length > 0 ? ordered[ordered.length - 1] : undefined
    if (!Number.isSafeInteger(sample.slot) || !Number.isSafeInteger(sample.time)
      || (previous && (sample.slot <= previous.slot || sample.time < previous.time))) {
      return { ok: false, markMicros: null, contributing: 0, error: 'Observations are not in increasing slot order.' }
    }
    if (previous?.time === sample.time) ordered.pop()
    ordered.push(sample)
  }

  let cursor = start
  let weighted = 0n
  let contributing = 0
  for (const [index, sample] of ordered.entries()) {
    const until = Math.min(end, ordered[index + 1]?.time ?? end)
    if (until <= cursor) continue
    if (sample.time > cursor || until - sample.time > maxGapSeconds) {
      return { ok: false, markMicros: null, contributing, error: 'Confirmed observations do not cover the settlement window.' }
    }
    if (!Number.isFinite(sample.minReserve) || sample.minReserve < minimumReserveMicros
      || !Number.isSafeInteger(sample.yesMicros) || sample.yesMicros < 0 || BigInt(sample.yesMicros) > ONE_USDC_MICROS) {
      return { ok: false, markMicros: null, contributing, error: 'The PREDICT pool was closed or below the liquidity minimum.' }
    }
    weighted += BigInt(sample.yesMicros) * BigInt(until - cursor)
    cursor = until
    contributing += 1
  }
  if (cursor !== end || contributing < 2) {
    return { ok: false, markMicros: null, contributing, error: 'At least two confirmed observations must contribute.' }
  }
  return { ok: true, markMicros: weighted / BigInt(end - start), contributing, error: null }
}

/** SHA-256 of the canonical observation JSON, as the resolver hashed it. */
export async function hashObservations(report: ObservationReport): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(report))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

export function microsToCents(micros: bigint | null): string {
  if (micros === null) return '—'
  return `${(Number(micros) / 1e6 * 100).toFixed(4)}¢`
}
