import { api } from '@/lib/api-client'
import type { TxOddsPayload } from '@/lib/txline-types'
import type { Market, MarketOutcome, MarketType } from '@/types'

function parseOdds(price: number): number {
  return price / 1000
}

function getMarketType(): MarketType {
  return 'Winner'
}

function toOutcomes(
  priceNames: string[],
  prices: number[],
  pct: string[],
): MarketOutcome[] {
  return priceNames.map((name, i) => {
    const decimalOdds = prices[i] ? parseOdds(prices[i]) : 0
    return {
      id: `outcome-${i}`,
      label: name,
      odds: decimalOdds,
      probability: decimalOdds > 0 ? 1 / decimalOdds : 0,
    }
  })
}

function toMarket(
  payload: TxOddsPayload,
  fixtureId: string,
): Market {
  return {
    id: payload.MessageId,
    matchId: fixtureId,
    type: getMarketType(),
    outcomes: toOutcomes(payload.PriceNames, payload.Prices, payload.Pct),
    liquidity: 0,
    volume: 0,
  }
}

export async function fetchOddsForFixture(
  fixtureId: string,
): Promise<Market[]> {
  const data = await api<TxOddsPayload[]>(
    `/api/odds/snapshot/${fixtureId}`,
  )
  return (data ?? []).map((p) => toMarket(p, fixtureId))
}
