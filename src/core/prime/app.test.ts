import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candle } from '../events.ts'
import { PRIME_MARKETS, findSource, historyStart } from '../../venues/prime.ts'
import { M15, MINUTE } from './bars.ts'
import { MAX_RISK, closedTrades, emptyBook, record, riskState, type Book } from './journal.ts'
import { liquidityMap } from './liquidity.ts'
import { LIVE_RULES, decide, focusPlan, isOn, isOpen, mainPlan, methodOf, only, runPrime, solo, type PrimeView } from './live.ts'
import { blackBoxes, primeOverlay } from './overlay.ts'
import { PERP_COSTS } from './rules.ts'
import { resultR } from './trade.ts'

const T0 = Date.UTC(2024, 0, 1)
function walk(n: number, seed: number): Candle[] {
  let s = seed
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  let px = 40_000
  let drift = 0
  return Array.from({ length: n }, (_, i) => {
    if (i % 90 === 0) drift = (rnd() - 0.5) * 60
    const open = px
    px += (rnd() - 0.5) * (i % 11 === 0 ? 700 : 220) + drift
    return { time: T0 + i * M15, open, high: Math.max(open, px) + rnd() * 60, low: Math.min(open, px) - rnd() * 60, close: px, volume: 1 + rnd() * 9, buyVolume: 1 }
  })
}
const rows = walk(3000, 7)
const at = (i: number) => rows[i]!.time + M15
const view = (i: number, list = rows) => runPrime(list, { costs: PERP_COSTS, now: at(i) })!
// One pass through time, shared by the tests below.
const passes: PrimeView[] = []
for (let i = 2000; i < 2400; i++) passes.push(view(i))

test('a replay is the same as having stopped there, whatever happened next', () => {
  const cut = at(2100)
  const later = rows.map((c) => (c.time < cut ? c : { ...c, open: c.open * 2, high: c.high * 2, low: c.low * 2, close: c.close * 2 }))
  const then = JSON.stringify(view(2100, rows.slice(0, 2101)))
  for (const list of [rows, later]) assert.equal(JSON.stringify(runPrime(list, { costs: PERP_COSTS, now: at(2999), until: cut })), then)
})

test('minute candles after the replay moment are not used', () => {
  const cut = at(2100) + 5 * MINUTE
  const fine: Candle[] = Array.from({ length: 60 }, (_, i) => ({ time: at(2099) + i * MINUTE, open: rows[2100]!.close, high: rows[2100]!.close, low: rows[2100]!.close, close: rows[2100]!.close, volume: 1 }))
  const wild = fine.map((c) => (c.time + MINUTE <= cut ? c : { ...c, high: 1e9, low: 1 }))
  const go = (f: Candle[]) => JSON.stringify(runPrime(rows, { costs: PERP_COSTS, now: at(2999), until: cut, fine: f }))
  assert.equal(go(fine), go(wild))
})

test('no rule that failed its tests can say LONG, SHORT or WATCH', () => {
  const words = new Set<string>()
  const paper = new Set<string>()
  for (const v of passes) for (const trigger of ['early', 'safe'] as const) {
    const d = decide(v, trigger, [])
    words.add(d.word)
    paper.add(d.paper)
  }
  assert.deepEqual([...words], ['NO TRADE'])
  for (const w of ['LONG', 'SHORT', 'WATCH']) assert.ok(paper.has(w), `the paper test never said ${w}`)
})

test('a proven rule could speak, but not during a pause or on bad data', () => {
  const all = LIVE_RULES.map((r) => r.id)
  const v = passes.find((x) => ['LONG', 'SHORT'].includes(decide(x, 'safe', all).word))!
  assert.ok(v)
  assert.equal(decide(v, 'safe', all, 'Three losses in a row').word, 'NO TRADE')
  assert.equal(decide({ ...v, feed: { ...v.feed, ok: false, problems: ['Prices are old'] } }, 'safe', all).paper, 'NO TRADE')
  assert.equal(decide(null, 'safe', all).word, 'NO TRADE')
})

test('spot has no sell plans', () => {
  const v = runPrime(rows, { costs: PERP_COSTS, now: at(2999), longOnly: true })!
  assert.ok([...v.plans, ...v.ended].length > 0 && [...v.plans, ...v.ended].every((p) => p.idea.side > 0))
})

