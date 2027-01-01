import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candle } from '../events.ts'
import { Aggregator, DAY, H4, HOUR, M15, MINUTE, WEEK, aggregate, bucketOf, checkFeed } from './bars.ts'
import { Market } from './market.ts'
import { Planner, type Plan } from './plans.ts'
import { profileFromCandles, profileFromTrades } from './profile.ts'
import { DEFAULT, FIXED, PERP_COSTS, RULES_15, RULES_5, RULES_V4, netReward, type Idea, type Rule, type Signal, targets } from './rules.ts'
import { SessionTracker, inSession, sessionAt } from './sessions.ts'
import { Structure, ZoneBook, type Zone } from './structure.ts'
import { openTrade, resultR, stepTrade, touchTrade } from './trade.ts'

const T0 = Date.UTC(2024, 0, 1)
const bar = (time: number, open: number, high: number, low: number, close: number, volume = 1): Candle => ({ time, open, high, low, close, volume, buyVolume: volume / 2 })

export function walk(n: number, seed: number, step = M15, from = T0): Candle[] {
  let s = seed
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  let px = 40_000
  let drift = 0
  return Array.from({ length: n }, (_, i) => {
    if (i % 90 === 0) drift = (rnd() - 0.5) * 60
    const open = px
    px += (rnd() - 0.5) * (i % 11 === 0 ? 700 : 220) + drift
    return bar(from + i * step, open, Math.max(open, px) + rnd() * 60, Math.min(open, px) - rnd() * 60, px, 1 + rnd() * 9)
  })
}

interface Event { at: number; what: string }

/** Every idea, stage change and signal, stamped with the candle on which the engine said it. */
function events(rows: Candle[], rules: Rule[] = RULES_15): Event[] {
  const m = new Market(M15)
  const planners = rules.map((r) => new Planner(r, DEFAULT, PERP_COSTS))
  const out: Event[] = []
  let prev: Candle | null = null
  for (const c of rows) {
    const ideas = m.push(c)
    for (const i of ideas) out.push({ at: m.now, what: JSON.stringify(i) })
    for (const p of planners) for (const s of p.step(m, c, prev && prev.time + M15 === c.time ? prev : null, ideas)) out.push({ at: m.now, what: JSON.stringify(s) })
    prev = c
  }
  return out
}

test('nothing the engine said changes when later candles arrive, even with holes in the data', () => {
  for (const seed of [7, 99]) {
    const rows = walk(5000, seed).filter((_, i) => i % 1301 !== 700)
    const full = events(rows)
    assert.ok(full.filter((e) => e.what.includes('"decided"')).length > 100)
    for (const cut of [1500, 2777, 4100]) {
      const until = rows[cut - 1]!.time + M15
      assert.deepEqual(events(rows.slice(0, cut)), full.filter((e) => e.at <= until))
    }
  }
})

test('changing the future cannot change the past', () => {
  const rows = walk(3000, 5)
  const cut = rows[2000]!.time
  const other = rows.map((c) => (c.time < cut ? c : { ...c, open: c.open * 3, high: c.high * 3, low: c.low * 3, close: c.close * 3 }))
  const before = (list: Event[]) => list.filter((e) => e.at <= cut)
  assert.deepEqual(before(events(rows)), before(events(other)))
})

test('a larger candle appears only when its last part has closed, and never with a part missing', () => {
  const a = new Aggregator(M15, HOUR)
  const rows = walk(8, 3)
  assert.deepEqual(rows.slice(0, 4).map((c) => Boolean(a.push(c))), [false, false, false, true])
  const all = walk(96, 3)
  assert.equal(aggregate(all, M15, H4).candles.length, 6)
  const holed = aggregate(all.filter((_, i) => i !== 21), M15, H4)
  assert.equal(holed.candles.length, 5)
  assert.equal(holed.dropped, 1)
  const noEnd = aggregate(all.filter((_, i) => i !== 31), M15, H4)
  assert.ok(!noEnd.candles.some((c) => c.time === T0 + H4))
  const h = aggregate(all, M15, H4).candles[2]!
  const part = all.slice(32, 48)
  assert.deepEqual([h.open, h.high, h.low, h.close], [part[0]!.open, Math.max(...part.map((c) => c.high)), Math.min(...part.map((c) => c.low)), part.at(-1)!.close])
  assert.equal(new Date(bucketOf(Date.UTC(2024, 0, 3), WEEK)).getUTCDay(), 1)
})

