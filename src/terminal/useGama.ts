import { useEffect, useMemo, useRef, useState } from 'react'
import { gamaView, loadFrom, type Bar } from '../core/gama'
import { loadCandlesSince } from '../venues/fetch'

const REFRESH_MS = 10_000
type Market = 'PERP' | 'SPOT'

/** Reads the 5-minute candles of this run once, then only the newest ones, and keeps the paper account up to date. */
export function useGama() {
  const [data, setData] = useState<{ candles: Bar[]; market: Market; at: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const busy = useRef(false)
  const known = useRef<{ from: number; market: Market; candles: Bar[] } | null>(null)
  useEffect(() => {
    let dead = false
    const load = async () => {
      if (busy.current || document.hidden) return
      busy.current = true
      try {
        const from = loadFrom(Date.now())
        const old = known.current?.from === from ? known.current : null
        let got = await loadCandlesSince('BTC', '5m', old?.candles.at(-3)?.time ?? from)
        const same = old && old.market === got.market
        // Futures and spot prices differ a little, so they are never mixed in one account.
        if (old && !same) got = await loadCandlesSince('BTC', '5m', from)
        if (dead) return
        const candles = same ? [...old.candles.filter((c) => c.time < got.candles[0]!.time), ...got.candles] : got.candles
        known.current = { from, market: got.market, candles }
        setData({ candles, market: got.market, at: Date.now() })
        setFailed(false)
      } catch {
        if (!dead) setFailed(true)
      } finally {
        busy.current = false
      }
    }
    void load()
    const a = window.setInterval(() => void load(), REFRESH_MS)
    const b = window.setInterval(() => setNow(Date.now()), 5_000)
    const back = () => {
      if (document.hidden) return
      setNow(Date.now())
      void load()
    }
    document.addEventListener('visibilitychange', back)
    return () => {
      dead = true
      window.clearInterval(a)
      window.clearInterval(b)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
  const view = useMemo(() => (data ? gamaView(data.candles, Math.max(now, data.at)) : null), [data, now])
  return { view, data, failed, now }
}

export type GamaState = ReturnType<typeof useGama>
