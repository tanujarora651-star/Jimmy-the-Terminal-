import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LIVE_FROM, REPLAY_FROM, RULES, callRecord, makeCall as makeRuleCall, openResult, pastTrades, portfolio, testRecord } from './call.ts'
import { FAST_TESTED_UNTIL, fastRecord, fastTest } from './fastRecord.ts'
import { activeTrades, closedTrades, nextSetups, stepFor, type CoinCall } from './steps.ts'
import type { Candle } from './events.ts'
import { closePaper, emptyBook, markBook, openPaper } from './paper.ts'

const CALL_STEP = RULES.slow.step
const makeCall = (rows: Candle[]) => makeRuleCall(rows, RULES.slow)
const testCall = (rows: Candle[]) => testRecord(callRecord(rows, RULES.slow), RULES.slow)
const callFills = (rows: Candle[]) => callRecord(rows, RULES.slow).fills

function market(n: number, seed: number, drift: number): Candle[] {
  let state = seed
  const rnd = () => (state = (state * 16807) % 2147483647) / 2147483647 - 0.5
  let px = 48000
  return Array.from({ length: n }, (_, i) => {
    const open = px
    px *= 1 + rnd() * 0.02 + drift
    return { time: REPLAY_FROM + i * CALL_STEP, open, high: Math.max(open, px) * 1.002, low: Math.min(open, px) * 0.998, close: px, volume: 1 }
  })
}

test('an entry comes only on a pullback that closes back with the trend', () => {
  const markets = [-0.001, 0, 0.001].map((drift, k) => market(1500, 7919 * (k + 1), drift))
  const seen = { SIGNAL: 0, RUNNING: 0, WAITING: 0 }
  for (let k = 0; k < 1200; k++) {
    const call = makeCall(markets[k % 3]!.slice(0, 300 + k))!
    seen[call.state] += 1
    const dir = call.side === 'LONG' ? 1 : -1
    assert.ok((call.entry - call.stop) * dir > 0 && (call.target - call.entry) * dir > 0)
    if (call.state === 'SIGNAL') {
      assert.ok(call.checks.every((c) => c.ok))
      assert.equal(call.entry, call.close)
      assert.equal(call.since, call.decidedAt)
      assert.equal(call.checks[0]!.detail, call.side === 'LONG' ? 'Up' : 'Down')
    }
  }
  assert.ok(seen.SIGNAL > 3 && seen.RUNNING > 20 && seen.WAITING > 5, JSON.stringify(seen))
})

test('without enough history there is no answer', () => {
  assert.equal(makeCall(market(150, 3, 0)), null)
})

test('an entry and its stop never change afterwards, and the test cannot see the future', () => {
  const rows = market(4000, 21, 0.0005)
  for (let n = 300; n < 1200; n += 1) {
    const now = makeCall(rows.slice(0, n))!
    const later = makeCall(rows.slice(0, n + 1))!
    if (now.state !== 'WAITING' && later.state === 'RUNNING' && later.since === now.since) assert.deepEqual([later.entry, later.stop, later.target], [now.entry, now.stop, now.target])
  }
  const altered = [...rows.slice(0, 3000), ...market(1000, 99, -0.002).map((c, k) => ({ ...c, time: rows[3000 + k]!.time }))]
  const a = testCall(rows).equity
  assert.ok(a.length > 12)
  assert.deepEqual(a.slice(0, 6), testCall(altered).equity.slice(0, 6))
})

test('a market with no trend does not pass as proven', () => {
  let proven = 0
  for (let seed = 1; seed <= 30; seed++) if (testCall(market(6000, seed * 104729, 0)).verdict === 'PROVEN') proven += 1
  assert.ok(proven <= 6, `${proven} of 30 random markets passed`)
})

test('a paper trade from the Final answer closes whole at its one target', () => {
  const book = openPaper(emptyBook(), { id: 'a', sym: 'BTC', side: 'LONG', entry: 100, qty: 1, leverage: 1, sl: 90, tps: [180, 180, 180], openedAt: 0, riskUsd: 10, trail: true })
  const done = markBook(book, { BTC: 181 }, '')
  assert.equal(done.positions.length, 0)
  assert.equal(done.history[0]!.reason, 'TARGET')
  assert.equal(closePaper(book, 'a', 95, 'TREND EXIT', '').history[0]!.reason, 'TREND EXIT')
})

