'use client'

import { useState } from 'react'
import { Wallet, Copy, Check, ArrowDownToLine, LogOut, X } from 'lucide-react'
import { QRCodeCanvas } from 'qrcode.react'
import { ContextPanel, PanelDivider } from './context-panel'
import { MiniChart } from '@/components/shared/mini-chart'

const WALLET = '7xKX9fQ2abc123xyz456def789ghi'

const roiSeries = [10, 14, 12, 20, 26, 24, 33, 40, 38, 48, 55, 62]

export function PortfolioPanel() {
  const [showDeposit, setShowDeposit] = useState(false)
  const [showDisconnect, setShowDisconnect] = useState(false)

  return (
    <>
      <ContextPanel title="Wallet">
        {/* Wallet balance */}
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Wallet className="h-4 w-4" />
            <span className="text-[11px] uppercase tracking-wide">Balance</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-foreground">
            12,480 <span className="text-sm text-muted-foreground">USDC</span>
          </p>
          <div className="mt-1 flex items-center gap-1.5">
            <span className="truncate font-mono text-[11px] text-muted-foreground">
              {WALLET.slice(0, 4)}…{WALLET.slice(-4)}
            </span>
            <CopyButton text={WALLET} />
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => setShowDeposit(true)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              <ArrowDownToLine className="h-4 w-4" />
              Deposit
            </button>
            <button
              type="button"
              onClick={() => setShowDisconnect(true)}
              className="flex items-center justify-center gap-1.5 rounded-md border border-border px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

      <PanelDivider />

      <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        ROI (30d)
      </p>
      <MiniChart data={roiSeries} color="#22c55e" />
      <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
        <span>30d ago</span>
        <span className="text-success">+62.4%</span>
      </div>

      <PanelDivider />

      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
            Pending Rewards
          </p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-warning">
            340
          </p>
        </div>
        <div>
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
            Open Positions
          </p>
          <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">
            3
          </p>
        </div>
      </div>
    </ContextPanel>

      {showDeposit && <DepositModal onClose={() => setShowDeposit(false)} />}
      {showDisconnect && <DisconnectModal onClose={() => setShowDisconnect(false)} />}
    </>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <button
      type="button"
      onClick={copy}
      className="shrink-0 transition-colors hover:text-foreground"
      aria-label="Copy wallet address"
    >
      {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
    </button>
  )
}

function DepositModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="relative w-full max-w-sm rounded-lg border border-border bg-background p-6 shadow-lg">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 className="text-lg font-semibold text-foreground">Deposit Funds</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Send USDC (Solana) to the address below.
        </p>

        <div className="mt-5 flex justify-center">
          <div className="rounded-xl border border-border bg-white p-3">
            <QRCodeCanvas value={WALLET} size={180} />
          </div>
        </div>

        <div className="mt-5 rounded-md border border-border bg-card p-3">
          <p className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">
            Wallet address
          </p>
          <div className="flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
              {WALLET}
            </code>
            <CopyButton text={WALLET} />
          </div>
        </div>
      </div>
    </div>
  )
}

function DisconnectModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="relative w-full max-w-sm rounded-lg border border-border bg-background p-6 shadow-lg">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-danger/10">
            <LogOut className="h-4 w-4 text-danger" />
          </span>
          <h2 className="text-lg font-semibold text-foreground">Disconnect Wallet</h2>
        </div>

        <p className="mt-3 text-sm text-muted-foreground">
          Are you sure you want to disconnect your wallet? You will need to reconnect to place predictions or deposit funds.
        </p>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-border px-4 py-2 text-sm text-foreground transition-colors hover:bg-accent"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              // TODO: actual wallet disconnect logic
              onClose()
            }}
            className="rounded-md bg-danger px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            Disconnect
          </button>
        </div>
      </div>
    </div>
  )
}
