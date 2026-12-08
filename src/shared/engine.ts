// Food Chain game rules. Pure logic shared by the client, the server and the board generator.

export type Animal = 'D' | 'C' | 'R' | 'B'
export type Kind = Animal | 'W' | 'O' // W = trap (joker), O = rope tile
export type Tile = {id: number; a: Kind; s: 'cage' | null}
export type Charges = Record<Animal, number>
export type State = {
  W: number
  H: number
  grid: (Tile | null)[][]
  ch: Charges
  nextId: number
}

export type Move =
  | {type: 'move'; x1: number; y1: number; x2: number; y2: number}
  | {type: 'pounce'; x1: number; y1: number; x2: number; y2: number}
  | {
      type: 'rope'
      rx: number
      ry: number
      x1: number
      y1: number
      x2: number
      y2: number
    }

export type Option = {m: Move; next: State; cleared: number}

export const ANIMALS: readonly Animal[] = ['D', 'C', 'R', 'B']
export const JOKER = 'W'
export const ROPE = 'O'
export const NAME: Record<Kind, string> = {
  D: 'Dog',
  C: 'Cat',
  R: 'Rat',
  B: 'Bird',
  W: 'Trap',
  O: 'Rope',
}
export const PREY: Record<Animal, readonly Animal[]> = {
  D: ['C', 'B'],
  C: ['R', 'B'],
  R: ['D', 'B'],
  B: ['R'],
}
export const RAT_RANGE = 3 // rat reaches every tile within 3 steps (a 7×7 square around it)
export const ROPE_MATCH = 4 // a line of this many or more drops a rope tile
export const SIZES = [8, 9] as const
export type Size = (typeof SIZES)[number]
export const DIFFS = ['easy', 'medium', 'hard'] as const
export type Diff = (typeof DIFFS)[number]
/** [cages, traps] per board size and difficulty (tuned with the balance simulator). */
export const OBSTACLES: Record<
  Size,
  Record<Diff, readonly [number, number]>
> = {
  8: {easy: [0, 3], medium: [2, 2], hard: [4, 1]},
  9: {easy: [0, 4], medium: [2, 3], hard: [6, 1]},
}

// ---------- scoring ----------
// Speed bonus in 30-second steps: 600 in the first 30 s, 60 less for each further 30 s, none from 5:00.
export const TIME_BONUS_MAX = 600
export const TIME_STEP_SECONDS = 30
export const TIME_STEPS = 10 // 10 × 30 s = the bonus runs out at 5:00
export const HINT_COST = 150

export function timeBonusFor(seconds: number): number {
  if (!(seconds >= 0)) throw Error('timeBonusFor: seconds must be 0 or more')
  const stepsLeft = TIME_STEPS - Math.floor(seconds / TIME_STEP_SECONDS)
  return Math.max(0, stepsLeft) * (TIME_BONUS_MAX / TIME_STEPS)
}
export type Score = {
  tilePoints: number
  clearBonus: number
  timeBonus: number
  hintPenalty: number
  total: number
}
export function computeScore(
  totalTiles: number,
  tilesLeft: number,
  seconds: number,
  hints: number,
): Score {
  const tilePoints = (totalTiles - tilesLeft) * 10
  const clearBonus = tilesLeft === 0 ? 500 : 0
  const timeBonus = tilesLeft === 0 ? timeBonusFor(seconds) : 0
  const hintPenalty = hints * HINT_COST
  return {
    tilePoints,
    clearBonus,
    timeBonus,
    hintPenalty,
    total: Math.max(0, tilePoints + clearBonus + timeBonus - hintPenalty),
  }
}
export function speedRating(seconds: number): string {
  if (seconds < 90) return '⚡ Lightning'
  if (seconds < 180) return '🏃 Speedy'
  if (seconds < 300) return '🐾 Steady'
  return '🐢 Slow and sure'
}

