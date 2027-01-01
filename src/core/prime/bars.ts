import type { Candle } from '../events'

export const MINUTE = 60_000
export const M15 = 15 * MINUTE
export const HOUR = 60 * MINUTE
export const H4 = 4 * HOUR
export const DAY = 24 * HOUR
export const WEEK = 7 * DAY
/** 1 January 1970 was a Thursday, so Monday weeks start four days in. */
const MONDAY = 4 * DAY

export const bucketOf = (time: number, size: number) => (size === WEEK ? Math.floor((time - MONDAY) / WEEK) * WEEK + MONDAY : Math.floor(time / size) * size)

/**
 * Builds larger candles from smaller ones, one at a time. A larger candle is handed out only on the close of its
 * last part, and only if every part arrived. One with a hole is dropped and counted, never passed off as complete.
 */
export class Aggregator {
  readonly base: number
  readonly size: number
  dropped = 0
  private row: Candle | null = null
  private parts = 0

  constructor(base: number, size: number) {
    if (size % base) throw new Error('The larger candle must be a whole number of smaller ones')
    this.base = base
    this.size = size
  }

  push(c: Candle): Candle | null {
    const time = bucketOf(c.time, this.size)
    if (!this.row || this.row.time !== time) {
      if (this.row) this.dropped++
      this.row = { time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume, buyVolume: c.buyVolume }
      this.parts = 1
    } else {
      const r = this.row
      r.high = Math.max(r.high, c.high)
      r.low = Math.min(r.low, c.low)
      r.close = c.close
      r.volume += c.volume
      r.buyVolume = r.buyVolume == null || c.buyVolume == null ? undefined : r.buyVolume + c.buyVolume
      this.parts++
    }
    if (c.time + this.base < time + this.size) return null
    const done = this.row
    const whole = this.parts === this.size / this.base
    this.row = null
    if (!whole) {
      this.dropped++
      return null
    }
    return done
  }
}

export function aggregate(rows: Candle[], base: number, size: number): { candles: Candle[]; dropped: number } {
  const a = new Aggregator(base, size)
  const candles = rows.flatMap((c) => a.push(c) ?? [])
  return { candles, dropped: a.dropped }
}

export interface FeedCheck {
  ok: boolean
  problems: string[]
  missing: number
  /** Close of the newest finished candle. */
  asOf: number | null
}

/** Order, duplicates, holes, impossible prices and age. The caller decides what to do about it. */
export function checkFeed(rows: Candle[], step: number, now: number): FeedCheck {
  const problems: string[] = []
  let missing = 0
  let disorder = 0
  let broken = 0
  for (const [i, c] of rows.entries()) {
    if (!(c.low > 0) || !(c.high >= Math.max(c.open, c.close)) || !(c.low <= Math.min(c.open, c.close)) || c.time % step) broken++
    if (!i) continue
    const d = c.time - rows[i - 1]!.time
    if (d <= 0) disorder++
    else if (d !== step) missing += d / step - 1
  }
  const last = rows.at(-1)
  const asOf = last ? last.time + step : null
  if (!rows.length) problems.push('No candles')
  if (disorder) problems.push(`${disorder} candles out of order`)
  if (broken) problems.push(`${broken} impossible candles`)
  if (missing) problems.push(`${missing} missing candles`)
  if (asOf != null && now - asOf > step + 5 * MINUTE) problems.push('Prices are old')
  if (asOf != null && asOf > now) problems.push('A candle that is not finished was used')
  return { ok: !problems.some((p) => !p.includes('missing')), problems, missing, asOf }
}
