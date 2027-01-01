import type { Candle } from '../events'
import { Aggregator, DAY, H4, HOUR, M15, MINUTE, WEEK } from './bars.ts'
import { FIXED, type Idea } from './rules.ts'
import { SessionTracker, type SessionRange } from './sessions.ts'
import { Structure, ZoneBook, overlap, type Side, type Zone } from './structure.ts'

/** A price where stops are likely to rest: a level on the chart, not a measured amount of money. */
export interface Pool {
  id: string
  label: string
  kind: 'high' | 'low'
  price: number
  known: number
  time: number
  breached: number | null
  extreme: number
  /** When it was closed through or swept. */
  used: number | null
}

/** One move from a swing low to a swing high, or the other way, and the part of it that price may come back to. */
export interface Leg { side: Side; tf: number; start: number; end: number; from: number; to: number; top: number; bottom: number }

const ZONE_TFS = [M15, HOUR, H4]
const TFS = [M15, 30 * MINUTE, HOUR, H4, DAY]
/** Equal highs or lows are within this share of an average 1-hour range. */
const EQUAL = 0.1

/**
 * The market as it could be known at the close of each decision candle. Nothing here reads ahead: every level,
 * pivot and zone carries the moment it became known, and larger candles are used only once complete.
 */
export class Market {
  readonly base: number
  readonly tf = new Map<number, Structure>()
  readonly zones = new ZoneBook()
  pools: Pool[] = []
  sessions: SessionRange[] = []
  ema9 = NaN
  ema20 = NaN
  rsi = NaN
  volume20 = NaN
  /** Newest closed decision candle. */
  last: Candle | null = null
  now = 0
  gaps = 0
  private readonly aggs: [Aggregator, Structure][] = []
  private readonly week = new Aggregator(DAY, WEEK)
  private readonly tracker: SessionTracker
  private gain = 0
  private loss = 0
  private seen = 0
  private vols: number[] = []
  /** RSI at recent pivots of the decision candles. */
  private rsis: number[] = []
  lowRsi: { price: number; rsi: number; known: number } | null = null
  highRsi: { price: number; rsi: number; known: number } | null = null

  constructor(base: number) {
    this.base = base
    this.tracker = new SessionTracker(base)
    for (const size of new Set([base, ...TFS])) {
      const s = new Structure(size)
      this.tf.set(size, s)
      if (size !== base) this.aggs.push([new Aggregator(base, size), s])
    }
  }

  get own(): Structure {
    return this.tf.get(this.base)!
  }
  /** Average range of the decision candles. Every distance is measured with it. */
  get atr(): number {
    return this.own.atr
  }
  get dropped(): number {
    return this.aggs.reduce((n, [a]) => n + a.dropped, 0)
  }

  /** Returns the ideas that this closed candle completes. */
  push(c: Candle): Idea[] {
    const end = c.time + this.base
    if (this.last && c.time !== this.last.time + this.base) {
      if (c.time <= this.last.time) throw new Error('Candles must arrive in order')
      this.gaps++
      // Averages restart after a hole instead of bridging it.
      this.seen = 0
      this.vols = []
      this.rsis = []
      this.lowRsi = this.highRsi = null
    }
    const prev = this.seen ? this.last : null
    this.last = c
    this.now = end
    this.averages(c, prev)

    this.zones.update(c, end)
    const found: Zone[] = []
    const own = this.own
    own.push(c)
    this.divergence(own)
    const crossed: { price: number; side: Side; time: number }[] = []
    if (ZONE_TFS.includes(this.base)) found.push(...own.fresh)
    // A 1-hour level is judged on the decision close, before this candle can update the 1-hour structure.
    for (const side of [1, -1] as const) {
      const hour = this.tf.get(HOUR)!
      const p = (side > 0 ? hour.highs : hour.lows).at(-1)
      if (!p || p.broken || this.crossings.has(`${side}:${p.time}`) || !(own.atr > 0)) continue
      if ((c.close - p.price) * side > FIXED.breakout * own.atr) {
        this.crossings.add(`${side}:${p.time}`)
        if (this.crossings.size > 400) this.crossings = new Set([...this.crossings].slice(-200))
        crossed.push({ price: p.price, side, time: p.time })
      }
    }
    const swept = this.sweep(c, end)
    for (const [agg, s] of this.aggs) {
      const done = agg.push(c)
      if (!done) continue
      s.push(done)
      if (ZONE_TFS.includes(s.tf)) found.push(...s.fresh)
      if (s.tf === HOUR) this.equals(s)
      if (s.tf === DAY) {
        this.range('Previous day', done.high, done.low, done.time, end)
        const w = this.week.push(done)
        if (w) this.range('Previous week', w.high, w.low, w.time, end)
      }
    }
    const legs = this.legs(c, end)
    for (const s of this.tracker.push(c)) {
      this.sessions = [...this.sessions.filter((x) => x.id !== s.id), s]
      this.range(`${s.id} session`, s.high, s.low, s.from, s.known)
    }

    // A candle can complete a zone and already close beyond it.
    const good = found.filter((z) => (z.side > 0 ? c.close > z.top : c.close < z.bottom))
    const ideas = this.seen > 30 && own.atr > 0 ? [...this.retests(good, end), ...this.breakouts(crossed, end), ...swept, ...this.boxes(good, end), ...this.fibs(legs, end)] : []
    this.zones.add(found.filter((z) => (z.side > 0 ? c.close >= z.bottom : c.close <= z.top)))
    return ideas
  }
  private crossings = new Set<string>()

