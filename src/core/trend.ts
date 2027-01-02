import type { Day } from './legends'

/*
 * The trend meter: how many of 30 well-known daily rules hold Bitcoin at the last closed day. A picture of the trend, not a signal.
 * They are the different ones among the 33 that passed in research/popular, at their usual settings, buys only.
 * The test compares every reading with the research program.
 */
type Row = number[]
const fill = (n: number): Row => new Array<number>(n).fill(NaN)
const sma = (x: Row, n: number) => x.map((_, i) => (i < n - 1 ? NaN : x.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n))
/** Exponential average, started with the mean of the first n known values. */
function rec(x: Row, a: number, n: number): Row {
  const out = fill(x.length)
  const k = x.findIndex(Number.isFinite) + n - 1
  if (k >= x.length || k < n - 1) return out
  let v = 0
  for (let i = k - n + 1; i <= k; i++) v += x[i]! / n
  out[k] = v
  for (let i = k + 1; i < x.length; i++) out[i] = v += a * (x[i]! - v)
  return out
}
const ema = (x: Row, n: number) => rec(x, 2 / (n + 1), n)
const rma = (x: Row, n: number) => rec(x, 1 / n, n)
const roll = (x: Row, n: number, f: (w: Row) => number) => x.map((_, i) => (i < n - 1 ? NaN : f(x.slice(i - n + 1, i + 1))))
const top = (w: Row) => Math.max(...w)
const low = (w: Row) => Math.min(...w)
const lag = (x: Row, k = 1): Row => x.map((_, i) => (i < k ? NaN : x[i - k]!))
const zip = (a: Row, b: Row, f: (x: number, y: number) => number): Row => a.map((x, i) => f(x, b[i]!))
const weighted = (x: Row, n: number) => roll(x, n, (w) => w.reduce((a, v, i) => a + v * (i + 1), 0) / ((n * (n + 1)) / 2))
const sign = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0)
const over = (a: Row, b: Row) => a.map((x, i) => x > b[i]!)

/** Long from `up` until `down`. `out` ends it as well, before the new signal of that day is read. */
function hold(up: boolean[], down: boolean[], out?: boolean[]): boolean[] {
  let s = 0
  return up.map((u, i) => {
    if (out?.[i]) s = 0
    if (u) s = 1
    else if (down[i]) s = -1
    return s > 0
  })
}

