import type { Call } from '../core/call'
import { MIN_NEWEST, MIN_OLDER, type RuleTest } from '../core/guard'
import { formatPrice } from '../venues/tfguard'

export function callIsOpen(call: Call | null, test: RuleTest | null, pause: string, guardOn: boolean): boolean {
  return Boolean(call?.side && call.setup && (!guardOn || (test?.verdict === 'PROVEN' && !pause)))
}

export function CallCard({ sym, call, test, failed, pause, guardOn, mark, onUse }: {
  sym: string
  call: Call | null
  test: RuleTest | null
  failed: boolean
  pause: string
  guardOn: boolean
  mark?: number
  onUse: (call: Call) => void
}) {
  const open = callIsOpen(call, test, pause, guardOn)
  const trades = test ? test.older.trades + test.newest.trades : 0
  const net = test ? test.older.netR + test.newest.netR : 0
  const setup = call?.setup ?? null
  const broken = Boolean(setup && mark && (call!.side === 'LONG' ? mark <= setup.sl : mark >= setup.sl))
  const inZone = Boolean(setup && mark && mark >= setup.entryZone[0] && mark <= setup.entryZone[1])
  const go = open && !broken
  const title = failed ? 'NO DATA' : !call ? 'THINKING…' : go ? `${call.side}${guardOn ? '' : ' · PRACTICE'}` : 'NO TRADE'
  const tone = go ? (call!.side === 'LONG' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]') : 'text-[#FFB800]'
  const proof = {
    name: 'Proven on past prices',
    ok: test?.verdict === 'PROVEN' && !pause,
    detail: pause || (test ? `${trades} trades, ${net >= 0 ? '+' : ''}${net.toFixed(1)}R after fees${trades < MIN_OLDER + MIN_NEWEST ? ', too few' : ''}` : failed ? 'Could not load' : 'Testing…'),
  }
  return (
    <section data-call="1" className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Final answer</h2>
        <span className="text-[11px] text-[#8A94A6]">{sym} · all timeframes</span>
        <span className={`ml-auto text-base font-bold ${tone}`}>{title}</span>
      </div>
      {go && setup ? (
        <>
          <p className="mt-1 text-xs text-[#8A94A6]">
            {inZone ? 'Price is in the entry area now.' : `Wait for ${formatPrice(sym, setup.entryZone[0])}–${formatPrice(sym, setup.entryZone[1])}.`} It can still lose. Risk only the stop amount.
          </p>
          <div className="num mt-2 grid grid-cols-3 gap-2 text-xs">
            {([['Entry', setup.entry], ['Stop', setup.sl], ['Target', setup.tps[0]]] as const).map(([label, value]) => (
              <div key={label} className="rounded-xl bg-[#101826] p-2">
                <div className="text-[10px] text-[#8A94A6]">{label}</div>
                <div className="mt-0.5">{formatPrice(sym, value)}</div>
              </div>
            ))}
          </div>
          <button className="mt-2 h-10 w-full rounded-xl bg-[#F3F6FA] text-sm font-semibold text-[#05070D]" onClick={() => onUse(call!)}>Fill paper ticket</button>
        </>
      ) : null}
      <ul className="mt-2 space-y-1">
        {[...(call?.checks ?? []), proof].map((check) => (
          <li key={check.name} className="flex items-baseline gap-2 text-xs">
            <span aria-hidden="true" className={check.ok ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{check.ok ? '✓' : '✕'}</span>
            <span className="shrink-0">{check.name}<span className="sr-only">{check.ok ? ': yes' : ': no'}</span></span>
            <span className="num ml-auto text-right text-[11px] text-[#8A94A6]">{check.detail}</span>
          </li>
        ))}
      </ul>
      {!go && call ? <p className="mt-2 text-[11px] text-[#8A94A6]">A trade shows here only when every line is ticked. No trade is certain, even then.</p> : null}
    </section>
  )
}
