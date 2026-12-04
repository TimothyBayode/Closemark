import { useCallback } from 'react'
import { ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import { Transaction } from '@solana/web3.js'
import { Button } from '@/components/ui/button'
import { useDeadlinePositions } from '@/hooks/use-deadline-positions'
import { useDevnetWallet, walletSigner } from '@/hooks/use-devnet-wallet'
import { decodeBase64, encodeBase64 } from '@/lib/base64'
import { baseUnitsToCents, type Position } from '@/lib/deadline-quote'
import { formatTokenAmount } from '@/lib/predict-market'
import { cn } from '@/lib/utils'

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
  if (position.refund?.refunded) return { label: 'Refunded', tone: 'muted' as const }
  if (position.claim?.claimed) return { label: 'Paid out', tone: 'success' as const }
  if (position.claim?.claimable) return { label: 'Settled · payout claimable', tone: 'success' as const }
  if (position.refund?.eligible) return { label: 'Refund available', tone: 'warning' as const }
  if (position.settlement) return { label: 'Settled', tone: 'muted' as const }
  return { label: 'Open', tone: 'muted' as const }
}

/**
 * Live positions come from the service, not from local state: a reload must not
 * hide a position the trader actually holds. Until the read route answers, the
 * section says positions are not published instead of pretending the wallet has
 * none.
 */
export function DeadlinePositions() {
  const wallet = useDevnetWallet()
  const signTransaction = useCallback(async (transactionBase64: string) => {
    if (!wallet.connected) throw new Error('Connect a devnet wallet first.')
    const transaction = Transaction.from(decodeBase64(transactionBase64))
    const signed = await walletSigner(wallet.connected.wallet, wallet.connected.account).signTransaction(transaction)
    return encodeBase64(signed.serialize({ requireAllSignatures: false, verifySignatures: false }))
  }, [wallet.connected])

  const trader = wallet.connected?.account.address ?? null
  const book = useDeadlinePositions({ trader, signTransaction })

  if (!trader) return null

  const claiming = (positionAddress: string) =>
    book.claim.positionAddress === positionAddress && ['building', 'submitting', 'pending'].includes(book.claim.phase)

  return (
    <section aria-labelledby="deadline-positions-title" className="rounded-xl border border-border bg-surface/50 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="deadline-positions-title" className="font-semibold text-foreground">Your deadline positions</h2>
        <button type="button" onClick={() => void book.refresh()}
          className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <RefreshCw className="size-3.5" aria-hidden /> Refresh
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
        <ul className="mt-4 space-y-2 text-xs">
          {book.positions.map(position => {
            const state = positionState(position)
            const payout = position.claim?.payoutBaseUnits ?? null
            const busy = claiming(position.positionAddress)
            return (
              <li key={position.positionAddress} className="rounded-lg border bg-background/60 px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className={cn('font-medium', position.side === 'long' ? 'text-success' : 'text-danger')}>
                      {position.side === 'long' ? 'Long' : 'Short'} {position.quantity} @ {baseUnitsToCents(position.entryYesPriceBaseUnits)}
                    </p>
                    <p className="mt-0.5 text-muted-foreground">
                      Escrowed {formatTokenAmount(BigInt(position.traderCollateralBaseUnits))} mUSDC · position{' '}
                      <span className="font-mono text-foreground" title={position.positionAddress}>{shortAddress(position.positionAddress)}</span>
                      {position.transactionSignature && <> · {explorer(`https://explorer.solana.com/tx/${position.transactionSignature}`, 'open tx')}</>}
                    </p>
                  </div>
                  <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium',
                    state.tone === 'success' ? 'border-success/30 bg-success/10 text-success'
                      : state.tone === 'warning' ? 'border-warning/30 bg-warning/5 text-warning'
                        : 'text-muted-foreground')}>{state.label}</span>
                </div>

                {position.settlement && (
                  <p className="mt-2 text-muted-foreground">
                    Settled at {baseUnitsToCents(position.settlement.markBaseUnits)}
                    {payout && <> · payout {formatTokenAmount(BigInt(payout))} mUSDC</>}
                    {' · '}
                    {explorer(`https://explorer.solana.com/tx/${position.settlement.transactionSignature ?? ''}`, 'settlement')}
                  </p>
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
      )}
    </section>
  )
}
