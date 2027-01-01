/*
 * Judges the runs against the pass marks in PREREGISTRATION.md.
 *   node --experimental-strip-types research/prime/summary.ts <data folder> <raw folder> <results folder> <app json>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { RULES_15, RULES_5, RULES_V4 } from '../../src/core/prime/rules.ts'
import type { Compact } from './one.ts'

const [data, raw, out, app, earlier] = process.argv.slice(2) as [string, string, string, string, string?]
/** With the results of the first 29 rules as the last argument, the v4 rules are judged and corrected for all tries together. */
const before = earlier ? (JSON.parse(readFileSync(earlier, 'utf8')) as { rules: { id: string; p: number }[] }).rules : []
mkdirSync(out, { recursive: true })
const PERPS = ['BTC_PERP', 'ETH_PERP', 'SOL_PERP', 'BNB_PERP', 'XRP_PERP']
const MARKETS = [...PERPS, 'BTC_SPOT', 'XAUUSDT_PERP', 'XAGUSDT_PERP', 'CLUSDT_PERP']
interface RawRule { id: string; chosen: Record<string, unknown>; trades: Compact[]; training: { trades: number; meanR: number }[]; funnel: { ideas: number; repeated: number; discarded: Record<string, number>; signalsWhileInTrade: number; missedFills: Record<string, number>; noCandleForFill: number; trades: number } }
interface Raw { market: string; costs: { fee: number; slip: number }; from: number; to: number; candles15: number; holes15: number; largerCandlesDropped: number; young: boolean; longOnly: boolean; touches: Record<string, { taps: number; held: number; confirmed: number; confirmedHeld: number }>; rules: RawRule[]; baselines: Record<string, Compact[]>; closes: [number, number][] }
const R = Object.fromEntries(MARKETS.map((m) => [m, JSON.parse(gunzipSync(readFileSync(`${raw}/${m}.raw.json.gz`)).toString()) as Raw]))

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
const mean = (v: number[]) => (v.length ? sum(v) / v.length : 0)
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const WEEK = 7 * 86_400_000
const DRAWS = 10_000
/** Resamples whole weeks. Trades of several markets in the same week stay together. */
function boot(rows: { opened: number; r: number }[], seed = 11) {
  const weeks = new Map<number, [number, number]>()
  for (const t of rows) {
    const k = Math.floor(t.opened / WEEK)
    const w = weeks.get(k) ?? [0, 0]
    weeks.set(k, [w[0] + t.r, w[1] + 1])
  }
  const list = [...weeks.values()]
  if (list.length < 10) return null
  const rand = rng(seed)
  const m = mean(rows.map((t) => t.r))
  const means: number[] = []
  for (let i = 0; i < DRAWS; i++) {
    let s = 0
    let n = 0
    for (let k = 0; k < list.length; k++) {
      const w = list[Math.floor(rand() * list.length)]!
      s += w[0]
      n += w[1]
    }
    means.push(s / n)
  }
  means.sort((a, b) => a - b)
  return { low95: means[Math.floor(0.025 * DRAWS)]!, high95: means[Math.floor(0.975 * DRAWS)]!, p: (1 + means.filter((x) => x - m >= m).length) / (DRAWS + 1) }
}

/** The account line: 0.5% at risk with costs included, position capped at 5 times equity. */
function account(trades: Compact[]) {
  let equity = 1
  let peak = 1
  let fall = 0
  let liquidated = 0
  let maxLeverage = 0
  const line: [number, number][] = []
  for (const t of trades) {
    const size = Math.min(0.005 / (t.riskPct + 0.0016), 5)
    maxLeverage = Math.max(maxLeverage, size)
    // Liquidation price of the whole account as margin, 0.5% kept for maintenance.
    const away = 1 / size - 0.005
    if (((t.entry - t.exit) * t.side) / t.entry >= away) liquidated++
    equity *= 1 + t.r * t.riskPct * size
    peak = Math.max(peak, equity)
    fall = Math.max(fall, 1 - equity / peak)
    line.push([t.closed, equity])
  }
  return { returnPct: (equity - 1) * 100, maxFallPct: fall * 100, liquidated, maxLeverage, line }
}

