import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit, redis} from '@devvit/web/server'
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  type BoardRef,
  type BoardReq,
  type BoardRsp,
  type BoardStats,
  type CommentReq,
  type CommentRsp,
  DAY_MS,
  dayLabel,
  dayNumber,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  type FinishReq,
  type FinishRsp,
  type HintReq,
  type HintRsp,
  type LeaderboardReq,
  type LeaderboardRsp,
  type PlayerStats,
  type StartReq,
  type StartRsp,
  type StatsReq,
  type StatsRsp,
} from '../shared/api.ts'
import {
  computeScore,
  DIFFS,
  decodeBoard,
  findSolution,
  hashString,
  type Move,
  makeRng,
  replay,
  SIZES,
  signature,
  solutionGuide,
  tileCount,
} from '../shared/engine.ts'
import {POOL, type PoolBoard} from './pool.ts'

type AnyRsp =
  | BoardRsp
  | StartRsp
  | HintRsp
  | FinishRsp
  | LeaderboardRsp
  | StatsRsp
  | CommentRsp
  | UiResponse
  | TriggerResponse
  | ErrorRsp

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function onReq(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  try {
    await route(reqMsg, rspMsg)
  } catch (err) {
    if (err instanceof HttpError) {
      writeJson<ErrorRsp>(
        err.status,
        {error: err.message, status: err.status},
        rspMsg,
      )
      return
    }
    const msg = `server error; ${err instanceof Error ? err.stack : err}`
    console.error(msg)
    writeJson<ErrorRsp>(500, {error: msg, status: 500}, rspMsg)
  }
}

async function route(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  const endpoint = reqMsg.url?.slice(1) as Endpoint
  const method = EndpointMethod[endpoint]

  let rsp: AnyRsp
  if (method !== reqMsg.method) {
    rsp = {error: 'not found', status: 404}
  } else {
    switch (endpoint) {
      case Endpoint.Board:
        rsp = await routeBoard(await readJson<BoardReq>(reqMsg))
        break
      case Endpoint.Start:
        rsp = await routeStart(await readJson<StartReq>(reqMsg))
        break
      case Endpoint.Hint:
        rsp = await routeHint(await readJson<HintReq>(reqMsg))
        break
      case Endpoint.Finish:
        rsp = await routeFinish(await readJson<FinishReq>(reqMsg))
        break
      case Endpoint.Leaderboard:
        rsp = await routeLeaderboard(await readJson<LeaderboardReq>(reqMsg))
        break
      case Endpoint.Stats:
        rsp = await routeStats(await readJson<StatsReq>(reqMsg))
        break
      case Endpoint.Comment:
        rsp = await routeComment(await readJson<CommentReq>(reqMsg))
        break
      case Endpoint.OnMenuNewPost:
        rsp = await routeMenuNewPost()
        break
      case Endpoint.OnAppInstall:
      case Endpoint.OnDailyPost:
        rsp = await routeDailyPost()
        break
      default:
        endpoint satisfies never
        rsp = {error: 'not found', status: 404}
        break
    }
  }

  writeJson<PartialJsonValue>('status' in rsp ? rsp.status : 200, rsp, rspMsg)
}

// ---------- boards ----------
function poolFor(ref: Pick<BoardRef, 'size' | 'diff'>): PoolBoard[] {
  if (!SIZES.includes(ref.size) || !DIFFS.includes(ref.diff))
    throw new HttpError(400, 'unknown board size or difficulty')
  const pool = POOL[`${ref.size}-${ref.diff}`]
  if (!pool?.length)
    throw new HttpError(500, `no boards generated for ${ref.size}-${ref.diff}`)
  return pool
}
function boardFor(ref: BoardRef): PoolBoard {
  const board = poolFor(ref)[ref.index]
  if (!board) throw new HttpError(400, 'unknown board')
  return board
}
/** Today's ranked board rotates through the pool, so boards don't repeat for pool-length days. */
function dailyIndex(day: number, ref: Pick<BoardRef, 'size' | 'diff'>): number {
  return day % poolFor(ref).length
}
/** The day this post is for: daily posts carry their own day, anything else plays today. */
function postDay(): number {
  const d = context.postData?.day
  return typeof d === 'number' ? d : dayNumber(Date.now())
}
/** Ranked only for the post's own day, a signed-in player and a non-bonus board. */
function isRanked(ref: BoardRef): boolean {
  return (
    !ref.bonus &&
    ref.day === postDay() &&
    ref.index === dailyIndex(ref.day, ref) &&
    !!context.userId
  )
}
const attemptKey = (kind: string, ref: BoardRef): string =>
  `${kind}:${ref.day}:${ref.size}:${ref.diff}:${context.userId}`
