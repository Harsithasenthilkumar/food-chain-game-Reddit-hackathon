/**
 * Sound effects, all synthesised with Web Audio: no sound files.
 * Browsers only allow audio after the first tap, so the audio context is made then (wake).
 */
type ToneOpts = {
  type?: OscillatorType
  vol?: number
  at?: number
  to?: number | null
  attack?: number
}
type HissOpts = {
  f?: number
  to?: number | null
  q?: number
  vol?: number
  at?: number
  type?: BiquadFilterType
}

const STORE_KEY = 'foodchain-sound'
// major pentatonic steps: every combo note sounds happy
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]

let ctx: AudioContext | null = null
let master: GainNode | null = null
let noise: AudioBuffer | null = null
let on = readSetting()

function readSetting(): boolean {
  try {
    return localStorage.getItem(STORE_KEY) !== 'off'
  } catch {
    return true // storage unavailable: sound stays on
  }
}

export function wake(): void {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume()
    return
  }
  ctx = new AudioContext()
  master = ctx.createGain()
  master.gain.value = 0.32
  master.connect(ctx.destination)
  noise = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate)
  const d = noise.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
}

export const soundOn = (): boolean => on
export function toggleSound(): boolean {
  on = !on
  try {
    localStorage.setItem(STORE_KEY, on ? 'on' : 'off')
  } catch {
    // not saved: the choice lasts for this visit only
  }
  return on
}

/** The audio graph, if sound is on and the browser has let it start. */
function out(): {c: AudioContext; m: GainNode; n: AudioBuffer} | null {
  if (!on || !ctx || !master || !noise || ctx.state !== 'running') return null
  return {c: ctx, m: master, n: noise}
}

// One note: pitch can glide, volume rises fast then fades.
function tone(f: number, dur: number, o: ToneOpts = {}): void {
  const g = out()
  if (!g) return
  const t = g.c.currentTime + (o.at ?? 0)
  const osc = g.c.createOscillator()
  const amp = g.c.createGain()
  osc.type = o.type ?? 'sine'
  osc.frequency.setValueAtTime(f, t)
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur)
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.exponentialRampToValueAtTime(o.vol ?? 0.5, t + (o.attack ?? 0.008))
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(amp).connect(g.m)
  osc.start(t)
  osc.stop(t + dur + 0.02)
}
// A short burst of filtered noise: whooshes, zips and thumps.
function hiss(dur: number, o: HissOpts = {}): void {
  const g = out()
  if (!g) return
  const t = g.c.currentTime + (o.at ?? 0)
  const src = g.c.createBufferSource()
  const fl = g.c.createBiquadFilter()
  const amp = g.c.createGain()
  src.buffer = g.n
  fl.type = o.type ?? 'bandpass'
  fl.Q.value = o.q ?? 1.2
  fl.frequency.setValueAtTime(o.f ?? 1200, t)
  if (o.to) fl.frequency.exponentialRampToValueAtTime(o.to, t + dur)
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.exponentialRampToValueAtTime(o.vol ?? 0.3, t + 0.015)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(fl).connect(amp).connect(g.m)
  src.start(t)
  src.stop(t + dur + 0.02)
}
const note = (base: number, step: number): number =>
  base * 2 ** ((SCALE[Math.min(step, SCALE.length - 1)] ?? 0) / 12)

export const sfx = {
  tap: (): void => tone(880, 0.05, {type: 'triangle', vol: 0.18}),
  swap: (): void => {
    hiss(0.13, {f: 600, to: 2400, vol: 0.16})
    tone(330, 0.09, {type: 'triangle', vol: 0.16, to: 495})
  },
  /** Matches climb the scale as a cascade goes on, like a combo. */
  pop: (combo: number, big: boolean): void => {
    const f = note(523, combo)
    tone(f, 0.16, {type: 'triangle', vol: 0.42, to: f * 1.5})
    tone(f * 2, 0.12, {vol: 0.16, at: 0.02})
    hiss(0.06, {f: 3000, q: 0.8, vol: 0.12})
    if (big)
      tone(f * 1.5, 0.22, {type: 'triangle', vol: 0.3, at: 0.07, to: f * 2})
  },
  star: (): void => {
    for (const [i, f] of [1568, 2093, 2637].entries())
      tone(f, 0.16, {vol: 0.22, at: 0.05 + i * 0.06})
  },
  pounce: (): void => {
    hiss(0.12, {f: 500, to: 2600, vol: 0.2})
    tone(160, 0.12, {type: 'square', vol: 0.16, at: 0.11, to: 70})
    hiss(0.08, {f: 300, vol: 0.3, at: 0.11, type: 'lowpass'})
  },
  rope: (): void => {
    hiss(0.25, {f: 400, to: 4000, q: 4, vol: 0.22})
    tone(300, 0.22, {type: 'sawtooth', vol: 0.07, to: 1200})
  },
  ropeDrop: (): void => {
    tone(392, 0.1, {type: 'triangle', vol: 0.3})
    tone(784, 0.18, {type: 'triangle', vol: 0.3, at: 0.08})
  },
  cage: (): void => {
    tone(2093, 0.25, {vol: 0.18})
    tone(2960, 0.2, {vol: 0.12, at: 0.01})
    tone(1480, 0.3, {vol: 0.1, at: 0.03})
  },
  bad: (): void => tone(220, 0.16, {vol: 0.3, to: 150}),
  tick: (): void => tone(660, 0.09, {type: 'triangle', vol: 0.25}),
  go: (): void => {
    tone(784, 0.12, {type: 'triangle', vol: 0.3})
    tone(1175, 0.2, {type: 'triangle', vol: 0.3, at: 0.1})
  },
  win: (): void => {
    for (const [i, f] of [523, 659, 784, 1047].entries())
      tone(f, 0.22, {type: 'triangle', vol: 0.35, at: i * 0.11})
    for (const f of [1047, 1319, 1568])
      tone(f, 0.7, {vol: 0.16, at: 0.46, attack: 0.03})
  },
  lose: (): void => {
    for (const [i, f] of [392, 330, 262].entries())
      tone(f, 0.3, {type: 'triangle', vol: 0.25, at: i * 0.16})
  },
}
