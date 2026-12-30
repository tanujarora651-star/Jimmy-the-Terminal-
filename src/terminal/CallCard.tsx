import type { Call, Plan } from '../core/call'
import { MIN_NEWEST, MIN_OLDER, type RuleTest } from '../core/guard'
import { formatPrice } from '../venues/tfguard'

export function callIsOpen(call: Call | null, test: RuleTest | null, pause: string, guardOn: boolean): boolean {
  return Boolean(call?.side && call.setup && (!guardOn || (test?.verdict === 'PROVEN' && !pause)))
}

export function CallCard({ sym, call, test, failed, pause, guardOn, mark, planIndex, onPlan, onUse }: {
  planIndex: number
  onPlan: (index: number) => void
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
      {call?.plans.length ? <PlanSteps sym={sym} plans={call.plans} index={Math.min(planIndex, call.plans.length - 1)} onPlan={onPlan} mark={mark} proven={proof.ok} proof={proof.detail} /> : null}
    </section>
  )
}

/** Where a plan stands now, in words that never read as a go-ahead while something is missing. */
export function planState(plan: Plan, mark: number | undefined, open: boolean): { text: string; broken: boolean; inZone: boolean } {
  const long = plan.side === 'LONG'
  const [low, high] = plan.setup.entryZone
  const broken = Boolean(mark && (long ? mark <= plan.setup.sl : mark >= plan.setup.sl))
  const inZone = Boolean(mark && mark >= low && mark <= high)
  if (broken) return { text: 'CANCELLED', broken, inZone }
  return { text: open ? (inZone ? 'ACTIVE' : 'WAITING FOR PRICE') : 'NOT ACTIVE', broken, inZone }
}

function PlanSteps({ sym, plans, index, onPlan, mark, proven, proof }: { sym: string; plans: Plan[]; index: number; onPlan: (index: number) => void; mark?: number; proven: boolean; proof: string }) {
  const plan = plans[index]!
  const long = plan.side === 'LONG'
  const [low, high] = plan.setup.entryZone
  const price = (n: number) => formatPrice(sym, n)
  const state = planState(plan, mark, proven && !plan.missing.length)
  const above = mark != null && mark > high
  const steps = [
    state.inZone ? `Price is in the ${long ? 'buy' : 'sell'} area ${price(low)}–${price(high)}.` : `Wait for price to ${above ? 'drop' : 'rise'} to ${price(low)}–${price(high)}.`,
    ...plan.missing.map((need) => `${need}.`),
    ...(proven ? [] : [`The rule must prove itself (now ${proof}).`]),
    `Then: stop ${price(plan.setup.sl)}, target 1 ${price(plan.setup.tps[0])}, target 2 ${price(plan.setup.tps[1])}.`,
    `Cancelled if price goes ${long ? 'below' : 'above'} ${price(plan.setup.sl)} first.`,
  ]
  return (
    <div data-plan="1" className="mt-3 border-t border-white/10 pt-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">Next plan on the chart</h3>
        <span className={`ml-auto text-xs font-semibold ${state.broken ? 'text-[#FF3B6B]' : state.text === 'NOT ACTIVE' ? 'text-[#FFB800]' : 'text-[#00F5A0]'}`}>{state.text}</span>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {plans.map((row, i) => (
          <button key={row.side} aria-pressed={i === index} onClick={() => onPlan(i)} className={`h-10 rounded-xl text-xs font-semibold ${i === index ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#101826] text-[#8A94A6]'}`}>
            Plan {i === 0 ? 'A' : 'B'}: {row.side}
          </button>
        ))}
      </div>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-[#C5CCD8]">
        {steps.map((step) => <li key={step}>{step}</li>)}
      </ol>
      <p className="mt-2 text-[11px] text-[#8A94A6]">This is what the app is waiting for, not a signal to enter. It updates every 15 minutes.</p>
    </div>
  )
}
