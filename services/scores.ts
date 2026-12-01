import { api } from '@/lib/api-client'
import type {
  TxScores,
  TxSoccerData,
  TxSoccerFixtureScore,
} from '@/lib/txline-types'
import type { MatchStat, TimelineEvent, TimelineEventType } from '@/types'

function getEventType(data: TxSoccerData): TimelineEventType {
  if (data.Goal) return 'goal'
  if (data.RedCard) return 'red'
  if (data.YellowCard) return 'yellow'
  if (data.VAR) return 'var'
  if (data.Type === 'substitution' || data.PlayerInId) return 'sub'
  if (data.Action === 'match-start' || data.Action === 'kickoff')
    return 'match-start'
  if (data.Action === 'match-end' || data.Action === 'fulltime')
    return 'match-end'
  return 'yellow'
}

function toTimelineEvent(data: TxSoccerData, index: number): TimelineEvent {
  const playerName = data.PlayerId?.toString() ?? ''
  const detail = [
    data.Goal && data.GoalType ? `Goal type: ${data.GoalType}` : '',
    data.Outcome ? data.Outcome : '',
  ]
    .filter(Boolean)
    .join(', ')

  return {
    id: `evt-${index}`,
    minute: data.Minutes ?? 0,
    type: getEventType(data),
    team: data.Participant === 2 ? 'away' : 'home',
    player: playerName,
    detail: detail || undefined,
  }
}

function toMatchStat(key: string, value: number): MatchStat {
  const statLabels: Record<string, string> = {
    possession: 'Possession',
    shots: 'Shots',
    shots_on_target: 'Shots on Target',
    shots_off_target: 'Shots off Target',
    corners: 'Corners',
    yellow_cards: 'Yellow Cards',
    red_cards: 'Red Cards',
    fouls: 'Fouls',
    offsides: 'Offsides',
    xg: 'xG',
  }

  const units: Record<string, '%' | '' | 'xg'> = {
    possession: '%',
    xg: 'xg',
  }

  return {
    label: statLabels[key] ?? key,
    home: value,
    away: 0,
    unit: units[key] ?? '',
  }
}

function extractScore(score?: TxSoccerFixtureScore): {
  homeScore: number
  awayScore: number
} {
  return {
    homeScore: score?.Participant1?.Total?.Goals ?? 0,
    awayScore: score?.Participant2?.Total?.Goals ?? 0,
  }
}

function extractStats(stats?: Record<string, number>): MatchStat[] {
  if (!stats) return []
  return Object.entries(stats).map(([key, value]) => toMatchStat(key, value))
}

export interface ScoresData {
  stats: MatchStat[]
  timeline: TimelineEvent[]
  homeScore: number
  awayScore: number
}

export async function fetchScoresForFixture(
  fixtureId: string,
): Promise<ScoresData> {
  const data = await api<TxScores>(`/api/scores/snapshot/${fixtureId}`)
  return parseScores(data)
}

function parseScores(data: TxScores): ScoresData {
  const scoreData = data.dataSoccer
  const scoreBoard = extractScore(data.scoreSoccer)

  const timeline: TimelineEvent[] = []
  if (scoreData) {
    timeline.push(toTimelineEvent(scoreData, 0))
  }

  const stats = extractStats(data.stats)

  return {
    stats,
    timeline,
    homeScore: scoreBoard.homeScore,
    awayScore: scoreBoard.awayScore,
  }
}
