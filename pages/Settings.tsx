'use client'

import { useState } from 'react'
import { motion } from 'framer-motion'
import { Wallet, Bell, Shield } from 'lucide-react'
import { PageLayout, PageHeader } from '@/components/layout/page-layout'
import { Section } from '@/components/shared/section'

const spring = { type: 'spring' as const, stiffness: 600, damping: 30 }

function Toggle({ enabled, onChange }: { enabled: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      onClick={onChange}
      className="relative h-6 w-11 shrink-0 rounded-full transition-colors duration-300"
      style={{ backgroundColor: enabled ? '#3b82f6' : '#161d2b' }}
    >
      <motion.span
        animate={{ x: enabled ? 20 : 0 }}
        transition={spring}
        className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-background shadow-sm"
      />
    </button>
  )
}

function Row({
  label,
  description,
  children,
}: {
  label: string
  description: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="text-[12px] text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  )
}

export default function SettingsPage() {
  const [prefs, setPrefs] = useState({
    goals: true,
    settlements: true,
    odds: false,
    replies: true,
  })

  const toggle = (k: keyof typeof prefs) =>
    setPrefs((p) => ({ ...p, [k]: !p[k] }))

  return (
    <PageLayout>
      <PageHeader breadcrumb={<span>System</span>} title="Settings" />

      <div className="mx-auto max-w-2xl px-6 py-6">
        <Section title="Wallet">
          <div className="divide-y divide-border rounded-lg border border-border bg-card">
            <div className="flex items-center justify-between px-4 py-4">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/15 text-primary">
                  <Wallet className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-medium text-foreground">Connected Wallet</p>
                  <p className="font-mono text-[12px] text-muted-foreground">7xKX…9fQ2</p>
                </div>
              </div>
              <button className="rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-danger">
                Disconnect
              </button>
            </div>
          </div>
        </Section>

        <Section title="Notifications">
          <div className="divide-y divide-border rounded-lg border border-border bg-card">
            <Row label="Goal alerts" description="Notify me when a goal is scored in a match I follow">
              <Toggle enabled={prefs.goals} onChange={() => toggle('goals')} />
            </Row>
            <Row label="Settlement alerts" description="Notify me when my prediction is settled on-chain">
              <Toggle enabled={prefs.settlements} onChange={() => toggle('settlements')} />
            </Row>
            <Row label="Odds movement" description="Notify me when odds shift on my open positions">
              <Toggle enabled={prefs.odds} onChange={() => toggle('odds')} />
            </Row>
            <Row label="Replies & mentions" description="Notify me about community activity">
              <Toggle enabled={prefs.replies} onChange={() => toggle('replies')} />
            </Row>
          </div>
        </Section>

        <Section title="Preferences">
          <div className="divide-y divide-border rounded-lg border border-border bg-card">
            <Row label="Default stake currency" description="Currency used when placing predictions">
              <span className="rounded-md border border-border px-2.5 py-1.5 text-xs text-foreground">
                USDC
              </span>
            </Row>
          </div>
        </Section>

        <Section title="Security">
          <div className="rounded-lg border border-border bg-card px-4 py-4">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-success/15 text-success">
                <Shield className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-medium text-foreground">On-chain verification enabled</p>
                <p className="text-[12px] text-muted-foreground">
                  All settlements are verified against published Merkle proofs.
                </p>
              </div>
            </div>
          </div>
        </Section>
      </div>
    </PageLayout>
  )
}
