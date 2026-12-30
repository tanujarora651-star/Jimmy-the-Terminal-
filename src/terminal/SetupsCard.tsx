import { useMemo, useState } from 'react'
import { REPLAY_FROM, RULES, portfolio, type Call, type Fill, type RuleId } from '../core/call'
import type { Sym } from '../core/events'
import type { RuleTest } from '../core/guard'
import { formatPrice } from '../venues/tfguard'
import { callStatus, sideWord, statusText, type CallStatus } from './CallCard'

export interface CoinCall {
  call: Call | null
  test: RuleTest | null
  fills: Fill[]
}

export type CallKey = `${Sym}:${RuleId}`
export type Calls = Partial<Record<CallKey, CoinCall>>

const IDS: RuleId[] = ['scalp', 'fast', 'slow']
const NAME: Record<RuleId, string> = { scalp: 'Scalps (practice)', fast: 'Fast trades', slow: 'Big trades' }

/** An answer is used until half a candle after the next one was due. */
export const isFresh = (call: Call, now = Date.now()) => now - call.decidedAt < RULES[call.rule].step * 1.5

const RANK: Record<CallStatus, number> = { NOW: 0, 'COME BACK': 1, WAITING: 2, LOCKED: 3, 'TOO LATE': 4, 'STOPPED OUT': 5 }
const RISKS = [0.1, 0.25, 0.5]
const SHOWN = 5

/** Every coin's fast and slow setups, best first: open now, then the ones closest to their zone. */
export function rankSetups(syms: Sym[], calls: Calls, marks: Partial<Record<Sym, number>>, pause: string, guardOn: boolean, now = Date.now()) {
  return syms
    .flatMap((sym) =>
      IDS.flatMap((rule) => {
        const { call, test } = calls[`${sym}:${rule}`] ?? {}
        if (!call || !isFresh(call, now)) return []
        const mark = marks[sym]
        const [low, high] = call.zone
        const away = !mark ? Infinity : mark > high ? (mark - high) / mark : mark < low ? (low - mark) / mark : 0
        return [{ sym, call, status: callStatus(call, test ?? null, pause, guardOn, mark, now), away: away * 100, up: Boolean(mark && mark < low) }]
      }),
    )
    .sort((a, b) => RANK[a.status] - RANK[b.status] || a.away - b.away)
}

