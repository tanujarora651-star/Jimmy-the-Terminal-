import type { Candle, Sym } from '../core/events'
import { makeCall, testCall } from '../core/call'

self.onmessage = (ev: MessageEvent<{ sym: Sym; candles: Candle[]; test: boolean }>) => {
  const { sym, candles, test } = ev.data
  postMessage({ sym, call: makeCall(candles, sym), test: test ? testCall(candles) : null })
}
