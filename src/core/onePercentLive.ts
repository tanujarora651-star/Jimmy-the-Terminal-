import { H4, OnePercent, PAPER, bodyPct, netOf, qualifies, rOf, type Bar, type Config, type Decision, type Setup } from './onePercent.ts'

/** The rules were frozen here. Only setups signalled after this count as a forward test. */
export const PAPER_FROM = Date.UTC(2027, 0, 1, 12)
/** The engine reads this far back so that a trade already running is known. */
export const WARM_FROM = PAPER_FROM - 365 * 86_400_000
/** Earlier candles are only used for the 200-day average. */
export const LOAD_FROM = WARM_FROM - 1200 * H4
/** A new 4-hour candle should arrive well inside this time after the last one closed. */
const LATE = H4 + 10 * 60_000

export interface Seen {
  time: number
  body: number
  side: 'LONG' | 'SHORT'
}

export interface LiveView {
  decision: Decision
  /** WAITING: a breakout order is live. OPEN: in a trade. NONE: nothing to do. */
  state: 'WAITING' | 'OPEN' | 'NONE' | 'STALE'
  reason: string
  entry: number | null
  stop: number | null
  /** Shared trailing stop, once it has moved from the first stop. */
  trailed: boolean
  targets: { leg: 1 | 2; price: number; done: boolean }[]
  second: { state: 'NOT YET' | 'WAITING' | 'FILLED'; price: number | null }
  expires: number | null
  /** Profit or loss of the open trade at the current price, in R. */
  openR: number | null
  since: number | null
  price: number | null
  /** The moving candle, and whether it would qualify if it closed now. */
  forming: { body: number; side: 'LONG' | 'SHORT'; qualifies: boolean; closes: number } | null
  lastClosed: number | null
  fresh: boolean
  recent: Seen[]
  journal: { closed: Setup[]; before: Setup[]; net: number; wins: number; equity: number }
  multiplier: number
  /** The 200-day average, for the version that uses it. */
  average: number | null
  /** With nothing to do: where the moving candle has to close to set up a trade. */
  needs: { side: 'LONG' | 'SHORT'; price: number }[]
  /** The order that would be placed if the moving candle closed now. Not a trade yet. */
  preview: { side: 'LONG' | 'SHORT'; entry: number; stop: number; target: number } | null
  /** The setup that is open now, for drawing. */
  open: Setup | null
}

const side = (bar: Bar): 'LONG' | 'SHORT' => (bar.close >= bar.open ? 'LONG' : 'SHORT')

