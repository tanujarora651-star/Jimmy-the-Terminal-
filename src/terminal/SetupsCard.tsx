import { useMemo, useState } from 'react'
import { REPLAY_FROM, RULES, portfolio, type Call, type Fill, type RuleId } from '../core/call'
import type { Sym } from '../core/events'
import type { RuleTest } from '../core/guard'
import { planConfirmed, provenSetup } from '../core/plan'
import { formatPrice } from '../venues/tfguard'
import { callStatus, sideWord, statusText, type CallStatus } from './CallCard'

export interface CoinCall {
  call: Call | null
  test: RuleTest | null
  fills: Fill[]
}

export type CallKey = `${Sym}:${RuleId}`
export type Calls = Partial<Record<CallKey, CoinCall>>

const PROVEN: RuleId[] = ['slow', 'fast']
const NAME: Record<RuleId, string> = { scalp: 'Scalps (practice)', fast: 'Fast trades', slow: 'Big trades' }
const CHART: Record<RuleId, string> = { scalp: '15m', fast: '1H', slow: '4H' }

/** An answer is used until half a candle after the next one was due. */
export const isFresh = (call: Call, now = Date.now()) => now - call.decidedAt < RULES[call.rule].step * 1.5

const RANK: Record<CallStatus, number> = { NOW: 0, 'COME BACK': 1, WAITING: 2, LOCKED: 3, 'TOO LATE': 4, 'STOPPED OUT': 5 }
const RISKS = [0.1, 0.25, 0.5]
const SHOWN = 6

export interface RankedSetup {
  sym: Sym
  call: Call
  test: RuleTest | null
  status: CallStatus
  away: number
  up: boolean
}

function rankRows(syms: Sym[], calls: Calls, marks: Partial<Record<Sym, number>>, pause: string, guardOn: boolean, rules: RuleId[], now: number): RankedSetup[] {
  return syms
    .flatMap((sym) =>
      rules.flatMap((rule) => {
        const { call, test } = calls[`${sym}:${rule}`] ?? {}
        if (!call || !isFresh(call, now)) return []
        const mark = marks[sym]
        const [low, high] = call.zone
        const away = !mark ? Infinity : mark > high ? (mark - high) / mark : mark < low ? (low - mark) / mark : 0
        return [{ sym, call, test: test ?? null, status: callStatus(call, test ?? null, pause, guardOn, mark, now), away: away * 100, up: Boolean(mark && mark < low) }]
      }),
    )
    .sort((a, b) => RANK[a.status] - RANK[b.status] || a.away - b.away)
}

/** Proven fast and slow setups, best first: open now, then the ones closest to their zone. */
export function rankSetups(syms: Sym[], calls: Calls, marks: Partial<Record<Sym, number>>, pause: string, guardOn: boolean, now = Date.now()) {
  return rankRows(syms, calls, marks, pause, guardOn, PROVEN, now).filter((row) => provenSetup(row.call.rule, row.test) && row.status !== 'TOO LATE' && row.status !== 'STOPPED OUT')
}

/** Practice scalps, kept apart from the proven list. */
export function rankScalps(syms: Sym[], calls: Calls, marks: Partial<Record<Sym, number>>, pause: string, guardOn: boolean, now = Date.now()) {
  return rankRows(syms, calls, marks, pause, guardOn, ['scalp'], now)
}

