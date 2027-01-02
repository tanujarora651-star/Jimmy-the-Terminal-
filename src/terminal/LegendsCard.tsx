import { useState } from 'react'
import results from '../core/legendResults.json'
import { PARTS, sumUp, type LegendState } from '../core/legends'
import type { OverlayModel } from '../core/overlays'
import { when } from '../core/steps'
import { resultTone, tone } from './CallCard'
import { LEGEND_NAME } from './useLegends'

const MUTED = 'text-[#8A94A6]'
const card = 'rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs'
const signedR = (r: number) => `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}R`
const usd = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 })
const day = (t: number) => when(t).split(',')[0]
type Id = keyof typeof results
const FROM: Record<Id, [string, string]> = {
  steady: [LEGEND_NAME.steady, 'Turtle System 1, only with the 200-day trend, half banked at +1R'],
  turtle20trend: ['Turtles, 20 days, with the trend', 'The same without banking half'],
  turtle55trend: ['Turtles, 55 days, with the trend', 'Turtle System 2, only with the 200-day trend'],
  turtle55half: ['Turtles, 55 days, trend and half', 'The same, half banked at +1R'],
  turtle20: [LEGEND_NAME.turtle20, 'Richard Dennis’s Turtle traders, System 1'],
  turtle55: [LEGEND_NAME.turtle55, 'Richard Dennis’s Turtle traders, System 2'],
  ensemble: [LEGEND_NAME.ensemble, 'Donchian channels, published by Zarattini, Pagani and Barbon'],
  ma200: ['200-day average', 'Paul Tudor Jones’s rule'],
  tsmom: ['12-month momentum', 'Moskowitz, Ooi and Pedersen'],
  grail: ['Holy Grail', 'Linda Raschke'],
  rsi2: ['RSI(2)', 'Larry Connors'],
}

/** What the three strategies add to the Bitcoin chart: entries and exits of open trades, and the prices of waiting orders. */
export function legendLines(states: LegendState[]): NonNullable<OverlayModel['plans']> {
  const out = new Map<string, NonNullable<OverlayModel['plans']>[number]>()
  const add = (side: number, price: number, text: string) => {
    const key = `${side}${price}`
    const old = out.get(key)
    out.set(key, { side: side > 0 ? 'bull' : 'bear', top: price, bottom: price, time: 0, open: true, label: old ? `${old.label} + ${text}` : text })
  }
  for (const s of states) {
    const name = s.id === 'steady' ? 'Best setup' : s.id === 'turtle20' ? 'Turtle 20' : s.id === 'turtle55' ? 'Turtle 55' : 'Ensemble'
    const t = sumUp(s)
    if (t) {
      add(t.side, t.entry, `${name} ${t.side > 0 ? 'LONG' : 'SHORT'} from ${usd(t.entry)}`)
      add(-t.side, t.side > 0 ? t.exits[1] : t.exits[0], `${name} ${t.n > 1 ? 'first exit' : 'exit'}${s.id === 'ensemble' ? ' if a day closes below' : ''} ${usd(t.side > 0 ? t.exits[1] : t.exits[0])}`)
    }
    for (const x of s.open) if (x.target) add(x.side, x.target, `${name} bank half ${usd(x.target)}`)
    for (const o of s.orders) add(o.side, o.price, `${name} ${o.side > 0 ? 'BUY above' : 'SELL below'} ${usd(o.price)}`)
  }
  return [...out.values()]
}

/** What is followed: the one setup, the four strategies that passed, or those and the short-term trades: the 1-hour breakout and every PRIME plan. */
export type Follow = 'one' | 'four' | 'every'

