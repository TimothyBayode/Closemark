// ── Fixtures ──────────────────────────────────────────────────────────

export interface TxFixture {
  Ts: number
  StartTime: number
  Competition: string
  CompetitionId: number
  FixtureGroupId: number
  Participant1Id: number
  Participant1: string
  Participant2Id: number
  Participant2: string
  FixtureId: number
  Participant1IsHome: boolean
}

// ── Odds ──────────────────────────────────────────────────────────────

export interface TxOddsPayload {
  FixtureId: number
  MessageId: string
  Ts: number
  Bookmaker: string
  BookmakerId: number
  SuperOddsType: string
  GameState: string
  InRunning: boolean
  MarketParameters?: string
  MarketPeriod?: string
  PriceNames: string[]
  Prices: number[]
  Pct: string[]
}

export interface TxOddsValidation {
  odds: unknown
  summary: {
    fixtureId: number
    updateStats: { updateCount: number; minTimestamp: number; maxTimestamp: number }
    oddsSubTreeRoot: string
  }
  subTreeProof: Array<{ hash: string; isRightSibling: boolean }>
  mainTreeProof: Array<{ hash: string; isRightSibling: boolean }>
}

// ── Scores ────────────────────────────────────────────────────────────

export interface TxSoccerScore {
  Goals: number
  YellowCards: number
  RedCards: number
  Corners: number
}

export interface TxSoccerTotalScore {
  H1?: TxSoccerScore
  HT?: TxSoccerScore
  H2?: TxSoccerScore
  ET1?: TxSoccerScore
  ET2?: TxSoccerScore
  PE?: TxSoccerScore
  ETTotal?: TxSoccerScore
  Total?: TxSoccerScore
}

export interface TxSoccerFixtureScore {
  Participant1: TxSoccerTotalScore
  Participant2: TxSoccerTotalScore
}

export interface TxSoccerData {
  Action?: string
  Color?: string
  Goal?: boolean
  YellowCard?: boolean
  RedCard?: boolean
  VAR?: boolean
  Corner?: boolean
  Penalty?: boolean
  Minutes?: number
  PlayerId?: number
  PlayerInId?: number
  PlayerOutId?: number
  Type?: string
  Outcome?: string
  Participant?: number
  FreeKickType?: string
  ThrowInType?: string
  GoalType?: string
  VenueType?: string
}

export interface TxScores {
  fixtureId: number
  gameState: string
  startTime: number
  isTeam: boolean
  fixtureGroupId: number
  competitionId: number
  countryId: number
  sportId: number
  participant1IsHome: boolean
  participant2Id: number
  participant1Id: number
  action: string
  id: number
  ts: number
  connectionId: number
  seq: number
  statusSoccerId?: string
  scoreSoccer?: TxSoccerFixtureScore
  dataSoccer?: TxSoccerData
  stats?: Record<string, number>
}
