import {showShareSheet} from '@devvit/web/client'
import {
  type BoardRef,
  type BoardReq,
  type BoardRsp,
  type CommentReq,
  type CommentRsp,
  dayLabel,
  Endpoint,
  type ErrorRsp,
  type FinishReq,
  type FinishRsp,
  type HintReq,
  type HintRsp,
  type LeaderboardReq,
  type LeaderboardRsp,
  type StartReq,
  type StartRsp,
  type StatsReq,
  type StatsRsp,
} from '../shared/api.ts'
import {
  ANIMALS,
  type Animal,
  applyAction,
  at,
  clearStep,
  cloneState,
  type Diff,
  decodeBoard,
  findRuns,
  gravity,
  JOKER,
  type Kind,
  legalMoves,
  type Move,
  NAME,
  type Option,
  PREY,
  RAT_RANGE,
  ROPE,
  reach,
  resolveAll,
  ropeTiles,
  type Size,
  type State,
  speedRating,
  type Tile,
  tileCount,
  tryMove,
} from '../shared/engine.ts'
import {PRACTICE_BOARDS} from './practice.ts'
import {sfx, soundOn, toggleSound, wake} from './sound.ts'

// ---------- tiny helpers ----------
function $(id: string): HTMLElement {
  const el = document.getElementById(id)
  if (!el) throw Error(`missing #${id}`)
  return el
}
const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))
const fmtTime = (sec: number): string =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`
const art = (a: Kind, cls: string): string =>
  `<svg class="${cls}" viewBox="0 0 100 100"><use href="#a-${a}"/></svg>`

// Purely visual: each tile gets one of four hand-drawn card outlines and a hair of tilt,
// and roughly one tile in eight gets a small doodle, so the board doesn't look stamped out.
const tileHash = (id: number): number => Math.imul(id + 1, 2654435761) >>> 0
function cardArt(t: Tile): string {
  const h = tileHash(t.id)
  const tilt = ((h >>> 3) % 5) - 2
  return `<svg class="card" viewBox="0 0 100 100" style="transform:rotate(${tilt * 0.4}deg)"><use href="#card-${h % 4}"/></svg><i class="grain"></i>`
}
const DECO: Partial<Record<Kind, string>> = {
  D: 'spark',
  R: 'heart',
  B: 'bubbles',
  W: 'spark',
}
function decoArt(t: Tile): string {
  const h = tileHash(t.id)
  const kind = DECO[t.a]
  if (!kind || (h >>> 7) % 8 !== 0) return ''
  const side = (h >>> 11) % 2 ? ' l' : ''
  const turn = ((h >>> 13) % 7) * 5 - 15
  return `<svg class="deco${side}" style="transform:rotate(${turn}deg)"><use href="#deco-${kind}"/></svg>`
}
function store(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value)
    return localStorage.getItem(key)
  } catch {
    return null // storage unavailable: first-time screens may show again
  }
}

async function call<Req, Rsp>(endpoint: Endpoint, body: Req): Promise<Rsp> {
  const rsp = await fetch(endpoint, {
    method: 'POST',
    headers: {Accept: 'application/json', 'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  })
  if (!rsp.ok) {
    const err = (await rsp.json().catch(() => null)) as ErrorRsp | null
    throw Error(err?.error ?? `HTTP ${rsp.status}`)
  }
  return (await rsp.json()) as Rsp
}

// ---------- game state ----------
type XY = {x: number; y: number}
let size: Size = Number(store('foodchain-size')) === 9 ? 9 : 8
let diff: Diff =
  (['easy', 'medium', 'hard'] as const).find(
    d => d === store('foodchain-diff'),
  ) ?? 'medium'
let ref: BoardRef | null = null
let state: State | null = null
let moveLog: Move[] = []
let selected: XY | null = null
let ropeFrom: XY | null = null
let busy = false
let over = false
let cellPx = 50
let cachedMoves: Option[] | null = null
let startTime = 0
let timerId: ReturnType<typeof setInterval> | undefined
let hintsUsed = 0
let roundStarted = false // the clock is running on the current board
let counting = false // "Ready? Go!" is on screen (or waiting for a menu to close)
let loading = false // a board is being fetched
const tileEls = new Map<number, HTMLElement>()
const elapsed = (): number => (Date.now() - startTime) / 1000

function need(): State {
  if (!state) throw Error('no board loaded')
  return state
}
function setMsg(text: string, cls = ''): void {
  if (practice && !practice.speaking) return // the practice board speaks through its bubble
  const m = $('msg')
  m.textContent = text
  m.className = `msg${cls ? ` ${cls}` : ''}`
}

// ---------- drawing ----------
/** Height of everything on the page except the board itself (header, counters, message, padding). */
function chromeHeight(): number {
  const wrap = document.querySelector('.wrap')
  const board = $('board')
  if (!(wrap instanceof HTMLElement)) throw Error('missing .wrap')
  const kids = [...wrap.children].filter(
    e =>
      e instanceof HTMLElement &&
      e.offsetParent !== null &&
      !['absolute', 'fixed'].includes(getComputedStyle(e).position),
  )
  const first = kids[0]
  const last = kids[kids.length - 1]
  if (!first || !last) throw Error('empty .wrap')
  const pad = Number.parseFloat(getComputedStyle(wrap).paddingTop)
  const content =
    last.getBoundingClientRect().bottom - first.getBoundingClientRect().top
  return pad + content - board.getBoundingClientRect().height
}
function layoutBoard(): void {
  const s = need()
  const avail = Math.min(760, window.innerWidth - 20)
  cellPx = Math.floor((avail - 16) / s.W) // 16 = the tray's padding and border
  // Wide but short windows (Reddit's expanded desktop view): shrink the board so the clock,
  // counters and buttons all stay on screen without scrolling.
  const room = window.innerHeight - chromeHeight() - 20
  cellPx = Math.max(24, Math.min(cellPx, Math.floor(room / s.H)))
  document.documentElement.style.setProperty('--cell', `${cellPx}px`)
  document.documentElement.style.setProperty('--cols', String(s.W))
  const b = $('board')
  b.innerHTML = ''
  tileEls.clear()
  b.style.width = `${cellPx * s.W}px`
  b.style.height = `${cellPx * s.H}px`
  for (let y = 0; y < s.H; y++)
    for (let x = 0; x < s.W; x++) {
      const c = document.createElement('div')
      c.className = 'cell'
      c.id = `cell-${x}-${y}`
      c.style.left = `${x * cellPx}px`
      c.style.top = `${y * cellPx}px`
      b.appendChild(c)
    }
}
function render(): void {
  const s = need()
  const b = $('board')
  const seen = new Set<number>()
  const opts = selected ? optionsFor(selected.x, selected.y) : null
  const inReach = reachOf(s)
  const glow = practice?.glow
  for (let y = 0; y < s.H; y++)
    for (let x = 0; x < s.W; x++) {
      const key = `${x},${y}`
      const cell = $(`cell-${x}-${y}`)
      cell.classList.toggle('can-move', !!opts?.moves.has(key))
      cell.classList.toggle('guide', !!glow?.has(key) && !at(s, x, y))
      const t = at(s, x, y)
      if (!t) continue
      seen.add(t.id)
      let el = tileEls.get(t.id)
      if (!el) {
        el = document.createElement('div')
        el.innerHTML = `<div class="face">${cardArt(t)}${art(t.a, 'art')}${decoArt(t)}<svg class="badge" viewBox="0 0 40 40"><use href="#paw"/></svg></div>`
        b.appendChild(el)
        tileEls.set(t.id, el)
      }
      const isSel =
        (selected?.x === x && selected.y === y) ||
        (ropeFrom?.x === x && ropeFrom.y === y)
      el.className = `tile ${t.a}${t.s ? ` ${t.s}` : ''}${isSel ? ' sel' : ''}${opts?.pounces.has(key) ? ' target' : ''}${glow?.has(key) ? ' guide' : ''}${inReach && !inReach.has(key) ? ' far' : ''}`
      el.style.transform = `translate(${x * cellPx}px,${y * cellPx}px)`
    }
  for (const [id, el] of tileEls)
    if (!seen.has(id) && !el.classList.contains('pop')) {
      el.remove()
      tileEls.delete(id)
    }
  ;($('hintBtn') as HTMLButtonElement).disabled = busy || over || !!practice
  ;($('quitBtn') as HTMLButtonElement).disabled = busy || over
  renderCharges()
}
/** While an animal is picked: the cells it can hunt in (plus itself). Everything else fades. */
function reachOf(s: State): Set<string> | null {
  if (!selected || ropeFrom) return null
  const t = at(s, selected.x, selected.y)
  if (!t || t.a === JOKER || t.a === ROPE || t.s === 'cage') return null
  return new Set(
    reach(s, selected.x, selected.y)
      .map(([x, y]) => `${x},${y}`)
      .concat(`${selected.x},${selected.y}`),
  )
}
let shownCharges: Record<Animal, number> | null = null
function renderCharges(): void {
  const s = need()
  const box = $('charges')
  if (!box.children.length)
    box.innerHTML = ANIMALS.map(
      a =>
        `<div class="chip ${a}" id="chip-${a}" title="${NAME[a]} charges">${art(a, 'who')}<svg class="star" viewBox="0 0 24 24" aria-hidden="true"><use href="#star"/></svg><b>0</b></div>`,
    ).join('')
  for (const a of ANIMALS) {
    const c = s.ch[a]
    const chip = $(`chip-${a}`)
    if (chip.lastChild) chip.lastChild.textContent = String(c)
    chip.classList.toggle('zero', c === 0)
    if (shownCharges && c > shownCharges[a]) {
      chip.classList.remove('bump')
      void chip.offsetWidth
      chip.classList.add('bump')
    }
  }
  shownCharges = {...s.ch}
}
function allMoves(): Option[] {
  cachedMoves ??= legalMoves(need())
  return cachedMoves
}
function optionsFor(
  x: number,
  y: number,
): {moves: Set<string>; pounces: Set<string>; ropes: Set<string>} {
  const s = need()
  const moves = new Set<string>()
  const pounces = new Set<string>()
  const ropes = new Set<string>()
  if (ropeFrom) return {moves, pounces, ropes} // a rope can drop a tile anywhere
  for (const {m} of allMoves()) {
    if (m.type === 'pounce' && m.x1 === x && m.y1 === y)
      pounces.add(`${m.x2},${m.y2}`)
    else if (m.type === 'move') {
      if (m.x1 === x && m.y1 === y) moves.add(`${m.x2},${m.y2}`)
      else if (m.x2 === x && m.y2 === y && at(s, m.x1, m.y1) && at(s, x, y))
        moves.add(`${m.x1},${m.y1}`)
    }
  }
  return {moves, pounces, ropes}
}
function popIds(ids: number[]): void {
  for (const id of ids) {
    const el = tileEls.get(id)
    if (!el) continue
    el.classList.add('pop')
    setTimeout(() => {
      el.remove()
      tileEls.delete(id)
    }, 140)
  }
}

// ---------- playing a move ----------
async function play(m: Move): Promise<void> {
  const s = need()
  busy = true
  ropeFrom = null
  const ropesBefore = ropeTiles(s).length - (m.type === 'rope' ? 1 : 0)
  selected = null
  cachedMoves = null
  const cageHit =
    m.type !== 'pounce' &&
    [at(s, m.x1, m.y1), at(s, m.x2, m.y2)].some(t => t?.s === 'cage')
  ;(m.type === 'pounce'
    ? sfx.pounce
    : m.type === 'rope'
      ? sfx.rope
      : sfx.swap)()
  if (cageHit) setTimeout(sfx.cage, 90)
  if (m.type === 'pounce') {
    const hunter = at(s, m.x1, m.y1)
    const el = hunter ? tileEls.get(hunter.id) : undefined
    if (el) {
      el.style.transform = `translate(${m.x2 * cellPx}px,${m.y2 * cellPx}px)`
      el.style.zIndex = '5'
      await sleep(130)
      el.style.zIndex = ''
    }
  }
  popIds(applyAction(s, m))
  if (!practice) moveLog.push(m)
  render()
  await sleep(120)
  for (let combo = 0; ; combo++) {
    const before = {...s.ch}
    const ropesNow = ropeTiles(s).length
    const ids = clearStep(s)
    if (!ids) break
    sfx.pop(combo, ids.length >= 4)
    if (ANIMALS.some(a => s.ch[a] > before[a])) setTimeout(sfx.star, 120)
    if (ropeTiles(s).length > ropesNow) setTimeout(sfx.ropeDrop, 200)
    popIds(ids)
    render()
    await sleep(150)
    gravity(s)
    render()
    await sleep(130)
  }
  busy = false
  cachedMoves = null
  const earned = ropeTiles(s).length - ropesBefore
  if (earned > 0)
    setMsg(
      `Big match! ${earned > 1 ? `${earned} ropes dropped` : 'A rope dropped'} onto the board.`,
      'good',
    )
  else
    setMsg(
      m.type === 'rope'
        ? 'Yoink! Moved with the rope.'
        : m.type === 'pounce'
          ? 'Pounce! Both left the board.'
          : '',
    )
  render()
  if (practice) await practiceStepDone()
  else await checkEnd()
}
async function checkEnd(): Promise<void> {
  const s = need()
  if (tileCount(s) === 0) {
    for (const [x, y] of ropeTiles(s)) {
      const t = at(s, x, y)
      if (t) popIds([t.id])
    }
    sfx.win()
    return finish('Board cleared! 🎉', false)
  }
  // a rope can always still move something, so the board isn't stuck while one is left
  if (!allMoves().length && !ropeTiles(s).length) {
    sfx.lose()
    return finish('No moves left 😿', false)
  }
}

// ---------- finishing ----------
async function finish(title: string, quit: boolean): Promise<void> {
  if (!ref) throw Error('no board loaded')
  over = true
  clearInterval(timerId)
  render()
  showModal(`<h2>${title}</h2><p>Checking your score…</p>`)
  let result: FinishRsp
  try {
    result = await call<FinishReq, FinishRsp>(Endpoint.Finish, {
      ref,
      moves: moveLog,
      quit,
      clientSeconds: elapsed(),
      clientHints: hintsUsed,
    })
  } catch (err) {
    showModal(
      `<h2>Couldn't save your score</h2><p>${err instanceof Error ? err.message : err}</p>${actionsRow()}`,
    )
    wireActions(null)
    return
  }
  await showResult(title, result)
}
function actionsRow(): string {
  return '<div class="row"><button class="btn primary" id="againBtn">Play a bonus board</button></div>'
}
const pct = (part: number, whole: number): string =>
  `${whole ? Math.round((100 * part) / whole) : 0}%`
