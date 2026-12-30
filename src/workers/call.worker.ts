import type { Candle, Sym } from '../core/events'
import { callFills, makeCall, testCall } from '../core/call'

self.onmessage = (ev: MessageEvent<{ sym: Sym; candles: Candle[] }>) => {
  const { sym, candles } = ev.data
  postMessage({ sym, call: makeCall(candles), test: testCall(candles), fills: callFills(candles) })
}
