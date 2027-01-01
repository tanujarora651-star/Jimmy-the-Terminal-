import type { Side } from './structure.ts'

/**
 * Every hypothesis of the PRIME workspace, written down before any of them was tested. See research/prime/PREREGISTRATION.md.
 * They are Jimmy's own guesses, based on publicly visible descriptions. None is a copy of anyone's indicator.
 */
export type Family = 'A' | 'B' | 'C' | 'D' | 'E' | 'F'
export type Trigger = 'early' | 'safe'
export type Filter = 'none' | 'ema' | 'rsi' | 'flow'

export interface Rule {
  id: string
  version: 'v1' | 'v2' | 'v3' | 'v1-5m' | 'v4'
  family: Family
  trigger: Trigger
  /** v2: the 4-hour and 1-hour structure must agree, and targets sit at the next opposing level. */
  context: boolean
  filter: Filter
  /** v4: the first target is the end of the swing the zone was measured on, instead of a multiple of the risk. */
  swing?: boolean
}

export const FAMILY: Record<Family, string> = {
  A: 'Trend retest',
  B: 'Breakout retest',
  C: 'Sweep and reclaim',
  D: 'Black Box reaction',
  E: 'Fib retest',
  F: 'Double fib retest',
}

const FAMILIES: Family[] = ['A', 'B', 'C', 'D']
const TRIGGERS: Trigger[] = ['early', 'safe']
const rule = (version: Rule['version'], family: Family, trigger: Trigger, filter: Filter = 'none'): Rule => ({
  id: `${version}-${family}-${trigger}${filter === 'none' ? '' : `-${filter}`}`, version, family, trigger, context: version === 'v2', filter,
})

/** Decided on 15-minute closes. */
export const RULES_15: Rule[] = [
  ...FAMILIES.flatMap((f) => TRIGGERS.map((t) => rule('v1', f, t))),
  ...FAMILIES.flatMap((f) => TRIGGERS.map((t) => rule('v2', f, t))),
  ...FAMILIES.flatMap((f) => (['ema', 'rsi'] as const).map((x) => rule('v3', f, 'safe', x))),
  rule('v3', 'D', 'safe', 'flow'),
]
/** The same v1 rules, decided on 5-minute closes. */
export const RULES_5: Rule[] = FAMILIES.map((f) => rule('v1-5m', f, 'safe'))

/** Written down later, in research/prime/PREREGISTRATION-V4.md, from the steps shown in a public live stream. */
export const RULES_V4: Rule[] = (['E', 'F'] as const).flatMap((f) => [false, true].flatMap((swing) => TRIGGERS.map((t) => ({ ...rule('v4', f, t), id: `v4-${f}-${t}${swing ? '-swing' : ''}`, swing }))))

export interface Params {
  /** How near a zone counts as touching it, in average 15m-style ranges. */
  tol: number
  /** Decision candles a plan waits for its tap. */
  wait: number
  /** Distance of the stop past the zone or the reaction, in average ranges. */
  buffer: number
}

/** The only settings chosen from data, and only from data older than the year being judged. */
export const GRID: Params[] = [0, 0.25].flatMap((tol) => [48, 96].flatMap((wait) => [0.1, 0.3].map((buffer) => ({ tol, wait, buffer }))))
/** Used where there is not enough older data to choose, and in the app. */
export const DEFAULT: Params = { tol: 0, wait: 96, buffer: 0.3 }

/** Fixed for every rule. Not tuned. */
export const FIXED = {
  /** Candles after the tap in which the confirmation has to come. */
  react: 16,
  /** Candles in which a swept level has to be reclaimed. */
  reclaim: 4,
  minBox: 0.15,
  breakout: 0.1,
  band: 0.25,
  maxRiskPct: 0.03,
  maxRiskAtr: 4,
  /** Least reward at the first target for each unit risked, after costs. */
  minNet: 1.2,
  tp1: 2,
  tp2: 3,
  /** v4: the part of a swing that price has to come back to. */
  fib: [0.5, 0.618] as const,
  /** v4: a swing shorter than this many average ranges of its own candles is not used. */
  minLeg: 3,
  /** Price may run this far towards the target before the fill. Further and the trade is missed. */
  chase: 0.5,
  holdMs: 48 * 3_600_000,
  /** Sold at the first target. The stop of the rest then moves to the entry price. */
  part: 0.5,
}

