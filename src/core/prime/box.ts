import type { Candle } from '../events'

/**
 * The black box of the PRIME chart is the Central Pivot Range of the last finished period, a public textbook indicator:
 * one edge is (H+L)/2, the other 2×(H+L+C)/3 − (H+L)/2. It was measured on public pictures of another terminal
 * (research/blackbox). How that terminal picks entries, stops and targets is not known. Those rules are Jimmy's own.
 */
export const FRAMES = ['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d'] as const
export type Frame = (typeof FRAMES)[number]
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
const WEEK = 7 * DAY
export const FRAME_MS: Record<Frame, number> = { '1m': MINUTE, '3m': 3 * MINUTE, '5m': 5 * MINUTE, '15m': 15 * MINUTE, '30m': 30 * MINUTE, '1h': HOUR, '4h': 4 * HOUR, '1d': DAY }

export const DOTS = ['D', 'W', 'M', 'H4', 'H1'] as const
export type DotId = (typeof DOTS)[number]
/** +1 price above the box of that period, −1 below, 0 inside, null without enough history. */
export type Dot = 1 | 0 | -1 | null

type Size = '1h' | '4h' | '1d' | '1w'
const SIZE_MS: Record<Size, number> = { '1h': HOUR, '4h': 4 * HOUR, '1d': DAY, '1w': WEEK }
/** Only the 1-hour box on 5m was seen in the pictures. The other pairs are Jimmy's own. */
export const BOX_OF: Record<Frame, Size> = { '1m': '1h', '3m': '1h', '5m': '1h', '15m': '4h', '30m': '4h', '1h': '1d', '4h': '1d', '1d': '1w' }
/** The dots that have to agree: the two periods above the box. */
export const NEEDS: Record<Frame, DotId[]> = { '1m': ['H4', 'D'], '3m': ['H4', 'D'], '5m': ['H4', 'D'], '15m': ['D', 'W'], '30m': ['D', 'W'], '1h': ['W', 'M'], '4h': ['W', 'M'], '1d': ['M'] }
/** Fee and slippage for one fill, as in the test. */
export const COST = 0.0007
const LIVES = 12

export type Rows = Partial<Record<Frame, Candle[]>>
export interface Box { from: number; to: number; top: number; bottom: number; middle: number; side: 1 | -1 }
export interface Trade {
  id: string
  tf: Frame
  side: 1 | -1
  /** Open of the candle it was filled at. */
  opened: number
  entry: number
  stop: number
  target: number
  state: 'OPEN' | 'TARGET' | 'STOP' | 'TIME'
  closed?: number
  exit?: number
  /** Result in units of the risk, after costs. */
  r?: number
}
export interface Zone { side: 1 | -1; from: number; top: number; bottom: number }
export type Stage = 'ACTIVE' | 'TAPPED' | 'WAIT' | 'NONE'
export interface Check { text: string; ok: boolean }
/** The trade to look for next. It is only a plan: nothing opens until every step has happened. */
export interface Next {
  side: 1 | -1
  entry: number
  stop: number
  target: number
  /** The box it waits at. */
  box: Box
  /** That box comes from the period that is still running, so it moves until the period ends. */
  forming: boolean
  /** The running period does not point this way yet. It has to close beyond this price first. */
  flip: number | null
  /** Price has gone through the box, so it has to come back to it first. */
  back: boolean
  /** What does not fit yet: a dot, or 'EMA'. */
  missing: string[]
}
export interface Read {
  tf: Frame
  box: Box | null
  boxes: Box[]
  stage: Stage
  /** The steps of the setup, in order. */
  checks: Check[]
  /** Why there is no setup now. */
  why: string
  /** Where the trade would be if the box is tapped and holds. Entry and stop are final only when the candle has closed. */
  plan: { side: 1 | -1; entry: number; stop: number; target: number } | null
  /** Always there when the candles allow it, also when a rule still says no and while another trade is open. */
  next: Next | null
  trade: Trade | null
  trades: Trade[]
  fast: { time: number; value: number }[]
  slow: { time: number; value: number }[]
  zones: Zone[]
  core: number | null
  upper: number | null
  lower: number | null
}

export function cpr(c: { high: number; low: number; close: number }): Pick<Box, 'top' | 'bottom' | 'middle' | 'side'> {
  const half = (c.high + c.low) / 2
  const middle = (c.high + c.low + c.close) / 3
  const other = 2 * middle - half
  return { top: Math.max(half, other), bottom: Math.min(half, other), middle, side: c.close > half ? 1 : -1 }
}

/** Starts from the average of the first n values, as the test does. */
export function smooth(x: number[], a: number, n: number): number[] {
  const out: number[] = Array<number>(x.length).fill(NaN)
  if (x.length < n) return out
  let v = x.slice(0, n).reduce((s, y) => s + y, 0) / n
  out[n - 1] = v
  for (let i = n; i < x.length; i++) out[i] = v += a * (x[i]! - v)
  return out
}
export const finished = (rows: Candle[] | undefined, size: number, at: number) => (rows ?? []).filter((c) => c.time + size <= at)

