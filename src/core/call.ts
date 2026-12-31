import type { Candle } from './events'
import { summarize, type RuleTest, type Tally } from './guard.ts'
import { ema } from './math.ts'

/**
 * Join the 4-hour trend after a pullback. Big trades use 4-hour candles; fast trades use 1-hour candles.
 * Up trend: the 50 average is above the 200. Entry: a candle dips to the 50 average and closes back above it.
 * The stop is a few average candles away. Tighter ones lost money: noise and fees took them out. Winners run until
 * price closes beyond the channel extreme or reaches the target. Down trends are the mirror image.
 * The scalp rule is for practice only: with the 4-hour and 15-minute trends agreeing, it waits at the 15-minute
 * trend line with a limit order, takes a near target and is closed within a day. Of more than 1,000 scalp settings
 * tested, two made money in both the older and the newer prices, which is what luck alone would give. This one is
 * about break-even.
 * The slow rule works on 4-hour candles. The fast rule works on 1-hour candles and only with the 4-hour trend.
 */
export type RuleId = 'slow' | 'fast' | 'scalp'

export interface Rule {
  id: RuleId
  candle: '4H' | '1H' | '15m'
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
  /** Closed after this many candles. */
  maxHold?: number
  /** A limit order at the trend line waits this many candles. */
  orderFor?: number
  /** A nearer mark shown on the way to a far target, as a multiple of the risk. The tested rule does not sell there. */
  first?: number
  /** Pages of 1,000 candles to load. */
  pages: number
}

