import type { Candle } from './events'
import { atr } from './math.ts'

/**
 * Black Box: at least three tight, overlapping candles, then a strong candle that closes outside them,
 * then the tap: price comes back and touches the box. The tap is the entry.
 * This is Jimmy's own rule set. It only ever reads closed candles, so a finished box never changes.
 */
export interface BlackBox {
  id: string
  /** First and last candle of the tight cluster. */
  from: number
  to: number
  /** The price band every candle in the cluster shares. */
  top: number
  bottom: number
  high: number
  low: number
  state: 'FORMING' | 'BUY' | 'SELL'
  signalTime: number | null
  signalIndex: number | null
  tapTime: number | null
  tapIndex: number | null
  entry: number
  stop: number
  target: number
}

export interface BoxRecord {
  signals: number
  wins: number
  losses: number
  timeouts: number
  winRate: number
  /** Total result in units of risk, after fees and slippage. */
  netR: number
  candles: number
}

const MIN_BARS = 3
const MAX_BARS = 10
const REWARD = 2
const MAX_HOLD = 48
/** How many candles price has to come back to the box. */
const TAP_WINDOW = 48
/** A stop closer than this is mostly fees and noise. */
const MIN_RISK = 0.0025
/** Taker fee and slippage, in and out. */
const ROUND_TRIP_COST = 0.0012
export const ENOUGH_SIGNALS = 30

export function detectBlackBoxes(candles: Candle[]): BlackBox[] {
  const out: BlackBox[] = []
  const ranges = atr(candles, 14)
  let i = 14
  while (i + MIN_BARS <= candles.length) {
    const a = ranges[i - 1]!
    const seed = candles.slice(i, i + MIN_BARS)
    if (!(a > 0) || !isTight(seed, a)) {
      i += 1
      continue
    }
    let end = i + MIN_BARS - 1
    let high = Math.max(...seed.map((c) => c.high))
    let low = Math.min(...seed.map((c) => c.low))
    let signal = -1
    let broken = false
    for (let j = end + 1; j < candles.length; j++) {
      const c = candles[j]!
      if (c.close <= high && c.close >= low) {
        if (j - i + 1 > MAX_BARS) {
          broken = true
          break
        }
        end = j
        high = Math.max(high, c.high)
        low = Math.min(low, c.low)
        continue
      }
      if (Math.abs(c.close - c.open) >= a * 0.6) signal = j
      else broken = true
      break
    }
    if (broken) {
      i = end + 1
      continue
    }
    const cluster = candles.slice(i, i + MIN_BARS)
    const box: BlackBox = {
      id: `${candles[i]!.time}`,
      from: candles[i]!.time,
      to: candles[end]!.time,
      top: Math.min(...cluster.map((c) => c.high)),
      bottom: Math.max(...cluster.map((c) => c.low)),
      high,
      low,
      state: 'FORMING',
      signalTime: null,
      signalIndex: null,
      tapTime: null,
      tapIndex: null,
      entry: 0,
      stop: 0,
      target: 0,
    }
    if (signal >= 0) {
      const c = candles[signal]!
      const buy = c.close > high
      box.state = buy ? 'BUY' : 'SELL'
      box.signalTime = c.time
      box.signalIndex = signal
      box.entry = buy ? box.top : box.bottom
      const risk = Math.max(buy ? box.entry - low + a * 0.1 : high - box.entry + a * 0.1, box.entry * MIN_RISK)
      box.stop = buy ? box.entry - risk : box.entry + risk
      box.target = box.entry + (box.entry - box.stop) * REWARD
      for (let j = signal + 1; j < candles.length && j <= signal + TAP_WINDOW; j++) {
        if (buy ? candles[j]!.low <= box.entry : candles[j]!.high >= box.entry) {
          box.tapIndex = j
          box.tapTime = candles[j]!.time
          break
        }
      }
    }
    out.push(box)
    i = signal >= 0 ? signal + 1 : candles.length
  }
  return out
}