function stats(trades: Compact[]) {
  const r = trades.map((t) => t.r)
  const wins = r.filter((x) => x > 0)
  const bad = r.filter((x) => x <= 0)
  let run = 0
  let streak = 0
  let level = 0
  let peak = 0
  let fall = 0
  for (const x of r) {
    run = x > 0 ? 0 : run + 1
    streak = Math.max(streak, run)
    level += x
    peak = Math.max(peak, level)
    fall = Math.max(fall, peak - level)
  }
  const group = (key: (t: Compact) => string) => {
    const g: Record<string, { trades: number; meanR: number; netR: number; winPct: number }> = {}
    for (const k of [...new Set(trades.map(key))].sort()) {
      const v = trades.filter((t) => key(t) === k).map((t) => t.r)
      g[k] = { trades: v.length, meanR: mean(v), netR: sum(v), winPct: (v.filter((x) => x > 0).length / v.length) * 100 }
    }
    return g
  }
  // Every 12 months ending on a month's last day, for months with a full year behind them.
  const rolling: number[] = []
  if (trades.length) {
    const first = new Date(trades[0]!.opened)
    for (let m = first.getUTCFullYear() * 12 + first.getUTCMonth() + 12; m <= 2027 * 12; m++) {
      const [a, b] = [Date.UTC(0, m - 12), Date.UTC(0, m)].map((_, i) => Date.UTC(Math.floor((m - 12 * (1 - i)) / 12), (m - 12 * (1 - i)) % 12))
      rolling.push(sum(trades.filter((t) => t.opened >= a! && t.opened < b!).map((t) => t.r)))
    }
  }
  const acc = account(trades)
  return {
    trades: r.length, winPct: r.length ? (wins.length / r.length) * 100 : 0, meanR: mean(r), netR: sum(r), profitFactor: bad.length ? sum(wins) / -sum(bad) : 0,
    range95: boot(trades), maxFallR: fall, losingStreak: streak, returnPct: acc.returnPct, maxFallPct: acc.maxFallPct, liquidated: acc.liquidated, maxLeverage: acc.maxLeverage,
    meanCostR: mean(trades.map((t) => t.cost)), meanFundingR: mean(trades.map((t) => t.funding)), unclearCandles: trades.filter((t) => t.unclear).length,
    ends: group((t) => t.stage), years: group((t) => String(new Date(t.opened).getUTCFullYear())), sessions: group((t) => t.session), sides: group((t) => (t.side > 0 ? 'long' : 'short')),
    rollingYears: { total: rolling.length, positive: rolling.filter((x) => x > 0).length },
  }
}
/** An edge in direction would beat flipping a coin for the side at the same moments. */
function coins(trades: Compact[]) {
  const pairs = trades.filter((t) => t.flip != null).map((t) => [t.r, t.flip!] as const)
  if (pairs.length < 20) return null
  const rand = rng(5)
  const mine = mean(pairs.map((p) => p[0]))
  let better = 0
  let total = 0
  for (let i = 0; i < 4000; i++) {
    let s = 0
    for (const p of pairs) s += p[rand() < 0.5 ? 0 : 1]!
    const m = s / pairs.length
    total += m
    if (m >= mine) better++
  }
  return { meanR: total / 4000, asGoodPct: (better / 4000) * 100 }
}
const alt = (trades: Compact[], key: 'free' | 'dear' | 'late') => mean(trades.flatMap((t) => t[key] ?? []))

const ids = (earlier ? RULES_V4 : [...RULES_15, ...RULES_5]).map((r) => r.id)
const of = (m: string, id: string) => R[m]!.rules.find((r) => r.id === id)!
const base = Object.fromEntries(MARKETS.map((m) => [m, Object.fromEntries(Object.entries(R[m]!.baselines).map(([k, v]) => [k, stats(v)]))]))

