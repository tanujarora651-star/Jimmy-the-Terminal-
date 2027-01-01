import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { H4, OPTIMISED, ORIGINAL, OnePercent, PAPER, WITH_TREND, netOf, qualifies, rOf, type Bar, type Config } from './onePercent.ts'
import { LOAD_FROM, PAPER_FROM, WARM_FROM, liveView } from './onePercentLive.ts'

const T0 = Date.UTC(2026, 0, 1)
/** [open, high, low, close] rows, one per 4-hour candle. */
const bars = (rows: number[][], from = T0): Bar[] => rows.map(([open, high, low, close], i) => ({ time: from + i * H4, open, high, low, close }))
const free = { fee: 0, slip: 0 }
const fixed: Config = { rules: { ...ORIGINAL, riskFilter: false }, sizing: { kind: 'notional', usd: 1000 }, costs: free, capital: 10_000, maintenance: 0.005, initialMargin: 0.01 }
const play = (rows: number[][], cfg: Config = fixed) => {
  const e = new OnePercent(cfg)
  for (const b of bars(rows)) e.step(b)
  return e
}
const near = (a: number, b: number, d = 1e-9) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`)

const GREEN = [100, 102.5, 99.5, 102] // body 2%
const RED = [100, 100.5, 97.5, 98] // body 2%
const QUIET = [102, 102.2, 101.8, 102]

test('1%: the body must be strictly between the limits', () => {
  const bar = (close: number): Bar => ({ time: 0, open: 100, high: 110, low: 90, close })
  assert.equal(qualifies(bar(101), ORIGINAL), false)
  assert.equal(qualifies(bar(101.01), ORIGINAL), true)
  assert.equal(qualifies(bar(103), ORIGINAL), false)
  assert.equal(qualifies(bar(97.01), ORIGINAL), true)
  assert.equal(qualifies(bar(103.3), ORIGINAL), false)
  assert.equal(qualifies(bar(103.3), OPTIMISED), true)
})

test('1%: a green candle buys above its high with the stop at its low', () => {
  const e = play([GREEN])
  assert.deepEqual([e.orders[0].dir, e.orders[0].price, e.orders[0].stop], [1, 102.5, 99.5])
  near(e.orders[0].target, 102.5 + 4 * 3)
  const f = play([GREEN, [102, 103, 101.5, 102.8]])
  near(f.setup!.entry, 102.5)
  near(f.setup!.legs[0].qty, 1000 / 102.5)
})

test('1%: a red candle sells below its low with the stop at its high', () => {
  const e = play([RED, [98, 98.2, 97, 97.2]])
  assert.equal(e.setup!.dir, -1)
  near(e.setup!.entry, 97.5)
  near(e.setup!.stop, 100.5)
  near(e.setup!.legs[0].target, 97.5 - 4 * 3)
})

test('1%: an entry that is not filled ends after the next candle', () => {
  const e = play([GREEN, QUIET, [102, 104, 101.9, 102.1]])
  assert.equal(e.setup, null)
  assert.equal(e.closed.length, 0)
  assert.equal(e.missed, 1)
})

test('1%: a gap past the trigger fills at the open, not at the better trigger price', () => {
  near(play([GREEN, [104, 104.5, 103.5, 104.2]]).setup!.entry, 104)
})

test('1%: only one more entry, and only after another candle the same way', () => {
  const up = [102.8, 105.5, 102.6, 105] // 2.1%, same way
  const red = [102.8, 103, 100.9, 101.2] // 1.6%, the other way
  const one = play([GREEN, [102, 103, 101.5, 102.8], red])
  assert.equal(one.orders.length, 0)
  const two = play([GREEN, [102, 103, 101.5, 102.8], up])
  assert.equal(two.orders[0].leg, 2)
  near(two.orders[0].price, 105.5)
  near(two.orders[0].stop, 102.6)
  const full = play([GREEN, [102, 103, 101.5, 102.8], up, [105, 106, 104.8, 105.8], [105.8, 108.5, 105.6, 108]])
  assert.equal(full.setup!.legs.length, 2)
  assert.equal(full.orders.length, 0)
  near(full.setup!.legs[1].target, 105.5 + 4 * (105.5 - 102.6))
})

test('1%: the shared stop follows strong candles and never goes back', () => {
  const big = [102.8, 108, 102.7, 107.5] // 4.6%: too big to enter on, strong enough to trail
  const e = play([GREEN, [102, 103, 101.5, 102.8], big])
  assert.equal(e.orders.length, 0)
  near(e.setup!.stop, 102.7)
  const wide = play([GREEN, [102, 103, 101.5, 102.8], big, [107.5, 110, 102.71, 109]])
  near(wide.setup!.stop, 102.71)
  const weak = play([GREEN, [102, 103, 101.5, 102.8], big, [107.5, 108.2, 107.2, 108]])
  near(weak.setup!.stop, 102.7)
})

test('1%: half comes off at 4R and the rest stays on the trail', () => {
  const e = play([GREEN, [102, 103, 101.5, 102.8], [103, 115, 102.9, 114], [114, 114.5, 102, 103]])
  const s = e.closed[0]
  assert.deepEqual(s.exits.map((x) => x.reason), ['target', 'stop'])
  near(s.exits[0].price, 114.5)
  near(s.exits[0].qty, s.legs[0].qty / 2)
  near(s.exits[1].price, 102.9)
  near(netOf(s), (s.legs[0].qty / 2) * (114.5 - 102.5 + 102.9 - 102.5))
})

test('1%: when one candle touches both the stop and the target, the stop counts', () => {
  const e = play([GREEN, [102, 103, 101.5, 102.8], [103, 120, 99, 101]])
  assert.deepEqual(e.closed[0].exits.map((x) => x.reason), ['stop'])
  assert.equal(e.ambiguous, 1)
})

test('1%: small candles decide the order when they are there', () => {
  const list = bars([GREEN, [102, 103, 101.5, 102.8], [103, 120, 99, 101]])
  const e = new OnePercent(fixed)
  e.step(list[0])
  e.step(list[1])
  const t = list[2].time
  e.step(list[2], [{ time: t, open: 103, high: 120, low: 102.9, close: 119 }, { time: t + 7_200_000, open: 119, high: 119, low: 99, close: 101 }])
  assert.deepEqual(e.closed[0].exits.map((x) => x.reason), ['target', 'stop'])
  assert.equal(e.ambiguous, 0)
})

test('1%: after a win, a setup that risks more than the win made is skipped', () => {
  const cfg = { ...fixed, rules: ORIGINAL }
  // A small win: stopped out on the trail a little above the entry.
  const win = [GREEN, [102, 103, 101.5, 102.8], [102.8, 104.5, 102.7, 104.2], [104.2, 104.3, 102.6, 103.4]]
  const e = play(win, cfg)
  assert.equal(e.closed.length, 1)
  assert.ok(netOf(e.closed[0]) > 0)
  near(e.filter!.winPct, ((102.7 - 102.5) / 102.5) * 100, 1e-9)
  const skipped = play([...win, [103, 105.6, 102.9, 105]], cfg)
  assert.equal(skipped.orders.length, 0)
  assert.equal(skipped.filtered, 1)
  // Price never reached the skipped entry, so the filter still holds. Once it is reached, it is used up.
  assert.ok(play([...win, [103, 105.6, 102.9, 105], [105, 105.5, 104.8, 105]], cfg).filter)
  assert.equal(play([...win, [103, 105.6, 102.9, 105], [105, 105.7, 104.8, 105]], cfg).filter, null)
})

const LOSS = [GREEN, [102, 103, 99, 99.5]]
test('1%: the 5x multiplier exists only for reproducing the video, and ends after a win', () => {
  const five = Array.from({ length: 5 }, () => LOSS).flat()
  const cfg: Config = { ...fixed, sizing: { kind: 'notional', usd: 1000, streak: { after: 5, by: 5 } } }
  const e = play([...five, GREEN], cfg)
  assert.equal(e.losses, 5)
  near(e.orders[0].qty, 5000 / 102.5)
  const won = play([...five, GREEN, [102, 103, 101.5, 102.8], [102.8, 108, 104, 107.5], [107.5, 107.6, 103, 103.5]], cfg)
  assert.equal(won.losses, 0)
  assert.equal(won.multiplier, 1)
  assert.equal(play([...five, GREEN]).multiplier, 1)
  assert.equal(PAPER.sizing.kind, 'risk')
  assert.equal(play([...five, GREEN], { ...PAPER, capital: 10_000 }).multiplier, 1)
})

test('1%: a whole setup, both entries and costs, never plans to lose more than its share', () => {
  for (const pct of [0.25, 0.5, 1]) {
    const cfg: Config = { ...PAPER, sizing: { kind: 'risk', pct, maxLeverage: 5 } }
    const one = play(LOSS, cfg).closed[0]
    assert.ok(-netOf(one) <= (10_000 * pct) / 100 + 1e-6)
    near(rOf(one), -0.5, 1e-3)
    // The second entry goes on, then everything is stopped out at once.
    const two = play([GREEN, [102, 103, 101.5, 102.8], [102, 104.5, 99.6, 104], [104, 104.8, 99, 99.2]], cfg).closed[0]
    assert.equal(two.legs.length, 2)
    assert.ok(two.legs[1].qty <= two.legs[0].qty + 1e-9)
    assert.ok(-netOf(two) <= (10_000 * pct) / 100 + 1e-3, `${netOf(two)}`)
  }
})

test('1%: fees, slippage and funding all make the result worse', () => {
  const rows = [GREEN, [102, 103, 101.5, 102.8], [103, 115, 102.9, 114], [114, 114.5, 102, 103]]
  const clean = netOf(play(rows).closed[0])
  assert.ok(netOf(play(rows, { ...fixed, costs: { fee: 0.06, slip: 0 } }).closed[0]) < clean)
  assert.ok(netOf(play(LOSS, { ...fixed, costs: { fee: 0, slip: 0.03 } }).closed[0]) < netOf(play(LOSS).closed[0]))
  const e = play(rows.slice(0, 2))
  const before = e.equity
  e.fund(0.0001, 102.8)
  assert.ok(e.equity < before)
  near(before - e.equity, e.size() * 102.8 * 0.0001)
})

test('1%: at 50x the exchange closes the trade before the stop', () => {
  const cfg: Config = { ...fixed, sizing: { kind: 'isolated', marginPct: 10, leverage: 50 }, initialMargin: 0.02 }
  const s = play([GREEN, [102, 103, 100.5, 101]], cfg).closed[0]
  assert.equal(s.liquidated, true)
  assert.equal(s.exits[0].reason, 'liquidated')
  near(s.gross, -1000, 1e-6)
  assert.equal(play([GREEN, [102, 103, 100.5, 101]]).closed.length, 0)
})

test('1%: an account that cannot cover its margin is wiped out, not carried on', () => {
  const cfg: Config = { ...fixed, sizing: { kind: 'notional', usd: 5000 }, capital: 100 }
  const e = play([GREEN, [102, 103, 99, 99.5], GREEN, [102, 103, 101.5, 102.8]], cfg)
  assert.equal(e.bust, true)
  assert.equal(e.equity, 0)
  assert.equal(e.closed.length, 1)
})

test('1%: buying at the next open instead of the breakout is a separate setting', () => {
  const e = play([GREEN, [102.1, 102.3, 101.9, 102.2]], { ...fixed, rules: { ...fixed.rules, entry: 'open' } })
  near(e.setup!.entry, 102.1)
  near(e.setup!.stop, 99.5)
})

function walk(n: number, seed = 5, from = T0) {
  const rows: number[][] = []
  let p = 50_000
  let r = seed
  const rand = () => (r = (r * 16_807) % 2_147_483_647) / 2_147_483_647 - 0.5
  for (let i = 0; i < n; i++) {
    const o = p
    const c = o * (1 + rand() * 0.05)
    rows.push([o, Math.max(o, c) * (1 + Math.abs(rand()) * 0.008), Math.min(o, c) * (1 - Math.abs(rand()) * 0.008), c])
    p = c
  }
  return bars(rows, from)
}

test('1%: later candles never change earlier trades', () => {
  const all = walk(900)
  const full = new OnePercent(PAPER)
  for (const b of all) full.step(b)
  assert.ok(full.closed.length > 40)
  for (const cut of [200, 431, 700]) {
    const part = new OnePercent(PAPER)
    for (const b of all.slice(0, cut)) part.step(b)
    assert.deepEqual(part.closed, full.closed.slice(0, part.closed.length))
  }
})

test('1%: the account always equals the start plus every result', () => {
  for (const cfg of [PAPER, { ...fixed, costs: PAPER.costs }]) {
    const e = new OnePercent(cfg)
    const all = walk(1500, 11)
    for (const b of all) e.step(b)
    e.finish(all.at(-1)!)
    near(e.equity, cfg.capital + e.closed.reduce((a, s) => a + netOf(s), 0), 1e-6)
  }
})

test('1% live: waiting, open, stale and quiet', () => {
  const at = PAPER_FROM
  const list = bars([GREEN, [102, 102.4, 101.8, 102.2]], at)
  const wait = liveView(list, at + H4 + 60_000)
  assert.deepEqual([wait.decision, wait.state, wait.entry, wait.stop], ['LONG', 'WAITING', 102.5, 99.5])
  assert.equal(wait.expires, at + 2 * H4)
  assert.equal(wait.second.state, 'NOT YET')
  const open = liveView(bars([GREEN, [102, 103, 101.5, 102.9]], at), at + H4 + 60_000)
  assert.equal(open.state, 'OPEN')
  near(open.entry!, 102.5 * 1.0003)
  assert.ok(open.openR! > 0)
  const quiet = liveView(bars([QUIET, QUIET], at), at + H4 + 60_000)
  assert.deepEqual([quiet.decision, quiet.state], ['NO TRADE', 'NONE'])
  const old = liveView(list, at + 9 * H4)
  assert.deepEqual([old.decision, old.state, old.fresh], ['NO TRADE', 'STALE', false])
  assert.equal(liveView([], at).state, 'STALE')
})

test('1% live: the moving candle is shown but never counted as closed', () => {
  const v = liveView(bars([QUIET, GREEN], PAPER_FROM), PAPER_FROM + H4 + 60_000)
  assert.equal(v.decision, 'NO TRADE')
  assert.equal(v.forming!.qualifies, true)
  assert.equal(v.recent.length, 0)
})

test('1% live: the journal counts only setups signalled after the rules were frozen', () => {
  const all = walk(2500, 3, WARM_FROM)
  const v = liveView(all, all.at(-1)!.time + H4 + 1000)
  assert.ok(v.journal.closed.length > 0 && v.journal.before.length > 0)
  assert.ok(v.journal.closed.every((s) => s.signal >= PAPER_FROM))
  assert.ok(v.journal.before.every((s) => s.signal < PAPER_FROM))
  assert.equal(v.multiplier, 1)
})

test('1% live: refuses the multiplier and 50x, and cannot send orders', () => {
  const list = bars([GREEN], PAPER_FROM)
  assert.throws(() => liveView(list, PAPER_FROM + H4, { ...fixed, sizing: { kind: 'notional', usd: 1000, streak: { after: 5, by: 5 } } }))
  assert.throws(() => liveView(list, PAPER_FROM + H4, { ...fixed, sizing: { kind: 'isolated', marginPct: 10, leverage: 50 } }))
  for (const f of ['onePercent.ts', 'onePercentLive.ts']) assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /fetch\(|WebSocket|XMLHttp|\/order|apiKey/i)
})

test('1%: a version is called validated only if every check passed', () => {
  const r = JSON.parse(readFileSync(new URL('onePercentResults.json', import.meta.url), 'utf8')) as { versions: Record<string, { validated: boolean; checks: { pass: boolean }[] }> }
  for (const v of Object.values(r.versions)) assert.equal(v.validated, v.checks.every((c) => c.pass))
})

test('1% with trend: buys only above the long average and sells only below it', () => {
  const rules = { ...WITH_TREND, trend: 3, riskFilter: false }
  const cfg = { ...fixed, rules }
  const low = [[90, 90.2, 89.8, 90], [90, 90.2, 89.8, 90]]
  const high = [[120, 120.2, 119.8, 120], [120, 120.2, 119.8, 120]]
  assert.equal(play([GREEN], cfg).orders.length, 0) // too few candles
  assert.equal(play([...low, GREEN], cfg).orders[0].dir, 1)
  assert.equal(play([...low, RED], cfg).orders.length, 0)
  assert.equal(play([...low, RED], cfg).against, true)
  assert.equal(play([...high, RED], cfg).orders[0].dir, -1)
  assert.equal(play([...high, GREEN], cfg).orders.length, 0)
  near(play([...high, ...low], cfg).average!, 100)
  assert.equal(WITH_TREND.trend! * H4, 200 * 86_400_000)
  assert.equal(new OnePercent(fixed).average, null)
})

test('1% live with trend: older candles feed the average but never open a trade', () => {
  const all = walk(1700, 9, LOAD_FROM)
  const now = all.at(-1)!.time + H4 + 1000
  const v = liveView(all, now, { ...PAPER, rules: WITH_TREND })
  assert.ok(v.average! > 0)
  assert.ok([...v.journal.before, ...v.journal.closed].length > 0)
  assert.ok([...v.journal.before, ...v.journal.closed].every((s) => s.signal > WARM_FROM))
  assert.equal(liveView(all, now).average, null)
  // The published version gives the same answer however many older candles are loaded.
  assert.deepEqual(liveView(all, now), liveView(all.filter((b) => b.time >= WARM_FROM), now))
})

test('1% live: with no trade, it says where the candle must close and shows the order it would place', () => {
  const quiet = [100, 100.2, 99.8, 100]
  const at = PAPER_FROM + H4 + 60_000
  const idle = liveView(bars([quiet, [100, 100.3, 99.9, 100.1]], PAPER_FROM), at)
  assert.deepEqual(idle.needs.map((n) => n.side), ['LONG', 'SHORT'])
  near(idle.needs[0].price, 101)
  near(idle.needs[1].price, 99)
  assert.equal(idle.preview, null)
  const soon = liveView(bars([quiet, GREEN], PAPER_FROM), at)
  assert.equal(soon.decision, 'NO TRADE')
  assert.deepEqual([soon.preview!.side, soon.preview!.entry, soon.preview!.stop], ['LONG', 102.5, 99.5])
  // The preview is exactly the order that follows when the candle does close like that.
  const then = liveView(bars([quiet, GREEN, [102, 102.1, 101.9, 102]], PAPER_FROM), at + H4)
  assert.deepEqual([then.state, then.entry, then.stop], ['WAITING', soon.preview!.entry, soon.preview!.stop])
  // No preview while a trade or an order is running.
  assert.equal(then.preview, null)
  assert.equal(then.needs.length, 0)
})
