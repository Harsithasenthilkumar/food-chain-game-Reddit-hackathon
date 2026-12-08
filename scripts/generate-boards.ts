// Builds a pool of daily boards that need strategy.
// Usage: node --experimental-strip-types scripts/generate-boards.ts <size> <diff> <count> [outDir]
// Each kept board: the bot can clear it, random spamming never does, and its difficulty
// (how often the greedy bot clears it) falls in the band for the requested difficulty.
import {mkdirSync, writeFileSync} from 'node:fs'
import {
  type Diff,
  encodeBoard,
  findSolution,
  hashString,
  legalMoves,
  type Move,
  makeBoard,
  makeRng,
  OBSTACLES,
  type Size,
  type State,
  tileCount,
} from '../src/shared/engine.ts'

const BANDS: Record<Diff, [number, number]> = {
  easy: [0.15, 1],
  medium: [0.06, 0.15],
  hard: [0.001, 0.06],
}
const GREEDY_TRIES = 40
const SPAM_TRIES = 20

function spamClears(start: State, rng: () => number): boolean {
  let s = start
  for (;;) {
    const ms = legalMoves(s)
    if (!ms.length) return tileCount(s) === 0
    const pick = ms[Math.floor(rng() * ms.length)]
    if (!pick) throw Error('spam: no move picked')
    s = pick.next
  }
}

const [sizeArg, diffArg, countArg, outDir = 'scripts/out'] =
  process.argv.slice(2)
const size = Number(sizeArg) as Size
const diff = diffArg as Diff
const count = Number(countArg)
if (!OBSTACLES[size]?.[diff] || !(count > 0))
  throw Error(
    'usage: generate-boards.ts <8|9> <easy|medium|hard> <count> [outDir]',
  )
const [cages, traps] = OBSTACLES[size][diff]
const [lo, hi] = BANDS[diff]

type PoolBoard = {rows: string[]; solution: Move[]; greedyRate: number}
const kept: PoolBoard[] = []
const reasons: Record<string, number> = {unsolved: 0, band: 0, spam: 0}
const t0 = Date.now()
for (let i = 0; kept.length < count; i++) {
  const rng = makeRng(hashString(`pool|${size}|${diff}|${i}`))
  const start = makeBoard(size, size, cages, traps, rng)
  let wins = 0
  let best: Move[] | null = null
  for (let t = 0; t < GREEDY_TRIES; t++) {
    const sol = findSolution(start, rng, 1)
    if (sol) {
      wins++
      if (!best || sol.length < best.length) best = sol
    }
  }
  const rate = wins / GREEDY_TRIES
  if (!best) {
    reasons.unsolved = (reasons.unsolved ?? 0) + 1
    continue
  }
  if (rate < lo || rate >= hi) {
    reasons.band = (reasons.band ?? 0) + 1
    continue
  }
  let spammed = false
  for (let t = 0; t < SPAM_TRIES && !spammed; t++)
    spammed = spamClears(start, rng)
  if (spammed) {
    reasons.spam = (reasons.spam ?? 0) + 1
    continue
  }
  kept.push({rows: encodeBoard(start), solution: best, greedyRate: rate})
  console.log(
    `${size}x${size} ${diff}: kept ${kept.length}/${count} (candidate ${i + 1}, bot clears ${Math.round(rate * 100)}%, solution ${best.length} moves)`,
  )
}
mkdirSync(outDir, {recursive: true})
writeFileSync(`${outDir}/pool-${size}-${diff}.json`, JSON.stringify(kept))
console.log(
  `${size}x${size} ${diff}: done in ${Math.round((Date.now() - t0) / 1000)}s; rejected ${JSON.stringify(reasons)}`,
)
