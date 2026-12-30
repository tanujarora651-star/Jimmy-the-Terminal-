import { CALL_STEP, PLAN_RISK, sizeFor, TEST_WARMUP, type Call, type Plan } from '../core/call'
import { MIN_NEWEST, MIN_OLDER, type RuleTest } from '../core/guard'
import { formatPrice } from '../venues/tfguard'

export function callIsOpen(call: Call | null, test: RuleTest | null, pause: string, guardOn: boolean): boolean {
  return Boolean(call?.side && call.setup && (!guardOn || (test?.verdict === 'PROVEN' && !pause)))
}

export const sideWord = (side: 'LONG' | 'SHORT') => (side === 'LONG' ? 'BUY' : 'SELL')

const signed = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}R`

/** Says which part of the test is holding the rule back, so a positive total never looks like a pass. */
export function proofText(test: RuleTest): string {
  const { older, newest } = test
  const trades = older.trades + newest.trades
  const why =
    older.netR <= 0 ? `older part ${signed(older.netR)}`
    : newest.netR <= 0 ? `newest part ${signed(newest.netR)}`
    : older.trades < MIN_OLDER ? `only ${older.trades} of ${MIN_OLDER} older trades`
    : newest.trades < MIN_NEWEST ? `only ${newest.trades} of ${MIN_NEWEST} newest trades`
    : ''
  return `${trades} trades, ${signed(older.netR + newest.netR)} after fees${why ? `, ${why}` : ''}`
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
  const setup = call?.setup ?? null
  const broken = Boolean(setup && mark && (call!.side === 'LONG' ? mark <= setup.sl : mark >= setup.sl))
  const inZone = Boolean(setup && mark && mark >= setup.entryZone[0] && mark <= setup.entryZone[1])
  const go = open && !broken
  const title = failed ? 'NO DATA' : !call ? 'THINKING…' : go ? `${sideWord(call.side!)}${guardOn ? '' : ' · PRACTICE'}` : 'NO TRADE'
  const tone = go ? (call!.side === 'LONG' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]') : 'text-[#FFB800]'
  const proof = {
    name: 'Proven on past prices',
    ok: test?.verdict === 'PROVEN' && !pause,
    detail: pause || (test ? proofText(test) : failed ? 'Could not load' : 'Testing…'),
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
      {call ? <PlanSteps sym={sym} plan={call.plan} mark={mark} proven={proof.ok} proof={proof.detail} /> : null}
      {test ? <Goal test={test} /> : null}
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

const GOAL = { start: 100, target: 10_000, days: 30 }
const usd = (n: number) => `$${n.toFixed(2)}`

function PlanSteps({ sym, plan, mark, proven, proof }: { sym: string; plan: Plan | null; mark?: number; proven: boolean; proof: string }) {
  if (!plan) {
    return (
      <div data-plan="1" className="mt-3 border-t border-white/10 pt-3">
        <h3 className="text-sm font-semibold">Next plan</h3>
        <p className="mt-1 text-xs text-[#8A94A6]">No clean area to buy or sell right now. The app looks again every 15 minutes.</p>
      </div>
    )
  }
  const long = plan.side === 'LONG'
  const [low, high] = plan.setup.entryZone
  const price = (n: number) => formatPrice(sym, n)
  const state = planState(plan, mark, proven && !plan.missing.length)
  const word = sideWord(plan.side)
  const size = sizeFor(GOAL.start, plan.side, plan.setup)
  const waiting = [
    ...(state.inZone ? [] : [`Price must ${mark != null && mark > high ? 'drop' : 'rise'} to ${price(low)}–${price(high)}`]),
    ...plan.missing,
    ...(proven ? [] : [`The rule must prove itself (${proof})`]),
  ]
  const levels = [
    [`${word} between`, `${price(low)}–${price(high)}`],
    ['Stop (get out, small loss)', price(plan.setup.sl)],
    ['Target 1 (take profit)', price(plan.setup.tps[0])],
    ['Target 2', price(plan.setup.tps[1])],
  ]
  return (
    <div data-plan="1" className="mt-3 border-t border-white/10 pt-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">Next plan: <span className={long ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{word}</span></h3>
        <span className={`ml-auto text-xs font-semibold ${state.broken ? 'text-[#FF3B6B]' : state.text === 'NOT ACTIVE' ? 'text-[#FFB800]' : 'text-[#00F5A0]'}`}>{state.text}</span>
      </div>
      {state.broken ? (
        <p className="mt-1 text-xs text-[#8A94A6]">Price went past the stop before the plan started. A new plan comes with the next 15-minute candle.</p>
      ) : (
        <>
          <dl className="mt-2 space-y-1 text-xs">
            {levels.map(([name, value]) => (
              <div key={name} className="flex justify-between gap-3">
                <dt className="text-[#8A94A6]">{name}</dt>
                <dd className="num">{value}</dd>
              </div>
            ))}
          </dl>
          {size.gain > 0 ? (
            <p className="mt-2 text-xs text-[#C5CCD8]">
              With a ${GOAL.start} account: position {usd(size.position)} ({(size.position / GOAL.start).toFixed(1)}x). Stop loses about {usd(size.loss)}, target 1 makes about {usd(size.gain)} after fees.
            </p>
          ) : <p className="mt-2 text-xs text-[#FFB800]">Target 1 is too close: fees would eat the profit. Skip this one.</p>}
          {waiting.length ? (
            <>
              <p className="mt-2 text-xs font-semibold">Do not enter yet. Still waiting for:</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-[#C5CCD8]">
                {waiting.map((need) => <li key={need}>{need}</li>)}
              </ul>
            </>
          ) : null}
        </>
      )}
    </div>
  )
}

/** The goal next to what this rule really did, so the gap is plain. */
function Goal({ test }: { test: RuleTest }) {
  const net = test.older.netR + test.newest.netR
  const days = Math.round(((test.candles - TEST_WARMUP) * CALL_STEP) / 86_400_000)
  const daily = ((GOAL.target / GOAL.start) ** (1 / GOAL.days) - 1) * 100
  return (
    <div data-goal="1" className="mt-3 border-t border-white/10 pt-3 text-xs">
      <h3 className="text-sm font-semibold">Your goal: ${GOAL.start} to ${GOAL.target.toLocaleString('en-US')} in {GOAL.days} days</h3>
      <p className="mt-1 text-[#C5CCD8]">Needs +{daily.toFixed(1)}% every single day.</p>
      <p className="mt-1 text-[#C5CCD8]">This rule, risking {PLAN_RISK * 100}% a trade over the last {days} days: ${GOAL.start} would be about {usd(GOAL.start * (1 + PLAN_RISK * net))}.</p>
      <p className="mt-1 text-[11px] text-[#8A94A6]">Risking more to close that gap usually empties the account. Practice with paper money.</p>
    </div>
  )
}
