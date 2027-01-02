/*
 * GAMA: five public strategies for Bitcoin, side by side. PAPER ONLY: nothing here can send an order.
 * The rules are the ones tested in research/popular (keltner, rsi2, halving, dca) and research/scalps (scalp).
 */
import type { Candle } from './events'

export const M5 = 300_000
export const HOUR = 3_600_000
export const DAY = 86_400_000
/** Fee and slippage of one fill, as in the tests. Funding is not in the results shown live. */
export const COST = 0.0007

export const IDS = ['keltner', 'rsi2', 'halving', 'scalp', 'dca'] as const
export type StrategyId = (typeof IDS)[number]
/** The ones GAMA may put forward by itself. The scalp lost money in its test, and the bot can lose most of the account. */
const PICKS: StrategyId[] = ['keltner', 'rsi2', 'halving']

export type Bar = Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close'>
export interface Trade {
  dir: 1 | -1
  opened: number
  entry: number
  /** Null when the tested rule has no stop. */
  stop: number | null
  closed: number | null
  out: number | null
}
export interface Plan {
  dir: 1 | -1
  price: number
  stop: number | null
  target: number | null
  need: string
}
export interface Strategy {
  id: StrategyId
  /** OFF: candles are missing or too few. */
  state: 'OPEN' | 'WAIT' | 'OFF'
  open: Trade | null
  /** The price that ends the open trade now, and in words when it counts. */
  exit: { price: number | null; text: string } | null
  target: number | null
  plans: Plan[]
  /** Why there is no plan, or what is special now. */
  note: string
  trades: Trade[]
  /** The trade is new and price is still close to its entry. */
  enter: boolean
}

const blank = (id: StrategyId, state: Strategy['state'] = 'OFF', note = 'Some candles are missing, so nothing is decided.'): Strategy => ({ id, state, open: null, exit: null, target: null, plans: [], note, trades: [], enter: false })
const whole = (c: Bar[], step: number) => c.every((x, i) => i === 0 || x.time - c[i - 1]!.time === step)
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length

/** The price move in the direction of the trade, after both fills. */
export const moveOf = (t: Trade, price = t.out!) => t.dir * (price / t.entry - 1) - 2 * COST

/** Price may be a quarter of `unit` ahead of the entry and half of it behind. */
const close = (dir: number, entry: number, price: number, unit: number) => {
  const gone = (dir * (price - entry)) / unit
  return gone <= 0.25 && gone >= -0.5
}

/** Average true range. */
function ranges(c: Bar[], n: number): number[] {
  const out: number[] = []
  let sum = 0
  c.forEach((x, i) => {
    const before = c[i - 1]?.close ?? x.close
    const tr = i === 0 ? x.high - x.low : Math.max(x.high, before) - Math.min(x.low, before)
    sum += tr
    out.push(i < n - 1 ? NaN : i === n - 1 ? sum / n : (out[i - 1]! * (n - 1) + tr) / n)
  })
  return out
}

/* Keltner breakout, buys only: a daily close above the 20-day average plus two ranges, until a close below the average. */

export function keltner(d: Bar[], now: number): Strategy {
  const done = d.filter((c) => c.time + DAY <= now)
  if (done.length < 120 || !whole(done, DAY)) return blank('keltner')
  const range = ranges(done, 20)
  const mid: number[] = []
  const trades: Trade[] = []
  let open: Trade | null = null
  done.forEach((c, i) => {
    mid.push(i < 19 ? NaN : i === 19 ? mean(done.slice(0, 20).map((x) => x.close)) : mid[i - 1]! + (2 / 21) * (c.close - mid[i - 1]!))
    if (i < 19) return
    const gap = c.close - mid[i]!
    if (open && gap <= 0) { Object.assign(open, { closed: c.time + DAY, out: c.close }); open = null }
    else if (!open && gap > 2 * range[i]!) trades.push((open = { dir: 1, opened: c.time + DAY, entry: c.close, stop: mid[i]!, closed: null, out: null }))
  })
  const last = done.at(-1)!
  const m = mid.at(-1)!
  const price = d.at(-1)!.close
  const held = open as Trade | null
  if (held) return { ...blank('keltner', 'OPEN', ''), open: held, trades, exit: { price: m, text: 'The 20-day average. It counts when the day closes below it.' }, enter: now - held.opened < DAY && close(1, held.entry, price, held.entry - held.stop!) }
  // The lowest close of today that would open a trade.
  const today = d.at(-1)!.time > last.time ? d.at(-1)! : null
  const midAt = (x: number) => m + (2 / 21) * (x - m)
  const enters = (x: number) => x - midAt(x) > (2 * (range.at(-1)! * 19 + Math.max(today?.high ?? x, x, last.close) - Math.min(today?.low ?? x, x, last.close))) / 20
  let [low, high] = [m, m + 20 * range.at(-1)! + Math.abs(last.close - m)]
  for (let k = 0; k < 60; k++) { const x = (low + high) / 2; if (enters(x)) high = x; else low = x }
  return { ...blank('keltner', 'WAIT', ''), trades, plans: [{ dir: 1, price: high, stop: midAt(high), target: null, need: 'if the day closes above' }] }
}