test('a 30-minute candle is two real 15-minute candles', () => {
  const rows = walk(4, 8)
  const half = aggregate(rows, M15, 30 * MINUTE).candles
  assert.equal(half.length, 2)
  assert.equal(half[0]!.close, rows[1]!.close)
})

test('a swing counts only after three candles have closed to its right', () => {
  const s = new Structure(M15)
  const highs = [10, 11, 12, 20, 12, 11, 10]
  highs.forEach((h, i) => {
    s.push(bar(T0 + i * M15, h - 1, h, h - 2 - i * 0.01, h - 1))
    assert.equal(s.highs.length, i < 6 ? 0 : 1)
  })
  assert.equal(s.highs[0]!.known, T0 + 7 * M15)
  assert.equal(s.highs[0]!.time, T0 + 3 * M15)
})

/** Quiet candles, then a gap up. */
const quiet = (n = 16) => Array.from({ length: n }, (_, i) => bar(T0 + i * M15, i % 2 ? 101 : 100, 102, 99, i % 2 ? 100 : 101))

test('a gap exists from the close of its third candle, then fills and dies on what trades through it', () => {
  const s = new Structure(M15)
  for (const c of quiet()) s.push(c)
  const t = (i: number) => T0 + (16 + i) * M15
  s.push(bar(t(0), 101, 110, 101, 109))
  assert.equal(s.fresh.length, 0)
  s.push(bar(t(1), 109, 114, 106, 112))
  const gap = s.fresh.find((z) => z.kind === 'FVG')!
  assert.deepEqual([gap.bottom, gap.top, gap.known, gap.state], [102, 106, t(2), 'fresh'])
  const book = new ZoneBook()
  book.add([gap])
  book.update(bar(t(1), 109, 114, 100, 112), t(2))
  assert.equal(gap.touches, 0, 'its own candle cannot touch it')
  book.update(bar(t(2), 112, 113, 104, 110), t(3))
  assert.deepEqual([gap.state, gap.fill, gap.touches], ['tested', 0.5, 1])
  book.update(bar(t(3), 110, 111, 101, 108), t(4))
  assert.equal(gap.state, 'filled')
  assert.equal(book.live.length, 0)
  // Across a missing candle there is no gap, only missing data.
  const h = new Structure(M15)
  for (const c of quiet()) h.push(c)
  h.push(bar(t(1), 109, 114, 106, 112))
  h.push(bar(t(2), 112, 116, 111, 115))
  assert.equal(h.fresh.length, 0)
})

test('an order block needs a displacement that closes through a confirmed swing', () => {
  const build = (closeAt: number) => {
    const s = new Structure(M15)
    const rows = quiet(20)
    rows[14] = bar(rows[14]!.time, 101, 105, 99, 101)
    for (const c of rows) s.push(c)
    s.push(bar(T0 + 20 * M15, 101, closeAt + 0.5, 100.5, closeAt))
    return s
  }
  assert.equal(build(104.5).fresh.filter((z) => z.kind === 'OB').length, 0, 'a strong candle below the swing is not enough')
  const s = build(109)
  const ob = s.fresh.find((z) => z.kind === 'OB')!
  assert.equal(s.breaks.length, 1)
  assert.ok(ob.side === 1 && ob.known === T0 + 21 * M15 && ob.from < ob.known)
  const book = new ZoneBook()
  const z: Zone = { ...ob }
  book.add([z])
  book.update(bar(T0 + 21 * M15, 105, 106, 90, 95), T0 + 22 * M15)
  assert.equal(z.state, 'broken')
})

