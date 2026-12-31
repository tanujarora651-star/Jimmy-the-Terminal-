import type { Candle } from './events'
import { summarize, type RuleTest, type Tally } from './guard.ts'
import { ema } from './math.ts'

/**
 * Join the 4-hour trend after a pullback. The answer is the same on every chart.
 * Up trend: the 50 average is above the 200. Entry: a candle dips to the 50 average and closes back above it.
 * The stop is a few average candles away. Tighter ones lost money: noise and fees took them out. Winners run until
 * price closes beyond the channel extreme or reaches the target. Down trends are the mirror image.
 * More than 1,000 scalp settings were tested as well. None held up, so there is no scalp rule.
 * The slow rule works on 4-hour candles. The fast rule works on 1-hour candles and only with the 4-hour trend.
 */
export type RuleId = 'slow' | 'fast'

export interface Rule {
  id: RuleId
  candle: '4H' | '1H'
  step: number
  stopAtr: number
  channel: number
  /** Target as a multiple of the risk. */
  targetR: number
  /** Half the zone's height, as a share of the risk. Joining this close to the entry was tested. */
  zoneR: number
  /** Candles an entry stays valid for. */
  join: number
  warmup: number
  /** A nearer mark shown on the way to a far target, as a multiple of the risk. The tested rule does not sell there. */
  first?: number
  /** Pages of 1,000 candles to load. */
  pages: number
}

const HOUR = 3_600_000
export const RULES: Record<RuleId, Rule> = {
  slow: { id: 'slow', candle: '4H', step: 4 * HOUR, stopAtr: 3, channel: 40, targetR: 8, zoneR: 0.15, join: 18, warmup: 210, pages: 12 },
  fast: { id: 'fast', candle: '1H', step: HOUR, stopAtr: 2, channel: 240, targetR: 15, first: 3, zoneR: 0.25, join: 48, warmup: 1000, pages: 3 },
}

export type Side = 'LONG' | 'SHORT'

export interface CallCheck {
  name: string
  ok: boolean
  detail: string
}

export interface Call {
  rule: RuleId
  /** SIGNAL: the last closed candle gave an entry. RUNNING: an earlier entry is still open. WAITING: no entry yet. */
  state: 'SIGNAL' | 'RUNNING' | 'WAITING'
  side: Side
  /** Price to enter near. While waiting it is where the entry would be if it came now. */
  entry: number
  zone: [number, number]
  stop: number
  target: number
  /** The nearer mark, when the rule has one. */
  first: number | null
  /** A close beyond this ends a running trade. */
  exitLine: number
  /** Close of the entry candle, for SIGNAL and RUNNING. */
  since: number | null
  checks: CallCheck[]
  waitingFor: string
  /** Lowest low and highest high of the channel before the last candle. */
  channel: [number, number]
  close: number
  /** The entry stays valid until then, while price is inside the zone. */
  joinUntil: number | null
  /** Close time of the candle this was decided on. */
  decidedAt: number
}

/** Replays start here, so the trade history does not shift from one day to the next. */
export const REPLAY_FROM = Date.UTC(2022, 0, 1)
/** Both rules have run unchanged since then. Anything older is a back-test on prices they were chosen with. */
export const LIVE_FROM = Date.UTC(2026, 11, 30, 10, 30)
const ROUND_TRIP = 0.0012
/** Funding for one hour, always counted as a cost. */
const FUNDING = 0.0000125

export interface Fill {
  open: number
  close: number
  r: number
}

/** One finished trade, as the terminal would show it. */
export interface PastTrade extends Fill {
  side: Side
  entry: number
  stop: number
  exit: number
  reason: 'STOP' | 'TARGET' | 'TREND ENDED'
}

interface Open {
  side: 1 | -1
  at: number
  entry: number
  stop: number
  target: number
}

/** Fees for a round trip and funding for the time held, as a share of the entry price. */
const tradeCost = (heldMs: number) => ROUND_TRIP + FUNDING * (heldMs / HOUR)

function wilder(rows: Candle[]): number[] {
  let prev = 0
  return rows.map((c, i) => {
    const last = i ? rows[i - 1]!.close : c.open
    const range = Math.max(c.high - c.low, Math.abs(c.high - last), Math.abs(c.low - last))
    prev = i ? prev + (range - prev) / 14 : range
    return prev
  })
}

