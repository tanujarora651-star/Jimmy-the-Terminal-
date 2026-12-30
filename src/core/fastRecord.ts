import { RULES, testRecord, type RuleId, type TradeRecord } from './call.ts'
import type { Sym } from './events'
import type { RuleTest } from './guard.ts'
import fast from './fastRecord.json' with { type: 'json' }
import scalp from './scalpRecord.json' with { type: 'json' }

/**
 * Years of small candles are too much to load on a phone, so the fast and scalp rules were replayed beforehand on
 * Binance spot prices with the same code. The files hold open, close and result for every trade. Times are in hours
 * for the fast rule and in quarter hours for scalps.
 */
interface Saved {
  from: number
  until: number
  coins: Partial<Record<string, number[][]>>
}
const HOUR = 3_600_000
const FILES: Record<'fast' | 'scalp', { saved: Saved; unit: number }> = {
  fast: { saved: fast as Saved, unit: HOUR },
  scalp: { saved: scalp as Saved, unit: HOUR / 4 },
}

export const FAST_TESTED_UNTIL = FILES.fast.saved.until

export function savedRecord(sym: Sym, rule: Exclude<RuleId, 'slow'>): TradeRecord {
  const { saved, unit } = FILES[rule]
  const fills = (saved.coins[sym] ?? []).map(([open, close, r]) => ({ open: open! * unit, close: close! * unit, r: r! }))
  return { from: saved.from, until: saved.until, fills }
}

/** Combined result of a saved rule over every coin, for the older and the newer part. */
function winsEverywhere(rule: Exclude<RuleId, 'slow'>): boolean {
  let older = 0
  let newest = 0
  for (const sym of Object.keys(FILES[rule].saved.coins)) {
    const test = testRecord(savedRecord(sym as Sym, rule), RULES[rule])
    older += test.older.netR
    newest += test.newest.netR
  }
  return older > 0 && newest > 0
}
const holds: Partial<Record<RuleId, boolean>> = {}

export function savedTest(sym: Sym, rule: Exclude<RuleId, 'slow'>): RuleTest {
  const test = testRecord(savedRecord(sym, rule), RULES[rule])
  // One coin can look good by luck when the same rule loses over all of them.
  if (test.verdict === 'PROVEN' && !(holds[rule] ??= winsEverywhere(rule))) return { ...test, verdict: 'UNPROVEN' }
  return test
}
