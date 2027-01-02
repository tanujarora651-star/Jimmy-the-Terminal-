/*
 * The short-term rule on Bitcoin's 1-hour candles: the Keltner breakout, buys only, with its published settings.
 * PAPER ONLY. It FAILED the pass marks in research/popular. It is here because short trades were asked for and it was the
 * steadiest of the 8 among 107 versions on 1-hour candles that made money at all after costs. That choice was made with hindsight.
 */
import type { Candle } from './events'

export const HOUR = 3_600_000
/** Hourly candles needed before the averages have settled. */
export const SCALP_ENOUGH = 300
const COST = 0.0007
/** research/popular: Binance perpetual, 2020 to 2026, after costs and funding. */
export const SCALP_TEST = { trades: 606, won: 0.36, avg: 0.0015, perWeek: 1.7, hours: 17, losingRun: 10, lostIn: [2022, 2025, 2026] }

export interface ScalpTrade { opened: number; entry: number; stop: number; closed: number | null; out: number; r: number }
export interface ScalpState {
  open: (ScalpTrade & { /** It ends when an hour closes below this. */ exit: number }) | null
  closed: ScalpTrade[]
  /** When no trade is open: the lowest close of this hour that would open one, and the exit it would start with. */
  next: { price: number; stop: number } | null
}

const WEIGHT = 2 / 21

/** Whether the rule holds Bitcoin at each close, with its average and range. */
export function keltner(c: Candle[]): { held: boolean[]; mid: number[]; range: number[] } {
  const held: boolean[] = [], mid: number[] = [], range: number[] = []
  let sumC = 0, sumR = 0, on = false
  for (let i = 0; i < c.length; i++) {
    const before = c[i - 1]?.close
    const tr = Math.max(c[i]!.high, before ?? c[i]!.high) - Math.min(c[i]!.low, before ?? c[i]!.low)
    sumC += c[i]!.close
    sumR += tr
    mid.push(i < 19 ? NaN : i === 19 ? sumC / 20 : mid[i - 1]! + WEIGHT * (c[i]!.close - mid[i - 1]!))
    range.push(i < 19 ? NaN : i === 19 ? sumR / 20 : (range[i - 1]! * 19 + tr) / 20)
    if (i >= 19) {
      const gap = c[i]!.close - mid[i]!
      if (on && gap <= 0) on = false
      if (gap > 2 * range[i]!) on = true
    }
    held.push(on)
  }
  return { held, mid, range }
}

/** From hourly candles, the newest of which may still be forming. Nothing when hours are missing or too few. */
export function scalp(hours: Candle[], now: number): ScalpState | null {
  const done = hours.filter((c) => c.time + HOUR <= now)
  if (done.length < SCALP_ENOUGH || done.some((c, i) => i > 0 && c.time - done[i - 1]!.time !== HOUR)) return null
  const { held, mid, range } = keltner(done)
  const n = done.length
  const live = hours.find((c) => c.time === done[n - 1]!.time + HOUR)
  const closed: ScalpTrade[] = []
  let open: ScalpState['open'] = null
  const result = (entry: number, stop: number, out: number) => (out - entry - COST * (entry + out)) / (entry - stop)
  for (let i = 1; i < n; i++) {
    const c = done[i]!
    if (held[i] && !held[i - 1]) open = { opened: c.time + HOUR, entry: c.close, stop: mid[i]!, closed: null, out: c.close, r: 0, exit: mid[i]! }
    else if (!held[i] && open) { closed.push({ opened: open.opened, entry: open.entry, stop: open.stop, closed: c.time + HOUR, out: c.close, r: result(open.entry, open.stop, c.close) }); open = null }
    // A close below the average is also a close below the average of the hour before, so that is the exact exit price.
    if (open) open.exit = mid[i]!
  }
  const last = done[n - 1]!
  if (open) {
    const price = live?.close ?? last.close
    return { open: { ...open, out: price, r: result(open.entry, open.stop, price) }, closed, next: null }
  }
  const midAt = (x: number) => mid[n - 1]! + WEIGHT * (x - mid[n - 1]!)
  const enters = (x: number) => x - midAt(x) > 2 * (range[n - 1]! * 19 + Math.max(live?.high ?? x, x, last.close) - Math.min(live?.low ?? x, x, last.close)) / 20
  let [low, high] = [mid[n - 1]!, mid[n - 1]! + 20 * range[n - 1]! + Math.abs(last.close - mid[n - 1]!)]
  for (let k = 0; k < 60; k++) { const x = (low + high) / 2; if (enters(x)) high = x; else low = x }
  return { open: null, closed, next: { price: high, stop: midAt(high) } }
}