test('session hours follow summer time in each city', () => {
  // New York opens at 13:00 UTC in winter and 12:00 UTC in summer.
  assert.equal(inSession(Date.UTC(2026, 0, 14, 12, 30), 'New York'), false)
  assert.equal(inSession(Date.UTC(2026, 6, 15, 12, 30), 'New York'), true)
  // For three weeks in March New York has moved and London has not.
  assert.equal(inSession(Date.UTC(2026, 2, 18, 12, 15), 'New York'), true)
  assert.equal(inSession(Date.UTC(2026, 2, 18, 7, 30), 'London'), false)
  assert.equal(inSession(Date.UTC(2026, 3, 1, 7, 30), 'London'), true)
  assert.equal(inSession(Date.UTC(2026, 6, 15, 0), 'Asia'), true)
  assert.equal(sessionAt(Date.UTC(2026, 0, 17, 15)), 'Off hours')
  const full = walk(4 * 24, 4, M15, Date.UTC(2026, 0, 14))
  const ranges = (rows: Candle[]) => { const t = new SessionTracker(M15); return rows.flatMap((c) => t.push(c)) }
  const done = ranges(full)
  assert.deepEqual(done.map((s) => s.id).sort(), ['Asia', 'London', 'New York'])
  const london = done.find((s) => s.id === 'London')!
  const inside = full.filter((c) => c.time >= Date.UTC(2026, 0, 14, 8) && c.time < Date.UTC(2026, 0, 14, 16, 30))
  assert.equal(london.high, Math.max(...inside.map((c) => c.high)))
  assert.equal(london.known, Date.UTC(2026, 0, 14, 16, 30))
  assert.ok(!ranges(full.filter((c) => c.time !== Date.UTC(2026, 0, 14, 10))).some((s) => s.id === 'London'), 'a session with a hole has no range')
})

test('previous day levels are known only after that day', () => {
  const rows = walk(96 * 3, 12)
  const m = new Market(M15)
  for (const [i, c] of rows.entries()) {
    m.push(c)
    for (const p of m.pools) assert.ok(p.known <= m.now && p.time < m.now)
    if (i === 94) assert.ok(!m.pools.some((p) => p.label.startsWith('Previous day')))
    if (i === 95) assert.equal(m.pools.find((p) => p.label === 'Previous day high')!.price, Math.max(...rows.slice(0, 96).map((c) => c.high)))
  }
  assert.equal(m.tf.get(DAY)!.bars.length, 3)
})

test('volume profile: real trades are exact, candles are marked as an estimate', () => {
  const t = profileFromTrades([{ price: 100, qty: 1 }, { price: 105, qty: 8 }, { price: 110, qty: 1 }], 10)!
  assert.equal(t.source, 'TRADES')
  assert.ok(Math.abs(t.poc - 105.5) < 0.01)
  const c = profileFromCandles(walk(200, 6))!
  assert.equal(c.source, 'CANDLES')
  assert.ok(c.val < c.poc && c.poc < c.vah)
  const sum = c.bins.reduce((a, b) => a + b.volume, 0)
  assert.ok(Math.abs(sum - walk(200, 6).reduce((a, b) => a + b.volume, 0)) < 1e-6)
})

// A hand-made demand zone at 95.4 to 96 under a flat market near 100.
const SAFE: Rule = { id: 't', version: 'v1', family: 'D', trigger: 'safe', context: false, filter: 'none' }
function plan(after: [number, number, number, number][], rule = SAFE, params = DEFAULT): { signals: Signal[]; ended: Plan[]; open: Plan[]; start: number } {
  const m = new Market(M15)
  const planner = new Planner(rule, params, PERP_COSTS)
  const rows = Array.from({ length: 40 }, (_, i) => bar(T0 + i * M15, i % 2 ? 100.1 : 100, 100.6, 99.5, i % 2 ? 100 : 100.1))
  let prev: Candle | null = null
  for (const c of rows) { m.push(c); planner.step(m, c, prev, []); prev = c }
  const idea: Idea = { id: 'x', family: 'D', side: 1, top: 96, bottom: 95.4, created: m.now, from: T0, why: [], parts: [] }
  planner.step(m, rows.at(-1)!, prev, [idea])
  const start = m.now
  const signals: Signal[] = []
  const ended: Plan[] = []
  for (const [i, [o, h, l, c]] of after.entries()) {
    const k = bar(start + i * M15, o, h, l, c)
    m.push(k)
    signals.push(...planner.step(m, k, prev, [], (p) => ended.push(p)))
    prev = k
  }
  return { signals, ended, open: planner.plans, start }
}

