import type { Candle, Sym } from '../core/events'
import { RULES, callRecord, makeCall, testRecord, type RuleId } from '../core/call'
import { fastRecord, fastTest } from '../core/fastRecord'

self.onmessage = (ev: MessageEvent<{ sym: Sym; rule: RuleId; candles: Candle[] }>) => {
  const { sym, rule: id, candles } = ev.data
  const rule = RULES[id]
  const record = id === 'fast' ? fastRecord(sym) : callRecord(candles, rule)
  postMessage({ sym, rule: id, call: makeCall(candles, rule), test: id === 'fast' ? fastTest(sym) : testRecord(record, rule), fills: record.fills })
}