test('one account over several coins counts every trade once', () => {
  const rows = market(4000, 21, 0.0005)
  const fills = callFills(rows)
  const rs = testCall(rows).equity
  assert.equal(fills.length, rs.length - 1)
  assert.ok(fills.every((f) => f.close > f.open))
  // One coin holds one trade at a time, so this must equal plain compounding.
  const plain = fills.reduce((e, f) => e * (1 + 0.01 * f.r), 1)
  assert.ok(Math.abs(portfolio(fills, 0.01).growth - plain) < 1e-9)
  // Two losing trades open together both come off the account.
  const both = portfolio([{ open: 1, close: 5, r: -1 }, { open: 2, close: 5, r: -1 }], 0.1)
  assert.ok(Math.abs(both.growth - 0.8) < 1e-9 && Math.abs(both.worst - 0.2) < 1e-9)
})

test('the fast rule trades only with the 4-hour trend, and a short window gives the same answer', () => {
  const hourly = market(9000, 77, 0.0002).map((c, i) => ({ ...c, time: REPLAY_FROM + i * RULES.fast.step }))
  let running = 0
  for (let n = 6000; n <= 9000; n += 100) {
    const full = makeRuleCall(hourly.slice(0, n), RULES.fast)!
    const part = makeRuleCall(hourly.slice(n - 3000, n), RULES.fast)!
    assert.deepEqual([part.state, part.since, part.side], [full.state, full.since, full.side])
    if (full.state === 'RUNNING') running += 1
    if (full.state === 'SIGNAL') assert.ok(full.checks[0]!.ok)
  }
  assert.ok(running > 5, String(running))
})

test('the saved record of the fast rule is complete and in order', () => {
  assert.equal(new Date(FAST_TESTED_UNTIL).getUTCFullYear(), 2026)
  for (const sym of ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE', 'AVAX', 'LINK', 'DOT'] as const) {
    const { fills } = fastRecord(sym)
    assert.ok(fills.length > 100)
    assert.ok(fills.every((f, i) => f.close > f.open && (i === 0 || f.open >= fills[i - 1]!.close)))
  }
  assert.equal(fastTest('BTC').verdict, 'PROVEN')
  assert.equal(fastTest('XRP').verdict, 'LOSING')
  assert.notEqual(fastTest('XAU').verdict, 'PROVEN')
})

const DAY = 86_400_000
function row(rows: Candle[], over: Partial<CoinCall> = {}): CoinCall {
  const record = callRecord(rows, RULES.slow)
  return { call: makeRuleCall(rows, RULES.slow), test: { ...testRecord(record, RULES.slow), verdict: 'PROVEN' }, fills: record.fills, log: pastTrades(rows, RULES.slow, 0), ...over }
}

test('the instruction is ENTER only for a passed test, a valid entry and a price inside the zone', () => {
  const rows = market(4000, 21, 0.0005)
  const seen: Record<string, number> = {}
  for (let n = 400; n < 4000; n += 1) {
    const now = rows[n - 1]!.time + CALL_STEP
    const call = makeCall(rows.slice(0, n))!
    const test = { ...testCall(rows), verdict: 'PROVEN' as const }
    const base: CoinCall = { call, test, fills: [], log: [] }
    const { step } = stepFor(base, '', call.close, now + 1000)
    seen[step] = (seen[step] ?? 0) + 1
    const inside = call.close >= call.zone[0] && call.close <= call.zone[1]
    assert.equal(step === 'ENTER', call.state !== 'WAITING' && inside && now + 1000 < call.joinUntil!)
    // A failed test, old data or a pause never says ENTER.
    assert.equal(stepFor({ ...base, test: { ...test, verdict: 'LOSING' } }, '', call.close, now).step, 'NOTHING')
    assert.equal(stepFor(base, '', call.close, now + CALL_STEP * 2).step, 'NOTHING')
    assert.notEqual(stepFor(base, 'paused', call.close, now).step, 'ENTER')
    if (call.state !== 'WAITING') assert.equal(stepFor(base, '', call.stop, now).step, 'EXIT')
  }
  assert.ok(seen.ENTER! > 20 && seen.HOLD! > 100 && seen.NOTHING! > 20, JSON.stringify(seen))
})

