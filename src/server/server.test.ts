import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo, Server} from 'node:net'
import {after, before, beforeEach, test} from 'node:test'
import {type Context, reddit, runWithContext} from '@devvit/web/server'
import type {
  BoardRef,
  BoardReq,
  BoardRsp,
  ErrorRsp,
  FinishReq,
  FinishRsp,
  HintReq,
  HintRsp,
  LeaderboardRsp,
  StatsRsp,
} from '../shared/api.ts'
import {dayNumber, Endpoint} from '../shared/api.ts'
import {speedRating, timeBonusFor} from '../shared/engine.ts'
import {POOL} from './pool.ts'
import {onReq} from './server.ts'
import {installFakeRedis, resetFakeRedis} from './test/fakeRedis.ts'

let server: Server
let serverURL: string
let user = {userId: 't2_alice', username: 'alice'}

before(async () => {
  installFakeRedis()
  server = createServer(async (req, rsp) => {
    await runWithContext(
      {
        appName: 'food-chain-daily',
        postId: 't3_123',
        postData: {day: dayNumber(Date.now())},
        ...user,
      } as unknown as Context,
      () => onReq(req, rsp),
    )
  })
  await new Promise<void>(resolve =>
    server.listen(0, '127.0.0.1', () => resolve()),
  )
  serverURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close(err => (err ? reject(err) : resolve())),
  )
})
beforeEach(() => {
  resetFakeRedis()
  user = {userId: 't2_alice', username: 'alice'}
})

