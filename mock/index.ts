// Sample data for Closemark's legacy demo screens.
//
// This is intentionally labelled demo content: it shows what the event-market
// experience looks like when the live services are not wired into these routes
// yet. The real spot ticket, market pages and deadline positions read chain and
// API data elsewhere; nothing here is presented as a live quote or fill.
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
  { id: 'macro', name: 'Macroeconomics', shortName: 'Macro', color: '#3b82f6' },
  { id: 'crypto', name: 'Crypto', shortName: 'Crypto', color: '#f59e0b' },
  { id: 'solana', name: 'Solana', shortName: 'Solana', color: '#9945ff' },
  { id: 'commodities', name: 'Commodities', shortName: 'Commodities', color: '#facc15' },
  { id: 'policy', name: 'Policy & regulation', shortName: 'Policy', color: '#22c55e' },
]

const t = (id: string, name: string, shortName: string, color: string): Team => ({
  id,
  name,
  shortName,
  color,
})

/** The two outcomes every binary event market shares. */
export const teams: Record<string, Team> = {
  yes: t('yes', 'YES', 'YES', '#22c55e'),
  no: t('no', 'NO', 'NO', '#ef4444'),
}

/**
 * Demo event markets. `homeScore` and `awayScore` are the YES and NO marks in
 * cents; for a settled market they are the final payout per 100 shares.
 */
export const matches: Match[] = [
  {
    id: 'm1',
    competitionId: 'macro',
    title: 'Will the Fed cut rates in December 2026?',
    home: teams.yes,
    away: teams.no,
    homeScore: 44,
    awayScore: 56,
    status: 'live',
    kickoff: '2026-12-16T19:00:00Z',
    venue: 'PREDICT · Fed reference pool',
  },
  {
    id: 'm2',
    competitionId: 'crypto',
    title: 'Will Bitcoin be above $56,000 on Dec. 14?',
    home: teams.yes,
    away: teams.no,
    homeScore: 13,
    awayScore: 87,
    status: 'live',
    kickoff: '2026-12-14T20:00:00Z',
    venue: 'PREDICT · Bitcoin reference pool',
  },
  {
    id: 'm3',
    competitionId: 'crypto',
    title: 'Will Ethereum be above $1,575 on Dec. 14?',
    home: teams.yes,
    away: teams.no,
    homeScore: 32,
    awayScore: 68,
    status: 'live',
    kickoff: '2026-12-14T20:00:00Z',
    venue: 'PREDICT · Ethereum reference pool',
  },
  {
    id: 'm4',
    competitionId: 'solana',
    title: 'Will Solana be above $67 on Dec. 14?',
    home: teams.yes,
    away: teams.no,
    homeScore: 27,
    awayScore: 73,
    status: 'live',
    kickoff: '2026-12-14T20:00:00Z',
    venue: 'PREDICT · Solana reference pool',
  },
  {
    id: 'm5',
    competitionId: 'commodities',
    title: 'Will gold be above $3,650 on Dec. 14?',
    home: teams.yes,
    away: teams.no,
    homeScore: 38,
    awayScore: 62,
    status: 'live',
    kickoff: '2026-12-14T20:00:00Z',
    venue: 'PREDICT · Gold reference pool',
  },
  {
    id: 'm6',
    competitionId: 'macro',
    title: 'Will the U.S. add 150,000+ jobs in November?',
    home: teams.yes,
    away: teams.no,
    homeScore: 49,
    awayScore: 51,
    status: 'upcoming',
    kickoff: '2026-12-08T13:30:00Z',
    venue: 'BLS Employment Situation',
  },
  {
    id: 'm7',
    competitionId: 'macro',
    title: 'Will the Fed hold rates at its January 2027 meeting?',
    home: teams.yes,
    away: teams.no,
    homeScore: 71,
    awayScore: 29,
    status: 'upcoming',
    kickoff: '2027-01-27T19:00:00Z',
    venue: 'Federal Reserve statement',
  },
  {
    id: 'm8',
    competitionId: 'crypto',
    title: 'Will Ethereum close above $1,500 on Dec. 6?',
    home: teams.yes,
    away: teams.no,
    homeScore: 100,
    awayScore: 0,
    status: 'finished',
    kickoff: '2026-12-06T23:59:00Z',
    venue: 'Settled YES · PREDICT Ether reference pool',
  },
]

