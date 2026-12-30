import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxOutcome, boxesInPlay, detectBlackBoxes, tapRate, TAP_WINDOW } from './blackbox.ts'
import type { Candle } from './events.ts'

function market(n: number, seed: number): Candle[] {
  let state = seed
  const rnd = () => (state = (state * 16807) % 2147483647) / 2147483647 - 0.5
  let px = 48000
  return Array.from({ length: n }, (_, i) => {
    const open = px
    px += rnd() * 260
    return { time: i * 900_000, open, high: Math.max(open, px) + 40, low: Math.min(open, px) - 40, close: px, volume: 1 }
  })
}

test('every box covers at least two earlier turns and price is away from it', () => {
  const rows = market(900, 31)
  const boxes = detectBlackBoxes(rows)
  assert.ok(boxes.length > 20)
  for (const box of boxes) {
    assert.ok(box.turns.length >= 2)
    for (const turn of box.turns) assert.ok(turn.time < box.signalTime)
    for (const turn of box.turns.slice(0, 2)) assert.ok(turn.price <= box.top + 1e-6 && turn.price >= box.bottom - 1e-6)
    const close = rows[box.signalIndex]!.close
    assert.ok(box.state === 'BUY' ? close > box.top : close < box.bottom)
    assert.ok(box.state === 'BUY' ? box.stop < box.bottom : box.stop > box.top)
  }
})

test('a tap is the first return to the edge of the box', () => {
  const rows = market(900, 5)
  for (const box of detectBlackBoxes(rows)) {
    const reach = (c: Candle) => (box.state === 'BUY' ? c.low <= box.entry : c.high >= box.entry)
    const first = rows.findIndex((c, i) => i > box.signalIndex && reach(c))
    if (box.tapIndex != null) assert.equal(box.tapIndex, first)
    else assert.ok(first < 0 || first > box.signalIndex + TAP_WINDOW)
  }
})

test('boxes and taps never change when later candles arrive, even with candles missing', () => {
  for (const seed of [9, 77, 4242]) {
    const rows = market(600, seed).filter((_, i) => i % 97 !== 50)
    for (const box of detectBlackBoxes(rows)) {
      const then = detectBlackBoxes(rows.slice(0, box.signalIndex + 1)).find((b) => b.id === box.id)
      assert.deepEqual(then, { ...box, tapIndex: null, tapTime: null })
      if (box.tapIndex != null) assert.deepEqual(detectBlackBoxes(rows.slice(0, box.tapIndex + 1)).find((b) => b.id === box.id), box)
    }
  }
})

test('a tap candle that also reaches the stop is a loss', () => {
  const rows = market(900, 31)
  const box = detectBlackBoxes(rows).find((b) => b.tapIndex != null)!
  const crash = rows.map((c, i) => (i === box.tapIndex ? { ...c, low: Math.min(c.low, box.stop - 1), high: Math.max(c.high, box.stop + 1, box.target + 1) } : c))
  assert.equal(boxOutcome(box, crash).outcome, 'LOSS')
})

test('in a random market a box is tapped about as often as any other level', () => {
  let boxes = 0
  let tapped = 0
  let random = 0
  for (let seed = 1; seed <= 12; seed++) {
    const rate = tapRate(market(1500, seed * 7919))
    boxes += rate.boxes
    tapped += rate.tapped
    random += rate.random
  }
  assert.ok(boxes > 300)
  assert.ok(Math.abs(tapped - random) / boxes < 0.08, `${tapped} vs ${random} of ${boxes}`)
})

test('at most one box above, one below and one active are shown', () => {
  const rows = market(900, 31)
  for (let n = 200; n < 900; n += 50) assert.ok(boxesInPlay(rows.slice(0, n)).length <= 3)
})
