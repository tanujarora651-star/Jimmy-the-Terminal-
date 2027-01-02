import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candle } from '../events.ts'
import { cleanForced, heatMap, sumForced, type Forced } from './liquidations.ts'

const Q = 900_000
const flat = (n: number, last: Partial<Candle> = {}): Candle[] => Array.from({ length: n }, (_, i) => ({ time: i * Q + Q * 1000, open: 100, high: 100, low: 100, close: 100, volume: 1, ...(i === n - 1 ? last : {}) }))
const oi = (values: number[]) => values.map((value, i) => ({ time: i * Q + Q * 1000, value }))

test('growth in open interest puts longs below and shorts above, by leverage', () => {
  const map = heatMap(flat(10), oi([10, 20, 20, 20, 20, 20, 20, 20, 20, 20]), 50, 100)!
  assert.equal(map.above.length, 1)
  assert.equal(map.below.length, 1)
  // 50x: two percent away, less the margin that must stay.
  assert.ok(Math.abs(map.above[0]!.away - 1.6) < 0.2 && Math.abs(map.below[0]!.away + 1.6) < 0.2)
  assert.deepEqual([map.above[0]!.strength, map.below[0]!.strength, map.magnet], [100, 100, 0])
  assert.ok(map.columns[0]!.cells.every((x) => x === 0) && map.columns[1]!.cells.some((x) => x === 1))
})

test('a level is gone once price has reached it, also when only the newest price did', () => {
  const grow = oi([10, 20, 20, 20, 20, 20, 20, 20, 20, 20])
  const swept = heatMap(flat(10, { low: 98 }), grow, 50, 99)!
  assert.deepEqual([swept.below.length, swept.above.length, swept.magnet], [0, 1, 100])
  assert.equal(heatMap(flat(10), grow, 50, 98)!.below.length, 0)
})

test('without reported growth nothing is made up', () => {
  assert.equal(heatMap(flat(10), [], 'all', 100), null)
  assert.equal(heatMap(flat(10), oi(Array(10).fill(5)), 'all', 100), null)
  assert.equal(heatMap(flat(10), oi([9, 8, 7, 6, 5, 4, 3, 2, 1, 1]), 'all', 100), null)
})

test('sums count one day, and only big ones of 15 minutes make a cascade', () => {
  const now = 2e12
  const row = (ago: number, usd: number, side: Forced['side'] = 'long'): Forced => ({ time: now - ago * 60_000, price: 1, usd, side })
  const s = sumForced([row(1, 2e5), row(5, 5e4), row(14, 1e5), row(20, 9e6), row(30, 10, 'short'), row(1441, 5e9)], now)
  assert.deepEqual([s.count, s.long, s.short, s.biggest!.usd, s.recent, s.recentUsd], [5, 9_350_000, 10, 9e6, 2, 3e5])
})

test('damaged storage gives only sound rows', () => {
  const now = 2e12
  const good = { time: now - 5, price: 1, usd: 2, side: 'long' }
  assert.deepEqual(cleanForced({ BTCUSDT: [good, null, 5, { ...good, usd: 'x' }, { ...good, side: 'up' }, { ...good, time: now - 9e7 }, { ...good, time: now + 9e6 }], __proto: [good], eth: 3 }, now), { BTCUSDT: [good] })
  for (const x of [null, 5, 'a', []]) assert.deepEqual(cleanForced(x, now), {})
})
