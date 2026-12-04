export interface MarketListing {
  slug: string
  address: string
  title: string
  label: string
  category: 'Macroeconomics' | 'Crypto' | 'Commodities'
}

export const FED_MARKET_SLUG = 'fed-rate-cut'

export const MARKET_CATALOG: readonly MarketListing[] = [
  {
    slug: FED_MARKET_SLUG,
    address: '4agFD9gMMkMZQxnJQZY5LSf5wyzgQgisG3Eanj1J4Qeq',
    title: 'Will the Fed cut rates in December 2026?',
    label: 'Fed rate cut',
    category: 'Macroeconomics',
  },
  {
    slug: 'bitcoin-december-14',
    address: '8F2HkUvxz9QVxKTvmFoRAok4hid1g5CEo2GCkTHo5TVj',
    title: 'Will Bitcoin be above $56,000 on Dec. 14 at 20:00 UTC?',
    label: 'Bitcoin price',
    category: 'Crypto',
  },
  {
    slug: 'ethereum-december-14',
    address: '78whdp4S72fK3JKG4q4JWL4quQBh1TpJq3vyHinNrNPq',
    title: 'Will Ethereum be above $1,575 on Dec. 14 at 20:00 UTC?',
    label: 'Ethereum price',
    category: 'Crypto',
  },
  {
    slug: 'solana-december-14',
    address: '7AdFzEqPCuGn8BzqEX4aCwLzbsoY11wgte9y7Tjre8vd',
    title: 'Will Solana be above $67 on Dec. 14 at 20:00 UTC?',
    label: 'Solana price',
    category: 'Crypto',
  },
  {
    slug: 'gold-december-14',
    address: 'Earj3ksEXidnoehR3mNQwXGpUfCgJdanZznt3uhJHjJ8',
    title: 'Will gold be above $3,650 on Dec. 14 at 20:00 UTC?',
    label: 'Gold price',
    category: 'Commodities',
  },
]
