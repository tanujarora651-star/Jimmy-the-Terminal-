import { FIXED, netReward, type Costs, type Reason, type Signal, type Stage } from './rules.ts'
import type { Side } from './structure.ts'

interface Price { time: number; open: number; high: number; low: number; close: number }

export interface Fill { time: number; price: number; part: number; why: 'TP1' | 'TP2' | 'STOP' | 'BREAKEVEN' | 'TIMEOUT' }

/** One paper trade. Stepped with 1-minute candles where they exist, so the same code runs in tests and in the app. */
export interface Trade {
  side: Side
  stage: Extract<Stage, 'ACTIVE' | 'TP1' | 'TP2' | 'STOP' | 'TIMEOUT' | 'MISSED'>
  missed?: Reason
  decided: number
  opened: number
  entry: number
  /** First stop. The risk of the trade is measured to here. */
  stop0: number
  stop: number
  tp1: number
  tp2: number
  left: number
  fills: Fill[]
  /** Result per unit of price, costs included. */
  pnl: number
  costs: number
  funding: number
  closed: number | null
  /** Both the stop and a target were inside one candle. Counted as the stop. */
  unclear: boolean
  best: number
}

type Order = Pick<Signal, 'side' | 'decided' | 'stop' | 'tp1' | 'tp2'>

function started(s: Order, time: number, price: number, entry: number, costs: Costs): Trade {
  if (time < s.decided) throw new Error('A fill cannot come before its confirmation')
  return { side: s.side, stage: 'ACTIVE', decided: s.decided, opened: time, entry, stop0: s.stop, stop: s.stop, tp1: s.tp1, tp2: s.tp2, left: 1, fills: [], pnl: -entry * costs.fee, costs: entry * costs.fee + Math.abs(entry - price), funding: 0, closed: null, unclear: false, best: 0 }
}

/** Market order at the open of a candle that starts at or after the decision. */
export function openTrade(s: Order & { ref: number }, bar: Price, costs: Costs): Trade {
  const entry = bar.open * (1 + s.side * costs.slip)
  const t = started(s, bar.time, bar.open, entry, costs)
  const miss = (missed: Reason): Trade => ({ ...t, stage: 'MISSED', missed, left: 0, pnl: 0, costs: 0, closed: bar.time })
  if ((entry - s.stop) * s.side <= 0) return miss('PAST_STOP')
  if ((bar.open - s.ref) * s.side > FIXED.chase * Math.abs(s.ref - s.stop) || netReward(entry, s.stop, s.tp1, costs) < 1) return miss('PRICE_RAN')
  return t
}

/** A resting order filled at its own price. Only the touch baselines use it; PRIME rules never enter on a touch. */
export function touchTrade(s: Order, time: number, price: number, costs: Costs): Trade {
  return started(s, time, price, price, costs)
}

function out(t: Trade, time: number, price: number, part: number, why: Fill['why'], costs: Costs, market: boolean) {
  const got = market ? price * (1 - t.side * costs.slip) : price
  t.fills.push({ time, price: got, part, why })
  t.pnl += part * ((got - t.entry) * t.side - got * costs.fee)
  t.costs += part * (got * costs.fee + Math.abs(price - got))
  t.left -= part
  if (t.left < 1e-9) {
    t.left = 0
    t.closed = time
  }
}

/** The stop is always checked first. A target counts only when price trades past it, not when it just touches. */
export function stepTrade(t: Trade, bar: Price, costs: Costs, funding = 0): void {
  if (t.closed != null || bar.time < t.opened) return
  const { side } = t
  if (funding && bar.time > t.opened) {
    const paid = side * funding * bar.open * t.left
    t.pnl -= paid
    t.funding += paid
  }
  const stopped = side > 0 ? bar.low <= t.stop : bar.high >= t.stop
  const reached = (p: number) => (side > 0 ? bar.high > p : bar.low < p)
  if (stopped) {
    t.unclear ||= reached(t.stage === 'TP1' ? t.tp2 : t.tp1)
    // A candle that opens beyond the stop fills at its open, which is worse.
    const price = side > 0 ? Math.min(t.stop, bar.open) : Math.max(t.stop, bar.open)
    const even = t.stage === 'TP1'
    out(t, bar.time, price, t.left, even ? 'BREAKEVEN' : 'STOP', costs, true)
    if (!even) t.stage = 'STOP'
    return
  }
  t.best = Math.max(t.best, ((side > 0 ? bar.high : bar.low) - t.entry) * side)
  if (t.stage === 'ACTIVE' && reached(t.tp1)) {
    out(t, bar.time, t.tp1, FIXED.part, 'TP1', costs, false)
    t.stage = 'TP1'
    // Only ever moved towards profit, and in force from the next candle.
    t.stop = side > 0 ? Math.max(t.stop, t.entry) : Math.min(t.stop, t.entry)
  }
  if (t.stage === 'TP1' && reached(t.tp2)) {
    out(t, bar.time, t.tp2, t.left, 'TP2', costs, false)
    t.stage = 'TP2'
    return
  }
  if (bar.time - t.opened >= FIXED.holdMs) {
    out(t, bar.time, bar.close, t.left, 'TIMEOUT', costs, true)
    if (t.stage === 'ACTIVE') t.stage = 'TIMEOUT'
  }
}

export const riskOf = (t: Trade) => Math.abs(t.entry - t.stop0)
/** Result as a multiple of the distance to the first stop, after every cost. A plain loss is a little worse than -1. */
export const resultR = (t: Trade) => (t.stage === 'MISSED' ? 0 : t.pnl / riskOf(t))
export const openR = (t: Trade, price: number) => (t.pnl + t.left * (price - t.entry) * t.side) / riskOf(t)
