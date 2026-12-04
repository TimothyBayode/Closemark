// Mock data for Closemark.
// TODO: Replace these fixtures with live sources:
//   - Match/score feed via TxLINE SSE
//   - Markets + settlements from Supabase PostgreSQL
//   - Wallet + payouts via Solana Wallet Adapter + Anchor

import type {
  Competition,
  Match,
  Market,
  MatchStat,
  TimelineEvent,
  Prediction,
  Team,
  User,
  CommunityPost,
  AppNotification,
  Settlement,
} from '@/types'

export const competitions: Competition[] = [
  { id: 'wc', name: 'FIFA World Cup', shortName: 'World Cup', color: '#3b82f6' },
  { id: 'pl', name: 'Premier League', shortName: 'Premier League', color: '#22c55e' },
  { id: 'ucl', name: 'Champions League', shortName: 'Champions Lg', color: '#a78bfa' },
  { id: 'laliga', name: 'La Liga', shortName: 'La Liga', color: '#facc15' },
  { id: 'seriea', name: 'Serie A', shortName: 'Serie A', color: '#ef4444' },
  { id: 'bundes', name: 'Bundesliga', shortName: 'Bundesliga', color: '#f97316' },
]

const t = (id: string, name: string, shortName: string, color: string): import('@/types').Team => ({
  id,
  name,
  shortName,
  color,
})

export const teams: Record<string, Team> = {
  mun: t('mun', 'Manchester United', 'MUN', '#da020e'),
  che: t('che', 'Chelsea', 'CHE', '#034694'),
  mci: t('mci', 'Manchester City', 'MCI', '#6cabdd'),
  liv: t('liv', 'Liverpool', 'LIV', '#c8102e'),
  ars: t('ars', 'Arsenal', 'ARS', '#ef0107'),
  tot: t('tot', 'Tottenham', 'TOT', '#132257'),
  bar: t('bar', 'Barcelona', 'BAR', '#a50044'),
  mad: t('mad', 'Real Madrid', 'MAD', '#febe10'),
  bay: t('bay', 'Bayern Munich', 'BAY', '#dc052d'),
  dor: t('dor', 'Dortmund', 'DOR', '#fde100'),
  juv: t('juv', 'Juventus', 'JUV', '#ffffff'),
  int: t('int', 'Inter', 'INT', '#0068a8'),
}

export const matches: Match[] = [
  {
    id: 'm1',
    competitionId: 'pl',
    home: teams.mun,
    away: teams.che,
    homeScore: 2,
    awayScore: 1,
    status: 'live',
    minute: 89,
    kickoff: '2026-07-07T15:00:00Z',
    venue: 'Old Trafford',
  },
  {
    id: 'm2',
    competitionId: 'pl',
    home: teams.mci,
    away: teams.liv,
    homeScore: 0,
    awayScore: 0,
    status: 'live',
    minute: 15,
    kickoff: '2026-07-07T15:30:00Z',
    venue: 'Etihad Stadium',
  },
  {
    id: 'm3',
    competitionId: 'pl',
    home: teams.ars,
    away: teams.tot,
    homeScore: 3,
    awayScore: 0,
    status: 'finished',
    kickoff: '2026-07-07T12:30:00Z',
    venue: 'Emirates Stadium',
  },
  {
    id: 'm4',
    competitionId: 'laliga',
    home: teams.bar,
    away: teams.mad,
    homeScore: 2,
    awayScore: 2,
    status: 'live',
    minute: 72,
    kickoff: '2026-07-07T19:00:00Z',
    venue: 'Camp Nou',
  },
  {
    id: 'm5',
    competitionId: 'ucl',
    home: teams.bay,
    away: teams.dor,
    homeScore: 0,
    awayScore: 0,
    status: 'upcoming',
    kickoff: '2026-07-08T18:45:00Z',
    venue: 'Allianz Arena',
  },
  {
    id: 'm6',
    competitionId: 'seriea',
    home: teams.juv,
    away: teams.int,
    homeScore: 0,
    awayScore: 0,
    status: 'upcoming',
    kickoff: '2026-07-08T20:00:00Z',
    venue: 'Allianz Stadium',
  },
  {
    id: 'm7',
    competitionId: 'ucl',
    home: teams.liv,
    away: teams.mad,
    homeScore: 1,
    awayScore: 3,
    status: 'finished',
    kickoff: '2026-07-06T19:00:00Z',
    venue: 'Anfield',
  },
]

export function getMatch(id: string): Match | undefined {
  return matches.find((m) => m.id === id)
}

export function getCompetition(id: string): Competition | undefined {
  return competitions.find((c) => c.id === id)
}

