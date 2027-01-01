import { openSync, readSync, closeSync, statSync, existsSync, readFileSync } from 'node:fs'
import type { Candle } from '../../src/core/events.ts'

/** Packed rows of 7: time, open, high, low, close, volume, volume bought at market. */
export class Minutes {
  readonly v: Float64Array
  readonly n: number
  private readonly funding = new Map<number, number>()
  constructor(dir: string, name: string) {
    const file = `${dir}/${name}.f64`
    const size = statSync(file).size
    this.v = new Float64Array(size / 8)
    const fd = openSync(file, 'r')
    const bytes = new Uint8Array(this.v.buffer)
    for (let at = 0; at < size;) at += readSync(fd, bytes, at, Math.min(1 << 28, size - at), at)
    closeSync(fd)
    this.n = this.v.length / 7
    const pay = `${dir}/${name}.funding.f64`
    if (existsSync(pay)) {
      const b = readFileSync(pay)
      const f = new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
      for (let i = 0; i < f.length; i += 2) this.funding.set(f[i]!, f[i + 1]!)
    }
  }
  time(i: number) {
    return this.v[i * 7]!
  }
  /** First candle that starts at or after `t`. */
  at(t: number): number {
    let lo = 0
    let hi = this.n
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (this.v[m * 7]! < t) lo = m + 1
      else hi = m
    }
    return lo
  }
  bar(i: number): Candle {
    const o = i * 7
    const v = this.v
    return { time: v[o]!, open: v[o + 1]!, high: v[o + 2]!, low: v[o + 3]!, close: v[o + 4]!, volume: v[o + 5]!, buyVolume: v[o + 6]! }
  }
  fund(t: number): number {
    return this.funding.get(t) ?? 0
  }
}
