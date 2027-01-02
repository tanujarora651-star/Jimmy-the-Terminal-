import { useEffect, useMemo, useRef, useState } from 'react'
import type { Candle } from '../core/events'
import { HOUR, scalp } from '../core/scalp'
import { fetchHistoricalKlines } from '../lib/market'

type MarketKind = Parameters<typeof fetchHistoricalKlines>[2]

/** The 1-hour rule on Bitcoin. `say` is called when a trade opens or closes while the app is open. */
export function useScalp(kind: MarketKind | null, price: number | undefined, now: number, say: (title: string, text: string, id: string) => void) {
  const [got, setGot] = useState<{ kind: MarketKind; hours: Candle[] } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!kind) return
    let off = false
    const read = async () => {
      try {
        const { candles } = await fetchHistoricalKlines('BTCUSDT', '1h', kind, 900, 'BTC')
        if (!off) { setGot({ kind, hours: candles }); setError('') }
      } catch {
        if (!off) setError('Hourly Bitcoin candles could not be read. Trying again in a minute.')
      }
    }
    void read()
    const timer = window.setInterval(() => void read(), 60_000)
    return () => { off = true; window.clearInterval(timer) }
  }, [kind])
  const hours = got && got.kind === kind ? got.hours : null
  // The newest candle counts as closed only when it was read after its hour ended, so a close is never guessed.
  const state = useMemo(() => {
    const last = hours?.at(-1)
    if (!hours || !last) return null
    const forming = price ? [...hours.slice(0, -1), { ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price) }] : hours
    return scalp(forming, last.time + 1)
  }, [hours, price])
  const late = Boolean(hours?.length && now - hours.at(-1)!.time > HOUR + 180_000)

  const before = useRef<{ kind: MarketKind; keys: Set<string> } | null>(null)
  useEffect(() => {
    if (!state || !kind) return
    const seen = [...(state.open ? [state.open] : []), ...state.closed.slice(-20)].map((t) => ({ t, key: `scalp:${t.opened}${t.closed ? ':closed' : ''}` }))
    const old = before.current
    before.current = { kind, keys: new Set([...(old?.kind === kind ? old.keys : []), ...seen.map((x) => x.key)]) }
    if (!old || old.kind !== kind) return
    const n = (x: number) => Math.round(x).toLocaleString('en-US')
    for (const { t, key } of seen) {
      if (old.keys.has(key)) continue
      if (t.closed == null) say('Short-term BTC LONG (paper)', `1-hour breakout: entry ${n(t.entry)}, exit if an hour closes below ${n(t.stop)}. It failed its test. Paper only.`, key)
      else say('Short-term BTC LONG closed (paper)', `1-hour breakout: ${t.r >= 0 ? '+' : '−'}${Math.abs(t.r).toFixed(2)}R. Paper only.`, key)
    }
  }, [state])
  return { state, error: error || (late ? 'Hourly candles are late.' : ''), few: Boolean(hours && !state) }
}
