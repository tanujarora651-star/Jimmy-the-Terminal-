import { useState } from 'react'
import { PRIME_MARKETS } from '../venues/prime'
import type { PrimeQuote } from '../venues/prime'
import type { PlanView, Show } from '../core/prime/live'
import { scanRows, type Scan, type ScanRow } from '../core/prime/scan'
import { FAMILY } from '../core/prime/rules'
import { openR, resultR } from '../core/prime/trade'
import { when } from '../core/steps'
import { formatPrice } from '../venues/tfguard'
import { resultTone, tone } from './CallCard'
import type { AlertState } from './tradeAlerts'

const MUTED = 'text-[#8A94A6]'
const signedR = (r: number) => `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}R`
const TOTAL = PRIME_MARKETS.filter((m) => !m.missing).length
const nameOf = (r: ScanRow) => (r.plan.idea.side > 0 ? 'LONG' as const : 'SHORT' as const)
const ALERT: Record<AlertState, string> = {
  on: 'Alerts are on. They arrive while Jimmy is open, also in a background tab. A closed app cannot alert you.',
  off: 'Get a notification when a trade activates, reaches a target or stops out.',
  blocked: 'Notifications are blocked for this site. Allow them in the browser settings.',
  missing: 'This browser has no notifications here. On iPhone, add Jimmy to the Home Screen and open it from there.',
}

