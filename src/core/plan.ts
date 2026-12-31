import type { Call, RuleId } from './call.ts'
import type { RuleTest } from './guard.ts'
import type { Timeframe } from '../venues/tfguard.ts'

/** Chart that matches the candles the rule is decided on. */
export function chartForRule(rule: RuleId): Timeframe {
  if (rule === 'slow') return '4h'
  if (rule === 'fast') return '1h'
  return '15m'
}

/** Big trades on 4H and 1D, fast trades on 1H, practice scalps on the smaller charts. */
export function ruleForChart(tf: Timeframe): RuleId {
  if (tf === '4h' || tf === '1d') return 'slow'
  if (tf === '1h') return 'fast'
  return 'scalp'
}

/** Stop and target exist only after the rule has confirmed an entry or a waiting order. */
export function planConfirmed(call: Pick<Call, 'state'>): boolean {
  return call.state !== 'WAITING'
}

/** Fast and slow rules that made money after costs in both test periods. Scalps stay practice-only. */
export function provenSetup(rule: RuleId, test: RuleTest | null | undefined): boolean {
  return rule !== 'scalp' && test?.verdict === 'PROVEN' && (test.expectancy ?? 0) > 0
}