/* RSI(2), buys only: above the 200-day average and RSI of 2 days under 10, until a close above the 5-day average. No stop. */

export function rsi2(d: Bar[], now: number): Strategy {
  const done = d.filter((c) => c.time + DAY <= now)
  if (done.length < 260 || !whole(done, DAY)) return blank('rsi2')
  const c = done.map((x) => x.close)
  const avg = (n: number, i: number) => { let s = 0; for (let j = i - n + 1; j <= i; j++) s += c[j]!; return s / n }
  const trades: Trade[] = []
  let open: Trade | null = null
  // The first average is over the first two days, and the first of them has no change.
  let up = Math.max(c[1]! - c[0]!, 0) / 2
  let down = Math.max(c[0]! - c[1]!, 0) / 2
  for (let i = 2; i < c.length; i++) {
    const g = c[i]! - c[i - 1]!
    up = (up + Math.max(g, 0)) / 2
    down = (down + Math.max(-g, 0)) / 2
    if (i < 199) continue
    if (open && c[i]! > avg(5, i)) { Object.assign(open, { closed: done[i]!.time + DAY, out: c[i]! }); open = null }
    if (!open && c[i]! > avg(200, i) && 100 * up < 10 * (up + down)) trades.push((open = { dir: 1, opened: done[i]!.time + DAY, entry: c[i]!, stop: null, closed: null, out: null }))
  }
  const held = open as Trade | null
  if (held) return { ...blank('rsi2', 'OPEN', ''), open: held, trades, exit: { price: mean(c.slice(-4)), text: 'Sell when the day closes above this.' }, target: mean(c.slice(-4)), enter: now - held.opened < DAY && close(1, held.entry, d.at(-1)!.close, ranges(done, 20).at(-1)!) }
  // Today's close has to be under `dip` for the RSI and over `trend` for the 200-day average.
  const last = c.at(-1)!
  const dip = down > 9 * up ? last + down / 9 - up : last + down - 9 * up
  const trend = mean(c.slice(-199))
  if (dip <= trend) return { ...blank('rsi2', 'WAIT', last > trend ? 'No dip can be a buy today: it would have to fall below the 200-day average.' : 'Waiting for an uptrend. Price has to be above the 200-day average first.'), trades }
  return { ...blank('rsi2', 'WAIT', `The close also has to stay above ${Math.round(trend).toLocaleString('en-US')}, the 200-day average.`), trades, plans: [{ dir: 1, price: dip, stop: null, target: null, need: 'if the day closes below' }] }
}

/* Halving: hold from 500 days before a halving until 500 days after it. No stop. */

/** The last three halvings, and the next one, which is an estimate. */
export const HALVINGS = [Date.UTC(2016, 6, 9), Date.UTC(2020, 4, 11), Date.UTC(2024, 3, 20), Date.UTC(2024, 3, 20) + 1458 * DAY]

