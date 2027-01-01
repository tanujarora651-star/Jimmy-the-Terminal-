import type { Candle } from '../events'
import type { Market } from './market.ts'
import { FIXED, netReward, targets, type Costs, type Idea, type Params, type Reason, type Rule, type Signal, type Stage } from './rules.ts'
import { overlap, type Side } from './structure.ts'

export interface Plan {
  idea: Idea
  stage: Extract<Stage, 'CREATED' | 'WATCHING' | 'TAPPED' | 'CONFIRMED' | 'INVALIDATED' | 'EXPIRED'>
  /** When each stage began. Nothing is ever written back into the past. */
  log: { stage: Stage; time: number }[]
  reason?: Reason
  waited: number
  tapped: number | null
  since: number
  /** Worst price since the tap. */
  extreme: number
  /** Average range when it was tapped. */
  atr: number
  /** RSI on the candle that made it. */
  extremeRsi: number
  /** A close beyond this is the safer confirmation. */
  swing: number
  signal?: Signal
}

const live = (p: Plan) => p.stage === 'CREATED' || p.stage === 'WATCHING' || p.stage === 'TAPPED'

/** Follows every idea of one rule with one set of settings. */
export class Planner {
  readonly rule: Rule
  readonly params: Params
  readonly costs: Costs
  plans: Plan[] = []
  /** Ended without a trade, by reason. */
  readonly discarded: Partial<Record<Reason, number>> = {}
  made = 0
  /** Same idea as one already being followed. */
  repeated = 0

  constructor(rule: Rule, params: Params, costs: Costs) {
    this.rule = rule
    this.params = params
    this.costs = costs
  }

  /** `prev` is the candle before, only when it is the direct neighbour. Call after Market.push with the same candle. */
  step(m: Market, c: Candle, prev: Candle | null, ideas: Idea[], onEnd?: (p: Plan) => void): Signal[] {
    const end = m.now
    const signals: Signal[] = []
    for (const p of this.plans) {
      const s = this.follow(p, m, c, prev, end)
      if (s) signals.push(s)
      if (!live(p)) onEnd?.(p)
    }
    this.plans = this.plans.filter(live)
    for (const idea of ideas) {
      if (idea.family !== this.rule.family) continue
      if (this.plans.some((p) => p.idea.side === idea.side && overlap(p.idea, idea) > 0.5 * Math.min(idea.top - idea.bottom, p.idea.top - p.idea.bottom))) {
        this.repeated++
        continue
      }
      this.made++
      const p: Plan = { idea, stage: 'CREATED', log: [{ stage: 'CREATED', time: end }], waited: 0, tapped: null, since: 0, extreme: NaN, atr: m.atr, extremeRsi: NaN, swing: NaN }
      if (idea.swept) {
        p.extreme = idea.swept.extreme
        p.extremeRsi = m.rsiNear(idea.side, FIXED.reclaim + 1)
        p.swing = idea.swept.swing
        p.tapped = end
        this.move(p, 'TAPPED', end)
        const s = this.confirm(p, m, c, prev, end)
        if (s) signals.push(s)
        if (!live(p)) {
          onEnd?.(p)
          continue
        }
      }
      this.plans.push(p)
    }
    return signals
  }

  private move(p: Plan, stage: Plan['stage'], time: number, reason?: Reason) {
    p.stage = stage
    p.log.push({ stage, time })
    if (!reason) return
    p.reason = reason
    this.discarded[reason] = (this.discarded[reason] ?? 0) + 1
  }