const table = ids.map((id) => {
  const markets = Object.fromEntries(MARKETS.map((m) => [m, stats(of(m, id).trades)]))
  const t = of('BTC_PERP', id).trades
  const pooled = PERPS.flatMap((m) => of(m, id).trades)
  return { id, markets, p: markets.BTC_PERP!.range95?.p ?? 1, coins: coins(t), freeR: alt(t, 'free'), dearR: alt(t, 'dear'), lateR: alt(t, 'late'), pooled: { trades: pooled.length, meanR: mean(pooled.map((x) => x.r)), freeR: alt(pooled, 'free'), range95: boot(pooled), coins: coins(pooled) } }
})
// Holm: the smallest p is multiplied by the number of tries, the next by one less, and so on, never falling.
const tries = [...before, ...table]
const adjusted = new Map<string, number>()
let floor = 0
for (const [i, t] of [...tries].sort((a, b) => a.p - b.p).entries()) {
  floor = Math.max(floor, Math.min(1, t.p * (tries.length - i)))
  adjusted.set(t.id, floor)
}
const v0 = base.BTC_PERP!['v0-touch']!
const rules = table.map((t) => {
  const b = t.markets.BTC_PERP!
  const checks = [
    { name: `At least 100 trades, above zero after correcting for ${tries.length} tries`, pass: b.trades >= 100 && b.meanR > 0 && adjusted.get(t.id)! < 0.05 },
    { name: '95% range above zero', pass: (b.range95?.low95 ?? -1) > 0 },
    { name: 'Profit factor at least 1.15', pass: b.profitFactor >= 1.15 },
    { name: 'At least three of four years positive', pass: Object.values(b.years).filter((y) => y.netR > 0).length >= 3 },
    { name: 'Better than 95% of coin flips', pass: (t.coins?.asGoodPct ?? 100) < 5 },
    { name: 'Better than the old touch entry', pass: b.meanR > v0.meanR },
    { name: 'Repeats on ETH, BTC spot and five coins together', pass: t.markets.ETH_PERP!.meanR > 0 && t.markets.BTC_SPOT!.meanR > 0 && (t.pooled.range95?.low95 ?? -1) > 0 },
    { name: 'Positive with costs 1.5 times higher', pass: t.dearR > 0 },
    { name: 'Largest fall at most 15%', pass: b.trades > 0 && b.maxFallPct <= 15 },
  ]
  return { ...t, holm: adjusted.get(t.id)!, checks, passed: checks.every((c) => c.pass) }
})

const hold = Object.fromEntries(MARKETS.map((m) => {
  const c = R[m]!.closes
  let peak = 0
  let fall = 0
  for (const [, p] of c) { peak = Math.max(peak, p); fall = Math.max(fall, 1 - p / peak) }
  return [m, { from: new Date(c[0]![0]).toISOString(), returnPct: (c.at(-1)![1] / c[0]![1] - 1) * 100, maxFallPct: fall * 100 }]
}))
/** Precision: confirmed taps whose zone held. Recall: held zones that were confirmed. */
const touches = Object.fromEntries(MARKETS.map((m) => [m, Object.fromEntries(Object.entries(R[m]!.touches).map(([k, x]) => [k, { ...x, basePct: (x.held / x.taps) * 100, precisionPct: (x.confirmedHeld / x.confirmed) * 100, recallPct: (x.confirmedHeld / x.held) * 100 }]))]))
/** Same-direction trades across coins at once: 0.5% each, and no more than 1.5% open. */
const together = Object.fromEntries(ids.map((id) => {
  const all = PERPS.flatMap((m) => of(m, id).trades).sort((a, b) => a.opened - b.opened)
  let open: Compact[] = []
  let skipped = 0
  let most = 0
  const taken: Compact[] = []
  for (const t of all) {
    open = open.filter((o) => o.closed > t.opened)
    most = Math.max(most, open.filter((o) => o.side === t.side).length + 1)
    if (open.filter((o) => o.side === t.side).length >= 3) { skipped++; continue }
    open.push(t)
    taken.push(t)
  }
  return [id, { trades: taken.length, skippedForCorrelation: skipped, mostSameSideAtOnce: most, meanR: mean(taken.map((t) => t.r)), netR: sum(taken.map((t) => t.r)) }]
}))