test('a touch alone never opens anything: it takes the tap, the reaction and the confirming close', () => {
  const tap: [number, number, number, number] = [97, 97.2, 95.6, 95.8]
  assert.equal(plan([tap]).signals.length, 0)
  assert.equal(plan([tap]).open[0]!.stage, 'TAPPED')
  // A wick above the swing without a close is not a confirmation.
  assert.equal(plan([tap, [95.8, 97.6, 95.7, 97]]).signals.length, 0)
  const { signals, ended, start } = plan([[99, 99.2, 97, 97.1], tap, [95.8, 97.1, 95.5, 96.9], [96.9, 97.9, 96.8, 97.8]])
  assert.equal(signals.length, 1)
  const s = signals[0]!
  assert.equal(s.decided, start + 4 * M15)
  assert.equal(s.tapped, start + 2 * M15)
  assert.ok(s.stop < 95.4 && s.ref === 97.8 && Math.abs(s.tp1 - s.ref - 2 * (s.ref - s.stop)) < 1e-9)
  assert.deepEqual(ended[0]!.log.map((l) => l.stage), ['CREATED', 'WATCHING', 'TAPPED', 'CONFIRMED'])
  assert.ok(ended[0]!.log.every((l, i, a) => !i || l.time >= a[i - 1]!.time))
})

test('the early version confirms sooner than the safer one', () => {
  const path: [number, number, number, number][] = [[97, 97, 95.9, 96.2], [96.2, 96.6, 95.6, 95.7], [95.7, 96.9, 95.6, 96.8], [96.8, 97.6, 96.7, 97.5]]
  const early = plan(path, { ...SAFE, trigger: 'early' }).signals[0]!
  const safe = plan(path).signals[0]!
  assert.ok(early.decided < safe.decided)
})

test('a plan ends as broken, untouched or unconfirmed, each with its reason', () => {
  const broken = plan([[97, 97, 94, 94.5]]).ended[0]!
  assert.deepEqual([broken.stage, broken.reason], ['INVALIDATED', 'ZONE_BROKEN'])
  const never = plan(Array.from({ length: DEFAULT.wait }, () => [100, 100.5, 99.5, 100.1] as [number, number, number, number])).ended[0]!
  assert.deepEqual([never.stage, never.reason], ['EXPIRED', 'NO_TAP'])
  const weak = plan(Array.from({ length: FIXED.react + 1 }, () => [95.8, 96.2, 95.5, 95.7] as [number, number, number, number])).ended[0]!
  assert.deepEqual([weak.stage, weak.reason], ['EXPIRED', 'NO_REACTION'])
})

test('a stop that is too far away, or costs that are too large, cancel the trade', () => {
  const wide = plan([[97, 97.2, 95.5, 95.8], [95.8, 103, 95.7, 102.9]]).ended[0]!
  assert.equal(wide.reason, 'RISK_TOO_WIDE')
  assert.ok(netReward(100, 99.9, 100.2, PERP_COSTS) < FIXED.minNet)
  assert.ok(netReward(100, 98, 104, PERP_COSTS) > FIXED.minNet)
})

const SIGNAL = { side: 1 as const, decided: T0, ref: 100, stop: 99, tp1: 102, tp2: 103 }
const FREE = { fee: 0, slip: 0 }
const minute = (i: number, o: number, h: number, l: number, c: number) => bar(T0 + i * MINUTE, o, h, l, c)

test('no fill before the confirmation, and no chasing', () => {
  assert.throws(() => openTrade(SIGNAL, minute(-1, 100, 101, 100, 100), FREE))
  assert.throws(() => touchTrade(SIGNAL, T0 - 1, 100, FREE))
  assert.equal(openTrade(SIGNAL, minute(0, 100.6, 101, 100, 100), FREE).missed, 'PRICE_RAN')
  assert.equal(openTrade(SIGNAL, minute(0, 98.9, 101, 98, 100), FREE).missed, 'PAST_STOP')
})

