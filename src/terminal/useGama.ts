import { useEffect, useMemo, useRef, useState } from 'react'
import { DAY, gamaView, yearStart, type Bar } from '../core/gama'
import { loadCandlesSince, type Timeframe } from '../venues/fetch'

type Market = 'PERP' | 'SPOT'
type Part = 'days' | 'hours' | 'm5'
interface Series { from: number; market: Market; bars: Bar[]; at: number }

/** What is read, from when, and how often it is read again. The days begin before the last halving trade did. */
const PARTS: Record<Part, { tf: Timeframe; from: (now: number) => number; every: number }> = {
  days: { tf: '1d', from: () => Date.UTC(2022, 0, 1), every: 30_000 },
  hours: { tf: '1h', from: yearStart, every: 30_000 },
  m5: { tf: '5m', from: (now) => Math.floor(now / DAY) * DAY - 12 * DAY, every: 10_000 },
}
const KEYS = Object.keys(PARTS) as Part[]

/** Reads the candles of the strategies once, then only the newest ones. */
export function useGama() {
  const [data, setData] = useState<Partial<Record<Part, Series>>>({})
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const known = useRef<Partial<Record<Part, Series>>>({})
  useEffect(() => {
    let dead = false
    const busy = new Set<Part>()
    const bad = new Set<Part>()
    const load = async (key: Part) => {
      const part = PARTS[key]
      const old = known.current[key]
      if (busy.has(key) || document.hidden || (old && Date.now() - old.at < part.every - 1_000)) return
      busy.add(key)
      try {
        const from = part.from(Date.now())
        // The 5-minute candles may begin earlier than needed, the year of the bot may not.
        const use = old && (key === 'm5' || old.from === from) ? old : null
        let got = await loadCandlesSince('BTC', part.tf, use?.bars.at(-3)?.time ?? from)
        // Futures and spot prices differ a little, so they are never mixed.
        const same = use && use.market === got.market
        if (use && !same) got = await loadCandlesSince('BTC', part.tf, from)
        if (dead) return
        const bars = same ? [...use.bars.filter((c) => c.time < got.candles[0]!.time), ...got.candles] : got.candles
        known.current = { ...known.current, [key]: { from: same ? use.from : from, market: got.market, bars, at: Date.now() } }
        setData(known.current)
        bad.delete(key)
      } catch {
        bad.add(key)
      } finally {
        busy.delete(key)
        if (!dead) setFailed(bad.size > 0)
      }
    }
    const all = () => KEYS.forEach((key) => void load(key))
    all()
    const a = window.setInterval(all, 10_000)
    const b = window.setInterval(() => setNow(Date.now()), 5_000)
    const back = () => {
      if (document.hidden) return
      setNow(Date.now())
      all()
    }
    document.addEventListener('visibilitychange', back)
    return () => {
      dead = true
      window.clearInterval(a)
      window.clearInterval(b)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
  const { days, hours, m5 } = data
  const at = Math.max(now, m5?.at ?? 0)
  const view = useMemo(() => (days && m5 ? gamaView({ days: days.bars, hours: hours?.bars ?? [], m5: m5.bars }, at) : null), [days, hours, m5, at])
  const spot = [days, hours, m5].some((s) => s?.market === 'SPOT')
  return { view, spot, at: m5?.at ?? null, failed, now: at }
}

export type GamaState = ReturnType<typeof useGama>
