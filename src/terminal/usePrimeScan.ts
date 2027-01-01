import { useEffect, useRef, useState } from 'react'
import type { Candle } from '../core/events'
import { M15, MINUTE } from '../core/prime/bars'
import { readBook, record, writeBook, type Alert, type Book } from '../core/prime/journal'
import type { PrimeView, RunOptions } from '../core/prime/live'
import { needsMinutes, type Scan } from '../core/prime/scan'
import { candlesFrom, costsOf, findSource, historyStart, PRIME_MARKETS, type Source } from '../venues/prime'

const FINE_MS = 1500 * MINUTE
/** A market that did not answer is asked again after this long. */
const RETRY = 5 * MINUTE
/** Binance needs a moment to finish a candle. */
const SETTLE = 4000

interface Have { source: Source; rows: Candle[]; fine: Candle[]; at: number; view: PrimeView | null }

/**
 * Reads every market in turn with the same engine as the open chart, so that a trade anywhere is seen and journaled.
 * `hidden` keeps it going in a background tab, for as long as the browser lets the page run.
 */
export function usePrimeScan(hidden: boolean, onBook: (b: Book) => void, onAlert: (a: Alert) => void): Scan[] {
  const [scans, setScans] = useState<Scan[]>([])
  const ref = useRef({ hidden, onBook, onAlert })
  ref.current = { hidden, onBook, onAlert }
  useEffect(() => {
    let dead = false
    let busy = false
    const have = new Map<string, Have>()
    const failed = new Map<string, number>()
    const w = new Worker(new URL('../workers/prime.worker.ts', import.meta.url), { type: 'module' })
    let n = 0
    const run = (rows: Candle[], options: RunOptions) => new Promise<PrimeView | null>((ok, no) => {
      const id = ++n
      w.onmessage = (ev: MessageEvent<{ id: number; view: PrimeView | null }>) => { if (ev.data.id === id) ok(ev.data.view) }
      w.onerror = () => no(new Error('The engine stopped'))
      w.postMessage({ id, rows, options })
    })
    const put = (s: Scan) => setScans((list) => PRIME_MARKETS.flatMap((m) => (m.id === s.market ? [s] : list.filter((x) => x.market === m.id))))
    const due = (id: string, t: number) => {
      if (t - (failed.get(id) ?? -Infinity) < RETRY) return false
      const old = have.get(id)
      if (!old) return true
      const step = needsMinutes(old.view) ? MINUTE : M15
      return Math.floor((t - SETTLE) / step) > Math.floor((old.at - SETTLE) / step)
    }
    const pass = async () => {
      if (busy || dead || (document.hidden && !ref.current.hidden)) return
      busy = true
      try {
        for (const m of PRIME_MARKETS) {
          if (m.missing || dead || !due(m.id, Date.now())) continue
          const old = have.get(m.id)
          try {
            const source = old?.source ?? await findSource(m)
            const t = Date.now()
            const [rows, fine] = await Promise.all([
              candlesFrom(source, '15m', old ? old.rows.at(-2)!.time : historyStart(t), t),
              candlesFrom(source, '1m', old ? Math.max(t - FINE_MS, old.fine.at(-2)?.time ?? 0) : t - FINE_MS, t),
            ])
            if (rows.length < 2) throw new Error('No candles')
            const all = [...(old?.rows ?? []).filter((c) => c.time < rows[0]!.time), ...rows]
            const near = [...(old?.fine ?? []).filter((c) => c.time < (fine[0]?.time ?? Infinity)), ...fine].filter((c) => c.time > t - 2 * FINE_MS)
            const view = await run(all, { costs: costsOf(source.kind), longOnly: source.kind === 'SPOT', now: t, fine: near })
            if (dead) return
            have.set(m.id, { source, rows: all, fine: near, at: t, view })
            failed.delete(m.id)
            put({ market: m.id, kind: source.kind, view, error: view?.feed.ok ? '' : 'its prices are old or incomplete' })
            if (!view?.feed.ok) continue
            const got = record(readBook(), m.id, source.label, view, all, Date.now())
            writeBook(got.book)
            ref.current.onBook(got.book)
            for (const a of got.alerts) ref.current.onAlert(a)
          } catch {
            if (dead) return
            failed.set(m.id, Date.now())
            // Old trades are not left on the screen as if they were current.
            put({ market: m.id, kind: null, view: null, error: 'could not be loaded' })
          }
        }
      } finally {
        busy = false
      }
    }
    void pass()
    const id = window.setInterval(() => void pass(), 5000)
    const wake = () => void pass()
    document.addEventListener('visibilitychange', wake)
    return () => {
      dead = true
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', wake)
      w.terminate()
    }
  }, [])
  return scans
}
