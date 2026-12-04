/** One confirmed PREDICT mark sample; `p` is the YES price in base units (1e6 = $1). */
export interface MarketSample {
  t: number
  slot: number
  p: number
}

export interface MarketHistory {
  pool: string
  source: 'predict-confirmed-samples'
  sampleIntervalSeconds: number
  samples: MarketSample[]
  lastSampledAt: number | null
  generatedAt: number
  warning: string | null
}

const ENDPOINT = (import.meta.env.VITE_MARKET_HISTORY_URL as string | undefined) ?? '/api/v1/markets/history'

export async function readMarketHistory(pool: string, { signal, limit = 1_200 }: { signal?: AbortSignal; limit?: number } = {}): Promise<MarketHistory> {
  const response = await fetch(`${ENDPOINT}?pool=${encodeURIComponent(pool)}&limit=${limit}`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? `Price history is unavailable (${response.status}).`)
  }
  return response.json()
}
