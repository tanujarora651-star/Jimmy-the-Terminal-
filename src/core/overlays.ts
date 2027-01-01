import type { Candle } from './events'
import { confirmedSwings, fairValueGaps, volumeProfile } from './levels.ts'
import { atr, ema, lastFinite } from './math.ts'
import { boxesInPlay, type BlackBox } from './blackbox.ts'

export interface ZoneBand {
  kind: 'buy' | 'sell'
  top: number
  bottom: number
  time: number
  label: string
}

export interface GapBand {
  side: 'bull' | 'bear'
  top: number
  bottom: number
  time: number
  fill: 'fresh' | 'partial'
}

export interface KeyLevel {
  price: number
  label: string
  strength: number
  /** Comes from a volume profile, which has a switch of its own in PRIME. */
  volume?: boolean
}

export interface TrendSeg {
  t1: number
  p1: number
  t2: number
  p2: number
  kind: 'support' | 'resistance' | 'channel'
}

export interface PatternHit {
  name: string
  t1: number
  t2: number
  upper1: number
  upper2: number
  lower1: number
  lower2: number
  target: number
}

export interface StructureMark {
  kind: 'BOS' | 'CHoCH'
  time: number
  price: number
  side: 'bull' | 'bear'
}

export interface LiquidityMark {
  kind: 'EQH' | 'EQL' | 'SWEEP'
  time: number
  price: number
  label: string
}

export interface OverlayModel {
  boxes: BlackBox[]
  zones: ZoneBand[]
  gaps: GapBand[]
  levels: KeyLevel[]
  trends: TrendSeg[]
  /** The part of a swing that price may come back to. Only PRIME fills these two. */
  fibs?: { side: 'bull' | 'bear'; top: number; bottom: number; time: number; label: string }[]
  /** One line, and how far above or below it the parallel one runs. */
  channel?: { t1: number; p1: number; t2: number; p2: number; offset: number } | null
  /** Zones that wait for a trade, and the entries of trades that are open. Only PRIME fills these. */
  plans?: { side: 'bull' | 'bear'; top: number; bottom: number; time: number; label: string; open: boolean }[]
  pattern: PatternHit | null
  structure: StructureMark[]
  liquidity: LiquidityMark[]
  ema: { period: number; values: number[] }[]
  vwap: number[]
  profile: { price: number; volume: number }[]
  poc: number
}

function dayKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10)
}

export function detectZones(candles: Candle[]): ZoneBand[] {
  const a = lastFinite(atr(candles, 14)) || 1
  const out: ZoneBand[] = []
  for (let i = 2; i < candles.length - 1; i++) {
    const base = candles[i]!
    const next = candles[i + 1]!
    const bullDisp = next.close > next.open && next.close - next.open > a * 0.8 && next.close > base.high
    const bearDisp = next.close < next.open && next.open - next.close > a * 0.8 && next.close < base.low
    if (bullDisp && base.close < base.open) {
      out.push({ kind: 'buy', top: base.high, bottom: base.low, time: base.time, label: 'BUY ZONE · Strong' })
    }
    if (bearDisp && base.close > base.open) {
      out.push({ kind: 'sell', top: base.high, bottom: base.low, time: base.time, label: 'SELL ZONE · Fresh' })
    }
  }
  return out.slice(-8)
}

export function detectGaps(candles: Candle[]): GapBand[] {
  return fairValueGaps(candles)
    .filter((g) => !g.expired)
    .map((g) => {
      const later = candles.filter((c) => c.time > g.time)
      const partial = later.some((c) => (g.side === 'bull' ? c.low < g.top && c.low > g.bottom : c.high > g.bottom && c.high < g.top))
      return { side: g.side, top: g.top, bottom: g.bottom, time: g.time, fill: partial ? 'partial' : 'fresh' }
    })
}