  private averages(c: Candle, prev: Candle | null) {
    this.seen++
    if (!prev) {
      this.ema9 = this.ema20 = c.close
      this.gain = this.loss = 0
      this.rsi = NaN
    } else {
      this.ema9 += (c.close - this.ema9) * (2 / 10)
      this.ema20 += (c.close - this.ema20) * (2 / 21)
      const d = c.close - prev.close
      const n = Math.min(14, this.seen - 1)
      this.gain += (Math.max(0, d) - this.gain) / n
      this.loss += (Math.max(0, -d) - this.loss) / n
      this.rsi = this.seen > 15 ? (this.loss ? 100 - 100 / (1 + this.gain / this.loss) : 100) : NaN
    }
    // The volume average leaves the newest candle out, so that candle can be compared with it.
    this.volume20 = this.vols.length === 20 ? this.vols.reduce((a, b) => a + b, 0) / 20 : NaN
    this.vols.push(c.volume)
    if (this.vols.length > 20) this.vols.shift()
    this.rsis.push(this.rsi)
    if (this.rsis.length > 8) this.rsis.shift()
  }

  /** Keeps the RSI that stood at the newest confirmed high and low. */
  private divergence(own: Structure) {
    const at = this.rsis.at(-4)
    const low = own.lows.at(-1)
    const high = own.highs.at(-1)
    if (at == null || !Number.isFinite(at)) return
    if (low?.known === this.now) this.lowRsi = { price: low.price, rsi: at, known: low.known }
    if (high?.known === this.now) this.highRsi = { price: high.price, rsi: at, known: high.known }
  }

  /** The most stretched RSI of the last few candles. */
  rsiNear(side: Side, count: number): number {
    const rows = this.rsis.slice(-count).filter(Number.isFinite)
    return rows.length ? (side > 0 ? Math.min(...rows) : Math.max(...rows)) : NaN
  }

  private range(label: string, high: number, low: number, time: number, known: number) {
    this.pools = this.pools.filter((p) => !p.label.startsWith(label))
    this.pool(`${label} high`, 'high', high, time, known)
    this.pool(`${label} low`, 'low', low, time, known)
  }

  private pool(label: string, kind: Pool['kind'], price: number, time: number, known: number) {
    this.pools.push({ id: `${label}:${time}`, label, kind, price, known, time, breached: null, extreme: price, used: null })
  }

  private equals(hour: Structure) {
    for (const [list, kind, label] of [[hour.highs, 'high', 'Equal highs'], [hour.lows, 'low', 'Equal lows']] as const) {
      const [a, b] = list.slice(-2)
      if (!a || !b || b.known !== this.now || a.broken || b.broken || Math.abs(a.price - b.price) > EQUAL * hour.atr) continue
      this.pools = this.pools.filter((p) => p.label !== label)
      this.pool(label, kind, kind === 'high' ? Math.max(a.price, b.price) : Math.min(a.price, b.price), b.time, this.now)
    }
  }

