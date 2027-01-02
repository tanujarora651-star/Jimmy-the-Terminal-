export type Timeframe = '1m' | '3m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d'

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
}

export function candleStepMs(candles: { time: number }[]): number {
  if (candles.length < 2) return 0
  const steps = candles.slice(1, 12).map((c, i) => c.time - candles[i]!.time).filter((n) => n > 0).sort((a, b) => a - b)
  return steps[Math.floor(steps.length / 2)] ?? 0
}

export function candlesMatchTimeframe(candles: { time: number }[], tf: Timeframe): boolean {
  const step = candleStepMs(candles)
  if (!step) return candles.length > 0
  return Math.abs(step - TIMEFRAME_MS[tf]) <= TIMEFRAME_MS[tf] * 0.05
}

/** True when the newest candle is old enough that levels built from the series would be out of date. */
export function candlesAreStale(candles: { time: number }[], tf: Timeframe, now = Date.now()): boolean {
  const last = candles.at(-1)
  return !last || now - last.time > TIMEFRAME_MS[tf] * 2
}

const DIGITS: Record<string, number> = { ETH: 2, XAU: 2, PAXG: 2, XAG: 3, CL: 2, BNB: 2, SOL: 3, AVAX: 3, LINK: 3, DOT: 4, XRP: 4, ADA: 5, DOGE: 5 }

export function priceDigits(sym: string): number {
  return DIGITS[sym] ?? 1
}

export function formatPrice(sym: string, price: number): string {
  return price.toFixed(priceDigits(sym))
}

export function candleFitsSeries(lastTime: number | undefined, candleTime: number, tf: Timeframe): boolean {
  if (lastTime == null) return true
  if (candleTime === lastTime) return true
  const step = TIMEFRAME_MS[tf]
  return candleTime >= lastTime + step
}