const weekOf = (t: number) => Math.floor((t - 4 * DAY) / WEEK) * WEEK + 4 * DAY
const monthOf = (t: number, back = 0) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1) }

interface Bar { high: number; low: number; close: number }
/** Joins whole days into weeks or months. One with a missing day is left out. */
function join(days: Candle[], startOf: (t: number) => number): Map<number, Bar> {
  const out = new Map<number, Bar & { days: number }>()
  for (const c of days) {
    const key = startOf(c.time)
    const b = out.get(key)
    if (!b) out.set(key, { high: c.high, low: c.low, close: c.close, days: 1 })
    else Object.assign(b, { high: Math.max(b.high, c.high), low: Math.min(b.low, c.low), close: c.close, days: b.days + 1 })
  }
  for (const [key, b] of out) if (b.days * DAY !== nextStart(key, startOf) - key) out.delete(key)
  return out
}
function nextStart(key: number, startOf: (t: number) => number): number {
  let t = key + 7 * DAY
  while (startOf(t) === key) t += DAY
  return startOf(t)
}

export interface Periods { h1: Map<number, Bar>; h4: Map<number, Bar>; d: Map<number, Bar>; w: Map<number, Bar>; m: Map<number, Bar> }
/** Finished periods only, `at` being the moment the candles were asked for. */
export function periodsOf(rows: Rows, at: number): Periods {
  const map = (tf: Frame) => new Map<number, Bar>(finished(rows[tf], FRAME_MS[tf], at).map((c) => [c.time, c]))
  const days = finished(rows['1d'], DAY, at)
  return { h1: map('1h'), h4: map('4h'), d: map('1d'), w: join(days, weekOf), m: join(days, monthOf) }
}

/** Which side of the last finished period's box a price is on. */
export function dotAt(p: Periods, id: DotId, time: number, price: number): Dot {
  const back = (size: number) => Math.floor(time / size) * size - size
  const bar = id === 'H1' ? p.h1.get(back(HOUR)) : id === 'H4' ? p.h4.get(back(4 * HOUR)) : id === 'D' ? p.d.get(back(DAY)) : id === 'W' ? p.w.get(weekOf(time) - WEEK) : p.m.get(monthOf(time, 1))
  if (!bar) return null
  const b = cpr(bar)
  return price > b.top ? 1 : price < b.bottom ? -1 : 0
}
export const dotsAt = (p: Periods, time: number, price: number) => Object.fromEntries(DOTS.map((id) => [id, dotAt(p, id, time, price)])) as Record<DotId, Dot>

/** The last candle of the other colour before a fast move. Its body stays until a candle closes through it. */
function orderBlocks(rows: Candle[], atr: number[]): Zone[] {
  const out: Zone[] = []
  for (const side of [1, -1] as const) {
    for (let i = rows.length - 2; i > Math.max(14, rows.length - 250); i--) {
      const c = rows[i]!
      if (side * (c.close - c.open) >= 0 || side * (rows[i + 1]!.close - rows[i + 1]!.open) <= 0) continue
      const far = side > 0 ? c.high : c.low
      if (!rows.slice(i + 1, i + 4).some((n) => side * (n.close - far) > 1.5 * atr[i]!)) continue
      const [top, bottom] = [Math.max(c.open, c.close), Math.min(c.open, c.close)]
      if (rows.slice(i + 1).some((n) => side * (n.close - (side > 0 ? bottom : top)) < 0)) continue
      out.push({ side, from: c.time, top, bottom })
      break
    }
  }
  return out
}

/** Volume by price over the last 288 candles, each candle's volume spread evenly over its range. An estimate. */
function volumeLevels(rows: Candle[]): { core: number | null; upper: number | null; lower: number | null } {
  const x = rows.slice(-288)
  const low = Math.min(...x.map((c) => c.low))
  const size = (Math.max(...x.map((c) => c.high)) - low) / 60
  if (x.length < 60 || !(size > 0)) return { core: null, upper: null, lower: null }
  const bin = (p: number) => Math.min(59, Math.floor((p - low) / size))
  const raw = Array<number>(60).fill(0)
  for (const c of x) {
    const [a, b] = [bin(c.low), bin(c.high)]
    for (let k = a; k <= b; k++) raw[k]! += c.volume / (b - a + 1)
  }
  const v = raw.map((_, k) => ((raw[k - 1] ?? 0) + 2 * raw[k]! + (raw[k + 1] ?? 0)) / 4)
  const core = v.indexOf(Math.max(...v))
  const peaks = v.map((y, k) => ({ y, k })).filter(({ y, k }) => Math.abs(k - core) >= 6 && y >= 0.25 * v[core]! && y >= (v[k - 1] ?? 0) && y >= (v[k + 1] ?? 0)).sort((a, b) => b.y - a.y)
  const price = (k: number | undefined) => (k == null ? null : low + (k + 0.5) * size)
  return { core: price(core), upper: price(peaks.find((p) => p.k > core)?.k), lower: price(peaks.find((p) => p.k < core)?.k) }
}

