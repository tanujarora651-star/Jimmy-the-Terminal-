import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candle } from '../events.ts'
import { loadPrimeHistory } from '../../venues/prime.ts'
import { ABOUT, GROUPS, INDICATORS, NOTHING, ON_PRICE, PANES, allOnPrice, onCandles, rsi, whyNot, type Available } from './indicators.ts'

const M5 = 300_000

test('every indicator has one switch and a name', () => {
  assert.deepEqual(GROUPS.flatMap((g) => g.ids).sort(), [...INDICATORS].sort())
  assert.equal(new Set(INDICATORS.map((id) => ABOUT[id].label)).size, INDICATORS.length)
  const all = allOnPrice({ ...NOTHING, rsi: true })
  assert.ok(ON_PRICE.every((id) => all[id]) && all.rsi && PANES.filter((id) => all[id]).length === 1)
})

test('an indicator that cannot be drawn says why', () => {
  const a: Available = { kind: 'PERP', step: M5, closed: 200, sides: true, oi: 'ok', funding: 'ok' }
  for (const id of INDICATORS) assert.equal(whyNot(id, a), '')
  assert.match(whyNot('oi', { ...a, kind: 'SPOT' }), /Spot/)
  assert.match(whyNot('oi', { ...a, step: 180_000 }), /5-minute/)
  assert.match(whyNot('funding', { ...a, funding: 'none' }), /no history/)
  assert.match(whyNot('rsi', { ...a, closed: 9 }), /16/)
  assert.match(whyNot('cvd', { ...a, sides: false }), /who bought/)
})

test('RSI follows Wilder', () => {
  const x = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28]
  assert.ok(Math.abs(rsi(x)[14]! - 70.46) < 0.1)
  assert.ok(rsi(x).slice(0, 14).every(Number.isNaN))
})

test('reported values land on their candle, the last one of a candle counts', () => {
  const candles = [0, 1, 2].map((i) => ({ time: i * M5 }) as Candle)
  assert.deepEqual(onCandles([{ time: 10, value: 1 }, { time: M5, value: 2 }, { time: M5 + 9000, value: 3 }, { time: 9 * M5, value: 4 }], candles, M5), [{ time: 0, value: 1 }, { time: M5, value: 3 }])
})

test('a spot market asks for no open interest', async () => {
  assert.deepEqual(await loadPrimeHistory({ kind: 'SPOT', symbol: 'X', base: 'http://localhost:1', label: '' }, '5m'), { oi: [], funding: [] })
})
