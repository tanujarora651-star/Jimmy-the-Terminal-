import type { Candle } from './events'
import { atr, lastFinite } from './math.ts'

export interface Swing {
  index: number
  time: number
  price: number
  kind: 'high' | 'low'
}

export interface Profile {
  poc: number
  vah: number
  val: number
}

export interface Gap {
  side: 'bull' | 'bear'
  top: number
  bottom: number
  time: number
  expired: boolean
}

export interface Block {
  side: 'bull' | 'bear'
  top: number
  bottom: number
  time: number
  retests: number
  expired: boolean
}

export interface Magnet {
  price: number
  sources: string[]
}

export interface LiqBand {
  leverage: 10 | 25 | 50 | 100
  weight: number
  longLiq: number
  shortLiq: number
  label: 'Estimated'
  active: boolean
}

export function confirmedSwings(candles: Candle[]): Swing[] {
  const swings: Swing[] = []
  for (let i = 3; i < candles.length - 3; i++) {
    const c = candles[i]
    let high = true
    let low = true
    for (let j = i - 3; j <= i + 3; j++) {
      if (j === i) continue
      if (candles[j].high >= c.high) high = false
      if (candles[j].low <= c.low) low = false
    }
    if (high) swings.push({ index: i, time: c.time, price: c.high, kind: 'high' })
    if (low) swings.push({ index: i, time: c.time, price: c.low, kind: 'low' })
  }
  return swings
}

export function volumeProfile(candles: Candle[], bins = 24): Profile {
  if (!candles.length) return { poc: 0, vah: 0, val: 0 }
  const hi = Math.max(...candles.map((c) => c.high))
  const lo = Math.min(...candles.map((c) => c.low))
  const step = (hi - lo) / bins || 1
  const vol = Array(bins).fill(0)
  for (const c of candles) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((c.close - lo) / step)))
    vol[idx] += c.volume
  }
  let pocIdx = 0
  for (let i = 1; i < bins; i++) if (vol[i] > vol[pocIdx]) pocIdx = i
  const total = vol.reduce((s, v) => s + v, 0) || 1
  let covered = vol[pocIdx]
  let left = pocIdx
  let right = pocIdx
  while (covered / total < 0.7 && (left > 0 || right < bins - 1)) {
    const nextL = left > 0 ? vol[left - 1] : -1
    const nextR = right < bins - 1 ? vol[right + 1] : -1
    if (nextR >= nextL) {
      right += 1
      covered += vol[right]
    } else {
      left -= 1
      covered += vol[left]
    }
  }
  return {
    poc: lo + (pocIdx + 0.5) * step,
    vah: lo + (right + 1) * step,
    val: lo + left * step,
  }
}

export function fairValueGaps(candles: Candle[]): Gap[] {
  const gaps: Gap[] = []
  for (let i = 2; i < candles.length; i++) {
    const a = candles[i - 2]
    const c = candles[i]
    if (c.low > a.high) {
      const mid = (c.low + a.high) / 2
      const filled = candles.slice(i + 1).some((k) => k.low <= mid)
      gaps.push({ side: 'bull', top: c.low, bottom: a.high, time: candles[i - 1].time, expired: filled })
    }
    if (c.high < a.low) {
      const mid = (a.low + c.high) / 2
      const filled = candles.slice(i + 1).some((k) => k.high >= mid)
      gaps.push({ side: 'bear', top: a.low, bottom: c.high, time: candles[i - 1].time, expired: filled })
    }
  }
  return gaps.slice(-16)
}

export function orderBlocks(candles: Candle[]): Block[] {
  const blocks: Block[] = []
  for (let i = 3; i < candles.length - 1; i++) {
    const c = candles[i]
    const impulse = candles[i + 1]
    const body = Math.abs(c.close - c.open)
    if (c.close < c.open && impulse.close > impulse.open && impulse.close - impulse.open > body) {
      const retests = candles.slice(i + 2).filter((k) => k.low <= c.high && k.high >= c.low).length
      blocks.push({ side: 'bull', top: c.high, bottom: c.low, time: c.time, retests, expired: retests >= 1 })
    }
    if (c.close > c.open && impulse.close < impulse.open && impulse.open - impulse.close > body) {
      const retests = candles.slice(i + 2).filter((k) => k.high >= c.low && k.low <= c.high).length
      blocks.push({ side: 'bear', top: c.high, bottom: c.low, time: c.time, retests, expired: retests >= 1 })
    }
  }
  return blocks.slice(-12)
}

export function magnetClusters(prices: { price: number; source: string }[], atrValue: number): Magnet[] {
  const sorted = [...prices].sort((a, b) => a.price - b.price)
  const out: Magnet[] = []
  const tol = Math.max(atrValue * 0.15, 1e-8)
  for (const row of sorted) {
    const last = out.at(-1)
    if (last && Math.abs(last.price - row.price) <= tol) {
      last.price = (last.price + row.price) / 2
      if (!last.sources.includes(row.source)) last.sources.push(row.source)
    } else out.push({ price: row.price, sources: [row.source] })
  }
  return out
}

export function estimatedLiquidationLadder(entry: number, tradedThrough: number[]): LiqBand[] {
  const specs: { leverage: 10 | 25 | 50 | 100; weight: number }[] = [
    { leverage: 10, weight: 0.4 },
    { leverage: 25, weight: 0.3 },
    { leverage: 50, weight: 0.2 },
    { leverage: 100, weight: 0.1 },
  ]
  return specs.map((s) => {
    const longLiq = entry * (1 - 1 / s.leverage)
    const shortLiq = entry * (1 + 1 / s.leverage)
    const active = !tradedThrough.some((px) => px <= longLiq || px >= shortLiq)
    return { ...s, longLiq, shortLiq, label: 'Estimated' as const, active }
  })
}

export function buildLevels(candles: Candle[]) {
  const profile = volumeProfile(candles)
  const swings = confirmedSwings(candles)
  const gaps = fairValueGaps(candles)
  const blocks = orderBlocks(candles)
  const a = lastFinite(atr(candles, 14)) || 1
  const magnets = magnetClusters(
    [
      { price: profile.poc, source: 'POC' },
      { price: profile.vah, source: 'VAH' },
      { price: profile.val, source: 'VAL' },
      ...swings.slice(-8).map((s) => ({ price: s.price, source: s.kind === 'high' ? 'swing high' : 'swing low' })),
    ],
    a,
  )
  return { profile, swings, gaps, blocks, magnets, atr: a }
}
