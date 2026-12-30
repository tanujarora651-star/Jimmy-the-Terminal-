import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REPLAY_FROM, RULES, callRecord, makeCall as makeRuleCall, leverageCheck, portfolio, sizeFor, testRecord } from './call.ts'
import { FAST_TESTED_UNTIL, savedRecord, savedTest } from './fastRecord.ts'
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

test('the size risks 1% at the stop, fees included', () => {
  const size = sizeFor(100, 0.01, 48000, 46500, 60000)
  assert.ok(Math.abs(size.position * (1500 / 48000 + 0.0012) - 1) < 1e-9)
  assert.ok(size.gain > 7 && size.gain < 8)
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
    const { fills } = savedRecord(sym, 'fast')
    assert.ok(fills.length > 100)
    assert.ok(fills.every((f, i) => f.close > f.open && (i === 0 || f.open >= fills[i - 1]!.close)))
  }
  assert.equal(savedTest('BTC', 'fast').verdict, 'PROVEN')
  assert.equal(savedTest('XRP', 'fast').verdict, 'LOSING')
  assert.notEqual(savedTest('XAU', 'fast').verdict, 'PROVEN')
})

test('a scalp waits at the trend line, is filled only when price trades through it, and ends within a day', () => {
  const rows = market(16000, 5, 0.00005).map((c, i) => ({ ...c, time: REPLAY_FROM + i * RULES.scalp.step }))
  const big: Candle[] = []
  for (let i = 0; i + 16 <= rows.length; i += 16) {
    const part = rows.slice(i, i + 16)
    big.push({ time: part[0]!.time, open: part[0]!.open, high: Math.max(...part.map((c) => c.high)), low: Math.min(...part.map((c) => c.low)), close: part[15]!.close, volume: 1 })
  }
  const { fills } = callRecord(rows, RULES.scalp)
  assert.ok(fills.length > 30)
  assert.ok(fills.every((f) => f.close - f.open <= RULES.scalp.maxHold! * RULES.scalp.step && f.r < 2))
  // Separate 4-hour candles and a short window must give the same answer as the full history.
  const seen = { SIGNAL: 0, READY: 0, RUNNING: 0, WAITING: 0 }
  for (let n = 14000; n < 16000; n += 13) {
    const full = makeRuleCall(rows.slice(0, n), RULES.scalp)!
    const now = rows[n - 1]!.time + RULES.scalp.step
    const part = makeRuleCall(rows.slice(n - 2000, n), RULES.scalp, big.filter((c) => c.time + RULES.slow.step <= now).slice(-1000))!
    assert.deepEqual([part.state, part.since, part.side], [full.state, full.since, full.side])
    assert.ok(Math.abs(part.entry / full.entry - 1) < 1e-9)
    seen[full.state] += 1
    const dir = full.side === 'LONG' ? 1 : -1
    assert.ok((full.target - full.entry) * dir > 0 && (full.entry - full.stop) * dir > 0)
    // A waiting order sits on the far side of price, never at market.
    if (full.state === 'READY' && full.since === full.decidedAt) assert.ok((full.close - full.entry) * dir > 0 && full.checks.every((c) => c.ok))
  }
  assert.ok(seen.READY > 5 && seen.RUNNING > 5 && seen.WAITING > 5, JSON.stringify(seen))
})

test('leverage that would be liquidated before the stop is refused', () => {
  const wide = leverageCheck('BTC', 60, 'SHORT', 48000, 48720)
  assert.ok(wide.beforeStop && wide.liquidation < 48720 && wide.stopLoss === 1)
  assert.equal(leverageCheck('BTC', wide.safe, 'SHORT', 48000, 48720).beforeStop, false)
  const near = leverageCheck('BTC', 60, 'LONG', 48000, 47616)
  assert.equal(near.beforeStop, false)
  assert.ok(near.liquidation < 47616 && Math.abs(near.stopLoss - 60 * 0.0092) < 1e-9)
})

test('no scalp counts as proven, even on a coin where it happened to win', () => {
  for (const sym of ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE', 'AVAX', 'LINK', 'DOT'] as const) {
    assert.ok(savedRecord(sym, 'scalp').fills.length > 300)
    assert.notEqual(savedTest(sym, 'scalp').verdict, 'PROVEN')
  }
  assert.equal(savedTest('ETH', 'fast').verdict, 'PROVEN')
})
