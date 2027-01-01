/*
 * Runs every registered rule on one market and writes what happened. Decisions use closed candles only; fills use 1-minute candles.
 *   node --experimental-strip-types research/prime/one.ts <data folder> <output folder> <MARKET> [v4]
 */
import { writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { detectBlackBoxes } from '../../src/core/blackbox.ts'
import type { Candle } from '../../src/core/events.ts'
import { Aggregator, M15, MINUTE } from '../../src/core/prime/bars.ts'
import { Market } from '../../src/core/prime/market.ts'
import { Planner, type Plan } from '../../src/core/prime/plans.ts'
import { DEFAULT, FIXED, GRID, PERP_COSTS, RULES_15, RULES_5, RULES_V4, SPOT_COSTS, type Costs, type Rule, type Signal } from '../../src/core/prime/rules.ts'
import { sessionAt } from '../../src/core/prime/sessions.ts'
import { openTrade, resultR, riskOf, stepTrade, touchTrade, type Trade } from '../../src/core/prime/trade.ts'
import { Minutes } from './data.ts'

const [dir, out, name, set] = process.argv.slice(2) as [string, string, string, string?]
/** `v4` runs only the rules of PREREGISTRATION-V4.md. */
const V4 = set === 'v4'
const data = new Minutes(dir, name)
const spot = name.endsWith('_SPOT')
const COSTS = spot ? SPOT_COSTS : PERP_COSTS
/** The app has to see the candle close before it can act. */
const LATENCY = MINUTE
const EVAL = [2023, 2024, 2025, 2026]
const year = (y: number) => Date.UTC(y, 0, 1)
const START = data.time(0)
/** Markets listed late have no older prices of their own to choose settings from. */
const young = START > year(2022)

type Sent = Pick<Signal, 'side' | 'decided' | 'ref' | 'stop' | 'tp1' | 'tp2'>
function follow(t: Trade, i: number, costs: Costs) {
  for (; i < data.n && t.closed == null; i++) {
    const b = data.bar(i)
    stepTrade(t, b, costs, data.fund(b.time))
  }
  return t
}
function play(s: Sent, costs = COSTS, latency = LATENCY): Trade | null {
  const i = data.at(s.decided + latency)
  // No candle within five minutes means the market was closed or the data is missing.
  if (i >= data.n || data.time(i) > s.decided + latency + 5 * MINUTE) return null
  const t = openTrade(s, data.bar(i), costs)
  return follow(t, i, costs)
}
/** An order resting at the edge, filled by the first candle that reaches it. */
function rest(s: Sent, edge: number, until: number): Trade | null {
  for (let i = data.at(s.decided); i < data.n && data.time(i) < until; i++) {
    const b = data.bar(i)
    if (s.side > 0 ? b.low > edge : b.high < edge) continue
    const t = touchTrade(s, b.time, edge, COSTS)
    // What came first inside the filling minute is unknown: its stop counts, its target does not.
    stepTrade(t, s.side > 0 ? { ...b, open: edge, high: edge } : { ...b, open: edge, low: edge }, COSTS)
    return follow(t, i + 1, COSTS)
  }
  return null
}

interface Row { s: Sent; t: Trade; family: string }
interface Run { rows: Row[]; missed: Record<string, number>; busy: number; unfilled: number }
/** One position at a time. Signals while it is open are counted and dropped. */
function serial(list: { s: Sent; t: Trade | null; family: string }[]): Run {
  const r: Run = { rows: [], missed: {}, busy: 0, unfilled: 0 }
  let free = 0
  for (const { s, t, family } of list) {
    if (!t) r.unfilled++
    else if (t.opened < free) r.busy++
    else if (t.stage === 'MISSED') r.missed[t.missed!] = (r.missed[t.missed!] ?? 0) + 1
    else if (t.closed != null) {
      r.rows.push({ s, t, family })
      free = t.closed
    }
  }
  return r
}
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0)

interface Tested { rule: Rule; grid: { params: typeof DEFAULT; run: Run; made: number; repeated: number; discarded: Planner['discarded'] }[] }

