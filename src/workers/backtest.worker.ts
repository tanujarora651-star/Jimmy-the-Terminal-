import type { Candle } from '../core/events'
import { testBlackBox, testSetups } from '../core/guard'
import type { Timeframe } from '../venues/tfguard'

self.onmessage = (ev: MessageEvent<{ key: string; candles: Candle[]; tf: Timeframe }>) => {
  const { key, candles, tf } = ev.data
  postMessage({ key, box: testBlackBox(candles), setups: testSetups(candles, tf) })
}