// ---------- randomness ----------
export function hashString(str: string): number {
  let h = 1779033703 ^ str.length
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  h ^= h >>> 16
  return h >>> 0
}
export function makeRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------- board access ----------
export function at(s: State, x: number, y: number): Tile | null {
  return s.grid[y]?.[x] ?? null
}
function put(s: State, x: number, y: number, t: Tile | null): void {
  const row = s.grid[y]
  if (!row || x < 0 || x >= s.W)
    throw Error(`put: (${x},${y}) is off the board`)
  row[x] = t
}
const isAnimal = (k: Kind): k is Animal =>
  k === 'D' || k === 'C' || k === 'R' || k === 'B'

export function cloneState(s: State): State {
  return {
    W: s.W,
    H: s.H,
    grid: s.grid.map(r => r.map(t => (t ? {...t} : null))),
    ch: {...s.ch},
    nextId: s.nextId,
  }
}
/** Tiles still to clear. Rope tiles don't count: a board with only ropes left is cleared. */
export function tileCount(s: State): number {
  let n = 0
  for (const r of s.grid) for (const t of r) if (t && t.a !== ROPE) n++
  return n
}
export function ropeTiles(s: State): [number, number][] {
  const out: [number, number][] = []
  for (let y = 0; y < s.H; y++)
    for (let x = 0; x < s.W; x++) if (at(s, x, y)?.a === ROPE) out.push([x, y])
  return out
}
export function gravity(s: State): void {
  for (let x = 0; x < s.W; x++) {
    const col: Tile[] = []
    for (let y = 0; y < s.H; y++) {
      const t = at(s, x, y)
      if (t) col.push(t)
    }
    const pad = s.H - col.length
    for (let y = 0; y < s.H; y++)
      put(s, x, y, y < pad ? null : (col[y - pad] ?? null))
  }
}

// ---------- matching ----------
const fits = (t: Tile | null, a: Animal): boolean =>
  !!t && (t.a === a || t.a === JOKER)
type Cell = {x: number; y: number; t: Tile | null}
type Run = {a: Animal | 'W'; cells: Cell[]}
/** A run is 3+ tiles that are all animal A or traps, with at least one A. Three+ traps in a row also clear. */
function lineRuns(line: Cell[], out: Run[]): void {
  const n = line.length
  for (const A of ANIMALS) {
    let i = 0
    while (i < n) {
      if (!fits(line[i]?.t ?? null, A)) {
        i++
        continue
      }
      let j = i
      let hasA = false
      while (j < n && fits(line[j]?.t ?? null, A)) {
        if (line[j]?.t?.a === A) hasA = true
        j++
      }
      if (j - i >= 3 && hasA) out.push({a: A, cells: line.slice(i, j)})
      i = j
    }
  }
  let i = 0
  while (i < n) {
    if (line[i]?.t?.a !== JOKER) {
      i++
      continue
    }
    let j = i
    while (j < n && line[j]?.t?.a === JOKER) j++
    if (j - i >= 3) out.push({a: JOKER, cells: line.slice(i, j)})
    i = j
  }
}
export function findRuns(s: State): {
  kinds: (Animal | 'W')[]
  marked: Set<number>
  bigRuns: Cell[][]
} {
  const runs: Run[] = []
  for (let y = 0; y < s.H; y++) {
    const line: Cell[] = []
    for (let x = 0; x < s.W; x++) line.push({x, y, t: at(s, x, y)})
    lineRuns(line, runs)
  }
  for (let x = 0; x < s.W; x++) {
    const line: Cell[] = []
    for (let y = 0; y < s.H; y++) line.push({x, y, t: at(s, x, y)})
    lineRuns(line, runs)
  }
  const marked = new Set<number>()
  for (const r of runs) for (const c of r.cells) marked.add(c.y * s.W + c.x)
  return {
    kinds: runs.map(r => r.a),
    marked,
    bigRuns: runs.filter(r => r.cells.length >= ROPE_MATCH).map(r => r.cells),
  }
}
/** One cascade step: clear current runs (no gravity). Returns removed tile ids, or null if nothing matched. */
export function clearStep(s: State): number[] | null {
  const {kinds, marked, bigRuns} = findRuns(s)
  if (!kinds.length) return null
  for (const k of kinds) if (k !== JOKER) s.ch[k]++
  const removed: number[] = []
  for (const idx of marked) {
    const x = idx % s.W
    const y = Math.floor(idx / s.W)
    const t = at(s, x, y)
    if (t) removed.push(t.id)
    put(s, x, y, null)
  }
  // each big run drops a rope tile in its middle (or the nearest free cell of that run)
  for (const cells of bigRuns) {
    const mid = Math.floor(cells.length / 2)
    const order = cells
      .map((c, i) => ({d: Math.abs(i - mid), c}))
      .sort((a, b) => a.d - b.d)
    const spot = order.find(o => !at(s, o.c.x, o.c.y))
    if (spot) put(s, spot.c.x, spot.c.y, {id: s.nextId++, a: ROPE, s: null})
  }
  return removed
}
export function resolveAll(s: State): number {
  let n = 0
  for (;;) {
    const r = clearStep(s)
    if (!r) return n
    n += r.length
    gravity(s)
  }
}

