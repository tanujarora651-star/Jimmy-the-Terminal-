import { RULES, testRecord, type TradeRecord } from './call.ts'
import type { Sym } from './events'
import type { RuleTest } from './guard.ts'
import data from './fastRecord.json' with { type: 'json' }

/**
 * Five years of 1-hour candles are too much to load on a phone, so the fast rule was replayed beforehand on
 * Binance spot prices with the same code. The file holds open hour, close hour and result for every trade.
 */
const saved = data as { from: number; until: number; coins: Partial<Record<string, number[][]>> }
const HOUR = 3_600_000

export const FAST_TESTED_UNTIL = saved.until

export function fastRecord(sym: Sym): TradeRecord {
  const fills = (saved.coins[sym] ?? []).map(([open, close, r]) => ({ open: open! * HOUR, close: close! * HOUR, r: r! }))
  return { from: saved.from, until: saved.until, fills }
}

export function fastTest(sym: Sym): RuleTest {
  return testRecord(fastRecord(sym), RULES.fast)
}