const facts = (items: [string, string][]): string =>
  `<div class="facts">${items.map(([k, v]) => `<div>${k}<b>${v}</b></div>`).join('')}</div>`

let lastResult: {title: string; r: FinishRsp} | null = null
async function showResult(title: string, r: FinishRsp): Promise<void> {
  if (!ref) throw Error('no board loaded')
  lastResult = {title, r}
  const sc = r.score
  let ranks = ''
  let everyone = ''
  let board = ''
  if (r.ranked) {
    let lb: LeaderboardRsp
    let st: StatsRsp
    try {
      ;[lb, st] = await Promise.all([
        call<LeaderboardReq, LeaderboardRsp>(Endpoint.Leaderboard, {ref}),
        call<StatsReq, StatsRsp>(Endpoint.Stats, {ref}),
      ])
    } catch (err) {
      showModal(
        `<h2>${title}</h2><p>Score saved, but the stats didn't load: ${err instanceof Error ? err.message : err}</p>${actionsRow()}`,
      )
      wireActions(null)
      return
    }
    ranks = r.rank
      ? `<p>${st.beatPct === null ? "You're the first to finish today!" : `You beat <b>${st.beatPct}%</b> of players`}${r.streak ? ` · 🔥 ${r.streak}-day streak` : ''}</p>`
      : ''
    everyone =
      '<h3 class="sec">Everyone today</h3>' +
      facts([
        ['Players', `${st.board.players}`],
        ['Cleared it', pct(st.board.clears, st.board.players)],
        [
          'Avg clear',
          st.board.avgClearSeconds === null
            ? '–'
            : fmtTime(st.board.avgClearSeconds),
        ],
      ])
    board = `<div class="lb"><b>Top players</b>${lb.top
      .slice(0, 5)
      .map(
        e =>
          `<div><span>${e.rank}. ${escapeHtml(e.username)}</span><span>${e.score}</span></div>`,
      )
      .join('')}</div>`
  } else {
    ranks = '<p>Bonus board: just for fun, not on the leaderboard.</p>'
  }
  showModal(
    `<div class="faces">${ANIMALS.map(a => art(a, 'mini')).join('')}</div><h2>${title}</h2>` +
      (r.cleared ? `<p><b>${speedRating(r.seconds)}</b></p>` : '') +
      '<div class="acts">' +
      '<button class="btn" id="shareBtn">📤 Share</button>' +
      (r.ranked
        ? '<button class="btn" id="commentBtn">💬 Comment</button>'
        : '') +
      '<button class="btn" id="againBtn">🎲 Bonus board</button>' +
      '<button class="btn" id="statsBtn2">📊 My stats</button></div>' +
      '<h3 class="sec">Your result</h3>' +
      facts([
        ['Time', fmtTime(r.seconds)],
        ['Cleared', `${r.tilesCleared}/${r.totalTiles}`],
        ['Score', `${sc.total}`],
      ]) +
      ranks +
      everyone +
      `<details><summary>How the score adds up</summary><table><tr><td>Tiles cleared × 10</td><td>${sc.tilePoints}</td></tr><tr><td>Empty board bonus</td><td>${sc.clearBonus}</td></tr>` +
      `<tr><td>Speed bonus</td><td>${sc.timeBonus}</td></tr>` +
      (r.hints
        ? `<tr><td>Hints used (${r.hints} × 150)</td><td>−${sc.hintPenalty}</td></tr>`
        : '') +
      `<tr class="total"><td>Score</td><td>${sc.total}</td></tr></table><p class="small">Speed bonus: 600 under 0:30, then 60 less every 30 seconds, none from 5:00.</p></details>${board}`,
  )
  wireActions(r)
}
function shareText(r: FinishRsp, at: BoardRef): string {
  return `🐾 Food Chain · ${dayLabel(at.day)} · ${at.size}×${at.size} ${at.diff}\n${r.cleared ? 'Cleared' : `${r.totalTiles - r.tilesCleared} tiles left`} in ${fmtTime(r.seconds)} · ${r.score.total} pts${r.rank ? ` · #${r.rank}` : ''} 🐶🐱🐭🐦\nCan you beat me?`
}
function wireActions(r: FinishRsp | null): void {
  $('againBtn').onclick = () => {
    hideModal()
    void loadBoard(true)
  }
  if (!r) return
  $('shareBtn').onclick = () => {
    if (!ref) return
    void showShareSheet({title: 'Food Chain', text: shareText(r, ref)})
  }
  $('statsBtn2').onclick = () => void showStats(true)
  const commentBtn = document.getElementById('commentBtn')
  if (commentBtn instanceof HTMLButtonElement)
    commentBtn.onclick = async () => {
      if (!ref) return
      commentBtn.disabled = true
      commentBtn.textContent = 'Posting…'
      try {
        await call<CommentReq, CommentRsp>(Endpoint.Comment, {ref})
        commentBtn.textContent = '✓ Posted'
      } catch (err) {
        commentBtn.textContent =
          err instanceof Error && /already/.test(err.message)
            ? '✓ Already posted'
            : "Couldn't post"
        if (!(err instanceof Error && /already/.test(err.message)))
          commentBtn.disabled = false
      }
    }
}
async function showStats(fromResult: boolean): Promise<void> {
  if (!ref) throw Error('no board loaded')
  const st = await call<StatsReq, StatsRsp>(Endpoint.Stats, {ref})
  const me = st.me
  showModal(
    '<h2>📊 My stats</h2><p class="small">Daily boards only</p>' +
      facts([
        ['Played', `${me.played}`],
        ['Cleared', pct(me.cleared, me.played)],
        ['Best score', `${me.bestScore}`],
      ]) +
      facts([
        ['Streak', `🔥 ${st.streak}`],
        ['Best streak', `${me.bestStreak}`],
        [
          'Avg clear',
          me.avgClearSeconds === null ? '–' : fmtTime(me.avgClearSeconds),
        ],
      ]) +
      (me.played ? '' : "<p>Finish today's board to start your stats.</p>") +
      `<div class="row"><button class="btn primary" id="statsBack">${fromResult ? 'Back' : 'Close'}</button></div>`,
  )
  $('statsBack').onclick = () => {
    if (fromResult && lastResult)
      void showResult(lastResult.title, lastResult.r)
    else hideModal()
  }
}
const escapeHtml = (t: string): string =>
  t.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
