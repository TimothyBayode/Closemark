import { api } from '@/lib/api-client'
import type { TxFixture } from '@/lib/txline-types'
import type { Match, MatchStatus } from '@/types'
import { teams, competitions } from '@/mock'

function getStatus(): MatchStatus {
  return 'upcoming'
}

function toMatch(f: TxFixture): Match {
  const homeShort = f.Participant1.slice(0, 3).toLowerCase()
  const awayShort = f.Participant2.slice(0, 3).toLowerCase()

  const homeTeam = teams[homeShort] ?? {
    id: f.Participant1Id.toString(),
    name: f.Participant1,
    shortName: f.Participant1.slice(0, 3).toUpperCase(),
    color: '#6b7280',
  }

  const awayTeam = teams[awayShort] ?? {
    id: f.Participant2Id.toString(),
    name: f.Participant2,
    shortName: f.Participant2.slice(0, 3).toUpperCase(),
    color: '#6b7280',
  }

  const comp = competitions.find((c) => c.name === f.Competition)

  return {
    id: f.FixtureId.toString(),
    competitionId: comp?.id ?? f.CompetitionId.toString(),
    home: homeTeam,
    away: awayTeam,
    homeScore: 0,
    awayScore: 0,
    status: getStatus(),
    kickoff: new Date(f.StartTime).toISOString(),
  }
}

export async function fetchFixtures(): Promise<Match[]> {
  const data = await api<TxFixture[]>('/api/fixtures/snapshot')
  return (data ?? []).map(toMatch)
}

export async function fetchFixtureById(id: string): Promise<Match | null> {
  const fixtures = await fetchFixtures()
  return fixtures.find((f) => f.id === id) ?? null
}