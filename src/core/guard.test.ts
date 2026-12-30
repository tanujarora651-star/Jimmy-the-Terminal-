import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candle } from './events.ts'
import { pauseReason, playOrder, testRule, testSetups } from './guard.ts'

const bar = (i: number, open: number, high: number, low: number, close: number): Candle => ({ time: i * 900_000, open, high, low, close, volume: 1 })

function market(n: number, seed: number, drift = 0): Candle[] {
  let state = seed
  const rnd = () => (state = (state * 16807) % 2147483647) / 2147483647 - 0.5
  let px = 50000
  return Array.from({ length: n }, (_, i) => {
    const open = px
    px += rnd() * 300 + drift
    return bar(i, open, Math.max(open, px) + 40, Math.min(open, px) - 40, px)
  })
}

test('a candle that reaches stop and target is a loss, with fees on top', () => {
  const rows = [bar(0, 100, 101, 99, 100), bar(1, 100, 120, 80, 100)]
  const played = playOrder(rows, 0, { side: 1, entry: 100, stop: 90, target: 110, wait: 0 })
  assert.ok(typeof played === 'object' && played.r < -1)
})

test('a target inside the candle that fills a limit order is not counted', () => {
  const rows = [bar(0, 105, 106, 104, 105), bar(1, 105, 130, 99, 104), bar(2, 104, 105, 103, 104)]
  assert.equal(playOrder(rows, 0, { side: 1, entry: 100, stop: 90, target: 110, wait: 5 }), 'OPEN')
})

test('coin-flip trades lose their fees and are never proven', () => {
  let proven = 0
  for (let seed = 1; seed <= 40; seed++) {
    const rows = market(1500, seed * 7919)
    const result = testRule(rows, 20, (i) => {
      const side = (i * 2654435761) % 2 === 0 ? 1 : -1
      const entry = rows[i]!.close
      return { side, entry, stop: entry - side * 300, target: entry + side * 450, wait: 0 }
    })
    if (result.verdict === 'PROVEN') proven += 1
  }
  assert.ok(proven <= 4, `${proven} of 40 coin flips were called proven`)
})

test('a rule with a real edge can be proven', () => {
  const rows = market(3000, 77, 30)
  const result = testRule(rows, 20, (i) => ({ side: 1, entry: rows[i]!.close, stop: rows[i]!.close - 400, target: rows[i]!.close + 800, wait: 0 }))
  assert.equal(result.verdict, 'PROVEN')
})

test('the setup test cannot see the future', () => {
  const rows = market(520, 5)
  const full = testSetups(rows, '15m')
  const altered = [...rows.slice(0, 400), ...market(120, 99).map((c, k) => ({ ...c, time: (400 + k) * 900_000 }))]
  const other = testSetups(altered, '15m')
  const same = (a: number[], b: number[]) => a.slice(0, 5).every((v, k) => v === b[k])
  assert.ok(full.equity.length > 5 && same(full.equity, other.equity))
})

test('trading pauses after a bad day or three losses', () => {
  const now = new Date(2026, 11, 30, 15).getTime()
  const trade = (pnl: number, hoursAgo: number) => ({ pnl, closedAt: now - hoursAgo * 3_600_000 })
  assert.match(pauseReason([trade(-120, 1)], 10000, now), /today/)
  assert.match(pauseReason([trade(-5, 1), trade(-5, 2), trade(-5, 3)], 10000, now), /Three losses/)
  assert.equal(pauseReason([trade(5, 1), trade(-5, 2), trade(-5, 3)], 10000, now), '')
  assert.equal(pauseReason([trade(-5, 13), trade(-5, 14), trade(-5, 15)], 10000, now), '')
})
