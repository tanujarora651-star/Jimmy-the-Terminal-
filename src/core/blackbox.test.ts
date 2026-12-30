import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxOutcome, boxesInPlay, currentBox, detectBlackBoxes } from './blackbox.ts'
import type { Candle } from './events.ts'

const M15 = 900_000
const bar = (i: number, open: number, high: number, low: number, close: number): Candle => ({ time: i * M15, open, high, low, close, volume: 1 })

/** Quiet candles, then two strong pushes up. The second order block sits inside the first gap. */
function demand(after: [number, number, number, number][] = []): Candle[] {
  const rows: Candle[] = []
  for (let i = 0; i < 20; i++) rows.push(i % 2 ? bar(i, 101, 102, 99, 100) : bar(i, 100, 102, 99, 101))
  rows.push(bar(20, 101, 115, 100, 114), bar(21, 114, 116, 110, 111))
  rows.push(bar(22, 111, 112, 104, 105), bar(23, 105, 122, 105, 121))
  for (const [o, h, l, c] of after) rows.push(bar(rows.length, o, h, l, c))
  return rows
}

function market(n: number, seed: number): Candle[] {
  let state = seed
  const rnd = () => (state = (state * 16807) % 2147483647) / 2147483647 - 0.5
  let px = 48000
  return Array.from({ length: n }, (_, i) => {
    const open = px
    px += rnd() * (i % 9 === 0 ? 700 : 220)
    return bar(i, open, Math.max(open, px) + 40, Math.min(open, px) - 40, px)
  })
}

test('the box is exactly where the two zones overlap', () => {
  const box = detectBlackBoxes(demand()).at(-1)!
  assert.equal(box.state, 'BUY')
  assert.equal(box.top, Math.min(box.zones[0].top, box.zones[1].top))
  assert.equal(box.bottom, Math.max(box.zones[0].bottom, box.zones[1].bottom))
  assert.ok(box.stop < box.bottom && box.entry === box.top)
})

test('the plan is not active until price taps the box', () => {
  const waiting = demand([[121, 124, 118, 122]])
  const before = currentBox(waiting)!
  assert.equal(before.outcome, 'WAITING')
  assert.equal(before.box.tapIndex, null)
  const tapped = [...waiting, bar(25, 122, 122, before.box.entry - 0.1, before.box.entry + 2)]
  assert.equal(currentBox(tapped)!.outcome, 'OPEN')
  assert.equal(currentBox(tapped)!.box.tapIndex, 25)
})

test('a tap candle that also reaches the stop is a loss', () => {
  const rows = demand([[121, 200, 50, 121]])
  const box = detectBlackBoxes(rows).find((b) => b.tapIndex === 24)!
  assert.equal(boxOutcome(box, rows).outcome, 'LOSS')
})

test('boxes and taps never change when later candles arrive, even with candles missing', () => {
  for (const seed of [9, 77, 4242]) {
    const rows = market(700, seed).filter((_, i) => i % 97 !== 50)
    const full = detectBlackBoxes(rows)
    assert.ok(full.length > 10, `only ${full.length} boxes`)
    for (const box of full) {
      const then = detectBlackBoxes(rows.slice(0, box.signalIndex + 1)).find((b) => b.id === box.id)
      assert.deepEqual(then, { ...box, tapIndex: null, tapTime: null })
      if (box.tapIndex != null) assert.deepEqual(detectBlackBoxes(rows.slice(0, box.tapIndex + 1)).find((b) => b.id === box.id), box)
    }
  }
})

test('price is always away from a box when it appears, and at most three are shown', () => {
  const rows = market(900, 31)
  for (const box of detectBlackBoxes(rows)) {
    const close = rows[box.signalIndex]!.close
    assert.ok(box.state === 'BUY' ? close > box.top : close < box.bottom)
    assert.ok(box.tapIndex == null || box.tapIndex > box.signalIndex)
  }
  assert.ok(boxesInPlay(rows).length <= 3)
})
