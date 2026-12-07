// Domain types for Closemark.
// These describe the shape of data the app renders. For now they are backed by
// mock data (see /mock). Backend sources (Supabase, TxLINE, Solana) will
// populate the same shapes later.

export type MatchStatus = 'live' | 'upcoming' | 'finished'

export interface Competition {
  id: string
  name: string
  shortName: string
  color: string // hex accent used for chips/avatars
}

export interface Team {
  id: string
  name: string
  shortName: string // 3-letter code e.g. MUN
  color: string
}

export interface Match {
  id: string
  competitionId: string
  /** The event question this market resolves. */
  title?: string
  home: Team
  away: Team
  homeScore: number
  awayScore: number
  status: MatchStatus
  minute?: number // for live matches
  kickoff: string // ISO date string
  venue?: string
}

export interface MatchStat {
  label: string
  home: number
  away: number
  /** whether values are percentages (possession, xG shown as float) */
  unit?: '%' | '' | 'xg'
}

export type TimelineEventType = 'goal' | 'yellow' | 'red' | 'sub' | 'var' | 'match-start' | 'match-end'

export interface TimelineEvent {
  id: string
  minute: number
  type: TimelineEventType
  team: 'home' | 'away'
  player: string
  detail?: string
}

export interface MarketOutcome {
  id: string
  label: string
  odds: number // decimal odds
  probability: number // 0-1 implied probability
}

export type MarketType =
  | 'Winner'
  | 'BTTS'
  | 'Over/Under'
  | 'First Scorer'
  | 'Double Chance'
  | 'Binary'
  | 'Threshold'

export interface Market {
  id: string
  matchId: string
  type: MarketType
  outcomes: MarketOutcome[]
  liquidity: number // in USDC
  volume: number
}

export interface Prediction {
  id: string
  marketType: MarketType
  matchLabel: string
  outcome: string
  odds: number
  stake: number
  status: 'open' | 'won' | 'lost'
  potentialReturn: number
  placedAt: string
}

export interface User {
  id: string
  username: string
  avatarColor: string
  roi: number
  accuracy: number
  predictions: number
  winStreak: number
  followers: number
  following: number
}

export interface CommunityPost {
  id: string
  author: User
  content: string
  matchLabel?: string
  likes: number
  comments: number
  reposts: number
  createdAt: string
}

export type NotificationType =
  | 'settled'
  | 'goal'
  | 'odds'
  | 'reply'
  | 'match-start'

export interface AppNotification {
  id: string
  type: NotificationType
  title: string
  body: string
  time: string
  read: boolean
}

export interface Settlement {
  id: string
  matchLabel: string
  market: string
  result: string
  payout: number
  merkleRoot: string
  proofHash: string
  time: string
}