const WORD = { 1: 'above', [-1]: 'below' } as Record<number, string>

/** Everything one chart shows. `at` is when the candles were asked for, `price` the newest one. */
export function readChart(rows: Rows, periods: Periods, tf: Frame, at: number, price: number): Read | null {
  const all = rows[tf] ?? []
  const step = FRAME_MS[tf]
  const closed = finished(all, step, at)
  const n = closed.length
  if (n < 60) return null
  const size = SIZE_MS[BOX_OF[tf]]
  const source = { '1h': periods.h1, '4h': periods.h4, '1d': periods.d, '1w': periods.w }[BOX_OF[tf]]
  const startOf = (t: number) => (size === WEEK ? weekOf(t) : Math.floor(t / size) * size)
  const close = closed.map((c) => c.close)
  const fast = smooth(close, 0.2, 9)
  const slow = smooth(close, 2 / 22, 21)
  const atr = smooth(closed.map((c, i) => { const p = i ? close[i - 1]! : c.close; return Math.max(c.high, p) - Math.min(c.low, p) }), 1 / 14, 14)
  const levels = (side: 1 | -1, entry: number, edge: number, range: number) => {
    const risk = Math.max(side * (entry - (edge - side * 0.5 * range)), 0.0015 * entry)
    return { side, entry, stop: entry - side * risk, target: entry + side * 2 * risk }
  }

  const boxes: Box[] = []
  const trades: Trade[] = []
  let free = 0
  let reacted = 0
  for (let i = 0; i < all.length;) {
    const from = startOf(all[i]!.time)
    let end = i
    while (end < all.length && all[end]!.time < from + size) end++
    const bar = source.get(from - size)
    if (bar) {
      const box: Box = { from, to: from + size, ...cpr(bar) }
      boxes.push(box)
      const s = box.side
      const [near, other] = s > 0 ? [box.top, box.bottom] : [box.bottom, box.top]
      for (let k = Math.max(i, 21); k < Math.min(end, n); k++) {
        const c = closed[k]!
        const reach = s > 0 ? c.low : c.high
        if (s * (reach - near) > 0 || s * (c.close - near) <= 0 || s * (c.close - c.open) <= 0 || s * (fast[k]! - slow[k]!) <= 0) continue
        reacted = from
        const next = all[k + 1]
        const shut = c.time + step
        // A candle that is not there yet fills the trade a moment later. A hole in the data never does.
        if (next?.time === shut && shut > free && NEEDS[tf].every((id) => dotAt(periods, id, shut - 1, c.close) === s)) {
          const t = follow({ id: `${tf}:${shut}`, tf, opened: shut, state: 'OPEN', ...levels(s, next.open, s > 0 ? Math.min(other, reach) : Math.max(other, reach), atr[k]!) }, all, k + 1, shut + LIVES * size, step, at)
          trades.push(t)
          free = t.closed ?? Infinity
        }
        break
      }
    }
    i = end
  }

  const now = all.at(-1)!.time
  const box = boxes.at(-1)?.from === startOf(Math.max(now, at)) ? boxes.at(-1)! : null
  const trade = trades.at(-1)?.state === 'OPEN' ? trades.at(-1)! : null
  const points = (v: number[]) => closed.flatMap((c, i) => (Number.isFinite(v[i]) ? [{ time: c.time, value: v[i]! }] : []))
  const out: Read = { tf, box, boxes, stage: 'NONE', checks: [], why: '', plan: null, next: null, trade, trades, fast: points(fast), slow: points(slow), zones: orderBlocks(closed, atr), ...volumeLevels(closed) }
  if (!box) return { ...out, stage: trade ? 'ACTIVE' : 'NONE', why: trade ? '' : 'Waiting for the new box' }

  const fits = (side: 1 | -1) => [{ id: 'EMA', ok: side * (fast[n - 1]! - slow[n - 1]!) > 0 }, ...NEEDS[tf].map((id) => ({ id, ok: dotAt(periods, id, at, price) === side }))]
  const planAt = (b: Box, forming: boolean, flip: number | null = null): Next => {
    const other = b.side > 0 ? b.bottom : b.top
    return { ...levels(b.side, b.side > 0 ? b.top : b.bottom, other, atr[n - 1]!), box: b, forming, flip, back: !forming && b.side * (price - other) < 0, missing: fits(b.side).filter((c) => !c.ok).map((c) => c.id) }
  }
  const used = reacted === box.from
  // The box that the running period would leave behind if it ended now.
  const run = all.filter((c) => c.time >= box.from)
  const so = { high: Math.max(price, ...run.map((c) => c.high)), low: Math.min(price, ...run.map((c) => c.low)), close: price }
  const ahead: Box = { from: box.to, to: box.to + size, ...cpr(so) }
  const later = planAt(ahead, true)
  const mine = used ? null : planAt(box, false)
  // Price has already run to where the target would be, without a trade. Then the box that is forming is the nearer one.
  const gone = mine != null && mine.side * (price - mine.target) >= 0 && later.side === mine.side
  const here = gone ? null : mine
  // When the dots of this chart agree, only a trade their way can open, so the plan goes their way too.
  const dots = NEEDS[tf].map((id) => dotAt(periods, id, at, price))
  const lead = dots[0] && dots.every((d) => d === dots[0]) ? dots[0] : null
  if (lead) {
    // Neither box points that way: the running period has to close on the other side of its middle first.
    const half = (so.high + so.low) / 2
    out.next = here?.side === lead ? here : later.side === lead ? later : planAt({ ...ahead, top: half, bottom: half, middle: half, side: lead }, true, half)
  } else out.next = here && here.missing.length <= later.missing.length ? here : later
  if (trade) return { ...out, stage: 'ACTIVE' }

  const s = box.side
  const near = s > 0 ? box.top : box.bottom
  const colour = s > 0 ? 'green' : 'red'
  // Only the newest candle counts: an older tap that gave no trade is over.
  const newest = all.at(-1)!
  const tapped = (newest.time >= box.from && s * ((s > 0 ? newest.low : newest.high) - near) <= 0) || s * (price - near) <= 0
  const needs: Check[] = fits(s).map(({ id, ok }) => ({ text: id === 'EMA' ? `9 EMA is ${WORD[s]} the 21 EMA` : `${id} dot is ${colour}`, ok }))
  const checks: Check[] = [{ text: `Box points ${s > 0 ? 'up, so only a buy' : 'down, so only a sell'}`, ok: true }, ...needs, { text: 'Price taps the box', ok: tapped }, { text: `A ${tf} candle closes ${colour} ${WORD[s]} the box`, ok: used }]
  if (used) return { ...out, why: 'The current box has had its reaction, so this plan waits for the next one. Its prices move until then' }
  if (gone) return { ...out, why: 'Price left the current box without a setup and has already gone as far as its target, so this plan waits for the next box. Its prices move until then' }
  if (out.next.forming) return { ...out, why: `The current box points ${s > 0 ? 'up' : 'down'}, but ${lead ? 'the dots of this chart are ' + (s > 0 ? 'red' : 'green') : 'the next one fits better'}, so this plan waits for the next box. Its prices move until then` }
  const missing = needs.filter((c) => !c.ok)
  if (missing.length) return { ...out, checks, why: `Not yet: ${missing.map((c) => c.text.replace(' is ', ' must be ')).join(', ')}` }
  return { ...out, checks, stage: tapped ? 'TAPPED' : 'WAIT', plan: out.next }
}

