import type { Candle } from '../events'
import { DAY, H4, HOUR, M15, MINUTE, checkFeed, type FeedCheck } from './bars.ts'
import { Market, tfName, type Leg, type Pool } from './market.ts'
import { Planner, type Plan } from './plans.ts'
import { profileFromCandles, type VolumeProfile } from './profile.ts'
import { DEFAULT, FAMILY, FIXED, REASONS, RULES_15, RULES_V4, netReward, targets, type Costs, type Idea, type Reason, type Signal, type Stage, type Trigger } from './rules.ts'
import { sessionAt, type SessionId, type SessionRange } from './sessions.ts'
import type { Break, Pivot, Side, Trend, Zone } from './structure.ts'
import { openTrade, stepTrade, type Trade } from './trade.ts'

/** Two sets of rules run side by side on paper, each with its own plans and trades. `fib` is v4, `first` is v1. */
export type Method = 'fib' | 'first'
export const methodOf = (rule: string): Method => (rule.startsWith('v4-') ? 'fib' : 'first')
/** Every family of v1 without filters, and v4 with the target that was shown in public. Nothing was picked for looking best. */
export const LIVE_RULES = [...RULES_15.filter((r) => r.version === 'v1'), ...RULES_V4.filter((r) => r.swing)]
/** The same market, with the plans of one set of rules only. */
export const only = (v: PrimeView, method: Method): PrimeView => ({ ...v, plans: v.plans.filter((p) => methodOf(p.rule) === method), ended: v.ended.filter((p) => methodOf(p.rule) === method) })

/** What is on the screen: one set of rules, or every trade of both. */
export type Show = Method | 'all'
export const inShow = (rule: string, show: Show) => show === 'all' || methodOf(rule) === show

export interface Evidence { code: string; text: string }

export interface PlanView {
  key: string
  rule: string
  trigger: Trigger
  idea: Idea
  stage: Stage
  log: { stage: Stage; time: number }[]
  reason?: Reason
  /** The newest moment at which it can still be tapped or confirmed. */
  expires: number | null
  /** Price a 15-minute candle has to close beyond. */
  needs: number | null
  /** Where the trade would stand if that close came now. A draft until the signal exists. */
  draft: { entry: number; stop: number; tp1: number; tp2: number; net: number } | null
  signal?: Signal
  trade?: Trade
  for: Evidence[]
  against: Evidence[]
}

export interface PrimeView {
  /** Close of the newest candle used. Nothing after it is known here. */
  asOf: number
  price: number
  atr: number
  feed: FeedCheck
  trends: { tf: number; label: string; trend: Trend }[]
  /** Only when the 4H and 1H structures point the same way. */
  bias: Side | 0
  ema9: number
  ema20: number
  rsi: number
  session: SessionId | 'Off hours'
  zones: Zone[]
  pools: Pool[]
  sessions: SessionRange[]
  pivots: Pivot[]
  breaks: Break[]
  /** Newest 1H and 4H swings with their 0.5 to 0.618 part. */
  swings: Leg[]
  /** Side of the last 4H close through a 4H swing. */
  lean: Side | 0
  /** Yesterday in UTC. */
  profile: VolumeProfile | null
  plans: PlanView[]
  ended: PlanView[]
}

const ev = (code: string, text: string): Evidence => ({ code, text })