// ---------- powers ----------
export function reach(s: State, x: number, y: number): [number, number][] {
  const t = at(s, x, y)
  if (!t) throw Error('reach: empty cell')
  const cells: [number, number][] = []
  if (t.a === 'D') {
    for (let cx = 0; cx < s.W; cx++)
      for (let cy = 0; cy < s.H; cy++)
        if (at(s, cx, cy)) {
          cells.push([cx, cy])
          break
        }
  } else if (t.a === 'C') {
    for (let cx = 0; cx < s.W; cx++) cells.push([cx, s.H - 1])
  } else if (t.a === 'R') {
    for (
      let cx = Math.max(0, x - RAT_RANGE);
      cx <= Math.min(s.W - 1, x + RAT_RANGE);
      cx++
    )
      for (
        let cy = Math.max(0, y - RAT_RANGE);
        cy <= Math.min(s.H - 1, y + RAT_RANGE);
        cy++
      )
        cells.push([cx, cy])
  } else if (t.a === 'B') {
    for (let cx = 0; cx < s.W; cx++)
      for (let cy = 0; cy < s.H; cy++) cells.push([cx, cy])
  } else {
    throw Error(`reach: ${t.a} has no powers`)
  }
  return cells.filter(([cx, cy]) => !(cx === x && cy === y))
}

/**
 * A rope moves the tile at (x1,y1) to any other cell (x2,y2). If a tile is there, the two swap.
 * The moved tile can't be a rope, and it can't land on the rope being used, which is used up.
 */
export function ropeOk(s: State, m: Move): boolean {
  if (m.type !== 'rope') return false
  const inside = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < s.W && y < s.H
  if (!inside(m.rx, m.ry) || !inside(m.x1, m.y1) || !inside(m.x2, m.y2))
    return false
  const p = at(s, m.x1, m.y1)
  return (
    at(s, m.rx, m.ry)?.a === ROPE &&
    !!p &&
    p.a !== ROPE &&
    !(m.x1 === m.x2 && m.y1 === m.y2) &&
    !(m.x2 === m.rx && m.y2 === m.ry)
  )
}
/** Rope moves that make a match: the only ones the bot and hints try. A player may make any rope move. */
export function ropeMatchMoves(s: State): Move[] {
  const rope = ropeTiles(s)[0] // the bot always uses the first rope tile it finds
  if (!rope) return []
  const out: Move[] = []
  const seen = new Set<number>()
  const N = s.W * s.H
  for (let y1 = 0; y1 < s.H; y1++)
    for (let x1 = 0; x1 < s.W; x1++) {
      const p = at(s, x1, y1)
      if (!p || p.a === ROPE) continue
      for (let y2 = 0; y2 < s.H; y2++)
        for (let x2 = 0; x2 < s.W; x2++) {
          const d = at(s, x2, y2)
          if ((x1 === x2 && y1 === y2) || d?.a === ROPE || d?.a === p.a)
            continue
          if (d) {
            const i = y1 * s.W + x1
            const j = y2 * s.W + x2
            const key = Math.min(i, j) * N + Math.max(i, j)
            if (seen.has(key)) continue // swapping A with B is the same as B with A
            seen.add(key)
            // quick local check before the full simulation
            put(s, x2, y2, p)
            put(s, x1, y1, d)
            const hit = runThrough(s, x2, y2) || runThrough(s, x1, y1)
            put(s, x2, y2, d)
            put(s, x1, y1, p)
            if (!hit) continue
          }
          out.push({type: 'rope', rx: rope[0], ry: rope[1], x1, y1, x2, y2})
        }
    }
  return out
}

