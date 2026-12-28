import type { Candle } from '../core/events'
import { walkForward } from '../core/walkforward'

self.onmessage = (ev: MessageEvent<{ candles: Candle[] }>) => {
  const result = walkForward(ev.data.candles ?? [])
  postMessage({ type: 'backtest', result })
}
