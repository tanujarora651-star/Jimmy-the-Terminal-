/*
 * Published strategies of well-known traders, on daily Bitcoin candles. PAPER ONLY: nothing here can send an order.
 * Original code from public descriptions. The rules, pass marks and results are in research/legends.
 * Only the strategies that passed every mark are here. The people named have no link with this app.
 */
export interface Day { time: number; open: number; high: number; low: number; close: number }
export interface LegendTrade { opened: number; side: 1 | -1; entry: number; stop: number; closed: number | null; out: number; r: number; part?: number; /** When half was closed at +1R. */ half?: number }
export interface Order { side: 1 | -1; price: number; /** Where the stop would start. */ stop: number }
export interface LegendState {
  /** `steady` is turtle20 with two changes: only on the side of the 200-day average, and half is closed at +1R. */
  id: 'steady' | 'turtle20' | 'turtle55' | 'ensemble'
  /** Trades still open. The ensemble can hold nine parts, the others one trade. */
  open: (LegendTrade & { exit: number; target?: number })[]
  closed: LegendTrade[]
  /** Stop orders that wait today. Empty while a trade is open, and on the day one was closed. */
  orders: Order[]
}

const DAY = 86_400_000
/** 0.05% fee and 0.02% slippage at each fill, as in the test. Funding is not in the live numbers. */
export const COST = 0.0007
export const PARTS = [5, 10, 20, 30, 60, 90, 150, 250, 360]
/** The ensemble looks back 360 days, and its trailing exit needs the days before its open trades as well. */
export const ENOUGH = 500

const resultOf = (side: number, entry: number, stop: number, out: number) => (side * (out - entry) - COST * (entry + out)) / Math.abs(entry - stop)

/** Wilder's average true range of 20 days. */
function rangeOf(d: Day[]): number[] {
  const out: number[] = new Array(d.length).fill(NaN)
  let sum = 0
  for (let i = 1; i < d.length; i++) {
    const before = d[i - 1]!.close
    const tr = Math.max(d[i]!.high, before) - Math.min(d[i]!.low, before)
    if (i <= 20) { sum += tr; if (i === 20) out[i] = sum / 20 } else out[i] = (out[i - 1]! * 19 + tr) / 20
  }
  return out
}

type Held = { at: number; side: 1 | -1; entry: number; stop: number; half?: number }

function turtle(d: Day[], enter: number, leave: number, skip: boolean, steady = false): Omit<LegendState, 'id'> {
  const N = rangeOf(d)
  const high = (k: number, i: number) => { let m = -Infinity; for (let j = i - k; j < i; j++) m = Math.max(m, d[j]!.high); return m }
  const low = (k: number, i: number) => { let m = Infinity; for (let j = i - k; j < i; j++) m = Math.min(m, d[j]!.low); return m }
  const edge = (k: number, i: number, side: number) => (side > 0 ? high(k, i) : low(k, i))
  // From the day after half was closed, the stop of the rest is the entry price.
  const exitOf = (h: Held, i: number) => {
    const stop = h.half != null && h.half < i ? h.entry : h.stop
    return h.side > 0 ? Math.max(stop, low(leave, i)) : Math.min(stop, high(leave, i))
  }
  const targetOf = (h: Held) => 2 * h.entry - h.stop
  const earned = (h: Held, out: number) => {
    const r = resultOf(h.side, h.entry, h.stop, out)
    return h.half == null ? r : (r + resultOf(h.side, h.entry, h.stop, targetOf(h))) / 2
  }
  const halved = (h: Held) => (h.half == null ? {} : { half: d[h.half]!.time })
  const average = (i: number) => { let sum = 0; for (let j = i - 199; j <= i; j++) sum += d[j]!.close; return sum / 200 }
  /** The fill when day i touches an exit, at the open if the day began beyond it. */
  const left = (i: number, side: number, level: number) => {
    const c = d[i]!
    if (side * (side > 0 ? c.low : c.high) > side * level) return null
    return side * c.open < side * level ? c.open : level
  }
  /** A stop order on day i. `out` is set when the same day also reached the stop. */
  const fill = (i: number, side: 1 | -1, level: number): (Held & { out: number | null }) | null => {
    const c = d[i]!
    if (side * (side > 0 ? c.high : c.low) < side * level) return null
    const entry = side * c.open > side * level ? c.open : level
    const stop = entry - side * 2 * N[i - 1]!
    return { at: i, side, entry, stop, out: side * (side > 0 ? c.low : c.high) <= side * stop ? stop : null }
  }
  const closed: LegendTrade[] = []
  const done = (h: Held, i: number, out: number) => closed.push({ opened: d[h.at]!.time, side: h.side, entry: h.entry, stop: h.stop, closed: d[i]!.time, out, r: earned(h, out), ...halved(h) })
  let held: Held | null = null
  // System 1 skips a breakout when the one before it, taken or not, would have won.
  let last: Held | null = null
  let won = false
  let orders: Order[] = []
  for (let i = steady ? 200 : 60; i < d.length; i++) {
    const known = won
    orders = []
    if (last) {
      const out = left(i, last.side, exitOf(last, i))
      if (out != null) { won = last.side * (out - last.entry) > 0; last = null }
    }
    let busy = held != null
    if (held) {
      const out = left(i, held.side, exitOf(held, i))
      if (out != null) { done(held, i, out); held = null }
      else if (steady && held.half == null && held.side * (held.side > 0 ? d[i]!.high : d[i]!.low) >= held.side * targetOf(held)) held.half = i
    }
    if (!busy) {
      const span = skip && known ? 55 : enter
      const up = d[i - 1]!.close * 2 > high(enter, i) + low(enter, i)
      const trend = steady ? Math.sign(d[i - 1]!.close - average(i - 1)) : 0
      orders = ([1, -1] as const).filter((side) => !steady || side === trend).map((side) => ({ side, price: edge(span, i, side), stop: edge(span, i, side) - side * 2 * N[i - 1]! }))
      for (const o of up ? orders : [...orders].reverse()) {
        const f = fill(i, o.side, o.price)
        if (!f) continue
        if (f.out != null) done(f, i, f.out)
        else held = f
        busy = true
        break
      }
      if (busy) orders = []
    }
    if (skip && !last) for (const side of [1, -1] as const) {
      const f = fill(i, side, edge(enter, i, side))
      if (!f) continue
      if (f.out != null) won = false
      else last = f
      break
    }
  }
  const now = d.at(-1)!.close
  const h = held as Held | null
  return { open: h ? [{ opened: d[h.at]!.time, side: h.side, entry: h.entry, stop: h.stop, closed: null, out: now, r: earned(h, now), exit: exitOf(h, d.length - 1), ...halved(h), ...(steady && h.half == null ? { target: targetOf(h) } : {}) }] : [], closed, orders }
}

