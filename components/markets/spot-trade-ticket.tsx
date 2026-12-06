import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Loader2, Wallet } from 'lucide-react'
import { PublicKey } from '@solana/web3.js'
import { Button } from '@/components/ui/button'
import { useDevnetWallet, walletSigner } from '@/hooks/use-devnet-wallet'
import {
  DevnetRateLimitError, formatTokenAmount, parseTokenAmount, quoteSpot, QUOTE_LIFETIME_MS, readSpotBalances, submitSpotTrade, swapExplorer,
  type PredictMarket, type OrderAction, type Outcome, type SpotBalances,
} from '@/lib/predict-market'
import { cn } from '@/lib/utils'

export function SpotTradeTicket({ market, refreshMarket }: { market: PredictMarket | null; refreshMarket: () => Promise<void> }) {
  const wallet = useDevnetWallet()
  const address = wallet.connected?.account.address
  const [action, setAction] = useState<OrderAction>('buy')
  const [side, setSide] = useState<Outcome>('yes')
  const [amount, setAmount] = useState('5')
  const [funds, setFunds] = useState<{ address: string; balances?: SpotBalances; error?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [result, setResult] = useState<{ signature: string; label: string } | null>(null)
  const [tradeError, setTradeError] = useState<string | null>(null)

  const account = wallet.connected?.account
  useEffect(() => {
    if (!account || !market) return
    let current = true
    readSpotBalances(new PublicKey(account.publicKey), market).then(balances => {
      if (current) setFunds({ address: account.address, balances })
    }).catch(error => {
      if (current) setFunds({ address: account.address, error: error instanceof DevnetRateLimitError
        ? error.message : 'Wallet balances could not be loaded. Refresh the market to retry.' })
    })
    return () => { current = false }
  }, [account, market, result])

  const input = parseTokenAmount(amount)
  const { quote, quoteError } = useMemo(() => {
    if (!market || market.status !== 'open' || input === null || input === 0n) return { quote: null }
    try {
      return { quote: quoteSpot(market, action, side, input) }
    } catch (error) {
      return { quote: null, quoteError: error instanceof Error ? error.message : 'No executable quote.' }
    }
  }, [market, action, side, input])

  const balanceResult = address && funds?.address === address ? funds : null
  const balances = balanceResult?.balances
  const inputUnit = action === 'buy' ? 'mUSDC' : side.toUpperCase()
  const outputUnit = action === 'buy' ? `${side.toUpperCase()} shares` : 'mUSDC'
  const available = balances?.[action === 'buy' ? 'musdc' : side]
  const needsSol = balances?.sol === 0
  const insufficient = available !== undefined && input !== null && input > available
  const label = `${action === 'buy' ? 'Buy' : 'Sell'} ${side.toUpperCase()}`

  async function submit() {
    if (!wallet.connected || !quote || !market || !balances || needsSol || insufficient || inFlight.current) return
    const { wallet: provider, account: signerAccount } = wallet.connected
    inFlight.current = true
    setBusy(true)
    setTradeError(null)
    setResult(null)
    try {
      if (Date.now() - market.checkedAt > QUOTE_LIFETIME_MS) throw new Error('The quote expired. Review the refreshed price.')
      const signature = await submitSpotTrade(walletSigner(provider, signerAccount), quote)
      setResult({ signature, label })
    } catch (error) {
      setTradeError(error instanceof Error ? error.message.split('\n')[0] : 'The swap could not be confirmed.')
    } finally {
      await refreshMarket()
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="spot-ticket-title" className="rounded-xl border border-border bg-surface/50 p-5 sm:p-6">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h2 id="spot-ticket-title" className="font-semibold text-foreground">Trade outcome shares</h2>
          <p className="mt-1 text-xs text-muted-foreground">PREDICT spot market</p>
        </div>
        <span className="rounded-md bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary">YES / NO</span>
      </div>

      <div className="mb-4 grid grid-cols-2 rounded-lg border bg-background p-1" aria-label="Trade action">
        {(['buy', 'sell'] as const).map(value => (
          <button key={value} type="button" aria-pressed={action === value} disabled={busy}
            onClick={() => { setAction(value); setAmount(value === 'buy' ? '5' : '1'); setTradeError(null) }}
            className={cn('rounded-md py-1.5 text-sm capitalize transition-colors', action === value ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
            {value}
          </button>
        ))}
      </div>
      <div className="mb-4 grid grid-cols-2 gap-2" aria-label="Outcome">
        {(['yes', 'no'] as const).map(value => (
          <button key={value} type="button" aria-pressed={side === value} disabled={busy}
            onClick={() => { setSide(value); setTradeError(null) }}
            className={cn('rounded-lg border px-3 py-2 text-sm font-semibold uppercase transition-colors', side === value
              ? value === 'yes' ? 'border-success/50 bg-success/10 text-success' : 'border-danger/50 bg-danger/10 text-danger'
              : 'text-muted-foreground hover:text-foreground')}>
            {value}
          </button>
        ))}
      </div>

      <label htmlFor="spot-amount" className="mb-1.5 block text-xs font-medium text-muted-foreground">Amount to {action === 'buy' ? 'spend' : 'sell'}</label>
      <div className="mb-1.5 flex items-center rounded-lg border bg-background px-3 focus-within:border-ring">
        <input id="spot-amount" value={amount} inputMode="decimal" maxLength={20} disabled={busy}
          onChange={event => { setAmount(event.target.value); setTradeError(null) }}
          className="min-w-0 flex-1 bg-transparent py-2.5 font-mono text-base outline-none" />
        <span className="text-xs font-medium text-muted-foreground">{inputUnit}</span>
      </div>
      {available !== undefined && <p className="text-xs text-muted-foreground">Available: <span className="font-mono">{formatTokenAmount(available)} {inputUnit}</span></p>}
      {input === null && <p className="mt-2 text-xs text-warning">Use a number with up to six decimal places.</p>}
      {quoteError && <p className="mt-2 text-xs text-warning">{quoteError}</p>}

      <dl aria-label="Trade quote" className="my-5 space-y-2 rounded-lg border bg-background/60 p-3 text-xs">
        <QuoteRow label="Est. receive" value={quote ? `${formatTokenAmount(quote.output)} ${outputUnit}` : '—'} />
        <QuoteRow label="PREDICT fee" value={quote ? `${formatTokenAmount(quote.fee)} mUSDC` : '—'} />
        <QuoteRow label="Minimum received · 1% slippage" value={quote ? `${formatTokenAmount(quote.minimum)} ${outputUnit}` : '—'} />
      </dl>

      {wallet.connected ? (
        <>
          <div className="mb-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span title={address} className="truncate">{wallet.connected.wallet.name} · {address?.slice(0, 4)}…{address?.slice(-4)}</span>
            <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => void wallet.disconnect()}>Disconnect</Button>
          </div>
          <Button type="button" size="lg" disabled={!quote || !balances || needsSol || insufficient || busy}
            onClick={() => void submit()} className="w-full">
            {busy ? <><Loader2 className="animate-spin" /> Confirming swap…</> : label}
          </Button>
          {balanceResult?.error && <p className="mt-2 text-xs text-warning">{balanceResult.error}</p>}
          {needsSol && <p className="mt-2 text-xs text-warning">Add <a href="https://faucet.solana.com/" target="_blank" rel="noreferrer" className="underline">devnet SOL</a> for transaction fees.</p>}
          {insufficient && <p className="mt-2 text-xs text-warning">Insufficient {inputUnit} in this wallet.</p>}
          {action === 'buy' && balances?.musdc === 0n && <a className="mt-2 inline-block text-xs text-primary hover:underline" href="https://pm-amm-devnet.vercel.app/" target="_blank" rel="noreferrer">Get test mUSDC from PREDICT</a>}
        </>
      ) : wallet.wallets.length ? (
        <div className="grid gap-2">
          {wallet.wallets.map(provider => (
            <Button key={provider.name} type="button" size="lg" disabled={wallet.connecting} onClick={() => void wallet.connect(provider)}>
              <Wallet /> {wallet.connecting ? 'Connecting…' : `Connect ${provider.name}`}
            </Button>
          ))}
        </div>
      ) : (
        <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"><Wallet className="mt-0.5 size-4 shrink-0" /> Connect from a browser with a Solana wallet such as Phantom or Solflare, with devnet enabled.</p>
      )}

      {(wallet.error || tradeError) && <p role="alert" className="mt-3 break-words text-xs text-danger">{tradeError ?? wallet.error}</p>}
      {result && <a role="status" href={swapExplorer(result.signature)} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-success hover:underline">
        {result.label} confirmed <ArrowUpRight className="size-3" />
      </a>}
    </section>
  )
}

function QuoteRow({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className="shrink-0 font-mono text-foreground">{value}</dd></div>
}