export interface Costs {
  /** Share of price paid per fill. */
  fee: number
  /** Share of price lost to spread and slippage on market and stop fills. */
  slip: number
}
export const PERP_COSTS: Costs = { fee: 0.0005, slip: 0.0003 }
export const SPOT_COSTS: Costs = { fee: 0.001, slip: 0.0003 }

/** Reward over risk once costs are added to the risk and taken from the reward. */
export function netReward(entry: number, stop: number, target: number, costs: Costs): number {
  const risk = Math.abs(entry - stop)
  // In: fee and slippage. Out at the target: fee. Out at the stop: fee and slippage.
  const win = Math.abs(target - entry) - entry * (2 * costs.fee + costs.slip)
  const lose = risk + entry * (2 * costs.fee + 2 * costs.slip)
  return lose > 0 ? win / lose : 0
}

/** What a plan is doing. It only moves down this list. */
export type Stage = 'CREATED' | 'WATCHING' | 'TAPPED' | 'CONFIRMED' | 'ACTIVE' | 'TP1' | 'TP2' | 'STOP' | 'TIMEOUT' | 'INVALIDATED' | 'EXPIRED' | 'MISSED'

/** One idea: a place on the chart, a side, and why. Never changed after it is made. */
export interface Idea {
  id: string
  family: Family
  side: Side
  top: number
  bottom: number
  /** Close of the candle that completed it. */
  created: number
  /** Where the area starts on the chart. */
  from: number
  why: string[]
  /** The smaller areas it is made of, for drawing. */
  parts: { top: number; bottom: number; from: number; kind: string; tf: number }[]
  /** For a sweep: the tap has already happened, and the swing to close through is fixed. */
  swept?: { extreme: number; swing: number }
  /** For a fib zone: the swing it was measured on, from its start to its end. A new extreme past the end makes it out of date. */
  leg?: { start: number; end: number }
}

export type Reason =
  | 'ZONE_BROKEN' | 'NO_TAP' | 'NO_REACTION' | 'HIGHER_TREND' | 'EMA' | 'RSI' | 'FLOW' | 'RISK_TOO_WIDE' | 'COSTS_EAT_REWARD'
  | 'OPPOSING_LEVEL' | 'NEW_EXTREME' | 'DATA_GAP' | 'PRICE_RAN' | 'PAST_STOP'

export const REASONS: Record<Reason, string> = {
  ZONE_BROKEN: 'A candle closed through the zone first',
  NO_TAP: 'Price never came to the zone',
  NO_REACTION: 'Price came, but no confirmation followed',
  HIGHER_TREND: 'The 4H and 1H structure do not agree with the side',
  EMA: 'The 9 average is on the wrong side of the 20 average',
  RSI: 'No RSI divergence at the zone',
  FLOW: 'The confirming candle lacked volume or buyers/sellers',
  RISK_TOO_WIDE: 'The stop would be too far away',
  COSTS_EAT_REWARD: 'Fees and slippage take too much of the reward',
  OPPOSING_LEVEL: 'An opposing level is too close to the entry',
  NEW_EXTREME: 'Price made a new extreme first, so the swing changed',
  DATA_GAP: 'Candles were missing',
  PRICE_RAN: 'Price moved away before the fill',
  PAST_STOP: 'Price was already beyond the stop at the fill',
}

export interface Signal {
  idea: Idea
  rule: string
  side: Side
  /** Close of the confirming candle. Nothing may be filled before this. */
  decided: number
  tapped: number
  /** Price at that close. */
  ref: number
  stop: number
  tp1: number
  tp2: number
}

/** The two targets of a trade. */
export function targets(rule: Pick<Rule, 'swing'>, idea: Idea, entry: number, risk: number): { tp1: number; tp2: number } {
  const { side, leg } = idea
  if (rule.swing && leg) return { tp1: leg.end, tp2: leg.end + side * risk }
  return { tp1: entry + side * FIXED.tp1 * risk, tp2: entry + side * FIXED.tp2 * risk }
}
