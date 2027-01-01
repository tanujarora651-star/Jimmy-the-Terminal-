import { useMemo, useState } from 'react'
import type { Day } from '../core/legends'
import { trendMeter } from '../core/trend'

const MUTED = 'text-[#8A94A6]'
const COLOR = { UP: '#00F5A0', MIXED: '#FFB800', DOWN: '#FF3B6B' }
const DAY = 86_400_000

/** How many of the 30 tested daily rules hold Bitcoin now. It changes once a day and sends no alert, because it is no signal. */
export function TrendCard({ days, now }: { days: Day[] | null; now: number }) {
  const [list, setList] = useState(false)
  const today = Math.floor(now / DAY) * DAY
  // The candles are read again every minute, but the closed ones only change with the day.
  const key = days ? `${days[0]?.time}:${days.length}:${days.at(-2)?.close}:${days.at(-1)?.time}` : ''
  const m = useMemo(() => (days ? trendMeter(days, today) : null), [key, today])
  if (!m) return null
  const color = COLOR[m.word]
  const before = m.past.at(-8)!
  return (
    <section data-trend={m.word} data-trend-on={m.on.length} className="rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">BTC trend meter</h3>
        <span className="text-sm font-semibold" style={{ color }}>{m.word}</span>
      </div>
      <p className="num mt-1"><span className="text-base font-semibold">{m.on.length} of {m.total}</span> <span className={MUTED}>daily trend rules hold BTC · {before} a week ago</span></p>
      <div aria-hidden className="mt-2 flex gap-0.5">{Array.from({ length: m.total }, (_, i) => <span key={i} className="h-2 flex-1 rounded-sm" style={{ background: i < m.on.length ? color : 'rgba(255,255,255,0.1)' }} />)}</div>
      <div className={`mt-3 text-[11px] ${MUTED}`}>Last 30 days</div>
      <div role="img" aria-label={`Rules holding BTC on each of the last 30 days: ${m.past.join(', ')}`} className="mt-1 flex h-10 items-end gap-0.5">{m.past.map((v, i) => <span key={i} className="flex-1 rounded-t-sm" style={{ height: `${Math.max(4, (v / m.total) * 100)}%`, background: v >= 20 ? COLOR.UP : v <= 10 ? COLOR.DOWN : COLOR.MIXED, opacity: i === m.past.length - 1 ? 1 : 0.5 }} />)}</div>
      <p className={`mt-2 text-[11px] ${MUTED}`}>A picture of the trend, not a signal to trade. Since 2021 BTC was higher 30 days later after 52% of UP days, and also after 52% of DOWN days. Updates once a day, at 00:00 UTC.</p>
      <button data-trend-list={list ? 'open' : ''} aria-expanded={list} className="mt-2 h-10 w-full rounded-xl bg-[#171E2B] font-semibold" onClick={() => setList((v) => !v)}>{list ? 'Hide the rules' : 'Show the rules'}</button>
      {list ? <div className="mt-2 grid grid-cols-2 gap-2">{([['Holding BTC', m.on, '#00F5A0'], ['Out of BTC', m.off, '#8A94A6']] as const).map(([name, rules, c]) => <div key={name}><div className="font-semibold" style={{ color: c }}>{name}</div><ul className="mt-1 space-y-0.5 text-[11px] text-[#C5CCD8]">{rules.length ? rules.map((r) => <li key={r}>{r}</li>) : <li>None</li>}</ul></div>)}</div> : null}
    </section>
  )
}
