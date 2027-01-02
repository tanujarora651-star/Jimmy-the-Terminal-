import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DAY, HALVINGS, HOUR, M5, SCALP, dca, gamaView, halving, keltner, mainOf, moveOf, rsi2, scalp, type Bar, type Strategy } from './gama.ts'

type Rows = number[][]
const f = JSON.parse(readFileSync(new URL('../../research/gama/strategies_fixture.json', import.meta.url), 'utf8')) as { days: Rows; hours: Rows; m5: Rows; keltner: Rows; rsi2: Rows; scalp: Rows; dca: { deals: number; end: number } }
const bars = (rows: Rows) => rows.map(([time, open, high, low, close]) => ({ time, open, high, low, close }) as Bar)
const [days, hours, m5] = [bars(f.days), bars(f.hours), bars(f.m5)]
const over = (c: Bar[], step: number) => c.at(-1)!.time + step
const closed = (s: Strategy) => s.trades.filter((t) => t.closed !== null)
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `${a} ${b}`)
/** One more candle that closes at `close`. */
const then = (c: Bar[], step: number, close: number): Bar[] => { const o = c.at(-1)!.close; return [...c, { time: over(c, step), open: o, high: Math.max(o, close), low: Math.min(o, close), close }] }

test('the daily trades are the same as in the research program', () => {
  for (const [rule, want] of [[keltner, f.keltner], [rsi2, f.rsi2]] as const) {
    assert.ok(want.length > 10)
    assert.deepEqual(closed(rule(days, over(days, DAY))).map((t) => [t.opened, t.closed, t.entry, t.out]), want)
  }
})

test('the scalps are the same as in the research program', () => {
  const got = closed(scalp(m5, over(m5, M5)))
  const want = f.scalp.filter(([opened]) => opened! > m5[SCALP.warm]!.time)
  assert.ok(want.length > 10)
  const same = want.filter((w) => got.some((t) => t.opened === w[0] && t.dir === w[1] && Math.abs(moveOf(t) + 0.0014 - w[2]!) < 1e-9))
  // The program sees which price came first inside a 5-minute candle. Here the stop counts, so a rare one may differ.
  assert.ok(same.length >= want.length - 1, `${same.length} of ${want.length}`)
})

test('the DCA bot makes the same deals as the research program', () => {
  const s = dca(hours, over(hours, HOUR))
  assert.equal(closed(s).length, f.dca.deals)
  assert.ok(closed(s).every((t) => moveOf(t) > 0))
  assert.ok(s.open && s.bought >= 1 && s.used <= 1)
  assert.equal(s.plans.length, 6 - s.bought)
  assert.equal(dca(hours.slice(1), over(hours, HOUR)).state, 'OFF')
})

test('a planned price is exactly where the trade begins', () => {
  let seen = { keltner: 0, rsi2: 0 }
  for (let i = 400; i < days.length; i += 7) {
    const past = days.slice(0, i)
    for (const [id, rule] of [['keltner', keltner], ['rsi2', rsi2]] as const) {
      const s = rule(past, over(past, DAY))
      const p = s.plans[0]
      if (!p) continue
      seen[id]++
      const at = (x: number) => { const c = then(past, DAY, x); return rule(c, over(c, DAY)).state }
      const way = id === 'keltner' ? 1 : -1
      // RSI(2) also needs the close above the 200-day average, which the plan leaves room for.
      assert.equal(at(p.price * (1 + way * 1e-6)), 'OPEN', `${id} ${i}`)
      assert.equal(at(p.price * (1 - way * 1e-6)), 'WAIT', `${id} ${i}`)
    }
  }
  assert.ok(seen.keltner > 50 && seen.rsi2 > 5, JSON.stringify(seen))
  let n = 0
  for (let i = SCALP.warm + 50; i < m5.length; i += 37) {
    const past = m5.slice(0, i)
    const p = scalp(past, over(past, M5)).plans[0]
    // A signal that has already been given opens a trade at any price.
    if (!p || scalp(then(past, M5, past.at(-1)!.close), over(past, M5)).open) continue
    n++
    const at = (x: number) => { const c = then(then(past, M5, x), M5, x); return scalp(c, c.at(-1)!.time).state }
    assert.equal(at(p.price * (1 - p.dir * 1e-6)), 'OPEN')
    assert.equal(at(p.price * (1 + p.dir * 1e-6)), 'WAIT')
  }
  assert.ok(n > 20)
})

test('the halving trade runs from 500 days before to 500 days after', () => {
  const s = halving(days, over(days, DAY))
  assert.equal(s.open!.opened, HALVINGS[3]! - 500 * DAY)
  assert.equal(new Date(s.open!.opened).toISOString().slice(0, 10), '2026-12-04')
  assert.deepEqual(closed(s).map((t) => [t.opened, t.closed]), [[HALVINGS[2]! - 500 * DAY, HALVINGS[2]! + 500 * DAY]])
  assert.equal(s.enter, false)
})

test('only a new trade close to its entry can be entered', () => {
  const [opened] = f.keltner.at(-1)!
  const past = days.filter((d) => d.time < opened!)
  const entry = past.at(-1)!.close
  const unit = keltner(past, opened!).open!
  const risk = unit.entry - unit.stop!
  const enter = (price: number, later = HOUR) => keltner([...past, { time: opened!, open: entry, high: price, low: price, close: price }], opened! + later).enter
  assert.equal(enter(entry), true)
  assert.equal(enter(entry + 0.3 * risk), false)
  assert.equal(enter(entry - 0.6 * risk), false)
  const next = then(past, DAY, entry)
  assert.equal(keltner(next, over(next, DAY) + HOUR).enter, false)
})

test('old prices or missing candles decide nothing, and only strategies that are on are drawn', () => {
  const now = Date.UTC(2026, 10, 21)
  const d = days.filter((x) => x.time <= now)
  const last = m5.at(-1)!
  const live = [...m5, { ...last, time: now }]
  const view = gamaView({ days: d, hours: [], m5: live }, now + 60_000)
  assert.equal(view.fresh, true)
  const all = ['keltner', 'rsi2', 'halving', 'scalp', 'dca'] as const
  const far = (id: (typeof all)[number]) => Math.abs((view.all[id].open?.entry ?? view.all[id].plans[0]?.price ?? Infinity) / view.price! - 1)
  const main = mainOf(view, [...all])!
  assert.ok(all.every((id) => far(main) <= far(id)))
  assert.notEqual(mainOf(view, all.filter((id) => id !== main)), main)
  assert.equal(mainOf(view, []), null)
  assert.equal(view.all.dca.state, 'OFF')
  const old = gamaView({ days: d, hours: [], m5 }, now + HOUR)
  assert.equal(old.fresh, false)
  assert.ok(Object.values(old.all).every((s) => !s.enter))
  const gap = d.filter((_, i) => i !== d.length - 40)
  for (const rule of [keltner, rsi2, halving]) assert.equal(rule(gap, now).state, 'OFF')
  assert.equal(scalp(m5.filter((_, i) => i !== 2000), over(m5, M5)).state, 'OFF')
})
