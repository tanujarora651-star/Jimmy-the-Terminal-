import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { legends, sumUp, type Day } from './legends.ts'

type Row = [number, number, number, number, number | null, number, number]
const file = process.env.LEGENDS ?? new URL('../../research/legends/fixture.json', import.meta.url)
const fixture = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Row[]> & { days: number[][] }
const days: Day[] = fixture.days.map(([time, open, high, low, close]) => ({ time, open, high, low, close }) as Day)
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(b))

test('every trade is the same as in the research program, which is other code in another language', () => {
  for (const s of legends(days)!) {
    const mine = [...s.closed, ...s.open].sort((a, b) => a.opened - b.opened || (a.part ?? 0) - (b.part ?? 0))
    const theirs = fixture[s.id]!
    assert.equal(mine.length, theirs.length, s.id)
    mine.forEach((t, i) => {
      const [opened, side, entry, stop, closed, r] = theirs[i]!
      assert.ok(t.opened === opened && t.side === side && near(t.entry, entry) && near(t.stop, stop) && t.closed === closed && near(t.r, r), `${s.id} ${new Date(opened).toISOString()} ${JSON.stringify(t)} ${theirs[i]}`)
    })
  }
})

test('a trade does not change when later days arrive, and it was a waiting order the day before', () => {
  for (const cut of [600, 655, 710, 777, 850]) {
    const then = legends(days.slice(0, cut))!
    const now = legends(days)!
    then.forEach((s, i) => assert.deepEqual(s.closed, now[i]!.closed.filter((t) => t.closed! <= days[cut - 1]!.time)))
  }
  let seen = 0
  for (let n = 501; n < days.length; n++) {
    const today = days[n]!
    const quiet: Day = { time: today.time, open: today.open, high: today.open, low: today.open, close: today.open }
    const waiting = legends([...days.slice(0, n), quiet])!
    const after = legends(days.slice(0, n + 1))!
    for (const i of [0, 1, 2]) {
      const t = [...after[i]!.open, ...after[i]!.closed].find((x) => x.opened === today.time)
      if (!t || waiting[i]!.open.length) continue
      const order = waiting[i]!.orders.find((o) => o.side === t.side)!
      assert.ok(t.side * t.entry >= t.side * order.price)
      seen++
    }
  }
  assert.ok(seen > 10)
})

test('missing or too few days give nothing, and an open trade always has its exit on the losing side of the price', () => {
  assert.equal(legends(days.slice(0, 100)), null)
  assert.equal(legends([...days.slice(0, 700), ...days.slice(701)]), null)
  for (let n = 520; n < days.length; n += 7) for (const s of legends(days.slice(0, n))!) {
    const sum = sumUp(s)
    assert.equal(sum == null, s.open.length === 0)
    if (s.id !== 'ensemble') for (const t of s.open) assert.ok(t.side * t.out > t.side * t.exit)
  }
})