function showModal(html: string): void {
  $('modal').innerHTML = html
  $('overlay').classList.add('show')
}
function hideModal(): void {
  $('overlay').classList.remove('show')
}

// ---------- input ----------
function findMove(
  type: 'pounce',
  x: number,
  y: number,
  tx: number,
  ty: number,
): Move | null {
  return (
    allMoves().find(
      ({m}) =>
        m.type === type &&
        m.x1 === x &&
        m.y1 === y &&
        m.x2 === tx &&
        m.y2 === ty,
    )?.m ?? null
  )
}
/** Tap or swipe from (x,y) to (tx,ty). A swipe is always a plain swap/slide; a tap on a paw mark pounces. */
function attempt(
  x: number,
  y: number,
  tx: number,
  ty: number,
  swipe: boolean,
): boolean {
  const s = need()
  const src = at(s, x, y)
  const dst = at(s, tx, ty)
  if (!src) return false
  if (!swipe) {
    const pounce = findMove('pounce', x, y, tx, ty)
    if (pounce) {
      void play(pounce)
      return true
    }
  }
  if (Math.abs(x - tx) + Math.abs(y - ty) !== 1) return false
  if (!dst && ty !== y)
    return flash(src.id, 'Tiles can only slide sideways into a gap.')
  if (dst && dst.a === src.a)
    return flash(src.id, 'Swapping two of the same tile does nothing.')
  const m: Move = {type: 'move', x1: x, y1: y, x2: tx, y2: ty}
  if (tryMove(s, m).cleared > 0) {
    void play(m)
    return true
  }
  return flash(src.id, "That move doesn't make a match of 3.")
}
function flash(tileId: number, text: string): true {
  sfx.bad()
  setMsg(text, 'bad')
  const el = tileEls.get(tileId)
  if (el) {
    el.classList.add('shake')
    setTimeout(() => el.classList.remove('shake'), 320)
  }
  return true
}
function cellFromEvent(e: PointerEvent): XY | null {
  const s = need()
  const b = $('board')
  const r = b.getBoundingClientRect()
  const x = Math.floor((e.clientX - r.left - b.clientLeft) / cellPx)
  const y = Math.floor((e.clientY - r.top - b.clientTop) / cellPx)
  return x < 0 || y < 0 || x >= s.W || y >= s.H ? null : {x, y}
}
function describeSelection(x: number, y: number): void {
  const s = need()
  const t = at(s, x, y)
  if (!t) return
  if (t.a === JOKER) {
    setMsg(
      'Trap (joker): counts as any animal. Swap it next to two of the same animal.',
    )
    return
  }
  if (t.a === ROPE) return
  const o = optionsFor(x, y)
  let text = `${NAME[t.a]} selected.`
  if (t.s === 'cage') text += " Caged: no powers until it's moved."
  else if (!s.ch[t.a])
    text += ` No ★ yet: match ${NAME[t.a].toLowerCase()}s to earn one.`
  else if (!o.pounces.size) text += ' Has ★, but no prey in its lit area.'
  else text += ' Tap a paw mark to pounce.'
  setMsg(text)
}
let down: {cell: XY | null; px: number; py: number} | null = null
function onPointerDown(e: PointerEvent): void {
  if (busy || over || !state) return
  down = {cell: cellFromEvent(e), px: e.clientX, py: e.clientY}
}
function onPointerUp(e: PointerEvent): void {
  const s = state
  const from = down?.cell
  const start = down
  down = null
  if (busy || over || !s || !start || !from) return
  const dx = e.clientX - start.px
  const dy = e.clientY - start.py
  if (Math.hypot(dx, dy) > cellPx * 0.35 && at(s, from.x, from.y)) {
    const horizontal = Math.abs(dx) > Math.abs(dy)
    const tx = from.x + (horizontal ? Math.sign(dx) : 0)
    const ty = from.y + (horizontal ? 0 : Math.sign(dy))
    if (tx >= 0 && ty >= 0 && tx < s.W && ty < s.H) {
      if (
        practice &&
        !practiceAccept({kind: 'swipe', x: from.x, y: from.y, tx, ty})
      )
        return
      selected = null
      ropeFrom = null
      attempt(from.x, from.y, tx, ty, true)
      if (!busy) render()
    }
    return
  }
  const c = cellFromEvent(e)
  if (!c) return
  if (practice && !practiceAccept({kind: 'tap', x: c.x, y: c.y})) return
  if (ropeFrom) {
    ropeTap(c)
    return
  }
  if (at(s, c.x, c.y)?.a === ROPE) {
    ropeFrom = c
    selected = null
    sfx.tap()
    setMsg(ROPE_PICKED)
    render()
    return
  }
  if (selected) {
    if (selected.x === c.x && selected.y === c.y) {
      selected = null
      setMsg('')
      render()
      return
    }
    if (attempt(selected.x, selected.y, c.x, c.y, false)) {
      if (!busy) render()
      return
    }
  }
  if (at(s, c.x, c.y)) {
    selected = c
    sfx.tap()
    describeSelection(c.x, c.y)
  } else selected = null
  render()
}
const ROPE_PICKED = 'Rope picked up! Tap the tile you want to move.'
/** Taps while a rope is picked up: first the tile to move, then where it goes. Tap the rope again to put it down. */
function ropeTap(c: XY): void {
  const s = need()
  const rope = ropeFrom
  if (!rope) return
  const t = at(s, c.x, c.y)
  if (rope.x === c.x && rope.y === c.y) {
    ropeFrom = null
    selected = null
    setMsg('Rope put down.')
  } else if (selected?.x === c.x && selected.y === c.y) {
    selected = null
    setMsg(ROPE_PICKED)
  } else if (selected) {
    void play({
      type: 'rope',
      rx: rope.x,
      ry: rope.y,
      x1: selected.x,
      y1: selected.y,
      x2: c.x,
      y2: c.y,
    })
    return
  } else if (t?.a === ROPE) {
    ropeFrom = c
    setMsg(ROPE_PICKED)
  } else if (t) {
    selected = c
    sfx.tap()
    setMsg(
      `Now tap where this ${NAME[t.a].toLowerCase()} should go. If a tile is there, they swap.`,
    )
  } else {
    setMsg('Tap a tile first, then where it should go.')
    return
  }
  render()
}

