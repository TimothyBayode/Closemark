import type { Prediction } from '@/types'
import { formatCurrency } from '@/utils/format'
import { cn } from '@/lib/utils'

const statusStyle: Record<Prediction['status'], string> = {
  open: 'bg-primary/10 text-primary',
  won: 'bg-success/10 text-success',
  lost: 'bg-danger/10 text-danger',
}

export function PredictionCard({ prediction }: { prediction: Prediction }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-foreground">{prediction.matchLabel}</p>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {prediction.marketType} · {prediction.outcome}
          </p>
        </div>
        <span
          className={cn(
            'rounded-md px-1.5 py-0.5 text-[11px] font-medium capitalize',
            statusStyle[prediction.status],
          )}
        >
          {prediction.status}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-border/70 pt-3 text-[12px]">
        <div>
          <p className="text-muted-foreground">Odds</p>
          <p className="font-mono font-medium text-foreground">{prediction.odds.toFixed(2)}</p>
        </div>
        <div>
          <p className="text-muted-foreground">Stake</p>
          <p className="font-mono font-medium text-foreground">
            {formatCurrency(prediction.stake)}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">
            {prediction.status === 'lost' ? 'Return' : 'Potential'}
          </p>
          <p
            className={cn(
              'font-mono font-medium',
              prediction.status === 'lost' ? 'text-danger' : 'text-success',
            )}
          >
            {formatCurrency(prediction.potentialReturn)}
          </p>
        </div>
      </div>
    </div>
  )
}
