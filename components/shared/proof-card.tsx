import { ShieldCheck } from 'lucide-react'
import type { Settlement } from '@/types'
import { formatCompact } from '@/utils/format'

/**
 * Settlement + on-chain proof card.
 * TODO(TxLINE): the merkleRoot/proofHash will link to a real proof explorer.
 */
export function ProofCard({ settlement }: { settlement: Settlement }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-foreground">{settlement.matchLabel}</p>
          <p className="mt-0.5 text-[12px] text-muted-foreground">{settlement.market}</p>
        </div>
        <span className="flex items-center gap-1 rounded-md bg-success/10 px-1.5 py-0.5 text-[11px] font-medium text-success">
          <ShieldCheck className="h-3 w-3" />
          {settlement.result}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 rounded-md border border-border/70 bg-background/40 p-2.5 font-mono text-[11px]">
        <div>
          <p className="text-muted-foreground">Merkle Root</p>
          <p className="text-foreground">{settlement.merkleRoot}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Proof Hash</p>
          <p className="text-foreground">{settlement.proofHash}</p>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between text-[11px] text-muted-foreground">
        <span>Payout {formatCompact(settlement.payout)} USDC</span>
        <span>{settlement.time} ago</span>
      </div>
    </div>
  )
}
