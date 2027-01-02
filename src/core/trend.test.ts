import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { Day } from './legends.ts'
import { trendMeter, trendRules } from './trend.ts'

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../research/${name}`, import.meta.url), 'utf8'))
const days = (read('legends/fixture.json').days as number[][]).map(([time, open, high, low, close]) => ({ time, open, high, low, close }) as Day)
const theirs = read('popular/fixture.json') as Record<string, string>

test('each of the 30 rules says the same on every day as in the research program', () => {
  const mine = trendRules(days)
  assert.deepEqual(Object.keys(mine).sort(), Object.keys(theirs).sort())
  assert.equal(Object.keys(mine).length, 30)
  for (const [name, p] of Object.entries(mine)) {
    const text = p.map(Number).join('')
    const at = [...text].findIndex((v, i) => v !== theirs[name]![i])
    assert.equal(at, -1, `${name} differs first on day ${at}`)
  }
})

test('the reading comes from closed days only and is refused when days are missing', () => {
  const end = days.at(-1)!
  const noon = end.time + 43_200_000
  const a = trendMeter(days, noon)!
  assert.equal(a.day, days.at(-2)!.time)
  assert.deepEqual(trendMeter([...days.slice(0, -1), { ...end, close: end.close * 3, high: end.high * 3 }], noon), a)
  assert.equal(a.on.length + a.off.length, 30)
  assert.equal(a.past.at(-1), a.on.length)
  // The newest reading becomes an old one unchanged.
  assert.deepEqual(trendMeter(days, end.time + 86_400_000)!.past.slice(0, 29), a.past.slice(1))
  assert.equal(trendMeter(days.filter((_, i) => i !== 700), noon), null)
  assert.equal(trendMeter(days.slice(0, 400), noon), null)
  const words = new Set(Array.from({ length: 300 }, (_, k) => trendMeter(days.slice(0, 600 + k), Infinity)!).map((m) => `${m.word} ${m.on.length >= 20 ? 1 : m.on.length <= 10 ? -1 : 0}`))
  assert.deepEqual([...words].sort(), ['DOWN -1', 'MIXED 0', 'UP 1'])
})
