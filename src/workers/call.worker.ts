import type { Candle, Sym } from '../core/events'
import { RULES, callRecord, makeCall, testRecord, type RuleId } from '../core/call'
import { savedRecord, savedTest } from '../core/fastRecord'

self.onmessage = (ev: MessageEvent<{ sym: Sym; rule: RuleId; candles: Candle[]; trend?: Candle[] }>) => {
  const { sym, rule: id, candles, trend } = ev.data
  const rule = RULES[id]
  const record = id === 'slow' ? callRecord(candles, rule) : savedRecord(sym, id)
  postMessage({ sym, rule: id, call: makeCall(candles, rule, trend), test: id === 'slow' ? testRecord(record, rule) : savedTest(sym, id), fills: record.fills })
}
