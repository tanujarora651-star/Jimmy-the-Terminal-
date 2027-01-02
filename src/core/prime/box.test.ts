import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import type { Candle } from '../events.ts'
import { DAY, FRAMES, HOUR, MINUTE, NEEDS, canEnter, cpr, dotAt, dotsAt, periodsOf, readChart, smooth, type Rows } from './box.ts'

/** Real ETH perpetual candles up to 13 December 2026, 08:05 UTC, and the signals of research/blackbox for them. */
const f = JSON.parse(fs.readFileSync(new URL('../../../research/blackbox/fixture.json', import.meta.url), 'utf8')) as { at: number; signals: number[][] } & Record<string, number[][]>
const candles = (tf: string): Candle[] => f[tf]!.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }) as Candle)
const rows: Rows = { '5m': candles('5m'), '1h': candles('1h'), '4h': candles('4h'), '1d': candles('1d') }
const T0 = Date.UTC(2026, 11, 13)
const close = (a: number, b: number, by: number) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)
const at = f.at

test('the boxes are those measured on the livestream pictures', () => {
  const read = readChart(rows, periodsOf(rows, at), '5m', at, 1491.69)!
  const seen: [number, number | null, number][] = [[0, null, 1459.7], [1, 1460.63, 1462.62], [2, 1464.78, 1465.84], [3, 1467.66, 1469.25], [4, 1471.3, 1472.95], [5, 1473.07, 1473.83], [6, 1485.88, 1486.67], [7, null, 1489.02], [8, 1489.27, 1491.29]]
  for (const [hour, low, high] of seen) {
    const box = read.boxes.find((b) => b.from === T0 + hour * HOUR)!
    if (low != null) close(box.bottom, low, 0.07)
    close(box.top, high, 0.07)
    assert.equal(box.to - box.from, HOUR)
  }
  assert.equal(read.box!.from, T0 + 8 * HOUR)
})

test('the dots are those of the picture, and grey inside a box or without history', () => {
  const p = periodsOf(rows, at)
  assert.deepEqual(dotsAt(p, at, 1491.39), { D: 1, W: 1, M: -1, H4: 1, H1: 1 })
  assert.equal(dotsAt(p, at, 1490).H1, 0)
  assert.deepEqual(dotsAt(periodsOf({}, at), at, 1490), { D: null, W: null, M: null, H4: null, H1: null })
  // A month with a missing day is not used.
  const hole = { ...rows, '1d': rows['1d']!.filter((c) => c.time !== Date.UTC(2026, 10, 12)) }
  assert.equal(dotsAt(periodsOf(hole, at), at, 1490).M, null)
})

test('the signals are those of the back-test, to the cent', () => {
  const read = readChart(rows, periodsOf(rows, at), '5m', at, 1491.69)!
  const want = f.signals.filter((s) => s[0]! < at)
  assert.ok(want.length >= 3)
  for (const t of read.trades.filter((t) => t.opened >= want[0]![0]!)) {
    const s = want.find((x) => x[0] === t.opened)
    assert.ok(s, `no signal at ${new Date(t.opened).toISOString()}`)
    assert.equal(t.side, s[1])
    close(t.entry, s[2]!, 1e-6)
    close(t.stop, s[3]!, 0.01)
    close(t.target, t.entry + 2 * (t.entry - t.stop), 1e-9)
  }
  for (const s of want) assert.ok(read.trades.some((t) => t.opened === s[0] || (t.opened < s[0]! && (t.closed ?? Infinity) >= s[0]!)))
})

test('nothing that was shown changes when later candles arrive', () => {
  // Cuts the newest candles away minute by minute; the trades and boxes of the past must be the same as with all of them.
  const all = readChart(rows, periodsOf(rows, at), '5m', at, 1491.69)!
  for (let t = at - 12 * HOUR; t < at; t += 25 * MINUTE) {
    const cut: Rows = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v!.filter((c) => c.time < t)]))
    const r = readChart(cut, periodsOf(cut, t), '5m', t, cut['5m']!.at(-1)!.close)
    if (!r) continue
    assert.deepEqual(r.trades.filter((x) => x.closed).map((x) => [x.opened, x.entry, x.stop, x.r]), all.trades.filter((x) => x.closed && x.closed < t).map((x) => [x.opened, x.entry, x.stop, x.r]))
    for (const b of r.boxes) assert.deepEqual(b, all.boxes.find((x) => x.from === b.from))
  }
})