export const matchStats: MatchStat[] = [
  { label: 'Possession', home: 58, away: 42, unit: '%' },
  { label: 'Shots', home: 14, away: 9 },
  { label: 'Shots on Target', home: 6, away: 3 },
  { label: 'Shots off Target', home: 5, away: 4 },
  { label: 'Corners', home: 7, away: 4 },
  { label: 'Yellow Cards', home: 2, away: 3 },
  { label: 'Red Cards', home: 0, away: 1 },
  { label: 'Fouls', home: 11, away: 8 },
  { label: 'Offsides', home: 3, away: 2 },
  { label: 'xG', home: 2.4, away: 1.1, unit: 'xg' },
]

export const timeline: TimelineEvent[] = [
  { id: 'e0', minute: 1, type: 'match-start', team: 'home', player: '' },
  { id: 'e1', minute: 12, type: 'goal', team: 'home', player: 'Rashford', detail: 'Assist: Fernandes' },
  { id: 'e2', minute: 28, type: 'yellow', team: 'away', player: 'Fernández' },
  { id: 'e3', minute: 41, type: 'goal', team: 'away', player: 'Palmer', detail: 'Penalty' },
  { id: 'e4', minute: 55, type: 'var', team: 'home', player: 'VAR Review', detail: 'Goal awarded' },
  { id: 'e5', minute: 63, type: 'sub', team: 'home', player: 'Højlund', detail: 'Off: Rashford' },
  { id: 'e6', minute: 78, type: 'goal', team: 'home', player: 'Højlund', detail: 'Assist: Bruno' },
  { id: 'e7', minute: 90, type: 'match-end', team: 'home', player: '' },
]

export const markets: Market[] = [
  {
    id: 'mk1',
    matchId: 'm1',
    type: 'Winner',
    liquidity: 128400,
    volume: 512000,
    outcomes: [
      { id: 'o1', label: 'Man United', odds: 1.42, probability: 0.7 },
      { id: 'o2', label: 'Draw', odds: 5.1, probability: 0.19 },
      { id: 'o3', label: 'Chelsea', odds: 8.5, probability: 0.11 },
    ],
  },
  {
    id: 'mk2',
    matchId: 'm4',
    type: 'BTTS',
    liquidity: 86200,
    volume: 341000,
    outcomes: [
      { id: 'o4', label: 'Yes', odds: 1.28, probability: 0.78 },
      { id: 'o5', label: 'No', odds: 3.9, probability: 0.22 },
    ],
  },
  {
    id: 'mk3',
    matchId: 'm2',
    type: 'Over/Under',
    liquidity: 154300,
    volume: 623000,
    outcomes: [
      { id: 'o6', label: 'Over 2.5', odds: 2.05, probability: 0.49 },
      { id: 'o7', label: 'Under 2.5', odds: 1.82, probability: 0.51 },
    ],
  },
  {
    id: 'mk4',
    matchId: 'm5',
    type: 'Double Chance',
    liquidity: 62100,
    volume: 210000,
    outcomes: [
      { id: 'o8', label: 'Bayern or Draw', odds: 1.18, probability: 0.83 },
      { id: 'o9', label: 'Dortmund or Draw', odds: 2.6, probability: 0.38 },
    ],
  },
  {
    id: 'mk5',
    matchId: 'm4',
    type: 'First Scorer',
    liquidity: 44700,
    volume: 178000,
    outcomes: [
      { id: 'o10', label: 'Lewandowski', odds: 3.4, probability: 0.29 },
      { id: 'o11', label: 'Mbappé', odds: 3.8, probability: 0.26 },
      { id: 'o12', label: 'Yamal', odds: 6.5, probability: 0.15 },
    ],
  },
  {
    id: 'mk6',
    matchId: 'm6',
    type: 'Winner',
    liquidity: 71900,
    volume: 288000,
    outcomes: [
      { id: 'o13', label: 'Juventus', odds: 2.3, probability: 0.43 },
      { id: 'o14', label: 'Draw', odds: 3.2, probability: 0.31 },
      { id: 'o15', label: 'Inter', odds: 3.1, probability: 0.32 },
    ],
  },
]

export function getMarketsForMatch(matchId: string): Market[] {
  return markets.filter((m) => m.matchId === matchId)
}