function evidence(m: Market, idea: Idea, profile: VolumeProfile | null): { for: Evidence[]; against: Evidence[] } {
  const { side } = idea
  const good: Evidence[] = idea.why.filter((w) => !w.includes('structure is')).map((w) => ev('SETUP', w))
  const bad: Evidence[] = []
  const edge = side > 0 ? idea.top : idea.bottom
  const word = side > 0 ? 'buyers' : 'sellers'
  const want: Trend = side > 0 ? 'up' : 'down'
  for (const tf of [H4, HOUR]) {
    const trend = m.tf.get(tf)!.trend
    if (trend === want) good.push(ev('STRUCTURE', `${tfName(tf)} structure favours ${word}`))
    else bad.push(ev('STRUCTURE', `${tfName(tf)} structure ${trend === 'range' ? 'is ranging' : 'points the other way'}`))
  }
  if ((m.ema9 - m.ema20) * side > 0) good.push(ev('EMA 9/20', 'The 9 average is on this side of the 20 (not proven to help)'))
  else bad.push(ev('EMA 9/20', 'The 9 average is on the other side of the 20 (not proven to matter)'))
  const near = m.opposing(side, edge)[0]
  const size = idea.top - idea.bottom + DEFAULT.buffer * m.atr
  if (near && Math.abs(near.price - edge) < 2 * size) bad.push(ev('LEVEL', `${near.label} is in the way, close to the zone`))
  if (profile) {
    const hit = ([['busiest price', profile.poc], ['value area high', profile.vah], ['value area low', profile.val]] as const).find(([, p]) => p >= idea.bottom - 0.25 * m.atr && p <= idea.top + 0.25 * m.atr)
    if (hit) good.push(ev('VOLUME', `Yesterday's ${hit[0]} is at the zone (estimated from candles)`))
  }
  const then = side > 0 ? m.lowRsi : m.highRsi
  if (then && (then.price - m.last!.close) * side > 0 && (m.rsi - then.rsi) * side > 0) good.push(ev('RSI GUESS', 'RSI differs from price (our own guess at "divergence")'))
  return { for: good, against: bad }
}

export interface RunOptions {
  costs: Costs
  now: number
  /** 1-minute candles for the newest part, so that fills follow the real order of prices. */
  fine?: Candle[]
  /** Pretend it is this moment. Later candles are thrown away before anything is calculated. */
  until?: number
  /** Spot: nothing can be sold short, so sell plans are left out, as in the back-test. */
  longOnly?: boolean
}

