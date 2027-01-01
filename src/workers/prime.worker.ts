import type { Candle } from '../core/events'
import { runPrime, type RunOptions } from '../core/prime/live'

self.onmessage = (ev: MessageEvent<{ id: number; rows: Candle[]; options: RunOptions }>) => {
  const { id, rows, options } = ev.data
  postMessage({ id, view: runPrime(rows, options) })
}