async function post<Req, Rsp>(
  endpoint: string,
  body: Req,
): Promise<{status: number; json: Rsp}> {
  const rsp = await fetch(`${serverURL}/${endpoint}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  })
  return {status: rsp.status, json: (await rsp.json()) as Rsp}
}
const [size, diff] = (Object.keys(POOL)[0] ?? '8-medium').split('-') as [
  '8',
  'medium',
]
const boardReq: BoardReq = {size: Number(size) as 8, diff, bonus: false}
function solutionFor(rsp: BoardRsp): FinishReq['moves'] {
  const board = POOL[`${rsp.ref.size}-${rsp.ref.diff}`]?.[rsp.ref.index]
  if (!board) throw Error('board not in pool')
  return board.solution
}

test("today's board is the same for everyone and not yet played", async () => {
  const a = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
  user = {userId: 't2_bob', username: 'bob'}
  const b = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
  assert.equal(a.status, 200)
  assert.deepEqual(a.json.rows, b.json.rows)
  assert.equal(a.json.played, null)
})

test('clearing the board is ranked, and only the first finish counts', async () => {
  const board = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
  const moves = solutionFor(board.json)
  await post(Endpoint.Start, {ref: board.json.ref})
  const first = await post<FinishReq, FinishRsp>(Endpoint.Finish, {
    ref: board.json.ref,
    moves,
    quit: false,
    clientSeconds: 999,
    clientHints: 0,
  })
  assert.equal(first.status, 200)
  assert.equal(first.json.ranked, true)
  assert.equal(first.json.cleared, true)
  assert.equal(first.json.rank, 1)
  assert.ok(
    first.json.seconds < 5,
    'server clock is used, not the client-reported 999s',
  )
  assert.equal(first.json.score.clearBonus, 500)
  const again = await post<FinishReq, FinishRsp>(Endpoint.Finish, {
    ref: board.json.ref,
    moves: [],
    quit: true,
    clientSeconds: 1,
    clientHints: 0,
  })
  assert.deepEqual(again.json, first.json)
  const reload = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
  assert.deepEqual(reload.json.played, first.json)
})

test('illegal moves are rejected', async () => {
  const board = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
  const bad = await post<FinishReq, ErrorRsp>(Endpoint.Finish, {
    ref: board.json.ref,
    moves: [{type: 'pounce', x1: 0, y1: 0, x2: 7, y2: 7}],
    quit: false,
    clientSeconds: 1,
    clientHints: 0,
  })
  assert.equal(bad.status, 400)
  assert.match(bad.json.error, /not legal/)
})

test('hints follow the known solution and are counted on the ranked board', async () => {
  const board = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
  const moves = solutionFor(board.json)
  const h1 = await post<HintReq, HintRsp>(Endpoint.Hint, {
    ref: board.json.ref,
    moves: [],
  })
  assert.deepEqual(h1.json.move, moves[0])
  const h2 = await post<HintReq, HintRsp>(Endpoint.Hint, {
    ref: board.json.ref,
    moves: moves.slice(0, 1),
  })
  assert.deepEqual(h2.json.move, moves[1])
  assert.equal(h2.json.hints, 2)
  const done = await post<FinishReq, FinishRsp>(Endpoint.Finish, {
    ref: board.json.ref,
    moves,
    quit: false,
    clientSeconds: 1,
    clientHints: 0,
  })
  assert.equal(done.json.hints, 2)
  assert.equal(done.json.score.hintPenalty, 300)
})

test('bonus boards differ from the daily board and are not ranked', async () => {
  const daily = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
  const bonus = await post<BoardReq, BoardRsp>(Endpoint.Board, {
    ...boardReq,
    bonus: true,
  })
  assert.notEqual(bonus.json.ref.index, daily.json.ref.index)
  const done = await post<FinishReq, FinishRsp>(Endpoint.Finish, {
    ref: bonus.json.ref,
    moves: solutionFor(bonus.json),
    quit: false,
    clientSeconds: 42,
    clientHints: 1,
  })
  assert.equal(done.json.ranked, false)
  assert.equal(done.json.seconds, 42)
  assert.equal(done.json.hints, 1)
})

test('leaderboard ranks players by score', async () => {
  const board = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
  const moves = solutionFor(board.json)
  await post(Endpoint.Finish, {
    ref: board.json.ref,
    moves,
    quit: false,
    clientSeconds: 1,
    clientHints: 0,
  })
  user = {userId: 't2_bob', username: 'bob'}
  await post(Endpoint.Finish, {
    ref: board.json.ref,
    moves: moves.slice(0, 2),
    quit: true,
    clientSeconds: 1,
    clientHints: 0,
  })
  const lb = await post<{ref: BoardRsp['ref']}, LeaderboardRsp>(
    Endpoint.Leaderboard,
    {ref: board.json.ref},
  )
  assert.deepEqual(
    lb.json.top.map(e => e.username),
    ['alice', 'bob'],
  )
  assert.equal(lb.json.you?.rank, 2)
})

test('speed bonus drops 60 points every 30 seconds and ends at 5:00', () => {
  assert.equal(timeBonusFor(0), 600)
  assert.equal(timeBonusFor(29.9), 600)
  assert.equal(timeBonusFor(30), 540)
  assert.equal(timeBonusFor(150), 300)
  assert.equal(timeBonusFor(299), 60)
  assert.equal(timeBonusFor(300), 0)
  assert.equal(timeBonusFor(1000), 0)
  assert.throws(() => timeBonusFor(-1))
  assert.equal(speedRating(89), '⚡ Lightning')
  assert.equal(speedRating(300), '🐢 Slow and sure')
})

test("stats count today's players and each player's own totals", async () => {
  const board = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
  const ref = board.json.ref
  const moves = solutionFor(board.json)
  await post(Endpoint.Start, {ref})
  const fin = {quit: false, clientSeconds: 1, clientHints: 0}
  const a = await post<FinishReq, FinishRsp>(Endpoint.Finish, {
    ref,
    moves,
    ...fin,
  })
  user = {userId: 't2_bob', username: 'bob'}
  await post(Endpoint.Finish, {
    ref,
    moves: moves.slice(0, 2),
    ...fin,
    quit: true,
  })
  const bob = await post<{ref: BoardRef}, StatsRsp>(Endpoint.Stats, {ref})
  assert.deepEqual(bob.json.board, {
    players: 2,
    clears: 1,
    avgClearSeconds: a.json.seconds,
    avgScore: Math.round((a.json.score.total + 0 + bob.json.me.bestScore) / 2),
  })
  assert.equal(bob.json.me.played, 1)
  assert.equal(bob.json.me.cleared, 0)
  assert.equal(bob.json.me.avgClearSeconds, null)
  assert.equal(bob.json.beatPct, 0)
  user = {userId: 't2_alice', username: 'alice'}
  const alice = await post<{ref: BoardRef}, StatsRsp>(Endpoint.Stats, {ref})
  assert.deepEqual(alice.json.me, {
    played: 1,
    cleared: 1,
    bestScore: a.json.score.total,
    bestStreak: 1,
    avgClearSeconds: a.json.seconds,
  })
  assert.equal(alice.json.beatPct, 100)
})

test('a tie does not count as beating someone', async () => {
  const board = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
  const ref = board.json.ref
  const quit = {moves: [], quit: true, clientSeconds: 1, clientHints: 0}
  await post(Endpoint.Finish, {ref, ...quit})
  user = {userId: 't2_bob', username: 'bob'}
  await post(Endpoint.Finish, {ref, ...quit})
  const s = await post<{ref: BoardRef}, StatsRsp>(Endpoint.Stats, {ref})
  assert.equal(s.json.beatPct, 0)
})

test('a result comment needs a finished board and posts only once', async () => {
  const sent: {id: string; text?: string}[] = []
  const real = reddit.submitComment
  reddit.submitComment = (async (o: {id: string; text?: string}) => {
    sent.push(o)
    return {}
  }) as unknown as typeof reddit.submitComment
  try {
    const board = await post<BoardReq, BoardRsp>(Endpoint.Board, boardReq)
    const ref = board.json.ref
    const early = await post<{ref: BoardRef}, ErrorRsp>(Endpoint.Comment, {ref})
    assert.equal(early.status, 400)
    await post(Endpoint.Finish, {
      ref,
      moves: solutionFor(board.json),
      quit: false,
      clientSeconds: 1,
      clientHints: 0,
    })
    assert.equal((await post(Endpoint.Comment, {ref})).status, 200)
    assert.equal((await post(Endpoint.Comment, {ref})).status, 409)
    assert.equal(sent.length, 1)
    assert.equal(sent[0]?.id, 't3_123')
    assert.match(
      sent[0]?.text ?? '',
      /^🐾 u\/alice cleared the board in 0:0\d · \d+ pts · #1 of 1$/,
    )
  } finally {
    reddit.submitComment = real
  }
})