const HOUR = 3_600_000
export const RULES: Record<RuleId, Rule> = {
  slow: { id: 'slow', candle: '4H', step: 4 * HOUR, stopAtr: 3, channel: 40, targetR: 8, zoneR: 0.15, join: 18, warmup: 210, pages: 12 },
  scalp: { id: 'scalp', candle: '15m', step: HOUR / 4, stopAtr: 3, channel: 96, targetR: 2, zoneR: 0.15, join: 4, warmup: 210, maxHold: 96, orderFor: 8, pages: 2 },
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
  /**
   * SIGNAL: the last closed candle gave an entry. READY: a scalp's limit order is waiting for price.
   * RUNNING: an earlier entry is still open. WAITING: no entry yet.
   */
  state: 'SIGNAL' | 'READY' | 'RUNNING' | 'WAITING'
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
  /** A scalp is closed by this time whatever happens. */
  closeBy: number | null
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
const ROUND_TRIP = 0.0012
/** Scalps enter and take profit with limit orders. The stop, and closing on time, pay market fees and slippage. */
const LIMIT_BOTH = 0.0004
const LIMIT_THEN_MARKET = 0.0009
/** Funding for one hour, always counted as a cost. */
const FUNDING = 0.0000125

export interface Fill {
  open: number
  close: number
  r: number
}

interface Order {
  side: 1 | -1
  at: number
  price: number
  risk: number
}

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

/** The same, read from separate 4-hour candles when the small candles do not go back far enough. */
function fourHourUpFrom(trend: Candle[], rows: Candle[], step: number): boolean[] {
  const closes = trend.map((c) => c.close)
  const fast = ema(closes, 50)
  const slow = ema(closes, 200)
  let at = -1
  return rows.map((c) => {
    while (at + 1 < trend.length && trend[at + 1]!.time + 4 * HOUR <= c.time + step) at += 1
    return at >= 0 && fast[at]! > slow[at]!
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

/** With `live`, a scalp is let go once it is too late to join, so the next one can show. That tested the same. */
function replay(rows: Candle[], rule: Rule, trend?: Candle[], live = false) {
  const closes = rows.map((c) => c.close)
  const fast = ema(closes, 50)
  const slow = ema(closes, 200)
  const range = wilder(rows)
  const scalp = rule.id === 'scalp'
  const big = rule.id === 'slow' ? null : trend ? fourHourUpFrom(trend, rows, rule.step) : fourHourUp(rows, rule.step)
  const near = scalp ? ema(closes, 20) : fast
  const trades: { r: number; at: number; end: number }[] = []
  let open: Open | null = null
  let order: Order | null = null
  let start = rule.warmup
  while (start < rows.length && rows[start]!.time < REPLAY_FROM && rows.length - start > 1000) start += 1
  for (let i = start; i < rows.length; i++) {
    const c = rows[i]!
    let filledNow = false
    if (order) {
      const { side, price, risk } = order
      if (side > 0 ? c.low < price : c.high > price) {
        open = { side, at: i, entry: price, stop: price - side * risk, target: price + side * rule.targetR * risk }
        order = null
        filledNow = true
      } else if (i - order.at >= rule.orderFor!) order = null
      else continue
    }
    if (live && scalp && open && i - open.at >= rule.join) open = null
    if (open) {
      const { side, entry, stop, target } = open
      const risk = Math.abs(entry - stop)
      let exit: number | null = null
      let cost = ROUND_TRIP + FUNDING * (rule.step / HOUR) * (i - open.at)
      // The stop is checked first, and a gap past it fills at the open.
      if (side > 0 ? c.low <= stop : c.high >= stop) {
        exit = filledNow ? stop : side > 0 ? Math.min(stop, c.open) : Math.max(stop, c.open)
        if (scalp) cost = LIMIT_THEN_MARKET
      } else if (scalp) {
        // Inside the candle that filled the order, what came first is unknown, so its target is not counted.
        if (!filledNow && (side > 0 ? c.high > target : c.low < target)) {
          exit = target
          cost = LIMIT_BOTH
        } else if (i - open.at >= rule.maxHold!) {
          exit = c.close
          cost = LIMIT_THEN_MARKET
        }
      } else {
        const [low, high] = channelBefore(rows, i, rule.channel)
        if (side > 0 ? c.high >= target : c.low <= target) exit = target
        else if (side > 0 ? c.close < low : c.close > high) exit = c.close
      }
      if (exit == null) continue
      trades.push({ r: ((exit - entry) * side - entry * cost) / risk, at: open.at, end: i })
      open = null
    }
    const up = fast[i]! > slow[i]!
    if (big && big[i] !== up) continue
    const line = near[i]!
    const risk = rule.stopAtr * range[i]!
    const side = up ? 1 : -1
    if (scalp) {
      const away = (c.close - line) * side
      if (away > 0 && away < 2 * range[i]!) order = { side, at: i, price: line, risk }
    } else if (up ? c.low <= line && c.close > line : c.high >= line && c.close < line) {
      open = { side, at: i, entry: c.close, stop: c.close - side * risk, target: c.close + side * rule.targetR * risk }
    }
  }
  return { fast, slow, near, range, big, trades, open, order, start }
}

/** Reads closed candles only. */
export function makeCall(rows: Candle[], rule: Rule, trend?: Candle[]): Call | null {
  if (rows.length < rule.warmup + 1) return null
  const { fast, slow, near, range, big, open, order } = replay(rows, rule, trend, true)
  const i = rows.length - 1
  const last = rows[i]!
  const scalp = rule.id === 'scalp'
  const own = fast[i]! > slow[i]!
  const up = big ? big[i]! : own
  const agree = up === own
  const line = near[i]!
  const channel = channelBefore(rows, i, rule.channel)
  const next = channelBefore(rows, i + 1, rule.channel)
  const touched = up ? last.low <= line : last.high >= line
  const closed = up ? last.close > line : last.close < line
  const dir = open?.side ?? order?.side ?? (up ? 1 : -1)
  const side: Side = dir > 0 ? 'LONG' : 'SHORT'
  const entry = open?.entry ?? order?.price ?? line
  const risk = open ? Math.abs(open.entry - open.stop) : order?.risk ?? rule.stopAtr * range[i]!
  const half = rule.zoneR * risk
  const state = open ? (open.at === i ? 'SIGNAL' : 'RUNNING') : order ? 'READY' : 'WAITING'
  const from = open?.at ?? order?.at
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
    closeBy: open && rule.maxHold ? rows[open.at]!.time + rule.step * (1 + rule.maxHold) : null,
    since: from == null ? null : rows[from]!.time + rule.step,
    joinUntil: open ? rows[open.at]!.time + rule.step * (1 + rule.join) : order ? rows[order.at]!.time + rule.step * (1 + rule.orderFor!) : null,
    checks: [
      big ? { name: `Long-term lines agree`, ok: agree, detail: `4H ${word(up)}, ${rule.candle} ${word(own)}` } : { name: '4H trend', ok: true, detail: word(up) },
      ...(scalp ? [] : [{ name: 'Price back at the trend line', ok: touched, detail: `Line ${n(line)}` }]),
      scalp
        ? { name: `15m close just ${beside} the trend line`, ok: Boolean(order), detail: `Line ${n(line)}` }
        : { name: `${rule.candle} close back ${beside} the line`, ok: touched && closed, detail: `Closed ${n(last.close)}` },
    ],
    waitingFor: !agree
      ? `The ${rule.candle} long-term line must turn ${word(up).toLowerCase()} like the 4H one`
      : scalp && closed
        ? `Price has moved too far from the trend line at ${n(line)}. Let it come closer`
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
export function portfolio(fills: Fill[], share: number): { growth: number; worst: number; best: number; worstMonth: number } {
  const events = fills.flatMap((f, id) => [{ at: f.open, id, open: true }, { at: f.close, id, open: false }]).sort((a, b) => a.at - b.at || Number(a.open) - Number(b.open))
  const staked = new Map<number, number>()
  let equity = 1
  let peak = 1
  let worst = 0
  let month = -1
  let monthStart = 1
  let best = 0
  let worstMonth = 0
  const closeMonth = () => {
    best = Math.max(best, equity / monthStart - 1)
    worstMonth = Math.min(worstMonth, equity / monthStart - 1)
  }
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
  return { growth: equity, worst, best, worstMonth }
}

/** Position size that loses `share` of the account at the stop, fees included. */
export function sizeFor(account: number, share: number, entry: number, stop: number, target: number): { position: number; loss: number; gain: number } {
  const loss = account * share
  const position = loss / (Math.abs(entry - stop) / entry + ROUND_TRIP)
  return { position, loss, gain: position * (Math.abs(target - entry) / entry - ROUND_TRIP) }
}

/** The exchange closes a position when its margin falls to about this share of the position. Small coins need more. */
const maintenance = (sym: string) => (sym === 'BTC' || sym === 'ETH' ? 0.005 : 0.01)

/** Where an isolated position at this leverage is liquidated, and the most leverage that keeps that beyond the stop. */
export function leverageCheck(sym: string, leverage: number, side: Side, entry: number, stop: number): { liquidation: number; beforeStop: boolean; safe: number; stopLoss: number } {
  const away = Math.max(0, 1 / leverage - maintenance(sym))
  const toStop = Math.abs(entry - stop) / entry
  return {
    liquidation: entry * (side === 'LONG' ? 1 - away : 1 + away),
    beforeStop: away <= toStop * 1.2,
    safe: Math.max(1, Math.floor(1 / (toStop * 1.2 + maintenance(sym)))),
    /** Share of the margin lost at the stop, fees included. All of it when liquidation comes first. */
    stopLoss: away <= toStop ? 1 : Math.min(1, leverage * (toStop + ROUND_TRIP)),
  }
}