export function halving(d: Bar[], now: number): Strategy {
  if (d.length < 2 || !whole(d, DAY)) return blank('halving')
  const at = (time: number) => d.find((c) => c.time + DAY === time)?.close ?? null
  const trades: Trade[] = []
  let open: Trade | null = null
  let ends = 0
  for (const h of HALVINGS) {
    const [from, to] = [h - 500 * DAY, h + 500 * DAY]
    const entry = at(from)
    if (now < from || entry === null) continue
    const t: Trade = { dir: 1, opened: from, entry, stop: null, closed: now >= to ? to : null, out: now >= to ? at(to) : null }
    trades.push(t)
    if (now < to) { open = t; ends = to }
  }
  const held = open as Trade | null
  const day = (x: number) => new Date(x).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  if (held) return { ...blank('halving', 'OPEN', 'The date of the next halving is an estimate.'), open: held, trades, exit: { price: null, text: `About ${day(ends)}, 500 days after the next halving.` }, enter: now - held.opened < 3 * DAY && Math.abs(d.at(-1)!.close / held.entry - 1) < 0.03 }
  const next = HALVINGS.map((h) => h - 500 * DAY).find((x) => x > now)
  return { ...blank('halving', 'WAIT', next ? `The next buy is about ${day(next)}.` : 'The next halving is not in the app yet.'), trades }
}

/* Small-target scalp on 5-minute candles: a dip in an uptrend or a jump in a downtrend, target 0.3%, stop 1.2%, 12 hours at most. */

export const SCALP = { target: 0.003, stop: 0.012, bars: 144, warm: 2016 } as const

export function scalp(m5: Bar[], now: number): Strategy {
  const done = m5.filter((c) => c.time + M5 <= now)
  if (done.length < SCALP.warm + 2 || !whole(done, M5)) return blank('scalp')
  const moving = m5.find((c) => c.time === done.at(-1)!.time + M5)
  const bars = moving ? [...done, moving] : done
  const trades: Trade[] = []
  let [mid, up, down] = [done[0]!.close, 0, 0]
  let open: Trade | null = null
  let signal: 1 | -1 | 0 = 0
  let end = 0
  for (let i = 1; i < bars.length; i++) {
    const c = bars[i]!
    if (!open && signal) {
      trades.push((open = { dir: signal, opened: c.time, entry: c.open, stop: c.open * (1 - signal * SCALP.stop), closed: null, out: null }))
      end = i + SCALP.bars - 1
    }
    if (open) {
      const { dir, entry, stop } = open as Trade
      const goal = entry * (1 + dir * SCALP.target)
      // A candle that reaches both counts as a loss.
      const out = dir * (dir > 0 ? c.low : c.high) <= dir * stop! ? (dir * c.open < dir * stop! ? c.open : stop!) : dir * (dir > 0 ? c.high : c.low) >= dir * goal ? goal : i === end && i < done.length ? c.close : null
      if (out !== null) { Object.assign(open, { closed: c.time + M5, out }); open = null }
    }
    if (i >= done.length) break
    const g = c.close - bars[i - 1]!.close
    mid += (2 / 601) * (c.close - mid)
    up += (Math.max(g, 0) - up) / 14
    down += (Math.max(-g, 0) - down) / 14
    const r = (100 * up) / Math.max(up + down, 1e-12)
    signal = i < SCALP.warm ? 0 : c.close > mid && r < 35 ? 1 : c.close < mid && r > 65 ? -1 : 0
  }
  const held = open as Trade | null
  const price = bars.at(-1)!.close
  if (held) return { ...blank('scalp', 'OPEN', ''), open: held, trades, exit: { price: held.stop, text: 'The stop. It also ends after 12 hours.' }, target: held.entry * (1 + held.dir * SCALP.target), enter: now - held.opened < 3 * M5 && close(held.dir, held.entry, price, held.entry * SCALP.target) }
  // The close of the running candle that would open a trade.
  const last = done.at(-1)!.close
  const dir = last > mid ? 1 : -1
  const [with_, against] = dir > 0 ? [up, down] : [down, up]
  // RSI under 35 for a buy: 65 parts of rises against 35 parts of falls. A sell is the same the other way round.
  const need = ((65 / 35) * 13 * with_) - 13 * against
  const level = need > 0 ? last - dir * need : last + dir * 13 * ((35 / 65) * against - with_)
  const plan: Plan = { dir, price: level, stop: level * (1 - dir * SCALP.stop), target: level * (1 + dir * SCALP.target), need: dir > 0 ? 'if 5m closes below' : 'if 5m closes above' }
  return dir * (level - mid) <= 0 ? { ...blank('scalp', 'WAIT', 'Waiting for a smaller dip or jump on the right side of the long average.'), trades } : { ...blank('scalp', 'WAIT', ''), trades, plans: [plan] }
}