export function runPrime(rows: Candle[], o: RunOptions): PrimeView | null {
  const end = Math.min(o.now, o.until ?? Infinity)
  const candles = rows.filter((c) => c.time + M15 <= end)
  const fine = (o.fine ?? []).filter((c) => c.time + MINUTE <= end)
  if (!candles.length) return null
  const m = new Market(M15)
  const planners = LIVE_RULES.map((r) => new Planner(r, DEFAULT, o.costs))
  const done: { plan: Plan; rule: Planner['rule']; facts: ReturnType<typeof evidence> }[] = []
  const yesterday = Math.floor((candles.at(-1)!.time + M15) / DAY) * DAY
  const profile = profileFromCandles(candles.filter((c) => c.time >= yesterday - DAY && c.time < yesterday))
  let prev: Candle | null = null
  for (const c of candles) {
    const ideas = m.push(c).filter((i) => !o.longOnly || i.side > 0)
    const near = prev && prev.time + M15 === c.time ? prev : null
    for (const p of planners) p.step(m, c, near, ideas, (plan) => {
      done.push({ plan, rule: p.rule, facts: evidence(m, plan.idea, null) })
    })
    prev = c
  }

  const base = (plan: Plan, rule: Planner['rule']) => ({ key: `${rule.trigger}:${plan.idea.id}`, rule: rule.id, trigger: rule.trigger, idea: plan.idea, log: [...plan.log], reason: plan.reason })
  const plans = planners.flatMap((p) => p.plans.map((plan): PlanView => {
    const { idea, stage } = plan
    const { side } = idea
    const edge = side > 0 ? idea.top : idea.bottom
    const tapped = stage === 'TAPPED'
    // Before the tap the draft assumes a shallow one: in at the edge, out just past the far side.
    const last = candles.at(-1)!
    const beyond = side > 0 ? Math.max(edge, last.high) : Math.min(edge, last.low)
    const needs = !tapped ? null : p.rule.trigger === 'safe' ? (side > 0 ? Math.max(plan.swing, edge) : Math.min(plan.swing, edge)) : beyond
    const entry = needs ?? edge
    const far = tapped ? (side > 0 ? Math.min(plan.extreme, idea.bottom) : Math.max(plan.extreme, idea.top)) : side > 0 ? idea.bottom : idea.top
    const stop = far - side * DEFAULT.buffer * m.atr
    const risk = Math.abs(entry - stop)
    const { tp1, tp2 } = targets(p.rule, idea, entry, risk)
    const facts = evidence(m, idea, profile)
    const net = netReward(entry, stop, tp1, o.costs)
    if (net < FIXED.minNet) facts.against.push(ev('COSTS', REASONS.COSTS_EAT_REWARD))
    if (risk > FIXED.maxRiskPct * entry || risk > FIXED.maxRiskAtr * m.atr) facts.against.push(ev('RISK', REASONS.RISK_TOO_WIDE))
    return {
      ...base(plan, p.rule), stage, needs,
      expires: m.now + (tapped ? FIXED.react - plan.since : DEFAULT.wait - plan.waited) * M15,
      draft: { entry, stop, tp1, tp2, net }, ...facts,
    }
  }))

  const ended: PlanView[] = done.map(({ plan, rule, facts }) => ({ ...base(plan, rule), stage: plan.stage, expires: null, needs: null, draft: null, signal: plan.signal, ...facts }))
  for (const method of ['first', 'fib'] as const) for (const trigger of ['early', 'safe'] as const) {
    let free = 0
    for (const p of ended.filter((x) => x.signal && x.trigger === trigger && methodOf(x.rule) === method).sort((a, b) => a.signal!.decided - b.signal!.decided)) {
      const s = p.signal!
      if (s.decided + MINUTE < free) {
        p.reason = undefined
        p.log.push({ stage: 'MISSED', time: s.decided })
        p.stage = 'MISSED'
        p.against.push(ev('BUSY', 'Another paper trade was open'))
        continue
      }
      const t = replay(s, candles, fine, o.costs)
      if (!t) continue
      p.trade = t
      p.stage = t.stage
      if (t.missed) p.reason = t.missed
      p.log.push({ stage: t.stage === 'MISSED' ? 'MISSED' : 'ACTIVE', time: t.opened })
      for (const f of t.fills) if (f.why !== 'BREAKEVEN' && !(f.why === 'TIMEOUT' && t.stage === 'TP1')) p.log.push({ stage: f.why, time: f.time })
      free = t.stage === 'MISSED' ? free : (t.closed ?? Infinity)
    }
  }
  ended.sort((a, b) => b.log.at(-1)!.time - a.log.at(-1)!.time)

  const hour = m.tf.get(HOUR)!
  return {
    asOf: m.now, price: candles.at(-1)!.close, atr: m.atr, feed: checkFeed(candles, M15, end),
    trends: [DAY, H4, HOUR, 30 * MINUTE, M15].map((tf) => ({ tf, label: tfName(tf), trend: m.tf.get(tf)!.trend })),
    bias: m.tf.get(H4)!.trend === hour.trend ? ({ up: 1, down: -1, range: 0 } as const)[hour.trend] : 0, ema9: m.ema9, ema20: m.ema20, rsi: m.rsi, session: sessionAt(m.now),
    zones: m.zones.live, pools: m.pools, sessions: m.sessions,
    pivots: [...hour.highs.slice(-3), ...hour.lows.slice(-3)], breaks: hour.breaks.slice(-3), swings: [...m.swings.values()], lean: m.lean(), profile,
    plans, ended,
  }
}

/** Plays a signal forward on 1-minute candles where they reach back far enough, otherwise on 15-minute ones, stop first. */
function replay(s: Signal, rows: Candle[], fine: Candle[], costs: Costs): Trade | null {
  const minute = fine.length > 0 && fine[0]!.time <= s.decided
  const list = minute ? fine.filter((c) => c.time >= s.decided + MINUTE) : rows.filter((c) => c.time >= s.decided)
  const first = list[0]
  if (!first) return null
  const t = openTrade(s, first, costs)
  for (const c of list) {
    if (t.closed != null) break
    stepTrade(t, c, costs)
  }
  return t
}

export const isOpen = (p: PlanView) => Boolean(p.trade && p.trade.closed == null)

/** Open, or confirmed on the newest close and filling in the next minute. */
export const isOn = (p: PlanView, asOf: number) => isOpen(p) || (p.stage === 'CONFIRMED' && p.signal?.decided === asOf)