/** Name of each rule, and for every day whether it holds Bitcoin at that day's close. */
export function trendRules(days: Day[]): Record<string, boolean[]> {
  const [o, h, l, c] = [days.map((d) => d.open), days.map((d) => d.high), days.map((d) => d.low), days.map((d) => d.close)]
  const n = c.length
  const at = (f: (i: number) => boolean) => c.map((_, i) => f(i))
  const pc = lag(c)
  const tr = at(() => true).map((_, i) => Math.max(h[i]!, i ? pc[i]! : h[i]!) - Math.min(l[i]!, i ? pc[i]! : l[i]!))
  const s20 = sma(c, 20)
  const s200 = sma(c, 200)
  const sd = roll(c, 20, (w) => { const m = w.reduce((a, b) => a + b, 0) / 20; return Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / 20) })
  const atr = (k: number) => rma(tr, k)
  const mid = zip(h, l, (a, b) => (a + b) / 2)
  const turned = (x: Row) => x.map((v, i) => i > 0 && v !== x[i - 1])

  const [a4, a9, a18] = [sma(c, 4), sma(c, 9), sma(c, 18)]
  const hull = weighted(zip(weighted(c, 27), weighted(c, 55), (a, b) => (Number.isFinite(b) ? 2 * a - b : c[0]!)), 7).map((v, i) => (i < 62 ? NaN : v))
  const [jaw, teeth, lips] = [lag(rma(mid, 13), 8), lag(rma(mid, 8), 5), lag(rma(mid, 5), 3)]
  const trix = ema(ema(ema(c, 15), 15), 15)
  const macd = zip(ema(c, 12), ema(c, 26), (a, b) => a - b)
  const signal = ema(macd, 9)
  const up = h.map((x, i) => (i ? x - h[i - 1]! : 0))
  const dn = l.map((x, i) => (i ? l[i - 1]! - x : 0))
  const pdi = zip(rma(zip(up, dn, (a, b) => (a > b && a > 0 ? a : 0)), 14), atr(14), (a, b) => (100 * a) / b)
  const mdi = zip(rma(zip(up, dn, (a, b) => (b > a && b > 0 ? b : 0)), 14), atr(14), (a, b) => (100 * a) / b)
  const adx = rma(zip(pdi, mdi, (a, b) => (100 * Math.abs(a - b)) / (a + b)), 14)
  const vp = sma(h.map((x, i) => Math.abs(x - l[Math.max(i - 1, 0)]!)), 14)
  const vm = sma(l.map((x, i) => Math.abs(x - h[Math.max(i - 1, 0)]!)), 14)
  const typical = c.map((x, i) => (h[i]! + l[i]! + x) / 3)
  const cci = roll(typical, 20, (w) => { const m = w.reduce((a, b) => a + b, 0) / 20; return (w[19]! - m) / ((0.015 * w.reduce((a, b) => a + Math.abs(b - m), 0)) / 20) })
  const momentum = (k: number) => over(c, lag(c, k))

  /** A stop that only follows: Supertrend, UT Bot and the Chandelier differ in where it is measured from. */
  const trail = (mult: number, range: Row, from: Row, back: Row) => {
    let s = 0
    let [U, D] = [NaN, NaN]
    return at((i) => {
      if (!Number.isFinite(range[i]!) || !Number.isFinite(from[i]!)) return false
      const u = back[i]! + mult * range[i]!
      const d = from[i]! - mult * range[i]!
      const U2 = !Number.isFinite(U) || u < U || c[i - 1]! > U ? u : U
      const D2 = !Number.isFinite(D) || d > D || c[i - 1]! < D ? d : D
      if (s >= 0 && Number.isFinite(D) && c[i]! < D2) s = -1
      else if (s <= 0 && Number.isFinite(U) && c[i]! > U2) s = 1
      U = U2
      D = D2
      return s > 0
    })
  }
  const e20 = ema(c, 20)
  const a20 = atr(20)
  const side = (x: Row) => turned(c.map((v, i) => (Number.isFinite(x[i]!) ? sign(v - x[i]!) : 0)))
  const middle = (k: number) => zip(roll(h, k, top), roll(l, k, low), (a, b) => (a + b) / 2)
  const [ten, kij] = [middle(9), middle(26)]
  const [sa, sb] = [lag(zip(ten, kij, (a, b) => (a + b) / 2), 26), lag(middle(52), 26)]
  const cloud = at((i) => c[i]! > sa[i]! && c[i]! > sb[i]!)
  const box = middle(20)
  const x = c.map((v, i) => { const y = v - (box[i]! + s20[i]!) / 2; return Number.isFinite(y) ? y : 0 })
  const lin = roll(x, 20, (w) => w.reduce((a, b) => a + b, 0) / 20 + (9.5 * w.reduce((a, b, i) => a + b * (i - 9.5), 0)) / 665).map((v, i) => (i < 40 ? NaN : v))
  const wide = sma(tr, 20)
  const squeezed = at((i) => 2 * sd[i]! < 1.5 * wide[i]!)
  const fire = at((i) => i > 0 && !squeezed[i] && squeezed[i - 1]!)
  const zero = (v: number) => (Number.isFinite(v) ? v : 0)
  const heikin: Row = [(o[0]! + c[0]!) / 2]
  const ha = c.map((v, i) => (o[i]! + h[i]! + l[i]! + v) / 4)
  for (let i = 1; i < n; i++) heikin[i] = (heikin[i - 1]! + ha[i - 1]!) / 2
  const moves = c.map((v, i) => (i ? v - c[i - 1]! : 0))
  const [gain, loss] = [rma(moves.map((v) => Math.max(v, 0)), 14), rma(moves.map((v) => Math.max(-v, 0)), 14)]
  const [hi10, lo10] = [roll(c, 10, top), roll(c, 10, low)]
  const green = at((i) => c[i]! > o[i]!)
  const three = c.map((_, i) => (i < 2 ? 0 : [0, 1].every((k) => c[i - k]! > c[i - k - 1]!) && [0, 1, 2].every((k) => green[i - k]) ? 1 : [0, 1].every((k) => c[i - k]! < c[i - k - 1]!) && [0, 1, 2].every((k) => !green[i - k]) ? -1 : 0))
  return {
    'EMA 9/21 cross': over(ema(c, 9), ema(c, 21)), 'EMA 20/50 cross': over(e20, ema(c, 50)), 'EMA 12/26 cross': macd.map((v) => v > 0),
    'Triple average 4/9/18': at((i) => a4[i]! > a9[i]! && a9[i]! > a18[i]!), 'Hull average 55': over(hull, lag(hull, 2)), Alligator: at((i) => lips[i]! > teeth[i]! && teeth[i]! > jaw[i]!),
    'TRIX 15': over(trix, lag(trix)), 'MACD cross': over(macd, signal), 'MACD with 200 average': at((i) => macd[i]! > signal[i]! && c[i]! > s200[i]!),
    'ADX and DI': at((i) => adx[i]! > 25 && pdi[i]! > mdi[i]!), 'Aroon 25': over(roll(h, 26, (w) => w.indexOf(top(w))), roll(l, 26, (w) => w.indexOf(low(w)))), 'Vortex 14': over(vp, vm),
    'CCI breakout': hold(cci.map((v) => v > 100), cci.map((v) => v < -100)), 'Momentum 10 bars': momentum(10), 'Momentum 30 bars': momentum(30), 'Momentum 90 bars': momentum(90),
    'UT Bot 10/1': trail(1, atr(10), c, c), 'Chandelier exit 22/3': trail(3, atr(22), roll(h, 22, top), roll(l, 22, low)),
    'Donchian 20': hold(over(c, lag(roll(h, 20, top))), over(lag(roll(l, 20, low)), c)),
    'Bollinger breakout': hold(at((i) => c[i]! > s20[i]! + 2 * sd[i]!), at((i) => c[i]! < s20[i]! - 2 * sd[i]!), side(s20)),
    'Keltner breakout': hold(at((i) => c[i]! > e20[i]! + 2 * a20[i]!), at((i) => c[i]! < e20[i]! - 2 * a20[i]!), side(e20)),
    'Ichimoku cloud': cloud, 'Ichimoku cross and cloud': at((i) => cloud[i]! && ten[i]! > kij[i]!),
    'Squeeze momentum': hold(at((i) => fire[i]! && lin[i]! > 0), at((i) => fire[i]! && lin[i]! < 0), at((i) => zero(sign(lin[i]! - (lin[i - 1] ?? NaN))) !== sign(zero(lin[i]!)))),
    'Heikin Ashi colour': over(ha, heikin), 'RSI over 50': over(gain, loss),
    'MAX 10': at((i) => c[i]! >= hi10[i]!), 'MAX and MIN 10': at((i) => c[i]! >= hi10[i]! || c[i]! <= lo10[i]!),
    'Three soldiers and crows': at((i) => three.slice(Math.max(0, i - 4), i + 1).reduce<number>((a, b) => a + b, 0) > 0),
    'Bull market support band': ((a, b) => at((i) => c[i]! > a[i]! && c[i]! > b[i]!))(sma(c, 140), ema(c, 147)),
  }
}

const DAY = 86_400_000
/** As many days as the averages need to forget where they were started. */
const ENOUGH = 500
export interface Meter { on: string[]; off: string[]; total: number; word: 'UP' | 'MIXED' | 'DOWN'; /** Readings of the last days, the newest last. */ past: number[]; /** Start of the last closed day. */ day: number }

/** Read from closed days only, so a reading never changes after the day is over. */
export function trendMeter(days: Day[], now: number): Meter | null {
  const done = days.filter((d) => d.time + DAY <= now)
  if (done.length < ENOUGH || done.some((d, i) => i > 0 && d.time - done[i - 1]!.time !== DAY)) return null
  const rules = Object.entries(trendRules(done))
  const last = done.length - 1
  const on = rules.filter(([, p]) => p[last]).map(([k]) => k)
  return {
    on, off: rules.filter(([, p]) => !p[last]).map(([k]) => k), total: rules.length, day: done[last]!.time,
    word: on.length >= 20 ? 'UP' : on.length <= 10 ? 'DOWN' : 'MIXED',
    past: Array.from({ length: 30 }, (_, k) => rules.filter(([, p]) => p[last - 29 + k]).length),
  }
}