const boardKey = (ref: BoardRef): string =>
  `lb:${ref.day}:${ref.size}:${ref.diff}`
const boardStatsKey = (ref: BoardRef): string =>
  `agg:${ref.day}:${ref.size}:${ref.diff}`
const playerStatsKey = (): string => `stats:${context.userId}`
const member = (): string => context.username ?? `${context.userId}`
const KEEP_SECONDS = 30 * 86_400 // stored player data lives 30 days at most

async function routeBoard(req: BoardReq): Promise<BoardRsp> {
  const day = postDay()
  const pool = poolFor(req)
  let index = dailyIndex(day, req)
  if (req.bonus) {
    const pick = Math.floor(Math.random() * (pool.length - 1))
    index = pick >= index ? pick + 1 : pick // any board except today's ranked one
  }
  const ref: BoardRef = {
    day,
    size: req.size,
    diff: req.diff,
    index,
    bonus: req.bonus,
  }
  const played = isRanked(ref) ? await storedResult(ref) : null
  return {
    ref,
    rows: boardFor(ref).rows,
    played,
    streak: await streak(),
    username: context.username ?? null,
  }
}

async function routeStart(req: StartReq): Promise<StartRsp> {
  if (isRanked(req.ref)) {
    // The first start counts: reloading doesn't reset the clock.
    await redis.set(attemptKey('start', req.ref), `${Date.now()}`, {
      nx: true,
      expiration: new Date(Date.now() + 3 * DAY_MS),
    })
  }
  return {ok: true}
}

async function routeHint(req: HintReq): Promise<HintRsp> {
  const board = boardFor(req.ref)
  const start = decodeBoard(board.rows)
  const now = replayOr400(start, req.moves)
  let move: Move | null =
    solutionGuide(start, board.solution).get(signature(now)) ?? null
  if (!move) {
    // The player left the known path: search for a fresh way to clear, within a time budget.
    const rng = makeRng(hashString(`${signature(now)}|${Date.now()}`))
    const deadline = Date.now() + 8000
    while (!move && Date.now() < deadline)
      move = findSolution(now, rng, 1)?.[0] ?? null
  }
  let hints = 0
  if (move && isRanked(req.ref) && !(await storedResult(req.ref))) {
    hints = await redis.incrBy(attemptKey('hints', req.ref), 1)
    await redis.expire(attemptKey('hints', req.ref), 3 * 86_400)
  }
  return {move, hints}
}

async function routeFinish(req: FinishReq): Promise<FinishRsp> {
  const board = boardFor(req.ref)
  const start = decodeBoard(board.rows)
  const ranked = isRanked(req.ref)
  if (ranked) {
    const earlier = await storedResult(req.ref)
    if (earlier) return earlier // only the first finish of the day counts
  }
  const end = replayOr400(start, req.moves)
  const totalTiles = tileCount(start)
  const left = tileCount(end)
  // Bonus boards aren't ranked, so the player's own clock and hint count are used.
  let seconds = Math.max(0, req.clientSeconds)
  let hints = Math.max(0, Math.floor(req.clientHints))
  if (ranked) {
    const startedAt = Number(await redis.get(attemptKey('start', req.ref)))
    if (startedAt > 0) seconds = (Date.now() - startedAt) / 1000 // the server's clock is the one that counts
    hints = Number((await redis.get(attemptKey('hints', req.ref))) ?? 0)
  }
  const score = computeScore(totalTiles, left, seconds, hints)
  const rsp: FinishRsp = {
    ranked,
    cleared: left === 0,
    seconds: Math.round(seconds),
    moves: req.moves.length,
    tilesCleared: totalTiles - left,
    totalTiles,
    hints,
    score,
    rank: null,
    players: 0,
    streak: await streak(),
  }
  if (ranked) {
    await redis.zAdd(boardKey(req.ref), {
      member: member(),
      score: score.total,
    })
    await redis.expire(boardKey(req.ref), KEEP_SECONDS)
    rsp.streak = await bumpStreak(req.ref.day)
    await recordStats(req.ref, rsp)
    Object.assign(rsp, await rankOf(req.ref))
    await redis.set(attemptKey('result', req.ref), JSON.stringify(rsp), {
      expiration: new Date(Date.now() + 30 * DAY_MS),
    })
  }
  return rsp
}