/** Direction of the last completed 4-hour candle's averages, for every candle. */
function fourHourUp(rows: Candle[], step: number): boolean[] {
  let fast = 0
  let slow = 0
  let up = false
  let seen = false
  return rows.map((c) => {
    if ((c.time + step) % (4 * HOUR) === 0) {
      fast = seen ? fast + (c.close - fast) * (2 / 51) : c.close
      slow = seen ? slow + (c.close - slow) * (2 / 201) : c.close
      seen = true
      up = fast > slow
    }
    return up
  })
}

function channelBefore(rows: Candle[], i: number, size: number): [number, number] {
  let low = Infinity
  let high = -Infinity
  for (let j = Math.max(0, i - size); j < i; j++) {
    low = Math.min(low, rows[j]!.low)
    high = Math.max(high, rows[j]!.high)
  }
  return [low, high]
}

function replay(rows: Candle[], rule: Rule) {
  const closes = rows.map((c) => c.close)
  const fast = ema(closes, 50)
  const slow = ema(closes, 200)
  const range = wilder(rows)
  const big = rule.id === 'fast' ? fourHourUp(rows, rule.step) : null
  const trades: { r: number; at: number; end: number; open: Open; exit: number; reason: PastTrade['reason'] }[] = []
  let open: Open | null = null
  let start = rule.warmup
  while (start < rows.length && rows[start]!.time < REPLAY_FROM && rows.length - start > 1000) start += 1
  for (let i = start; i < rows.length; i++) {
    const c = rows[i]!
    if (open) {
      const { side, entry, stop, target } = open
      const risk = Math.abs(entry - stop)
      let exit: number | null = null
      let reason: PastTrade['reason'] = 'STOP'
      // The stop is checked first, and a gap past it fills at the open.
      if (side > 0 ? c.low <= stop : c.high >= stop) exit = side > 0 ? Math.min(stop, c.open) : Math.max(stop, c.open)
      else {
        const [low, high] = channelBefore(rows, i, rule.channel)
        if (side > 0 ? c.high >= target : c.low <= target) {
          exit = target
          reason = 'TARGET'
        } else if (side > 0 ? c.close < low : c.close > high) {
          exit = c.close
          reason = 'TREND ENDED'
        }
      }
      if (exit == null) continue
      trades.push({ r: ((exit - entry) * side - entry * tradeCost(rule.step * (i - open.at))) / risk, at: open.at, end: i, open, exit, reason })
      open = null
    }
    const up = fast[i]! > slow[i]!
    const line = fast[i]!
    if (big && big[i] !== up) continue
    if (up ? c.low <= line && c.close > line : c.high >= line && c.close < line) {
      const side = up ? 1 : -1
      const risk = rule.stopAtr * range[i]!
      open = { side, at: i, entry: c.close, stop: c.close - side * risk, target: c.close + side * rule.targetR * risk }
    }
  }
  return { fast, slow, range, big, trades, open, start }
}

/** Reads closed candles only. */
export function makeCall(rows: Candle[], rule: Rule): Call | null {
  if (rows.length < rule.warmup + 1) return null
  const { fast, slow, range, big, open } = replay(rows, rule)
  const i = rows.length - 1
  const last = rows[i]!
  const own = fast[i]! > slow[i]!
  const up = big ? big[i]! : own
  const agree = up === own
  const line = fast[i]!
  const channel = channelBefore(rows, i, rule.channel)
  const next = channelBefore(rows, i + 1, rule.channel)
  const touched = up ? last.low <= line : last.high >= line
  const closed = up ? last.close > line : last.close < line
  const dir = open?.side ?? (up ? 1 : -1)
  const side: Side = dir > 0 ? 'LONG' : 'SHORT'
  const entry = open?.entry ?? line
  const risk = open ? Math.abs(open.entry - open.stop) : rule.stopAtr * range[i]!
  const half = rule.zoneR * risk
  const state = open ? (open.at === i ? 'SIGNAL' : 'RUNNING') : 'WAITING'
  const n = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: v >= 1000 ? 0 : v >= 20 ? 2 : v >= 1 ? 3 : 5 })
  const word = (rising: boolean) => (rising ? 'Up' : 'Down')
  const beside = up ? 'above' : 'below'
  return {
    rule: rule.id,
    state,
    side,
    entry,
    zone: [entry - half, entry + half],
    stop: entry - dir * risk,
    target: entry + dir * rule.targetR * risk,
    first: rule.first ? entry + dir * rule.first * risk : null,
    exitLine: dir > 0 ? next[0] : next[1],
    since: open ? rows[open.at]!.time + rule.step : null,
    joinUntil: open ? rows[open.at]!.time + rule.step * (1 + rule.join) : null,
    checks: [
      big ? { name: `Long-term lines agree`, ok: agree, detail: `4H ${word(up)}, ${rule.candle} ${word(own)}` } : { name: '4H trend', ok: true, detail: word(up) },
      { name: 'Price back at the trend line', ok: touched, detail: `Line ${n(line)}` },
      { name: `${rule.candle} close back ${beside} the line`, ok: touched && closed, detail: `Closed ${n(last.close)}` },
    ],
    waitingFor: !agree
      ? `The ${rule.candle} long-term line must turn ${word(up).toLowerCase()} like the 4H one`
      : closed
        ? `Price must ${up ? 'drop' : 'rise'} to about ${n(line)}, then a ${rule.candle} candle must close back ${beside} it`
        : `A ${rule.candle} candle must close ${beside} about ${n(line)}`,
    channel,
    close: last.close,
    decidedAt: last.time + rule.step,
  }
}

