import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { GAMA, GAMA_FROM, M5, account, channel, gamaView, growth, loadFrom, moveOf, replay, runAt, type Bar } from './gama.ts'

const f = JSON.parse(readFileSync(new URL('../../research/gama/fixture.json', import.meta.url), 'utf8')) as { candles: number[][]; trades: [number, number, number, number, number, string][] }
const bars = f.candles.map(([time, open, high, low, close]) => ({ time: time! * 1000, open, high, low, close }) as Bar)
const DAY = 86_400_000
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6 * Math.abs(b), `${a} ${b}`)

test('every trade is the same as in the research program', () => {
  const got = replay(bars).filter((t) => t.closed !== null)
  assert.equal(got.length, f.trades.length)
  got.forEach((t, i) => {
    const [opened, closed, dir, entry, out, why] = f.trades[i]!
    assert.deepEqual([t.opened, t.closed, t.dir, t.why], [opened * 1000, closed * 1000, dir, why])
    near(t.entry, entry)
    near(t.out!, out)
  })
})

test('the 11 wins of August 2026 turn $100 into $146,494, and it stops there', () => {
  const from = Date.UTC(2026, 7, 10)
  const a = account(replay(bars), { n: 1, from, to: from + 30 * DAY })
  assert.equal(a.status, 'GOAL')
  assert.equal(a.rows.length, 11)
  assert.equal(a.won, 11)
  assert.equal(Math.round(a.balance), 146494)
})

test('a win makes $194 of $100, a loss $19, and two losses end the run', () => {
  near(100 * growth(GAMA.target - GAMA.cost), 194)
  near(100 * growth(-GAMA.stop - GAMA.cost), 19)
  assert.equal(growth(-0.5), 0)
  const lost = replay(bars).filter((t) => t.why === 'stop').slice(1, 3)
  const a = account(lost, { n: 1, from: 0, to: Infinity })
  assert.equal(a.status, 'BUST')
  near(a.balance, 3.61)
  near(moveOf(lost[0]!), -0.0162)
})

/** Flat candles at 100, and then whatever a test adds. */
const flat = (n: number, from = GAMA_FROM) => Array.from({ length: n }, (_, i): Bar => ({ time: from + i * M5, open: 100, high: 101, low: 99, close: 100 }))
const add = (list: Bar[], open: number, high: number, low: number, close: number, gap = 1): Bar[] => [...list, { time: list.at(-1)!.time + gap * M5, open, high, low, close }]

test('only a close outside the channel counts, and the entry is the next open', () => {
  const wick = add(add(flat(55), 100, 105, 99, 101), 101, 101, 101, 101)
  assert.equal(replay(wick).length, 0)
  const up = add(add(flat(55), 100, 102, 99, 101.5), 101.6, 101.7, 101.5, 101.6)
  const [t] = replay(up)
  assert.deepEqual([t!.dir, t!.entry, t!.opened], [1, 101.6, up.at(-1)!.time])
  assert.equal(replay(add(flat(54), 100, 102, 99, 101.5)).length, 0)
  const down = add(add(flat(55), 100, 101, 98, 98.5), 98.4, 98.5, 98.3, 98.4)
  assert.equal(replay(down)[0]!.dir, -1)
})

test('a candle that reaches both prices is a loss, and a jump past the stop is filled at the open', () => {
  const up = add(flat(55), 100, 102, 99, 101.5)
  const both = replay(add(up, 101, 110, 90, 101))[0]!
  assert.equal(both.why, 'stop')
  near(both.out!, 101 * 0.985)
  const gap = replay(add(add(up, 101, 101.2, 100.9, 101), 95, 96, 94, 95))[0]!
  assert.equal(gap.out, 95)
})

test('missing candles never open a trade', () => {
  const up = add(flat(55), 100, 102, 99, 101.5)
  assert.equal(replay(add(up, 101.5, 101.6, 101.4, 101.5, 2)).length, 0)
  assert.equal(channel([...flat(30), ...flat(30, GAMA_FROM + 31 * M5)]), null)
  const late = [...flat(55), { ...up.at(-1)!, time: GAMA_FROM + 56 * M5 }]
  assert.equal(replay(add(late, 101.5, 101.6, 101.4, 101.5)).length, 0)
})

test('the moving candle opens nothing until it closes, and the levels are its channel', () => {
  const list = add(flat(56), 100, 102, 99, 101.5)
  const at = list.at(-1)!.time
  const v = gamaView(list, at + 60_000)
  assert.deepEqual([v.state, v.levels, v.closes, v.price], ['WAIT', { high: 101, low: 99 }, at + M5, 101.5])
  const next = gamaView(add(list, 101.5, 101.9, 101.4, 101.8), at + M5 + 1000)
  assert.equal(next.state, 'OPEN')
  assert.equal(next.counts, true)
  near(next.worth, 100 * growth(101.8 / 101.5 - 1 - GAMA.cost))
  assert.equal(next.balance, 100)
})

test('old prices decide nothing', () => {
  const list = flat(60)
  const end = list.at(-1)!.time + M5
  assert.equal(gamaView(list, end + 7 * 60_000).state, 'WAIT')
  assert.equal(gamaView(list, end + 9 * 60_000).state, 'STALE')
  assert.equal(gamaView([], GAMA_FROM).state, 'STALE')
})

test('runs are 30 days each, start fresh, and ignore trades from before', () => {
  assert.deepEqual([runAt(GAMA_FROM - 1).n, runAt(GAMA_FROM).n, runAt(GAMA_FROM + 30 * DAY - 1).n, runAt(GAMA_FROM + 30 * DAY).n], [1, 1, 1, 2])
  assert.equal(loadFrom(GAMA_FROM + 31 * DAY), GAMA_FROM + 27 * DAY)
  // The longest stretch the app reads has to fit in the 12 pages that loadCandlesSince reads.
  assert.ok((GAMA.days + 3) * 288 < 12_000)
  const up = add(add(flat(55, GAMA_FROM - 56 * M5), 100, 102, 99, 101.5), 101, 101.2, 100.9, 101)
  const v = gamaView(add(up, 101, 104, 101, 103.5), GAMA_FROM + M5 + 1000)
  assert.equal(v.trades[0]!.opened, GAMA_FROM)
  const early = gamaView(add(up.map((b) => ({ ...b, time: b.time - 2 * M5 })), 101, 104, 101, 103.5), GAMA_FROM)
  assert.equal(early.trades.length, 1)
  assert.deepEqual([early.rows.length, early.balance], [0, 100])
})