/** Apply the player's action only (no cascades). Returns ids removed directly by the action. */
export function applyAction(s: State, m: Move): number[] {
  if (m.type === 'move') {
    for (const [x, y] of [
      [m.x1, m.y1],
      [m.x2, m.y2],
    ] as const) {
      const t = at(s, x, y)
      if (t?.s === 'cage') t.s = null
    }
    const a = at(s, m.x1, m.y1)
    put(s, m.x1, m.y1, at(s, m.x2, m.y2))
    put(s, m.x2, m.y2, a)
    gravity(s)
    return []
  }
  if (m.type === 'rope') {
    const r = at(s, m.rx, m.ry)
    if (!r || !ropeOk(s, m))
      throw Error(`rope: not a legal rope move ${JSON.stringify(m)}`)
    for (const [x, y] of [
      [m.x1, m.y1],
      [m.x2, m.y2],
    ] as const) {
      const t = at(s, x, y)
      if (t?.s === 'cage') t.s = null
    }
    const dest = at(s, m.x2, m.y2)
    put(s, m.x2, m.y2, at(s, m.x1, m.y1))
    put(s, m.x1, m.y1, dest)
    put(s, m.rx, m.ry, null) // the rope is used up
    gravity(s)
    return [r.id]
  }
  const h = at(s, m.x1, m.y1)
  const t = at(s, m.x2, m.y2)
  if (!h || !t || !isAnimal(h.a)) throw Error('pounce: missing hunter or prey')
  s.ch[h.a]--
  put(s, m.x1, m.y1, null)
  put(s, m.x2, m.y2, null)
  gravity(s)
  return [t.id, h.id]
}
export function tryMove(s: State, m: Move): {next: State; cleared: number} {
  const next = cloneState(s)
  applyAction(next, m)
  return {next, cleared: resolveAll(next)}
}

// True if the tile at (x,y) sits in a run of 3+ right now. Jokers are left to the full check.
function runThrough(s: State, x: number, y: number): boolean {
  const t = at(s, x, y)
  if (!t) return false
  if (t.a === JOKER) return true
  if (!isAnimal(t.a)) return false
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
  ] as const) {
    let n = 1
    for (let k = 1; fits(at(s, x + k * dx, y + k * dy), t.a); k++) n++
    for (let k = 1; fits(at(s, x - k * dx, y - k * dy), t.a); k++) n++
    if (n >= 3) return true
  }
  return false
}
/**
 * The useful actions: swaps, slides and rope moves that make a match, and every pounce.
 * A player may also make rope moves that don't match (see ropeOk); the bot only tries ones that match.
 */