function test(rules: Rule[], base: number, onIdeas?: (m: Market, ideas: ReturnType<Market['push']>) => void, onEnd?: (p: Plan, rule: Rule) => void) {
  const market = new Market(base)
  const agg = new Aggregator(MINUTE, base)
  const sets = rules.flatMap((rule) => GRID.map((params) => ({ rule, planner: new Planner(rule, params, COSTS), signals: [] as Signal[] })))
  let prev: Candle | null = null
  for (let i = 0; i < data.n; i++) {
    const c = agg.push(data.bar(i))
    if (!c) continue
    const ideas = market.push(c)
    onIdeas?.(market, ideas)
    const near = prev && prev.time + base === c.time ? prev : null
    for (const x of sets) {
      const watch = onEnd && x.planner.params.tol === DEFAULT.tol && x.planner.params.wait === DEFAULT.wait && x.planner.params.buffer === DEFAULT.buffer
      const got = x.planner.step(market, c, near, ideas, watch ? (p) => onEnd(p, x.rule) : undefined)
      if (got.length) x.signals.push(...got)
    }
    prev = c
  }
  const tested: Tested[] = rules.map((rule) => ({
    rule,
    grid: sets.filter((x) => x.rule === rule).map(({ planner, signals }) => ({
      // Spot cannot be sold short without borrowing, so only its buys are tested.
      params: planner.params, made: planner.made, repeated: planner.repeated, discarded: planner.discarded,
      run: serial(signals.filter((s) => !spot || s.side > 0).map((s) => ({ s, t: play(s), family: s.idea.family }))),
    })),
  }))
  return { tested, candles: market.own.bars.length, gaps: market.gaps, dropped: market.dropped }
}

/** Settings for a year come only from trades that had already closed before it. */
function walkForward(t: Tested) {
  const chosen: Record<string, typeof DEFAULT> = {}
  const rows: Row[] = []
  const used = new Map<Tested['grid'][number], Row[]>()
  for (const y of EVAL) {
    const fallback = t.grid.find((g) => g.params === GRID.find((p) => p.tol === DEFAULT.tol && p.wait === DEFAULT.wait && p.buffer === DEFAULT.buffer))!
    let pick = fallback
    if (!young) {
      let best = -Infinity
      for (const g of t.grid) {
        const old = g.run.rows.filter((r) => r.t.closed! < year(y)).map((r) => resultR(r.t))
        if (old.length >= 50 && mean(old) > best) [best, pick] = [mean(old), g]
      }
    }
    chosen[y] = pick.params
    const mine = pick.run.rows.filter((r) => r.t.opened >= year(y) && r.t.opened < year(y + 1) && r.s.decided >= (rows.at(-1)?.t.closed ?? 0))
    rows.push(...mine)
    used.set(pick, mine)
  }
  return { chosen, rows }
}

const compact = (rows: Row[]) => rows.map(({ s, t }) => {
  const flipped = { ...s, side: -s.side as 1 | -1, stop: 2 * s.ref - s.stop, tp1: 2 * s.ref - s.tp1, tp2: 2 * s.ref - s.tp2 }
  const other = spot ? null : play(flipped)
  const free = play(s, { fee: 0, slip: 0 })
  const dear = play(s, { fee: COSTS.fee * 1.5, slip: COSTS.slip * 1.5 })
  const late = play(s, COSTS, 5 * MINUTE)
  const r = (x: Trade | null) => (x && x.stage !== 'MISSED' ? resultR(x) : null)
  return {
    opened: t.opened, closed: t.closed!, side: t.side, entry: t.entry, stop: t.stop0, tp1: t.tp1, tp2: t.tp2, r: resultR(t), stage: t.stage,
    riskPct: riskOf(t) / t.entry, cost: t.costs / riskOf(t), funding: t.funding / riskOf(t), session: sessionAt(t.opened), unclear: t.unclear,
    exit: t.fills.at(-1)!.price, decided: s.decided, flip: r(other), free: r(free), dear: r(dear), late: r(late),
  }
})
export type Compact = ReturnType<typeof compact>[number]

// Zone touches: did price move one risk unit away from the near edge before breaking the far one? Measured for every tapped plan.
const touches: Record<string, { taps: number; held: number; confirmed: number; confirmedHeld: number }> = {}
const label = (p: Plan, rule: Rule) => {
  if ((rule.version !== 'v1' && rule.version !== 'v4') || rule.swing || p.tapped == null || p.idea.family === 'C' || (spot && p.idea.side < 0)) return
  const { side, top, bottom } = p.idea
  const edge = side > 0 ? top : bottom
  const stop = side > 0 ? bottom - DEFAULT.buffer * p.atr : top + DEFAULT.buffer * p.atr
  const goal = edge + (edge - stop)
  const k = (touches[`${rule.family}-${rule.trigger}`] ??= { taps: 0, held: 0, confirmed: 0, confirmedHeld: 0 })
  let held = false
  let on = false
  for (let i = data.at(p.tapped - M15); i < data.n && data.time(i) < p.tapped + FIXED.holdMs; i++) {
    const b = data.bar(i)
    if (!on) {
      on = side > 0 ? b.low <= edge : b.high >= edge
      if (!on) continue
      if (side > 0 ? b.low <= stop : b.high >= stop) break
      continue
    }
    if (side > 0 ? b.low <= stop : b.high >= stop) break
    if (side > 0 ? b.high > goal : b.low < goal) { held = true; break }
  }
  if (!on) return
  k.taps++
  if (held) k.held++
  if (p.stage === 'CONFIRMED') { k.confirmed++; if (held) k.confirmedHeld++ }
}