const manifest = Object.fromEntries(MARKETS.map((m) => [m, JSON.parse(readFileSync(`${data}/${m}.json`, 'utf8')) as Record<string, unknown>]))
const results = {
  evaluation: '2023-01-01 to 2026-12-31 UTC, settings chosen only on earlier years', hypotheses: tries.length, passed: rules.filter((r) => r.passed).map((r) => r.id),
  rules, baselines: base, holding: hold, touches, together,
  baselineCoins: Object.fromEntries(Object.entries(R.BTC_PERP!.baselines).map(([k, v]) => [k, coins(v)])),
  data: Object.fromEntries(MARKETS.map((m) => { const x = R[m]!; return [m, { from: new Date(x.from).toISOString(), to: new Date(x.to).toISOString(), candles15m: x.candles15, holes15m: x.holes15, largerCandlesDropped: x.largerCandlesDropped, costs: x.costs, buysOnly: x.longOnly, tooYoungToJudge: x.young }] })),
  settings: Object.fromEntries(ids.map((id) => [id, { chosen: of('BTC_PERP', id).chosen, training: of('BTC_PERP', id).training }])),
  funnel: Object.fromEntries(MARKETS.map((m) => [m, Object.fromEntries(R[m]!.rules.map((r) => [r.id, r.funnel]))])),
}
const short = (_k: string, v: unknown) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(5)) : v)
writeFileSync(`${out}/results.json`, JSON.stringify(results, short))
writeFileSync(`${out}/data_manifest.json`, JSON.stringify(manifest, null, 0).replace(/\},\{"file"/g, '},\n{"file"'))
const iso = (t: number) => new Date(t).toISOString().slice(0, 16)
for (const m of MARKETS) {
  const rows = [...R[m]!.rules.map((r) => [r.id, r.trades] as const), ...(earlier ? [] : Object.entries(R[m]!.baselines))].flatMap(([id, list]) => list.map((t) => [id, iso(t.decided), iso(t.opened), iso(t.closed), t.side > 0 ? 'LONG' : 'SHORT', ...[t.entry, t.stop, t.tp1, t.tp2, t.exit].map((x) => Number(x.toPrecision(8))), t.stage, ...[t.r, t.cost, t.funding].map((x) => x.toFixed(4)), t.session, t.unclear ? 1 : 0].join(',')))
  writeFileSync(`${out}/trades_${m}.csv.gz`, gzipSync(['rule,decided_utc,filled_utc,closed_utc,side,entry,first_stop,tp1,tp2,last_exit,end,net_r,cost_r,funding_r,session,stop_and_target_in_one_minute', ...rows].join('\n'), { level: 9 }))
}
writeFileSync(`${out}/lines.json`, JSON.stringify(Object.fromEntries([...ids.map((id) => [id, of('BTC_PERP', id).trades] as const), ...Object.entries(R.BTC_PERP!.baselines)].map(([id, t]) => [id, t.reduce<[number, number][]>((a, x) => [...a, [x.closed, (a.at(-1)?.[1] ?? 0) + x.r]], []).filter((_, i, a) => i % Math.ceil(a.length / 400) === 0 || i === a.length - 1)])), short))

const brief = (s: ReturnType<typeof stats>) => ({ trades: s.trades, winPct: s.winPct, meanR: s.meanR, netR: s.netR, pf: s.profitFactor, low: s.range95?.low95 ?? null, high: s.range95?.high95 ?? null, years: Object.fromEntries(Object.entries(s.years).map(([y, v]) => [y, v.netR])) })
writeFileSync(app, JSON.stringify({
  frozen: earlier ? 'PREREGISTRATION-V4.md' : 'PREREGISTRATION.md', from: '2023-01-01', to: '2026-12-31', hypotheses: tries.length, passed: results.passed,
  rules: rules.map((r) => ({ id: r.id, holm: r.holm, coin: r.coins?.asGoodPct ?? null, pooled: { trades: r.pooled.trades, meanR: r.pooled.meanR, low: r.pooled.range95?.low95 ?? null, high: r.pooled.range95?.high95 ?? null }, markets: Object.fromEntries(['BTC_PERP', 'BTC_SPOT', 'ETH_PERP', 'XAUUSDT_PERP'].map((m) => [m, brief(r.markets[m]!)])), checks: r.checks.map((c) => c.pass) })),
  checks: rules[0]!.checks.map((c) => c.name), v0: brief(v0),
}, (_k, v: unknown) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(3)) : v)) + '\n')

const f = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(3)}`
for (const r of rules) { const b = r.markets.BTC_PERP!; console.log(r.id.padEnd(16), String(b.trades).padStart(5), `${b.winPct.toFixed(0)}%`, f(b.meanR), `[${f(b.range95?.low95 ?? 0)} ${f(b.range95?.high95 ?? 0)}]`, 'pf', b.profitFactor.toFixed(2), 'holm', r.holm.toFixed(2), 'coin', r.coins?.asGoodPct.toFixed(0), 'free', f(r.freeR), '| eth', f(r.markets.ETH_PERP!.meanR), 'spot', f(r.markets.BTC_SPOT!.meanR), 'pool', f(r.pooled.meanR), `free ${f(r.pooled.freeR)}`, 'coin', r.pooled.coins?.asGoodPct.toFixed(0), '| xau', r.markets.XAUUSDT_PERP!.trades, f(r.markets.XAUUSDT_PERP!.meanR), '|', r.checks.map((c) => (c.pass ? 'Y' : '.')).join('')) }
for (const [k, b] of Object.entries(base.BTC_PERP!)) console.log('base', k.padEnd(14), b.trades, `${b.winPct.toFixed(0)}%`, f(b.meanR), b.range95, b.profitFactor.toFixed(2))
console.log('passed', results.passed, hold.BTC_PERP, touches.BTC_PERP)
