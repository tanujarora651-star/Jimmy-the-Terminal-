import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeCall, testCall, sizeFor } from './call.ts'
import type { Candle } from './events.ts'

function market(n: number, seed: number, drift: number): Candle[] {
  let state = seed
  const rnd = () => (state = (state * 16807) % 2147483647) / 2147483647 - 0.5
  let px = 48000
  return Array.from({ length: n }, (_, i) => {
    const open = px
    px += rnd() * 260 + drift
    return { time: i * 900_000, open, high: Math.max(open, px) + 40, low: Math.min(open, px) - 40, close: px, volume: 1 }
  })
}

test('a trade is called only when every check passes, and in the direction of both trends', () => {
  let calls = 0
  for (const drift of [-12, 0, 12]) {
    for (let seed = 1; seed <= 25; seed++) {
      const call = makeCall(market(900, seed * 7919, drift), 'BTC')!
      assert.equal(call.side != null, call.checks.every((c) => c.ok))
      if (!call.side) continue
      calls += 1
      assert.equal(call.setup!.side, call.side)
      assert.match(call.checks[0]!.detail, call.side === 'LONG' ? /4H Bull, 1H Bull/ : /4H Bear, 1H Bear/)
      assert.ok(call.side === 'LONG' ? call.setup!.sl < call.setup!.entry : call.setup!.sl > call.setup!.entry)
    }
  }
  assert.ok(calls > 5, `only ${calls} calls`)
})

test('without enough history there is no trade', () => {
  assert.equal(makeCall(market(100, 3, 0), 'BTC'), null)
  assert.equal(makeCall(market(300, 3, 12), 'BTC')!.side, null)
})

test('the past-price test cannot see the future', () => {
  const rows = market(1400, 21, 8)
  const altered = [...rows.slice(0, 1000), ...market(400, 99, -20).map((c, k) => ({ ...c, time: (1000 + k) * 900_000 }))]
  const a = testCall(rows).equity
  const b = testCall(altered).equity
  assert.ok(a.length > 6)
  assert.deepEqual(a.slice(0, 5), b.slice(0, 5))
})

test('there is one plan, on the side the trends favour, with levels in order and a size that risks 1%', () => {
  let seen = 0
  for (let seed = 1; seed <= 40; seed++) {
    const call = makeCall(market(900, seed * 104729, (seed % 3) * 8 - 8), 'BTC')!
    const plan = call.plan
    if (call.side) assert.deepEqual([plan!.side, plan!.missing, plan!.setup.entry], [call.side, [], call.setup!.entry])
    if (!plan) continue
    seen += 1
    const { side, setup } = plan
    const [low, high] = setup.entryZone
    if (side === 'LONG') assert.ok(setup.sl < low && low <= high && high < setup.tps[1] && setup.tps[0] < setup.tps[1])
    else assert.ok(setup.sl > high && low <= high && low > setup.tps[1] && setup.tps[0] > setup.tps[1])
    const entry = side === 'LONG' ? high : low
    const size = sizeFor(100, side, setup)
    assert.ok(Math.abs(size.position * (Math.abs(entry - setup.sl) / entry + 0.0012) - 1) < 1e-9)
  }
  assert.ok(seen > 20, String(seen))
})
