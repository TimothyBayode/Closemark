import { ContextPanel, PanelMetric, PanelDivider } from './context-panel'
import { MiniChart } from '@/components/shared/mini-chart'
import { competitions, matches, teams } from '@/mock'
import { formatCompact } from '@/utils/format'

const volumeSeries = [12, 18, 15, 22, 30, 28, 35, 42, 38, 51, 60, 58, 72]

const trending = competitions.slice(0, 4).map((c, i) => ({
  ...c,
  volume: [842000, 611000, 528000, 344000][i],
}))

type MatchActivityKind = 'goal' | 'yellow' | 'red' | 'match-start' | 'match-end'

interface MatchActivity {
  id: string
  kind: MatchActivityKind
  teamShort: string
  teamColor: string
  label: string
  time: string
}

const matchActivities: MatchActivity[] = [
  {
    id: 'a1',
    kind: 'goal',
    teamShort: 'MUN',
    teamColor: teams.mun.color,
    label: 'Rashford (78\')',
    time: '2m ago',
  },
  {
    id: 'a2',
    kind: 'yellow',
    teamShort: 'CHE',
    teamColor: teams.che.color,
    label: 'Fernández booked (63\')',
    time: '5m ago',
  },
  {
    id: 'a3',
    kind: 'goal',
    teamShort: 'CHE',
    teamColor: teams.che.color,
    label: 'Palmer (41\') — Penalty',
    time: '7m ago',
  },
  {
    id: 'a4',
    kind: 'goal',
    teamShort: 'MUN',
    teamColor: teams.mun.color,
    label: 'Højlund (12\') — Assist: Bruno',
    time: '11m ago',
  },
  {
    id: 'a5',
    kind: 'match-start',
    teamShort: '',
    teamColor: '',
    label: 'MCI vs LIV kicked off',
    time: '15m ago',
  },
  {
    id: 'a6',
    kind: 'yellow',
    teamShort: 'MAD',
    teamColor: teams.mad.color,
    label: 'Bellingham booked (34\')',
    time: '22m ago',
  },
  {
    id: 'a7',
    kind: 'red',
    teamShort: 'BAR',
    teamColor: teams.bar.color,
    label: 'Araújo sent off (67\')',
    time: '24m ago',
  },
  {
    id: 'a8',
    kind: 'match-end',
    teamShort: '',
    teamColor: '',
    label: 'ARS 3–0 TOT — Full time',
    time: '1h ago',
  },
  {
    id: 'a9',
    kind: 'goal',
    teamShort: 'LIV',
    teamColor: teams.liv.color,
    label: 'Salah (22\')',
    time: '1h ago',
  },
  {
    id: 'a10',
    kind: 'match-start',
    teamShort: '',
    teamColor: '',
    label: 'ARS vs TOT kicked off',
    time: '2h ago',
  },
]

const kindIcons: Record<MatchActivityKind, string> = {
  goal: '⚽',
  yellow: '🟨',
  red: '🟥',
  'match-start': '▶',
  'match-end': '⏹',
}

export function DashboardPanel() {
  const liveCount = matches.filter((m) => m.status === 'live').length

  return (
    <ContextPanel title="Market Overview">
      {/* Top metrics */}
      <div className="grid grid-cols-3 gap-3">
        <PanelMetric label="Volume" value="4.9M" accent="#3b82f6" />
        <PanelMetric label="Markets" value="128" accent="#22c55e" />
        <PanelMetric label="Live" value={String(liveCount)} accent="#ef4444" />
      </div>

      {/* Volume chart */}
      <div className="mt-4">
        <MiniChart data={volumeSeries} />
        <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
          <span>00:00</span>
          <span>12:00</span>
          <span>Now</span>
        </div>
      </div>

      <PanelDivider />

      {/* Trending competitions */}
      <p className="mb-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Trending Competitions
      </p>
      <ul className="space-y-3">
        {trending.map((c) => (
          <li key={c.id} className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-sm text-foreground">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.color }} />
              {c.shortName}
            </span>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {formatCompact(c.volume)}
            </span>
          </li>
        ))}
      </ul>

      <PanelDivider />

      {/* Recent activity — match events only */}
      <p className="mb-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Recent Activity
      </p>
      <ul className="space-y-3 text-[13px]">
        {matchActivities.map((a) => (
          <li key={a.id} className="flex items-start gap-2 text-muted-foreground">
            <span className="mt-0.5 shrink-0 text-xs leading-none">{kindIcons[a.kind]}</span>
            <span className="flex-1 leading-snug">
              {a.teamShort ? (
                <span className="inline-flex items-center gap-1">
                  <span
                    className="inline-block h-1.5 w-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: a.teamColor }}
                  />
                  <span className="font-medium text-foreground">{a.teamShort}</span>
                </span>
              ) : null}{' '}
              {a.label}
            </span>
            <span className="shrink-0 text-[11px] text-muted-foreground/60">{a.time}</span>
          </li>
        ))}
      </ul>
    </ContextPanel>
  )
}
