import type { Candle } from './events'

export const M5 = 300_000
const DAY = 86_400_000
/** The rules, the same as in research/gama/test.py. */
export const GAMA = { channel: 55, stop: 0.015, target: 0.02, leverage: 50, cost: 0.0012, start: 100, goal: 100_000, bust: 5, days: 30 } as const
/** The rules were frozen here, and the first paper run began. */
export const GAMA_FROM = Date.UTC(2027, 0, 2, 10)
/** Read before a run begins, so that a trade already running is known. It is always the same stretch, so every device agrees. */
const WARM = 3 * DAY
/** A new 5-minute candle should arrive well inside this time after the last one closed. */
const LATE = M5 + 3 * 60_000

export type Bar = Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close'>
export interface GamaTrade {
  dir: 1 | -1
  opened: number
  entry: number
  stop: number
  target: number
  closed: number | null
  out: number | null
  why: 'stop' | 'target' | null
}

/** The price move of a trade in its direction, after fees and slippage. */
export const moveOf = (t: GamaTrade, price = t.out!) => t.dir * (price / t.entry - 1) - GAMA.cost
/** What the balance is multiplied by. At 50x a loss can never be more than everything. */
export const growth = (move: number) => Math.max(0, 1 + GAMA.leverage * move)

/** The highest high and lowest low of the last 55 candles, or null if there are not enough without a gap. */
export function channel(bars: Bar[], end = bars.length): { high: number; low: number } | null {
  const from = end - GAMA.channel
  if (from < 0 || bars[end - 1]!.time - bars[from]!.time !== (GAMA.channel - 1) * M5) return null
  let high = -Infinity
  let low = Infinity
  for (let i = from; i < end; i++) {
    high = Math.max(high, bars[i]!.high)
    low = Math.min(low, bars[i]!.low)
  }
  return { high, low }
}

/** Closes the trade if this candle reaches its stop or target. If it reaches both, the stop counts. */
function exit(t: GamaTrade, bar: Bar): boolean {
  const long = t.dir === 1
  const end = (out: number, why: 'stop' | 'target') => {
    Object.assign(t, { out, why, closed: bar.time + M5 })
    return true
  }
  // A candle that opens beyond the stop is filled at that worse price.
  if (long ? bar.low <= t.stop : bar.high >= t.stop) return end(long ? Math.min(bar.open, t.stop) : Math.max(bar.open, t.stop), 'stop')
  if (long ? bar.high >= t.target : bar.low <= t.target) return end(t.target, 'target')
  return false
}

/** Every trade of the rule, one at a time. `closed` are finished 5-minute candles in order, `moving` is the one still running. */
export function replay(closed: Bar[], moving: Bar | null = null): GamaTrade[] {
  const trades: GamaTrade[] = []
  const bars = moving ? [...closed, moving] : closed
  let open: GamaTrade | null = null
  for (let i = 1; i < bars.length; i++) {
    const bar = bars[i]!
    if (!open) {
      const before = bars[i - 1]!
      const c = bar.time - before.time === M5 ? channel(bars, i - 1) : null
      const near = c !== null && before.time - bars[i - 2]!.time === M5
      const dir = !near ? 0 : before.close > c.high ? 1 : before.close < c.low ? -1 : 0
      if (dir === 0) continue
      open = { dir, opened: bar.time, entry: bar.open, stop: bar.open * (1 - dir * GAMA.stop), target: bar.open * (1 + dir * GAMA.target), closed: null, out: null, why: null }
      trades.push(open)
    }
    if (exit(open, bar)) open = null
  }
  return trades
}

export interface GamaRun {
  n: number
  from: number
  to: number
}
/** A run is 30 days with a fresh $100, like each run of the back-test. */
export function runAt(now: number): GamaRun {
  const n = Math.max(0, Math.floor((now - GAMA_FROM) / (GAMA.days * DAY)))
  const from = GAMA_FROM + n * GAMA.days * DAY
  return { n: n + 1, from, to: from + GAMA.days * DAY }
}
export const loadFrom = (now: number) => runAt(now).from - WARM

export type Account = 'RUNNING' | 'GOAL' | 'BUST'
/** The trades of a run with the balance after each one. Nothing counts after the goal or after the money is gone. */
export function account(trades: GamaTrade[], run: GamaRun) {
  let balance: number = GAMA.start
  let status: Account = 'RUNNING'
  const rows: { trade: GamaTrade; balance: number }[] = []
  for (const trade of trades) {
    if (trade.opened < run.from || trade.closed === null || trade.closed > run.to) continue
    balance *= growth(moveOf(trade))
    rows.push({ trade, balance })
    if (balance >= GAMA.goal) status = 'GOAL'
    else if (balance < GAMA.bust) status = 'BUST'
    if (status !== 'RUNNING') break
  }
  return { balance, status, rows, won: rows.filter((r) => r.trade.why === 'target').length }
}

export interface GamaView {
  /** STALE: prices are old, so nothing is decided. */
  state: 'OPEN' | 'WAIT' | 'STALE'
  open: GamaTrade | null
  /** The open trade belongs to this run, so it moves the balance. */
  counts: boolean
  price: number | null
  /** Where the running candle has to close to open a trade. */
  levels: { high: number; low: number } | null
  closes: number | null
  trades: GamaTrade[]
  run: GamaRun
  started: boolean
  balance: number
  /** The balance if the open trade were closed now. */
  worth: number
  status: Account
  rows: { trade: GamaTrade; balance: number }[]
  won: number
  lastClosed: number | null
}

/** `candles` are 5-minute candles in order; the last one may still be moving. */
export function gamaView(candles: Bar[], now: number): GamaView {
  const closed = candles.filter((c) => c.time + M5 <= now)
  const moving = candles.find((c) => c.time <= now && c.time + M5 > now) ?? null
  const last = closed.at(-1) ?? null
  const price = moving?.close ?? last?.close ?? null
  const fresh = last !== null && now - (last.time + M5) <= LATE
  const trades = replay(closed, moving)
  const tail = trades.at(-1)
  const open = tail && tail.closed === null ? tail : null
  const run = runAt(now)
  const a = account(trades, run)
  const counts = open !== null && open.opened >= run.from && a.status === 'RUNNING'
  return {
    state: !fresh ? 'STALE' : open ? 'OPEN' : 'WAIT',
    open, counts, price,
    levels: open ? null : channel(closed),
    closes: moving ? moving.time + M5 : null,
    trades, run, started: now >= run.from,
    ...a,
    worth: counts && price !== null ? a.balance * growth(moveOf(open, price)) : a.balance,
    lastClosed: last ? last.time + M5 : null,
  }
}