async function routeLeaderboard(req: LeaderboardReq): Promise<LeaderboardRsp> {
  const top = await redis.zRange(boardKey(req.ref), 0, 9, {
    by: 'rank',
    reverse: true,
  })
  const mine = context.username
    ? await redis.zScore(boardKey(req.ref), context.username)
    : undefined
  const you =
    mine === undefined
      ? null
      : {rank: (await rankOf(req.ref)).rank ?? 0, score: mine}
  return {
    top: top.map((e, i) => ({rank: i + 1, username: e.member, score: e.score})),
    you,
  }
}

// ---------- stats and comments ----------
async function recordStats(ref: BoardRef, r: FinishRsp): Promise<void> {
  const agg = boardStatsKey(ref)
  await redis.hIncrBy(agg, 'players', 1)
  await redis.hIncrBy(agg, 'score', r.score.total)
  if (r.cleared) {
    await redis.hIncrBy(agg, 'clears', 1)
    await redis.hIncrBy(agg, 'clearSeconds', r.seconds)
  }
  await redis.expire(agg, KEEP_SECONDS)

  const raw = await redis.get(playerStatsKey())
  const s: StoredPlayerStats = raw
    ? (JSON.parse(raw) as StoredPlayerStats)
    : {played: 0, cleared: 0, bestScore: 0, bestStreak: 0, clearSeconds: 0}
  s.played++
  if (r.cleared) {
    s.cleared++
    s.clearSeconds += r.seconds
  }
  s.bestScore = Math.max(s.bestScore, r.score.total)
  s.bestStreak = Math.max(s.bestStreak, r.streak)
  // Refreshed on every play, so the totals go away 30 days after the last game.
  await redis.set(playerStatsKey(), JSON.stringify(s), {
    expiration: new Date(Date.now() + KEEP_SECONDS * 1000),
  })
}
type StoredPlayerStats = Omit<PlayerStats, 'avgClearSeconds'> & {
  clearSeconds: number
}

async function routeStats(req: StatsReq): Promise<StatsRsp> {
  const agg = await redis.hGetAll(boardStatsKey(req.ref))
  const players = Number(agg.players ?? 0)
  const clears = Number(agg.clears ?? 0)
  const board: BoardStats = {
    players,
    clears,
    avgClearSeconds: clears
      ? Math.round(Number(agg.clearSeconds) / clears)
      : null,
    avgScore: players ? Math.round(Number(agg.score) / players) : 0,
  }
  const raw = context.userId ? await redis.get(playerStatsKey()) : undefined
  const s: StoredPlayerStats = raw
    ? (JSON.parse(raw) as StoredPlayerStats)
    : {played: 0, cleared: 0, bestScore: 0, bestStreak: 0, clearSeconds: 0}
  const me: PlayerStats = {
    played: s.played,
    cleared: s.cleared,
    bestScore: s.bestScore,
    bestStreak: s.bestStreak,
    avgClearSeconds: s.cleared ? Math.round(s.clearSeconds / s.cleared) : null,
  }
  return {board, me, streak: await streak(), beatPct: await beatPct(req.ref)}
}
async function beatPct(ref: BoardRef): Promise<number | null> {
  const mine = await redis.zScore(boardKey(ref), member())
  if (mine === undefined) return null
  const all = await redis.zRange(boardKey(ref), 0, -1, {by: 'rank'})
  if (all.length < 2) return null
  const lower = all.filter(e => e.score < mine).length
  return Math.round((100 * lower) / (all.length - 1))
}

