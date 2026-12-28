import type { Candle } from '../core/events'

export function sanitizeCandles(candles: Candle[] | undefined | null): Candle[] {
  if (!candles?.length) return []
  const map = new Map<number, Candle>()
  for (const candle of candles) {
    const time = candle.time > 0 && candle.time < 1e12 ? candle.time * 1000 : candle.time
    if (!time || ![candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)) continue
    map.set(time, {
      time,
      open: candle.open,
      high: Math.max(candle.high, candle.open, candle.close),
      low: Math.min(candle.low, candle.open, candle.close),
      close: candle.close,
      volume: Number.isFinite(candle.volume) ? candle.volume : 0,
    })
  }
  return [...map.values()].sort((a, b) => a.time - b.time)
}
