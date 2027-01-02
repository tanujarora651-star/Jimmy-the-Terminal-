import { useEffect, useMemo, useState } from 'react'
import type { Candle } from '../core/events'
import { FRAMES, periodsOf, readChart, type Frame, type Periods, type Read, type Rows } from '../core/prime/box'
import type { VenueSnapshot } from '../venues/fetch'
import { findSource, loadCandles, loadPrimeChart, loadPrimeHistory, loadPrimeQuotes, primeStream, type PrimeMarket, type PrimeQuote, type Source } from '../venues/prime'
import { applyCandle, applyTrade, mergeCandles } from '../venues/stream'

type Points = { time: number; value: number }[]
export type Reads = Partial<Record<Frame, Read>>
interface History { rows: Rows; at: number; periods: Periods; reads: Reads }

/** Newer rows replace older ones with the same time. */
export function join(old: Candle[], next: Candle[]): Candle[] {
  const from = next[0]?.time ?? Infinity
  return [...old.filter((c) => c.time < from), ...next]
}

/** Loads one market from one source and keeps its chart and the setups of all timeframes up to date. */
export function usePrime(market: PrimeMarket, tf: Frame) {
  const [source, setSource] = useState<Source | null>(null)
  const [history, setHistory] = useState<History | null>(null)
  const [snap, setSnap] = useState<VenueSnapshot | null>(null)
  const [error, setError] = useState('')
  const [quotes, setQuotes] = useState<PrimeQuote[]>([])

  useEffect(() => {
    let dead = false
    setSource(null)
    setHistory(null)
    setSnap(null)
    setError('')
    let src: Source | null = null
    let rows: Rows = {}
    let busy = false
    const load = async () => {
      if (busy || (rows['1m'] && document.hidden)) return
      busy = true
      try {
        src ??= await findSource(market)
        if (dead) return
        setSource(src)
        const from = src
        const pages = await Promise.all(FRAMES.map((f) => loadCandles(from, f, rows[f]?.at(-2)?.time)))
        if (dead) return
        const next: Rows = {}
        FRAMES.forEach((f, i) => { const page = pages[i]!; next[f] = (page.length >= 1000 ? page : join(rows[f] ?? [], page)).slice(-1000) })
        const minute = next['1m']?.at(-1)
        if (!minute) throw new Error('No candles')
        rows = next
        // The exchange's own clock: a candle counts as closed once a minute after it has begun.
        const at = minute.time
        const periods = periodsOf(rows, at)
        const reads = Object.fromEntries(FRAMES.flatMap((f) => { const r = readChart(rows, periods, f, at, minute.close); return r ? [[f, r]] : [] })) as Reads
        setHistory({ rows, at, periods, reads })
        setError('')
      } catch (err) {
        if (!dead) setError(err instanceof Error && err.message.includes('not shown') ? err.message : 'Prices could not be loaded. Trying again…')
      } finally {
        busy = false
      }
    }
    void load()
    const id = window.setInterval(() => void load(), 10_000)
    const wake = () => void load()
    document.addEventListener('visibilitychange', wake)
    return () => {
      dead = true
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [market])

  // The newest candles, order book and live stream of the chart, from this source only.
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
    })
    return () => {
      dead = true
      window.clearInterval(poll)
      window.clearTimeout(timer)
      stop()
    }
  }, [market, source, tf])

  // Past open interest and funding, for their panels only. The setups never see them.
  const [reported, setReported] = useState<{ tf: Frame; source: Source; oi: Points; funding: Points } | null>(null)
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
    const id = window.setInterval(pull, 15_000)
    return () => window.clearInterval(id)
  }, [])

  // The long history gives the past, the stream the newest candles. They come from the same market.
  const long = history?.rows[tf]
  const fresh = snap?.tf === tf ? snap.candles : null
  const candles = useMemo(() => (long && fresh ? join(long, fresh).slice(-400) : []), [long, fresh])
  return { source, history, snap: fresh ? snap : null, candles, error, quotes, reported: reported?.tf === tf && reported.source === source ? reported : null }
}