test('a candle holding both the stop and the target is a loss', () => {
  const t = openTrade(SIGNAL, minute(0, 100, 100.1, 99.9, 100), FREE)
  stepTrade(t, minute(1, 100, 104, 98.9, 103), FREE)
  assert.deepEqual([t.stage, resultR(t), t.unclear], ['STOP', -1, true])
  const first = openTrade(SIGNAL, minute(0, 100, 104, 98.9, 100), FREE)
  stepTrade(first, minute(0, 100, 104, 98.9, 100), FREE)
  assert.equal(first.stage, 'STOP')
})

test('a gap through the stop fills at the worse price', () => {
  const t = openTrade(SIGNAL, minute(0, 100, 100.1, 99.9, 100), FREE)
  stepTrade(t, minute(9, 97, 98, 96, 97), FREE)
  assert.equal(resultR(t), -3)
})

test('half comes off at the first target, and the stop only ever tightens', () => {
  const t = openTrade(SIGNAL, minute(0, 100, 100.1, 99.9, 100), FREE)
  stepTrade(t, minute(1, 100, 102, 100, 102), FREE)
  assert.equal(t.stage, 'ACTIVE', 'touching the target is not trading through it')
  stepTrade(t, minute(2, 102, 102.1, 101.5, 102), FREE)
  assert.deepEqual([t.stage, t.stop, t.left], ['TP1', 100, 0.5])
  const copy = structuredClone(t)
  stepTrade(t, minute(3, 102, 103.1, 102, 103), FREE)
  assert.deepEqual([t.stage, resultR(t)], ['TP2', 2.5])
  stepTrade(copy, minute(3, 101, 101, 99, 99), FREE)
  assert.deepEqual([copy.stage, resultR(copy), copy.fills.at(-1)!.why], ['TP1', 1, 'BREAKEVEN'])
})

test('fees, slippage and funding all make the result worse, for both sides', () => {
  const run = (side: 1 | -1, costs = PERP_COSTS, funding = 0) => {
    const s = { side, decided: T0, ref: 100, stop: 100 - side, tp1: 100 + 2 * side, tp2: 100 + 3 * side }
    const t = openTrade(s, minute(0, 100, 100, 100, 100), costs)
    stepTrade(t, minute(1, 100, 100, 100, 100), costs, funding)
    stepTrade(t, minute(2, 100 - side, Math.max(100, 100 - side), Math.min(100, 100 - side), 100 - side), costs)
    stepTrade(t, minute(3, 100 - 2 * side, 102, 98, 100), costs)
    return resultR(t)
  }
  for (const side of [1, -1] as const) {
    assert.equal(run(side, FREE), -1)
    assert.ok(run(side) < -1.1)
    assert.ok(run(side, PERP_COSTS, side * 0.001) < run(side))
  }
})

test('an open trade is closed after its longest holding time', () => {
  const t = openTrade(SIGNAL, minute(0, 100, 100.1, 99.9, 100), FREE)
  stepTrade(t, bar(T0 + FIXED.holdMs, 100, 100.6, 99.9, 100.5), FREE)
  assert.deepEqual([t.stage, Math.round(resultR(t) * 10)], ['TIMEOUT', 5])
})

test('the feed check names holes, old prices, wrong order and unfinished candles', () => {
  const rows = walk(50, 2)
  const end = rows.at(-1)!.time + M15
  assert.deepEqual(checkFeed(rows, M15, end).problems, [])
  assert.equal(checkFeed(rows.filter((_, i) => i !== 9), M15, end).missing, 1)
  assert.ok(checkFeed(rows, M15, end + HOUR).problems.includes('Prices are old'))
  assert.equal(checkFeed([...rows].reverse(), M15, end).ok, false)
  assert.equal(checkFeed(rows, M15, end - MINUTE).ok, false)
  assert.equal(checkFeed([], M15, end).ok, false)
})