export function SetupsCard({ rows, scalps, loading, coins, calls, sym, rule, riskPct, onRisk, onOpen }: {
  rows: RankedSetup[]
  scalps: RankedSetup[]
  /** Setups still being worked out. */
  loading: number
  /** Coins counted in the record. */
  coins: Sym[]
  calls: Calls
  sym: Sym
  rule: RuleId
  riskPct: number
  onRisk: (pct: number) => void
  onOpen: (sym: Sym, rule: RuleId) => void
}) {
  const [all, setAll] = useState(false)
  const [practice, setPractice] = useState(false)
  const open = rows.filter((r) => r.status === 'NOW')
  const sameSide = open.length > 1 && open.every((r) => r.call.side === open[0]!.call.side)
  return (
    <section data-setups="1" className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Best setups</h2>
        <span className="text-[11px] text-[#8A94A6]">{loading ? `checking ${loading} more…` : 'proven after costs'}</span>
        <span className={`ml-auto text-sm font-bold ${open.length ? 'text-[#00F5A0]' : 'text-[#FFB800]'}`}>{open.length ? `${open.length} OPEN NOW` : 'NONE OPEN'}</span>
      </div>
      <p className="mt-1 text-[11px] text-[#8A94A6]">Big trades on the 4H chart and fast trades on the 1H chart. Only coins whose rule made money in both test periods.</p>
      <div className="mt-2 space-y-1">
        {(all ? rows : rows.slice(0, Math.max(SHOWN, open.length))).map((r) => (
          <SetupRow key={`${r.sym}:${r.call.rule}`} row={r} active={r.sym === sym && r.call.rule === rule} onOpen={onOpen} />
        ))}
        {!rows.length ? <p className="text-xs text-[#8A94A6]">{loading ? 'Checking the coins. This takes a few seconds.' : 'No proven setup is ready. Wait for the next confirmed entry.'}</p> : null}
      </div>
      {rows.length > SHOWN ? <button className="mt-2 h-9 w-full rounded-xl bg-[#171E2B] text-xs" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${rows.length} setups`}</button> : null}
      {sameSide ? <p className="mt-2 text-[11px] text-[#FFB800]">These coins often move together. Several {sideWord(open[0]!.call.side)}s at once act like one bigger bet.</p> : null}
      <Record rules={PROVEN} coins={coins} calls={calls} riskPct={riskPct} onRisk={onRisk} />
      <div data-practice="1" className="mt-3 border-t border-white/10 pt-3">
        <button className="flex h-9 w-full items-center justify-between rounded-xl bg-[#171E2B] px-3 text-xs" onClick={() => setPractice((v) => !v)}>
          <span className="font-semibold">Practice scalps</span>
          <span className="text-[#8A94A6]">{practice ? 'Hide' : `${scalps.length} on 15m`}</span>
        </button>
        {practice ? (
          <div className="mt-2 space-y-1">
            <p className="text-[11px] text-[#8A94A6]">Scalps were only about break-even in tests, so they stay paper practice and never count as proven.</p>
            {scalps.slice(0, SHOWN).map((r) => (
              <SetupRow key={`${r.sym}:${r.call.rule}`} row={r} active={r.sym === sym && r.call.rule === rule} onOpen={onOpen} practice />
            ))}
            {!scalps.length ? <p className="text-xs text-[#8A94A6]">Checking practice scalps…</p> : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}

function SetupRow({ row, active, onOpen, practice }: { row: RankedSetup; active: boolean; onOpen: (sym: Sym, rule: RuleId) => void; practice?: boolean }) {
  const waiting = !planConfirmed(row.call)
  return (
    <button data-setup={`${row.sym}:${row.call.rule}`} onClick={() => onOpen(row.sym, row.call.rule)} className={`w-full rounded-xl px-3 py-2 text-left text-xs ${active ? 'bg-[#171E2B] ring-1 ring-white/15' : 'bg-[#101826]'}`}>
      <span className="flex items-center gap-2">
        <span className="font-semibold">{row.sym}</span>
        <span className={`font-semibold ${row.call.side === 'LONG' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}>{sideWord(row.call.side)}</span>
        <span className="text-[11px] text-[#8A94A6]">{practice ? 'practice' : NAME[row.call.rule]} · {CHART[row.call.rule]}</span>
        <span className={`ml-auto font-semibold ${row.status === 'NOW' && !practice ? 'text-[#00F5A0]' : row.status === 'NOW' || row.status === 'COME BACK' || row.status === 'WAITING' ? 'text-[#FFB800]' : 'text-[#8A94A6]'}`}>{statusText(row.call, row.status)}</span>
      </span>
      <span className="num mt-0.5 block text-[11px] text-[#8A94A6]">
        {waiting ? (
          <>
            <span className="block">{row.call.waitingFor}</span>
            <span className="mt-0.5 block">Tap to open the {CHART[row.call.rule]} chart</span>
          </>
        ) : (
          <span className="flex justify-between gap-2">
            <span>Zone {formatPrice(row.sym, row.call.zone[0])}–{formatPrice(row.sym, row.call.zone[1])}</span>
            <span>{row.away === 0 ? 'in zone' : Number.isFinite(row.away) ? `${row.away.toFixed(1)}% ${row.up ? 'above' : 'below'} price` : ''}</span>
          </span>
        )}
      </span>
    </button>
  )
}

function Record({ rules, coins, calls, riskPct, onRisk }: { rules: RuleId[]; coins: Sym[]; calls: Calls; riskPct: number; onRisk: (pct: number) => void }) {
  return (
    <div data-goal="1" className="mt-3 border-t border-white/10 pt-3 text-xs">
      <h3 className="text-sm font-semibold">Profit and risk</h3>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {RISKS.map((pct) => (
          <button key={pct} aria-pressed={riskPct === pct} onClick={() => onRisk(pct)} className={`h-10 rounded-xl text-xs font-semibold ${riskPct === pct ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#101826] text-[#8A94A6]'}`}>
            {pct}% a trade
          </button>
        ))}
      </div>
      {rules.map((rule) => <RuleRecord key={rule} rule={rule} coins={coins} calls={calls} riskPct={riskPct} />)}
      <p className="mt-1 text-[11px] text-[#8A94A6]">Taking fast and big trades together makes the worst fall bigger. Past results, not a promise. $100 to $10,000 in a month is far beyond this. Practice with paper money.</p>
    </div>
  )
}

function RuleRecord({ rule, coins, calls, riskPct }: { rule: RuleId; coins: Sym[]; calls: Calls; riskPct: number }) {
  const fills = coins.flatMap((s) => calls[`${s}:${rule}`]?.fills ?? [])
  const run = useMemo(() => portfolio(fills, riskPct / 100), [fills.length, riskPct, rule])
  if (coins.some((s) => !calls[`${s}:${rule}`])) return null
  let first = Infinity
  let last = 0
  for (const f of fills) {
    first = Math.min(first, f.open)
    last = Math.max(last, f.close)
  }
  const years = (last - Math.max(REPLAY_FROM, first)) / (365.25 * 86_400_000)
  const perYear = (run.growth ** (1 / Math.max(years, 0.5)) - 1) * 100
  return (
    <p className="mt-2 text-[#C5CCD8]">
      Taking every {rule === 'slow' ? 'big trade' : 'fast trade'} on {coins.length} coins for {years.toFixed(1)} years, about {(fills.length / years / 52).toFixed(0)} a week, risking {riskPct}% each: $100 became ${(100 * run.growth).toFixed(0)}, about {perYear >= 0 ? '+' : ''}{perYear.toFixed(0)}% a year after fees. Worst fall {(run.worst * 100).toFixed(0)}%.
    </p>
  )
}