export function LegendsCard({ states: every, error, few, follow, onFollow, drawn, onDraw }: { follow: Follow; onFollow: (follow: Follow) => void; states: LegendState[] | null; error: string; few: boolean; drawn: boolean; onDraw: (on: boolean) => void }) {
  const [past, setPast] = useState(false)
  const all = follow !== 'one'
  const states = every?.filter((s) => all || s.id === 'steady')
  const closed = (states ?? []).flatMap((s) => s.closed.map((t) => ({ ...t, id: s.id }))).filter((t) => t.closed! > Date.now() - 180 * 86_400_000).sort((a, b) => b.closed! - a.closed!)
  return (
    <section data-legends={states ? 'ready' : ''} className={card}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Top trader strategies · BTC</h3>
        <span className="rounded-md bg-[#FFB800]/15 px-2 py-1 text-[10px] font-semibold text-[#FFB800]">PAPER ONLY</span>
      </div>
      <p className={`mt-1 ${MUTED}`}>{all ? 'Four trend rules on daily candles that passed their Bitcoin test. Together they open something about once a week, mostly the ensemble. Three of them lose more often than they win.' : `One setup to follow: about ${Math.round(results.steady.perYear)} trades a year, ${Math.round(results.steady.won * 100)}% won in the test. Weeks can pass without a trade.`}</p>
      <div className="mt-2 grid grid-cols-3 gap-1">{([['one', 'Best setup'], ['four', 'All four'], ['every', 'Plus scalps']] as const).map(([v, name]) => <button key={name} data-follow={v} aria-pressed={follow === v} onClick={() => onFollow(v)} className={`h-10 rounded-xl font-semibold ${follow === v ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#101826] text-[#8A94A6]'}`}>{name}</button>)}</div>
      <p className={`mt-1 text-[11px] ${MUTED}`}>{follow === 'every' ? 'You get alerts for these four, the 1-hour breakout and all 15-minute PRIME plans. The short-term ones failed their tests.' : all ? 'You get alerts for these four. PRIME plans stay in their list without alerts.' : 'Only this setup sends you alerts. PRIME plans stay in their list without alerts.'}</p>
      {error && !states ? <p className="mt-2 text-[#FFB800]">{error}</p> : few ? <p className="mt-2 text-[#FFB800]">These need 500 daily candles without a gap. This price source gave fewer.</p> : !states ? <p className={`mt-2 ${MUTED}`}>Reading daily candles…</p> : null}
      <div className="mt-2 space-y-1">
        {states?.map((s) => {
          const t = sumUp(s)
          const r = results[s.id]
          const side = t ? (t.side > 0 ? 'LONG' : 'SHORT') : 'WAIT'
          return (
            <div key={s.id} data-legend-row={s.id} data-state={side} className="rounded-xl bg-[#101826] px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{FROM[s.id][0]}</span>
                <span className={`font-semibold ${t ? tone(t.side > 0 ? 'LONG' : 'SHORT') : MUTED}`}>{t ? `${side}${s.id === 'ensemble' ? ` · ${t.n} of ${PARTS.length}` : ''}` : 'WAITING'}</span>
              </div>
              {t ? (
                <>
                  <div className="num mt-1 flex justify-between gap-2"><span>{t.n > 1 ? 'Average entry' : 'Entry'} {usd(t.entry)}</span><span className={resultTone(t.r)}>{signedR(t.r)}</span></div>
                  <div className="num mt-0.5">{s.id === 'ensemble' ? `Exits after a daily close below ${t.exits[0] === t.exits[1] ? usd(t.exits[0]) : `${usd(t.exits[1])} (first) to ${usd(t.exits[0])} (last)`}` : `Exit if price reaches ${usd(t.exits[0])}`}</div>
                  <div className={`mt-0.5 ${MUTED}`}>Open since {day(t.since)}. {s.id === 'steady' ? (s.open[0]!.target ? `Bank half at ${usd(s.open[0]!.target)}. ` : 'Half was banked at +1R. ') : ''}The exit follows the price.</div>
                  {s.id === 'steady' ? <div className="mt-0.5">To risk 0.5%, the position is {((0.5 * s.open[0]!.entry) / Math.abs(s.open[0]!.entry - s.open[0]!.stop)).toFixed(1)}% of your capital.</div> : null}
                </>
              ) : s.orders.length ? (
                <div className="num mt-1 flex flex-wrap gap-x-4">{s.orders.map((o) => <span key={o.side} className={o.side > 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{o.side > 0 ? 'BUY above' : 'SELL below'} {usd(o.price)}</span>)}</div>
              ) : <div className={`mt-1 ${MUTED}`}>{s.id === 'ensemble' ? 'Buys when a day closes at a new high of 5 to 360 days.' : 'A trade closed today. New orders start tomorrow.'}</div>}
              {!t && s.id === 'steady' && s.orders.length ? <div className={`mt-0.5 ${MUTED}`}>Bitcoin is {s.orders[0]!.side > 0 ? 'above' : 'below'} its 200-day average, so only {s.orders[0]!.side > 0 ? 'buys' : 'sells'} are taken.</div> : null}
              <div className={`mt-1 text-[11px] ${MUTED}`}>Test since 2015: {Math.round(r.won * 100)}% won, average {signedR(r.avg)}. Since 2023: {signedR(r.recent.avg)}. Up to {r.losingRun} losses in a row.</div>
            </div>
          )
        })}
      </div>
      {states ? (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button data-legend-draw={drawn ? 'on' : 'off'} aria-pressed={drawn} onClick={() => onDraw(!drawn)} className={`h-10 rounded-xl ${drawn ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#171E2B]'}`}>{drawn ? 'Shown on chart' : 'Show on chart'}</button>
          <button data-legend-past="1" aria-expanded={past} onClick={() => setPast((v) => !v)} className="h-10 rounded-xl bg-[#171E2B]">{past ? 'Hide' : 'Show'} {closed.length} closed, 6 months</button>
        </div>
      ) : null}
      {past ? (
        <div className="mt-2 max-h-72 space-y-1 overflow-y-auto">
          {closed.map((t) => (
            <div key={`${t.id}${t.part}${t.opened}`} className="num flex justify-between gap-2 rounded-xl bg-[#101826] px-3 py-2">
              <span><span className={tone(t.side > 0 ? 'LONG' : 'SHORT')}>{t.side > 0 ? 'LONG' : 'SHORT'}</span> {usd(t.entry)} to {usd(t.out)}<span className={`block text-[11px] ${MUTED}`}>{FROM[t.id][0]}{t.part ? `, ${t.part}-day part` : ''} · {day(t.opened)} to {day(t.closed!)}</span></span>
              <span className={resultTone(t.r)}>{signedR(t.r)}</span>
            </div>
          ))}
        </div>
      ) : null}
      <p className={`mt-2 text-[11px] ${MUTED}`}>R is the amount at risk. Live results leave out funding. The people named have no link with Jimmy. Past results, not a promise.</p>
    </section>
  )
}

export function LegendResults() {
  return (
    <section data-legend-results="1" className={card}>
      <h3 className="text-sm font-semibold">Top trader strategies on BTC</h3>
      <p className={`mt-1 ${MUTED}`}>Seven published strategies with their own settings, and four variants made here with fewer trades. Daily candles from 2015 to 2026, after costs. Pass marks were written down first. {Object.values(results).filter((r) => r.passed).length} of {Object.keys(results).length} passed.</p>
      <div className="mt-2 space-y-1">
        {(Object.keys(FROM) as Id[]).map((id) => {
          const r = results[id]
          return (
            <div key={id} className="rounded-xl bg-[#101826] px-3 py-2">
              <div className="flex justify-between gap-2"><span className="font-semibold">{FROM[id][0]}</span><span className="flex gap-3"><span className={`num font-semibold ${resultTone(r.avg)}`}>{signedR(r.avg)}</span><span className={r.passed ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{r.passed ? 'Passed' : 'Failed'}</span></span></div>
              <div className={`mt-0.5 text-[11px] ${MUTED}`}>{FROM[id][1]} · {r.trades} trades · {Math.round(r.won * 100)}% won · 95% range {signedR(r.low)} to {signedR(r.high)}</div>
            </div>
          )
        })}
      </div>
      <p className={`mt-2 text-[11px] ${MUTED}`}>Bitcoin rose about 175 times in these years, and most of the profit came from buys. Results have been weaker since 2023. Chosen with hindsight, so follow them on paper.</p>
    </section>
  )
}
