import type { Candle } from './events'
import { summarize, type RuleTest, type Tally } from './guard.ts'
import { ema } from './math.ts'

/**
 * One answer per market, the same on every chart: join the 4-hour trend after a pullback.
 * Up trend: the 50 average is above the 200. Entry: a candle dips to the 50 average and closes back above it.
 * The stop is three average candles away, so ordinary noise does not reach it. Winners run until price closes
 * beyond the 40-candle extreme or reaches eight times the risk. Down trends are the mirror image.
 */
export type Side = 'LONG' | 'SHORT'

export interface CallCheck {
  name: string
  ok: boolean
  detail: string
}

export interface Call {
  /** SIGNAL: the last closed candle gave an entry. RUNNING: an earlier entry is still open. WAITING: no entry yet. */
  state: 'SIGNAL' | 'RUNNING' | 'WAITING'
  side: Side
  /** Price to enter near. While waiting it is where the entry would be if it came now. */
  entry: number
  zone: [number, number]
  stop: number
  target: number
  /** A 4-hour close beyond this ends a running trade. */
  exitLine: number
  /** Close of the entry candle, for SIGNAL and RUNNING. */
  since: number | null
  checks: CallCheck[]
  waitingFor: string
  /** Lowest low and highest high of the 40 candles before the last one. */
  channel: [number, number]
  close: number
  /** Close time of the 4-hour candle this was decided on. */
  decidedAt: number
}

export const CALL_STEP = 4 * 3_600_000
export const STOP_ATR = 3
export const TARGET_R = 8
const CHANNEL = 40
const WARMUP = 210
/** Replays start here, so the trade history does not shift from one day to the next. */
export const REPLAY_FROM = Date.UTC(2022, 0, 1)
/** Pages of 1,000 candles that reach back past `REPLAY_FROM`. */
export const CALL_PAGES = 12
const ROUND_TRIP = 0.0012
/** Funding for one 4-hour candle, always counted as a cost. */
const FUNDING = 0.00005
export const PLAN_RISK = 0.01

interface Open {
  side: 1 | -1
  at: number
  entry: number
  stop: number
  target: number
}

function wilder(rows: Candle[]): number[] {
  let prev = 0
  return rows.map((c, i) => {
    const last = i ? rows[i - 1]!.close : c.open
    const range = Math.max(c.high - c.low, Math.abs(c.high - last), Math.abs(c.low - last))
    prev = i ? prev + (range - prev) / 14 : range
    return prev
  })
}

function channelBefore(rows: Candle[], i: number): [number, number] {
  let low = Infinity
  let high = -Infinity
  for (let j = Math.max(0, i - CHANNEL); j < i; j++) {
    low = Math.min(low, rows[j]!.low)
    high = Math.max(high, rows[j]!.high)
  }
  return [low, high]
}

function replay(rows: Candle[]) {
  const closes = rows.map((c) => c.close)
  const fast = ema(closes, 50)
  const slow = ema(closes, 200)
  const range = wilder(rows)
  const trades: { r: number; at: number }[] = []
  let open: Open | null = null
  let start = WARMUP
  while (start < rows.length && rows[start]!.time < REPLAY_FROM && rows.length - start > 1000) start += 1
  for (let i = start; i < rows.length; i++) {
    const c = rows[i]!
    if (open) {
      const { side, entry, stop, target } = open
      const risk = Math.abs(entry - stop)
      let exit: number | null = null
      // The stop is checked first, and a gap past it fills at the open.
      if (side > 0 ? c.low <= stop : c.high >= stop) exit = side > 0 ? Math.min(stop, c.open) : Math.max(stop, c.open)
      else if (side > 0 ? c.high >= target : c.low <= target) exit = target
      else {
        const [low, high] = channelBefore(rows, i)
        if (side > 0 ? c.close < low : c.close > high) exit = c.close
      }
      if (exit == null) continue
      trades.push({ r: ((exit - entry) * side - entry * (ROUND_TRIP + FUNDING * (i - open.at))) / risk, at: open.at })
      open = null
    }
    const up = fast[i]! > slow[i]!
    const line = fast[i]!
    if (up ? c.low <= line && c.close > line : c.high >= line && c.close < line) {
      const side = up ? 1 : -1
      const risk = STOP_ATR * range[i]!
      open = { side, at: i, entry: c.close, stop: c.close - side * risk, target: c.close + side * TARGET_R * risk }
    }
  }
  return { fast, slow, range, trades, open, start }
}

/** Reads closed 4-hour candles only. */
export function makeCall(rows: Candle[]): Call | null {
  if (rows.length < WARMUP + 1) return null
  const { fast, slow, range, open } = replay(rows)
  const i = rows.length - 1
  const last = rows[i]!
  const up = fast[i]! > slow[i]!
  const line = fast[i]!
  const channel = channelBefore(rows, i)
  const next = channelBefore(rows, i + 1)
  const touched = up ? last.low <= line : last.high >= line
  const closed = up ? last.close > line : last.close < line
  const dir = open ? open.side : up ? 1 : -1
  const side: Side = dir > 0 ? 'LONG' : 'SHORT'
  const entry = open ? open.entry : line
  const risk = STOP_ATR * range[i]!
  const half = 0.25 * range[i]!
  const state = open ? (open.at === i ? 'SIGNAL' : 'RUNNING') : 'WAITING'
  const n = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: v < 1000 ? 2 : 0 })
  return {
    state,
    side,
    entry,
    zone: [entry - half, entry + half],
    stop: open ? open.stop : line - dir * risk,
    target: open ? open.target : line + dir * TARGET_R * risk,
    exitLine: dir > 0 ? next[0] : next[1],
    since: open ? rows[open.at]!.time + CALL_STEP : null,
    checks: [
      { name: '4H trend', ok: true, detail: up ? 'Up' : 'Down' },
      { name: 'Price back at the trend line', ok: touched, detail: `Line ${n(line)}` },
      { name: `4H close back ${up ? 'above' : 'below'} the line`, ok: touched && closed, detail: `Closed ${n(last.close)}` },
    ],
    waitingFor: closed
      ? `Price must ${up ? 'drop' : 'rise'} to about ${n(line)}, then a 4H candle must close back ${up ? 'above' : 'below'} it`
      : `A 4H candle must close ${up ? 'above' : 'below'} about ${n(line)}`,
    channel,
    close: last.close,
    decidedAt: last.time + CALL_STEP,
  }
}

/** Every closed trade the rule would have taken, after fees and funding. */
export function testCall(rows: Candle[]): RuleTest {
  const { trades, start } = replay(rows)
  const cut = start + Math.floor((rows.length - start) * 0.7)
  const older: Tally = { trades: 0, wins: 0, netR: 0 }
  const newest: Tally = { trades: 0, wins: 0, netR: 0 }
  for (const t of trades) {
    const part = t.at < cut ? older : newest
    part.trades += 1
    part.netR += t.r
    if (t.r > 0) part.wins += 1
  }
  return summarize(trades.map((t) => t.r), older, newest, Math.max(0, rows.length - start))
}

/** Position size that loses `PLAN_RISK` of the account at the stop, fees included. */
export function sizeFor(account: number, entry: number, stop: number, target: number): { position: number; loss: number; gain: number } {
  const loss = account * PLAN_RISK
  const position = loss / (Math.abs(entry - stop) / entry + ROUND_TRIP)
  return { position, loss, gain: position * (Math.abs(target - entry) / entry - ROUND_TRIP) }
}
