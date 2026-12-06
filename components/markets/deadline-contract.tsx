import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Clock3, ExternalLink, Loader2, RefreshCw, ShieldCheck, Wallet } from 'lucide-react'
import { Transaction } from '@solana/web3.js'
import { Button } from '@/components/ui/button'
import { useDeadlineSeries } from '@/hooks/use-deadline-series'
import { useDeadlineTrade } from '@/hooks/use-deadline-trade'
import { useDevnetWallet, walletSigner } from '@/hooks/use-devnet-wallet'
import { useRefreshFeedback } from '@/hooks/use-refresh-feedback'
import { decodeBase64, encodeBase64 } from '@/lib/base64'
import { tradabilityFor, QUOTE_TTL_SECONDS } from '@/lib/deadline-freshness'
import { baseUnitsToCents, type Series, type Side } from '@/lib/deadline-quote'
import { resetSimulation, simulatedPositions } from '@/lib/deadline-sim'
import { formatTokenAmount, TOKEN_SCALE } from '@/lib/predict-market'
import { cn } from '@/lib/utils'
import evidence from '@/programs/deadline-escrow/fed-devnet-observations.json'

const PROOF_URL = `https://explorer.solana.com/address/${evidence.position}?cluster=devnet`

function formatCountdown(ms: number) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000)
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor(seconds / 3600) % 24
  const minutes = Math.floor(seconds / 60) % 60
  const clock = [hours, minutes, seconds % 60].map(value => String(value).padStart(2, '0')).join(':')
  return days > 0 ? `${days}d ${clock}` : clock
}

function shortAddress(value: string) {
  return value.length <= 12 ? value : `${value.slice(0, 4)}…${value.slice(-4)}`
}

function stateBadge(series: Series | null, simulated: boolean) {
  if (simulated) return { label: 'Simulated series', tone: 'warning' as const }
  if (!series) return { label: 'Series unavailable', tone: 'muted' as const }
  if (series.state === 'open') return { label: 'Series open', tone: 'success' as const }
  if (series.state === 'draft') return { label: 'Draft · quotes disabled', tone: 'muted' as const }
  if (series.state === 'closed') return { label: 'Series closed', tone: 'muted' as const }
  return { label: 'Series unavailable', tone: 'muted' as const }
}