  /** Price trades through a level and closes back inside within a few candles. */
  private sweep(c: Candle, end: number): Idea[] {
    const out: Idea[] = []
    const { own } = this
    for (const p of this.pools) {
      if (p.used != null || c.time < p.known) continue
      const side: Side = p.kind === 'low' ? 1 : -1
      const beyond = side > 0 ? c.low < p.price : c.high > p.price
      if (beyond) {
        p.breached ??= c.time
        p.extreme = side > 0 ? Math.min(p.extreme, c.low) : Math.max(p.extreme, c.high)
      }
      if (p.breached == null) continue
      const back = (c.close - p.price) * side > 0
      if (!back && (c.time - p.breached) / this.base < FIXED.reclaim) continue
      p.used = end
      const swing = (side > 0 ? own.highs : own.lows).filter((x) => (x.price - c.close) * side > 0).at(-1)
      if (!back || !swing || !(own.atr > 0)) continue
      const other = p.extreme
      out.push({
        id: `C:${side}:${p.id}`, family: 'C', side, top: Math.max(p.price, other), bottom: Math.min(p.price, other), created: end, from: p.breached,
        why: [`${p.label} swept and reclaimed`], parts: [], swept: { extreme: other, swing: swing.price },
      })
    }
    this.pools = this.pools.filter((p) => p.used == null || end - p.used < 2 * DAY)
    return out
  }

  private retests(found: Zone[], end: number): Idea[] {
    return found.filter((z) => z.tf >= HOUR && this.tf.get(HOUR)!.trend === (z.side > 0 ? 'up' : 'down')).map((z) => ({
      id: `A:${z.id}`, family: 'A', side: z.side, top: z.top, bottom: z.bottom, created: end, from: z.from,
      why: [`1H structure is ${z.side > 0 ? 'up' : 'down'}`, `${name(z)} left behind`], parts: [part(z)],
    }))
  }

  private breakouts(crossed: { price: number; side: Side; time: number }[], end: number): Idea[] {
    const half = FIXED.band * this.atr
    return crossed.map((x) => ({
      id: `B:${x.side}:${x.time}`, family: 'B', side: x.side, top: x.price + half, bottom: x.price - half, created: end, from: x.time,
      why: [`Closed ${x.side > 0 ? 'above' : 'below'} a confirmed 1H ${x.side > 0 ? 'high' : 'low'}`], parts: [],
    }))
  }

  /** Black Box: where a new zone overlaps an older one of the same side from another timeframe or of another kind. */
  private boxes(found: Zone[], end: number): Idea[] {
    const out: Idea[] = []
    const close = this.last!.close
    for (const z of found) {
      let best: { top: number; bottom: number; other: Zone } | null = null
      for (const other of this.zones.live) {
        if (other.side !== z.side || (other.tf === z.tf && other.kind === z.kind)) continue
        if (overlap(z, other) < FIXED.minBox * this.atr) continue
        const top = Math.min(z.top, other.top)
        const bottom = Math.max(z.bottom, other.bottom)
        if (z.side > 0 ? close <= top : close >= bottom) continue
        if (!best || (z.side > 0 ? top > best.top : bottom < best.bottom)) best = { top, bottom, other }
      }
      if (best) out.push({
        id: `D:${z.id}|${best.other.id}`, family: 'D', side: z.side, top: best.top, bottom: best.bottom, created: end, from: Math.max(z.from, best.other.from),
        why: [`${name(best.other)} and ${name(z)} overlap`], parts: [part(best.other), part(z)],
      })
    }
    return out
  }

  /** Newest swing of each size and side that has not been closed through or extended. Kept for drawing and for the double zone. */
  readonly swings = new Map<string, Leg>()

  /** The 1-hour and 4-hour swings that this candle confirmed. Ends of swings are wicks, and only closed candles count. */
  private legs(c: Candle, end: number): Leg[] {
    for (const [key, l] of this.swings) {
      const through = l.side > 0 ? c.close < l.bottom : c.close > l.top
      const longer = l.side > 0 ? c.high > l.end : c.low < l.end
      if (through || longer) this.swings.delete(key)
    }
    const out: Leg[] = []
    for (const tf of [HOUR, H4]) {
      const s = this.tf.get(tf)!
      for (const side of [1, -1] as const) {
        const tip = (side > 0 ? s.highs : s.lows).at(-1)
        const from = tip && (side > 0 ? s.lows : s.highs).filter((p) => p.index < tip.index).at(-1)
        if (!tip || !from || tip.known !== end || !(s.atr > 0) || from.time + (tip.index - from.index) * tf !== tip.time) continue
        const bars = s.bars.slice(from.index, tip.index + 1)
        const start = side > 0 ? Math.min(...bars.map((b) => b.low)) : Math.max(...bars.map((b) => b.high))
        // A candle on the way that went further means the tip is not the end of this swing.
        if (bars.some((b) => (side > 0 ? b.high > tip.price : b.low < tip.price))) continue
        const size = Math.abs(tip.price - start)
        if (size < FIXED.minLeg * s.atr) continue
        const [near, far] = FIXED.fib.map((f) => tip.price - side * f * size) as [number, number]
        const leg: Leg = { side, tf, start, end: tip.price, from: from.time, to: tip.time, top: Math.max(near, far), bottom: Math.min(near, far) }
        // Candles after the tip may already have gone past the tip or back to the zone.
        if (side > 0 ? c.close <= leg.top : c.close >= leg.bottom) continue
        this.swings.set(`${tf}:${side}`, leg)
        out.push(leg)
      }
    }
    return out
  }