// ---------- round flow ----------
function startTimer(): void {
  clearInterval(timerId)
  startTime = Date.now()
  $('time').textContent = '0:00'
  timerId = setInterval(() => {
    if (!practice) $('time').textContent = fmtTime(elapsed())
  }, 500)
}
let roundToken = 0
const menuOpen = (): boolean =>
  ['tut', 'coach', 'settings'].some(id => $(id).classList.contains('show'))
/** Short "Ready? → Go!" before the clock starts, so a new board can be seen first. Waits while a menu is open. */
async function beginRound(): Promise<void> {
  const token = ++roundToken
  busy = true
  counting = true
  roundStarted = false
  clearInterval(timerId)
  $('time').textContent = '0:00'
  render()
  while (menuOpen()) {
    await sleep(150)
    if (token !== roundToken) return
  }
  for (const [word, ms] of [
    ['Ready?', 600],
    ['Go!', 400],
  ] as const) {
    if (token !== roundToken) return
    $('ready').innerHTML = `<span>${word}</span>`
    ;(word === 'Go!' ? sfx.go : sfx.tick)()
    await sleep(ms)
  }
  if (token !== roundToken || !ref) return
  $('ready').innerHTML = ''
  busy = false
  counting = false
  roundStarted = true
  startTimer()
  render()
  call<StartReq, StartRsp>(Endpoint.Start, {ref}).catch(err =>
    setMsg(
      `Couldn't start the clock on the server: ${err instanceof Error ? err.message : err}`,
      'bad',
    ),
  )
}
async function loadBoard(bonus: boolean): Promise<void> {
  if (busy && state) return
  if (practice) endPractice(false)
  busy = true
  loading = true
  over = false
  roundStarted = false
  clearInterval(timerId)
  $('time').textContent = '0:00'
  $('board').style.width = ''
  $('board').style.height = ''
  $('board').innerHTML = '<div class="loading">Fetching your board…</div>'
  setMsg('')
  let rsp: BoardRsp
  try {
    rsp = await call<BoardReq, BoardRsp>(Endpoint.Board, {size, diff, bonus})
  } catch (err) {
    $('board').innerHTML =
      `<div class="loading">Couldn't load a board: ${err instanceof Error ? err.message : err}</div>`
    busy = false
    loading = false
    return
  }
  loading = false
  ref = rsp.ref
  state = decodeBoard(rsp.rows)
  moveLog = []
  selected = null
  ropeFrom = null
  cachedMoves = null
  hintsUsed = 0
  shownCharges = null
  $('charges').innerHTML = ''
  layoutBoard()
  render()
  $('dayTag').textContent = bonus
    ? 'Bonus board'
    : `${dayLabel(rsp.ref.day)} · ${rsp.streak ? `🔥 ${rsp.streak}` : 'daily'}`
  if (rsp.played) {
    over = true
    busy = false
    render()
    setMsg(
      "You've played today's board. Try a bonus board, or come back tomorrow!",
    )
    await showResult("Today's result", rsp.played)
    return
  }
  setMsg('Tap an animal to see its moves.')
  if (!store('foodchain-tutorial-seen')) showTutorial()
  void beginRound()
}