/** Made-up rising candles, for the steps of one box. The box of 04:00 is 103 to 104.33. */
function made(last: Partial<Candle>[]): { rows: Rows; at: number } {
  const start = T0 - 60 * DAY
  const day = Array.from({ length: 60 }, (_, i): Candle => ({ time: start + i * DAY, open: 50 + i / 2, high: 51 + i / 2, low: 49 + i / 2, close: 50.9 + i / 2, volume: 1 }))
  const five = Array.from({ length: 180 }, (_, i): Candle => ({ time: T0 + 4 * HOUR - (180 - i) * 5 * MINUTE, open: 90 + i / 12, high: 90.3 + i / 12, low: 89.9 + i / 12, close: 90.2 + i / 12, volume: 1 }))
  last.forEach((c, i) => five.push({ time: T0 + 4 * HOUR + i * 5 * MINUTE, open: 105, high: 105.2, low: 104.9, close: 105.1, volume: 1, ...c }))
  const hour = Array.from({ length: 30 }, (_, i): Candle => ({ time: T0 + (4 - 30 + i) * HOUR, open: 90, high: 92, low: 88, close: 91, volume: 1 }))
  hour[29] = { time: T0 + 3 * HOUR, open: 101, high: 105, low: 101, close: 105, volume: 1 }
  const four = Array.from({ length: 10 }, (_, i): Candle => ({ time: T0 + (i - 9) * 4 * HOUR, open: 90, high: 92, low: 88, close: 91, volume: 1 }))
  return { rows: { '5m': five, '1h': hour, '4h': four, '1d': day }, at: five.at(-1)!.time }
}
const look = (last: Partial<Candle>[], price: number) => { const m = made(last); return readChart(m.rows, periodsOf(m.rows, m.at), '5m', m.at, price)! }

test('a setup goes from planned to tapped to active to closed', () => {
  const box = cpr({ high: 105, low: 101, close: 105 })
  assert.deepEqual([box.bottom, Number(box.top.toFixed(4)), box.side], [103, 104.3333, 1])
  const planned = look([{}, {}], 105)
  assert.equal(planned.stage, 'WAIT')
  close(planned.plan!.entry, box.top, 1e-9)
  assert.ok(planned.plan!.stop < box.bottom)
  const tapped = look([{}, {}, { low: 104, close: 104.1 }], 104.1)
  assert.equal(tapped.stage, 'TAPPED')
  // Only a candle that has closed green above the box opens the trade, at the next open.
  const reaction = { open: 104.5, low: 104, close: 104.9 }
  assert.equal(look([{}, {}, reaction], 104.9).stage, 'TAPPED')
  const active = look([{}, {}, reaction, { open: 104.95, high: 105.1, low: 104.9, close: 105 }], 105)
  assert.equal(active.stage, 'ACTIVE')
  assert.equal(active.trade!.entry, 104.95)
  assert.ok(active.trade!.stop < box.bottom)
  // Both ends inside one candle: the stop counts.
  const wide = look([{}, {}, reaction, { open: 104.95, high: 120, low: 90, close: 105 }], 105)
  assert.equal(wide.trades.at(-1)!.state, 'STOP')
  const won = look([{}, {}, reaction, { open: 104.95, high: 112, low: 104.8, close: 111 }], 111)
  assert.equal(won.trades.at(-1)!.state, 'TARGET')
  assert.ok(won.trades.at(-1)!.r! > 1.8 && won.trades.at(-1)!.r! < 2)
  assert.match(won.why, /had its reaction/)
})

test('no setup when a dot disagrees, and the reason is named', () => {
  const m = made([{}, {}])
  m.rows['4h']![9] = { ...m.rows['4h']![9]!, high: 130, low: 120, close: 125 }
  const r = readChart(m.rows, periodsOf(m.rows, m.at), '5m', m.at, 105)!
  assert.deepEqual([r.stage, r.plan], ['NONE', null])
  // The plan is still shown, with what it lacks.
  assert.deepEqual([r.next!.side, r.next!.entry, r.next!.forming, r.next!.missing], [1, r.box!.top, false, ['H4']])
  assert.match(r.why, /H4 dot must be green/)
})

test('there is always a next plan: at the unused box, else at the one that is forming', () => {
  const planned = look([{}, {}], 105)
  assert.deepEqual([planned.next!.forming, planned.next!.missing, planned.next!.box], [false, [], planned.box])
  const active = look([{}, {}, { open: 104.5, low: 104, close: 104.9 }, { open: 104.95, high: 105.1, low: 104.9, close: 105 }], 105)
  const next = active.next!
  assert.equal(active.stage, 'ACTIVE')
  assert.deepEqual([next.forming, next.box.from, next.box.to], [true, active.box!.to, active.box!.to + HOUR])
  // The box of 04:00 to now: high 105.2, low 104, last 105.
  const box = cpr({ high: 105.2, low: 104, close: 105 })
  assert.deepEqual([next.side, next.entry], [1, box.top])
  assert.ok(next.stop < box.bottom && next.target > next.entry)
  // On real candles, on every timeframe that has enough of them.
  for (const tf of ['5m', '1h'] as const) for (let t = at - 10 * HOUR; t < at; t += 35 * MINUTE) {
    const cut: Rows = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v!.filter((c) => c.time < t)]))
    const price = cut['5m']!.at(-1)!.close
    const r = readChart(cut, periodsOf(cut, t), tf, t, price)
    if (!r?.box) continue
    assert.ok(r.next!.side * (r.next!.entry - r.next!.stop) > 0 && r.next!.side * (r.next!.target - r.next!.entry) > 0)
    // A forming box always lies between the price and the stop, so its plan is ahead of the price.
    if (r.next!.forming) assert.ok(r.next!.side * (price - r.next!.entry) >= 0)
  }
})