/** Every closed trade the rule would have taken, after fees and funding, with the period it was tested on. */
export interface TradeRecord {
  from: number
  until: number
  fills: Fill[]
}

export function callRecord(rows: Candle[], rule: Rule): TradeRecord {
  const { trades, start } = replay(rows, rule)
  return {
    from: rows[Math.min(start, rows.length - 1)]?.time ?? 0,
    until: (rows.at(-1)?.time ?? 0) + rule.step,
    fills: trades.map((t) => ({ open: rows[t.at]!.time + rule.step, close: rows[t.end]!.time + rule.step, r: t.r })),
  }
}

export function testRecord(record: TradeRecord, rule: Rule): RuleTest {
  const cut = record.from + (record.until - record.from) * 0.7
  const older: Tally = { trades: 0, wins: 0, netR: 0 }
  const newest: Tally = { trades: 0, wins: 0, netR: 0 }
  for (const f of record.fills) {
    const part = f.open < cut ? older : newest
    part.trades += 1
    part.netR += f.r
    if (f.r > 0) part.wins += 1
  }
  return summarize(record.fills.map((f) => f.r), older, newest, Math.max(0, Math.round((record.until - record.from) / rule.step)))
}

/** One account taking every trade, each risking `share` of the account at the time it opens. */
export function portfolio(fills: Fill[], share: number): { growth: number; worst: number; typicalMonth: number; losingMonths: number } {
  const events = fills.flatMap((f, id) => [{ at: f.open, id, open: true }, { at: f.close, id, open: false }]).sort((a, b) => a.at - b.at || Number(a.open) - Number(b.open))
  const staked = new Map<number, number>()
  let equity = 1
  let peak = 1
  let worst = 0
  let month = -1
  let monthStart = 1
  const months: number[] = []
  const closeMonth = () => months.push(equity / monthStart - 1)
  for (const e of events) {
    const d = new Date(e.at)
    const now = d.getUTCFullYear() * 12 + d.getUTCMonth()
    if (now !== month) {
      if (month >= 0) closeMonth()
      month = now
      monthStart = equity
    }
    if (e.open) staked.set(e.id, equity * share)
    else {
      equity = Math.max(1e-9, equity + (staked.get(e.id) ?? 0) * fills[e.id]!.r)
      peak = Math.max(peak, equity)
      worst = Math.max(worst, 1 - equity / peak)
    }
  }
  if (month >= 0) closeMonth()
  months.sort((a, b) => a - b)
  return { growth: equity, worst, typicalMonth: months[Math.floor(months.length / 2)] ?? 0, losingMonths: months.length ? months.filter((m) => m < 0).length / months.length : 0 }
}

/** Result so far of a running trade in R, after fees and funding. A stop or target already passed counts as filled there. */
export function openResult(call: Call, mark: number, now = Date.now()): number {
  const dir = call.side === 'LONG' ? 1 : -1
  const at = (mark - call.stop) * dir <= 0 ? call.stop : (mark - call.target) * dir >= 0 ? call.target : mark
  return ((at - call.entry) * dir - call.entry * tradeCost(Math.max(0, now - (call.since ?? now)))) / Math.abs(call.entry - call.stop)
}

/** Trades the rule finished in these candles, newest first. */
export function pastTrades(rows: Candle[], rule: Rule, since: number): PastTrade[] {
  return replay(rows, rule)
    .trades.map((t) => ({
      open: rows[t.at]!.time + rule.step,
      close: rows[t.end]!.time + rule.step,
      r: t.r,
      side: t.open.side > 0 ? ('LONG' as const) : ('SHORT' as const),
      entry: t.open.entry,
      stop: t.open.stop,
      exit: t.exit,
      reason: t.reason,
    }))
    .filter((t) => t.close >= since)
    .reverse()
}