// ---------- hints ----------
async function hint(): Promise<void> {
  if (busy || over || !ref) return
  busy = true
  render()
  setMsg('Thinking…')
  let rsp: HintRsp
  try {
    rsp = await call<HintReq, HintRsp>(Endpoint.Hint, {ref, moves: moveLog})
  } catch (err) {
    busy = false
    render()
    setMsg(`Hint failed: ${err instanceof Error ? err.message : err}`, 'bad')
    return
  }
  busy = false
  const m = rsp.move
  if (!m) {
    render()
    setMsg(
      "The bot couldn't find a way to clear from here. Press Quit to see your score.",
      'bad',
    )
    return
  }
  hintsUsed = ref.bonus ? hintsUsed + 1 : rsp.hints
  selected = {x: m.x1, y: m.y1}
  ropeFrom = m.type === 'rope' ? {x: m.rx, y: m.ry} : null
  render()
  const who = NAME[at(need(), m.x1, m.y1)?.a ?? 'D'].toLowerCase()
  const where = `column ${m.x2 + 1}, row ${m.y2 + 1}`
  if (m.type === 'rope')
    setMsg(
      `Hint: use the rope! It's picked up and this ${who} is chosen: tap ${where} to put it there.`,
      'good',
    )
  else if (m.type === 'pounce')
    setMsg(
      `Hint: pounce with this ${who} on the paw-marked tile at ${where}.`,
      'good',
    )
  else
    setMsg(
      `Hint: swipe this ${who} ${m.x2 > m.x1 ? 'right' : m.x2 < m.x1 ? 'left' : 'down'}.`,
      'good',
    )
}

// ---------- tutorial ----------
const tutTile = (
  a: string,
  x: number,
  y: number,
  cls = '',
  extra = '',
): string =>
  `<div class="mt ${a} ${cls}" style="left:${x}px;top:${y}px">${a === 'E' ? '' : `<svg class="a" viewBox="0 0 100 100"><use href="#a-${a}"/></svg>`}${extra}</div>`
const PAW = '<svg class="b" viewBox="0 0 40 40"><use href="#paw"/></svg>'
const STAR = '<span class="star">★</span>'
const stage = (w: number, h: number, inner: string): string =>
  `<div class="stage" style="width:${w}px;height:${h}px">${inner}</div>`
const arrowSvg = (x: number, y: number, w: number, rot: number): string =>
  `<svg style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:16px;transform:rotate(${rot}deg)" viewBox="0 0 ${w} 16">` +
  `<path d="M2 8 Q${w / 2} 4 ${w - 6} 8 M${w - 12} 3 L${w - 5} 8 L${w - 12} 13" fill="none" stroke="#8f7b72" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" filter="url(#wobble)"/></svg>`
const icon = (a: Animal, big = false): string =>
  `<span class="ci ${a}${big ? ' big' : ''}"><svg viewBox="0 0 100 100"><use href="#a-${a}"/></svg></span>`
