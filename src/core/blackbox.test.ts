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

/** BTC 5m on 30 December 2026. The last 17 candles were read from a chart whose hand-drawn box was 48,425 to 48,551. */
const REFERENCE: [number, number, number, number][] = [
  [48203, 48203, 48136, 48143], [48143, 48175, 48134, 48166], [48166, 48174, 48143, 48165], [48165, 48165, 48088, 48088],
  [48088, 48110, 48088, 48089], [48089, 48117, 48089, 48106], [48106, 48117, 48106, 48110], [48110, 48110, 48048, 48068],
  [48068, 48098, 48066, 48094], [48094, 48160, 48039, 48039], [48039, 48071, 48039, 48071], [48071, 48204, 48071, 48142],
  [48142, 48158, 48134, 48157], [48157, 48187, 48086, 48086], [48086, 48086, 47981, 47981], [47981, 48090, 47981, 48089],
  [48089, 48105, 48050, 48105], [48105, 48105, 48016, 48016], [48016, 48103, 48016, 48101], [48101, 48179, 48101, 48179],
  [48179, 48179, 48106, 48106], [48106, 48132, 48099, 48109], [48109, 48173, 48109, 48173], [48173, 48176, 48040, 48040],
  [48040, 48048, 48005, 48027], [48027, 48042, 47990, 48019], [48019, 48059, 48019, 48059], [48059, 48122, 48059, 48122],
  [48122, 48186, 48120, 48167], [48167, 48204, 48167, 48204], [48204, 48204, 48198, 48204], [48204, 48314, 48204, 48310],
  [48310, 48310, 48154, 48154], [48154, 48232, 48154, 48225], [48225, 48230, 48180, 48180], [48180, 48187, 48154, 48187],
  [48187, 48216, 48151, 48151], [48151, 48208, 48151, 48189], [48189, 48248, 48189, 48232], [48232, 48287, 48211, 48287],
  [48287, 48414, 48287, 48414], [48414, 48417, 48138, 48138], [48138, 48138, 47961, 48057], [48057, 48162, 48045, 48134],
  [48134, 48134, 47962, 47962], [47962, 48112, 47962, 48112], [48112, 48227, 48101, 48224], [48224, 48237, 48211, 48237],
  [48237, 48251, 48196, 48251], [48251, 48326, 48251, 48318], [48318, 48318, 48280, 48281], [48281, 48294, 48250, 48250],
  [48250, 48250, 48219, 48225], [48225, 48229, 48116, 48116], [48116, 48426, 48100, 48109], [48109, 48131, 48109, 48125],
  [48125, 48131, 48081, 48081], [48081, 48426, 47971, 48426], [48426, 48426, 47892, 47930], [47930, 47930, 47810, 47810],
  [47810, 47810, 47714, 47789], [47789, 47860, 47701, 47818], [47818, 47976, 47818, 47976], [47976, 48049, 47976, 48049],
  [48049, 48078, 47979, 47979], [47979, 47987, 47914, 47914], [47914, 47962, 47913, 47962], [47962, 47981, 47948, 47960],
  [47960, 47960, 47917, 47919], [47919, 47923, 47883, 47892], [47892, 47937, 47892, 47912], [47912, 48056, 47912, 48056],
  [48056, 48365, 48056, 48309], [48320, 48420, 48300, 48391], [48400, 48797, 48395, 48694], [48694, 48748, 48585, 48635],
  [48635, 48702, 48563, 48702], [48700, 48727, 48544, 48568], [48565, 48632, 48505, 48597], [48601, 48682, 48552, 48665],
  [48665, 48679, 48583, 48604], [48604, 48631, 48569, 48620], [48624, 48662, 48599, 48658], [48660, 48834, 48649, 48813],
  [48813, 48857, 48705, 48764], [48759, 48783, 48660, 48684], [48681, 48786, 48681, 48771], [48769, 48801, 48742, 48763],
  [48756, 48777, 48705, 48743], [48738, 48772, 48645, 48645],
]

test('the reference chart gives one box within 0.1% of the hand-drawn one', () => {
  const start = Date.UTC(2026, 11, 30, 6, 30) - (REFERENCE.length - 1) * 300_000
  const rows = REFERENCE.map(([open, high, low, close], i) => ({ time: start + i * 300_000, open, high, low, close, volume: 1 }))
  const shown = boxesInPlay(rows).filter((r) => r.box.state === 'BUY')
  assert.equal(shown.length, 1)
  const { box, outcome } = shown[0]!
  assert.equal(outcome, 'WAITING')
  assert.ok(Math.abs(box.bottom - 48425) / 48425 < 0.001, `bottom ${box.bottom}`)
  assert.ok(Math.abs(box.top - 48551) / 48551 < 0.001, `top ${box.top}`)
})
