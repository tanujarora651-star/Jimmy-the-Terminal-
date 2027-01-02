/** Compares the app's setups with those of dots.py. usage: node --experimental-strip-types parity.ts <folder with .f64 files> <signals.json> */
import fs from 'node:fs'
import { BOX_OF, FRAMES, FRAME_MS, periodsOf, readChart, type Rows } from '../../src/core/prime/box.ts'
import type { Candle } from '../../src/core/events.ts'
const signals = JSON.parse(fs.readFileSync(process.argv[3]!, 'utf8'))
for (const sym of ['BTC', 'ETH']) {
  const b = fs.readFileSync(`${process.argv[2]}/${sym}_PERP.f64`)
  const v = new Float64Array(b.buffer, b.byteOffset, b.byteLength / 8)
  const n = v.length / 7
  const build = (size: number, from: number, to: number): Candle[] => {
    const out: Candle[] = []
    for (let i = Math.max(0, Math.round((from - v[0]!) / 6e4)); i < n && v[i * 7]! < to; i++) {
      const o = i * 7
      const time = Math.floor(v[o]! / size) * size
      const c = out.at(-1)
      if (c?.time === time) { c.high = Math.max(c.high, v[o + 2]!); c.low = Math.min(c.low, v[o + 3]!); c.close = v[o + 4]!; c.volume += v[o + 5]! }
      else if (c || time === v[o]) out.push({ time, open: v[o + 1]!, high: v[o + 2]!, low: v[o + 3]!, close: v[o + 4]!, volume: v[o + 5]! })
    }
    return out
  }
  const end = v[(n - 1) * 7]! + 6e4
  for (const tf of FRAMES) {
    const step = FRAME_MS[tf]
    let [same, wrong, missed, result, seen] = [0, 0, 0, 0, 0]
    const want = new Map<number, number[]>(signals[sym][tf].map((r: number[]) => [r[0], r]))
    for (let w = 0; w < (tf === '1d' || tf === '4h' ? 1 : 12); w++) {
      // A window ends at an odd minute, so that the newest candle is always half done.
      const at = end - w * Math.min(1000 * step, 30 * 864e5) - 7 * 6e4
      const from = Math.ceil((at - 1000 * step) / step) * step
      const rows: Rows = { '1h': build(36e5, Math.max(at - 42 * 864e5, from - 2 * 864e5), at), '4h': build(144e5, Math.min(from, at - 8 * 864e5), at), '1d': build(864e5, at - 430 * 864e5, at) }
      if (tf !== '1d') rows[tf] = build(step, from, at)
      const all = rows[tf]!
      const view = readChart(rows, periodsOf(rows, at), tf, at, all.at(-1)!.close)!
      const start = all[0]!.time + 200 * step
      for (const t of view.trades.filter((t) => t.opened >= start)) {
        seen++
        const r = want.get(t.opened)
        if (r && r[1] === t.side && Math.abs(r[2]! - t.entry) < 1e-6 && Math.abs(r[3]! - t.stop) / t.stop < 1e-5) { same++; if (t.r != null && Math.abs(t.r - r[4]!) < 0.02) result++ } else wrong++
      }
      for (const r of want.values()) if (r[0]! >= start && r[0]! < at && !view.trades.some((t) => t.opened === r[0] || (t.opened < r[0]! && (t.closed ?? Infinity) >= r[0]!))) missed++
    }
    console.log(sym, tf.padEnd(3), `box ${BOX_OF[tf]}`, `${same} of ${seen} trades the same, ${wrong} wrong, ${missed} missed, same result ${result}`)
  }
}