const breakouts: Signal[] = []
const boxes: { s: Sent; edge: number }[] = []
console.time(name)
const main = test(V4 ? RULES_V4 : RULES_15, M15, (m, ideas) => {
  for (const idea of ideas) {
    const { side } = idea
    if (spot && side < 0) continue
    if (idea.family === 'B') {
      // Baseline: buy the breakout at once, without waiting for a retest.
      const ref = m.last!.close
      const stop = (side > 0 ? idea.bottom : idea.top) - side * m.atr
      const risk = Math.abs(ref - stop)
      if (risk <= FIXED.maxRiskPct * ref) breakouts.push({ idea, rule: 'breakout', side, decided: m.now, tapped: m.now, ref, stop, tp1: ref + 2 * side * risk, tp2: ref + 3 * side * risk })
    }
    if (idea.family === 'D') {
      const edge = side > 0 ? idea.top : idea.bottom
      const stop = (side > 0 ? idea.bottom : idea.top) - side * DEFAULT.buffer * m.atr
      const risk = Math.abs(edge - stop)
      boxes.push({ edge, s: { side, decided: m.now, ref: edge, stop, tp1: edge + 2 * side * risk, tp2: edge + 3 * side * risk } })
    }
  }
}, label)
console.timeLog(name, '15m rules')
const fast = V4 ? { tested: [] } : test(RULES_5, 5 * MINUTE)
console.timeLog(name, '5m rules')

// Baseline v0: the app's existing Black Box, unchanged, entered on the touch. Run in overlapping pieces; it never looks back more than 300 candles.
const v0: { s: Sent; t: Trade | null; family: string }[] = []
{
  const rows: Candle[] = []
  const agg = new Aggregator(MINUTE, M15)
  for (let i = 0; i < data.n; i++) { const c = agg.push(data.bar(i)); if (c) rows.push(c) }
  for (let at = 0; at < rows.length; at += 2000) {
    const piece = rows.slice(Math.max(0, at - 800), at + 2000)
    for (const b of detectBlackBoxes(piece)) {
      if (at && b.signalTime < rows[at]!.time) continue
      const side = b.state === 'BUY' ? 1 as const : -1 as const
      if (spot && side < 0) continue
      const s = { side, decided: b.signalTime + M15, ref: b.entry, stop: b.stop, tp1: b.target, tp2: b.target }
      v0.push({ s, family: 'v0', t: rest(s, b.entry, b.signalTime + 97 * M15) })
    }
  }
}
const byFill = (list: typeof v0) => list.filter((x) => x.t).sort((a, b) => a.t!.opened - b.t!.opened)
const inEval = (r: Run) => r.rows.filter((x) => x.t.opened >= year(EVAL[0]!))
const baselines: Record<string, { rows: Row[]; all: number }> = {}
for (const [id, run] of [
  ['v0-touch', serial(byFill(v0))],
  ['v1-box-touch', serial(byFill(boxes.map(({ s, edge }) => ({ s, family: 'D', t: rest(s, edge, s.decided + DEFAULT.wait * M15) }))))],
  ['breakout-now', serial(breakouts.map((s) => ({ s, family: 'B', t: play(s) })))],
] as const) baselines[id] = { rows: inEval(run), all: run.rows.length }

const rules = [...main.tested, ...fast.tested].map((t) => {
  const w = walkForward(t)
  const d = t.grid.find((g) => g.params.tol === DEFAULT.tol && g.params.wait === DEFAULT.wait && g.params.buffer === DEFAULT.buffer)!
  return {
    id: t.rule.id, chosen: w.chosen, trades: compact(w.rows),
    training: t.grid.map((g) => { const v = g.run.rows.filter((r) => r.t.closed! < year(EVAL[0]!)).map((r) => resultR(r.t)); return { params: g.params, trades: v.length, meanR: mean(v) } }),
    funnel: { period: 'all years, default settings', ideas: d.made, repeated: d.repeated, discarded: d.discarded, signalsWhileInTrade: d.run.busy, missedFills: d.run.missed, noCandleForFill: d.run.unfilled, trades: d.run.rows.length },
  }
})
/** Daily closes, for holding. */
const closes: [number, number][] = []
for (let i = Math.max(0, data.at(year(EVAL[0]!)) - 1); i < data.n; i += 1440) closes.push([data.time(i), data.bar(i).close])
closes.push([data.time(data.n - 1), data.bar(data.n - 1).close])

const result = {
  market: name, costs: COSTS, latencyMs: LATENCY, longOnly: spot, young, from: START, to: data.time(data.n - 1) + MINUTE,
  candles15: main.candles, holes15: main.gaps, largerCandlesDropped: main.dropped, touches, rules,
  baselines: Object.fromEntries(Object.entries(baselines).map(([id, b]) => [id, compact(b.rows)])), closes,
}
writeFileSync(`${out}/${name}.raw.json.gz`, gzipSync(JSON.stringify(result)))
console.timeEnd(name)