test('the plan goes the way of the dots of its chart, not of an old box', () => {
  // The box of 04:00 points up, but both dots of the 5m chart are red.
  const red = (last: Partial<Candle>[], price: number) => {
    const m = made(last)
    m.rows['4h']![9] = { ...m.rows['4h']![9]!, high: 130, low: 120, close: 121 }
    m.rows['1d']![59] = { ...m.rows['1d']![59]!, high: 130, low: 120, close: 121 }
    return readChart(m.rows, periodsOf(m.rows, m.at), '5m', m.at, price)!
  }
  // Price has fallen, so the box that is forming points down: sell at its lower edge.
  const fell = red([{}, {}, { low: 101, close: 101.2 }], 101.2)
  const box = cpr({ high: 105.2, low: 101, close: 101.2 })
  assert.deepEqual([fell.box!.side, fell.next!.side, fell.next!.forming, fell.next!.flip, fell.next!.entry], [1, -1, true, null, box.bottom])
  assert.ok(fell.next!.stop > box.top && fell.next!.target < fell.next!.entry)
  assert.match(fell.why, /points up, but the dots of this chart are red/)
  // Price is still high, so this hour has to close below its middle before there can be a sell.
  const high = red([{}, {}, { low: 104, close: 105.1 }], 105.1)
  assert.deepEqual([high.next!.side, high.next!.forming, high.next!.flip], [-1, true, 104.6])
  // The steps of the trades are as before: no plan is ready and nothing has opened.
  for (const r of [fell, high]) assert.deepEqual([r.stage, r.plan, r.trades.length], ['NONE', null, 0])
})

test('an old tap does not count, and a plan whose target price has passed moves to the next box', () => {
  // Tapped by a red candle two candles ago, which opened nothing. Price is above the box again.
  const later = look([{}, { open: 105, low: 104, close: 104.5 }, { open: 104.5, low: 104.5, close: 105 }], 105)
  assert.deepEqual([later.stage, later.next!.forming], ['WAIT', false])
  const ran = look([{}, {}, { open: 105, high: 112, low: 105, close: 111.5 }], 111.5)
  assert.ok(111.5 > ran.box!.top)
  assert.deepEqual([ran.stage, ran.plan, ran.next!.side, ran.next!.forming], ['NONE', null, 1, true])
  assert.ok(ran.next!.entry > ran.box!.top && ran.next!.entry < 111.5)
  assert.match(ran.why, /already gone as far as its target/)
})

test('on real candles no plan goes against dots that agree', () => {
  for (const tf of ['5m', '1h'] as const) for (let t = at - 12 * HOUR; t < at; t += 20 * MINUTE) {
    const cut: Rows = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v!.filter((c) => c.time < t)]))
    const price = cut['5m']!.at(-1)!.close
    const p = periodsOf(cut, t)
    const r = readChart(cut, p, tf, t, price)
    const dots = NEEDS[tf].map((id) => dotAt(p, id, t, price))
    if (r?.next && dots[0] && dots.every((d) => d === dots[0])) assert.equal(r.next.side, dots[0])
  }
})

test('a confirmed trade can be joined only early and near its entry', () => {
  const t = { id: '', tf: '5m', side: 1, opened: at, entry: 100, stop: 98, target: 104, state: 'OPEN' } as const
  assert.ok(canEnter(t, 100, at + 8000) && canEnter(t, 100.5, at) && canEnter(t, 99, at + 15 * MINUTE))
  for (const [price, later] of [[100.6, 0], [98.9, 0], [100, 16 * MINUTE], [undefined, 0]] as const) assert.equal(canEnter(t, price, at + later), false)
  const sell = { ...t, side: -1, stop: 102, target: 96 } as const
  assert.deepEqual([canEnter(sell, 99.5, at), canEnter(sell, 99.3, at)], [true, false])
  assert.equal(canEnter({ ...t, state: 'STOP' }, 100, at), false)
  assert.equal(canEnter({ ...t, tf: '1d' }, 100, at + 5 * HOUR), false)
  assert.equal(canEnter(null, 100, at), false)
})

test('too little history gives nothing, on any timeframe', () => {
  for (const tf of FRAMES) assert.equal(readChart({ [tf]: rows['5m']!.slice(0, 30) }, periodsOf({}, at), tf, at, 1), null)
  assert.ok(smooth([1, 2], 0.5, 5).every(Number.isNaN))
})
