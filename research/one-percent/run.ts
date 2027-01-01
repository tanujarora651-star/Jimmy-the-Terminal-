/*
 * Runs every test of the 1% candle strategy and writes the results.
 *   node --experimental-strip-types research/one-percent/run.ts <data folder> <output folder>
 * prepare.py builds the data folder. Nothing here places an order.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { H4, OPTIMISED, ORIGINAL, PRESENTER_COSTS, REAL_COSTS, WITH_TREND, netOf, rOf, type Config, type Costs, type Rules, type Setup, type Sizing } from '../../src/core/onePercent.ts'
import { series, type Series } from './data.ts'
import { bootstrap, drawdown, mean, rng, run, sd, stats, type Opts, type Run } from './stats.ts'

const [dir, out] = process.argv.slice(2)
if (!dir || !out) throw new Error('usage: run.ts <data folder> <output folder>')
mkdirSync(out, { recursive: true })

const DAY = 86_400_000
const utc = (d: string) => Date.parse(`${d}T00:00Z`)
const S = {
  bitstamp: series(dir, 'bitstamp', ['1m'], '1m'),
  binance_spot: series(dir, 'binance_spot', ['1m', '30m', '1h', '2h'], '1m from 2025, 30m in 2024, 1h in 2022-2023, 2h before'),
  bybit_perp: series(dir, 'bybit_perp', ['15m'], '15m'),
  binance_perp: series(dir, 'binance_perp', ['15m'], '15m'),
}
type Name = keyof typeof S
const names = Object.keys(S) as Name[]
const RULES: Record<'A' | 'B', Rules> = { A: ORIGINAL, B: OPTIMISED }
const risk = (pct: number): Sizing => ({ kind: 'risk', pct, maxLeverage: 5 })
const flat: Sizing = { kind: 'notional', usd: 1000 }
const multiplied: Sizing = { ...flat, streak: { after: 5, by: 5 } }
const cfg = (rules: Rules, sizing: Sizing, costs: Costs = REAL_COSTS, capital = 10_000): Config => ({ rules, sizing, costs, capital, maintenance: 0.005, initialMargin: sizing.kind === 'notional' ? 0.01 : sizing.kind === 'isolated' ? 1 / sizing.leverage : 0.2 })
const go = (s: Series, c: Config, o: Opts = {}) => {
  const r = run(s, c, o)
  return { r, s: stats(r, c.capital) }
}
const results: Record<string, unknown> = {}
const round = (_k: string, v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(7)) : v)
const save = (key: string, value: unknown) => {
  results[key] = value
  writeFileSync(`${out}/results.json`, JSON.stringify(results, round, 1))
  console.log('done', key)
}

save('data', Object.fromEntries(names.map((n) => [n, { from: new Date(S[n].bars[0].time).toISOString(), to: new Date(S[n].bars.at(-1)!.time + H4).toISOString(), candles4h: S[n].bars.length, insideCandles: S[n].finest, funding: S[n].funding ? 'real Binance funding' : 'not available' }])))

// A and B, exactly as published: $1,000 per entry on a $1,000 account, as shown in the video.
const published: Record<string, unknown> = {}
for (const n of names) for (const v of ['A', 'B'] as const) for (const [m, z] of [['x5', multiplied], ['flat', flat]] as const) for (const [c, k] of [['presenter', PRESENTER_COSTS], ['realistic', REAL_COSTS]] as const) {
  const noFunding = c === 'presenter' ? { assumedFunding: 0 } : {}
  published[`${n}|${v}|${m}|${c}`] = go(S[n], cfg(RULES[v], z, k, 1000), noFunding).s
  if (c === 'presenter') published[`${n}|${v}|${m}|${c}|10k`] = go(S[n], cfg(RULES[v], z, k, 10_000), noFunding).s
}
save('published', published)

// What the video showed (recorded around 9 December 2026), next to the same windows here.
const claimEnd = utc('2026-12-09')
const windows = { all2017: [0, claimEnd], oneYear: [utc('2025-12-09'), claimEnd], ninetyDays: [utc('2026-09-10'), claimEnd] }
const claims: Record<string, unknown> = {}
for (const n of ['bitstamp', 'binance_spot'] as const) for (const v of ['A', 'B'] as const) for (const [w, [from, to]] of Object.entries(windows)) for (const [m, z] of [['x5', multiplied], ['flat', flat]] as const) claims[`${n}|${v}|${w}|${m}`] = go(S[n], cfg(RULES[v], z, PRESENTER_COSTS, 1000), { from, to }).s
save('claims', claims)

// The published version started in every month: how often does the account reach zero?
const starts = (s: Series, tail: number) => {
  const list: number[] = []
  const end = s.bars.at(-1)!.time + H4
  for (let d = new Date(s.bars[0].time); ;) {
    const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + (d.getUTCDate() > 1 ? 1 : 0), 1)
    if (t + tail > end) return list
    list.push(t)
    d = new Date(Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + 1, 1))
  }
}
const ruin: Record<string, unknown> = {}
for (const n of names) for (const v of ['A', 'B'] as const) for (const [m, z] of [['x5', multiplied], ['flat', flat]] as const) {
  const runs = starts(S[n], 365 * DAY).map((from) => go(S[n], cfg(RULES[v], z, PRESENTER_COSTS, 1000), { from, assumedFunding: 0 }).s)
  ruin[`${n}|${v}|${m}`] = { starts: runs.length, wipedOut: runs.filter((x) => x.end < 100).length, medianReturnPct: median(runs.map((x) => x.returnPct)) }
}
save('ruin', ruin)

// C: no multiplier, fixed share of equity per complete setup.
const fixed: Record<string, unknown> = {}
const main: Record<string, Run> = {}
for (const n of names) for (const v of ['A', 'B'] as const) for (const pct of [0.25, 0.5, 1]) {
  const { r, s } = go(S[n], cfg(RULES[v], risk(pct)))
  fixed[`${n}|${v}|${pct}`] = { ...s, uncertainty: bootstrap(r.setups, pct) }
  if (pct === 0.5) main[`${n}|${v}`] = r
  if (pct === 0.25) main[`${n}|${v}|paper`] = r
}
save('fixedRisk', fixed)

// D: next-open entry against the breakout entry, everything else equal.
const entry: Record<string, unknown> = {}
for (const n of names) for (const v of ['A', 'B'] as const) for (const e of ['breakout', 'open'] as const) {
  const { r, s } = go(S[n], cfg({ ...RULES[v], entry: e }, risk(0.5)))
  entry[`${n}|${v}|${e}`] = { ...s, uncertainty: bootstrap(r.setups, 0.5) }
}
save('entry', entry)

// Costs, funding and candle-order checks.
const sensitivity: Record<string, unknown> = {}
for (const n of ['bitstamp', 'bybit_perp'] as const) for (const v of ['A', 'B'] as const) for (const slip of [0, 0.03, 0.06, 0.1, 0.15]) {
  const s = go(S[n], cfg(RULES[v], risk(0.5), { fee: 0.06, slip })).s
  sensitivity[`${n}|${v}|slip ${slip}`] = { returnPct: s.returnPct, expectancyR: s.expectancyR, profitFactor: s.profitFactor }
}
for (const v of ['A', 'B'] as const) {
  const pick = (s: ReturnType<typeof stats>) => ({ returnPct: s.returnPct, expectancyR: s.expectancyR, funding: s.funding, unclearCandles: s.unclearCandles })
  sensitivity[`binance_perp|${v}|real funding`] = pick(go(S.binance_perp, cfg(RULES[v], risk(0.5))).s)
  sensitivity[`binance_perp|${v}|no funding`] = pick(go(S.binance_perp, cfg(RULES[v], risk(0.5)), { assumedFunding: 0 }).s)
  sensitivity[`bybit_perp|${v}|ASSUMED funding 0.01% per 8h`] = pick(go(S.bybit_perp, cfg(RULES[v], risk(0.5)), { assumedFunding: 0.0001 }).s)
  sensitivity[`bitstamp|${v}|4h candles only, worst case`] = pick(go(S.bitstamp, cfg(RULES[v], risk(0.5)), { coarse: true }).s)
}
save('sensitivity', sensitivity)

// 50x: hypothetical only. Each entry puts 10% of the account up as isolated margin.
const stress: Record<string, unknown> = {}
for (const n of ['bitstamp', 'bybit_perp'] as const) for (const v of ['A', 'B'] as const) for (const leverage of [5, 10, 20, 50]) {
  const c = cfg(RULES[v], { kind: 'isolated', marginPct: 10, leverage })
  const { s } = go(S[n], c)
  const days: number[] = []
  const at = starts(S[n], 365 * DAY)
  for (const from of at) {
    const r = run(S[n], c, { from, to: from + 365 * DAY })
    const k = r.equity.findIndex((e) => e < c.capital * 0.1)
    if (k >= 0) days.push((r.time[k] - from) / DAY)
  }
  stress[`${n}|${v}|${leverage}x`] = { setups: s.setups, setupsLiquidated: s.liquidations, returnPct: s.returnPct, maxDrawdownPct: s.maxDrawdownPct, oneYearStarts: at.length, lost90PctWithinAYear: days.length, medianDaysToLose90Pct: days.length ? median(days) : null }
}
save('stress', stress)

// Rolling one-year tests starting every month, and the latest windows.
const rolling: Record<string, unknown> = {}
for (const n of names) for (const v of ['A', 'B'] as const) {
  const list = starts(S[n], 365 * DAY).map((from) => {
    const s = go(S[n], cfg(RULES[v], risk(0.5)), { from, to: from + 365 * DAY }).s
    return { start: new Date(from).toISOString().slice(0, 7), returnPct: s.returnPct, maxDrawdownPct: s.maxDrawdownPct, setups: s.setups }
  })
  const rs = list.map((x) => x.returnPct)
  rolling[`${n}|${v}`] = { windows: list.length, profitable: rs.filter((x) => x > 0).length, worst: Math.min(...rs), median: median(rs), best: Math.max(...rs), list }
}
save('rolling', rolling)
const recent: Record<string, unknown> = {}
for (const n of ['bitstamp', 'binance_spot'] as const) for (const v of ['A', 'B'] as const) for (const d of [30, 90, 365]) {
  const to = S[n].bars.at(-1)!.time + H4
  recent[`${n}|${v}|${d}d`] = go(S[n], cfg(RULES[v], risk(0.5)), { from: to - d * DAY }).s
}
// Everything after the video was published: the only candles nobody could have tuned on.
for (const n of ['bitstamp', 'binance_spot'] as const) for (const v of ['A', 'B'] as const) recent[`${n}|${v}|after video`] = go(S[n], cfg(RULES[v], risk(0.5)), { from: claimEnd }).s
save('recent', recent)

// Market type, known at the time of the signal: the previous 90 days up over 15%, down over 15%, or between.
const regimes: Record<string, unknown> = {}
for (const n of names) for (const v of ['A', 'B'] as const) {
  const closes = new Map(S[n].bars.map((b) => [b.time + H4, b.close]))
  const groups: Record<string, Setup[]> = { bull: [], bear: [], sideways: [] }
  for (const s of main[`${n}|${v}`].setups) {
    const now = closes.get(s.signal)
    const then = closes.get(s.signal - 90 * DAY)
    if (!now || !then) continue
    const move = now / then - 1
    groups[move > 0.15 ? 'bull' : move < -0.15 ? 'bear' : 'sideways'].push(s)
  }
  regimes[`${n}|${v}`] = Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, { setups: g.length, winRate: (g.filter((s) => netOf(s) > 0).length / g.length) * 100, expectancyR: mean(g.map(rOf)), totalR: g.reduce((a, s) => a + rOf(s), 0) }]))
  const sides = [1, -1].map((d) => main[`${n}|${v}`].setups.filter((s) => s.dir === d))
  Object.assign(regimes[`${n}|${v}`] as object, { longs: { setups: sides[0].length, expectancyR: mean(sides[0].map(rOf)) }, shorts: { setups: sides[1].length, expectancyR: mean(sides[1].map(rOf)) } })
}
save('regimes', regimes)

// Walk-forward: choose settings on three years, trade them on the next year, move on.
const grid: Rules[] = []
for (const minBody of [0.75, 1, 1.25, 1.5]) for (const maxBody of [2.5, 3, 3.4, 4, 5]) for (const trailBody of [0.75, 1, 1.3, 1.6]) grid.push({ ...ORIGINAL, minBody, maxBody, trailBody })
const walk: Record<string, unknown> = {}
for (const [n, first, last] of [['bitstamp', 2020, 2026], ['binance_spot', 2021, 2026], ['bybit_perp', 2023, 2025]] as [Name, number, number][]) {
  const runs = grid.map((g) => run(S[n], cfg(g, risk(0.5))).setups)
  const between = (list: Setup[], a: number, b: number) => list.filter((s) => s.signal >= a && s.closed < b)
  const score = (list: Setup[]) => {
    const r = list.map(rOf)
    return r.length < 50 ? -Infinity : (mean(r) / sd(r)) * Math.sqrt(r.length)
  }
  const steps = []
  const oos: Setup[] = []
  for (let y = first; y <= last; y++) {
    const from = Date.UTC(y, 0, 1)
    const scored = runs.map((list, i) => ({ i, t: score(between(list, Date.UTC(y - 3, 0, 1), from)) })).sort((a, b) => b.t - a.t)
    const best = scored[0].i
    const test = runs[best].filter((s) => s.signal >= from && s.signal < Date.UTC(y + 1, 0, 1))
    oos.push(...test)
    const fixedR = (v: 'A' | 'B') => mean(main[`${n}|${v}`].setups.filter((s) => s.signal >= from && s.signal < Date.UTC(y + 1, 0, 1)).map(rOf))
    steps.push({ year: y, minBody: grid[best].minBody, maxBody: grid[best].maxBody, trailBody: grid[best].trailBody, trainR: mean(between(runs[best], Date.UTC(y - 3, 0, 1), from).map(rOf)), testSetups: test.length, testR: mean(test.map(rOf)), versionA: fixedR('A'), versionB: fixedR('B') })
  }
  const grow = oos.reduce((e, s) => e * (1 + (rOf(s) * 0.5) / 100), 1)
  walk[n] = { steps, outOfSample: { setups: oos.length, returnPct: (grow - 1) * 100, ...bootstrap(oos, 0.5) }, gridProfitable: runs.filter((l) => mean(l.map(rOf)) > 0).length, gridSize: grid.length }
}
save('walkForward', walk)

// Baselines at the same risk per setup.
const base: Record<string, unknown> = {}
for (const n of names) {
  const s = S[n]
  const price = s.bars.map((b) => b.close)
  const first = s.bars[0].open
  const hold = { returnPct: (price.at(-1)! / first - 1) * 100 - 0.18, maxDrawdownPct: drawdown(price, s.bars.map((b) => b.low), first).pct }
  const moves = (v: number[]) => v.slice(1).map((x, i) => x / v[i] - 1)
  const holdVol = sd(moves(price))
  for (const v of ['A', 'B'] as const) {
    const m = main[`${n}|${v}`]
    const own = moves(m.equity)
    const share = sd(own) / holdVol
    const held = moves(price).reduce((e, x) => e * (1 + x * share), 1)
    const everything = go(s, cfg({ ...RULES[v], minBody: 0, maxBody: 1000 }, risk(0.5))).s
    const actual = mean(m.setups.map(rOf))
    const random: number[] = []
    for (let k = 0; k < 400; k++) {
      const rand = rng(1000 + k)
      random.push(mean(run(s, { ...cfg(RULES[v], risk(0.5)), side: () => (rand() < 0.5 ? 1 : -1) }).setups.map(rOf)))
    }
    random.sort((a, b) => a - b)
    const perYear = Math.sqrt(365.25 * 6)
    base[`${n}|${v}`] = {
      strategyR: actual, strategyReturnPct: (m.equity.at(-1)! / 10_000 - 1) * 100, strategySharpe: (mean(own) / sd(own)) * perYear,
      buyAndHold: { ...hold, sharpe: (mean(moves(price)) / holdVol) * perYear }, buyAndHoldAtSameRisk: { shareOfAccount: share, returnPct: (held - 1) * 100 },
      everyCandleBreakout: { expectancyR: everything.expectancyR, returnPct: everything.returnPct, setups: everything.setups },
      randomDirection: { runs: random.length, medianR: median(random), best5PctR: random[Math.floor(random.length * 0.95)], beatenByRandom: random.filter((x) => x >= actual).length / random.length },
    }
  }
}
save('baselines', base)

// Pass or fail. A version is only called validated when every line passes.
type Check = { name: string; pass: boolean; detail: string }
const verdict: Record<string, { validated: boolean; checks: Check[] }> = {}
const r3 = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(3)}R`
for (const v of ['A', 'B'] as const) {
  const u = names.map((n) => (fixed[`${n}|${v}|0.5`] as { uncertainty: ReturnType<typeof bootstrap> }).uncertainty)
  const w = Object.values(walk as Record<string, { outOfSample: ReturnType<typeof bootstrap> }>).map((x) => x.outOfSample)
  const b = names.map((n) => base[`${n}|${v}`] as { strategyReturnPct: number; randomDirection: { beatenByRandom: number }; buyAndHoldAtSameRisk: { returnPct: number } })
  const last = (['bitstamp', 'binance_spot'] as const).map((n) => (recent[`${n}|${v}|365d`] as { returnPct: number }).returnPct)
  const roll = names.map((n) => rolling[`${n}|${v}`] as { windows: number; profitable: number })
  const checks: Check[] = [
    { name: 'Average trade above zero with 95% confidence on every price source', pass: u.every((x) => x.low95 > 0), detail: names.map((n, i) => `${n} ${r3(u[i].meanR)} (${r3(u[i].low95)} to ${r3(u[i].high95)})`).join('; ') },
    { name: 'Walk-forward years above zero with 95% confidence', pass: w.every((x) => x.low95 > 0), detail: Object.keys(walk).map((n, i) => `${n} ${r3(w[i].meanR)} (${r3(w[i].low95)} to ${r3(w[i].high95)})`).join('; ') },
    { name: 'Better than 95% of coin flips for the direction', pass: b.every((x) => x.randomDirection.beatenByRandom < 0.05), detail: names.map((n, i) => `${n}: ${(b[i].randomDirection.beatenByRandom * 100).toFixed(0)}% of coin flips did as well or better`).join('; ') },
    { name: 'Better than holding Bitcoin at the same risk', pass: b.every((x) => x.strategyReturnPct > x.buyAndHoldAtSameRisk.returnPct), detail: names.map((n, i) => `${n} ${b[i].strategyReturnPct.toFixed(1)}% against ${b[i].buyAndHoldAtSameRisk.returnPct.toFixed(1)}%`).join('; ') },
    { name: 'Made money in the last 365 days on both current price sources', pass: last.every((x) => x > 0), detail: `bitstamp ${last[0].toFixed(1)}%; binance_spot ${last[1].toFixed(1)}%` },
    { name: 'Made money in at least 70% of rolling years on every price source', pass: roll.every((x) => x.profitable / x.windows >= 0.7), detail: names.map((n, i) => `${n} ${roll[i].profitable} of ${roll[i].windows}`).join('; ') },
  ]
  verdict[v] = { validated: checks.every((c) => c.pass), checks }
}
save('verdict', verdict)

// C: the published rules plus the 200-day trend. Picked after looking at every year, so it has no unseen years yet.
const trend: Record<string, { s: ReturnType<typeof stats>; paper: ReturnType<typeof stats>; u: ReturnType<typeof bootstrap>; to2021: number; from2022: number; last365: number; hold: number; flips: number; windows: number; profitable: number; worst: number }> = {}
const trendRun: Record<string, Run> = {}
for (const n of names) {
  const s = S[n]
  const first = s.bars[1200].time
  const { r, s: st } = go(s, cfg(WITH_TREND, risk(0.5)))
  const paper = go(s, cfg(WITH_TREND, risk(0.25)))
  trendRun[n] = paper.r
  const R = r.setups.map(rOf)
  const between = (a: number, b: number) => r.setups.filter((x) => x.signal >= a && x.signal < b)
  const grow = (l: Setup[]) => (l.reduce((e, x) => e * (1 + (rOf(x) * 0.5) / 100), 1) - 1) * 100
  const moves = (v: number[]) => v.slice(1).map((x, i) => x / v[i] - 1)
  const own = moves(r.equity.slice(1200))
  const coin = moves(s.bars.slice(1200).map((b) => b.close))
  const share = sd(own) / sd(coin)
  let same = 0
  for (let k = 0; k < 400; k++) {
    const rand = rng(1000 + k)
    const flip = run(s, { ...cfg(ORIGINAL, risk(0.5)), side: () => (rand() < 0.5 ? 1 : -1) }, { from: first })
    if (mean(flip.setups.map(rOf)) >= mean(R)) same++
  }
  const years = starts(s, 365 * DAY).filter((t) => t >= first).map((t) => grow(between(t, t + 365 * DAY)))
  const end = s.bars.at(-1)!.time + H4
  trend[n] = { s: st, paper: paper.s, u: bootstrap(r.setups, 0.5), to2021: mean(between(0, utc('2022-01-01')).map(rOf)), from2022: mean(between(utc('2022-01-01'), end).map(rOf)), last365: grow(between(end - 365 * DAY, end)), hold: (coin.reduce((e, x) => e * (1 + x * share), 1) - 1) * 100, flips: (same / 400) * 100, windows: years.length, profitable: years.filter((x) => x > 0).length, worst: Math.min(...years) }
}
save('trend', trend)
const t = names.map((n) => trend[n])
const trendChecks: Check[] = [
  { name: 'Average trade above zero with 95% confidence on every price source', pass: t.every((x) => x.u.low95 > 0), detail: names.map((n, i) => `${n} ${r3(t[i].u.meanR)} (${r3(t[i].u.low95)} to ${r3(t[i].u.high95)})`).join('; ') },
  { name: 'Unseen years above zero with 95% confidence', pass: false, detail: 'there are none yet: this change was picked after looking at every year' },
  { name: 'Better than 95% of coin flips for the direction', pass: t.every((x) => x.flips < 5), detail: names.map((n, i) => `${n}: ${t[i].flips.toFixed(0)}% of coin flips did as well or better`).join('; ') },
  { name: 'Better than holding Bitcoin at the same risk', pass: t.every((x) => x.s.returnPct > x.hold), detail: names.map((n, i) => `${n} ${t[i].s.returnPct.toFixed(1)}% against ${t[i].hold.toFixed(1)}%`).join('; ') },
  { name: 'Made money in the last 365 days on both current price sources', pass: trend.bitstamp.last365 > 0 && trend.binance_spot.last365 > 0, detail: `bitstamp ${trend.bitstamp.last365.toFixed(1)}%; binance_spot ${trend.binance_spot.last365.toFixed(1)}%` },
  { name: 'Made money in at least 70% of rolling years on every price source', pass: t.every((x) => x.profitable / x.windows >= 0.7), detail: names.map((n, i) => `${n} ${t[i].profitable} of ${t[i].windows}`).join('; ') },
]
save('trendVerdict', { validated: trendChecks.every((c) => c.pass), checks: trendChecks })

// Can any fixed risk reach the video's 2,500%? Tried from 0.5% to 15% a setup, with hindsight.
const reach: Record<string, unknown> = {}
for (const n of ['bitstamp', 'binance_spot'] as const) for (const [v, g] of [['A', ORIGINAL], ['C', WITH_TREND]] as const) {
  const tries = Array.from({ length: 30 }, (_, i) => (i + 1) / 2).map((pct) => ({ pct, s: go(S[n], { ...cfg(g, { kind: 'risk', pct, maxLeverage: 100 }), initialMargin: 0.01 }).s }))
  const best = tries.sort((a, b) => b.s.returnPct - a.s.returnPct)[0]
  reach[`${n}|${v}`] = { bestRiskPct: best.pct, returnPct: best.s.returnPct, maxDrawdownPct: best.s.maxDrawdownPct }
}
save('reach2500', reach)

// The few numbers the app shows.
const pickFixed = (n: Name, v: 'A' | 'B' | 'C') => {
  const s = (v === 'C' ? { ...trend[n].paper, uncertainty: trend[n].u } : fixed[`${n}|${v}|0.25`]) as ReturnType<typeof stats> & { uncertainty: ReturnType<typeof bootstrap> }
  const d = (x: number, k = 2) => Number(x.toFixed(k))
  return { source: n, from: s.from.slice(0, 10), to: s.to.slice(0, 10), returnPct: d(s.returnPct), perYearPct: d(s.perYearPct), maxDrawdownPct: d(s.maxDrawdownPct), setups: s.setups, winRate: d(s.winRate, 1), profitFactor: d(s.profitFactor), expectancyR: d(s.expectancyR, 3), low95: d(s.uncertainty.low95, 3), high95: d(s.uncertainty.high95, 3), losingStreak: s.longestLosingStreak }
}
const fifty = stress['bitstamp|A|50x'] as { oneYearStarts: number; lost90PctWithinAYear: number; medianDaysToLose90Pct: number }
writeFileSync(`${out}/app.json`, JSON.stringify({
  riskPct: 0.25,
  versions: { C: { validated: trendChecks.every((c) => c.pass), sources: names.map((n) => pickFixed(n, 'C')), checks: trendChecks.map(({ name, pass }) => ({ name, pass })), coinFlip: Math.round(trend.bitstamp.flips) }, ...Object.fromEntries((['A', 'B'] as const).map((v) => [v, { validated: verdict[v].validated, sources: names.map((n) => pickFixed(n, v)), checks: verdict[v].checks.map(({ name, pass }) => ({ name, pass })), coinFlip: Math.round((base[`bitstamp|${v}`] as { randomDirection: { beatenByRandom: number } }).randomDirection.beatenByRandom * 100) }])) },
  fifty: { starts: fifty.oneYearStarts, lost: fifty.lost90PctWithinAYear, days: Math.round(fifty.medianDaysToLose90Pct) },
  ruin: Object.fromEntries(names.map((n) => [n, ruin[`${n}|A|x5`]])),
}, null, 1))

// Trade lists and equity curves.
const iso = (t: number) => new Date(t).toISOString().slice(0, 16)
const fixedTo = (x: number, d: number) => Number(x.toFixed(d))
const csv = (r: Run) => ['id,side,signal_utc,entry1_utc,entry1_price,entry1_qty,first_stop,entry2_utc,entry2_price,entry2_qty,final_stop,exits,closed_utc,size_multiplier,gross_usd,fees_usd,funding_usd,net_usd,risk_usd,result_r,equity_before_usd,liquidated',
  ...r.setups.map((s) => {
    const [a, b] = [s.legs[0], s.legs[1]]
    return [s.id, s.dir === 1 ? 'LONG' : 'SHORT', iso(s.signal), iso(a.time), fixedTo(a.price, 2), fixedTo(a.qty, 6), s.firstStop, b ? iso(b.time) : '', b ? fixedTo(b.price, 2) : '', b ? fixedTo(b.qty, 6) : '', s.stop,
      s.exits.map((x) => `entry${x.leg} ${x.reason} ${fixedTo(x.qty, 6)} @ ${fixedTo(x.price, 2)} ${iso(x.time)}`).join(' | '), iso(s.closed), s.multiplier, fixedTo(s.gross, 2), fixedTo(s.fees, 2), fixedTo(s.funding, 2), fixedTo(netOf(s), 2), fixedTo(s.risk, 2), fixedTo(rOf(s), 3), fixedTo(s.equityBefore, 2), s.liquidated ? 'yes' : 'no'].join(',')
  })].join('\n')
const curve = (r: Run) => {
  let peak = 0
  const rows = ['day_utc,equity_usd,drawdown_pct']
  for (let i = 0; i < r.time.length; i++) {
    peak = Math.max(peak, r.equity[i])
    if (r.time[i] % DAY === 0) rows.push(`${iso(r.time[i]).slice(0, 10)},${fixedTo(r.equity[i], 2)},${fixedTo((1 - r.low[i] / peak) * 100, 2)}`)
  }
  return rows.join('\n')
}
for (const n of names) for (const v of ['A', 'B'] as const) {
  writeFileSync(`${out}/trades_${v}_${n}_risk0.25.csv`, csv(main[`${n}|${v}|paper`]))
  writeFileSync(`${out}/equity_${v}_${n}_risk0.25.csv`, curve(main[`${n}|${v}|paper`]))
  const p = go(S[n], cfg(RULES[v], multiplied, PRESENTER_COSTS, 1000), { assumedFunding: 0 }).r
  writeFileSync(`${out}/trades_${v}_${n}_as_published.csv`, csv(p))
  writeFileSync(`${out}/equity_${v}_${n}_as_published.csv`, curve(p))
}
for (const n of names) {
  writeFileSync(`${out}/trades_C_${n}_risk0.25.csv`, csv(trendRun[n]))
  writeFileSync(`${out}/equity_C_${n}_risk0.25.csv`, curve(trendRun[n]))
}
// The published version on two price sources from the same first candle.
for (const n of ['bitstamp', 'binance_spot'] as const) writeFileSync(`${out}/equity_A_${n}_as_published_same_start.csv`, curve(go(S[n], cfg(ORIGINAL, multiplied, PRESENTER_COSTS, 1000), { from: S.binance_spot.bars[0].time }).r))
console.log('finished')

function median(v: number[]) {
  const s = [...v].sort((a, b) => a - b)
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0
}