export const users: User[] = [
  { id: 'u1', username: 'bcb', avatarColor: '#3b82f6', roi: 62.4, accuracy: 71, predictions: 196, winStreak: 12, followers: 3400, following: 210 },
  { id: 'u2', username: 'jon', avatarColor: '#22c55e', roi: 83.1, accuracy: 68, predictions: 175, winStreak: 9, followers: 5100, following: 88 },
  { id: 'u3', username: 'andra', avatarColor: '#facc15', roi: 41.2, accuracy: 59, predictions: 24, winStreak: 4, followers: 620, following: 140 },
  { id: 'u4', username: 'alex', avatarColor: '#ef4444', roi: 38.7, accuracy: 47, predictions: 14, winStreak: 2, followers: 310, following: 95 },
  { id: 'u5', username: 'mira', avatarColor: '#a78bfa', roi: 29.5, accuracy: 55, predictions: 88, winStreak: 6, followers: 1200, following: 320 },
]

export const currentUser: User = users[0]

export const posts: CommunityPost[] = [
  {
    id: 'p1',
    author: users[1],
    content: 'City look flat in midfield today. Backing Liverpool to nick it on the counter — value at 2.4.',
    matchLabel: 'MCI vs LIV',
    likes: 128,
    comments: 34,
    reposts: 12,
    createdAt: '12m',
  },
  {
    id: 'p2',
    author: users[2],
    content: 'Called the United comeback at HT. Højlund is a different player when he starts. On to the next.',
    matchLabel: 'MUN 2-1 CHE',
    likes: 342,
    comments: 76,
    reposts: 41,
    createdAt: '38m',
  },
  {
    id: 'p3',
    author: users[4],
    content: 'El Clásico BTTS is basically free money at these odds. Both defenses are shipping xG.',
    matchLabel: 'BAR vs MAD',
    likes: 89,
    comments: 21,
    reposts: 7,
    createdAt: '1h',
  },
]

export const predictions: Prediction[] = [
  { id: 'pr1', marketType: 'Winner', matchLabel: 'MUN vs CHE', outcome: 'Man United', odds: 1.42, stake: 250, status: 'open', potentialReturn: 355, placedAt: '2026-07-07T14:10:00Z' },
  { id: 'pr2', marketType: 'Over/Under', matchLabel: 'MCI vs LIV', outcome: 'Over 2.5', odds: 2.05, stake: 100, status: 'open', potentialReturn: 205, placedAt: '2026-07-07T15:05:00Z' },
  { id: 'pr3', marketType: 'BTTS', matchLabel: 'ARS vs TOT', outcome: 'No', odds: 2.6, stake: 150, status: 'won', potentialReturn: 390, placedAt: '2026-07-07T12:00:00Z' },
  { id: 'pr4', marketType: 'Winner', matchLabel: 'LIV vs MAD', outcome: 'Liverpool', odds: 1.9, stake: 200, status: 'lost', potentialReturn: 0, placedAt: '2026-07-06T18:30:00Z' },
  { id: 'pr5', marketType: 'Double Chance', matchLabel: 'BAY vs DOR', outcome: 'Bayern or Draw', odds: 1.18, stake: 500, status: 'open', potentialReturn: 590, placedAt: '2026-07-07T10:00:00Z' },
]

export const notifications: AppNotification[] = [
  { id: 'n1', type: 'settled', title: 'Prediction settled', body: 'Your ARS vs TOT — BTTS: No won. +240 USDC credited.', time: '2m', read: false },
  { id: 'n2', type: 'goal', title: 'Goal! MUN 2-1 CHE', body: "Højlund scores at 78'. Your Winner position is in profit.", time: '11m', read: false },
  { id: 'n3', type: 'odds', title: 'Odds moved', body: 'MCI vs LIV — Over 2.5 drifted from 1.95 to 2.05.', time: '25m', read: false },
  { id: 'n4', type: 'reply', title: 'New reply', body: 'jon replied to your prediction thread on El Clásico.', time: '1h', read: true },
  { id: 'n5', type: 'match-start', title: 'Match starting', body: 'BAY vs DOR kicks off in 15 minutes.', time: '2h', read: true },
]

export const settlements: Settlement[] = [
  { id: 's1', matchLabel: 'ARS 3-0 TOT', market: 'Winner — Arsenal', result: 'Won', payout: 12400, merkleRoot: '0x8f2a…c41b', proofHash: '0x3d9e…77af', time: '5m' },
  { id: 's2', matchLabel: 'LIV 1-3 MAD', market: 'Over 2.5 Goals', result: 'Won', payout: 8900, merkleRoot: '0x1c77…9ab2', proofHash: '0xa4f0…12de', time: '2h' },
  { id: 's3', matchLabel: 'CHE 0-2 NEW', market: 'BTTS — No', result: 'Won', payout: 5400, merkleRoot: '0x77bd…4e0a', proofHash: '0x9021…ccf3', time: '5h' },
]
