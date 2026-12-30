import { CALL_STEP, PLAN_RISK, sizeFor, type Call, type Side } from '../core/call'
import { MIN_NEWEST, MIN_OLDER, type RuleTest } from '../core/guard'
import { formatPrice } from '../venues/tfguard'

export const sideWord = (side: Side) => (side === 'LONG' ? 'BUY' : 'SELL')

/** True only for a fresh entry that the guard allows and that price has not already run through. */
export function callIsOpen(call: Call | null, test: RuleTest | null, pause: string, guardOn: boolean, mark?: number): boolean {
  if (!call || call.state !== 'SIGNAL') return false
  if (guardOn && (test?.verdict !== 'PROVEN' || pause)) return false
  return !pastStop(call, mark)
}

function pastStop(call: Call, mark?: number): boolean {
  return Boolean(mark && (call.side === 'LONG' ? mark <= call.stop : mark >= call.stop))
}

/** The short status on the chart and card. Only an allowed fresh entry reads as a go-ahead. */
export function callStatus(call: Call, open: boolean, mark?: number): string {
  if (open) return `${sideWord(call.side)} NOW`
  if (call.state !== 'WAITING' && pastStop(call, mark)) return 'STOPPED OUT'
  if (call.state === 'RUNNING') return 'ALREADY RUNNING'
  return call.state === 'SIGNAL' ? 'LOCKED' : 'WAITING'
}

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

const GOAL = { start: 100, target: 10_000, days: 30 }
const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const when = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** What $100 became over the whole test when each trade risked the same share, and the worst fall on the way. */
export function growth(test: RuleTest, start: number, share: number): { end: number; worst: number } {
  let end = start
  let peak = start
  let worst = 0
  for (let i = 1; i < test.equity.length; i++) {
    end *= 1 + share * (test.equity[i]! - test.equity[i - 1]!)
    peak = Math.max(peak, end)
    worst = Math.max(worst, 1 - end / peak)
  }
  return { end, worst }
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
  const go = callIsOpen(call, test, pause, guardOn, mark)
  const tone = go ? (call!.side === 'LONG' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]') : 'text-[#FFB800]'
  const title = failed && !call ? 'NO DATA' : !call ? 'THINKING…' : go ? `${sideWord(call.side)}${guardOn ? '' : ' · PRACTICE'}` : 'NO NEW TRADE'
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
      <ul className="mt-2 space-y-1">
        {[...(call?.checks ?? []), proof].map((check) => (
          <li key={check.name} className="flex items-baseline gap-2 text-xs">
            <span aria-hidden="true" className={check.ok ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{check.ok ? '✓' : '✕'}</span>
            <span className="shrink-0">{check.name}<span className="sr-only">{check.ok ? ': yes' : ': no'}</span></span>
            <span className="num ml-auto text-right text-[11px] text-[#8A94A6]">{check.detail}</span>
          </li>
        ))}
      </ul>
      {call ? <Plan sym={sym} call={call} open={go} locked={!proof.ok && guardOn ? proof.detail : ''} mark={mark} onUse={() => onUse(call)} /> : null}
      {test && test.equity.length > 1 ? <Record test={test} /> : null}
    </section>
  )
}

function Plan({ sym, call, open, locked, mark, onUse }: { sym: string; call: Call; open: boolean; locked: string; mark?: number; onUse: () => void }) {
  const price = (n: number) => formatPrice(sym, n)
  const word = sideWord(call.side)
  const long = call.side === 'LONG'
  const status = callStatus(call, open, mark)
  const waiting = call.state === 'WAITING'
  const about = waiting ? 'about ' : ''
  const size = sizeFor(GOAL.start, call.entry, call.stop, call.target)
  const result = !waiting && mark ? ((mark - call.entry) * (long ? 1 : -1)) / Math.abs(call.entry - call.stop) : 0
  const rows = [
    [waiting ? `${word} near` : `${word} price`, about + price(call.entry)],
    ['Stop (get out, small loss)', about + price(call.stop)],
    ['Big target', about + price(call.target)],
    ...(waiting ? [] : [[`Get out if a 4H candle closes ${long ? 'below' : 'above'}`, price(call.exitLine)]]),
  ]
  return (
    <div data-plan="1" className="mt-3 border-t border-white/10 pt-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">{waiting ? 'Next plan' : 'This plan'}: <span className={long ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{word}</span></h3>
        <span className={`ml-auto text-xs font-semibold ${open ? (long ? 'text-[#00F5A0]' : 'text-[#FF3B6B]') : 'text-[#FFB800]'}`}>{status}</span>
      </div>
      <p className="mt-1 text-xs text-[#C5CCD8]">
        {status === 'STOPPED OUT' ? 'Price passed the stop. The next plan comes after this 4H candle closes.'
          : open ? 'Every check passed on the last 4H candle. It can still lose: about 7 in 10 trades like this do.'
          : waiting ? `Do not enter yet. ${call.waitingFor}.`
          : call.state === 'SIGNAL' ? `Do not enter. ${locked || 'The rule is locked'}.`
          : `Started ${when(call.since!)}, now ${result >= 0 ? '+' : ''}${result.toFixed(1)}R. Do not chase it. Wait for the next one.`}
      </p>
      <dl className="mt-2 space-y-1 text-xs">
        {rows.map(([name, value]) => (
          <div key={name} className="flex justify-between gap-3">
            <dt className="text-[#8A94A6]">{name}</dt>
            <dd className="num shrink-0">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-[#C5CCD8]">
        With a ${GOAL.start} account: position {usd(size.position)}. The stop is wide, so the position is small. Stop loses about {usd(size.loss)}, big target makes about {usd(size.gain)}.
      </p>
      {open ? <button className="mt-2 h-10 w-full rounded-xl bg-[#F3F6FA] text-sm font-semibold text-[#05070D]" onClick={onUse}>Fill paper ticket</button> : null}
    </div>
  )
}

/** What this rule really did, next to the goal, so the gap is plain. */
function Record({ test }: { test: RuleTest }) {
  const years = (test.candles * CALL_STEP) / (365.25 * 86_400_000)
  const { end, worst } = growth(test, GOAL.start, PLAN_RISK)
  const daily = ((GOAL.target / GOAL.start) ** (1 / GOAL.days) - 1) * 100
  return (
    <div data-goal="1" className="mt-3 border-t border-white/10 pt-3 text-xs">
      <h3 className="text-sm font-semibold">What this rule really did</h3>
      <p className="mt-1 text-[#C5CCD8]">
        Last {years.toFixed(1)} years, risking {PLAN_RISK * 100}% a trade: {usd(GOAL.start)} became {usd(end)}. Worst fall on the way: {(worst * 100).toFixed(0)}%. It won {(test.winRate * 100).toFixed(0)}% of trades, and the average win was {test.payoff.toFixed(1)} times the average loss.
      </p>
      <p className="mt-1 text-[#8A94A6]">
        ${GOAL.start} to ${GOAL.target.toLocaleString('en-US')} in {GOAL.days} days needs +{daily.toFixed(1)}% every day. Nothing tested here comes close. Practice with paper money.
      </p>
    </div>
  )
}