test('every registered rule has its own name and the two sets do not mix', () => {
  const ids = [...RULES_15, ...RULES_5].map((r) => r.id)
  assert.equal(new Set(ids).size, 29)
})

/** 1-hour and 4-hour swings checked against a slow search that only sees candles up to that moment. */
test('fib zones sit at 0.5 to 0.618 of a closed swing, on the side of the last 4H break', () => {
  let seen = 0
  let doubles = 0
  for (const seed of [3, 8, 21]) {
    const rows = walk(6000, seed)
    const m = new Market(M15)
    for (const [i, c] of rows.entries()) {
      for (const idea of m.push(c).filter((x) => x.family === 'E' || x.family === 'F')) {
        const { side, leg } = idea
        seen++
        assert.ok(leg && side === m.lean())
        assert.equal(side, m.tf.get(H4)!.breaks.at(-1)!.side)
        assert.ok((c.close - (side > 0 ? idea.top : idea.bottom)) * side > 0, 'price has not reached it yet')
        if (idea.family === 'F') {
          doubles++
          const [a, b] = idea.parts
          assert.deepEqual([a!.tf, b!.tf].sort((x, y) => x - y), [HOUR, H4])
          assert.equal(idea.top, Math.min(a!.top, b!.top))
          assert.equal(idea.bottom, Math.max(a!.bottom, b!.bottom))
          assert.ok(idea.top > idea.bottom)
          continue
        }
        const size = leg.end - leg.start
        assert.ok(size * side > 0)
        const edges = FIXED.fib.map((f) => leg.end - f * size).sort((x, y) => x - y)
        assert.deepEqual([idea.bottom, idea.top], edges)
        // Both ends are wicks of candles that had closed.
        const part = idea.parts[0]!
        const inside = rows.slice(0, i + 1).filter((x) => x.time >= part.from && x.time < idea.from + part.tf)
        assert.equal(leg.start, side > 0 ? Math.min(...inside.map((x) => x.low)) : Math.max(...inside.map((x) => x.high)))
        assert.equal(leg.end, side > 0 ? Math.max(...inside.map((x) => x.high)) : Math.min(...inside.map((x) => x.low)))
      }
    }
  }
  assert.ok(seen > 30 && doubles > 0, `${seen} zones, ${doubles} double`)
})

test('a fib plan ends when price makes a new extreme before the tap, and can aim at the end of the swing', () => {
  const idea: Idea = { id: 'x', family: 'E', side: 1, top: 96, bottom: 95.4, created: T0, from: T0, why: [], parts: [], leg: { start: 90, end: 101 } }
  assert.deepEqual(targets({ swing: true }, idea, 97, 2), { tp1: 101, tp2: 103 })
  assert.deepEqual(targets({}, idea, 97, 2), { tp1: 101, tp2: 103 })
  assert.deepEqual(targets({ swing: true }, { ...idea, leg: undefined }, 97, 1), { tp1: 99, tp2: 100 })
  const planner = new Planner({ ...SAFE, version: 'v4', family: 'E' }, DEFAULT, PERP_COSTS)
  const m = new Market(M15)
  let prev: Candle | null = null
  const feed = (c: Candle, ideas: Idea[] = []) => { const ended: Plan[] = []; m.push(c); planner.step(m, c, prev, ideas, (p) => ended.push(p)); prev = c; return ended }
  for (let i = 0; i < 40; i++) feed(bar(T0 + i * M15, 100, 100.6, 99.5, 100), i === 39 ? [{ ...idea, created: T0 + 40 * M15 }] : [])
  assert.equal(feed(bar(T0 + 40 * M15, 100, 101, 99.5, 100)).length, 0)
  assert.equal(feed(bar(T0 + 41 * M15, 100, 101.1, 99.5, 100))[0]!.reason, 'NEW_EXTREME')
})

test('the v4 rules are eight new names', () => {
  const ids = [...RULES_15, ...RULES_5, ...RULES_V4].map((r) => r.id)
  assert.equal(new Set(ids).size, 37)
  assert.equal(RULES_V4.filter((r) => r.swing).length, 4)
})
