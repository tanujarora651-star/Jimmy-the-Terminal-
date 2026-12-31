import type { RuleId } from '../core/call'
import type { Sym } from '../core/events'
import { IDS, activeTrades, nextSetups, sideWord, type Calls } from '../core/steps'
import { formatPrice } from '../venues/tfguard'
import { tone } from './CallCard'

const KIND: Record<RuleId, string> = { fast: 'Fast', slow: 'Big' }
const SHOWN = 3

/** What the rules decided over every coin, and what they are waiting for. It never lists a trade that did not pass. */
export function BrainCard({ syms, calls, marks, pause, onOpen }: {
  syms: Sym[]
  calls: Calls
  marks: Partial<Record<Sym, number>>
  pause: string
  onOpen: (sym: Sym, rule: RuleId) => void
}) {
  const active = activeTrades(syms, calls, marks, pause)
  const enter = active.filter((t) => t.step === 'ENTER')
  const next = nextSetups(syms, calls, marks)
  const total = syms.length * IDS.length
  const checked = syms.reduce((n, s) => n + IDS.filter((rule) => calls[`${s}:${rule}`]).length, 0)
  const failed = syms.reduce((n, s) => n + IDS.filter((rule) => calls[`${s}:${rule}`]?.test && calls[`${s}:${rule}`]!.test!.verdict !== 'PROVEN').length, 0)
  return (
    <section data-brain="1" className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <h2 className="text-sm font-semibold">What the brain decided</h2>
      <p className="mt-1 text-xs text-[#C5CCD8]">
        {checked < total
          ? `Checking setups: ${checked} of ${total} done.`
          : `Checked ${total} setups on ${syms.length} markets: ${enter.length} to enter, ${active.length - enter.length} already running, ${next.length} waiting, ${failed} failed the test.`}
      </p>
      {pause ? <p className="mt-1 text-xs text-[#FFB800]">{pause}</p> : null}
      {enter.length ? (
        <div className="mt-2 space-y-1">
          <h3 className="text-xs font-semibold">Open to enter, on paper</h3>
          {enter.map((t) => (
            <button key={`${t.sym}:${t.rule}`} data-enter={`${t.sym}:${t.rule}`} onClick={() => onOpen(t.sym, t.rule)} className="w-full rounded-xl bg-[#101826] px-3 py-2 text-left text-xs ring-1 ring-white/15">
              <span className="flex items-center gap-2">
                <span className="font-semibold">{t.sym}</span>
                <span className={`font-semibold ${tone(t.call.side)}`}>ENTER {sideWord(t.call.side)}</span>
                <span className="ml-auto text-[11px] text-[#8A94A6]">{KIND[t.rule]}</span>
              </span>
              <span className="num mt-1 flex justify-between gap-2 text-[11px] text-[#8A94A6]">
                <span>{formatPrice(t.sym, t.call.zone[0])}–{formatPrice(t.sym, t.call.zone[1])}</span>
                <span>Stop {formatPrice(t.sym, t.call.stop)}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {next.length ? (
        <div className="mt-2 space-y-1">
          <h3 className="text-xs font-semibold">{enter.length ? 'Next in line' : 'No new entry yet. Closest setups'}</h3>
          {next.slice(0, SHOWN).map((n) => (
            <button key={`${n.sym}:${n.rule}`} data-next={`${n.sym}:${n.rule}`} onClick={() => onOpen(n.sym, n.rule)} className="w-full rounded-xl bg-[#101826] px-3 py-2 text-left text-xs">
              <span className="flex items-center gap-2">
                <span className="font-semibold">{n.sym}</span>
                <span className={`font-semibold ${tone(n.call.side)}`}>{sideWord(n.call.side)}</span>
                <span className="text-[11px] text-[#8A94A6]">{KIND[n.rule]}</span>
                <span className="num ml-auto text-[11px] text-[#8A94A6]">{n.away.toFixed(1)}% from {formatPrice(n.sym, n.call.entry)}</span>
              </span>
              <span className="mt-1 block text-[11px] text-[#C5CCD8]">{n.call.waitingFor}.</span>
            </button>
          ))}
          <p className="text-[11px] text-[#8A94A6]">These are not trades yet. Most of them never become one.</p>
        </div>
      ) : null}
    </section>
  )
}