test('old prices stop everything', () => {
  const v = runPrime(rows, { costs: PERP_COSTS, now: at(2999) + 6 * 3_600_000 })!
  assert.equal(v.feed.ok, false)
  assert.equal(decide(v, 'safe', LIVE_RULES.map((r) => r.id)).word, 'NO TRADE')
})

test('each market has one plan at a time and an open trade comes first', () => {
  for (const all of passes) for (const method of ['fib', 'first'] as const) for (const trigger of ['early', 'safe'] as const) {
    const v = only(all, method)
    const open = v.ended.filter((p) => p.trigger === trigger && isOpen(p))
    assert.ok(open.length <= 1)
    if (open.length) assert.equal(mainPlan(v, trigger), open[0])
  }
})

const follow = (book: Book) => {
  const alerts: string[] = []
  const first = new Map<string, string>()
  for (const v of passes) {
    const got = record(book, 'BTC', 'Test feed', v, rows, v.asOf)
    book = got.book
    alerts.push(...got.alerts.map((a) => a.id))
    for (const e of book.entries) if (e.signal) {
      const levels = JSON.stringify([e.signal, e.top, e.bottom, e.side, e.risk, e.snapshot])
      assert.equal(first.get(e.id) ?? levels, levels, 'levels were changed afterwards')
      first.set(e.id, levels)
    }
  }
  return { book, alerts }
}
const followed = follow(emptyBook())

test('the journal keeps wins, losses and cancelled plans, and repeats no alert', () => {
  const { book, alerts } = followed
  const closed = [...closedTrades(book, 'early'), ...closedTrades(book, 'safe')]
  assert.ok(closed.some((e) => resultR(e.trade!) < 0) && closed.some((e) => resultR(e.trade!) > 0))
  assert.ok(book.entries.some((e) => e.stage === 'INVALIDATED') && book.entries.some((e) => e.stage === 'EXPIRED'))
  assert.equal(new Set(alerts).size, alerts.length)
  assert.equal(new Set(book.entries.map((e) => e.id)).size, book.entries.length)
  for (const e of closed) assert.ok(e.recorded < e.signal!.decided && e.snapshot!.every((c) => c[0]! < e.signal!.decided))
})

test('a trade first seen after its confirmation does not count', () => {
  const v = passes.find((x) => x.ended.some((p) => p.stage === 'CONFIRMED' && p.signal!.decided === x.asOf))!
  const { book } = record(emptyBook(), 'BTC', 'Test feed', v, rows, v.asOf)
  const late = book.entries.filter((e) => e.signal)
  assert.ok(late.length)
  for (const e of late) assert.deepEqual([e.forward, e.risk], [false, 0])
  assert.ok(book.entries.every((e) => e.stage !== 'STOP' && e.stage !== 'TP2'))
})

test('no paper trade risks more than the cap, and risk never grows after a loss', () => {
  const big = follow({ entries: [], riskPct: 25 }).book
  for (const b of [followed.book, big]) for (const e of b.entries) assert.ok((e.risk ?? 0) <= MAX_RISK && (e.risk ?? 0) <= 1)
  for (const e of followed.book.entries) assert.ok((e.risk ?? 0) <= 0.25 + 1e-9)
})

test('three losses in a row stop new paper risk for the day', () => {
  const loss = followed.book.entries.find((e) => e.forward && e.trade?.closed != null && e.risk && resultR(e.trade) < -0.5)!
  assert.ok(loss)
  const now = loss.trade!.closed! + MINUTE
  const book: Book = { riskPct: 0.25, entries: [1, 2, 3].map((n) => ({ ...loss, id: String(n) })) }
  assert.ok(riskState(book, loss.trigger, now).pause)
})

test('a plan that could not be followed is marked as unknown, not dropped', () => {
  const v = passes[0]!
  const old = followed.book.entries.find((e) => e.trade)!
  const open = { ...old, id: 'Test feed:gone', source: 'Test feed', stage: 'ACTIVE' as const, recorded: v.asOf - 9 * 86_400_000, trade: { ...old.trade!, closed: null as never } }
  const { book } = record({ entries: [open], riskPct: 0.25 }, 'BTC', 'Test feed', v, rows, v.asOf)
  assert.equal(book.entries.find((e) => e.id === open.id)?.lost, true)
})

