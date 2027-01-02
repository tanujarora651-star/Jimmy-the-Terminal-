import type { Candle } from '../events'

/** One forced order as Binance reported it. `side` is the position that was closed. */
export interface Forced { time: number; price: number; usd: number; side: 'long' | 'short' }
export const TIERS = [10, 25, 50, 100] as const
export type Tier = (typeof TIERS)[number]
/** Share of a position that must stay as margin. The real figure grows with the size of the position. */
const KEEP = 0.004
const BINS = 90

export interface Cluster { price: number; /** 0 to 100, against the strongest one. */ strength: number; away: number }
export interface HeatMap {
  low: number
  high: number
  bins: number
  /** One column for each step, one value from 0 to 1 for each price bin, lowest price first. */
  columns: { time: number; cells: number[] }[]
  above: Cluster[]
  below: Cluster[]
  /** −100 all below the price, +100 all above. */
  magnet: number | null
}

/**
 * Where liquidations may be stacked. This is a model, not exchange data. Whenever reported open interest grew during a
 * step, that growth is taken as new longs and new shorts at the step's average price, split evenly over the leverage
 * tiers. Their liquidation price follows from the leverage. A level is gone once price has reached it. Nobody publishes
 * the real leverage of positions, so strength is only given relative to the strongest level, never in dollars.
 */
export function heatMap(steps: Candle[], oi: { time: number; value: number }[], tier: Tier | 'all', last: number): HeatMap | null {
  if (steps.length < 4 || !(last > 0)) return null
  const size = steps[1]!.time - steps[0]!.time
  const at = new Map(oi.map((p) => [Math.round(p.time / size) * size, p.value]))
  const levels: { price: number; from: number; to: number; weight: number; long: boolean }[] = []
  steps.forEach((c, i) => {
    // Open interest is reported at the start of each step, so growth during this one shows at the next.
    const [a, b] = [at.get(c.time), at.get(c.time + size)]
    if (a == null || b == null || b <= a) return
    const price = (c.high + c.low + c.close) / 3
    for (const x of tier === 'all' ? TIERS : [tier]) for (const long of [true, false]) {
      const liq = price * (long ? 1 - 1 / x + KEEP : 1 + 1 / x - KEEP)
      let to = i + 1
      while (to < steps.length && (long ? steps[to]!.low > liq : steps[to]!.high < liq)) to++
      levels.push({ price: liq, from: i + 1, to, weight: (b - a) / (tier === 'all' ? TIERS.length : 1), long })
    }
  })
  if (!levels.length) return null
  const low = Math.min(last * 0.93, ...steps.map((c) => c.low))
  const high = Math.max(last * 1.07, ...steps.map((c) => c.high))
  const width = (high - low) / BINS
  const grid = steps.map(() => Array<number>(BINS).fill(0))
  const now = Array<number>(BINS).fill(0)
  const bin = (p: number) => Math.floor((p - low) / width)
  for (const l of levels) {
    const b = bin(l.price)
    if (b < 0 || b >= BINS) continue
    for (let i = l.from; i < Math.min(l.to, steps.length); i++) grid[i]![b]! += l.weight
    // Still standing, and price has not passed it since the last step either.
    if (l.to >= steps.length && (l.long ? l.price < last : l.price > last)) now[b]! += l.weight
  }
  const top = Math.max(...grid.flat(), ...now)
  if (!(top > 0)) return null
  const most = Math.max(...now)
  const clusters = now.map((w, b) => ({ w, price: low + (b + 0.5) * width })).filter((x) => x.w > 0)
    .map((x): Cluster => ({ price: x.price, strength: Math.round((100 * x.w) / most), away: (100 * (x.price - last)) / last })).sort((a, b) => b.strength - a.strength)
  const [above, below] = [clusters.filter((c) => c.away > 0), clusters.filter((c) => c.away <= 0)]
  const sum = (x: Cluster[]) => x.reduce((s, c) => s + c.strength, 0)
  const all = sum(above) + sum(below)
  return { low, high, bins: BINS, columns: steps.map((c, i) => ({ time: c.time, cells: grid[i]!.map((w) => w / top) })), above, below, magnet: all ? Math.round((100 * (sum(above) - sum(below))) / all) : null }
}

const DAY = 86_400_000
export const BIG = 100_000
export function sumForced(rows: Forced[], now: number) {
  const day = rows.filter((r) => now - r.time < DAY)
  const usd = (side: Forced['side']) => day.filter((r) => r.side === side).reduce((s, r) => s + r.usd, 0)
  const recent = day.filter((r) => now - r.time < 15 * 60_000 && r.usd >= BIG)
  return { count: day.length, long: usd('long'), short: usd('short'), biggest: day.reduce<Forced | null>((a, r) => (!a || r.usd > a.usd ? r : a), null), recent: recent.length, recentUsd: recent.reduce((s, r) => s + r.usd, 0) }
}

/** What was saved on this device, checked row by row. Older than a day is dropped. */
export function cleanForced(x: unknown, now: number): Record<string, Forced[]> {
  const out: Record<string, Forced[]> = {}
  if (typeof x !== 'object' || x === null) return out
  for (const [sym, rows] of Object.entries(x)) if (/^[A-Z]{5,12}$/.test(sym) && Array.isArray(rows)) {
    out[sym] = rows.filter((r): r is Forced => r && ['long', 'short'].includes(r.side) && [r.time, r.price, r.usd].every((n) => Number.isFinite(n) && n > 0) && now - r.time < DAY && r.time <= now + 60_000).slice(0, 3000)
  }
  return out
}