export function SetupsCard({ rows, loading, coins, calls, sym, rule, riskPct, onRisk, onOpen }: {
  rows: ReturnType<typeof rankSetups>
  /** Setups still being worked out. */
  loading: number
  /** Coins counted in the record. */
  coins: Sym[]
  calls: Calls
  sym: Sym
  rule: RuleId
  riskPct: number
  onRisk: (pct: number) => void
  onOpen: (sym: Sym) => void
}) {
  const [all, setAll] = useState(false)
  const open = rows.filter((r) => r.status === 'NOW')
  const sameSide = open.length > 1 && open.every((r) => r.call.side === open[0]!.call.side)
  return (
    <section data-setups="1" className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">{NAME[rule]}</h2>
        <span className="text-[11px] text-[#8A94A6]">{loading ? `checking ${loading} more…` : 'all coins'}</span>
        <span className={`ml-auto text-sm font-bold ${open.length && rule !== 'scalp' ? 'text-[#00F5A0]' : 'text-[#FFB800]'}`}>{open.length ? `${open.length} OPEN NOW` : 'NONE OPEN'}</span>
      </div>
      <div className="mt-2 space-y-1">
        {(all ? rows : rows.slice(0, Math.max(SHOWN, open.length))).map((r) => (
          <button key={`${r.sym}:${r.call.rule}`} data-setup={`${r.sym}:${r.call.rule}`} onClick={() => onOpen(r.sym)} className={`w-full rounded-xl px-3 py-2 text-left text-xs ${r.sym === sym ? 'bg-[#171E2B] ring-1 ring-white/15' : 'bg-[#101826]'}`}>
            <span className="flex items-center gap-2">
              <span className="font-semibold">{r.sym}</span>
              <span className={`font-semibold ${r.call.side === 'LONG' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}>{sideWord(r.call.side)}</span>
              <span className={`ml-auto font-semibold ${r.status === 'NOW' && rule !== 'scalp' ? 'text-[#00F5A0]' : r.status === 'NOW' || r.status === 'COME BACK' || r.status === 'WAITING' ? 'text-[#FFB800]' : 'text-[#8A94A6]'}`}>{statusText(r.call, r.status)}</span>
            </span>
            <span className="num mt-0.5 flex justify-between gap-2 text-[11px] text-[#8A94A6]">
              <span>Zone {formatPrice(r.sym, r.call.zone[0])}–{formatPrice(r.sym, r.call.zone[1])}</span>
              <span>{r.away === 0 ? (r.status === 'WAITING' ? 'not confirmed yet' : 'in zone') : Number.isFinite(r.away) ? `${r.away.toFixed(1)}% ${r.up ? 'above' : 'below'} price` : ''}</span>
            </span>
          </button>
        ))}
        {!rows.length ? <p className="text-xs text-[#8A94A6]">Checking the coins. This takes a few seconds.</p> : null}
      </div>
      {rows.length > SHOWN ? <button className="mt-2 h-9 w-full rounded-xl bg-[#171E2B] text-xs" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${rows.length} setups`}</button> : null}
      {sameSide ? <p className="mt-2 text-[11px] text-[#FFB800]">These coins often move together. Several {sideWord(open[0]!.call.side)}s at once act like one bigger bet.</p> : null}
      <Record rule={rule} coins={coins} calls={calls} riskPct={riskPct} onRisk={onRisk} />
    </section>
  )
}

function Record({ rule, coins, calls, riskPct, onRisk }: { rule: RuleId; coins: Sym[]; calls: Calls; riskPct: number; onRisk: (pct: number) => void }) {
  const fills = coins.flatMap((s) => calls[`${s}:${rule}`]?.fills ?? [])
  const run = useMemo(() => portfolio(fills, riskPct / 100), [fills.length, riskPct, rule])
  // Half the coins would give a flattering or a harsh picture, so the record waits for all of them.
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
    <div data-goal="1" className="mt-3 border-t border-white/10 pt-3 text-xs">
      <h3 className="text-sm font-semibold">Profit and risk</h3>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {RISKS.map((pct) => (
          <button key={pct} aria-pressed={riskPct === pct} onClick={() => onRisk(pct)} className={`h-10 rounded-xl text-xs font-semibold ${riskPct === pct ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#101826] text-[#8A94A6]'}`}>
            {pct}% a trade
          </button>
        ))}
      </div>
      <p className="mt-2 text-[#C5CCD8]">
        Taking every {rule === 'slow' ? 'big trade' : rule === 'fast' ? 'fast trade' : 'scalp'} on {coins.length} coins for {years.toFixed(1)} years, about {(fills.length / years / 52).toFixed(0)} a week, risking {riskPct}% each: $100 became ${(100 * run.growth).toFixed(0)}, about {perYear >= 0 ? '+' : ''}{perYear.toFixed(0)}% a year after fees.
      </p>
      <p className="mt-1 text-[#FFB800]">Worst fall on the way: {(run.worst * 100).toFixed(0)}%. Best month {(run.best * 100).toFixed(0)}%, worst month {(run.worstMonth * 100).toFixed(0)}%.</p>
      <p className="mt-1 text-[11px] text-[#8A94A6]">{rule === 'scalp' ? 'Scalps were only about break-even in our tests, so use these to practice only.' : 'Taking fast and big trades together makes the worst fall bigger.'} Past results, not a promise. $100 to $10,000 in a month is far beyond this. Practice with paper money.</p>
    </div>
  )
}
