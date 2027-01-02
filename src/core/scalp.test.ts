import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { Candle } from './events.ts'
import { HOUR, keltner, scalp } from './scalp.ts'

const f = JSON.parse(readFileSync(new URL('../../research/popular/scalp_fixture.json', import.meta.url), 'utf8')) as { hours: number[][]; held: string }
const hours = f.hours.map(([time, open, high, low, close]) => ({ time, open, high, low, close, volume: 1 }) as Candle)

test('the 1-hour rule holds at the same closes as in the research program', () => {
  assert.equal(keltner(hours).held.map(Number).join(''), f.held)
})

test('the planned price is exactly the close that opens a trade, and the exit the close that ends it', () => {
  let plans = 0, exits = 0
  for (let n = 320; n < hours.length; n += 1) {
    const live = hours[n]!
    const known = [...hours.slice(0, n), live]
    const s = scalp(known, live.time + 1)!
    const held = (close: number) => keltner([...hours.slice(0, n), { ...live, close, high: Math.max(live.high, close), low: Math.min(live.low, close) }]).held.at(-1)!
    if (s.next) {
      plans++
      assert.equal(s.open, null)
      assert.deepEqual([held(s.next.price * 1.00001), held(s.next.price * 0.99999)], [true, false])
      assert.ok(s.next.stop < s.next.price)
    } else {
      exits++
      assert.deepEqual([held(s.open!.exit * 1.00001), held(s.open!.exit * 0.99999)], [true, false])
    }
  }
  assert.ok(plans > 100 && exits > 30, `${plans} ${exits}`)
})

test('a forming hour opens nothing, and gaps or too few hours are refused', () => {
  const at = f.held.indexOf('01', 320) + 1
  const before = scalp(hours.slice(0, at + 1), hours[at]!.time + HOUR - 1)!
  const after = scalp(hours.slice(0, at + 1), hours[at]!.time + HOUR)!
  assert.equal(before.open, null)
  assert.equal(after.open!.entry, hours[at]!.close)
  assert.equal(after.open!.opened, hours[at]!.time + HOUR)
  assert.equal(scalp(hours.filter((_, i) => i !== 700), Infinity), null)
  assert.equal(scalp(hours.slice(0, 200), Infinity), null)
})
