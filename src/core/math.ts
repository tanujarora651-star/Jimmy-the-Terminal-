import type { Candle } from './events'

export function closes(candles: Candle[]): number[] {
  return candles.map((c) => c.close)
}

export function ema(values: number[], period: number): number[] {
  const out: number[] = []
  const k = 2 / (period + 1)
  let prev = values[0] ?? 0
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[0] : values[i] * k + prev * (1 - k)
    out.push(prev)
  }
  return out
}

export function sma(values: number[], period: number): number[] {
  const out: number[] = []
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]
    if (i >= period) sum -= values[i - period]
    out.push(i >= period - 1 ? sum / period : NaN)
  }
  return out
}

export function atr(candles: Candle[], period = 14): number[] {
  const tr = candles.map((c, i) => {
    if (i === 0) return c.high - c.low
    const prev = candles[i - 1].close
    return Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev))
  })
  return sma(tr, period)
}

export function lastFinite(values: number[]): number {
  for (let i = values.length - 1; i >= 0; i--) if (Number.isFinite(values[i])) return values[i]
  return NaN
}

export function percentile(values: number[], p: number): number {
  const rows = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!rows.length) return NaN
  const idx = Math.min(rows.length - 1, Math.max(0, Math.floor((rows.length - 1) * p)))
  return rows[idx]
}

export function zscore(values: number[], value: number): number {
  const rows = values.filter(Number.isFinite)
  if (rows.length < 5) return 0
  const mean = rows.reduce((s, v) => s + v, 0) / rows.length
  const sd = Math.sqrt(rows.reduce((s, v) => s + (v - mean) ** 2, 0) / rows.length) || 1
  return (value - mean) / sd
}

export function adx(candles: Candle[], period = 14): number {
  if (candles.length < period + 2) return 0
  let plus = 0
  let minus = 0
  let tr = 0
  for (let i = candles.length - period; i < candles.length; i++) {
    const up = candles[i].high - candles[i - 1].high
    const down = candles[i - 1].low - candles[i].low
    plus += up > down && up > 0 ? up : 0
    minus += down > up && down > 0 ? down : 0
    const prev = candles[i - 1].close
    tr += Math.max(candles[i].high - candles[i].low, Math.abs(candles[i].high - prev), Math.abs(candles[i].low - prev))
  }
  if (!tr) return 0
  const pdi = (plus / tr) * 100
  const mdi = (minus / tr) * 100
  const den = pdi + mdi
  return den ? (Math.abs(pdi - mdi) / den) * 100 : 0
}

export function efficiencyRatio(candles: Candle[], period = 20): number {
  if (candles.length <= period) return 0
  const slice = candles.slice(-period - 1)
  const change = Math.abs(slice.at(-1)!.close - slice[0].close)
  let path = 0
  for (let i = 1; i < slice.length; i++) path += Math.abs(slice[i].close - slice[i - 1].close)
  return path ? change / path : 0
}

export function stdev(values: number[]): number {
  if (values.length < 2) return 0
  const mean = values.reduce((s, v) => s + v, 0) / values.length
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length)
}

/** A price for reading. Cheap coins keep enough decimals to be useful. */
export function px(price: number, digits = 2): string {
  const size = Math.abs(price)
  return price.toFixed(size >= 20 || !Number.isFinite(size) ? digits : Math.max(digits, size >= 1 ? 3 : 5))
}