export function detectLevels(candles: Candle[]): KeyLevel[] {
  if (candles.length < 10) return []
  const a = lastFinite(atr(candles, 14)) || 1
  const swings = confirmedSwings(candles)
  const clusters: KeyLevel[] = []
  for (const s of swings) {
    const hit = clusters.find((c) => Math.abs(c.price - s.price) <= a * 0.25)
    if (hit) {
      hit.price = (hit.price + s.price) / 2
      hit.strength += 1
      hit.label = s.kind === 'high' ? 'Resistance' : 'Support'
    } else clusters.push({ price: s.price, label: s.kind === 'high' ? 'Resistance' : 'Support', strength: 1 })
  }
  const lastDay = dayKey(candles.at(-1)!.time)
  const prev = candles.filter((c) => dayKey(c.time) !== lastDay)
  const session = candles.filter((c) => dayKey(c.time) === lastDay)
  const profile = volumeProfile(candles)
  const extra: KeyLevel[] = [
    { price: profile.poc, label: 'POC', strength: 3 },
    { price: profile.vah, label: 'VAH', strength: 2 },
    { price: profile.val, label: 'VAL', strength: 2 },
  ]
  if (prev.length) {
    extra.push({ price: Math.max(...prev.map((c) => c.high)), label: 'PDH', strength: 3 })
    extra.push({ price: Math.min(...prev.map((c) => c.low)), label: 'PDL', strength: 3 })
  }
  if (session.length) {
    extra.push({ price: Math.max(...session.map((c) => c.high)), label: 'Session High', strength: 2 })
    extra.push({ price: Math.min(...session.map((c) => c.low)), label: 'Session Low', strength: 2 })
  }
  return [...clusters.filter((c) => c.strength >= 2), ...extra]
}

export function detectTrendlines(candles: Candle[]): TrendSeg[] {
  const swings = confirmedSwings(candles)
  const lows = swings.filter((s) => s.kind === 'low').slice(-3)
  const highs = swings.filter((s) => s.kind === 'high').slice(-3)
  const out: TrendSeg[] = []
  if (lows.length >= 2 && lows.at(-1)!.price > lows.at(-2)!.price) {
    out.push({ t1: lows.at(-2)!.time, p1: lows.at(-2)!.price, t2: lows.at(-1)!.time, p2: lows.at(-1)!.price, kind: 'support' })
  }
  if (highs.length >= 2 && highs.at(-1)!.price < highs.at(-2)!.price) {
    out.push({ t1: highs.at(-2)!.time, p1: highs.at(-2)!.price, t2: highs.at(-1)!.time, p2: highs.at(-1)!.price, kind: 'resistance' })
  }
  const support = out.find((t) => t.kind === 'support')
  if (support && highs.length) {
    const width = Math.abs((highs.at(-1)?.price ?? support.p2) - support.p2)
    out.push({ t1: support.t1, p1: support.p1 + width, t2: support.t2, p2: support.p2 + width, kind: 'channel' })
  }
  return out
}