function isTight(cluster: Candle[], a: number): boolean {
  const top = Math.max(...cluster.map((c) => Math.max(c.open, c.close)))
  const bottom = Math.min(...cluster.map((c) => Math.min(c.open, c.close)))
  const shared = Math.min(...cluster.map((c) => c.high)) - Math.max(...cluster.map((c) => c.low))
  return top - bottom <= a * 0.9 && shared > 0
}

export type BoxOutcome = 'WAITING' | 'MISSED' | 'OPEN' | 'WIN' | 'LOSS' | 'TIMEOUT'

/**
 * What happened after the breakout. Entry is a limit order at the edge of the box, filled when price taps it.
 * If the tap candle also reaches the stop it is a loss, and a target inside that same candle is not counted.
 */
export function boxOutcome(box: BlackBox, candles: Candle[]): { outcome: BoxOutcome; r: number; endIndex: number } {
  if (box.signalIndex == null) return { outcome: 'WAITING', r: 0, endIndex: candles.length - 1 }
  if (box.tapIndex == null) {
    const over = candles.length - 1 - box.signalIndex >= TAP_WINDOW
    return { outcome: over ? 'MISSED' : 'WAITING', r: 0, endIndex: Math.min(candles.length - 1, box.signalIndex + TAP_WINDOW) }
  }
  const risk = Math.abs(box.entry - box.stop)
  const cost = risk > 0 ? (box.entry * ROUND_TRIP_COST) / risk : 0
  const buy = box.state === 'BUY'
  const last = Math.min(candles.length - 1, box.tapIndex + MAX_HOLD)
  for (let j = box.tapIndex; j <= last; j++) {
    const c = candles[j]!
    if (buy ? c.low <= box.stop : c.high >= box.stop) return { outcome: 'LOSS', r: -1 - cost, endIndex: j }
    if (j > box.tapIndex && (buy ? c.high >= box.target : c.low <= box.target)) return { outcome: 'WIN', r: REWARD - cost, endIndex: j }
  }
  if (last - box.tapIndex < MAX_HOLD) return { outcome: 'OPEN', r: 0, endIndex: last }
  const move = (candles[last]!.close - box.entry) * (buy ? 1 : -1)
  return { outcome: 'TIMEOUT', r: move / risk - cost, endIndex: last }
}

/** The box that matters now: an open trade first, then one waiting for its tap, then the newest. */
export function currentBox(candles: Candle[]): { box: BlackBox; outcome: BoxOutcome } | null {
  const rows = detectBlackBoxes(candles).slice(-8).map((box) => ({ box, outcome: boxOutcome(box, candles).outcome })).reverse()
  return rows.find((r) => r.outcome === 'OPEN') ?? rows.find((r) => r.outcome === 'WAITING' && r.box.state !== 'FORMING') ?? rows[0] ?? null
}

/** Every finished tap in the history, one trade at a time, with nothing left out. */
export function boxRecord(candles: Candle[]): BoxRecord {
  const rec: BoxRecord = { signals: 0, wins: 0, losses: 0, timeouts: 0, winRate: 0, netR: 0, candles: candles.length }
  let busyUntil = -1
  const tapped = detectBlackBoxes(candles).filter((box) => box.tapIndex != null).sort((x, y) => x.tapIndex! - y.tapIndex!)
  for (const box of tapped) {
    if (box.tapIndex! <= busyUntil) continue
    const { outcome, r, endIndex } = boxOutcome(box, candles)
    busyUntil = endIndex
    if (outcome === 'OPEN') continue
    rec.signals += 1
    rec.netR += r
    if (outcome === 'WIN') rec.wins += 1
    else if (outcome === 'LOSS') rec.losses += 1
    else rec.timeouts += 1
  }
  rec.winRate = rec.signals ? rec.wins / rec.signals : 0
  return rec
}