test('a trade that ended on the last candle says EXIT', () => {
  const rows = market(4000, 21, 0.0005)
  let exits = 0
  for (const past of pastTrades(rows, RULES.slow, 0)) {
    const seen = rows.filter((c) => c.time + CALL_STEP <= past.close)
    const now = row(seen)
    assert.deepEqual([now.log[0]!.entry, now.log[0]!.close], [past.entry, past.close])
    if (now.call!.state !== 'WAITING') continue
    assert.equal(stepFor(now, '', now.call!.close, past.close).step, 'EXIT')
    exits += 1
  }
  assert.ok(exits > 5)
})

test('the list shows every open and closed trade, with losses, and matches the test result', () => {
  const rows = market(4000, 21, 0.0005)
  const log = pastTrades(rows, RULES.slow, 0)
  const { fills } = callRecord(rows, RULES.slow)
  assert.equal(log.length, fills.length)
  assert.ok(Math.abs(log.reduce((s, t) => s + t.r, 0) - fills.reduce((s, f) => s + f.r, 0)) < 1e-9)
  assert.ok(log.some((t) => t.r < 0))
  for (const t of log) if (t.reason === 'STOP') assert.ok(t.r < -1)
  const good = row(rows)
  const bad = row(rows, { test: { ...good.test!, verdict: 'LOSING' } })
  const now = good.call!.decidedAt
  const calls = { 'BTC:slow': good, 'XRP:slow': bad }
  assert.equal(closedTrades(['BTC', 'XRP'], calls).length, log.length)
  const open = activeTrades(['BTC', 'XRP'], calls, { BTC: good.call!.close, XRP: good.call!.close }, '', now)
  assert.equal(open.length, good.call!.state === 'WAITING' ? 0 : 1)
})

test('the running result is minus one plus fees at the stop, and never worse on paper', () => {
  const rows = market(4000, 21, 0.0005)
  let checked = 0
  for (let n = 400; n < 4000 && checked < 40; n += 31) {
    const call = makeCall(rows.slice(0, n))!
    if (call.state === 'WAITING') continue
    checked += 1
    const dir = call.side === 'LONG' ? 1 : -1
    const atStop = openResult(call, call.stop, call.since!)
    assert.ok(atStop < -1 && atStop > -1.1)
    assert.equal(openResult(call, call.stop * (1 - dir * 0.05), call.since!), atStop)
    assert.ok(openResult(call, call.entry, call.since! + 10 * DAY) < openResult(call, call.entry, call.since!))
  }
  assert.ok(checked > 10 && LIVE_FROM > FAST_TESTED_UNTIL)
})

test('the waiting list holds only setups that are not trades, on coins that passed', () => {
  const rows = market(4000, 21, 0.0005)
  const test = { ...testCall(rows), verdict: 'PROVEN' as const }
  let listed = 0
  for (let n = 400; n < 4000; n += 7) {
    const call = makeCall(rows.slice(0, n))!
    const good: CoinCall = { call, test, fills: [], log: [] }
    const calls = { 'BTC:slow': good, 'XRP:slow': { ...good, test: { ...test, verdict: 'LOSING' as const } } }
    const marks = { BTC: call.close, XRP: call.close }
    const next = nextSetups(['BTC', 'XRP'], calls, marks, call.decidedAt)
    const open = activeTrades(['BTC', 'XRP'], calls, marks, '', call.decidedAt)
    assert.equal(next.length + open.length, 1)
    assert.equal(next.length, call.state === 'WAITING' ? 1 : 0)
    listed += next.length
  }
  assert.ok(listed > 5)
})
