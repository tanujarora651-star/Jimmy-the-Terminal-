import { useEffect, useMemo, useRef, useState } from 'react'
import type { Candle } from '../core/events'
import { M15, MINUTE } from '../core/prime/bars'
import { readBook, record, writeBook, type Alert, type Book } from '../core/prime/journal'
import type { Liquidation } from '../core/prime/liquidity'
import { methodOf, type Method, type PrimeView, type RunOptions } from '../core/prime/live'
import type { Timeframe, VenueSnapshot } from '../venues/fetch'
import { candlesFrom, costsOf, findSource, historyStart, loadPrimeChart, loadPrimeHistory, loadPrimeQuotes, primeStream, type PrimeMarket, type PrimeQuote, type Source } from '../venues/prime'
import { applyCandle, applyTrade, mergeCandles } from '../venues/stream'

interface History { rows: Candle[]; fine: Candle[]; at: number }
const FINE_MS = 1500 * MINUTE

/** Newer rows replace older ones with the same time. */
function join(old: Candle[], next: Candle[]): Candle[] {
  const from = next[0]?.time ?? Infinity
  return [...old.filter((c) => c.time < from), ...next]
}

/** Loads one market from one source and keeps its chart, plans and paper journal up to date. */
export function usePrime(market: PrimeMarket, tf: Timeframe, until: number | null, method: Method, onAlert: (a: Alert) => void) {
  const [source, setSource] = useState<Source | null>(null)
  const [history, setHistory] = useState<History | null>(null)
  const [snap, setSnap] = useState<VenueSnapshot | null>(null)
  const [view, setView] = useState<PrimeView | null>(null)
  const [error, setError] = useState('')
  const [forced, setForced] = useState<Liquidation[]>([])
  const [quotes, setQuotes] = useState<PrimeQuote[]>([])
  const [book, setBook] = useState<Book>(readBook)
  const [now, setNow] = useState(() => Date.now())
  const alertRef = useRef(onAlert)
  alertRef.current = onAlert
  const methodRef = useRef(method)
  methodRef.current = method

  useEffect(() => {
    let dead = false
    setSource(null)
    setHistory(null)
    setView(null)
    setSnap(null)
    setForced([])
    setError('')
    let src: Source | null = null
    let have: History | null = null
    let busy = false
    const load = async () => {
      if (busy || (have && document.hidden)) return
      busy = true
      try {
        src ??= await findSource(market)
        if (dead) return
        setSource(src)
        const t = Date.now()
        const [rows, fine] = await Promise.all([
          candlesFrom(src, '15m', have ? have.rows.at(-2)!.time : historyStart(t), t),
          candlesFrom(src, '1m', have ? Math.max(t - FINE_MS, have.fine.at(-2)?.time ?? 0) : t - FINE_MS, t),
        ])
        if (dead) return
        if (!rows.length) throw new Error('No candles')
        have = { rows: join(have?.rows ?? [], rows), fine: join(have?.fine ?? [], fine).filter((c) => c.time > t - 2 * FINE_MS), at: t }
        setHistory(have)
        setError('')
      } catch (err) {
        if (!dead) setError(err instanceof Error && err.message.includes('not shown') ? err.message : 'Prices could not be loaded. Trying again…')
      } finally {
        busy = false
      }
    }
    void load()
    const id = window.setInterval(() => void load(), 15_000)
    const wake = () => void load()
    document.addEventListener('visibilitychange', wake)
    return () => {
      dead = true
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [market])

  // The chart: the same 180 candles, order book and live stream as the terminal, from this source only.
  useEffect(() => {
    setSnap(null)
    if (!source) return
    let dead = false
    const load = () => {
      if (document.hidden) return
      loadPrimeChart(market, source, tf).then((next) => {
        if (!dead) setSnap((prev) => (prev?.live && prev.candles.length ? { ...next, last: prev.last, candles: mergeCandles(next.candles, prev.candles), live: true, latencyMs: prev.latencyMs, ts: prev.ts } : { ...next, live: false }))
      }).catch(() => undefined)
    }
    load()
    const poll = window.setInterval(load, 8000)
    let timer = 0
    let trades: Parameters<typeof applyTrade>[1][] = []
    let bar: Candle | null = null
    let depth: Pick<VenueSnapshot, 'bids' | 'asks'> | null = null
    const flush = () => {
      timer = 0
      const [list, candle, levels] = [trades, bar, depth]
      trades = []
      bar = depth = null
      setSnap((prev) => {
        if (!prev?.candles.length) return prev
        let next = candle ? applyCandle(prev, candle, tf) : prev
        for (const t of list) next = applyTrade(next, t)
        return levels ? { ...next, ...levels } : next
      })
    }
    const soon = () => {
      if (!timer) timer = window.setTimeout(flush, 200)
    }
    const stop = primeStream(source, tf, {
      onTrade: (t) => { trades = [...trades.slice(-499), t]; soon() },
      onCandle: (c) => { bar = c; soon() },
      onBook: (bids, asks) => { depth = { bids, asks }; soon() },
      onStatus: (s) => { if (!s.live) setSnap((prev) => (prev?.live ? { ...prev, live: false } : prev)) },
      onLiquidation: () => undefined,
    }, (row) => setForced((list) => [row, ...list].slice(0, 20)))
    return () => {
      dead = true
      window.clearInterval(poll)
      window.clearTimeout(timer)
      stop()
    }
  }, [market, source, tf])

  // Past open interest and funding, for their panels only. The engine never sees them.
  const [reported, setReported] = useState<{ tf: Timeframe; source: Source; oi: { time: number; value: number }[]; funding: { time: number; value: number }[] } | null>(null)
  useEffect(() => {
    if (source?.kind !== 'PERP') return
    let dead = false
    const load = () => {
      if (document.hidden) return
      void loadPrimeHistory(source, tf).then((next) => {
        // One failed refresh does not empty a panel that already has figures.
        if (!dead) setReported((old) => { const same = old?.tf === tf && old.source === source ? old : null; return { tf, source, oi: next.oi.length ? next.oi : same?.oi ?? [], funding: next.funding.length ? next.funding : same?.funding ?? [] } })
      })
    }
    load()
    const id = window.setInterval(load, 60_000)
    return () => {
      dead = true
      window.clearInterval(id)
    }
  }, [source, tf])

  useEffect(() => {
    const pull = () => void (document.hidden ? null : loadPrimeQuotes().then(setQuotes))
    pull()
    const ids = [window.setInterval(pull, 15_000), window.setInterval(() => setNow(Date.now()), 15_000)]
    return () => ids.forEach((id) => window.clearInterval(id))
  }, [])

  // The engine runs away from the screen, once for each new minute or each replay step.
  const worker = useRef<Worker | null>(null)
  const ask = useRef(0)
  useEffect(() => {
    const w = new Worker(new URL('../workers/prime.worker.ts', import.meta.url), { type: 'module' })
    worker.current = w
    return () => w.terminate()
  }, [])
  const minute = history?.fine.at(-1)?.time ?? 0
  const replaying = until != null
  useEffect(() => {
    if (!history || !source || !worker.current) return
    const id = ++ask.current
    const options: RunOptions = { costs: costsOf(source.kind), longOnly: source.kind === 'SPOT', now: history.at, fine: history.fine, until: until ?? undefined }
    const w = worker.current
    w.onmessage = (ev: MessageEvent<{ id: number; view: PrimeView | null }>) => {
      if (ev.data.id !== ask.current) return
      const next = ev.data.view
      setView(next)
      // A replay looks at the past, so it never writes to the journal.
      if (replaying || !next?.feed.ok) return
      const got = record(readBook(), market.id, source.label, next, history.rows, Date.now())
      writeBook(got.book)
      setBook(got.book)
      for (const a of got.alerts.filter((x) => x.id.includes(':safe:') && methodOf(got.book.entries.find((e) => x.id.startsWith(`${e.id}:`))?.rule ?? '') === methodRef.current).slice(-1)) alertRef.current(a)
    }
    w.postMessage({ id, rows: history.rows, options })
  }, [history === null, minute, source, until])

  const setRisk = (riskPct: number) => {
    const next = { ...readBook(), riskPct }
    writeBook(next)
    setBook(next)
  }
  const span = useMemo(() => (history ? { first: history.rows[0]!.time + M15, last: Math.floor(history.at / M15) * M15 } : null), [history])
  return { reported: reported?.tf === tf && reported.source === source ? reported : null, source, history, snap, view, error, forced, quotes, book, setRisk, now, span }
}
