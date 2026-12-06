'use client'

import { useEffect, useState } from 'react'
import { PublicKey } from '@solana/web3.js'
import { Link } from 'react-router-dom'
import { PageLayout, PageHeader } from '@/components/layout/page-layout'
import { Section } from '@/components/shared/section'
import { Button } from '@/components/ui/button'
import { useDevnetWallet } from '@/hooks/use-devnet-wallet'
import { MARKET_CATALOG } from '@/lib/market-catalog'
import { formatTokenAmount, readSpotHoldings, type SpotHoldings } from '@/lib/predict-market'

const ADDRESSES = MARKET_CATALOG.map(market => market.address)

export default function PortfolioPage() {
  const { connected, connecting, restoring } = useDevnetWallet()

  return (
    <PageLayout>
      <PageHeader />
      <div className="mx-auto max-w-3xl px-6 py-6">
        <Section title="PREDICT spot holdings">
          <p className="mb-4 text-sm text-muted-foreground">YES and NO outcome shares on Solana devnet.</p>
          {connected ? (
            <WalletHoldings key={`${connected.wallet.name}:${connected.account.address}`} address={connected.account.address} />
          ) : (
            <p role="status" className="rounded-xl border border-border bg-surface/50 p-4 text-sm text-muted-foreground">
              {connecting || restoring ? 'Connecting your wallet…' : 'Connect your wallet to see your spot holdings.'}
            </p>
          )}
        </Section>
      </div>
    </PageLayout>
  )
}

function WalletHoldings({ address }: { address: string }) {
  const [holdings, setHoldings] = useState<ReadonlyMap<string, SpotHoldings> | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    async function load() {
      try {
        const balances = await readSpotHoldings(new PublicKey(address), ADDRESSES)
        if (current) setHoldings(balances)
      } catch {
        if (current) setHoldings(new Map())
      }
    }
    void load()
    return () => { current = false }
  }, [address, attempt])

  const loading = holdings === null
  const unavailable = holdings !== null && MARKET_CATALOG.some(({ address }) => {
    const balances = holdings.get(address)
    return balances?.yes == null || balances?.no == null
  })
  const display = (amount: bigint | null | undefined) => amount != null ? formatTokenAmount(amount) : loading ? '—' : 'Unavailable'

  return (
    <>
      {loading && <p role="status" className="mb-3 text-sm text-muted-foreground">Loading wallet holdings…</p>}
      {unavailable && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <p role="status" className="text-sm text-warning">Could not read all wallet holdings.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => { setHoldings(null); setAttempt(value => value + 1) }}>
            Retry
          </Button>
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border border-border bg-surface/50">
        <table aria-label="PREDICT spot holdings" aria-busy={loading} className="w-full text-sm">
          <thead className="border-b border-border text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-left font-medium sm:px-4">Market</th>
              <th scope="col" className="whitespace-nowrap px-3 py-2.5 text-right font-medium sm:px-4">YES shares</th>
              <th scope="col" className="whitespace-nowrap px-3 py-2.5 text-right font-medium sm:px-4">NO shares</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {MARKET_CATALOG.map(market => {
              const balances = holdings?.get(market.address)
              return (
                <tr key={market.slug}>
                  <th scope="row" className="px-3 py-3 text-left font-medium sm:px-4">
                    <Link to={`/markets/${market.slug}`} className="underline-offset-4 hover:underline">{market.title}</Link>
                  </th>
                  <td className="px-3 py-3 text-right tabular-nums sm:px-4">{display(balances?.yes)}</td>
                  <td className="px-3 py-3 text-right tabular-nums sm:px-4">{display(balances?.no)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
