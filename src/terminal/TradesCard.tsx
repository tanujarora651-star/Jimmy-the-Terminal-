import { useMemo, useState } from 'react'
import { LIVE_FROM, REPLAY_FROM, portfolio, type PastTrade, type RuleId } from '../core/call'
import type { Sym } from '../core/events'
import { formatPrice } from '../venues/tfguard'
import { IDS, activeTrades, closedTrades, sideWord, when, type Calls } from '../core/steps'
import { dollars, resultTone, tone } from './CallCard'

const KIND: Record<RuleId, string> = { fast: 'Fast', slow: 'Big' }
const RISKS = [0.1, 0.25, 0.5]
const DAY = 86_400_000

const total = (rows: { r: number | null }[]) => rows.reduce((sum, row) => sum + (row.r ?? 0), 0)

export function TradesCard({ syms, coins, calls, marks, pause, riskPct, onRisk, onOpen }: {
  syms: Sym[]
  /** Coins counted in the long record. */
  coins: Sym[]
  calls: Calls
  marks: Partial<Record<Sym, number>>
  pause: string
  riskPct: number
  onRisk: (pct: number) => void
  onOpen: (sym: Sym, rule: RuleId) => void
}) {
  const [view, setView] = useState<'active' | 'closed'>('active')
  const [older, setOlder] = useState(false)
  const active = activeTrades(syms, calls, marks, pause)
  const closed = closedTrades(syms, calls)
  const live = closed.filter((t) => t.close >= LIVE_FROM)
  const before = closed.filter((t) => t.close < LIVE_FROM && t.close >= LIVE_FROM - 30 * DAY)
  const loading = syms.length * IDS.length - syms.reduce((n, s) => n + IDS.filter((rule) => calls[`${s}:${rule}`]).length, 0)
  const failed = syms.flatMap((s) => IDS.filter((rule) => calls[`${s}:${rule}`]?.test && calls[`${s}:${rule}`]!.test!.verdict !== 'PROVEN').map((rule) => `${s} ${KIND[rule].toLowerCase()}`))
  const oldOpen = active.filter((t) => (t.call.since ?? 0) < LIVE_FROM)
  const oldClosed = live.filter((t) => t.open < LIVE_FROM)
  const wins = live.filter((t) => t.r > 0).length
  return (
    <section data-trades="1" className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">All trades</h2>
        <span className="ml-auto text-[11px] text-[#8A94A6]">{loading ? `loading ${loading} more…` : 'paper, $1 at risk each'}</span>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {([['active', 'Active now', active.length, total(active)], ['closed', 'Closed, live', live.length, total(live)]] as const).map(([id, name, count, sum]) => (
          <button key={id} data-view={id} aria-pressed={view === id} onClick={() => setView(id)} className={`rounded-xl px-3 py-2 text-left ${view === id ? 'bg-[#171E2B] ring-1 ring-white/20' : 'bg-[#101826]'}`}>
            <span className="block text-[11px] text-[#8A94A6]">{name} · {count}</span>
            <span className={`num text-lg font-bold ${count ? resultTone(sum) : 'text-[#8A94A6]'}`}>{count ? dollars(sum) : '—'}</span>
          </button>
        ))}
      </div>

      {view === 'active' ? (
        <div className="mt-2 space-y-1">
          {active.map((t) => (
            <button key={`${t.sym}:${t.rule}`} data-active={`${t.sym}:${t.rule}`} onClick={() => onOpen(t.sym, t.rule)} className="w-full rounded-xl bg-[#101826] px-3 py-2 text-left text-xs">
              <span className="flex items-center gap-2">
                <span className="font-semibold">{t.sym}</span>
                <span className={`font-semibold ${tone(t.call.side)}`}>{sideWord(t.call.side)}</span>
                <span className="text-[11px] text-[#8A94A6]">{KIND[t.rule]}</span>
                <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${t.step === 'ENTER' ? 'bg-[#00F5A0]/15 text-[#00F5A0]' : t.step === 'EXIT' ? 'bg-[#FFB800]/15 text-[#FFB800]' : 'bg-white/8 text-[#8A94A6]'}`}>{t.step}</span>
                <span className={`num ml-auto font-semibold ${t.r == null ? 'text-[#8A94A6]' : resultTone(t.r)}`}>{t.r == null ? '…' : dollars(t.r)}</span>
              </span>
              <span className="num mt-1 flex justify-between gap-2 text-[11px] text-[#8A94A6]">
                <span>In {formatPrice(t.sym, t.call.entry)}</span>
                <span>Stop {formatPrice(t.sym, t.call.stop)}</span>
                <span>Now {t.mark ? formatPrice(t.sym, t.mark) : '…'}</span>
              </span>
              <span className="mt-0.5 block text-[11px] text-[#8A94A6]">Since {when(t.call.since!)}</span>
            </button>
          ))}
          {!active.length ? <p className="py-2 text-xs text-[#8A94A6]">{loading ? 'Loading the coins…' : 'No trade is open right now.'}</p> : null}
          {oldOpen.length ? <p className="pt-1 text-[11px] text-[#FFB800]">{oldOpen.length} of these {active.length} started before the rules went live, so {dollars(total(oldOpen))} of the total is not a live result.</p> : null}
          {active.length ? <p className="pt-1 text-[11px] text-[#8A94A6]"><b>HOLD</b> means it is too late to join. Only <b>ENTER</b> is a new trade.</p> : null}
          {active.length > 1 && active.every((t) => t.call.side === active[0]!.call.side) ? <p className="text-[11px] text-[#FFB800]">All of these are {sideWord(active[0]!.call.side)}s. Coins move together, so they act like one bigger bet.</p> : null}
        </div>
      ) : (
        <div className="mt-2 space-y-1">
          <p className="text-[11px] text-[#8A94A6]">Since the rules went live on {when(LIVE_FROM)}{live.length ? `: ${wins} won, ${live.length - wins} lost.` : '.'}</p>
          {oldClosed.length ? <p className="text-[11px] text-[#FFB800]">{oldClosed.length} of them started before that and ended after it: {dollars(total(oldClosed))}.</p> : null}
          {live.map((t) => <ClosedRow key={`${t.sym}:${t.rule}:${t.open}`} t={t} />)}
          {!live.length && !loading ? <p className="py-1 text-xs text-[#8A94A6]">No trade has closed yet.</p> : null}
          <button data-older="1" className="mt-1 h-9 w-full rounded-xl bg-[#171E2B] text-xs" onClick={() => setOlder((v) => !v)}>{older ? 'Hide the back-test' : `Show the back-test, 30 days before (${before.length})`}</button>
          {older ? (
            <>
              <p className="text-[11px] text-[#FFB800]">Nobody could have traded these: the rules were chosen later, partly on these same prices. That month was one large market move, so it looks far better than normal. Total {dollars(total(before))}.</p>
              {before.map((t) => <ClosedRow key={`${t.sym}:${t.rule}:${t.open}`} t={t} />)}
            </>
          ) : null}
        </div>
      )}
      {failed.length ? <p className="mt-2 text-[11px] text-[#8A94A6]">Left out because they failed the test: {failed.join(', ')}.</p> : null}
      <LongRecord coins={coins} calls={calls} riskPct={riskPct} onRisk={onRisk} />
    </section>
  )
}

const ENDED: Record<PastTrade['reason'], string> = { STOP: 'hit stop', TARGET: 'hit target', 'TREND ENDED': 'trend ended' }

function ClosedRow({ t }: { t: PastTrade & { sym: Sym; rule: RuleId } }) {
  return (
    <div data-closed={`${t.sym}:${t.rule}`} className="rounded-xl bg-[#101826] px-3 py-2 text-xs">
      <div className="flex items-center gap-2">
        <span className="font-semibold">{t.sym}</span>
        <span className={`font-semibold ${tone(t.side)}`}>{sideWord(t.side)}</span>
        <span className="text-[11px] text-[#8A94A6]">{KIND[t.rule]} · {ENDED[t.reason]}</span>
        <span className={`num ml-auto font-semibold ${resultTone(t.r)}`}>{dollars(t.r)}</span>
      </div>
      <div className="num mt-1 flex justify-between gap-2 text-[11px] text-[#8A94A6]">
        <span>{formatPrice(t.sym, t.entry)} → {formatPrice(t.sym, t.exit)}</span>
        <span>{when(t.close)}</span>
      </div>
    </div>
  )
}

function LongRecord({ coins, calls, riskPct, onRisk }: { coins: Sym[]; calls: Calls; riskPct: number; onRisk: (pct: number) => void }) {
  // Coins that failed the test count here too. Leaving them out afterwards would flatter the result.
  const fills = coins.flatMap((s) => IDS.flatMap((rule) => calls[`${s}:${rule}`]?.fills ?? []))
  const run = useMemo(() => portfolio(fills, riskPct / 100), [fills.length, riskPct])
  if (coins.some((s) => IDS.some((rule) => !calls[`${s}:${rule}`]))) return null
  let first = Infinity
  let last = 0
  let won = 0
  for (const f of fills) {
    first = Math.min(first, f.open)
    last = Math.max(last, f.close)
    if (f.r > 0) won += 1
  }
  const years = (last - Math.max(REPLAY_FROM, first)) / (365.25 * DAY)
  const pct = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n * 100).toFixed(1)}%`
  return (
    <div data-goal="1" className="mt-3 border-t border-white/10 pt-3 text-xs">
      <h3 className="text-sm font-semibold">Back-test over {years.toFixed(0)} years</h3>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {RISKS.map((p) => (
          <button key={p} aria-pressed={riskPct === p} onClick={() => onRisk(p)} className={`h-10 rounded-xl text-xs font-semibold ${riskPct === p ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#101826] text-[#8A94A6]'}`}>
            {p}% a trade
          </button>
        ))}
      </div>
      <p className="mt-2 text-[#C5CCD8]">
        {fills.length.toLocaleString('en-US')} trades on {coins.length} coins, {((won / fills.length) * 100).toFixed(0)}% won. Risking {riskPct}% each, $100 became ${(100 * run.growth).toFixed(0)}.
      </p>
      <p className="mt-1 text-[#FFB800]">A typical month was {pct(run.typicalMonth)}, and {(run.losingMonths * 100).toFixed(0)}% of months lost money. Worst fall: {(run.worst * 100).toFixed(0)}%.</p>
      <p className="mt-1 text-[11px] text-[#8A94A6]">Past results, not a promise. Use paper money only.</p>
    </div>
  )
}