/** One plan per market: the open trade, else the tapped plan, else the nearest one waiting. */
export function mainPlan(v: PrimeView, trigger: Trigger): PlanView | null {
  const open = v.ended.find((p) => p.trigger === trigger && isOpen(p)) ?? v.ended.find((p) => p.trigger === trigger && isOn(p, v.asOf))
  if (open) return open
  const far = (p: PlanView) => Math.abs((p.idea.side > 0 ? p.idea.top : p.idea.bottom) - v.price)
  const mine = v.plans.filter((p) => p.trigger === trigger).sort((a, b) => far(a) - far(b))
  return mine.find((p) => p.stage === 'TAPPED') ?? mine[0] ?? null
}

const METHODS: Method[] = ['fib', 'first']
const TRIGGERS: Trigger[] = ['safe', 'early']
/** With every rule shown, the chart needs one plan to draw in full: the one that was picked, else a trade, else a tapped zone, else the nearest. */
export function focusPlan(v: PrimeView, picked = ''): PlanView | null {
  const chosen = picked ? v.plans.find((p) => p.key === picked) ?? v.ended.find((p) => p.key === picked && isOn(p, v.asOf)) : null
  if (chosen) return chosen
  const far = (p: PlanView) => Math.abs((p.idea.side > 0 ? p.idea.top : p.idea.bottom) - v.price)
  const rank = (p: PlanView) => (isOpen(p) ? 0 : isOn(p, v.asOf) ? 1 : p.stage === 'TAPPED' ? 2 : 3)
  const list = METHODS.flatMap((m) => TRIGGERS.flatMap((t) => mainPlan(only(v, m), t) ?? []))
  return list.sort((a, b) => rank(a) - rank(b) || (rank(a) < 2 ? b.signal!.decided - a.signal!.decided : far(a) - far(b)))[0] ?? null
}
/** The same market with nothing but this plan in it, for the cards that describe one plan. */
export const solo = (v: PrimeView, p: PlanView | null): PrimeView => ({ ...v, plans: v.plans.filter((x) => x === p), ended: v.ended.filter((x) => x === p) })

export type Word = 'LONG' | 'SHORT' | 'WATCH' | 'NO TRADE'
export interface Decision {
  /** What a person should do. Only a rule that passed every check can say LONG or SHORT. */
  word: Word
  /** What the paper experiment is doing. */
  paper: Word
  side: Side | 0
  reasons: Evidence[]
}

export function decide(v: PrimeView | null, trigger: Trigger, passed: string[], paused = ''): Decision {
  const none = (code: string, text: string): Decision => ({ word: 'NO TRADE', paper: 'NO TRADE', side: 0, reasons: [ev(code, text)] })
  if (!v) return none('NO DATA', 'No prices for this market')
  if (!v.feed.ok) return none('BAD DATA', v.feed.problems.join('. '))
  const plan = mainPlan(v, trigger)
  if (!plan) return none('NO PLAN', 'No zone is being watched')
  const { side } = plan.idea
  const other = v.plans.find((p) => p.trigger === trigger && p.stage === 'TAPPED' && p.idea.side === -side)
  if (plan.stage === 'TAPPED' && other) return none('CONFLICT', 'A buy zone and a sell zone are both being tested')
  const paper: Word = isOn(plan, v.asOf) ? (side > 0 ? 'LONG' : 'SHORT') : 'WATCH'
  const reasons: Evidence[] = []
  const proven = passed.includes(plan.rule)
  if (!proven) reasons.push(ev('NOT PROVEN', `${FAMILY[plan.idea.family]} did not pass its tests`))
  if (paused) reasons.push(ev('PAUSED', paused))
  if (paper === 'WATCH') reasons.push(ev(plan.stage === 'TAPPED' ? 'NO CONFIRMATION' : 'NO TAP', plan.stage === 'TAPPED' ? 'Price is in the zone. The confirming close is missing' : 'Price has not reached the zone'))
  return { word: proven && !paused ? paper : 'NO TRADE', paper, side, reasons }
}
