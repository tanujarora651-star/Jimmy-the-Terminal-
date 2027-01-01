import type { Candle } from '../events'

export interface VolumeProfile {
  bins: { price: number; volume: number }[]
  poc: number
  vah: number
  val: number
  total: number
  /** TRADES: every trade was put in its own price row. CANDLES: each candle's volume was spread evenly over its range. */
  source: 'TRADES' | 'CANDLES'
}

function finish(vol: number[], low: number, step: number, source: VolumeProfile['source']): VolumeProfile | null {
  const total = vol.reduce((a, b) => a + b, 0)
  if (!(total > 0)) return null
  let at = 0
  for (let i = 1; i < vol.length; i++) if (vol[i]! > vol[at]!) at = i
  // Value area: grow from the busiest row towards the busier neighbour until it holds 70% of the volume.
  let [lo, hi, held] = [at, at, vol[at]!]
  while (held < 0.7 * total) {
    const down = lo > 0 ? vol[lo - 1]! : -1
    const up = hi < vol.length - 1 ? vol[hi + 1]! : -1
    if (up >= down) held += vol[++hi]!
    else held += vol[--lo]!
  }
  return { bins: vol.map((volume, i) => ({ price: low + (i + 0.5) * step, volume })), poc: low + (at + 0.5) * step, vah: low + (hi + 1) * step, val: low + lo * step, total, source }
}

/** Approximate: a candle does not say where inside its range the volume traded. */
export function profileFromCandles(rows: Candle[], count = 48): VolumeProfile | null {
  if (!rows.length) return null
  const low = Math.min(...rows.map((c) => c.low))
  const high = Math.max(...rows.map((c) => c.high))
  const step = (high - low) / count
  if (!(step > 0)) return null
  const vol = Array<number>(count).fill(0)
  for (const c of rows) {
    const a = Math.min(count - 1, Math.floor((c.low - low) / step))
    const b = Math.min(count - 1, Math.floor((c.high - low) / step))
    if (a === b) {
      vol[a]! += c.volume
      continue
    }
    for (let i = a; i <= b; i++) {
      const part = Math.min(c.high, low + (i + 1) * step) - Math.max(c.low, low + i * step)
      vol[i]! += (c.volume * Math.max(0, part)) / (c.high - c.low)
    }
  }
  return finish(vol, low, step, 'CANDLES')
}

export function profileFromTrades(trades: { price: number; qty: number }[], count = 48): VolumeProfile | null {
  if (!trades.length) return null
  const low = trades.reduce((m, t) => Math.min(m, t.price), Infinity)
  const high = trades.reduce((m, t) => Math.max(m, t.price), -Infinity)
  const step = (high - low) / count
  if (!(step > 0)) return null
  const vol = Array<number>(count).fill(0)
  for (const t of trades) vol[Math.min(count - 1, Math.floor((t.price - low) / step))]! += t.qty
  return finish(vol, low, step, 'TRADES')
}