  /** E: the 0.5 to 0.618 part of a swing. F: where that part of the 1-hour swing overlaps the one of the 4-hour swing. */
  private fibs(legs: Leg[], end: number): Idea[] {
    const out: Idea[] = []
    const lean = this.lean()
    const why = (side: Side) => `The last 4H break was ${side > 0 ? 'up' : 'down'}`
    const piece = (l: Leg) => ({ top: l.top, bottom: l.bottom, from: l.from, kind: 'FIB', tf: l.tf })
    for (const l of legs) {
      if (l.side !== lean) continue
      const leg = { start: l.start, end: l.end }
      const text = (x: Leg) => `0.5–0.618 of the ${tfName(x.tf)} swing`
      out.push({ id: `E:${l.tf}:${l.side}:${l.to}`, family: 'E', side: l.side, top: l.top, bottom: l.bottom, created: end, from: l.to, why: [text(l), why(l.side)], parts: [piece(l)], leg })
      const other = this.swings.get(`${l.tf === HOUR ? H4 : HOUR}:${l.side}`)
      if (!other || overlap(l, other) < FIXED.minBox * this.atr) continue
      const inner = l.tf === HOUR ? l : other
      out.push({
        id: `F:${l.side}:${l.to}|${other.to}`, family: 'F', side: l.side, top: Math.min(l.top, other.top), bottom: Math.max(l.bottom, other.bottom), created: end, from: Math.max(l.to, other.to),
        why: ['0.5–0.618 of the 1H and the 4H swing overlap', why(l.side)], parts: [piece(l), piece(other)], leg: { start: inner.start, end: inner.end },
      })
    }
    return out
  }

  /** Side of the last 4-hour close through a confirmed 4-hour swing. */
  lean(): Side | 0 {
    return this.tf.get(H4)!.breaks.at(-1)?.side ?? 0
  }

  /** Prices that could stop a move on this side, nearest first. */
  opposing(side: Side, from: number): { price: number; label: string }[] {
    const out: { price: number; label: string }[] = []
    for (const tf of [HOUR, H4]) for (const p of side > 0 ? this.tf.get(tf)!.highs : this.tf.get(tf)!.lows) if (!p.broken) out.push({ price: p.price, label: `${tfName(tf)} ${p.kind}` })
    for (const p of this.pools) if (p.used == null && p.kind === (side > 0 ? 'high' : 'low') && !p.label.includes('session')) out.push({ price: p.price, label: p.label })
    for (const z of this.zones.live) if (z.side === -side && z.tf >= HOUR) out.push({ price: side > 0 ? z.bottom : z.top, label: name(z) })
    return out.filter((x) => (x.price - from) * side > 0).sort((a, b) => (a.price - b.price) * side)
  }

  /** 4-hour structure decides; when it is ranging, the 1-hour one does. */
  bias(): Side | 0 {
    const of = (tf: number): Side | 0 => ({ up: 1, down: -1, range: 0 } as const)[this.tf.get(tf)!.trend]
    return of(H4) || of(HOUR)
  }
}

export const tfName = (tf: number) => (tf >= DAY ? `${tf / DAY}D` : tf >= HOUR ? `${tf / HOUR}H` : `${tf / MINUTE}m`)
const name = (z: Zone) => `${tfName(z.tf)} ${z.side > 0 ? 'demand' : 'supply'} ${z.kind === 'OB' ? 'order block' : 'gap'}`
const part = (z: Zone) => ({ top: z.top, bottom: z.bottom, from: z.from, kind: z.kind, tf: z.tf })
