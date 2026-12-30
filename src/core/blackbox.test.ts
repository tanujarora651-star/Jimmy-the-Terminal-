import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxOutcome, boxRecord, currentBox, detectBlackBoxes } from './blackbox.ts'
import type { Candle } from './events.ts'

const bar = (i: number, open: number, high: number, low: number, close: number): Candle => ({ time: i * 900_000, open, high, low, close, volume: 1 })

/** Wide swings, three tight candles, then a breakout in the given direction. */
function scene(dir: 1 | -1, after: [number, number, number, number][] = []): Candle[] {
  const rows: Candle[] = []
  for (let i = 0; i < 20; i++) rows.push(i % 2 ? bar(i, 105, 106, 94, 95) : bar(i, 95, 106, 94, 105))
  rows.push(bar(20, 100, 102, 98, 101), bar(21, 101, 102.5, 98.5, 100), bar(22, 100, 102, 98, 100.5))
  rows.push(dir === 1 ? bar(23, 100.5, 113, 100, 112) : bar(23, 100.5, 101, 88, 89))
  for (const [o, h, l, c] of after) rows.push(bar(rows.length, o, h, l, c))
  return rows
}

test('a tight cluster and a strong close above it give a BUY box', () => {
  const box = detectBlackBoxes(scene(1)).at(-1)!
  assert.equal(box.state, 'BUY')
  assert.ok(box.stop < box.low && box.entry === box.top && box.entry <= box.high)
  assert.ok(Math.abs(box.target - box.entry - 2 * (box.entry - box.stop)) < 1e-9)
  assert.ok(box.top > box.bottom && box.top <= box.high && box.bottom >= box.low)
})

test('a strong close below gives a SELL box', () => {
  const box = detectBlackBoxes(scene(-1)).at(-1)!
  assert.equal(box.state, 'SELL')
  assert.ok(box.stop > box.high && box.target < box.entry)
})

test('without a breakout the box is only forming', () => {
  const box = detectBlackBoxes(scene(1).slice(0, 23)).at(-1)!
  assert.equal(box.state, 'FORMING')
  assert.equal(box.signalIndex, null)
})

test('the entry waits for the tap', () => {
  const waiting = scene(1, [[112, 114, 108, 113]])
  assert.equal(currentBox(waiting)!.outcome, 'WAITING')
  const tapped = scene(1, [[112, 114, 108, 113], [113, 113, 101.9, 104]])
  const now = currentBox(tapped)!
  assert.equal(now.outcome, 'OPEN')
  assert.equal(now.box.tapIndex, 25)
  const won = [...tapped, bar(26, 104, now.box.target + 1, 103, 110)]
  assert.equal(boxOutcome(detectBlackBoxes(won).find((b) => b.id === now.box.id)!, won).outcome, 'WIN')
})

test('a tap candle that also hits the stop is a loss, and its target is not counted', () => {
  const rows = scene(1, [[112, 200, 50, 112]])
  const box = detectBlackBoxes(rows).find((b) => b.state === 'BUY')!
  const { outcome, r } = boxOutcome(box, rows)
  assert.equal(outcome, 'LOSS')
  assert.ok(r < -1)
  const spike = scene(1, [[112, 200, 101.9, 112]])
  assert.equal(boxOutcome(detectBlackBoxes(spike).find((b) => b.state === 'BUY')!, spike).outcome, 'OPEN')
})

test('signals never change when later candles arrive', () => {
  let seed = 9
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  let px = 48000
  const rows: Candle[] = Array.from({ length: 900 }, (_, i) => {
    const open = px
    const calm = i % 40 > 28
    px += rnd() * (calm ? 40 : 320)
    return bar(i, open, Math.max(open, px) + (calm ? 20 : 60), Math.min(open, px) - (calm ? 20 : 60), px)
  })
  const full = detectBlackBoxes(rows).filter((b) => b.signalIndex != null)
  assert.ok(full.length > 5)
  for (const box of full) {
    const then = detectBlackBoxes(rows.slice(0, box.signalIndex! + 1)).at(-1)
    assert.deepEqual(then, { ...box, tapIndex: null, tapTime: null })
    if (box.tapIndex != null) assert.deepEqual(detectBlackBoxes(rows.slice(0, box.tapIndex + 1)).find((b) => b.id === box.id), box)
  }
  const rec = boxRecord(rows)
  assert.equal(rec.signals, rec.wins + rec.losses + rec.timeouts)
})