/* DCA bot with doubling (martingale), no leverage: buys more at every 2% down, sells all at 1.5% above the average cost. */

export const UNITS = [1, 2, 4, 8, 16, 32]
/** The paper bot begins anew with each year, so that every device sees the same one. */
export const yearStart = (now: number) => Date.UTC(new Date(now).getUTCFullYear(), 0, 1)

export interface Dca extends Strategy { bought: number; used: number }

export function dca(hours: Bar[], now: number): Dca {
  const c = hours.filter((x) => x.time >= yearStart(now))
  if (!c.length || c[0]!.time !== yearStart(now) || !whole(c, HOUR)) return { ...blank('dca'), bought: 0, used: 0 }
  const trades: Trade[] = []
  let [cash, base, cost, qty, k, first, goal, since] = [1, 1, 0, 0, 0, 0, 0, 0]
  const buy = (price: number) => {
    const part = (base * UNITS[k]!) / 63
    cash -= part
    cost += part
    qty += (part * (1 - COST)) / price
    k++
    goal = (cost / qty) * 1.015
  }
  for (const x of c) {
    if (k === 0) { first = x.open; base = cash; cost = 0; qty = 0; since = x.time; buy(first); continue }
    // Within an hour the fall comes first, and the target counts only if nothing was bought in it.
    const before = k
    while (k < 6 && x.low <= first * (1 - 0.02 * k)) buy(first * (1 - 0.02 * k))
    if (k === before && x.high >= goal) {
      cash += qty * goal * (1 - COST)
      trades.push({ dir: 1, opened: since, entry: cost / qty, stop: null, closed: x.time + HOUR, out: goal })
      k = 0
    }
  }
  if (k === 0) return { ...blank('dca', 'WAIT', 'A deal has just closed. The next one begins with the new hour.'), trades, bought: 0, used: 0 }
  const open: Trade = { dir: 1, opened: since, entry: cost / qty, stop: null, closed: null, out: null }
  trades.push(open)
  const plans = UNITS.slice(k).map((_, j): Plan => ({ dir: 1, price: first * (1 - 0.02 * (k + j)), stop: null, target: null, need: `BUY ${k + j + 1} AT` }))
  return { ...blank('dca', 'OPEN', k === 6 ? 'All money is in. It can only wait now, and there is no stop.' : ''), open, trades, plans, target: goal, exit: { price: goal, text: 'Sell everything here. There is no stop.' }, bought: k, used: cost / base }
}

export interface GamaData { days: Bar[]; hours: Bar[]; m5: Bar[] }
export interface GamaView {
  all: Record<StrategyId, Strategy> & { dca: Dca }
  /** The setup that fits best now. */
  pick: StrategyId
  price: number | null
  /** False: prices are old, so nothing can be entered. */
  fresh: boolean
}

/** A new trade first, then a running one, then the plan closest to the price. */
function pickOf(all: GamaView['all'], price: number | null): StrategyId {
  const fresh = PICKS.find((id) => all[id].enter)
  if (fresh) return fresh
  // The halving trade runs for years, so it does not hide the others.
  const quick = PICKS.filter((id) => id !== 'halving')
  const open = quick.find((id) => all[id].state === 'OPEN')
  if (open) return open
  const far = (id: StrategyId) => Math.min(Infinity, ...all[id].plans.map((p) => Math.abs(p.price / (price ?? p.price) - 1)))
  return quick.reduce((a, b) => (far(b) < far(a) ? b : a))
}

export function gamaView(data: GamaData, now: number): GamaView {
  const { days, hours, m5 } = data
  const newest = m5.at(-1)
  // A new 5-minute candle should be there soon after the last one closed.
  const fresh = newest !== undefined && now - newest.time < 2 * M5 && (days.at(-1)?.time ?? 0) + DAY > now
  const all = { keltner: keltner(days, now), rsi2: rsi2(days, now), halving: halving(days, now), scalp: scalp(m5, now), dca: dca(hours, now) }
  if (!fresh) for (const id of IDS) all[id].enter = false
  const price = newest?.close ?? days.at(-1)?.close ?? null
  return { all, pick: pickOf(all, price), price, fresh }
}