/** Every trade of the chosen rules, on every market and with both triggers. */
export function TradesCard({ scans, sym, method, quotes, alerts, onAlerts, onPick }: { scans: Scan[]; sym: string; method: Show; quotes: PrimeQuote[]; alerts: AlertState; onAlerts: (on: boolean) => void; onPick: (market: string, plan: PlanView) => void }) {
  const [past, setPast] = useState(false)
  const [more, setMore] = useState(false)
  const { open, zone, wait, closed, sum } = scanRows(scans, method)
  const here = wait.filter((r) => r.market === sym)
  const waiting = more ? [...here, ...wait.filter((r) => r.market !== sym)] : here
  const bad = scans.filter((s) => s.error)
  const mark = (r: ScanRow) => { const q = quotes.find((x) => x.id === r.market); return q && q.kind === r.kind ? q.price : r.price }
  const row = (r: ScanRow, kind: 'open' | 'zone' | 'wait' | 'closed') => {
    const { plan } = r
    const t = plan.trade
    const s = plan.signal
    const price = (n: number) => formatPrice(r.market, n)
    const now = kind === 'closed' ? resultR(t!) : kind === 'open' && t ? openR(t, mark(r)) : null
    return (
      <button key={`${r.market}:${plan.key}`} data-trade={kind} data-trade-market={r.market} onClick={() => onPick(r.market, plan)} className={`block w-full rounded-xl bg-[#101826] px-3 py-2 text-left text-xs ${kind === 'open' ? 'ring-1 ring-white/20' : ''}`}>
        <span className="flex items-center gap-2">
          <span className="font-semibold">{r.market}</span>
          <span className={`font-semibold ${!s ? 'text-[#FFB800]' : tone(nameOf(r))}`}>{!s ? `WAITING TO ${plan.idea.side > 0 ? 'BUY' : 'SELL'}` : nameOf(r)}</span>
          <span className={`text-[11px] ${MUTED}`}>{kind === 'wait' ? '' : r.both ? 'Early + safer' : r.trigger === 'safe' ? 'Safer' : 'Early'}</span>
          <span className={`num ml-auto font-semibold ${now == null ? MUTED : resultTone(now)}`}>{now == null ? '' : signedR(now)}</span>
        </span>
        {s ? (
          <>
            <span className={`num mt-1 block text-[11px] ${MUTED}`}>Entry {price(t?.entry ?? s.ref)} · Stop {price(kind === 'open' && t ? t.stop : s.stop)}</span>
            <span className={`num block text-[11px] ${MUTED}`}>{kind === 'open' && plan.stage === 'TP1' ? `Target 1 done, target 2 ${price(s.tp2)}` : `Targets ${price(s.tp1)}, ${price(s.tp2)}`}</span>
            <span className={`num block text-[11px] ${MUTED}`}>{kind === 'closed' ? `Closed ${when(t!.closed!)}` : t ? `Activated ${when(t.opened)}` : 'Activated now, filling at about this price'}</span>
          </>
        ) : <span className={`num mt-1 block text-[11px] ${MUTED}`}>{kind === 'zone' ? `Needs a 15m close ${plan.idea.side > 0 ? 'above' : 'below'} ${price(plan.needs!)}` : `If price comes to ${price(plan.idea.bottom)}–${price(plan.idea.top)}`}</span>}
        <span className={`block text-[11px] ${MUTED}`}>{FAMILY[plan.idea.family]}</span>
      </button>
    )
  }
  return (
    <section data-trades="1" data-read={scans.length - bad.length} className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">All PRIME trades and plans</h2>
        <span className="rounded-md bg-[#FFB800]/12 px-1.5 py-0.5 text-[10px] font-semibold text-[#FFB800]">PAPER ONLY</span>
      </div>
      <p className={`mt-1 text-[11px] ${MUTED}`}>{scans.length < TOTAL ? `Reading markets, ${scans.length} of ${TOTAL}…` : `Watching ${TOTAL - bad.length} of ${TOTAL} markets.`}{bad.length ? ` Not watched: ${bad.map((s) => s.market).join(', ')}.` : ''}</p>
      <div className="mt-2 max-h-[28rem] space-y-1 overflow-y-auto p-px">
        {open.map((r) => row(r, 'open'))}
        {!open.length && scans.length ? <p data-none-open="1" className="rounded-xl bg-[#101826] px-3 py-2 text-xs">No trade is open now.{closed[0] ? ` The last one was ${closed[0].market} ${nameOf(closed[0])}, closed ${when(closed[0].plan.trade!.closed!)}.` : ''}</p> : null}
        {zone.map((r) => row(r, 'zone'))}
        {waiting.map((r) => row(r, 'wait'))}
      </div>
      {wait.length > here.length ? <button data-more-plans="1" aria-expanded={more} onClick={() => setMore((v) => !v)} className="mt-2 h-10 w-full rounded-xl bg-[#171E2B] text-xs">{more ? 'Hide the other markets' : `Show ${wait.length - here.length} waiting plans on other markets`}</button> : null}
      {closed.length ? (
        <>
          <button data-past-trades="1" aria-expanded={past} onClick={() => setPast((v) => !v)} className="mt-2 flex h-10 w-full items-center justify-between rounded-xl bg-[#171E2B] px-3 text-xs">
            <span>{past ? 'Hide' : 'Show'} {closed.length} closed in 14 days</span>
            <span className={`num font-semibold ${resultTone(sum)}`}>{signedR(sum)}</span>
          </button>
          {past ? <div className="mt-1 max-h-80 space-y-1 overflow-y-auto">{closed.map((r) => row(r, 'closed'))}</div> : null}
          <p className={`mt-1 text-[11px] ${MUTED}`}>Worked out from past prices, after costs. R is the amount at risk. Two weeks prove nothing: no rule passed the test over four years.</p>
        </>
      ) : null}
      <button data-alerts={alerts} disabled={alerts === 'blocked' || alerts === 'missing'} onClick={() => onAlerts(alerts !== 'on')} className={`mt-2 h-10 w-full rounded-xl text-xs font-semibold disabled:opacity-50 ${alerts === 'on' ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#F3F6FA] text-[#05070D]'}`}>{alerts === 'on' ? 'Trade alerts on' : 'Turn on trade alerts'}</button>
      <p className={`mt-1 text-[11px] ${MUTED}`}>{ALERT[alerts]}</p>
    </section>
  )
}
