import { useCallback } from 'react'
import { ArrowDownRight, ArrowUpRight, ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import { Transaction } from '@solana/web3.js'
import { Button } from '@/components/ui/button'
import type { WalletConnection } from '@/contexts/wallet-context'
import { useDeadlinePositions } from '@/hooks/use-deadline-positions'
import { useDeadlineSeries } from '@/hooks/use-deadline-series'
import { useDevnetWallet, walletSigner } from '@/hooks/use-devnet-wallet'
import { useRefreshFeedback } from '@/hooks/use-refresh-feedback'
import { decodeBase64, encodeBase64 } from '@/lib/base64'
import { baseUnitsToCents, type Position } from '@/lib/deadline-quote'
import { formatTokenAmount, TOKEN_SCALE } from '@/lib/predict-market'
import { cn } from '@/lib/utils'
import { formatMarketTime } from '@/utils/format'

function shortAddress(value: string) {
  return value.length <= 12 ? value : `${value.slice(0, 4)}…${value.slice(-4)}`
}

function explorer(link: string, label: string) {
  return (
    <a href={`${link}?cluster=devnet`} target="_blank" rel="noreferrer"
      className="inline-flex items-center gap-1 text-primary hover:underline">
      {label} <ExternalLink className="size-3" aria-hidden />
    </a>
  )
}

function positionState(position: Position) {
  if (position.close) {
    return position.claim?.claimed
      ? { label: 'Closed · paid out', tone: 'success' as const }
      : { label: 'Closed · payout claimable', tone: 'success' as const }
  }
  if (position.refund?.refunded) return { label: 'Refunded', tone: 'muted' as const }
  if (position.claim?.claimed) return { label: 'Paid out', tone: 'success' as const }
  if (position.claim?.claimable) return { label: 'Settled · payout claimable', tone: 'success' as const }
  if (position.refund?.eligible) return { label: 'Refund available', tone: 'warning' as const }
  if (position.settlement) return { label: 'Settled', tone: 'muted' as const }
  return { label: 'Open', tone: 'muted' as const }
}

/** Two fixed decimals, so a P&L column reads like a trading screen. */
function money(amount: bigint) {
  const absolute = amount < 0n ? -amount : amount
  const sign = amount < 0n ? '−' : amount > 0n ? '+' : ''
  return `${sign}${(Number(absolute) / Number(TOKEN_SCALE)).toFixed(2)}`
}

function moneyDelta(amount: bigint) {
  const absolute = amount < 0n ? -amount : amount
  const value = (Number(absolute) / 10_000).toFixed(2)
  return `${amount < 0n ? '−' : amount > 0n ? '+' : ''}${value}¢`
}

function signedPercent(value: number) {
  const sign = value > 0 ? '+' : value < 0 ? '−' : ''
  return `${sign}${Math.abs(value).toFixed(1)}%`
}

function pnlOf(position: Position, mark: bigint | null) {
  const quantity = BigInt(position.quantity)
  const entry = BigInt(position.entryYesPriceBaseUnits)
  const collateral = BigInt(position.traderCollateralBaseUnits)
  const refunded = position.refund?.refunded ?? false
  const closePrice = position.close?.priceBaseUnits ?? position.settlement?.markBaseUnits
  // A refund hands the deposit back, so its exit price is the entry price.
  const exit = refunded ? entry : closePrice === undefined ? mark : BigInt(closePrice)
  const pnl = exit === null ? null : quantity * (position.side === 'long' ? exit - entry : entry - exit)
  const percent = pnl === null || collateral === 0n ? null : (Number(pnl) / Number(collateral)) * 100
  return { quantity, entry, collateral, exit, pnl, percent }
}

export function DeadlinePositions() {
  const { connected } = useDevnetWallet()
  return connected ? <WalletDeadlinePositions key={connected.account.address} connection={connected} /> : null
}

function WalletDeadlinePositions({ connection }: { connection: WalletConnection }) {
  const signTransaction = useCallback(async (transactionBase64: string) => {
    const transaction = Transaction.from(decodeBase64(transactionBase64))
    const signed = await walletSigner(connection.wallet, connection.account).signTransaction(transaction)
    return encodeBase64(signed.serialize({ requireAllSignatures: false, verifySignatures: false }))
  }, [connection])

  const trader = connection.account.address
  const book = useDeadlinePositions({ trader, signTransaction })
  const { refreshing, onRefresh } = useRefreshFeedback(book.refresh)
  // The series carries the mark and the observation window, so it is the only
  // thing the P&L needs besides the position itself. A simulated or draft
  // series has no mark, and then no P&L is shown rather than a made-up one.
  const { series, transport, liveError } = useDeadlineSeries({ referenceYesPriceBaseUnits: null })
  const live = transport === 'live' ? series : null
  const mark = !liveError && live?.referenceYesPriceBaseUnits ? BigInt(live.referenceYesPriceBaseUnits) : null
  const schedule = live?.schedule ?? null

  const claiming = (positionAddress: string) =>
    book.claim.positionAddress === positionAddress && ['building', 'submitting', 'pending'].includes(book.claim.phase)

  const totals = book.positions.reduce((sum, position) => {
    const { pnl, collateral } = pnlOf(position, mark)
    const escrowed = position.claim?.claimed ? 0n : BigInt(position.claim?.payoutBaseUnits ?? collateral)
    return { pnl: pnl === null || sum.pnl === null ? null : sum.pnl + pnl, escrowed: sum.escrowed + escrowed }
  }, { pnl: 0n as bigint | null, escrowed: 0n })

  return (
    <section aria-labelledby="deadline-positions-title" className="rounded-xl border border-border bg-surface/50 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="deadline-positions-title" className="font-semibold text-foreground">Your deadline positions</h2>
        <button type="button" disabled={refreshing} aria-busy={refreshing} onClick={() => void onRefresh()}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground enabled:hover:text-foreground">
          <RefreshCw className={cn('size-3.5', refreshing && 'motion-safe:animate-spin')} aria-hidden />
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Read from the quote service for <span className="font-mono">{shortAddress(trader)}</span>. Claiming is a wallet-signed action.
      </p>

      {book.status === 'unavailable' && (
        <p className="mt-4 rounded-lg border border-border bg-background/60 px-4 py-3 text-xs text-muted-foreground">
          The service does not publish positions yet, so a reload only shows what the chain holds once the read endpoint is
          mounted. Positions opened in this session appear above.
        </p>
      )}

      {book.status === 'error' && (
        <p role="status" className="mt-4 rounded-lg border border-warning/20 bg-warning/5 px-4 py-3 text-xs text-warning">
          Could not read positions. {book.error}
        </p>
      )}

      {book.status === 'ready' && book.positions.length === 0 && (
        <p className="mt-4 rounded-lg border bg-background/60 px-4 py-3 text-xs text-muted-foreground">
          No positions for this wallet in the Fed series.
        </p>
      )}

      {book.positions.length > 0 && (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 px-3 py-2 text-xs">
            <span className="text-muted-foreground">
              {book.positions.length} position{book.positions.length === 1 ? '' : 's'} ·{' '}
              {formatTokenAmount(totals.escrowed)} mUSDC in escrow
            </span>
            <span className="text-muted-foreground">
              Net P&amp;L{' '}
              <span className={cn('font-mono font-semibold tabular-nums',
                totals.pnl === null ? 'text-muted-foreground' : totals.pnl > 0n ? 'text-success' : totals.pnl < 0n ? 'text-danger' : 'text-foreground')}>
                {totals.pnl === null ? '—' : `${money(totals.pnl)} mUSDC`}
              </span>
            </span>
          </div>

          <ul className="mt-2 space-y-2 text-xs">
            {book.positions.map(position => {
              const state = positionState(position)
              const busy = claiming(position.positionAddress)
              const { quantity, entry, collateral, exit, pnl, percent } = pnlOf(position, mark)
              const { close, settlement } = position
              const refunded = position.refund?.refunded ?? false
              const open = !close && !settlement && !refunded
              const change = exit === null ? null : exit - entry
              const payout = position.claim?.payoutBaseUnits ?? null
              const label = open ? 'Unrealised P&L' : position.claim?.claimed ? 'Realised P&L' : 'Final P&L'
              const pendingClose = book.close.positionAddress === position.positionAddress ? book.close : null
              const quote = pendingClose?.phase === 'quoted' ? pendingClose.quote : null
              const closePnl = quote ? BigInt(quote.payoutBaseUnits) - collateral : 0n
              const closeSignature = close?.transactionSignature ?? (pendingClose?.phase === 'confirmed' ? pendingClose.signature : null)
              return (
                <li key={position.positionAddress} className="rounded-lg border bg-background/60 px-4 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={cn('rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                        position.side === 'long' ? 'border-success/30 bg-success/10 text-success' : 'border-danger/30 bg-danger/10 text-danger')}>
                        {position.side}
                      </span>
                      <span className="font-medium text-foreground">{position.quantity} contracts</span>
                      <span className="text-muted-foreground">@ {baseUnitsToCents(position.entryYesPriceBaseUnits)} YES</span>
                    </div>
                    <div className="text-right">
                      <p className={cn('font-mono text-base font-semibold tabular-nums',
                        pnl === null ? 'text-muted-foreground' : pnl > 0n ? 'text-success' : pnl < 0n ? 'text-danger' : 'text-foreground')}>
                        {pnl === null ? '—' : `${money(pnl)} mUSDC`}
                      </p>
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        {label}{percent !== null && <> · {signedPercent(percent)}</>}
                      </p>
                    </div>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">Entry (YES)</dt>
                      <dd className="font-mono tabular-nums text-foreground">{baseUnitsToCents(position.entryYesPriceBaseUnits)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        {settlement ? 'Settlement mark' : close ? 'Exit price (YES)' : refunded ? 'Refunded at entry' : 'Mark (YES)'}
                      </dt>
                      <dd className="flex items-center gap-1 font-mono tabular-nums text-foreground">
                        {baseUnitsToCents(exit === null ? null : String(exit))}
                        {change !== null && change !== 0n && (
                          <span className={cn('inline-flex items-center gap-0.5 text-[10px]',
                            change > 0n ? 'text-success' : 'text-danger')}>
                            {change > 0n ? <ArrowUpRight className="size-3" aria-hidden /> : <ArrowDownRight className="size-3" aria-hidden />}
                            {moneyDelta(change)}
                          </span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">Size</dt>
                      <dd className="font-mono tabular-nums text-foreground">{formatTokenAmount(quantity * TOKEN_SCALE)} mUSDC</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{open ? 'Your collateral' : 'Entry collateral'}</dt>
                      <dd className="font-mono tabular-nums text-foreground">{formatTokenAmount(collateral)} mUSDC</dd>
                    </div>
                  </dl>

                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                    <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium',
                      state.tone === 'success' ? 'border-success/30 bg-success/10 text-success'
                        : state.tone === 'warning' ? 'border-warning/30 bg-warning/5 text-warning'
                          : 'text-muted-foreground')}>{state.label}</span>
                    {payout !== null && (
                      <span>Payout {formatTokenAmount(BigInt(payout))} mUSDC</span>
                    )}
                    {position.openedAt !== null && <span>Opened {formatMarketTime(position.openedAt * 1000)}</span>}
                    {open && schedule && <span>Observation ends {formatMarketTime(schedule.end * 1000)}</span>}
                    <span className="font-mono text-foreground" title={position.positionAddress}>{shortAddress(position.positionAddress)}</span>
                    {position.transactionSignature && explorer(`https://explorer.solana.com/tx/${position.transactionSignature}`, 'open tx')}
                    {settlement?.transactionSignature
                      && explorer(`https://explorer.solana.com/tx/${settlement.transactionSignature}`, 'settlement')}
                    {closeSignature && explorer(`https://explorer.solana.com/tx/${closeSignature}`, 'close tx')}
                  </div>

                  {open && pendingClose?.phase !== 'confirmed' && (
                    <div className="mt-3 border-t border-border/60 pt-2">
                      {quote ? (
                        <div className="rounded-lg border border-border bg-background/80 px-3 py-2">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-medium text-foreground">Close at {baseUnitsToCents(quote.closeYesPriceBaseUnits)} YES</p>
                              <p className="mt-0.5 text-muted-foreground">
                                Wallet payout: {formatTokenAmount(BigInt(quote.payoutBaseUnits))} mUSDC · P&amp;L:{' '}
                                <span className={cn('font-mono tabular-nums',
                                  closePnl > 0n ? 'text-success' : closePnl < 0n ? 'text-danger' : 'text-foreground')}>
                                  {closePnl > 0n ? '+' : ''}{formatTokenAmount(closePnl)} mUSDC
                                </span>
                              </p>
                              <p className="mt-0.5 text-[10px] text-muted-foreground">
                                {book.closeExpiresIn > 0 ? `Quote expires in ${book.closeExpiresIn}s.` : 'Quote expired.'}{' '}
                                Both payouts are sent in the same transaction.
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              {book.closeExpiresIn > 0 ? (
                                <Button type="button" size="sm" onClick={() => void book.confirmClose()}>Sign &amp; close</Button>
                              ) : (
                                <Button type="button" size="sm" onClick={() => void book.requestClose(position.positionAddress)}>Get new quote</Button>
                              )}
                              <Button type="button" size="sm" variant="ghost" onClick={book.resetClose}>
                                Cancel
                              </Button>
                            </div>
                          </div>
                        </div>
                      ) : pendingClose?.phase === 'pending' ? (
                        <div className="flex flex-wrap items-center gap-2" role="status">
                          <Loader2 className="size-3.5 animate-spin" aria-hidden />
                          <span>{pendingClose.error ?? 'Waiting for on-chain confirmation…'}</span>
                          {book.closeExpiresIn > 0 && (
                            <Button type="button" variant="outline" size="sm" onClick={() => void book.confirmClose()}>Retry submission</Button>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button type="button" variant="outline" size="sm" disabled={book.closeBusy || !position.closable}
                            onClick={() => void book.requestClose(position.positionAddress)}>
                            {pendingClose?.phase === 'quoting' || pendingClose?.phase === 'submitting'
                              ? <><Loader2 className="size-3.5 animate-spin" />
                                {pendingClose.phase === 'quoting' ? 'Getting quote…' : 'Signing and submitting…'}</>
                              : 'Close position'}
                          </Button>
                          <span className="text-muted-foreground">
                            {position.closable === undefined ? 'Early close is unavailable on this quote service.'
                              : position.closable ? 'Get a firm exit price for the full position.'
                                : 'The close window has ended; settlement decides the payout.'}
                          </span>
                        </div>
                      )}
                      {pendingClose?.phase === 'failed' && (
                        <p role="status" className="mt-2 text-warning">{pendingClose.error}</p>
                      )}
                    </div>
                  )}

                  {pendingClose?.phase === 'confirmed' && (
                    <p role="status" className="mt-2 text-success">Position closed. Payout sent to your devnet wallet.</p>
                  )}

                  {position.claim?.claimable && !position.claim.claimed && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Button type="button" variant="outline" disabled={busy}
                        onClick={() => void book.claimPayout(position.positionAddress)}>
                        {busy ? <><Loader2 className="size-4 animate-spin" /> Claiming…</> : 'Claim payout'}
                      </Button>
                      {busy && book.claim.phase === 'pending' && (
                        <span className="text-muted-foreground">Submitted. Waiting for confirmation.</span>
                      )}
                    </div>
                  )}

                  {book.claim.positionAddress === position.positionAddress && book.claim.phase === 'confirmed' && (
                    <p className="mt-2 text-success">
                      Claim confirmed{book.claim.signature ? <> · {explorer(`https://explorer.solana.com/tx/${book.claim.signature}`, 'claim tx')}</> : null}
                    </p>
                  )}
                  {book.claim.positionAddress === position.positionAddress && book.claim.phase === 'failed' && (
                    <p role="status" className="mt-2 text-warning">{book.claim.error}</p>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}

      {book.positions.length > 0 && (
        <p className="mt-3 text-[11px] text-muted-foreground">
          {mark === null
            ? 'The current reference mark is unavailable, so unrealised P&L is hidden.'
            : live?.referenceObservedAt
              ? `Unrealised P&L uses the PREDICT reference YES price observed ${formatMarketTime(live.referenceObservedAt * 1000)}. Request a close quote for an executable exit price.`
              : 'Unrealised P&L uses the PREDICT reference YES price. Request a close quote for an executable exit price.'}
        </p>
      )}
    </section>
  )
}