test('the liquidity map gives a dollar size only to what the venue reported', () => {
  const v = passes[0]!
  const book = { bids: [{ price: v.price - 10, qty: 2 }], asks: [{ price: v.price + 10, qty: 3 }], time: 1 }
  const map = liquidityMap(v.price, v.pools, v.asOf, book, [{ price: v.price - 50, qty: 1, side: 'sell', time: 2 }])
  assert.deepEqual(new Set(map.map((r) => r.kind)), new Set(['REAL LIQUIDATION', 'ORDER BOOK', 'CHART LEVEL', 'MODEL']))
  for (const r of map) assert.equal(r.usd != null, r.kind === 'REAL LIQUIDATION' || r.kind === 'ORDER BOOK')
  assert.ok(map.every((r) => r.time > 0))
})

test('the chart gets levels inside its own candles only', () => {
  const chart = rows.slice(2221, 2400)
  const model = primeOverlay(passes.at(-1)!, chart, M15, 'safe')
  const times = [...model.zones, ...model.gaps, ...model.structure, ...model.liquidity].map((x) => x.time)
  assert.ok(times.length)
  for (const t of times) assert.ok(t >= chart[0]!.time && t <= chart.at(-1)!.time)
  for (const e of model.ema) assert.equal(e.values.length, chart.length)
})

async function offline(run: (asked: string[]) => Promise<void>, answer: (url: string) => unknown) {
  const real = globalThis.fetch
  const asked: string[] = []
  globalThis.fetch = (async (url: string) => {
    asked.push(url)
    const body = answer(url)
    return body ? new Response(JSON.stringify(body)) : new Response('', { status: 451 })
  }) as typeof fetch
  try {
    await run(asked)
  } finally {
    globalThis.fetch = real
  }
}
const market = (id: string) => PRIME_MARKETS.find((m) => m.id === id)!

test('gold, silver and oil are never replaced by another instrument', async () => {
  for (const id of ['XAU', 'XAG', 'CL', 'XAUUSD', 'DXY']) await offline(async (asked) => {
    await assert.rejects(findSource(market(id)), /not shown in its place/)
    assert.ok(asked.every((u) => !u.includes('PAXG')))
  }, () => null)
  assert.equal(market('PAXG').perp, undefined)
  assert.match(market('PAXG').note, /Not XAUUSD/)
  assert.equal(market('XAUUSD').missing, true)
})

test('a coin may use its own spot market, as a whole and with a label', async () => {
  await offline(async () => {
    const s = await findSource(market('ETH'))
    assert.deepEqual([s.kind, s.symbol, s.label], ['SPOT', 'ETHUSDT', 'Binance ETHUSDT spot'])
    assert.ok(!s.base.includes('fapi'))
  }, () => null)
})

test('the engine starts from the same candle all month', () => {
  assert.equal(historyStart(Date.UTC(2026, 5, 2)), historyStart(Date.UTC(2026, 5, 3)))
  assert.equal(new Date(historyStart(Date.UTC(2026, 5, 20))).getUTCDate(), 1)
})

test('the fib rules run beside the first ones and change nothing about them', () => {
  const keys = (v: PrimeView) => [...v.plans, ...v.ended].map((p) => p.key)
  let fibs = 0
  for (const v of passes) {
    const [fib, first] = [only(v, 'fib'), only(v, 'first')]
    assert.equal(keys(fib).length + keys(first).length, keys(v).length)
    assert.equal(new Set(keys(v)).size, keys(v).length)
    for (const p of [...first.plans, ...first.ended]) assert.ok(p.rule.startsWith('v1-') && !p.idea.leg)
    for (const p of [...fib.plans, ...fib.ended]) {
      fibs++
      assert.ok(methodOf(p.rule) === 'fib' && p.rule.endsWith('-swing'))
      // The first target is the end of the swing.
      if (p.signal) assert.equal(p.signal.tp1, p.idea.leg!.end)
      if (p.draft) assert.equal(p.draft.tp1, p.idea.leg!.end)
    }
    assert.equal(decide(fib, 'safe', []).word, 'NO TRADE')
  }
  assert.ok(fibs > 0)
})

