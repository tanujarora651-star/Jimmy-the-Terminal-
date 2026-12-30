import { requiredDailyReturn } from './intel.ts'

export const SPRINT_START = 100
export const SPRINT_TARGET = 10000
export const SPRINT_DAYS = 30
export const SPRINT_MILESTONES = [100, 250, 500, 1000, 2500, 5000, 10000] as const
export const SCALE_RULE = '40% off at TP1 and move SL to breakeven, 35% off at TP2, 25% runner to TP3'

export interface CompoundImpact {
  equity: number
  riskUsd: number
  tp1: number
  tp2: number
  tp3: number
  blended: number
  winsToTarget: number
  label: string
}

export function rMultiple(entry: number, sl: number, tp: number): number {
  const risk = Math.abs(entry - sl)
  return risk ? Math.abs(tp - entry) / risk : 0
}

export function compoundingImpact(opts: {
  equity: number
  riskUsd: number
  entry: number
  sl: number
  tps: [number, number, number]
  split?: [number, number, number]
}): CompoundImpact {
  const split = opts.split ?? [0.4, 0.35, 0.25]
  const r1 = rMultiple(opts.entry, opts.sl, opts.tps[0])
  const r2 = rMultiple(opts.entry, opts.sl, opts.tps[1])
  const r3 = rMultiple(opts.entry, opts.sl, opts.tps[2])
  const tp1 = opts.equity + opts.riskUsd * r1
  const tp2 = opts.equity + opts.riskUsd * r2
  const tp3 = opts.equity + opts.riskUsd * r3
  const blendedR = r1 * split[0] + r2 * split[1] + r3 * split[2]
  const blended = opts.equity + opts.riskUsd * blendedR
  const step = opts.equity > 0 ? (opts.riskUsd * Math.max(blendedR, 0.01)) / opts.equity : 0
  const winsToTarget = opts.equity >= SPRINT_TARGET || step <= 0 ? 0 : Math.ceil(Math.log(SPRINT_TARGET / opts.equity) / Math.log(1 + step))
  return {
    equity: opts.equity,
    riskUsd: opts.riskUsd,
    tp1,
    tp2,
    tp3,
    blended,
    winsToTarget,
    label: `If TP1/TP2/TP3 hit: $${opts.equity.toFixed(0)} → $${tp1.toFixed(0)} / $${tp2.toFixed(0)} / $${tp3.toFixed(0)}`,
  }
}

export function sprintProgress(equity: number) {
  const start = SPRINT_START
  const clamped = Math.max(start, equity)
  const span = Math.log(SPRINT_TARGET / start)
  const pct = Math.max(0, Math.min(100, ((Math.log(clamped / start) / span) * 100)))
  const next = SPRINT_MILESTONES.find((m) => m > equity) ?? SPRINT_TARGET
  return {
    pct,
    next,
    requiredDaily: requiredDailyReturn(Math.max(equity, 1), SPRINT_TARGET, SPRINT_DAYS),
    remaining: Math.max(0, SPRINT_TARGET - equity),
  }
}

export function winStreak(pnls: number[]): number {
  let streak = 0
  for (const pnl of pnls) {
    if (pnl > 0) streak += 1
    else break
  }
  return streak
}

export function sprintAllowsArm(netRR: number, sprint: boolean): boolean {
  return !sprint || netRR >= 2.5
}