/** `candles` are 4-hour candles in order; the last one may still be moving. */
export function liveView(candles: Bar[], now: number, cfg: Config = PAPER): LiveView {
  // The app never runs the loss multiplier or isolated high leverage, whatever it is given.
  if (cfg.sizing.kind !== 'risk') throw new Error('Paper mode only allows fixed-risk sizing')
  const closed = candles.filter((c) => c.time + H4 <= now)
  const moving = candles.find((c) => c.time <= now && c.time + H4 > now) ?? null
  const build = () => {
    const e = new OnePercent(cfg)
    for (const bar of closed) {
      if (bar.time < WARM_FROM) e.learn(bar)
      else e.step(bar)
    }
    return e
  }
  const e = build()
  const last = closed.at(-1) ?? null
  const price = moving?.close ?? last?.close ?? null
  const fresh = Boolean(last && now - (last.time + H4) <= LATE)
  const mine = e.closed.filter((s) => s.signal >= PAPER_FROM)
  const base: LiveView = {
    decision: 'NO TRADE', state: 'NONE', reason: '', entry: null, stop: null, trailed: false, targets: [],
    second: { state: 'NOT YET', price: null }, expires: null, openR: null, since: null, price,
    forming: moving ? { body: bodyPct(moving), side: side(moving), qualifies: qualifies(moving, cfg.rules), closes: moving.time + H4 } : null,
    lastClosed: last ? last.time + H4 : null, fresh,
    recent: closed.filter((c) => qualifies(c, cfg.rules)).slice(-5).reverse().map((c) => ({ time: c.time + H4, body: bodyPct(c), side: side(c) })),
    journal: { closed: mine, before: e.closed.filter((s) => s.signal < PAPER_FROM), net: mine.reduce((a, s) => a + netOf(s), 0), wins: mine.filter((s) => netOf(s) > 0).length, equity: e.equity },
    multiplier: e.multiplier,
    average: e.average, needs: [], preview: null, open: null,
  }
  if (!last) return { ...base, state: 'STALE', reason: 'No 4-hour candles yet.' }
  if (!fresh) return { ...base, state: 'STALE', reason: 'Prices are old, so there is no decision until they update.' }

  // See what the moving candle has already triggered, on a copy.
  let now4h = e
  if (moving) {
    now4h = build()
    now4h.live(moving)
  }
  const s = now4h.setup && now4h.size() > 0 ? now4h.setup : null
  if (s) {
    const first = s.legs[0]!
    const wait = now4h.orders.find((o) => o.leg === 2)
    const two = s.legs.find((l) => l.n === 2)
    return {
      ...base,
      decision: s.dir === 1 ? 'LONG' : 'SHORT', state: 'OPEN',
      reason: 'The paper trade is open. Too late to join it.',
      entry: first.price, stop: s.stop, trailed: s.stop !== s.firstStop,
      targets: s.legs.map((l) => ({ leg: l.n, price: l.target, done: l.half })),
      second: two ? { state: 'FILLED', price: two.price } : wait ? { state: 'WAITING', price: wait.price } : { state: 'NOT YET', price: null },
      expires: wait ? wait.expires : null,
      openR: price === null ? null : (netOf(s) + s.legs.reduce((a, l) => a + s.dir * (price - l.price) * l.left, 0)) / s.risk,
      since: first.time,
      open: s,
    }
  }
  if (moving && !e.setup && !e.orders.length) {
    const up = moving.open * (1 + cfg.rules.minBody / 100)
    const down = moving.open * (1 - cfg.rules.minBody / 100)
    const average = e.average
    const longs = !cfg.rules.trend || (average !== null && Math.max(up, average) < moving.open * (1 + cfg.rules.maxBody / 100))
    const shorts = !cfg.rules.trend || (average !== null && Math.min(down, average) > moving.open * (1 - cfg.rules.maxBody / 100))
    if (longs) base.needs.push({ side: 'LONG', price: average === null ? up : Math.max(up, average) })
    if (shorts) base.needs.push({ side: 'SHORT', price: average === null ? down : Math.min(down, average) })
    const trial = build()
    trial.step(moving)
    const order = trial.orders.find((o) => o.leg === 1)
    if (order) base.preview = { side: order.dir === 1 ? 'LONG' : 'SHORT', entry: order.price, stop: order.stop, target: order.target }
  }
  if (now4h.setup) {
    const r = rOf(now4h.setup)
    return { ...base, reason: `The last paper trade just closed at about ${r >= 0 ? '+' : '−'}$${Math.abs(r).toFixed(2)}.` }
  }
  const order = now4h.orders.find((o) => o.leg === 1)
  if (order) {
    return {
      ...base,
      decision: order.dir === 1 ? 'LONG' : 'SHORT', state: 'WAITING',
      reason: `Only if price ${order.dir === 1 ? 'rises above' : 'falls below'} the entry before this candle closes.`,
      entry: order.price, stop: order.stop, targets: [{ leg: 1, price: order.target, done: false }], expires: order.expires,
    }
  }
  const body = bodyPct(last)
  const reason = e.against
    ? e.average === null
      ? 'A candle qualified, but there are not enough candles for the 200-day average.'
      : `A candle qualified, but price is ${last.close > e.average ? 'above' : 'below'} its 200-day average, so this version skips it.`
    : e.skipped
    ? 'A candle qualified, but its risk is bigger than the last win, so the rules skip it.'
    : `The last candle moved ${body.toFixed(2)}%. It must be between ${cfg.rules.minBody}% and ${cfg.rules.maxBody}%.`
  return { ...base, reason }
}
