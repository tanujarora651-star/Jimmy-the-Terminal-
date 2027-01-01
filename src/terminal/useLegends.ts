import { useEffect, useMemo, useRef, useState } from 'react'
import { legends, type Day, type LegendState } from '../core/legends'
import { fetchHistoricalKlines } from '../lib/market'

type MarketKind = Parameters<typeof fetchHistoricalKlines>[2]

const DAY = 86_400_000
export const LEGEND_NAME: Record<LegendState['id'], string> = { steady: 'Best setup: Turtles with the trend', turtle20: 'Turtles, 20 days', turtle55: 'Turtles, 55 days', ensemble: 'Trend ensemble' }

/** The published trend strategies on Bitcoin's daily candles. `say` is called when a trade opens or closes while the app is open. */
export function useLegends(kind: MarketKind | null, price: number | undefined, all: boolean, say: (title: string, text: string, id: string) => void) {
  const [got, setGot] = useState<{ kind: MarketKind; days: Day[] } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!kind) return
    let off = false
    const read = async () => {
      try {
        const { candles } = await fetchHistoricalKlines('BTCUSDT', '1d', kind, 1000, 'BTC')
        if (!off) { setGot({ kind, days: candles }); setError('') }
      } catch {
        if (!off) setError('Daily Bitcoin candles could not be read. Trying again in a minute.')
      }
    }
    void read()
    const timer = window.setInterval(() => void read(), 60_000)
    return () => { off = true; window.clearInterval(timer) }
  }, [kind])
  const days = got && got.kind === kind ? got.days : null
  // The live price only completes the candle of today. An old candle is never changed.
  const states = useMemo(() => {
    const last = days?.at(-1)
    if (!days || !last) return null
    if (!price || Math.floor(Date.now() / DAY) * DAY !== last.time) return legends(days)
    return legends([...days.slice(0, -1), { ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price) }])
  }, [days, price])

  const before = useRef<{ kind: MarketKind; keys: Set<string> } | null>(null)
  useEffect(() => {
    if (!states || !kind) return
    // Everything is remembered, also what is not followed, so that a later change of mind does not announce old trades.
    const seen = states.flatMap((s) => [...[...s.open, ...s.closed].filter((t) => t.half).map((t) => ({ s, t, key: `${s.id}:${t.part ?? ''}:${t.opened}:half` })), ...s.open.map((t) => ({ s, t, key: `${s.id}:${t.part ?? ''}:${t.opened}` })), ...s.closed.map((t) => ({ s, t, key: `${s.id}:${t.part ?? ''}:${t.opened}:closed` }))])
    const old = before.current
    before.current = { kind, keys: new Set([...(old?.kind === kind ? old.keys : []), ...seen.map((x) => x.key)]) }
    if (!old || old.kind !== kind) return
    // Several parts of the ensemble can change at the same open. They are told as one.
    const told = new Set<string>()
    for (const { s, t, key } of seen) {
      if (!all && s.id !== 'steady') continue
      const half = key.endsWith(':half')
      const word = `${s.id}:${t.side}:${t.closed == null}:${half}`
      if (old.keys.has(key) || told.has(word)) continue
      told.add(word)
      const side = t.side > 0 ? 'LONG' : 'SHORT'
      const n = (x: number) => Math.round(x).toLocaleString('en-US')
      if (half) say(`Top trader BTC ${side}: bank half (paper)`, `${LEGEND_NAME[s.id]}: +1R reached. From tomorrow the stop of the rest is ${n(t.entry)}. Paper only.`, key)
      else if (t.closed == null) say(s.id === 'steady' ? `BTC setup confirmed: ${side} active (paper)` : `Top trader BTC ${side} (paper)`, `${LEGEND_NAME[s.id]}: entry ${n(t.entry)}, exit now at ${n(s.open.find((o) => o.opened === t.opened && o.part === t.part)!.exit)}. Paper only.`, key)
      else say(s.id === 'steady' ? `BTC setup: ${side} closed (paper)` : `Top trader BTC ${side} closed (paper)`, `${LEGEND_NAME[s.id]}: ${t.r >= 0 ? '+' : '−'}${Math.abs(t.r).toFixed(2)}R. Paper only.`, key)
    }
  }, [states])
  return { days, states, error, few: Boolean(days && !states) }
}