export function getMatch(id: string): Match | undefined {
  return matches.find((m) => m.id === id)
}

export function getCompetition(id: string): Competition | undefined {
  return competitions.find((c) => c.id === id)
}

/** Comparative market metrics shown as YES / NO bars on the demo detail page. */
export const matchStats: MatchStat[] = [
  { label: 'YES / NO price', home: 44, away: 56, unit: '%' },
  { label: 'Buy / sell flow', home: 62, away: 38, unit: '%' },
  { label: 'Liquidity (mUSDC)', home: 1_284, away: 1_631 },
  { label: 'Long / short traders', home: 57, away: 43, unit: '%' },
  { label: 'Open interest (mUSDC)', home: 14_820, away: 18_640 },
]

/** Minutes are minutes before now, so the newest activity reads first. */
export const timeline: TimelineEvent[] = [
  { id: 'e0', minute: 96, type: 'match-start', team: 'home', player: '', detail: 'Market opened for trading' },
  { id: 'e1', minute: 74, type: 'goal', team: 'home', player: 'YES 44.7¢', detail: 'Demand absorbed the offer after the jobs preview' },
  { id: 'e2', minute: 61, type: 'sub', team: 'away', player: 'Short opened', detail: '10 contracts at 55.4¢, collateral locked' },
  { id: 'e3', minute: 48, type: 'var', team: 'home', player: 'Source update', detail: 'Resolution source schedule confirmed' },
  { id: 'e4', minute: 37, type: 'yellow', team: 'home', player: 'YES 44.1¢', detail: 'Small pullback on thin early volume' },
  { id: 'e5', minute: 22, type: 'red', team: 'away', player: 'NO 55.9¢', detail: 'NO bid stepped up as the reference mark slipped' },
  { id: 'e6', minute: 6, type: 'goal', team: 'home', player: 'YES 44.6¢', detail: 'Late buyers lifted the best offer' },
]

