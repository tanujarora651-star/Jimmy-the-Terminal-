import type { Candle } from './events'
import { detectBlackBoxes } from './blackbox.ts'
import { runDualBrain } from './brains.ts'
import { buildSetup } from './setup.ts'
import type { Timeframe } from '../venues/tfguard'

/** Taker fee and slippage, in and out, as a share of the position. */
const ROUND_TRIP_COST = 0.0012
const MAX_HOLD = 96
const OLDER_SHARE = 0.7
export const MIN_OLDER = 30
export const MIN_NEWEST = 15

export interface Order {
  side: 1 | -1
  entry: number
  stop: number
  target: number
  /** Limit orders wait this many candles to be filled. Zero means filled at the close. */
  wait: number
}

export interface Tally {
  trades: number
  wins: number
  netR: number
}

export interface RuleTest {
  verdict: 'PROVEN' | 'LOSING' | 'UNPROVEN'
  older: Tally
  newest: Tally
  winRate: number
  profitFactor: number
  /** Average win divided by average loss. */
  payoff: number
  expectancy: number
  maxDrawdown: number
  equity: number[]
  candles: number
}

/** Plays one order forward. A candle that reaches both stop and target is a loss. */
export function playOrder(rows: Candle[], at: number, o: Order): { r: number; fill: number; end: number } | 'UNFILLED' | 'OPEN' {
  let fill = at
  if (o.wait > 0) {
    fill = -1
    const until = Math.min(rows.length - 1, at + o.wait)
    for (let j = at + 1; j <= until; j++) {
      if (o.side > 0 ? rows[j]!.low <= o.entry : rows[j]!.high >= o.entry) {
        fill = j
        break
      }
    }
    if (fill < 0) return at + o.wait > rows.length - 1 ? 'OPEN' : 'UNFILLED'
  }
  const risk = Math.abs(o.entry - o.stop)
  if (!(risk > 0)) return 'UNFILLED'
  const cost = (o.entry * ROUND_TRIP_COST) / risk
  const from = o.wait > 0 ? fill : fill + 1
  for (let j = from; j <= fill + MAX_HOLD; j++) {
    const c = rows[j]
    if (!c) return 'OPEN'
    if (o.side > 0 ? c.low <= o.stop : c.high >= o.stop) return { r: -1 - cost, fill, end: j }
    // Inside the candle that filled a limit order the order of events is unknown, so its target is not counted.
    if (j > fill && (o.side > 0 ? c.high >= o.target : c.low <= o.target)) return { r: Math.abs(o.target - o.entry) / risk - cost, fill, end: j }
  }
  const end = fill + MAX_HOLD
  return { r: ((rows[end]!.close - o.entry) * o.side) / risk - cost, fill, end }
}

/** Runs a rule over history, one trade at a time. The rule sees only candles up to the one it decides on. */
export function testRule(rows: Candle[], start: number, rule: (index: number) => Order | null): RuleTest {
  const cut = Math.floor(rows.length * OLDER_SHARE)
  const older: Tally = { trades: 0, wins: 0, netR: 0 }
  const newest: Tally = { trades: 0, wins: 0, netR: 0 }
  const results: number[] = []
  let i = start
  while (i < rows.length - 1) {
    const order = rule(i)
    if (!order) {
      i += 1
      continue
    }
    const played = playOrder(rows, i, order)
    if (played === 'OPEN') break
    if (played === 'UNFILLED') {
      i += Math.max(1, order.wait)
      continue
    }
    const part = played.fill < cut ? older : newest
    part.trades += 1
    part.netR += played.r
    if (played.r > 0) part.wins += 1
    results.push(played.r)
    i = Math.max(i + 1, played.end)
  }
  return summarize(results, older, newest, rows.length)
}