export function legalMoves(s: State): Option[] {
  const out: Move[] = ropeMatchMoves(s)
  for (let y = 0; y < s.H; y++)
    for (let x = 0; x < s.W; x++) {
      const t = at(s, x, y)
      if (!t) continue
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
      ] as const) {
        const x2 = x + dx
        const y2 = y + dy
        if (x2 < 0 || x2 >= s.W || y2 >= s.H) continue
        const u = at(s, x2, y2)
        if (!u && dy === 0) out.push({type: 'move', x1: x, y1: y, x2, y2})
        else if (u && u.a !== t.a && dx >= 0)
          out.push({type: 'move', x1: x, y1: y, x2, y2})
      }
      if (!isAnimal(t.a) || t.s === 'cage' || s.ch[t.a] <= 0) continue
      for (const [cx, cy] of reach(s, x, y)) {
        const u = at(s, cx, cy)
        if (u && isAnimal(u.a) && PREY[t.a].includes(u.a) && u.s !== 'cage')
          out.push({type: 'pounce', x1: x, y1: y, x2: cx, y2: cy})
      }
    }
  const res: Option[] = []
  for (const m of out) {
    const {next, cleared} = tryMove(s, m)
    if (m.type === 'pounce' || cleared > 0) res.push({m, next, cleared})
  }
  return res
}
/** Is this exact move legal right now? (Used by the server to check a player's move list.) */
export function isLegal(s: State, m: Move): boolean {
  if (m.type === 'rope') return ropeOk(s, m)
  if (m.type === 'pounce') return legalMoves(s).some(o => sameMove(o.m, m))
  // swaps are listed one way round only; accept either direction
  const a = at(s, m.x1, m.y1)
  const b = at(s, m.x2, m.y2)
  if (!a || Math.abs(m.x1 - m.x2) + Math.abs(m.y1 - m.y2) !== 1) return false
  if (!b && m.y1 !== m.y2) return false
  if (b && b.a === a.a) return false
  return tryMove(s, m).cleared > 0
}
export function sameMove(a: Move, b: Move): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// ---------- boards ----------
/** Fill the board cell by cell so it starts with no ready-made matches. */
export function makeBoard(
  W: number,
  H: number,
  cages: number,
  traps: number,
  rng: () => number,
): State {
  const n = W * H
  let id = 0
  for (let attempt = 0; attempt < 500; attempt++) {
    const s: State = {
      W,
      H,
      grid: Array.from({length: H}, () => Array<Tile | null>(W).fill(null)),
      ch: {D: 0, C: 0, R: 0, B: 0},
      nextId: 0,
    }
    const cells: [number, number][] = []
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cells.push([x, y])
    shuffle(cells, rng)
    for (const [x, y] of cells.slice(0, traps))
      put(s, x, y, {id: id++, a: JOKER, s: null})
    const left: Charges = {D: 0, C: 0, R: 0, B: 0}
    for (let i = 0; i < n - traps; i++) left[ANIMALS[i % 4] as Animal]++
    const makesRun = (x: number, y: number, a: Animal): boolean => {
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
      ] as const)
        for (let off = -2; off <= 0; off++) {
          let ok = true
          for (let k = 0; k < 3 && ok; k++) {
            const cx = x + (off + k) * dx
            const cy = y + (off + k) * dy
            if (cx < 0 || cy < 0 || cx >= W || cy >= H) {
              ok = false
              break
            }
            if (cx === x && cy === y) continue
            ok = fits(at(s, cx, cy), a)
          }
          if (ok) return true
        }
      return false
    }
    let failed = false
    for (let y = 0; y < H && !failed; y++)
      for (let x = 0; x < W && !failed; x++) {
        if (at(s, x, y)) continue
        const options = ANIMALS.filter(a => left[a] > 0 && !makesRun(x, y, a))
        if (!options.length) {
          failed = true
          break
        }
        let r = rng() * options.reduce((sum, a) => sum + left[a], 0)
        let pick = options[0] as Animal
        for (const a of options) {
          if (r < left[a]) {
            pick = a
            break
          }
          r -= left[a]
        }
        put(s, x, y, {id: id++, a: pick, s: null})
        left[pick]--
      }
    if (failed || findRuns(s).kinds.length) continue
    for (const [x, y] of cells
      .filter(([x, y]) => at(s, x, y)?.a !== JOKER)
      .slice(0, cages)) {
      const t = at(s, x, y)
      if (t) t.s = 'cage'
    }
    s.nextId = id
    return s
  }
  throw Error('makeBoard: could not build a board without starting matches')
}
function shuffle<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = arr[i] as T
    arr[i] = arr[j] as T
    arr[j] = tmp
  }
}