function miniGrid(
  on: (x: number, y: number) => boolean,
  me?: [number, number],
): string {
  let h = '<div class="mini-grid">'
  for (let y = 0; y < 9; y++)
    for (let x = 0; x < 9; x++)
      h += `<i${me && me[0] === x && me[1] === y ? ' class="me"' : on(x, y) ? ' class="r"' : ''}></i>`
  return `${h}</div>`
}
const TUTORIAL: {title: string; text: string; art: () => string}[] = [
  {
    title: 'Swipe to match 3',
    text: 'Line up 3 of the same animal. Every match gives that animal a ★.',
    art: () =>
      stage(
        180,
        110,
        tutTile('C', 0, 16, 'anim-pop') +
          tutTile('C', 48, 16, 'anim-pop') +
          tutTile('D', 96, 16, 'anim-swapdown') +
          tutTile('E', 0, 64) +
          tutTile('E', 48, 64) +
          tutTile('C', 96, 64, 'anim-swapuppop') +
          arrowSvg(142, 72, 36, -90) +
          '<span class="plus anim-plus" style="left:48px;top:-10px">+1 ★</span>',
      ),
  },
  {
    title: 'Pounce!',
    text: 'Tap an animal with ★, then tap a paw mark. Hunter and prey both leave.',
    art: () =>
      stage(
        150,
        60,
        tutTile('D', 0, 8, 'ring-s anim-hunter', STAR) +
          tutTile('E', 48, 8) +
          tutTile('C', 96, 8, 'ring-p anim-prey', PAW),
      ),
  },
  {
    title: 'Who hunts who',
    text: '',
    art: () =>
      `<div class="chain">${ANIMALS.map(
        a =>
          `<div class="row">${icon(a, true)}<svg class="arrow" viewBox="0 0 26 14"><path d="M2 7 H20 M15 2 L21 7 L15 12" fill="none" stroke="#8f7b72" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" filter="url(#wobble)"/></svg>${PREY[a].map(p => icon(p)).join('')}</div>`,
      ).join('')}</div>`,
  },
  {
    title: 'Where they can pounce',
    text: 'Each animal reaches different tiles.',
    art: () =>
      `<div class="reach"><div>${icon('D')}${miniGrid((_x, y) => y === 0)}</div><div>${icon('C')}${miniGrid((_x, y) => y === 8)}</div>` +
      `<div>${icon('R')}${miniGrid((x, y) => Math.abs(x - 4) <= RAT_RANGE && Math.abs(y - 4) <= RAT_RANGE, [4, 4])}</div><div>${icon('B')}${miniGrid(() => true, [4, 4])}</div></div>`,
  },
  {
    title: 'Trap = any animal',
    text: '2 cats and a trap make a match.',
    art: () =>
      stage(
        140,
        60,
        tutTile('C', 0, 8, 'anim-pop') +
          tutTile('W', 48, 8, 'anim-pop') +
          tutTile('C', 96, 8, 'anim-pop') +
          '<span class="plus anim-plus" style="left:50px;top:-22px">match!</span>',
      ),
  },
  {
    title: 'Match 4 = rope',
    text: 'Line up 4 or more and a rope drops onto the board.',
    art: () =>
      stage(
        200,
        70,
        tutTile('D', 0, 14, 'anim-pop') +
          tutTile('D', 48, 14, 'anim-pop') +
          tutTile('D', 96, 14, 'anim-pop') +
          tutTile('D', 144, 14, 'anim-pop') +
          tutTile('O', 72, 14, 'anim-drop'),
      ),
  },
  {
    title: 'Use the rope',
    text: 'Tap the rope, then the tile to move, then where it should go. If a tile is there, they swap.',
    art: () =>
      stage(
        250,
        112,
        tutTile('O', 0, 18, 'seq-rope', '<span class="num seq-n1">1</span>') +
          tutTile('C', 58, 18) +
          tutTile(
            'R',
            106,
            18,
            'seq-dest',
            '<span class="num seq-n3">3</span>',
          ) +
          tutTile('C', 154, 18) +
          tutTile(
            'C',
            202,
            18,
            'seq-piece',
            '<span class="num seq-n2">2</span>',
          ) +
          '<span class="cap seq-c1">tap the rope</span><span class="cap seq-c2">tap the tile to move</span>' +
          '<span class="cap seq-c3">tap where it goes</span><span class="cap seq-c4">they swap: 3 cats!</span>',
      ),
  },
  {
    title: 'Cage',
    text: "Caged animals can't pounce or be hunted. Swipe them to break the cage.",
    art: () =>
      stage(
        110,
        60,
        tutTile('C', 8, 8, 'caged anim-uncage') +
          tutTile('E', 56, 8) +
          arrowSvg(14, 54, 34, 0),
      ),
  },
  {
    title: 'Clear the board fast!',
    text: 'Empty every tile. Finish under 5:00 for a speed bonus: the faster, the bigger. Hints cost points.',
    art: () =>
      stage(
        200,
        80,
        tutTile('B', 0, 18, 'anim-pop') +
          tutTile('R', 48, 18, 'anim-pop') +
          tutTile('D', 96, 18, 'anim-pop') +
          tutTile('C', 144, 18, 'anim-pop') +
          '<span class="plus anim-plus" style="left:58px;top:-8px">2000 pts</span>',
      ),
  },
]
let tutStep = 0
function renderTutorial(): void {
  const st = TUTORIAL[tutStep]
  if (!st) throw Error(`no tutorial step ${tutStep}`)
  $('tutArt').innerHTML = st.art()
  $('tutTitle').textContent = st.title
  $('tutText').textContent = st.text
  $('tutDots').innerHTML = TUTORIAL.map(
    (_, i) => `<i${i === tutStep ? ' class="on"' : ''}></i>`,
  ).join('')
  $('tutBack').style.visibility = tutStep ? 'visible' : 'hidden'
  $('tutNext').textContent =
    tutStep === TUTORIAL.length - 1 ? "Let's play!" : 'Next'
}
function showTutorial(): void {
  tutStep = 0
  renderTutorial()
  // the daily clock is the server's: it can't pause, so say so before someone practises mid-game
  $('tutNote').textContent =
    roundStarted && !over && ref && !ref.bonus && !practice
      ? 'Your clock keeps running while you practise.'
      : ''
  $('tut').classList.add('show')
}
function closeTutorial(): void {
  $('tut').classList.remove('show')
  store('foodchain-tutorial-seen', '1')
  if (!store('foodchain-coach-seen')) showCoach()
}

// ---------- first-visit pointer at settings ----------
function placeCoach(): void {
  const g = $('settingsBtn').getBoundingClientRect()
  const cx = g.left + g.width / 2
  const cy = g.top + g.height / 2
  Object.assign($('coachRing').style, {
    left: `${cx - 25}px`,
    top: `${cy - 25}px`,
  })
  Object.assign($('coachHand').style, {
    left: `${Math.min(cx - 16, window.innerWidth - 48)}px`,
    top: `${g.bottom + 6}px`,
  })
  $('coachBubble').style.top = `${g.bottom + 64}px`
}
function showCoach(): void {
  placeCoach()
  $('coach').classList.add('show')
}
function hideCoach(): void {
  if (!$('coach').classList.contains('show')) return
  $('coach').classList.remove('show')
  store('foodchain-coach-seen', '1')
}

// ---------- practice: small scripted boards that walk through every rule ----------
const kindName = (a: Kind): string => NAME[a].toLowerCase()
const plural = (a: Kind): string => `${kindName(a)}s`
const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1)
const REACH_TEXT: Record<Animal, string> = {
  D: 'top tile of every column',
  C: 'anywhere in the bottom row',
  R: `any tile within ${RAT_RANGE} steps`,
  B: 'anywhere on the board',
}
type Act =
  | {kind: 'tap'; x: number; y: number}
  | {kind: 'swipe'; x: number; y: number; tx: number; ty: number}
type Beat = {text: string; chip?: Animal; cell?: [number, number]; ms: number}
type PStep = {m: Move; say: string[]; chip?: (Animal | null)[]; after?: Beat[]}
type Saved = {
  state: State
  ref: BoardRef | null
  moveLog: Move[]
  hintsUsed: number
  over: boolean
  started: boolean
  msg: string
}
let practice: {
  saved: Saved | null
  boardNo: number
  steps: PStep[]
  step: number
  sub: number
  glow: Set<string>
  speaking: boolean
} | null = null
// The first seven moves of every practice board teach these, in this order; the rest finish the board.
const ROLES = [
  'match',
  'pounce',
  'trap',
  'cage',
  'rope4',
  'rope',
  'hunt',
] as const

/** The taps or swipe a move needs, in order. */
function actionsFor(m: Move): Act[] {
  if (m.type === 'move')
    return [{kind: 'swipe', x: m.x1, y: m.y1, tx: m.x2, ty: m.y2}]
  if (m.type === 'pounce')
    return [
      {kind: 'tap', x: m.x1, y: m.y1},
      {kind: 'tap', x: m.x2, y: m.y2},
    ]
  return [
    {kind: 'tap', x: m.rx, y: m.ry},
    {kind: 'tap', x: m.x1, y: m.y1},
    {kind: 'tap', x: m.x2, y: m.y2},
  ]
}
const kindAt = (s: State, x: number, y: number): Kind => {
  const t = at(s, x, y)
  if (!t) throw Error(`practice: no tile at ${x},${y}`)
  return t.a
}
const asAnimal = (k: Kind): Animal => {
  if (!ANIMALS.includes(k as Animal))
    throw Error(`practice: ${k} is not an animal`)
  return k as Animal
}
/** Turn a board's moves into guided steps: what to say before each tap, and what to point at after. */
function practiceSteps(rows: readonly string[], sol: readonly Move[]): PStep[] {
  const s = decodeBoard(rows)
  return sol.map((m, i): PStep => {
    const role = ROLES[i] ?? 'finish'
    const last = i === sol.length - 1
    const first = cloneState(s)
    applyAction(first, m)
    const k = findRuns(first).kinds.find(a => a !== JOKER) ?? 'D' // the animal this move lines up
    const h = m.type === 'pounce' ? asAnimal(kindAt(s, m.x1, m.y1)) : null
    const p = m.type === 'pounce' ? kindAt(s, m.x2, m.y2) : null
    const piece = m.type === 'rope' ? kindAt(s, m.x1, m.y1) : null
    const slide =
      m.type === 'move' && (!at(s, m.x1, m.y1) || !at(s, m.x2, m.y2))
    applyAction(s, m)
    const cleared = resolveAll(s)
    const rope = ropeTiles(s)[0]
    if (role === 'match')
      return {
        m,
        say: [`Swipe to match 3 ${plural(k)}!`],
        after: [{text: `Match = ★ for ${plural(k)}!`, chip: k, ms: 1900}],
      }
    if (role === 'pounce' && h && p)
      return {
        m,
        say: [
          `Use the ★: tap the ${kindName(h)}`,
          `${cap(plural(h))} hunt in the lit area. Tap the ${kindName(p)}!`,
        ],
        chip: [h, null],
        after: [{text: 'Pounce! ★ used', chip: h, ms: 1500}],
      }
    if (role === 'trap')
      return {
        m,
        say: ['Trap = any animal. Swipe!'],
        after: [{text: `${cap(plural(k))} got a ★`, chip: k, ms: 1200}],
      }
    if (role === 'cage')
      return {
        m,
        say: ['Caged! Only a swipe frees it'],
        after: [{text: `Free! ${cap(plural(k))} got a ★`, chip: k, ms: 1200}],
      }
    if (role === 'rope4')
      return {
        m,
        say: [slide ? 'Slide into the gap: match 4!' : 'Swipe to match 4!'],
        after: [
          {text: 'Match 4 = rope!', ...(rope ? {cell: rope} : {}), ms: 1500},
        ],
      }
    if (role === 'rope' && piece)
      return {
        m,
        say: [
          'Tap the rope',
          `Tap the ${kindName(piece)}`,
          'Tap where it goes',
        ],
        after: [{text: 'Swapped!', ms: 900}],
      }
    if (role === 'hunt' && h && p)
      return {
        m,
        say: [
          `Now a ${kindName(h)}: tap it`,
          `Its reach is lit. Tap the ${kindName(p)}!`,
        ],
        chip: [h, null],
        after: [{text: 'Pounce!', ms: 800}],
      }
    if (h && p)
      return {
        m,
        say: [
          `Tap the ${kindName(h)}`,
          last
            ? 'Pounce to clear the board!'
            : `Tap the ${kindName(p)} to pounce!`,
        ],
      }
    if (piece)
      return {
        m,
        say: [
          'Tap the rope',
          `Tap the ${kindName(piece)}`,
          last ? 'Put it there to clear the board!' : 'Tap where it goes',
        ],
      }
    return {
      m,
      say: [
        last
          ? 'Swipe to clear the board!'
          : cleared > 3
            ? 'Swipe and watch the chain!'
            : `Swipe to match 3 ${plural(k)}!`,
      ],
    }
  })
}
/** Which practice board is next: the first one on a first visit, then the others in turn. */
function nextPracticeBoard(): number {
  const i =
    (Number(store('foodchain-practice-next')) || 0) % PRACTICE_BOARDS.length
  store('foodchain-practice-next', String((i + 1) % PRACTICE_BOARDS.length))
  return i
}
function practiceStart(): void {
  if (practice || loading) return
  const boardNo = nextPracticeBoard()
  const board = PRACTICE_BOARDS[boardNo]
  if (!board) throw Error(`no practice board ${boardNo}`)
  roundToken++ // cancels a pending "Ready? Go!"
  $('ready').innerHTML = ''
  const saved: Saved | null = state
    ? {
        state,
        ref,
        moveLog,
        hintsUsed,
        over,
        started: roundStarted,
        msg: $('msg').textContent ?? '',
      }
    : null
  busy = false
  counting = false
  over = false
  selected = null
  ropeFrom = null
  cachedMoves = null
  state = decodeBoard(board.rows)
  practice = {
    saved,
    boardNo,
    steps: practiceSteps(board.rows, board.sol),
    step: 0,
    sub: 0,
    glow: new Set(),
    speaking: false,
  }
  say('')
  practice.speaking = true
  setMsg('')
  practice.speaking = false
  $('time').textContent = 'Practice'
  $('quitBtn').textContent = 'Skip'
  shownCharges = null
  $('charges').innerHTML = ''
  layoutBoard()
  practiceShow()
  render()
}
function currentStep(): PStep {
  const st = practice?.steps[practice.step]
  if (!st) throw Error('practice: no current step')
  return st
}
/** Big instruction on the board itself, on the side away from the lit tiles. */
function say(text: string, cls = ''): void {
  const bub = $('pBubble')
  if (!text) {
    bub.className = 'p-bubble'
    return
  }
  const s = need()
  bub.textContent = text
  bub.className = `p-bubble show${cls ? ` ${cls}` : ''}`
  const rows = [...(practice?.glow ?? [])].map(k => Number(k.split(',')[1]))
  const free = (row: number): boolean =>
    rows.every(r => Math.abs(r - row) > 0.75)
  const pick =
    [
      s.H / 2 - 0.5,
      s.H / 2 + 0.5,
      s.H / 2 - 1.5,
      s.H / 2 + 1.5,
      0.3,
      s.H - 1.3,
    ].find(free) ?? s.H / 2 - 0.5
  const b = $('board')
  const tray = b.parentElement
  bub.style.top = `${(tray?.offsetTop ?? 0) + b.offsetTop + pick * cellPx + cellPx / 2 - bub.offsetHeight / 2}px`
}
/** A second hand pointing up at an animal's ★ counter, with the counter lit up. */
function pointAtChip(a: Animal | null): void {
  const hand = $('pChipHand')
  for (const k of ANIMALS)
    document.getElementById(`chip-${k}`)?.classList.toggle('guide', k === a)
  if (!a) {
    hand.className = 'p-hand chip-hand'
    return
  }
  const r = $(`chip-${a}`).getBoundingClientRect()
  hand.style.left = `${r.left + r.width / 2 - 20}px`
  hand.style.top = `${r.bottom + 2}px`
  hand.className = 'p-hand chip-hand show tap'
}
/** Point at the current step: glow on the tiles, the hand, the instruction, and maybe a ★ counter. */
function practiceShow(): void {
  if (!practice) return
  const st = currentStep()
  const a = actionsFor(st.m)[practice.sub]
  if (!a) throw Error('practice: no current action')
  practice.glow = new Set(
    [`${a.x},${a.y}`].concat(a.kind === 'swipe' ? [`${a.tx},${a.ty}`] : []),
  )
  render() // the glow first, so the bubble can pick its spot
  say(st.say[Math.min(practice.sub, st.say.length - 1)] ?? '')
  pointAtChip(st.chip?.[practice.sub] ?? null)
  const hand = $('pHand')
  const b = $('board')
  const tray = b.parentElement
  hand.style.left = `${(tray?.offsetLeft ?? 0) + b.offsetLeft + (a.x + 0.5) * cellPx - 20}px`
  hand.style.top = `${(tray?.offsetTop ?? 0) + b.offsetTop + (a.y + 0.5) * cellPx - 3}px`
  hand.style.setProperty(
    '--dx',
    `${a.kind === 'swipe' ? (a.tx - a.x) * cellPx : 0}px`,
  )
  hand.style.setProperty(
    '--dy',
    `${a.kind === 'swipe' ? (a.ty - a.y) * cellPx : 0}px`,
  )
  hand.className = `p-hand show ${a.kind}`
}
/** Only the action the hand points at goes through; anything else gets a gentle nudge. */
function practiceAccept(act: Act): boolean {
  if (!practice || busy) return false
  const s = need()
  const st = currentStep()
  const acts = actionsFor(st.m)
  const want = acts[practice.sub]
  if (!want) return false
  const same =
    act.kind === 'tap' && want.kind === 'tap'
      ? act.x === want.x && act.y === want.y
      : act.kind === 'swipe' &&
        want.kind === 'swipe' &&
        ((act.x === want.x &&
          act.y === want.y &&
          act.tx === want.tx &&
          act.ty === want.ty) ||
          (act.x === want.tx &&
            act.y === want.ty &&
            act.tx === want.x &&
            act.ty === want.y &&
            !!at(s, want.tx, want.ty)))
  if (!same) {
    const tappedSwipeTile =
      want.kind === 'swipe' &&
      act.kind === 'tap' &&
      practice.glow.has(`${act.x},${act.y}`)
    const caged = tappedSwipeTile && at(s, act.x, act.y)?.s === 'cage'
    sfx.bad()
    say(
      caged
        ? "Tapping won't open a cage. Swipe it!"
        : tappedSwipeTile
          ? "Swipe it, don't tap!"
          : 'Follow the hand 👆',
      'bad',
    )
    const t = at(s, want.x, want.y)
    const el = t ? tileEls.get(t.id) : undefined
    if (el) {
      el.classList.add('shake')
      setTimeout(() => el.classList.remove('shake'), 320)
    }
    const me = practice
    setTimeout(() => {
      if (practice === me && !busy) practiceShow()
    }, 1300)
    return false
  }
  practice.sub++
  if (practice.sub < acts.length) practiceShow()
  else {
    practice.glow = new Set()
    $('pHand').className = 'p-hand'
    say('')
    pointAtChip(null)
  }
  return true
}
async function practiceStepDone(): Promise<void> {
  const me = practice
  if (!me) return
  const s = need()
  const st = currentStep()
  me.step++
  me.sub = 0
  if (me.step === me.steps.length) {
    for (const [x, y] of ropeTiles(s)) {
      const t = at(s, x, y)
      if (t) popIds([t.id])
    }
    me.glow = new Set()
    sfx.win()
    say('Board cleared! 🎉', 'good')
    busy = true
    await sleep(1100)
    busy = false
    if (practice !== me) return
    say('')
    showModal(
      `<div class="faces">${ANIMALS.map(a => art(a, 'mini')).join('')}</div><h2>You're ready! 🎉</h2>` +
        '<p>Clear every tile. Faster = more points!</p>' +
        `<div class="row"><button class="btn" id="pAgainBtn">Practice again</button><button class="btn primary" id="pDoneBtn">${me.saved?.ref ? 'Back to my board' : "Play today's board"}</button></div>`,
    )
    $('pAgainBtn').onclick = () => {
      hideModal()
      const saved = me.saved
      practice = null
      practiceStart()
      if (practice) (practice as {saved: Saved | null}).saved = saved
    }
    $('pDoneBtn').onclick = () => {
      hideModal()
      endPractice(true)
    }
    return
  }
  if (st.after) {
    busy = true
    for (const beat of st.after) {
      me.glow = new Set(beat.cell ? [`${beat.cell[0]},${beat.cell[1]}`] : [])
      render()
      say(beat.text, 'good')
      pointAtChip(beat.chip ?? null)
      await sleep(beat.ms)
      if (practice !== me) return
    }
    pointAtChip(null)
    busy = false
  }
  practiceShow()
  render()
}
/** Leave the practice board: back to today's board as it was, or load it on a first visit. */
function endPractice(resume: boolean): void {
  const saved = practice?.saved ?? null
  practice = null
  busy = false
  $('pHand').className = 'p-hand'
  say('')
  pointAtChip(null)
  $('quitBtn').textContent = 'Quit'
  shownCharges = null
  $('charges').innerHTML = ''
  if (!resume) return
  if (!store('foodchain-coach-seen')) showCoach()
  if (!saved?.ref) {
    void loadBoard(false)
    return
  }
  state = saved.state
  ref = saved.ref
  moveLog = saved.moveLog
  hintsUsed = saved.hintsUsed
  over = saved.over
  selected = null
  ropeFrom = null
  cachedMoves = null
  layoutBoard()
  setMsg(saved.msg || 'Tap an animal to see its moves.')
  render()
  // the daily clock is kept by the server, so a running round simply carries on
  if (saved.started || over)
    $('time').textContent = over
      ? ($('time').textContent ?? '')
      : fmtTime(elapsed())
  else void beginRound()
}