test('the chart shows the fib zones of both swings and a channel that holds its candles', () => {
  let channels = 0
  for (const [i, v] of passes.entries()) {
    const chart = rows.slice(2000 + i - 179, 2001 + i)
    const model = primeOverlay(v, chart, M15, 'safe')
    assert.equal(model.fibs!.length, v.swings.length)
    for (const f of model.fibs!) assert.ok(f.top > f.bottom && f.time >= chart[0]!.time && f.time <= chart.at(-1)!.time)
    const c = model.channel
    if (!c) continue
    channels++
    const on = (t: number) => c.p1 + ((c.p2 - c.p1) * (t - c.t1)) / (c.t2 - c.t1)
    for (const x of chart.filter((k) => k.time >= c.t1)) assert.ok(c.offset < 0 ? x.low >= on(x.time) + c.offset - 1e-6 : x.high <= on(x.time) + c.offset + 1e-6)
  }
  assert.ok(channels > 0)
})

test('with all rules shown there is a plan in focus whenever any rule has one, and the cards follow it', () => {
  for (const v of passes.filter((_, i) => i % 5 === 0)) {
    const live = [...v.plans, ...v.ended.filter((p) => isOn(p, v.asOf))]
    const focus = focusPlan(v)
    assert.equal(Boolean(focus), live.length > 0)
    if (!focus) continue
    if (v.ended.some(isOpen)) assert.ok(isOpen(focus))
    for (const p of live) {
      assert.equal(focusPlan(v, p.key), p)
      const one = solo(v, p)
      assert.equal(mainPlan(one, p.trigger), p)
      assert.equal(decide(one, p.trigger, []).word, 'NO TRADE')
      assert.equal(decide(one, p.trigger, []).side, p.idea.side)
    }
    // Every waiting zone and every other open trade is on the chart, on any timeframe.
    for (const tf of [M15, 16 * M15]) {
      const drawn = primeOverlay(v, rows.slice(1900, 2000), tf, focus.trigger, [], focus).plans!
      for (const p of v.plans) assert.ok(drawn.some((d) => !d.open && d.top === p.idea.top && d.bottom === p.idea.bottom))
      const entry = (p: typeof focus) => p.trade?.entry ?? p.signal!.ref
      for (const p of v.ended.filter((x) => isOn(x, v.asOf))) assert.ok((focus.signal && entry(focus) === entry(p)) || drawn.some((d) => d.open && d.top === entry(p)))
    }
  }
})

test('lines keep their slope and old marks keep their time when they begin before the chart does', () => {
  let cut = 0
  for (const v of passes.filter((_, i) => i % 5 === 0)) {
    const end = rows.findIndex((c) => c.time + M15 > v.asOf)
    const long = primeOverlay(v, rows.slice(end - 900, end), M15, 'safe')
    const short = primeOverlay(v, rows.slice(end - 60, end), M15, 'safe')
    const from = rows[end - 60]!.time
    const slope = (t: (typeof long.trends)[number]) => (t.p2 - t.p1) / (t.t2 - t.t1)
    for (const t of short.trends) {
      const whole = long.trends.find((x) => x.kind === t.kind)!
      assert.ok(Math.abs(slope(t) - slope(whole)) <= Math.abs(slope(whole)) * 1e-6 + 1e-12)
      if (t.t1 > whole.t1) cut++
    }
    for (const b of v.breaks.filter((x) => x.known <= from)) assert.ok(short.structure.some((s) => s.price === b.price && s.time < from))
  }
  assert.ok(cut > 0)
})

test('a black box is a real Black Box plan, shown once, with the step its plan has reached', () => {
  const steps = new Set<string>()
  for (const v of passes) {
    const boxes = blackBoxes(v, 'both')
    assert.ok(boxes.filter((b) => b.state === 'BUY').length <= 1 && boxes.filter((b) => b.state === 'SELL').length <= 1)
    for (const b of boxes) {
      const own = [...v.plans, ...v.ended].filter((p) => p.idea.family === 'D' && p.idea.top === b.top && p.idea.bottom === b.bottom && (p.idea.side > 0) === (b.state === 'BUY'))
      assert.ok(own.length > 0 && b.top > b.bottom)
      assert.ok(b.from <= v.asOf && (b.tapTime ?? 0) <= v.asOf)
      assert.equal(b.status !== 'wait for tap', own.some((p) => p.log.some((l) => l.stage === 'TAPPED')))
      steps.add(b.status!)
    }
    // A waiting box that is left out is further away than the one shown.
    for (const p of v.plans.filter((x) => x.idea.family === 'D' && x.idea.parts.length === 2 && x.draft)) assert.ok(boxes.some((b) => (b.state === 'BUY') === (p.idea.side > 0)))
  }
  assert.ok(steps.has('wait for tap') && steps.has('tapped, wait for 15m close'), [...steps].join())
})