/** Nine buys-only Donchian trades. Decided on closed days and filled at the next open. */
function ensemble(d: Day[]): Omit<LegendState, 'id'> {
  const closed: LegendTrade[] = []
  const open: LegendState['open'] = []
  const now = d.at(-1)!.close
  for (const k of PARTS) {
    const reach = (i: number) => { let [a, b] = [-Infinity, Infinity]; for (let j = i - k + 1; j <= i; j++) { a = Math.max(a, d[j]!.close); b = Math.min(b, d[j]!.close) } return { top: a, mid: (a + b) / 2 } }
    let held: (Held & { mid: number }) | null = null
    for (let i = k + 1; i < d.length; i++) {
      const before = d[i - 1]!.close
      const r = reach(i - 1)
      const open = d[i]!.open
      if (held) {
        if (before < held.mid) {
          closed.push({ opened: d[held.at]!.time, side: 1, entry: held.entry, stop: held.stop, closed: d[i]!.time, out: open, r: resultOf(1, held.entry, held.stop, open), part: k })
          held = null
        } else held.mid = Math.max(held.mid, r.mid)
      }
      if (!held && before >= r.top && open > r.mid) held = { at: i, side: 1, entry: open, stop: r.mid, mid: r.mid }
    }
    if (held) open.push({ opened: d[held.at]!.time, side: 1, entry: held.entry, stop: held.stop, closed: null, out: now, r: resultOf(1, held.entry, held.stop, now), part: k, exit: held.mid })
  }
  closed.sort((a, b) => a.opened - b.opened || a.part! - b.part!)
  return { open, closed, orders: [] }
}

/** All of them, from daily candles whose last one may still be forming. Nothing when days are missing or too few. */
export function legends(days: Day[]): LegendState[] | null {
  if (days.length < ENOUGH || days.some((c, i) => i > 0 && c.time - days[i - 1]!.time !== DAY)) return null
  return [
    { id: 'steady', ...turtle(days, 20, 10, true, true) },
    { id: 'turtle20', ...turtle(days, 20, 10, true) },
    { id: 'turtle55', ...turtle(days, 55, 20, false) },
    { id: 'ensemble', ...ensemble(days) },
  ]
}

/** One line for a strategy that may hold several parts. */
export function sumUp(s: LegendState): { side: 1 | -1; entry: number; exits: [number, number]; r: number; n: number; since: number } | null {
  if (!s.open.length) return null
  const n = s.open.length
  const exits = s.open.map((t) => t.exit)
  return { side: s.open[0]!.side, entry: s.open.reduce((a, t) => a + t.entry, 0) / n, exits: [Math.min(...exits), Math.max(...exits)], r: s.open.reduce((a, t) => a + t.r, 0) / n, n, since: Math.min(...s.open.map((t) => t.opened)) }
}