async function routeComment(req: CommentReq): Promise<CommentRsp> {
  if (!context.postId) throw new HttpError(400, 'no post to comment on')
  if (!context.username) throw new HttpError(401, 'sign in to comment')
  const r = isRanked(req.ref) ? await storedResult(req.ref) : null
  if (!r) throw new HttpError(400, "finish today's board first")
  const first = await redis.set(attemptKey('commented', req.ref), '1', {
    nx: true,
    expiration: new Date(Date.now() + 3 * DAY_MS),
  })
  if (!first) throw new HttpError(409, 'you already posted your result')
  const how = r.cleared
    ? `cleared the board in ${clock(r.seconds)}`
    : `cleared ${r.tilesCleared} of ${r.totalTiles} tiles`
  const place = r.rank ? ` · #${r.rank} of ${r.players}` : ''
  const fire = r.streak > 1 ? ` · 🔥 ${r.streak}-day streak` : ''
  // Comments come from the app account, so the player's name goes in the text.
  await reddit.submitComment({
    id: context.postId,
    text: `🐾 u/${context.username} ${how} · ${r.score.total} pts${place}${fire}`,
  })
  return {ok: true}
}
function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${`${seconds % 60}`.padStart(2, '0')}`
}

// ---------- results, ranks, streaks ----------
async function storedResult(ref: BoardRef): Promise<FinishRsp | null> {
  const raw = await redis.get(attemptKey('result', ref))
  return raw ? (JSON.parse(raw) as FinishRsp) : null
}
async function rankOf(
  ref: BoardRef,
): Promise<{rank: number | null; players: number}> {
  const players = await redis.zCard(boardKey(ref))
  const asc = await redis.zRank(boardKey(ref), member())
  return {rank: asc === undefined ? null : players - asc, players}
}
async function streak(): Promise<number> {
  if (!context.userId) return 0
  const raw = await redis.get(`streak:${context.userId}`)
  if (!raw) return 0
  const s = JSON.parse(raw) as {last: number; count: number}
  return s.last >= dayNumber(Date.now()) - 1 ? s.count : 0 // a missed day breaks the streak
}
async function bumpStreak(day: number): Promise<number> {
  const key = `streak:${context.userId}`
  const raw = await redis.get(key)
  const s = raw
    ? (JSON.parse(raw) as {last: number; count: number})
    : {last: -1, count: 0}
  if (s.last === day) return s.count
  const next = {last: day, count: s.last === day - 1 ? s.count + 1 : 1}
  // a streak is gone after a missed day anyway, so there's no reason to keep it longer
  await redis.set(key, JSON.stringify(next), {
    expiration: new Date(Date.now() + 3 * DAY_MS),
  })
  return next.count
}

function replayOr400(
  start: ReturnType<typeof decodeBoard>,
  moves: Move[],
): ReturnType<typeof decodeBoard> {
  try {
    return replay(start, moves)
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : `${err}`)
  }
}

// ---------- posts ----------
async function createDailyPost(): Promise<{id: string; url: string}> {
  const day = dayNumber(Date.now())
  const post = await reddit.submitCustomPost({
    title: `Food Chain · ${dayLabel(day)} 🐾`,
    postData: {day},
    textFallback: {
      text: "Today's Food Chain board: clear every tile, fast! Open on new Reddit or the app to play.",
    },
  })
  return {id: post.id, url: post.url}
}
async function routeMenuNewPost(): Promise<UiResponse> {
  const post = await createDailyPost()
  return {
    showToast: {text: `Post ${post.id} created.`, appearance: 'success'},
    navigateTo: post.url,
  }
}
async function routeDailyPost(): Promise<TriggerResponse> {
  await createDailyPost()
  return {}
}

// ---------- http helpers ----------
async function readJson<T>(reqMsg: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = []
  reqMsg.on('data', chunk => chunks.push(chunk))
  await once(reqMsg, 'end')
  return JSON.parse(`${Buffer.concat(chunks)}`)
}

function writeJson<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json)
  const len = Buffer.byteLength(body)
  rsp.writeHead(status, {
    'Content-Length': len,
    'Content-Type': 'application/json',
  })
  rsp.end(body)
}