// ---------- wiring ----------
function markSeg(segId: string, attr: string, value: string): void {
  for (const b of $(segId).querySelectorAll('button'))
    b.classList.toggle('on', b.getAttribute(attr) === value)
}
function init(): void {
  markSeg('sizeSeg', 'data-size', `${size}`)
  markSeg('diffSeg', 'data-diff', diff)
  $('board').addEventListener('pointerdown', onPointerDown)
  $('board').addEventListener('pointerup', onPointerUp)
  $('hintBtn').onclick = () => void hint()
  $('quitBtn').onclick = () => {
    if (busy || over) return
    if (practice) return endPractice(true)
    showModal(
      "<h2>Leave this board?</h2><p>You'll keep the points you've earned so far.</p>" +
        '<div class="row"><button class="btn" id="stayBtn">Keep playing</button><button class="btn primary" id="leaveBtn">Quit</button></div>',
    )
    $('stayBtn').onclick = hideModal
    $('leaveBtn').onclick = () => {
      hideModal()
      void finish('See you next time! 👋', true)
    }
  }
  // Settings: picking a size or difficulty only marks it; Done applies both at once.
  let pickSize: Size = size
  let pickDiff: Diff = diff
  $('sizeSeg').onclick = e => {
    const b = (e.target as HTMLElement).closest('button')
    if (!b) return
    pickSize = b.dataset.size === '9' ? 9 : 8
    sfx.tap()
    markSeg('sizeSeg', 'data-size', `${pickSize}`)
  }
  $('diffSeg').onclick = e => {
    const b = (e.target as HTMLElement).closest('button')
    const d = (['easy', 'medium', 'hard'] as const).find(
      x => x === b?.dataset.diff,
    )
    if (!d) return
    pickDiff = d
    sfx.tap()
    markSeg('diffSeg', 'data-diff', pickDiff)
  }
  $('settingsBtn').onclick = () => {
    pickSize = size
    pickDiff = diff
    markSeg('sizeSeg', 'data-size', `${size}`)
    markSeg('diffSeg', 'data-diff', diff)
    $('settings').classList.add('show')
  }
  $('setClose').onclick = () => {
    $('settings').classList.remove('show')
    if (pickSize === size && pickDiff === diff) return
    if (loading || (busy && !counting && !over)) return // mid-move: keep the board
    roundToken++ // drop a pending "Ready? Go!"
    busy = false
    counting = false
    size = pickSize
    diff = pickDiff
    store('foodchain-size', `${size}`)
    store('foodchain-diff', diff)
    void loadBoard(false)
  }
  $('statsBtn').onclick = () => {
    if (practice || !ref) return
    void showStats(false)
  }
  $('soundBtn').onclick = () => {
    wake()
    toggleSound()
    paintSoundBtn()
    sfx.tap()
  }
  paintSoundBtn()
  document.addEventListener('pointerdown', wake, true)
  $('charges').addEventListener('click', e => {
    const chip = (e.target as HTMLElement).closest('.chip')
    const a = ANIMALS.find(k => chip?.id === `chip-${k}`)
    if (!a || !state || practice) return
    sfx.tap()
    setMsg(
      `${NAME[a]} hunts ${PREY[a].map(plural).join(' & ')} · ${REACH_TEXT[a]}. ★ ${state.ch[a]} to spend.`,
    )
  })
  $('tutPractice').onclick = () => {
    if (loading) return
    $('tut').classList.remove('show')
    store('foodchain-tutorial-seen', '1')
    practiceStart()
  }
  $('howBtn').onclick = showTutorial
  $('tutClose').onclick = closeTutorial
  $('tutNext').onclick = () => {
    if (tutStep === TUTORIAL.length - 1) return closeTutorial()
    tutStep++
    renderTutorial()
  }
  $('tutBack').onclick = () => {
    if (tutStep > 0) {
      tutStep--
      renderTutorial()
    }
  }
  $('coach').addEventListener('pointerdown', hideCoach)
  window.addEventListener('resize', () => {
    if ($('coach').classList.contains('show')) placeCoach()
    if (state && !busy) {
      layoutBoard()
      if (practice) practiceShow()
      render()
    }
  })
  // First visit: learn by playing a practice board, then today's board.
  if (!store('foodchain-tutorial-seen')) {
    store('foodchain-tutorial-seen', '1')
    practiceStart()
  } else void loadBoard(false)
}
function paintSoundBtn(): void {
  const b = $('soundBtn')
  b.classList.toggle('off', !soundOn())
  b.setAttribute('aria-pressed', String(soundOn()))
  b.setAttribute('aria-label', soundOn() ? 'Sound on' : 'Sound off')
}

init()
