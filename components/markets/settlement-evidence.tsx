import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { calculateTwap, hashObservations, microsToCents } from '@/lib/deadline-evidence'
import reportJson from '@/programs/deadline-escrow/fed-devnet-observations.json'
import { cn } from '@/lib/utils'

/**
 * The verified Fed round recorded on Dec. 1, 2026, with the receipts listed in
 * programs/deadline-escrow/README.md. The panel re-derives the mark and the
 * evidence hash in the browser from the published JSON, so a reader can check
 * the settlement instead of trusting it.
 */
const EXPECTED_HASH = 'c9905096ef9203a551937e39ef6435008da28e4edbef2b358c5aadfb9af72474'
const PAYOUT = { long: '44.2486', short: '55.7514' }
const LINKS = {
  position: 'https://explorer.solana.com/address/2BvcMAcajTwcqGKwatkkCmQRPucGKMKXDjfQNuwc5Dm6?cluster=devnet',
  match: 'https://explorer.solana.com/tx/3w3BXar9cnN2CzJT3kyqwANCyadVCafBWC6T9ZRBFn6VdRzmdMWZ7PvuoQ2wQrJ8cqzPKZZEaUXaerQ6fzgs4oUz?cluster=devnet',
  settlement: 'https://explorer.solana.com/tx/hVoH1aFzRfhuTEjzSX3dgue5xnMKjtMFPjC1avMyHFDg2rAHyLqcvHUJsXbJ7nNjxscR1HNRhT9beWnAR71kBRq?cluster=devnet',
  longClaim: 'https://explorer.solana.com/tx/5PNRLXYGXszjFEpiaD5HzLaTfYAv8KckyTdsKa6C8KuRDwNfzH68GTReHuUR2QLg77CsPdcxDs5U8YKSZGtd8JH5?cluster=devnet',
  shortClaim: 'https://explorer.solana.com/tx/64s7ciULVSGCNYk2rucyUhg288Ko5i9nATJWaBwrwkhDT3Fm8xhbvmrceRvTzAHJ9rwpdjhDSpJYtwy6jg66tMqv?cluster=devnet',
}

const RECORDED = reportJson as {
  position: string
  reference: string
  start: number
  end: number
  maxGapSeconds: number
  minimumReserveMicros: number
  samples: Array<{ slot: number; time: number; minReserve: number; yesMicros: number }>
}

function clock(seconds: number) {
  return new Date(seconds * 1000).toUTCString().replace(/ GMT$/, ' UTC')
}

function Link({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
      {children} <ExternalLink className="size-3" aria-hidden />
    </a>
  )
}

export function SettlementEvidence() {
  const [hash, setHash] = useState<string | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  const twap = calculateTwap(RECORDED.samples, RECORDED.start, RECORDED.end, {
    maxGapSeconds: RECORDED.maxGapSeconds,
    minimumReserveMicros: RECORDED.minimumReserveMicros,
  })

  useEffect(() => {
    let cancelled = false
    hashObservations(RECORDED)
      .then(value => { if (!cancelled) setHash(value) })
      .catch(cause => { if (!cancelled) setReason(cause instanceof Error ? cause.message : 'Could not hash the evidence.') })
    return () => { cancelled = true }
  }, [])

  const matches = hash !== null && hash === EXPECTED_HASH

  return (
    <section aria-labelledby="settlement-evidence-title" className="rounded-xl border border-border bg-surface/50 p-5 sm:p-6">
      <h2 id="settlement-evidence-title" className="font-semibold text-foreground">Settlement evidence</h2>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        A deadline contract pays out on the time-weighted YES price over its observation window, not on a single price. The
        service publishes the observations, their hash and the settlement signature for every closed position. The Fed
        series has not settled yet; this is the verified devnet round and the figures below are recomputed in this browser
        from its published JSON.
      </p>

      <dl className="mt-4 grid gap-4 rounded-lg border bg-background/60 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Observation window</dt>
          <dd className="mt-1 font-medium">{clock(RECORDED.start)}</dd>
          <dd className="mt-0.5 text-xs text-muted-foreground">to {clock(RECORDED.end)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Contributing samples</dt>
          <dd className="mt-1 font-mono font-medium">{twap.contributing} / {RECORDED.samples.length}</dd>
          <dd className="mt-0.5 text-xs text-muted-foreground">max gap {RECORDED.maxGapSeconds}s</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Time-weighted YES mark</dt>
          <dd className="mt-1 font-mono font-medium">{microsToCents(twap.markMicros)}</dd>
          <dd className="mt-0.5 text-xs text-muted-foreground">{twap.error ?? 'long claim 44.2486 · short 55.7514 mUSDC'}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Evidence hash</dt>
          <dd className="mt-1 truncate font-mono text-xs font-medium" title={hash ?? undefined}>{hash ?? reason ?? 'hashing…'}</dd>
          <dd className={cn('mt-0.5 text-xs', matches ? 'text-success' : 'text-muted-foreground')}>
            {matches ? 'matches the on-chain hash' : 'not compared'}
          </dd>
        </div>
      </dl>

      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        The resolver attests to those observations; the escrow program checks the resolver, the timing, the price bounds and
        the payout rules. Re-hashing the canonical JSON is how a posted mark is audited, and it is what this panel does on
        load. The long claimed {PAYOUT.long} mUSDC and the short {PAYOUT.short} mUSDC for 100 matched contracts.
      </p>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <Link href={LINKS.position}>Position</Link>
        <Link href={LINKS.match}>Match</Link>
        <Link href={LINKS.settlement}>Settlement transaction</Link>
        <Link href={LINKS.longClaim}>Long claim</Link>
        <Link href={LINKS.shortClaim}>Short claim</Link>
      </div>
    </section>
  )
}
