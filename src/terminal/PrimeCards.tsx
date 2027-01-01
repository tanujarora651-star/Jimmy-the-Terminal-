import { useState, type ReactNode } from 'react'
import { govern, liquidationPrice } from '../core/governor'
import { closedTrades, dollars as cash, riskState, type Book, type Entry } from '../core/prime/journal'
import { decide, inShow, isOpen, mainPlan, type Evidence, type PlanView, type PrimeView, type Show } from '../core/prime/live'
import type { LiquidityRow } from '../core/prime/liquidity'
import RESULTS from '../core/prime/results.json'
import V4 from '../core/prime/results-v4.json'
import { FAMILY, FIXED, REASONS, netReward, type Costs, type Stage, type Trigger } from '../core/prime/rules'
import { openR, resultR } from '../core/prime/trade'
import { when } from '../core/steps'
import { formatPrice } from '../venues/tfguard'
import { dollars, resultTone, tone } from './CallCard'

const MUTED = 'text-[#8A94A6]'
const card = 'rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs'
const sideOf = (side: number) => (side > 0 ? 'LONG' as const : 'SHORT' as const)
const buySell = (side: number) => (side > 0 ? 'BUY' : 'SELL')
const signedR = (r: number) => `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}R`
export const PASSED: string[] = [...RESULTS.passed, ...V4.passed]
/** v4 was tested after the others, so its count includes them. */
const TRIES = V4.hypotheses

export const STAGE: Record<Stage, string> = {
  CREATED: 'New', WATCHING: 'Waiting for the zone', TAPPED: 'In the zone, not confirmed', CONFIRMED: 'Confirmed', ACTIVE: 'Paper trade open', TP1: 'Target 1 reached', TP2: 'Target 2 reached',
  STOP: 'Stopped', TIMEOUT: 'Closed after 48 hours', INVALIDATED: 'Cancelled', EXPIRED: 'Expired', MISSED: 'Missed',
}