export const markets: Market[] = [
  {
    id: 'mk1',
    matchId: 'm1',
    type: 'Binary',
    liquidity: 128_400,
    volume: 512_000,
    outcomes: [
      { id: 'o1', label: 'YES · Rate cut', odds: 2.27, probability: 0.44 },
      { id: 'o2', label: 'NO · No cut', odds: 1.79, probability: 0.56 },
    ],
  },
  {
    id: 'mk2',
    matchId: 'm2',
    type: 'Binary',
    liquidity: 86_200,
    volume: 341_000,
    outcomes: [
      { id: 'o3', label: 'YES · Above $56,000', odds: 7.69, probability: 0.13 },
      { id: 'o4', label: 'NO · At or below $56,000', odds: 1.15, probability: 0.87 },
    ],
  },
  {
    id: 'mk3',
    matchId: 'm6',
    type: 'Threshold',
    liquidity: 154_300,
    volume: 623_000,
    outcomes: [
      { id: 'o5', label: '150,000+ jobs', odds: 2.04, probability: 0.49 },
      { id: 'o6', label: 'Under 150,000', odds: 1.96, probability: 0.51 },
    ],
  },
  {
    id: 'mk4',
    matchId: 'm3',
    type: 'Binary',
    liquidity: 62_100,
    volume: 210_000,
    outcomes: [
      { id: 'o7', label: 'YES · Above $1,575', odds: 3.13, probability: 0.32 },
      { id: 'o8', label: 'NO · At or below $1,575', odds: 1.47, probability: 0.68 },
    ],
  },
  {
    id: 'mk5',
    matchId: 'm4',
    type: 'Binary',
    liquidity: 44_700,
    volume: 178_000,
    outcomes: [
      { id: 'o9', label: 'YES · Above $67', odds: 3.70, probability: 0.27 },
      { id: 'o10', label: 'NO · At or below $67', odds: 1.37, probability: 0.73 },
    ],
  },
  {
    id: 'mk6',
    matchId: 'm5',
    type: 'Binary',
    liquidity: 71_900,
    volume: 288_000,
    outcomes: [
      { id: 'o11', label: 'YES · Above $3,650', odds: 2.63, probability: 0.38 },
      { id: 'o12', label: 'NO · At or below $3,650', odds: 1.61, probability: 0.62 },
    ],
  },
  {
    id: 'mk7',
    matchId: 'm7',
    type: 'Binary',
    liquidity: 39_400,
    volume: 96_000,
    outcomes: [
      { id: 'o13', label: 'YES · Hold', odds: 1.41, probability: 0.71 },
      { id: 'o14', label: 'NO · Cut or hike', odds: 3.45, probability: 0.29 },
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
    content: 'The YES offer on the Fed market keeps getting lifted into the cutoff. I am staying long — the jobs print is the only real risk left.',
    matchLabel: 'Fed rate cut · Dec 2026',
    likes: 128,
    comments: 34,
    reposts: 12,
    createdAt: '12m',
  },
  {
    id: 'p2',
    author: users[2],
    content: 'Took the other side of the Bitcoin market at 13¢. It is priced like a lottery ticket, but the reference mark has been flat all week.',
    matchLabel: 'Bitcoin · Dec 14',
    likes: 342,
    comments: 76,
    reposts: 41,
    createdAt: '38m',
  },
  {
    id: 'p3',
    author: users[4],
    content: 'Closed my gold long before the cutoff. The maker buffer was eating the edge and the observation window was too tight for my size.',
    matchLabel: 'Gold · Dec 14',
    likes: 89,
    comments: 21,
    reposts: 7,
    createdAt: '1h',
  },
]

export const predictions: Prediction[] = [
  { id: 'pr1', marketType: 'Binary', matchLabel: 'Fed rate cut · Dec 2026', outcome: 'YES', odds: 2.27, stake: 250, status: 'open', potentialReturn: 567.5, placedAt: '2026-12-06T14:10:00Z' },
  { id: 'pr2', marketType: 'Binary', matchLabel: 'Bitcoin · Dec 14', outcome: 'NO', odds: 1.15, stake: 100, status: 'open', potentialReturn: 115, placedAt: '2026-12-07T09:05:00Z' },
  { id: 'pr3', marketType: 'Binary', matchLabel: 'Ethereum · Dec 6', outcome: 'YES', odds: 2.60, stake: 150, status: 'won', potentialReturn: 390, placedAt: '2026-12-05T12:00:00Z' },
  { id: 'pr4', marketType: 'Threshold', matchLabel: 'U.S. jobs · November', outcome: '150,000+', odds: 1.90, stake: 200, status: 'lost', potentialReturn: 0, placedAt: '2026-12-04T18:30:00Z' },
  { id: 'pr5', marketType: 'Binary', matchLabel: 'Fed January 2027', outcome: 'YES · Hold', odds: 1.41, stake: 500, status: 'open', potentialReturn: 705, placedAt: '2026-12-07T10:00:00Z' },
]

export const notifications: AppNotification[] = [
  { id: 'n1', type: 'settled', title: 'Position settled', body: 'Ethereum · Dec 6 — YES won. +390 mUSDC credited.', time: '2m', read: false },
  { id: 'n2', type: 'goal', title: 'Price moved', body: "Fed rate cut — YES moved from 43.9¢ to 44.6¢ on the latest reference mark.", time: '11m', read: false },
  { id: 'n3', type: 'odds', title: 'Market moved', body: 'Bitcoin · Dec 14 — YES widened from 12¢ to 13¢ as the offer lifted.', time: '25m', read: false },
  { id: 'n4', type: 'reply', title: 'New reply', body: 'jon replied to your thread on the Fed rate-cut market.', time: '1h', read: true },
  { id: 'n5', type: 'match-start', title: 'Cutoff approaching', body: 'U.S. jobs · November closes in 15 minutes.', time: '2h', read: true },
]

export const settlements: Settlement[] = [
  { id: 's1', matchLabel: 'Ethereum · Dec 6', market: 'Binary — YES', result: 'Won', payout: 12_400, merkleRoot: '0x8f2a…c41b', proofHash: '0x3d9e…77af', time: '5m' },
  { id: 's2', matchLabel: 'Bitcoin · Dec 5', market: 'Binary — NO', result: 'Won', payout: 8_900, merkleRoot: '0x1c77…9ab2', proofHash: '0xa4f0…12de', time: '2h' },
  { id: 's3', matchLabel: 'Gold · Dec 5', market: 'Binary — NO', result: 'Won', payout: 5_400, merkleRoot: '0x77bd…4e0a', proofHash: '0x9021…ccf3', time: '5h' },
]