/** Compact text form of a starting board: one string per row; D C R B W, lowercase = caged animal. */
export function encodeBoard(s: State): string[] {
  return s.grid.map(r =>
    r
      .map(t => {
        if (!t) throw Error('encodeBoard: starting boards are always full')
        return t.s === 'cage' ? t.a.toLowerCase() : t.a
      })
      .join(''),
  )
}
export function decodeBoard(rows: readonly string[]): State {
  const H = rows.length
  const W = rows[0]?.length ?? 0
  let id = 0
  const grid = rows.map(r =>
    [...r].map((ch): Tile => {
      const up = ch.toUpperCase() as Kind
      if (!['D', 'C', 'R', 'B', 'W'].includes(up))
        throw Error(`decodeBoard: bad tile ${ch}`)
      return {id: id++, a: up, s: ch !== up ? 'cage' : null}
    }),
  )
  if (grid.some(r => r.length !== W))
    throw Error('decodeBoard: rows have different lengths')
  return {W, H, grid, ch: {D: 0, C: 0, R: 0, B: 0}, nextId: id}
}

// ---------- the bot ----------
/** Greedy-with-randomness player, used to check boards can be cleared and to give hints. */
export function botPlayout(
  start: State,
  rng: () => number,
): {left: number; path: Move[]} {
  let s = start
  const path: Move[] = []
  for (;;) {
    const ms = legalMoves(s)
    if (!ms.length) break
    const w = ms.map(
      o => (o.cleared + (o.m.type === 'pounce' ? 1 : 0) + 1) ** 3,
    )
    let r = rng() * w.reduce((a, b) => a + b, 0)
    let k = 0
    while (k < w.length - 1 && r >= (w[k] as number)) {
      r -= w[k] as number
      k++
    }
    const pick = ms[k] as Option
    path.push(pick.m)
    s = pick.next
  }
  return {left: tileCount(s), path}
}
export function findSolution(
  state: State,
  rng: () => number,
  tries: number,
): Move[] | null {
  let best: Move[] | null = null
  for (let t = 0; t < tries; t++) {
    const res = botPlayout(state, rng)
    if (res.left === 0 && (!best || res.path.length < best.length))
      best = res.path
  }
  return best
}
/** Exact position fingerprint, used to recognise positions on a known solution path. */
export function signature(s: State): string {
  return `${s.grid.map(r => r.map(t => (t ? `${t.id}${t.a}${t.s ? 'c' : ''}` : '-')).join(',')).join('|')}#${ANIMALS.map(a => s.ch[a]).join(',')}`
}
/** Map each position along a solution to the move to play from it. */
export function solutionGuide(
  start: State,
  path: readonly Move[],
): Map<string, Move> {
  const guide = new Map<string, Move>()
  const s = cloneState(start)
  for (const m of path) {
    guide.set(signature(s), m)
    applyAction(s, m)
    resolveAll(s)
  }
  if (tileCount(s) !== 0)
    throw Error('solutionGuide: the stored solution does not clear the board')
  return guide
}
/** Replay a player's moves from the start. Throws on the first illegal move. */
export function replay(start: State, moves: readonly Move[]): State {
  const s = cloneState(start)
  for (const [i, m] of moves.entries()) {
    if (!isLegal(s, m)) throw Error(`replay: move ${i + 1} is not legal`)
    applyAction(s, m)
    resolveAll(s)
  }
  return s
}