export function detectPattern(candles: Candle[]): PatternHit | null {
  const swings = confirmedSwings(candles)
  const highs = swings.filter((s) => s.kind === 'high').slice(-3)
  const lows = swings.filter((s) => s.kind === 'low').slice(-3)
  if (highs.length < 2 || lows.length < 2 || !candles.length) return null
  const a = lastFinite(atr(candles, 14)) || 1
  const flatHigh = Math.abs(highs.at(-1)!.price - highs.at(-2)!.price) <= a * 0.35
  const flatLow = Math.abs(lows.at(-1)!.price - lows.at(-2)!.price) <= a * 0.35
  const risingLow = lows.at(-1)!.price > lows.at(-2)!.price + a * 0.15
  const fallingHigh = highs.at(-1)!.price < highs.at(-2)!.price - a * 0.15
  const risingHigh = highs.at(-1)!.price > highs.at(-2)!.price + a * 0.15
  const fallingLow = lows.at(-1)!.price < lows.at(-2)!.price - a * 0.15
  const t1 = Math.min(highs.at(-2)!.time, lows.at(-2)!.time)
  const t2 = candles.at(-1)!.time
  const box = {
    t1,
    t2,
    upper1: highs.at(-2)!.price,
    upper2: highs.at(-1)!.price,
    lower1: lows.at(-2)!.price,
    lower2: lows.at(-1)!.price,
  }
  if (highs.length >= 3) {
    const [left, head, right] = highs
    if (head!.price > left!.price + a * 0.4 && head!.price > right!.price + a * 0.4 && Math.abs(left!.price - right!.price) <= a * 0.45) {
      return { name: 'Head & Shoulders', t1: left!.time, t2: right!.time, upper1: left!.price, upper2: right!.price, lower1: lows.at(-1)!.price, lower2: lows.at(-1)!.price, target: lows.at(-1)!.price - (head!.price - lows.at(-1)!.price) }
    }
  }
  if (lows.length >= 3) {
    const [left, head, right] = lows
    if (head!.price < left!.price - a * 0.4 && head!.price < right!.price - a * 0.4 && Math.abs(left!.price - right!.price) <= a * 0.45) {
      return { name: 'Inverse H&S', t1: left!.time, t2: right!.time, upper1: highs.at(-1)!.price, upper2: highs.at(-1)!.price, lower1: left!.price, lower2: right!.price, target: highs.at(-1)!.price + (highs.at(-1)!.price - head!.price) }
    }
  }
  if (flatHigh && risingLow) {
    return { name: 'Ascending Triangle', ...box, target: highs.at(-1)!.price + (highs.at(-1)!.price - lows.at(-1)!.price) }
  }
  if (flatLow && fallingHigh) {
    return { name: 'Descending Triangle', ...box, target: lows.at(-1)!.price - (highs.at(-1)!.price - lows.at(-1)!.price) }
  }
  if (fallingHigh && risingLow) {
    return { name: 'Symmetrical Triangle', ...box, target: candles.at(-1)!.close }
  }
  if (risingHigh && risingLow) {
    const start = highs.at(-2)!.price - lows.at(-2)!.price
    const end = highs.at(-1)!.price - lows.at(-1)!.price
    if (end < start * 0.85) return { name: 'Rising Wedge', ...box, target: lows.at(-1)!.price }
  }
  if (fallingHigh && fallingLow) {
    const start = highs.at(-2)!.price - lows.at(-2)!.price
    const end = highs.at(-1)!.price - lows.at(-1)!.price
    if (end < start * 0.85) return { name: 'Falling Wedge', ...box, target: highs.at(-1)!.price }
  }
  if (candles.length >= 24) {
    const impulse = candles.slice(-24, -10)
    const flag = candles.slice(-10)
    const move = impulse.at(-1)!.close - impulse[0]!.open
    const flagRange = Math.max(...flag.map((c) => c.high)) - Math.min(...flag.map((c) => c.low))
    if (Math.abs(move) > a * 2.2 && flagRange < Math.abs(move) * 0.55) {
      const bull = move > 0
      return {
        name: bull ? 'Bull Flag' : 'Bear Flag',
        t1: flag[0]!.time,
        t2: flag.at(-1)!.time,
        upper1: Math.max(...flag.map((c) => c.high)),
        upper2: flag.at(-1)!.high,
        lower1: Math.min(...flag.map((c) => c.low)),
        lower2: flag.at(-1)!.low,
        target: bull ? flag.at(-1)!.close + Math.abs(move) : flag.at(-1)!.close - Math.abs(move),
      }
    }
  }
  if (highs.length >= 2 && Math.abs(highs.at(-1)!.price - highs.at(-2)!.price) <= a * 0.25 && !risingLow) {
    return { name: 'Double Top', t1: highs.at(-2)!.time, t2: highs.at(-1)!.time, upper1: highs.at(-2)!.price, upper2: highs.at(-1)!.price, lower1: lows.at(-1)!.price, lower2: lows.at(-1)!.price, target: lows.at(-1)!.price }
  }
  if (lows.length >= 2 && Math.abs(lows.at(-1)!.price - lows.at(-2)!.price) <= a * 0.25 && !fallingHigh) {
    return { name: 'Double Bottom', t1: lows.at(-2)!.time, t2: lows.at(-1)!.time, upper1: highs.at(-1)!.price, upper2: highs.at(-1)!.price, lower1: lows.at(-2)!.price, lower2: lows.at(-1)!.price, target: highs.at(-1)!.price }
  }
  return null
}

export function timeframeBias(candles: Candle[]): { bias: 'Bull' | 'Bear' | 'Flat'; score: number } {
  if (candles.length < 30) return { bias: 'Flat', score: 50 }
  const closes = candles.map((c) => c.close)
  const fast = ema(closes, 21).at(-1) ?? closes.at(-1)!
  const slow = ema(closes, 50).at(-1) ?? closes.at(-1)!
  const last = closes.at(-1)!
  const structure = detectStructure(candles).at(-1)
  let score = 50
  score += last > fast ? 12 : -12
  score += fast > slow ? 10 : -10
  if (structure?.side === 'bull') score += 8
  if (structure?.side === 'bear') score -= 8
  score = Math.max(0, Math.min(100, Math.round(score)))
  return { bias: score >= 58 ? 'Bull' : score <= 42 ? 'Bear' : 'Flat', score }
}

export function biasGauge(stances: number[]): number {
  const sum = stances.reduce((s, v) => s + v, 0)
  return Math.max(0, Math.min(100, Math.round(50 + sum * 12.5)))
}

