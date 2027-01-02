import { useEffect, useRef, useState } from 'react'
import { candlesMatchTimeframe, loadVenue, type Timeframe, type VenueSnapshot } from '../venues/fetch'
import { readCache, writeCache } from '../venues/cache'
import { applyCandle, applyTrade, mergeCandles, startStreams } from '../venues/stream'

const SYM = 'BTC' as const
const cached = (tf: Timeframe) => {
  const row = readCache(SYM, tf)
  return row && row.sym === SYM && (!row.tf || row.tf === tf) && candlesMatchTimeframe(row.candles, tf) ? { ...row, tf, live: false } : null
}

/** Live BTC candles and price for the chart. Only reads public market data. */
export function useBtcFeed(tf: Timeframe) {
  const [snap, setSnap] = useState<VenueSnapshot | null>(() => cached(tf))
  const [error, setError] = useState('')
  const ref = useRef(snap)
  ref.current = snap

  useEffect(() => {
    let dead = false
    setSnap(cached(tf))
    const load = () => {
      if (document.hidden) return
      loadVenue(SYM, tf).then((next) => {
        if (dead || next.tf !== tf || !candlesMatchTimeframe(next.candles, tf)) return
        setError('')
        writeCache(next, tf)
        // While trades stream in, the newest price and candle come from the stream.
        setSnap((prev) => (prev?.live && prev.tf === tf && prev.candles.length ? { ...next, last: prev.last, candles: mergeCandles(next.candles, prev.candles), live: true, latencyMs: prev.latencyMs, ts: prev.ts } : { ...next, live: false }))
      }).catch(() => {
        if (!dead && !ref.current?.candles.length) setError('Prices could not be loaded. Trying again…')
      })
    }
    load()
    const poll = window.setInterval(load, 8000)
    document.addEventListener('visibilitychange', load)

    let timer = 0
    let trades: Parameters<typeof applyTrade>[1][] = []
    let candle: Parameters<typeof applyCandle>[1] | null = null
    const flush = () => {
      timer = 0
      const [list, bar] = [trades, candle]
      trades = []
      candle = null
      setSnap((prev) => {
        if (!prev || prev.tf !== tf || !prev.candles.length) return prev
        let next = bar ? applyCandle(prev, bar, tf) : prev
        for (const t of list) next = applyTrade(next, t)
        return next
      })
    }
    // Five redraws a second still read as live and keep the phone cool.
    const schedule = () => {
      if (!timer) timer = window.setTimeout(flush, 200)
    }
    const stop = startStreams(SYM, tf, {
      onTrade: (t) => {
        trades = [...trades.slice(-499), t]
        schedule()
      },
      onCandle: (c) => {
        candle = c
        schedule()
      },
      onBook: () => undefined,
      onStatus: (status) => {
        if (!status.live) setSnap((prev) => (prev?.live && prev.tf === tf ? { ...prev, live: false } : prev))
      },
      allowSpot: () => true,
      onLiquidation: () => undefined,
    })
    return () => {
      dead = true
      window.clearInterval(poll)
      document.removeEventListener('visibilitychange', load)
      stop()
      if (timer) window.clearTimeout(timer)
    }
  }, [tf])
  return { snap: snap?.tf === tf ? snap : null, error }
}
