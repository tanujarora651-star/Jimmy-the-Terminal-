import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candle } from '../events.ts'
import { M15 } from './bars.ts'
import { isOpen, methodOf, runPrime, type PrimeView } from './live.ts'
import { PERP_COSTS } from './rules.ts'
import { needsMinutes, scanRows } from './scan.ts'
import { resultR } from './trade.ts'

function walk(n: number, seed: number): Candle[] {
  let s = seed
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  let px = 40_000
  let drift = 0
  return Array.from({ length: n }, (_, i) => {
    if (i % 90 === 0) drift = (rnd() - 0.5) * 60
    const open = px
    px += (rnd() - 0.5) * (i % 11 === 0 ? 700 : 220) + drift
    return { time: Date.UTC(2024, 0, 1) + i * M15, open, high: Math.max(open, px) + rnd() * 60, low: Math.min(open, px) - rnd() * 60, close: px, volume: 1 + rnd() * 9, buyVolume: 1 }
  })
}
const rows = walk(2400, 7)
const views: PrimeView[] = []
for (let i = 1900; i < 2400; i += 2) views.push(runPrime(rows, { costs: PERP_COSTS, now: rows[i]!.time + M15 })!)

test('the trade list holds every open and closed trade of the chosen rules, wins and losses alike', () => {
  let open = 0
  let lost = 0
  for (const v of views) for (const method of ['fib', 'first'] as const) {
    const got = scanRows([{ market: 'BTC', kind: 'PERP', view: v, error: '' }], method)
    const mine = v.ended.filter((p) => methodOf(p.rule) === method)
    for (const p of mine.filter(isOpen)) assert.ok(got.open.some((r) => r.plan === p || (r.both && r.plan.signal!.ref === p.signal!.ref && r.plan.idea.side === p.idea.side)))
    assert.equal(new Set(got.open.map((r) => r.trigger)).size, got.open.length)
    assert.equal(got.closed.length, mine.filter((p) => p.stage !== 'MISSED' && p.trade?.closed != null && p.trade.closed >= v.asOf - 14 * 96 * M15).length)
    assert.ok(Math.abs(got.sum - got.closed.reduce((n, r) => n + resultR(r.plan.trade!), 0)) < 1e-9)
    for (const r of [...got.open, ...got.zone, ...got.closed]) assert.equal(methodOf(r.plan.rule), method)
    assert.equal(got.zone.length + got.wait.length > 0, v.plans.some((p) => methodOf(p.rule) === method))
    for (const r of got.zone) assert.ok(r.plan.stage === 'TAPPED' && r.plan.needs != null)
    for (const r of got.open) assert.ok(r.plan.signal && (r.plan.trade?.closed ?? null) === null)
    if (got.open.length) assert.ok(needsMinutes(v))
    open += got.open.length
    lost += got.closed.filter((r) => resultR(r.plan.trade!) < 0).length
  }
  assert.ok(open > 0 && lost > 0)
})

test('a market with old or missing prices shows no trade', () => {
  const v = views.find((x) => x.ended.some(isOpen))!
  assert.ok(scanRows([{ market: 'BTC', kind: 'PERP', view: v, error: '' }], 'first').open.length + scanRows([{ market: 'BTC', kind: 'PERP', view: v, error: '' }], 'fib').open.length > 0)
  const old = { ...v, feed: { ...v.feed, ok: false } }
  for (const view of [old, null]) for (const method of ['fib', 'first'] as const) {
    const got = scanRows([{ market: 'BTC', kind: 'PERP', view, error: 'old' }], method)
    assert.equal(got.open.length + got.zone.length + got.closed.length, 0)
  }
})
