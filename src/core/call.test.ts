import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CALL_STEP, REPLAY_FROM, callFills, makeCall, portfolio, sizeFor, testCall } from './call.ts'
import type { Candle } from './events.ts'
import { closePaper, emptyBook, markBook, openPaper } from './paper.ts'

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
