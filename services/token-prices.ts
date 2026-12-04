const tokens = [
  { id: 'solana', symbol: 'SOL', name: 'Solana' },
  { id: 'jupiter-exchange-solana', symbol: 'JUP', name: 'Jupiter' },
  { id: 'raydium', symbol: 'RAY', name: 'Raydium' },
  { id: 'jito-governance-token', symbol: 'JTO', name: 'Jito' },
  { id: 'pyth-network', symbol: 'PYTH', name: 'Pyth Network' },
  { id: 'orca', symbol: 'ORCA', name: 'Orca' },
  { id: 'bonk', symbol: 'BONK', name: 'Bonk' },
  { id: 'dogwifcoin', symbol: 'WIF', name: 'dogwifhat' },
]

const params = new URLSearchParams({
  ids: tokens.map(token => token.id).join(','),
  vs_currencies: 'usd',
  include_24hr_change: 'true',
  include_last_updated_at: 'true',
})

export interface TokenPrice {
  id: string
  symbol: string
  name: string
  usd: number
  change24h: number | null
  updatedAt: number | null
}

interface CoinGeckoQuote {
  usd?: unknown
  usd_24h_change?: unknown
  last_updated_at?: unknown
}

export async function fetchSolanaTokenPrices(signal: AbortSignal): Promise<TokenPrice[]> {
  const response = await fetch(`https://api.coingecko.com/api/v3/simple/price?${params}`, { signal })
  if (!response.ok) throw new Error(`Token price request failed (${response.status})`)

  const data: Record<string, CoinGeckoQuote> | null = await response.json()
  const prices: TokenPrice[] = []
  for (const token of tokens) {
    const quote = data?.[token.id]
    if (typeof quote?.usd !== 'number' || !Number.isFinite(quote.usd) || quote.usd <= 0) continue

    const change = quote.usd_24h_change
    const updated = quote.last_updated_at
    prices.push({
      ...token,
      usd: quote.usd,
      change24h: typeof change === 'number' && Number.isFinite(change) ? change : null,
      updatedAt: typeof updated === 'number' && Number.isFinite(updated) && updated > 0 ? updated * 1_000 : null,
    })
  }
  if (!prices.length) throw new Error('No Solana token prices returned')
  return prices
}
