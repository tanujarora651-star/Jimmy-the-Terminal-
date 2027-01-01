import { H4, OnePercent, netOf, rOf, type Bar, type Config, type Setup } from '../../src/core/onePercent.ts'
import type { Series } from './data.ts'

export interface Run {
  setups: Setup[]
  time: number[]
  equity: number[]
  low: number[]
  engine: OnePercent
  from: number
  to: number
}

export interface Opts {
  from?: number
  to?: number
  /** Ignore the finer candles and assume the worst inside each 4-hour candle. */
  coarse?: boolean
  /** Assumed funding per 8 hours, only for clearly labelled what-if runs. */
  assumedFunding?: number
}

export function run(s: Series, cfg: Config, o: Opts = {}): Run {
  const e = new OnePercent(cfg)
  const out: Run = { setups: e.closed, time: [], equity: [], low: [], engine: e, from: 0, to: 0 }
  const rates = new Map(s.funding ?? [])
  let last: Bar | null = null
  for (let i = 0; i < s.bars.length; i++) {
    const bar = s.bars[i]
    if (bar.time < (o.from ?? 0) || bar.time >= (o.to ?? Infinity)) continue
    if (!last) out.from = bar.time
    const eight = bar.time % 28_800_000 === 0
    const rate = o.assumedFunding !== undefined ? (eight ? o.assumedFunding : 0) : (rates.get(bar.time) ?? 0)
    if (rate) e.fund(rate, bar.open)
    let fine: Bar[] | undefined
    // Built only when the engine asks for it, which keeps five million one-minute candles quick.
    const lazy = { [Symbol.iterator]: () => (fine ??= s.subs(i))[Symbol.iterator]() }
    e.step(bar, o.coarse ? undefined : lazy)
    out.time.push(bar.time + H4)
    out.equity.push(e.mark)
    out.low.push(e.worst)
    last = bar
  }
  if (last) {
    e.finish(last)
    out.to = last.time + H4
    out.equity[out.equity.length - 1] = e.mark
  }
  return out
}

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
export const mean = (v: number[]) => (v.length ? sum(v) / v.length : 0)
export const sd = (v: number[]) => {
  const m = mean(v)
  return v.length > 1 ? Math.sqrt(sum(v.map((x) => (x - m) ** 2)) / (v.length - 1)) : 0
}

export function drawdown(equity: number[], low: number[], start: number) {
  let peak = start
  let pct = 0
  let usd = 0
  let pctAtUsd = 0
  for (let i = 0; i < equity.length; i++) {
    const d = peak - low[i]
    if (d / peak > pct) pct = d / peak
    if (d > usd) {
      usd = d
      pctAtUsd = d / peak
    }
    peak = Math.max(peak, equity[i])
  }
  return { pct: pct * 100, usd, pctAtUsd: pctAtUsd * 100 }
}

export function yearly(r: Run, start: number) {
  const out: Record<string, number> = {}
  let base = start
  for (let i = 0; i < r.time.length; i++) {
    const y = new Date(r.time[i] - 1).getUTCFullYear()
    const next = i + 1 < r.time.length ? new Date(r.time[i + 1] - 1).getUTCFullYear() : -1
    if (next !== y) {
      out[y] = base > 0 ? (r.equity[i] / base - 1) * 100 : 0
      base = r.equity[i]
    }
  }
  return out
}

export function stats(r: Run, capital: number) {
  const nets = r.setups.map(netOf)
  const wins = nets.filter((n) => n > 0)
  const bad = nets.filter((n) => n <= 0)
  let streak = 0
  let worst = 0
  for (const n of nets) {
    streak = n > 0 ? 0 : streak + 1
    worst = Math.max(worst, streak)
  }
  const end = r.equity.at(-1) ?? capital
  const dd = drawdown(r.equity, r.low, capital)
  const rs = r.setups.map(rOf)
  // How a charting site counts: each closed piece is a trade of its own.
  // The script gives every entry two exit orders, so an entry stopped out in full counts as two trades.
  const pieces = r.setups.flatMap((s) => s.exits.flatMap((x) => {
    const leg = s.legs.find((l) => l.n === x.leg)!
    const net = s.dir * (x.price - leg.price) * x.qty - ((x.price + leg.price) * x.qty * r.engine.cfg.costs.fee) / 100
    return x.qty > leg.qty * 0.999 ? [net / 2, net / 2] : [net]
  }))
  const years = (r.to - r.from) / (365.25 * 86_400_000)
  return {
    from: new Date(r.from).toISOString().slice(0, 16),
    to: new Date(r.to - 1).toISOString().slice(0, 16),
    start: capital,
    end,
    net: end - capital,
    returnPct: (end / capital - 1) * 100,
    perYearPct: end > 0 ? ((end / capital) ** (1 / years) - 1) * 100 : -100,
    setups: nets.length,
    secondEntries: r.setups.filter((s) => s.legs.length > 1).length,
    winRate: nets.length ? (wins.length / nets.length) * 100 : 0,
    pieceTrades: pieces.length,
    pieceWinRate: pieces.length ? (pieces.filter((p) => p > 0).length / pieces.length) * 100 : 0,
    avgWin: mean(wins),
    avgLoss: mean(bad),
    profitFactor: bad.length ? sum(wins) / Math.abs(sum(bad)) : 0,
    expectancy: mean(nets),
    expectancyR: mean(rs),
    avgWinR: mean(rs.filter((x) => x > 0)),
    avgLossR: mean(rs.filter((x) => x <= 0)),
    maxDrawdownPct: dd.pct,
    maxDrawdownUsd: dd.usd,
    drawdownPctAtBiggestUsd: dd.pctAtUsd,
    longestLosingStreak: worst,
    liquidations: r.setups.filter((s) => s.liquidated).length,
    bust: r.engine.bust,
    fees: sum(r.setups.map((s) => s.fees)),
    funding: sum(r.setups.map((s) => s.funding)),
    missedEntries: r.engine.missed,
    filtered: r.engine.filtered,
    rejected: r.engine.rejected,
    unclearCandles: r.engine.ambiguous,
    yearly: yearly(r, capital),
  }
}

export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Resample whole months, so runs of wins and losses stay together. */
export function bootstrap(setups: Setup[], pct: number, n = 5000, seed = 7) {
  const months = new Map<string, number[]>()
  for (const s of setups) {
    const k = new Date(s.signal).toISOString().slice(0, 7)
    months.set(k, [...(months.get(k) ?? []), rOf(s)])
  }
  const blocks = [...months.values()]
  const rand = rng(seed)
  const means: number[] = []
  const totals: number[] = []
  for (let i = 0; i < n; i++) {
    let total = 0
    let count = 0
    let grow = 1
    for (let k = 0; k < blocks.length; k++) for (const r of blocks[Math.floor(rand() * blocks.length)]) {
      total += r
      count++
      grow *= 1 + (r * pct) / 100
    }
    means.push(total / count)
    totals.push((grow - 1) * 100)
  }
  const q = (v: number[], p: number) => [...v].sort((a, b) => a - b)[Math.floor(p * (v.length - 1))]
  return { meanR: mean(setups.map(rOf)), low95: q(means, 0.025), high95: q(means, 0.975), chanceNotPositive: means.filter((m) => m <= 0).length / n, returnLow95: q(totals, 0.025), returnHigh95: q(totals, 0.975) }
}
