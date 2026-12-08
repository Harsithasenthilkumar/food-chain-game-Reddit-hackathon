import type {Diff, Move, Score, Size} from './engine.ts'

/** Generic error detail for all responses. */
export type ErrorRsp = {error: string; status: number}

/** Which board a player is on. `day` is days since 1970-01-01 (UTC); bonus boards aren't ranked. */
export type BoardRef = {
  day: number
  size: Size
  diff: Diff
  index: number
  bonus: boolean
}

export type BoardReq = {size: Size; diff: Diff; bonus: boolean}
export type BoardRsp = {
  ref: BoardRef
  rows: string[]
  /** Set when today's ranked board was already played: the result that counts. */
  played: FinishRsp | null
  streak: number
  username: string | null
}

export type StartReq = {ref: BoardRef}
export type StartRsp = {ok: true}

export type HintReq = {ref: BoardRef; moves: Move[]}
export type HintRsp = {move: Move | null; hints: number}

export type FinishReq = {
  ref: BoardRef
  moves: Move[]
  quit: boolean
  clientSeconds: number
  clientHints: number
}
export type FinishRsp = {
  ranked: boolean
  cleared: boolean
  seconds: number
  moves: number
  tilesCleared: number
  totalTiles: number
  hints: number
  score: Score
  rank: number | null
  players: number
  streak: number
}

export type LeaderboardReq = {ref: BoardRef}
export type LeaderboardRsp = {
  top: {rank: number; username: string; score: number}[]
  you: {rank: number; score: number} | null
}

/** Today's numbers for everyone on the board, and the player's own totals (daily boards only). */
export type StatsReq = {ref: BoardRef}
export type BoardStats = {
  players: number
  clears: number
  /** Average time of the players who cleared it; null until someone has. */
  avgClearSeconds: number | null
  avgScore: number
}
export type PlayerStats = {
  played: number
  cleared: number
  bestScore: number
  bestStreak: number
  /** Average time of the player's clears; null until their first clear. */
  avgClearSeconds: number | null
}
export type StatsRsp = {
  board: BoardStats
  me: PlayerStats
  streak: number
  /** % of the other players on today's board with a lower score (ties don't count); null if you're alone or haven't played. */
  beatPct: number | null
}

/** Posts the player's result for today's board as a comment on the post. */
export type CommentReq = {ref: BoardRef}
export type CommentRsp = {ok: true}

export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  Board: 'api/board',
  Start: 'api/start',
  Hint: 'api/hint',
  Finish: 'api/finish',
  Leaderboard: 'api/leaderboard',
  Stats: 'api/stats',
  Comment: 'api/comment',
  OnAppInstall: 'internal/on/app/install',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnDailyPost: 'internal/cron/daily-post',
} as const

export const EndpointMethod = {
  [Endpoint.Board]: 'POST',
  [Endpoint.Start]: 'POST',
  [Endpoint.Hint]: 'POST',
  [Endpoint.Finish]: 'POST',
  [Endpoint.Leaderboard]: 'POST',
  [Endpoint.Stats]: 'POST',
  [Endpoint.Comment]: 'POST',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnDailyPost]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}

export const DAY_MS = 86_400_000
export function dayNumber(ms: number): number {
  return Math.floor(ms / DAY_MS)
}
export function dayLabel(day: number): string {
  return new Date(day * DAY_MS).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}