const left = (until: number, now: number) => {
  const m = Math.max(0, Math.round((until - now) / 60_000))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

export function TriggerPick({ trigger, onPick }: { trigger: Trigger; onPick: (t: Trigger) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {([['safe', 'Safer confirmation'], ['early', 'Early trigger']] as const).map(([id, name]) => (
        <button key={id} data-trigger={id} aria-pressed={trigger === id} onClick={() => onPick(id)} className={`h-10 rounded-xl text-xs font-semibold ${trigger === id ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#101826] text-[#8A94A6]'}`}>{name}</button>
      ))}
    </div>
  )
}

/** Which set of rules to look at. Both keep running on paper whichever is shown. */
export function MethodPick({ method, onPick }: { method: Show; onPick: (m: Show) => void }) {
  return (
    <section data-method={method} className={card}>
      <div className="grid grid-cols-3 gap-2">
        {([['all', 'All rules'], ['fib', 'Fib retest'], ['first', 'First rules']] as const).map(([id, name]) => (
          <button key={id} data-method-pick={id} aria-pressed={method === id} onClick={() => onPick(id)} className={`h-10 rounded-xl text-xs font-semibold ${method === id ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#101826] text-[#8A94A6]'}`}>{name}</button>
        ))}
      </div>
      <p className={`mt-2 text-[11px] ${MUTED}`}>{method === 'all' ? 'Every plan and trade of both sets of rules, with the early and the safer entry. Tap one below to draw it on the chart.' : method === 'fib'
        ? 'Side from the last 4H break, then the 0.5–0.618 zone of the 1H or 4H swing, then a closed 15m candle. Our own reading of a public Trading Junction live stream. Not its terminal, whose logic is private.'
        : 'Trend, breakout, sweep and Black Box rules. Jimmy’s own.'}</p>
    </section>
  )
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="mt-2 space-y-1 border-t border-white/10 pt-2 text-xs">
      {rows.map(([name, value]) => (
        <div key={name} className="flex justify-between gap-3">
          <dt className={MUTED}>{name}</dt>
          <dd className="num text-right">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const STEPS = ['Zone', 'Tap', 'Close', 'Target 1', 'Target 2'] as const
const reached = (p: PlanView) => (p.stage === 'TP2' ? 5 : p.stage === 'TP1' ? 4 : p.signal ? 3 : p.stage === 'TAPPED' ? 2 : 1)

/** The one answer for this market, in the layout of the terminal's own call card. */
export function PrimeCard({ sym, view, trigger, paused, now, replay, mark }: { sym: string; view: PrimeView | null; trigger: Trigger; paused: string; now: number; replay: boolean; mark?: number }) {
  const d = decide(view, trigger, PASSED, paused)
  const p = view?.feed.ok && d.side ? mainPlan(view, trigger) : null
  const price = (n: number) => formatPrice(sym, n)
  const on = d.paper === 'LONG' || d.paper === 'SHORT'
  const head = on ? d.paper : p ? `WAITING TO ${buySell(d.side)}` : view?.feed.ok ? 'WAITING FOR A SETUP' : 'NO TRADE'
  const color = d.paper === 'LONG' || d.paper === 'SHORT' ? tone(d.paper) : p ? 'text-[#FFB800]' : MUTED
  const level = p?.signal ? { entry: p.trade?.entry ?? p.signal.ref, ...p.signal } : p?.draft
  const rows: [string, string][] = p && level ? [
    ['Zone', `${price(p.idea.bottom)}–${price(p.idea.top)}`],
    ...(p.signal ? [[`Entry, ${when(p.trade?.opened ?? p.signal.decided)}`, price(level.entry)]] : [[p.needs ? `Needs a 15m close ${p.idea.side > 0 ? 'above' : 'below'}` : 'First price has to reach', price(p.needs ?? (p.idea.side > 0 ? p.idea.top : p.idea.bottom))]]) as [string, string][],
    [p.signal ? 'Stop' : 'Stop, if confirmed now', price(p.trade?.stop ?? level.stop)],
    [p.stage === 'TP1' ? 'Target 1 (half), done' : 'Target 1 (half)', price(level.tp1)],
    ['Target 2 (rest)', price(level.tp2)],
    ...(p.draft ? [['Reward for 1 risked, after costs', p.draft.net.toFixed(2)]] : []) as [string, string][],
    ...(p.expires ? [[p.stage === 'TAPPED' ? 'Confirmation runs out in' : 'Plan runs out in', left(p.expires, now)]] : []) as [string, string][],
  ] : []
  const open = p && isOpen(p) ? openR(p.trade!, replay || !mark ? view!.price : mark) : null
  return (
    <section data-prime-call="1" data-word={d.word} data-paper={d.paper} className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <p className={`text-[11px] ${MUTED}`}>{sym}{p ? ` · ${FAMILY[p.idea.family]}` : ''} · {trigger === 'safe' ? 'safer' : 'early'} · paper only</p>
      <h2 className={`mt-1 text-2xl font-bold ${color}`}>{view ? head : 'LOADING…'}</h2>
      <p className="mt-1 text-xs text-[#C5CCD8]">{!view ? 'Reading about 60 days of candles.' : on ? `Paper trade activated ${when(p!.trade?.opened ?? p!.signal!.decided)}.` : p ? `${p.stage === 'TAPPED' ? 'Price is in the zone. It activates on the confirming 15m close.' : 'Price has to come back to the zone first.'}` : d.reasons[0]?.text}</p>
      {view && !PASSED.length ? <p data-unproven="1" className="mt-1 text-[11px] text-[#FFB800]">Practice only. None of the {TRIES} PRIME rules passed its tests, so this is not a call to use real money.</p> : null}
      {p && view ? (
        <>
          <div data-paper-plan="1" className="mt-3 flex items-center gap-2 rounded-xl bg-[#101826] px-3 py-2 text-xs">
            <span className={MUTED}>Paper test</span>
            <span className={`font-semibold ${tone(sideOf(p.idea.side))}`}>{d.paper === 'WATCH' ? `WATCH ${buySell(p.idea.side)}` : d.paper}</span>
            <span className={`ml-auto text-right text-[11px] ${MUTED}`}>{STAGE[p.stage]}</span>
            {open != null ? <span className={`num font-semibold ${resultTone(open)}`}>{signedR(open)}</span> : null}
          </div>
          <ol className="mt-2 grid grid-cols-5 gap-1" aria-label="Progress of the plan">
            {STEPS.map((name, i) => (
              <li key={name} className="text-center text-[10px]">
                <span className={`block h-1 rounded-full ${i < reached(p) ? 'bg-[#00D9FF]' : 'bg-[#171E2B]'}`} />
                <span className={`mt-1 block ${i < reached(p) ? 'text-[#F3F6FA]' : MUTED}`}>{name}</span>
              </li>
            ))}
          </ol>
          <Rows rows={rows} />
        </>
      ) : null}
      {d.reasons.length ? (
        <div className="mt-2 flex flex-wrap gap-1" data-reasons="1">
          {d.reasons.map((r) => <span key={r.code} title={r.text} className={`rounded-md bg-[#FFB800]/12 px-1.5 py-0.5 text-[10px] font-semibold text-[#FFB800]`}>{r.code}</span>)}
        </div>
      ) : null}
    </section>
  )
}

function List({ title, items, good }: { title: string; items: Evidence[]; good: boolean }) {
  return (
    <div>
      <h4 className={`text-[11px] font-semibold ${good ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}>{title}</h4>
      {items.length ? items.map((e) => <p key={e.code + e.text} className="mt-1 text-[#C5CCD8]">{e.text}</p>) : <p className={`mt-1 ${MUTED}`}>Nothing</p>}
    </div>
  )
}

export function EvidenceCard({ view, trigger }: { view: PrimeView | null; trigger: Trigger }) {
  const p = view ? mainPlan(view, trigger) : null
  if (!view || !p) return null
  return (
    <section data-evidence="1" className={card}>
      <h3 className="text-sm font-semibold">Why, and why not</h3>
      <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <List title="For" items={p.for} good />
        <List title="Against" items={p.against} good={false} />
      </div>
      <p className={`mt-2 text-[11px] ${MUTED}`}>As it stood {p.signal ? `at the confirmation, ${when(p.signal.decided)}` : `on ${when(view.asOf)}, from closed candles`}. Session now: {view.session}.</p>
    </section>
  )
}

export function PlansCard({ sym, view, trigger, now, main, onPick }: { sym: string; view: PrimeView | null; trigger: Trigger | 'both'; now: number; main: PlanView | null; onPick?: (p: PlanView) => void }) {
  const [ended, setEnded] = useState(false)
  const mine = (p: PlanView) => trigger === 'both' || p.trigger === trigger
  const live = [...(view?.ended.filter((p) => mine(p) && isOpen(p)) ?? []), ...(view?.plans.filter(mine) ?? [])]
  const past = view?.ended.filter((p) => mine(p) && !isOpen(p) && p.log.at(-1)!.time >= view.asOf - 14 * 86_400_000) ?? []
  const shown = ended ? past.slice(0, 25) : live
  const price = (n: number) => formatPrice(sym, n)
  return (
    <section data-plans="1" className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <h2 className="text-sm font-semibold">All plans</h2>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {([[false, 'Open and waiting', live.length], [true, 'Ended, last 14 days', past.length]] as const).map(([id, name, count]) => (
          <button key={name} data-ended={id ? '1' : '0'} aria-pressed={ended === id} onClick={() => setEnded(id)} className={`rounded-xl px-3 py-2 text-left ${ended === id ? 'bg-[#171E2B] ring-1 ring-white/20' : 'bg-[#101826]'}`}>
            <span className={`block text-[11px] ${MUTED}`}>{name}</span>
            <span className="num text-lg font-bold">{count}</span>
          </button>
        ))}
      </div>
      {ended ? <p className="mt-2 text-[11px] text-[#FFB800]">Replayed from past prices. Only the journal holds plans this device saw in advance.</p> : null}
      <div className="mt-2 space-y-1">
        {shown.map((p) => (
          <div key={p.key} data-plan={p.key} onClick={!ended && onPick ? () => onPick(p) : undefined} className={`rounded-xl bg-[#101826] px-3 py-2 text-xs ${!ended && onPick ? 'cursor-pointer' : ''} ${p === main ? 'ring-1 ring-white/20' : ''}`}>
            <div className="flex items-center gap-2">
              <span className={`font-semibold ${tone(sideOf(p.idea.side))}`}>{buySell(p.idea.side)}</span>
              <span className={`text-[11px] ${MUTED}`}>{FAMILY[p.idea.family]}{trigger === 'both' ? `, ${p.trigger === 'safe' ? 'safer' : 'early'}` : ''}</span>
              <span className={`num ml-auto font-semibold ${p.trade && p.stage !== 'MISSED' ? resultTone(resultR(p.trade)) : MUTED}`}>{p.trade && p.trade.closed != null && p.stage !== 'MISSED' ? signedR(resultR(p.trade)) : ''}</span>
            </div>
            <div className={`num mt-1 flex justify-between gap-2 text-[11px] ${MUTED}`}>
              <span>{price(p.idea.bottom)}–{price(p.idea.top)}</span>
              <span>{p.expires ? `${left(p.expires, now)} left` : when(p.log.at(-1)!.time)}</span>
            </div>
            <div className={`mt-0.5 text-[11px] ${MUTED}`}>{STAGE[p.stage]}{p.reason ? `: ${REASONS[p.reason].toLowerCase()}` : ''}</div>
          </div>
        ))}
        {!shown.length ? <p className={`py-2 text-xs ${MUTED}`}>{view ? 'None right now.' : 'Loading…'}</p> : null}
      </div>
    </section>
  )
}

const KIND_TONE: Record<LiquidityRow['kind'], string> = { 'REAL LIQUIDATION': 'bg-[#00F5A0]/15 text-[#00F5A0]', 'ORDER BOOK': 'bg-[#00D9FF]/12 text-[#00D9FF]', 'CHART LEVEL': 'bg-white/8 text-[#C5CCD8]', MODEL: 'bg-[#FFB800]/12 text-[#FFB800]' }
const KIND_NAME: Record<LiquidityRow['kind'], string> = { 'REAL LIQUIDATION': 'REAL', 'ORDER BOOK': 'REAL ORDER BOOK', 'CHART LEVEL': 'ESTIMATE', MODEL: 'MODEL' }

export function LiquidityCard({ sym, rows, perp }: { sym: string; rows: LiquidityRow[]; perp: boolean }) {
  const [all, setAll] = useState(false)
  const list = all ? rows : rows.filter((r) => r.kind !== 'MODEL').slice(0, 8)
  return (
    <section data-liquidity="1" className={card}>
      <h3 className="text-sm font-semibold">Liquidity map</h3>
      <p className={`mt-1 text-[11px] ${MUTED}`}>Places where stops or forced closes may be. Not a direction. No dollar size is shown unless the exchange reported it.</p>
      <div className="mt-2 space-y-1">
        {list.map((r, i) => (
          <div key={`${r.kind}${r.price}${i}`} className="rounded-xl bg-[#101826] px-3 py-2">
            <div className="flex items-center gap-2">
              <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${KIND_TONE[r.kind]}`}>{KIND_NAME[r.kind]}</span>
              <span className={`num ml-auto font-semibold ${r.side === 'above' ? 'text-[#FF3B6B]' : 'text-[#00F5A0]'}`}>{formatPrice(sym, r.price)}</span>
            </div>
            <div className={`mt-1 flex justify-between gap-2 text-[11px] ${MUTED}`}>
              <span>{r.text}{r.usd ? ` · $${Math.round(r.usd).toLocaleString('en-US')}` : ''}</span>
              <span className="num shrink-0">{when(r.time)}</span>
            </div>
          </div>
        ))}
      </div>
      <button className="mt-2 h-10 w-full rounded-xl bg-[#171E2B] text-xs" onClick={() => setAll((v) => !v)}>{all ? 'Show less' : 'Show all, with the leverage model'}</button>
      <p className={`mt-2 text-[11px] ${MUTED}`}>{perp ? 'Forced closes appear here as the exchange reports them, from when you opened this market.' : 'Spot has no forced closes.'}</p>
    </section>
  )
}

/** Same inputs and look as the paper ticket, without any button that opens something. */
export function RiskCard({ sym, view, trigger, book, costs, now, onRisk }: { sym: string; view: PrimeView | null; trigger: Trigger; book: Book; costs: Costs; now: number; onRisk: (pct: number) => void }) {
  const p = view ? mainPlan(view, trigger) : null
  const plan = p?.signal ? { entry: p.signal.ref, stop: p.signal.stop, tp1: p.signal.tp1 } : p?.draft ?? null
  const [own, setOwn] = useState<{ entry: string; stop: string; target: string } | null>(null)
  const text = own ?? { entry: plan ? formatPrice(sym, plan.entry) : '', stop: plan ? formatPrice(sym, plan.stop) : '', target: plan ? formatPrice(sym, plan.tp1) : '' }
  const [entry, stop, target] = [Number(text.entry), Number(text.stop), Number(text.target)]
  const state = riskState(book, trigger, now)
  const open = book.entries.filter((e) => e.trigger === trigger && e.trade && e.trade.closed == null && !e.lost && e.risk)
  const long = entry > stop
  const ready = entry > 0 && stop > 0 && entry !== stop
  const g = ready ? govern({
    equity: state.equity, entry, stop, side: long ? 'LONG' : 'SHORT', requestedLeverage: 5, maxLeverage: 5, riskPctOverride: book.riskPct, regime: 'Trend', openRiskPct: open.reduce((n, e) => n + e.risk!, 0),
    correlatedSameDirection: open.some((e) => e.side > 0 === long), dayPnlPct: state.day, weekPnlPct: state.week, peakDrawdownPct: state.fall, lossStreak: state.streak, paperOnly: false,
  }) : null
  // Costs are part of what can be lost, so they shrink the size.
  const lossEach = Math.abs(entry - stop) + entry * 2 * (costs.fee + costs.slip)
  const qty = g && g.action !== 'VETO' ? Math.min((state.equity * g.riskPct) / 100 / lossEach, (state.equity * g.leverage) / entry) : 0
  const net = ready && target ? netReward(entry, stop, target, costs) : 0
  const right = ready && target > 0 && (target - entry) * (long ? 1 : -1) > 0
  const checks: [string, boolean][] = [
    ['The rule passed its tests', Boolean(p && PASSED.includes(p.rule))],
    ['Prices are fresh and complete', Boolean(view?.feed.ok && !view.feed.problems.length)],
    ['Price reached the zone', Boolean(p && (p.stage === 'TAPPED' || p.signal))],
    ['A closed candle confirmed it', Boolean(p?.signal)],
    ['4H and 1H structure agree', Boolean(view && p && view.bias === p.idea.side)],
    ['No opposing level close by', Boolean(p && !p.against.some((e) => e.code === 'LEVEL'))],
    [`Reward at least ${FIXED.minNet} for 1 risked, after costs`, right && net >= FIXED.minNet],
    ['Stop no further than 3%', ready && Math.abs(entry - stop) / entry <= FIXED.maxRiskPct],
    ['Loss limits allow a new trade', !state.pause && g?.action !== 'VETO'],
  ]
  const field = (id: keyof typeof text, name: string) => (
    <label className={`text-[10px] ${MUTED}`}>{name}
      <input className="num mt-1 h-10 w-full rounded-xl bg-[#171E2B] px-2 text-xs text-[#F3F6FA]" inputMode="decimal" value={text[id]} onChange={(e) => setOwn({ ...text, [id]: e.target.value })} />
    </label>
  )
  return (
    <div className="space-y-3">
      <section data-prime-risk="1" className="glass rounded-2xl p-4">
        <h3 className="text-sm font-semibold">Risk calculator</h3>
        <p className={`mt-1 text-[11px] ${MUTED}`}>Paper account ${state.equity.toFixed(0)}. It only calculates. Nothing here can send an order.</p>
        <div className="mt-3 flex gap-1">{[0.1, 0.25, 0.5].map((n) => <button key={n} data-risk={n} aria-pressed={book.riskPct === n} onClick={() => onRisk(n)} className={`h-9 rounded-full px-4 text-[11px] ${book.riskPct === n ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#171E2B] text-[#8A94A6]'}`}>{n}%</button>)}</div>
        <div className="mt-3 grid grid-cols-3 gap-2">{field('entry', 'Entry')}{field('stop', 'Stop')}{field('target', 'Target')}</div>
        {own ? <button className="mt-2 h-9 w-full rounded-xl bg-[#171E2B] text-xs" onClick={() => setOwn(null)}>Use the plan again</button> : null}
        <Rows rows={[
          ['Size', qty ? `${qty.toPrecision(4)} (${((qty * entry) / state.equity).toFixed(2)}x account)` : '—'],
          ['Loss at the stop, costs included', qty ? `$${(qty * lossEach).toFixed(2)}` : '—'],
          ['Reward for 1 risked, after costs', right ? net.toFixed(2) : '—'],
          ['Most leverage allowed', g ? `${g.leverage}x` : '—'],
          ['Liquidation at that leverage, about', g && ready ? formatPrice(sym, liquidationPrice(entry, g.leverage, long ? 'LONG' : 'SHORT')) : '—'],
        ]} />
        <p className="mt-2 text-[11px] text-[#FFB800]">{state.pause || g?.reasons.join(' ') || 'Enter an entry and a stop.'}</p>
      </section>
      <section data-checklist="1" className={card}>
        <h3 className="text-sm font-semibold">Before any trade</h3>
        <div className="mt-2 space-y-1">
          {checks.map(([name, ok]) => (
            <div key={name} className="flex gap-2 text-[#C5CCD8]">
              <span className={`w-8 shrink-0 font-semibold ${ok ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}>{ok ? 'Yes' : 'No'}</span>
              <span>{name}</span>
            </div>
          ))}
        </div>
        <p className={`mt-2 text-[11px] ${MUTED}`}>One “No” is enough to leave it alone.</p>
      </section>
    </div>
  )
}

/** The candles as they stood at the confirmation, with the planned levels. */
function Snapshot({ e }: { e: Entry }) {
  const bars = e.snapshot
  if (!bars?.length || !e.signal) return null
  const s = e.signal
  const high = Math.max(...bars.map((b) => b[2]!), s.stop, s.tp2, e.top)
  const low = Math.min(...bars.map((b) => b[3]!), s.stop, s.tp2, e.bottom)
  const y = (p: number) => 4 + ((high - p) / (high - low || 1)) * 112
  const w = 250 / bars.length
  const line = (p: number, color: string, name: string) => <g key={name}><line x1="0" x2="262" y1={y(p)} y2={y(p)} stroke={color} strokeDasharray="4 3" /><text x="266" y={y(p) + 3} fill={color} fontSize="9">{name}</text></g>
  return (
    <svg viewBox="0 0 320 120" className="mt-2 w-full rounded-xl bg-[#05070D]" role="img" aria-label="Chart when the plan was confirmed">
      <rect x="0" width="262" y={y(e.top)} height={Math.max(1, y(e.bottom) - y(e.top))} fill="rgba(255,255,255,0.14)" />
      {bars.map(([t, o, h, l, c], i) => <g key={t} stroke={c! >= o! ? '#00F5A0' : '#FF3B6B'} fill={c! >= o! ? '#00F5A0' : '#FF3B6B'}><line x1={(i + 0.5) * w} x2={(i + 0.5) * w} y1={y(h!)} y2={y(l!)} /><rect x={i * w + 0.5} width={w - 1} y={y(Math.max(o!, c!))} height={Math.max(0.6, Math.abs(y(o!) - y(c!)))} stroke="none" /></g>)}
      {line(s.ref, '#F3F6FA', 'Entry')}{line(s.stop, '#FF3B6B', 'Stop')}{line(s.tp1, '#00F5A0', 'T1')}{line(s.tp2, '#00F5A0', 'T2')}
    </svg>
  )
}

function EntryRow({ e }: { e: Entry }) {
  const [open, setOpen] = useState(false)
  const price = (n: number) => formatPrice(e.market, n)
  const t = e.trade && e.trade.stage !== 'MISSED' ? e.trade : null
  return (
    <div data-entry={e.stage} className="rounded-xl bg-[#101826] px-3 py-2 text-xs">
      <button className="w-full text-left" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="flex items-center gap-2">
          <span className="font-semibold">{e.market}</span>
          <span className={`font-semibold ${tone(sideOf(e.side))}`}>{buySell(e.side)}</span>
          <span className={`text-[11px] ${MUTED}`}>{e.lost ? 'Result unknown' : STAGE[e.stage]}</span>
          <span className={`num ml-auto font-semibold ${t ? resultTone(resultR(t)) : MUTED}`}>{t ? (t.closed == null ? (e.lost ? '?' : 'open') : signedR(resultR(t))) : ''}</span>
        </span>
        <span className={`num mt-1 flex justify-between gap-2 text-[11px] ${MUTED}`}>
          <span>{t ? `In ${price(t.entry)}` : `${price(e.bottom)}–${price(e.top)}`}</span>
          {t?.closed != null ? <span>Out {price(t.fills.at(-1)!.price)}</span> : null}
          <span>{when(e.log.at(-1)?.time ?? e.recorded)}</span>
        </span>
      </button>
      {open ? (
        <div className={`mt-2 space-y-1 border-t border-white/10 pt-2 text-[11px] ${MUTED}`}>
          <p>{FAMILY[e.rule.split('-')[1] as keyof typeof FAMILY]}, {e.trigger === 'safe' ? 'safer' : 'early'} ({e.rule}). {e.source}.</p>
          <p>Seen {when(e.recorded)}{e.forward ? '' : ', after it was confirmed, so it does not count'}.</p>
          {e.log.map((l) => <p key={`${l.stage}${l.time}`} className="num">{when(l.time)} · {STAGE[l.stage]}</p>)}
          {e.reason ? <p>{REASONS[e.reason]}.</p> : null}
          {e.signal ? <p className="num">Stop {price(e.signal.stop)} · T1 {price(e.signal.tp1)} · T2 {price(e.signal.tp2)}</p> : null}
          {e.risk != null ? <p>{e.risk ? `${e.risk}% of the paper account${t?.closed != null ? `, ${dollars(cash(e))}` : ''}.` : 'No size was given.'} {e.riskNote}</p> : null}
          <p className="text-[#C5CCD8]">For: {e.why.join('. ')}.</p>
          {e.against.length ? <p className="text-[#C5CCD8]">Against: {e.against.join('. ')}.</p> : null}
          <Snapshot e={e} />
        </div>
      ) : null}
    </div>
  )
}

export function PrimeJournal({ book, trigger, method, now }: { book: Book; trigger: Trigger | 'both'; method: Show; now: number }) {
  const [all, setAll] = useState(false)
  const triggers: Trigger[] = trigger === 'both' ? ['safe', 'early'] : [trigger]
  const mine = book.entries.filter((e) => (trigger === 'both' || e.trigger === trigger) && inShow(e.rule, method))
  const closed = triggers.flatMap((t) => closedTrades(book, t)).filter((e) => inShow(e.rule, method))
  const accounts = triggers.map((t) => `$${riskState(book, t, now).equity.toFixed(0)}`).join(' · ')
  const running = mine.filter((e) => e.trade && e.trade.closed == null && !e.lost)
  const total = closed.reduce((n, e) => n + resultR(e.trade!), 0)
  const won = closed.filter((e) => resultR(e.trade!) > 0).length
  const list = [...(all ? mine : mine.filter((e) => e.trade))].sort((a, b) => (b.log.at(-1)?.time ?? b.recorded) - (a.log.at(-1)?.time ?? a.recorded)).slice(0, 80)
  return (
    <section data-prime-journal="1" className={card}>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Paper journal</h3>
        <span className={`text-[11px] ${MUTED}`}>saved on this device</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {([['Open', String(running.length), ''], ['Closed', String(closed.length), closed.length ? signedR(total) : ''], [trigger === 'both' ? 'Safer · early' : 'Paper account', accounts, '']] as const).map(([name, value, extra]) => (
          <div key={name} className="rounded-xl bg-[#101826] px-3 py-2">
            <div className={`text-[11px] ${MUTED}`}>{name}</div>
            <div className={`num font-bold ${value.length > 8 ? 'text-[11px]' : 'text-sm'}`}>{value}</div>
            {extra ? <div className={`num text-[11px] ${resultTone(total)}`}>{extra}</div> : null}
          </div>
        ))}
      </div>
      <p className={`mt-2 text-[11px] ${MUTED}`}>{closed.length ? `${won} won, ${closed.length - won} lost, after fees and slippage. ` : ''}Only plans seen before they were confirmed count. The paper account is shared by both sets of rules, and so are its loss limits. Plans on every market are added while PRIME is open. This is an experiment with rules that failed their tests.</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {([[false, 'Trades'], [true, 'Every plan']] as const).map(([id, name]) => <button key={name} data-journal={id ? 'all' : 'trades'} aria-pressed={all === id} onClick={() => setAll(id)} className={`h-10 rounded-xl text-xs font-semibold ${all === id ? 'bg-[#171E2B] ring-1 ring-white/20' : 'bg-[#101826] text-[#8A94A6]'}`}>{name}</button>)}
      </div>
      <div className="mt-2 space-y-1">
        {list.map((e) => <EntryRow key={e.id} e={e} />)}
        {!list.length ? <p className={`py-2 ${MUTED}`}>{all ? 'No plan has been recorded yet.' : 'No paper trade yet. Most plans end without one.'}</p> : null}
      </div>
    </section>
  )
}

const MARKET_NAME: Record<string, string> = { BTC_PERP: 'BTC perpetual', BTC_SPOT: 'BTC spot, buys only', ETH_PERP: 'ETH perpetual', XAUUSDT_PERP: 'XAUUSDT perpetual (not XAUUSD)' }
const VERSIONS: [string, string][] = [['v1', 'v1'], ['v2', 'v2 levels'], ['v3', 'v3 filters'], ['v1-5m', '5m'], ['v4', 'v4 fib']]

export function PrimeResults({ children }: { children?: ReactNode }) {
  const [version, setVersion] = useState('v4')
  const [picked, setPicked] = useState('v4-E-safe-swing')
  const from = version === 'v4' ? V4 : RESULTS
  const list = from.rules.filter((r) => (version === 'v1-5m' ? r.id.startsWith('v1-5m') : r.id.startsWith(`${version}-`) && !r.id.startsWith('v1-5m')))
  const r = list.find((x) => x.id === picked) ?? list[0]!
  const name = (id: string) => { const part = id.replace('v1-5m', 'v1').split('-'); return `${FAMILY[part[1] as keyof typeof FAMILY]}, ${part[2] === 'safe' ? 'safer' : 'early'}${part[3] ? ` + ${{ ema: '9/20 average', rsi: 'RSI guess', flow: 'volume', swing: 'swing target' }[part[3]]}` : ''}` }
  const passed = PASSED.includes(r.id)
  return (
    <section data-prime-results="1" className={card}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Back-test results</h3>
        <span className={`rounded-md px-2 py-1 text-[10px] font-semibold ${passed ? 'bg-[#00F5A0]/15 text-[#00F5A0]' : 'bg-[#FF3B6B]/15 text-[#FF3B6B]'}`}>{passed ? 'PASSED' : 'NOT VALIDATED'}</span>
      </div>
      <p className="mt-2 text-[#C5CCD8]">{PASSED.length ? `${PASSED.length} of` : 'None of'} {TRIES} rules passed on 2023 to 2026. Before fees they made about nothing. After fees most lost. A rule with fewer than 100 trades shows nothing either way.</p>
      <div className="mt-2 grid grid-cols-5 gap-1">
        {VERSIONS.map(([id, label]) => <button key={id} aria-pressed={version === id} onClick={() => setVersion(id)} className={`h-10 rounded-xl text-[11px] font-semibold ${version === id ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#101826] text-[#8A94A6]'}`}>{label}</button>)}
      </div>
      <div className="mt-2 space-y-1">
        {list.map((x) => (
          <button key={x.id} data-rule={x.id} aria-pressed={x === r} onClick={() => setPicked(x.id)} className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left ${x === r ? 'bg-[#171E2B] ring-1 ring-white/20' : 'bg-[#101826]'}`}>
            <span>{name(x.id)}</span>
            <span className={`num shrink-0 font-semibold ${resultTone(x.markets.BTC_PERP.meanR)}`}>{signedR(x.markets.BTC_PERP.meanR)}</span>
          </button>
        ))}
      </div>
      <p className={`mt-1 text-[11px] ${MUTED}`}>Average BTC perpetual trade, after costs. R is the amount at risk.</p>
      <h4 className="mt-3 font-semibold">{name(r.id)}</h4>
      <div className="mt-1 space-y-1">
        {Object.entries(r.markets).map(([m, s]) => (
          <div key={m} className="rounded-xl bg-[#101826] px-3 py-2">
            <div className="flex items-center justify-between"><span className="font-semibold">{MARKET_NAME[m]}</span><span className={`num font-semibold ${s.trades ? resultTone(s.meanR) : MUTED}`}>{s.trades ? signedR(s.meanR) : 'no trades'}</span></div>
            <div className={`mt-1 text-[11px] ${MUTED}`}>{s.trades.toLocaleString('en-US')} trades · {s.winPct.toFixed(0)}% won{s.low != null && s.high != null ? ` · 95% range ${signedR(s.low)} to ${signedR(s.high)}` : ''}</div>
          </div>
        ))}
      </div>
      <div className="mt-3 space-y-1">
        {from.checks.map((c, i) => <div key={c} className="flex gap-2 text-[#C5CCD8]"><span className={`w-8 shrink-0 font-semibold ${r.checks[i] ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}>{r.checks[i] ? 'Pass' : 'Fail'}</span><span>{c}</span></div>)}
      </div>
      <p className={`mt-3 text-[11px] ${MUTED}`}>The rules are Jimmy’s own, written down before testing. They are not anyone else’s indicator. Past results, not a promise.</p>
      {children}
    </section>
  )
}