export function summarize(results: number[], older: Tally, newest: Tally, candles: number): RuleTest {
  const wins = results.filter((r) => r > 0)
  const losses = results.filter((r) => r <= 0)
  const won = wins.reduce((s, r) => s + r, 0)
  const lost = -losses.reduce((s, r) => s + r, 0)
  const equity = [0]
  let peak = 0
  let maxDrawdown = 0
  for (const r of results) {
    const now = equity.at(-1)! + r
    equity.push(now)
    peak = Math.max(peak, now)
    maxDrawdown = Math.max(maxDrawdown, peak - now)
  }
  const enough = older.trades >= MIN_OLDER && newest.trades >= MIN_NEWEST
  const profitable = older.netR > 0 && newest.netR > 0
  return {
    // Losing overall is reported even on a small sample. Being proven needs both periods and enough trades.
    verdict: enough && profitable ? 'PROVEN' : older.netR + newest.netR < 0 ? 'LOSING' : 'UNPROVEN',
    older,
    newest,
    winRate: results.length ? wins.length / results.length : 0,
    profitFactor: lost > 0 ? won / lost : won > 0 ? 99 : 0,
    payoff: wins.length && losses.length ? won / wins.length / (lost / losses.length) : 0,
    expectancy: results.length ? (won - lost) / results.length : 0,
    maxDrawdown,
    equity,
    candles,
  }
}

/** The app's own setups, rebuilt candle by candle. Order book, funding and news have no history, so they stay neutral. */
export function testSetups(rows: Candle[], tf: Timeframe): RuleTest {
  const window = 180
  return testRule(rows, window, (i) => {
    const seen = rows.slice(i - window + 1, i + 1)
    const mark = seen.at(-1)!.close
    const cvd = seen.slice(-40).reduce((s, c) => s + (c.buyVolume != null ? 2 * c.buyVolume - c.volume : 0), 0)
    const brains = runDualBrain({ candles: seen, imbalance: 0, cvd, funding: 0, oiChange: 0, regime: 'Range', newsBias: 0, highImpactNews: false })
    if (brains.label === 'SPLIT / CONFLICT') return null
    const setup = buildSetup({
      sym: 'BTC',
      candles: seen,
      side: 'LONG',
      spread: mark * 0.00002,
      feeBps: 4,
      slipBps: 2,
      funding: 0,
      similarCount: 0,
      gates: [],
      governor: { action: 'APPROVE', leverage: 1, riskPct: 0.5, qty: 1, maxLossUsd: 1, reasons: [] },
      regime: 'Range',
      brains,
      tf,
      mark,
    })
    if (!setup || (brains.direction !== 'WAIT' && brains.direction !== setup.side)) return null
    const long = setup.side === 'LONG'
    const inside = mark >= setup.entryZone[0] && mark <= setup.entryZone[1]
    return { side: long ? 1 : -1, entry: inside ? mark : long ? setup.entryZone[1] : setup.entryZone[0], stop: setup.sl, target: setup.tps[0], wait: inside ? 0 : 6 }
  })
}

export function testBlackBox(rows: Candle[]): RuleTest {
  // The order rests at the edge of the box, so it is placed on the candle before the tap that fills it.
  // Boxes read only closed candles in order, so one pass is safe.
  const byTap = new Map(detectBlackBoxes(rows).filter((b) => b.tapIndex != null).map((b) => [b.tapIndex! - 1, b]))
  return testRule(rows, 14, (i) => {
    const box = byTap.get(i)
    return box ? { side: box.state === 'BUY' ? 1 : -1, entry: box.entry, stop: box.stop, target: box.target, wait: 1 } : null
  })
}

/** Stops new trades after a bad run. Empty when trading may go on. */
export function pauseReason(history: { pnl: number; closedAt: number }[], startEquity: number, now = Date.now()): string {
  const midnight = new Date(now)
  midnight.setHours(0, 0, 0, 0)
  const today = history.filter((t) => t.closedAt >= midnight.getTime()).reduce((s, t) => s + t.pnl, 0)
  if (startEquity > 0 && today <= -startEquity * 0.01) return `Down ${((-today / startEquity) * 100).toFixed(1)}% today. Paused until tomorrow.`
  const recent = history.slice(0, 3)
  if (recent.length === 3 && recent.every((t) => t.pnl < 0) && now - recent[0]!.closedAt < 12 * 3_600_000) return 'Three losses in a row. Paused for 12 hours.'
  return ''
}
