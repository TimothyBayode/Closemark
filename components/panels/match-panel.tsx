import { ContextPanel, PanelDivider } from './context-panel'
import { MiniChart } from '@/components/shared/mini-chart'
import type { Match } from '@/types'

const oddsSeries = [1.6, 1.55, 1.5, 1.52, 1.48, 1.45, 1.42, 1.4, 1.42]

export function MatchPanel({ match }: { match: Match }) {
  const homeSentiment = 68
  const awaySentiment = 100 - homeSentiment

  return (
    <ContextPanel title="Live Insights">
      {/* Live events */}
      <p className="mb-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Live Events
      </p>
      <ul className="space-y-2.5 text-[13px]">
        <li className="flex items-center justify-between">
          <span className="text-foreground">Goal — Højlund</span>
          <span className="font-mono text-muted-foreground">78&apos;</span>
        </li>
        <li className="flex items-center justify-between">
          <span className="text-foreground">Sub — Højlund</span>
          <span className="font-mono text-muted-foreground">63&apos;</span>
        </li>
        <li className="flex items-center justify-between">
          <span className="text-foreground">Goal — Palmer</span>
          <span className="font-mono text-muted-foreground">41&apos;</span>
        </li>
      </ul>

      <PanelDivider />

      {/* Community sentiment */}
      <p className="mb-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Community Sentiment
      </p>
      <div className="flex h-2 overflow-hidden rounded-full">
        <div className="bg-primary" style={{ width: `${homeSentiment}%` }} />
        <div className="flex-1 bg-muted-foreground/40" />
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
        <span>{match.home.shortName} {homeSentiment}%</span>
        <span>{match.away.shortName} {awaySentiment}%</span>
      </div>

      <PanelDivider />

      {/* Odds movement */}
      <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Odds Movement — {match.home.shortName} Win
      </p>
      <MiniChart data={oddsSeries} color="#22c55e" />
      <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
        <span>Kickoff</span>
        <span>Now 1.42</span>
      </div>
    </ContextPanel>
  )
}
