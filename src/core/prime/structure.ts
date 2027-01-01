import type { Candle } from '../events'

/** Candles needed on each side of a high or low. It counts only after the ones on its right have closed. */
export const WING = 3
const ATR = 14
/** A three-candle gap smaller than this share of the average range is noise. */
const MIN_GAP = 0.2
/** A displacement candle has a body of at least one average range. */
const PUSH = 1
/** How far back from a break of structure the displacement candle may be. */
const LEG = 10
const ZONE_LIFE = 200

export type Side = 1 | -1
export type Trend = 'up' | 'down' | 'range'

export interface Pivot { kind: 'high' | 'low'; price: number; time: number; known: number; index: number; broken: boolean }

export interface Zone {
  id: string
  kind: 'FVG' | 'OB'
  side: Side
  top: number
  bottom: number
  /** Length of the candles it was found on. */
  tf: number
  from: number
  /** Close of the candle that completed it. It did not exist before then. */
  known: number
  /** Share already traded through, from the near edge. */
  fill: number
  touches: number
  state: 'fresh' | 'tested' | 'filled' | 'broken' | 'expired'
}

export interface Break { side: Side; kind: 'BOS' | 'CHoCH'; price: number; time: number; known: number }

/** One timeframe, fed with finished candles in order. Everything it knows comes from candles already closed. */
export class Structure {
  readonly tf: number
  readonly bars: Candle[] = []
  atr = NaN
  readonly highs: Pivot[] = []
  readonly lows: Pivot[] = []
  trend: Trend = 'range'
  readonly breaks: Break[] = []
  /** Found on the newest candle. */
  fresh: Zone[] = []
  private ranges: number[] = []
  /** Candles since the last hole in the data. */
  private run = 0

  constructor(tf: number) {
    this.tf = tf
  }

  push(c: Candle): void {
    const { bars, tf } = this
    const prev = bars.at(-1)
    const joined = Boolean(prev && prev.time + tf === c.time)
    this.fresh = []
    this.run = joined ? this.run + 1 : 1
    if (!joined) this.ranges = []
    const before = this.atr
    this.ranges.push(joined ? Math.max(c.high - c.low, Math.abs(c.high - prev!.close), Math.abs(c.low - prev!.close)) : c.high - c.low)
    if (this.ranges.length > ATR) this.ranges.shift()
    this.atr = this.ranges.length === ATR ? this.ranges.reduce((a, b) => a + b, 0) / ATR : NaN
    bars.push(c)
    const known = c.time + tf
    this.pivot(known)
    this.gap(c, before, known)
    this.breaksOf(c, known)
  }

  private pivot(known: number) {
    if (this.run < 2 * WING + 1) return
    const k = this.bars.length - 1 - WING
    const c = this.bars[k]!
    let high = true
    let low = true
    for (let j = k - WING; j <= k + WING; j++) {
      if (j === k) continue
      if (this.bars[j]!.high >= c.high) high = false
      if (this.bars[j]!.low <= c.low) low = false
    }
    const add = (list: Pivot[], kind: 'high' | 'low', price: number) => {
      const after = this.bars.slice(k + 1)
      list.push({ kind, price, time: c.time, known, index: k, broken: after.some((b) => (kind === 'high' ? b.close > price : b.close < price)) })
      if (list.length > 60) list.shift()
    }
    if (high) add(this.highs, 'high', c.high)
    if (low) add(this.lows, 'low', c.low)
    if (!high && !low) return
    const [h1, h2] = this.highs.slice(-2)
    const [l1, l2] = this.lows.slice(-2)
    this.trend = !h2 || !l2 ? 'range' : h2.price > h1!.price && l2.price > l1!.price ? 'up' : h2.price < h1!.price && l2.price < l1!.price ? 'down' : 'range'
  }

  private zone(kind: Zone['kind'], side: Side, top: number, bottom: number, from: number, known: number) {
    this.fresh.push({ id: `${this.tf}:${kind}:${side}:${from}`, kind, side, top, bottom, tf: this.tf, from, known, fill: 0, touches: 0, state: 'fresh' })
  }

  private gap(c: Candle, atr: number, known: number) {
    if (this.run < 3 || !(atr > 0)) return
    const a = this.bars.at(-3)!
    const mid = this.bars.at(-2)!
    if (c.low - a.high >= MIN_GAP * atr) this.zone('FVG', 1, c.low, a.high, mid.time, known)
    if (a.low - c.high >= MIN_GAP * atr) this.zone('FVG', -1, a.low, c.high, mid.time, known)
  }

  private breaksOf(c: Candle, known: number) {
    for (const side of [1, -1] as const) {
      const p = (side > 0 ? this.highs : this.lows).at(-1)
      if (!p || p.broken || (side > 0 ? c.close <= p.price : c.close >= p.price)) continue
      p.broken = true
      const against = side > 0 ? this.trend === 'down' : this.trend === 'up'
      this.breaks.push({ side, kind: against ? 'CHoCH' : 'BOS', price: p.price, time: p.time, known })
      if (this.breaks.length > 60) this.breaks.shift()
      this.block(side, known)
    }
  }

  /** The last candle against the move, before a real displacement that has closed through a confirmed high or low. */
  private block(side: Side, known: number) {
    const n = this.bars.length
    const far = Math.min(LEG, this.run - 1)
    for (let i = n - 1; i >= n - far; i--) {
      const push = this.bars[i]!
      if ((push.close - push.open) * side < PUSH * this.atr) continue
      for (let j = i - 1; j >= Math.max(n - this.run, i - 3); j--) {
        const c = this.bars[j]!
        if ((c.close - c.open) * side >= 0) continue
        // Price has to have left the block, or there is nothing to come back to.
        const last = this.bars[n - 1]!.close
        if (side > 0 ? last > c.high : last < c.low) this.zone('OB', side, c.high, c.low, c.time, known)
        return
      }
      return
    }
  }
}

/** Zones still standing, kept up to date with each new closed candle. */
export class ZoneBook {
  live: Zone[] = []

  update(c: Candle, end: number): void {
    for (const z of this.live) {
      // A zone never meets the candles it was made from.
      if (c.time < z.known) continue
      if (z.side > 0 ? c.close < z.bottom : c.close > z.top) {
        z.state = 'broken'
        continue
      }
      const deep = z.side > 0 ? z.top - c.low : c.high - z.bottom
      if (deep >= 0) {
        z.touches++
        z.fill = Math.max(z.fill, Math.min(1, deep / (z.top - z.bottom)))
        z.state = z.kind === 'FVG' && z.fill >= 1 ? 'filled' : 'tested'
      }
      if (z.state !== 'filled' && end - z.known >= ZONE_LIFE * z.tf) z.state = 'expired'
    }
    this.live = this.live.filter((z) => z.state === 'fresh' || z.state === 'tested')
  }

  add(zones: Zone[]): void {
    for (const z of zones) if (!this.live.some((x) => x.id === z.id)) this.live.push(z)
  }
}

export function overlap(a: { top: number; bottom: number }, b: { top: number; bottom: number }): number {
  return Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom)
}
