import { readFileSync, existsSync } from 'node:fs'
import { H4, type Bar } from '../../src/core/onePercent.ts'

export interface Series {
  name: string
  bars: Bar[]
  /** Smaller candles inside 4-hour candle i, or an empty list when there is no finer data for it. */
  subs: (i: number) => Bar[]
  /** Real funding payments, as [time, rate]. */
  funding?: [number, number][]
  finest: string
}

const load = (dir: string, name: string) => {
  const b = readFileSync(`${dir}/${name}.f64`)
  return new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}

function lookup(rows: Float64Array) {
  const n = rows.length / 5
  const at = (t: number) => {
    let lo = 0
    let hi = n
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (rows[m * 5] < t) lo = m + 1
      else hi = m
    }
    return lo
  }
  return (time: number): Bar[] => {
    const out: Bar[] = []
    for (let k = at(time); k < n && rows[k * 5] < time + H4; k++) out.push({ time: rows[k * 5], open: rows[k * 5 + 1], high: rows[k * 5 + 2], low: rows[k * 5 + 3], close: rows[k * 5 + 4] })
    return out
  }
}

export function series(dir: string, name: string, finer: string[], finest: string): Series {
  const raw = load(dir, `${name}_4h`)
  const bars: Bar[] = []
  for (let i = 0; i < raw.length; i += 5) bars.push({ time: raw[i], open: raw[i + 1], high: raw[i + 2], low: raw[i + 3], close: raw[i + 4] })
  const finders = finer.map((f) => lookup(load(dir, `${name}_${f}`)))
  const need = finer.map((f) => ({ '1m': 240, '15m': 16, '30m': 8, '1h': 4, '2h': 2 })[f])
  const subs = (i: number) => {
    for (let k = 0; k < finders.length; k++) {
      const got = finders[k](bars[i].time)
      // Only use the finer candles when all of them are there.
      if (got.length === need[k]) return got
    }
    return []
  }
  const f = `${dir}/${name}_funding.f64`
  let funding: [number, number][] | undefined
  if (existsSync(f)) {
    const v = load(dir, `${name}_funding`)
    funding = []
    for (let i = 0; i < v.length; i += 2) funding.push([Math.round(v[i] / 3_600_000) * 3_600_000, v[i + 1]])
  }
  return { name, bars, subs, funding, finest }
}