export function detectStructure(candles: Candle[]): StructureMark[] {
  const swings = confirmedSwings(candles)
  const out: StructureMark[] = []
  let bias: 'bull' | 'bear' | null = null
  for (let i = 1; i < swings.length; i++) {
    const prev = swings[i - 1]!
    const cur = swings[i]!
    const after = candles.find((c) => c.time > cur.time)
    if (!after) continue
    if (cur.kind === 'high' && after.close > cur.price) {
      const kind = bias === 'bear' ? 'CHoCH' : 'BOS'
      out.push({ kind, time: after.time, price: cur.price, side: 'bull' })
      bias = 'bull'
    }
    if (cur.kind === 'low' && after.close < cur.price) {
      const kind = bias === 'bull' ? 'CHoCH' : 'BOS'
      out.push({ kind, time: after.time, price: cur.price, side: 'bear' })
      bias = 'bear'
    }
    void prev
  }
  return out.slice(-4)
}

export function detectLiquidity(candles: Candle[]): LiquidityMark[] {
  const swings = confirmedSwings(candles)
  const a = lastFinite(atr(candles, 14)) || 1
  const out: LiquidityMark[] = []
  const highs = swings.filter((s) => s.kind === 'high')
  const lows = swings.filter((s) => s.kind === 'low')
  for (let i = 1; i < highs.length; i++) {
    if (Math.abs(highs[i]!.price - highs[i - 1]!.price) <= a * 0.2) {
      out.push({ kind: 'EQH', time: highs[i]!.time, price: highs[i]!.price, label: 'EQH · BSL' })
    }
  }
  for (let i = 1; i < lows.length; i++) {
    if (Math.abs(lows[i]!.price - lows[i - 1]!.price) <= a * 0.2) {
      out.push({ kind: 'EQL', time: lows[i]!.time, price: lows[i]!.price, label: 'EQL · SSL' })
    }
  }
  for (let i = 2; i < candles.length; i++) {
    const c = candles[i]!
    const prevHigh = Math.max(candles[i - 1]!.high, candles[i - 2]!.high)
    const prevLow = Math.min(candles[i - 1]!.low, candles[i - 2]!.low)
    if (c.high > prevHigh && c.close < prevHigh) out.push({ kind: 'SWEEP', time: c.time, price: c.high, label: 'SWEEP' })
    if (c.low < prevLow && c.close > prevLow) out.push({ kind: 'SWEEP', time: c.time, price: c.low, label: 'SWEEP' })
  }
  return out.slice(-8)
}

export function sessionVwap(candles: Candle[]): number[] {
  let pv = 0
  let vol = 0
  let day = ''
  return candles.map((c) => {
    const key = dayKey(c.time)
    if (key !== day) {
      day = key
      pv = 0
      vol = 0
    }
    const typical = (c.high + c.low + c.close) / 3
    pv += typical * c.volume
    vol += c.volume
    return vol ? pv / vol : c.close
  })
}

export function volumeBins(candles: Candle[], bins = 16): { price: number; volume: number }[] {
  if (!candles.length) return []
  const hi = Math.max(...candles.map((c) => c.high))
  const lo = Math.min(...candles.map((c) => c.low))
  const step = (hi - lo) / bins || 1
  const vol = Array(bins).fill(0) as number[]
  for (const c of candles) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((c.close - lo) / step)))
    vol[idx] += c.volume
  }
  return vol.map((volume, i) => ({ price: lo + (i + 0.5) * step, volume }))
}

export function nearest<T>(items: T[], priceOf: (item: T) => number, price: number, limit: number): T[] {
  return [...items].sort((a, b) => Math.abs(priceOf(a) - price) - Math.abs(priceOf(b) - price)).slice(0, limit)
}

export function buildOverlayModel(candles: Candle[]): OverlayModel {
  const closes = candles.map((c) => c.close)
  const profile = volumeProfile(candles)
  return {
    boxes: boxesInPlay(candles).map((row) => row.box),
    zones: detectZones(candles),
    gaps: detectGaps(candles),
    levels: detectLevels(candles),
    trends: detectTrendlines(candles),
    pattern: detectPattern(candles),
    structure: detectStructure(candles),
    liquidity: detectLiquidity(candles),
    ema: [9, 21, 50, 200].map((period) => ({ period, values: ema(closes, period) })),
    vwap: sessionVwap(candles),
    profile: volumeBins(candles),
    poc: profile.poc,
  }
}