export function DeadlineContract({ referencePrice, preselectedSide }: { referencePrice: number | null; preselectedSide?: Side | null }) {
  const referenceYesPriceBaseUnits = useMemo(
    () => (referencePrice === null ? null : String(BigInt(Math.round(referencePrice * Number(TOKEN_SCALE))))),
    [referencePrice],
  )
  const series = useDeadlineSeries({ referenceYesPriceBaseUnits })
  const { refreshing, onRefresh } = useRefreshFeedback(series.refresh, series.loading)
  const wallet = useDevnetWallet()
  const [side, setSide] = useState<Side>(preselectedSide ?? 'long')
  const [quantity, setQuantity] = useState('10')
  const [now, setNow] = useState(() => Date.now())
  const simulated = series.transport === 'simulated'
  // Simulated quotes are not signed, so they can be reviewed without a wallet.
  const trader = wallet.connected?.account.address ?? (simulated ? 'SimTrader111111111111111111111111111111111111' : null)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const signTransaction = useCallback(async (transactionBase64: string) => {
    if (!wallet.connected) throw new Error('Connect a devnet wallet first.')
    const transaction = Transaction.from(decodeBase64(transactionBase64))
    const signed = await walletSigner(wallet.connected.wallet, wallet.connected.account).signTransaction(transaction)
    return encodeBase64(signed.serialize({ requireAllSignatures: false, verifySignatures: false }))
  }, [wallet.connected])

  const trade = useDeadlineTrade({
    trader,
    transport: series.transport,
    referenceYesPriceBaseUnits,
    signTransaction,
  })

  useEffect(() => {
    if (trade.phase === 'confirmed') void series.refresh()
  }, [trade.phase, series])

  const active = series.series
  const badge = stateBadge(active, simulated)
  const schedule = active?.schedule ?? null
  const available = active ? BigInt(active.availableContracts[side]) : 0n
  const size = /^\d{1,7}$/.test(quantity) && Number(quantity) > 0 ? BigInt(quantity) : null
  const tradability = tradabilityFor(active, now)

  const gate = (() => {
    if (!active) return 'The quote service did not return this series.'
    if (active.state !== 'open') return simulated ? 'The simulated series has closed.' : tradability.reason ?? 'No series is open for trading yet.'
    if (referenceYesPriceBaseUnits === null) return 'Waiting for a fresh PREDICT reference price.'
    if (!tradability.tradable) return tradability.reason
    if (available === 0n) return simulated ? 'No contracts are available right now.' : 'The maker has no free collateral right now, so no contracts can be quoted.'
    if (size === null) return 'Enter a whole number of contracts.'
    if (size > available) return `At most ${available} contracts are available.`
    if (!simulated && !wallet.connected) return 'Connect a devnet wallet to trade.'
    return null
  })()

  const positions = simulated ? simulatedPositions() : []
  const fill = trade.fill
  const entryLabel = baseUnitsToCents(trade.quote?.entryYesPriceBaseUnits ?? active?.referenceYesPriceBaseUnits ?? null)

  return (
    <section aria-labelledby="deadline-title" className="overflow-hidden rounded-xl border border-border bg-surface/50">
      <div className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="mb-2 flex items-center gap-2 text-[11px] font-semibold tracking-wide text-primary uppercase">
              <Clock3 className="size-4" /> Deadline futures
            </p>
            <h2 id="deadline-title" className="text-xl font-semibold tracking-tight">Trade the Fed odds to a deadline</h2>
            <p className="mt-1.5 max-w-xl text-sm text-muted-foreground">
              A separate, fully collateralised contract on the average YES price during the scheduled observation window. Long
              gains when the mark rises, short when it falls.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('rounded-full border px-2.5 py-1 text-xs font-medium',
              badge.tone === 'success' ? 'border-success/30 bg-success/10 text-success'
                : badge.tone === 'warning' ? 'border-warning/30 bg-warning/5 text-warning'
                  : 'text-muted-foreground')}>
              {badge.label}
            </span>
            {simulated && (
              <button type="button" onClick={() => { resetSimulation(); series.stopSimulating() }}
                className="cursor-pointer text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                Exit simulation
              </button>
            )}
          </div>
        </div>

        {simulated && (
          <p className="rounded-lg border border-warning/25 bg-warning/5 px-4 py-3 text-xs text-warning">
            Simulated series. Prices follow the live PREDICT mark and the flow is real, but no transaction is built or signed
            and no funds move. Turn this off once the quote service is live.
          </p>
        )}

        {!simulated && series.liveError && (
          <p role="status" className="rounded-lg border border-warning/20 bg-warning/5 px-4 py-3 text-xs text-warning">
            The quote service is unreachable ({series.liveError}). {active ? 'Showing the last terms it returned.' : ''}
          </p>
        )}

        {active && (
          <dl className="grid gap-4 rounded-lg border bg-background/60 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">Trading cutoff</dt>
              <dd className="mt-1 font-medium">
                {schedule ? new Date(schedule.cutoff * 1000).toUTCString().replace(/ GMT$/, ' UTC') : 'Not scheduled'}
              </dd>
              {schedule && <dd className="mt-0.5 font-mono text-xs text-muted-foreground">in {formatCountdown((schedule.cutoff * 1000) - now)}</dd>}
              {schedule && !tradability.tradable && tradability.reason && (
                <dd className="mt-0.5 text-xs text-warning">{tradability.reason}</dd>
              )}
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Observation window</dt>
              <dd className="mt-1 font-medium">
                {schedule
                  ? `${new Date(schedule.start * 1000).toISOString().slice(11, 16)}–${new Date(schedule.end * 1000).toISOString().slice(11, 16)} UTC`
                  : 'Not scheduled'}
              </dd>
              {schedule && <dd className="mt-0.5 text-xs text-muted-foreground">{new Date(schedule.start * 1000).toUTCString().slice(0, 16)}</dd>}
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Reference YES mark</dt>
              <dd className="mt-1 font-mono font-medium">{baseUnitsToCents(active.referenceYesPriceBaseUnits ?? referenceYesPriceBaseUnits)}</dd>
              <dd className="mt-0.5 text-xs text-muted-foreground">PREDICT, not an entry price</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Available size</dt>
              <dd className="mt-1 font-mono font-medium">{active.availableContracts[side]} contracts</dd>
              <dd className="mt-0.5 text-xs text-muted-foreground">per side</dd>
            </div>
          </dl>
        )}

        {!schedule && !simulated && (
          <div className="rounded-lg border bg-background/60 p-4">
            <p className="text-sm font-medium">{active ? 'No executable series yet' : 'No series published'}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {!active
                ? 'The quote service did not return this series. It may not be mounted yet; the ticket enables itself as soon as a series is published.'
                : <>The Fed series is still a draft: no schedule, maker or resolver is approved, so the service will not issue a
                  quote.
                  {series.simulationAvailable
                    ? ' You can review the trade flow against the live reference mark with a simulated series.'
                    : ' The ticket below is wired to the quote API and enables itself as soon as the series opens.'}</>}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {series.simulationAvailable && (
                <Button type="button" variant="outline" onClick={series.simulate}>
                  Preview the trade flow
                </Button>
              )}
              <button type="button" disabled={refreshing} aria-busy={refreshing} onClick={() => void onRefresh()}
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground enabled:hover:text-foreground">
                <RefreshCw className={cn('size-3.5', refreshing && 'motion-safe:animate-spin')} aria-hidden />
                {refreshing ? 'Checking the service…' : 'Recheck the service'}
              </button>
            </div>
          </div>
        )}

        {active && (
          <div className="grid gap-5 2xl:grid-cols-2">
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2" aria-label="Position side">
                {(['long', 'short'] as const).map(value => {
                  const Icon = value === 'long' ? ArrowUpRight : ArrowDownRight
                  return (
                    <button type="button" key={value} aria-pressed={side === value} onClick={() => { setSide(value); trade.reset() }}
                      className={cn('flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-medium transition-colors', side === value
                        ? value === 'long' ? 'border-success/50 bg-success/10 text-success' : 'border-danger/50 bg-danger/10 text-danger'
                        : 'text-muted-foreground hover:text-foreground')}>
                      <Icon className="size-3.5 shrink-0" /> {value === 'long' ? 'Long · Odds Up' : 'Short · Odds Down'}
                    </button>
                  )
                })}
              </div>

              <label htmlFor="deadline-size" className="block text-xs text-muted-foreground">Contracts
                <input id="deadline-size" value={quantity} inputMode="numeric" maxLength={7}
                  onChange={event => { setQuantity(event.target.value); trade.reset() }}
                  className="mt-1.5 w-full rounded-md border bg-background px-2.5 py-2 font-mono text-sm text-foreground outline-none focus:border-ring" />
              </label>

              {gate && trade.phase === 'idle' && <p className="text-xs text-muted-foreground">{gate}</p>}

              {!simulated && !wallet.connected && (
                <div className="flex flex-wrap items-center gap-2">
                  {wallet.wallets.length === 0
                    ? <p className="text-xs text-warning">No Solana wallet detected. Install one that supports devnet.</p>
                    : wallet.wallets.map(provider => (
                      <Button key={provider.name} type="button" variant="outline" disabled={wallet.connecting}
                        onClick={() => void wallet.connect(provider)}>
                        <Wallet className="size-4" /> Connect {provider.name}
                      </Button>
                    ))}
                  {wallet.error && <p className="text-xs text-warning">{wallet.error}</p>}
                </div>
              )}

              {trade.phase === 'idle' && (
                <Button type="button" disabled={Boolean(gate) || series.loading}
                  onClick={() => void trade.requestQuote(side, String(size ?? 0n))}>
                  Get quote
                </Button>
              )}

              {trade.error && <p role="status" className="text-xs text-warning">{trade.error}</p>}
            </div>

            <div className="space-y-3 rounded-lg border bg-background/60 p-4 text-xs">
              {trade.quote ? (
                <>
                  <div className="flex justify-between gap-3"><span className="text-muted-foreground">Entry (YES)</span>
                    <span className="shrink-0 font-mono font-medium">{baseUnitsToCents(trade.quote.entryYesPriceBaseUnits)}</span></div>
                  <div className="flex justify-between gap-3"><span className="text-muted-foreground">Contracts</span>
                    <span className="shrink-0 font-mono font-medium">{trade.quote.quantity}</span></div>
                  <div className="flex justify-between gap-3"><span className="text-muted-foreground">Your collateral</span>
                    <span className="shrink-0 font-mono font-medium">{formatTokenAmount(BigInt(trade.quote.traderCollateralBaseUnits))} mUSDC</span></div>
                  <div className="flex justify-between gap-3"><span className="text-muted-foreground">Maker collateral</span>
                    <span className="shrink-0 font-mono">{formatTokenAmount(BigInt(trade.quote.makerCollateralBaseUnits))} mUSDC</span></div>
                  <div className="flex justify-between gap-3"><span className="text-muted-foreground">Position account</span>
                    <span className="shrink-0 font-mono" title={trade.quote.positionAddress}>{shortAddress(trade.quote.positionAddress)}</span></div>
                  <div className="flex justify-between gap-3 border-t pt-2.5"><span className="text-muted-foreground">Quote expires</span>
                    <span className={cn('shrink-0 font-mono font-medium', trade.expired && 'text-danger')}>
                      {trade.expired ? 'Expired' : `${trade.expiresIn ?? 0}s`}
                    </span></div>
                </>
              ) : (
                <p className="text-muted-foreground">
                  A quote fixes your entry, your collateral and the position account, and is valid for {QUOTE_TTL_SECONDS} seconds.
                  Both sides always escrow exactly 1 mUSDC per contract between them.
                </p>
              )}

              {trade.quote && (trade.phase === 'quoted' || trade.phase === 'submitting') && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {trade.expired ? (
                    <Button type="button" variant="outline" onClick={() => void trade.requestQuote(side, String(size ?? 0n))}>
                      New quote
                    </Button>
                  ) : (
                    <Button type="button" disabled={trade.phase === 'submitting'} onClick={() => void trade.submit()}>
                      {trade.phase === 'submitting'
                        ? <><Loader2 className="size-4 animate-spin" /> {simulated ? 'Simulating…' : 'Signing…'}</>
                        : simulated ? 'Simulate fill' : 'Sign & submit'}
                    </Button>
                  )}
                  <button type="button" onClick={trade.reset}
                    className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">Discard</button>
                </div>
              )}

              {(trade.phase === 'pending' || trade.phase === 'confirmed' || trade.phase === 'failed') && (
                <div className="space-y-2 border-t pt-3">
                  {trade.phase === 'pending' && (
                    <p className="flex items-center gap-2 text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" /> Submitted. Waiting for confirmation — retrying the same
                      signed transaction is safe.
                    </p>
                  )}
                  {trade.phase === 'confirmed' && fill && (
                    <>
                      <p className={cn('font-medium', simulated ? 'text-warning' : 'text-success')}>
                        {simulated ? 'Simulated fill recorded' : 'Position open'}
                      </p>
                      <p className="text-muted-foreground">Position <span className="font-mono text-foreground" title={fill.positionAddress}>{shortAddress(fill.positionAddress)}</span></p>
                      {simulated ? (
                        <p className="text-muted-foreground">Reference <span className="font-mono">{fill.transactionSignature}</span> — no funds moved.</p>
                      ) : fill.transactionSignature && (
                        <a href={`https://explorer.solana.com/tx/${fill.transactionSignature}?cluster=devnet`} target="_blank" rel="noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline">
                          View the transaction <ExternalLink className="size-3" />
                        </a>
                      )}
                    </>
                  )}
                  {trade.phase === 'failed' && <p className="text-warning">{trade.error ?? 'The transaction failed.'}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    {(trade.phase === 'pending' || trade.phase === 'failed') && (
                      <Button type="button" variant="outline" onClick={trade.retry}>Retry</Button>
                    )}
                    <button type="button" onClick={trade.reset}
                      className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">Close</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {simulated && positions.length > 0 && (
          <div className="rounded-lg border bg-background/60 p-4">
            <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Simulated positions</p>
            <ul className="mt-2 space-y-2 text-xs">
              {positions.map(position => (
                <li key={position.quoteId} className="flex flex-wrap items-center justify-between gap-2">
                  <span className={cn('font-medium', position.side === 'long' ? 'text-success' : 'text-danger')}>
                    {position.side === 'long' ? 'Long' : 'Short'} {position.quantity} @ {baseUnitsToCents(position.entryYesPriceBaseUnits)}
                  </span>
                  <span className="font-mono text-muted-foreground">
                    {formatTokenAmount(BigInt(position.traderCollateralBaseUnits))} mUSDC · {shortAddress(position.positionAddress)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Settlement is not simulated: a payout needs the resolver's observed window. Live positions will list here once
              the read endpoint lands.
            </p>
          </div>
        )}

        <p className="text-xs leading-relaxed text-muted-foreground">
          Both sides escrow against the same YES entry price
          {entryLabel === '—' ? '' : `: at ${entryLabel} the long deposits that price per contract and the short deposits the remainder`}.
          {' '}At settlement each matched pair pays out 1 mUSDC in total, split by the time-weighted YES price over the window.
        </p>
      </div>

      <a href={PROOF_URL} target="_blank" rel="noreferrer" className="flex items-center gap-2 border-t bg-background/50 px-5 py-3 text-xs font-medium text-primary hover:bg-primary/5 sm:px-6">
        <ShieldCheck className="size-4" /> View the verified devnet deadline settlement <ExternalLink className="size-3" />
      </a>
    </section>
  )
}