/**
 * Whether a trade that has just opened can still be joined near its entry: in its first 3 candles, 4 hours at most, while
 * price is no more than a quarter of the risk ahead of the entry and no more than half of it behind. The limits are
 * Jimmy's own. The test always entered at the open itself.
 */
export function canEnter(t: Trade | null | undefined, price: number | undefined, at: number): boolean {
  if (!t || t.state !== 'OPEN' || !price) return false
  const moved = (t.side * (price - t.entry)) / Math.abs(t.entry - t.stop)
  return at - t.opened <= Math.min(3 * FRAME_MS[t.tf], 4 * HOUR) && moved <= 0.25 && moved >= -0.5
}

/** Follows a trade through the candles. When stop and target lie in the same candle, the stop counts. */
function follow(t: Trade, all: Candle[], start: number, limit: number, step: number, at: number): Trade {
  const s = t.side
  const end = (state: Trade['state'], exit: number, closed: number): Trade => ({ ...t, state, exit, closed, r: (s * (exit - t.entry) - COST * (t.entry + exit)) / Math.abs(t.entry - t.stop) })
  for (let j = start; j < all.length; j++) {
    const c = all[j]!
    const [bad, good] = s > 0 ? [c.low, c.high] : [c.high, c.low]
    if (s * (bad - t.stop) <= 0) return end('STOP', s > 0 ? Math.min(t.stop, j > start ? c.open : t.stop) : Math.max(t.stop, j > start ? c.open : t.stop), c.time)
    if (s * (good - t.target) >= 0) return end('TARGET', t.target, c.time)
    if (c.time + step >= limit && c.time + step <= at) return end('TIME', c.close, c.time)
  }
  return t
}