  private follow(p: Plan, m: Market, c: Candle, prev: Candle | null, end: number): Signal | null {
    const { idea } = p
    const { side } = idea
    if (!prev && m.gaps) {
      this.move(p, 'INVALIDATED', end, 'DATA_GAP')
      return null
    }
    if (p.stage === 'CREATED') this.move(p, 'WATCHING', end)
    const edge = side > 0 ? idea.top : idea.bottom
    const far = side > 0 ? idea.bottom : idea.top
    if ((c.close - far) * side < 0) {
      // It went straight through: that was a touch too, and a failed one.
      if (p.tapped == null) {
        p.tapped = end
        p.atr = m.atr
      }
      this.move(p, 'INVALIDATED', end, 'ZONE_BROKEN')
      return null
    }
    if (p.tapped == null && idea.leg && (side > 0 ? c.high > idea.leg.end : c.low < idea.leg.end)) {
      this.move(p, 'INVALIDATED', end, 'NEW_EXTREME')
      return null
    }
    const reach = side > 0 ? c.low : c.high
    if (p.stage === 'WATCHING') {
      if ((reach - edge) * side > this.params.tol * m.atr) {
        if (++p.waited >= this.params.wait) this.move(p, 'EXPIRED', end, 'NO_TAP')
        return null
      }
      p.tapped = end
      p.atr = m.atr
      p.extreme = reach
      p.extremeRsi = m.rsi
      p.swing = side > 0 ? c.high : c.low
      this.move(p, 'TAPPED', end)
      return this.confirm(p, m, c, prev, end)
    }
    p.since++
    if ((reach - p.extreme) * side < 0) {
      p.extreme = reach
      p.extremeRsi = m.rsi
    }
    const s = this.confirm(p, m, c, prev, end)
    if (s || !live(p)) return s
    // A sweep keeps the swing it started with. Otherwise the reaction so far sets it, without the candle being judged.
    if (!idea.swept) p.swing = side > 0 ? Math.max(p.swing, c.high) : Math.min(p.swing, c.low)
    if (p.since >= FIXED.react) this.move(p, 'EXPIRED', end, 'NO_REACTION')
    return null
  }

  /** early: a strong candle back out of the zone. safe: a close beyond the swing of the reaction. */
  private confirm(p: Plan, m: Market, c: Candle, prev: Candle | null, end: number): Signal | null {
    const { idea } = p
    const { side } = idea
    const edge = side > 0 ? idea.top : idea.bottom
    if ((c.close - edge) * side <= 0 || (c.close - c.open) * side <= 0) return null
    if (this.rule.trigger === 'safe') {
      if ((c.close - p.swing) * side <= 0) return null
    } else if (!prev || (c.close - (side > 0 ? prev.high : prev.low)) * side <= 0) return null

    const drop = (reason: Reason) => {
      this.move(p, 'INVALIDATED', end, reason)
      return null
    }
    const { rule, costs } = this
    if (rule.context && m.bias() !== side) return drop('HIGHER_TREND')
    if (rule.version === 'v4' && m.lean() !== side) return drop('HIGHER_TREND')
    if (rule.filter === 'ema' && (m.ema9 - m.ema20) * side <= 0) return drop('EMA')
    if (rule.filter === 'rsi' && !diverges(p, m, side)) return drop('RSI')
    if (rule.filter === 'flow') {
      const delta = c.buyVolume == null ? 0 : 2 * c.buyVolume - c.volume
      if (!(delta * side > 0) || !(c.volume >= m.volume20)) return drop('FLOW')
    }
    const ref = c.close
    const base = side > 0 ? Math.min(p.extreme, idea.bottom) : Math.max(p.extreme, idea.top)
    const stop = base - side * this.params.buffer * m.atr
    const risk = Math.abs(ref - stop)
    if (risk > FIXED.maxRiskPct * ref || risk > FIXED.maxRiskAtr * m.atr) return drop('RISK_TOO_WIDE')
    let { tp1, tp2 } = targets(rule, idea, ref, risk)
    if (rule.context) {
      const levels = m.opposing(side, ref)
      if (levels[0] && Math.abs(levels[0].price - ref) < risk) return drop('OPPOSING_LEVEL')
      const first = levels.find((l) => netReward(ref, stop, l.price, costs) >= FIXED.minNet)
      if (first && Math.abs(first.price - ref) <= 6 * risk) {
        tp1 = first.price
        tp2 = levels.find((l) => (l.price - tp1) * side >= 0.5 * risk)?.price ?? tp1 + side * risk
        if (Math.abs(tp2 - ref) > 8 * risk) tp2 = tp1 + side * risk
      }
    }
    if (netReward(ref, stop, tp1, costs) < FIXED.minNet) return drop('COSTS_EAT_REWARD')
    this.move(p, 'CONFIRMED', end)
    p.signal = { idea, rule: rule.id, side, decided: end, tapped: p.tapped!, ref, stop, tp1, tp2 }
    return p.signal
  }
}

/** Price went further than at the last confirmed swing, but RSI did not. */
function diverges(p: Plan, m: Market, side: Side): boolean {
  const then = side > 0 ? m.lowRsi : m.highRsi
  return Boolean(then && m.now - then.known <= 96 * m.base && (then.price - p.extreme) * side > 0 && (p.extremeRsi - then.rsi) * side > 0)
}
