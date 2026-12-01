import type { ReactNode } from 'react'

/** Wrapper that mirrors the reference right-hand context panel padding/spacing. */
export function ContextPanel({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <div className="p-5">
      <h3 className="mb-4 text-sm font-medium text-foreground">{title}</h3>
      {children}
    </div>
  )
}

export function PanelMetric({
  label,
  value,
  accent,
}: {
  label: string
  value: string
  accent?: string
}) {
  return (
    <div>
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
        {accent ? (
          <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: accent }} />
        ) : null}
        {label}
      </p>
      <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
        {value}
      </p>
    </div>
  )
}

export function PanelDivider() {
  return <div className="my-5 h-px bg-border" />
}
