import { RULES, leverageCheck, sizeFor, type Call, type RuleId, type Side } from '../core/call'
import { MIN_NEWEST, MIN_OLDER, type RuleTest } from '../core/guard'
import { planConfirmed } from '../core/plan'
import { formatPrice } from '../venues/tfguard'

export const sideWord = (side: Side) => (side === 'LONG' ? 'BUY' : 'SELL')

export type CallStatus = 'NOW' | 'COME BACK' | 'WAITING' | 'LOCKED' | 'TOO LATE' | 'STOPPED OUT'

/** Where a setup stands. NOW needs a proven rule, a valid entry and price inside the zone. Scalps are never proven, so they are always shown as practice. */
export function callStatus(call: Call, test: RuleTest | null, pause: string, guardOn: boolean, mark?: number, now = Date.now()): CallStatus {
  if (call.state !== 'WAITING') {
    if (mark && (call.side === 'LONG' ? mark <= call.stop : mark >= call.stop)) return 'STOPPED OUT'
    if (now >= (call.joinUntil ?? 0)) return 'TOO LATE'
  }
  if (call.rule === 'scalp' ? !test?.expectancy || Boolean(guardOn && pause) : guardOn && (test?.verdict !== 'PROVEN' || pause)) return 'LOCKED'
  if (call.state === 'WAITING') return 'WAITING'
  return mark && mark >= call.zone[0] && mark <= call.zone[1] ? 'NOW' : 'COME BACK'
}

export function statusText(call: Call, status: CallStatus): string {
  if (status === 'NOW') return `${call.rule === 'scalp' ? 'PRACTICE ' : ''}${sideWord(call.side)}${call.rule === 'scalp' ? '' : ' NOW'}`
  return status === 'COME BACK' ? 'WAIT FOR ZONE' : status
}

const signed = (n: number, digits = 1) => `${n >= 0 ? '+' : ''}${n.toFixed(digits)}R`

/** Says which part of the test is holding the rule back, so a positive total never looks like a pass. */
export function proofText(test: RuleTest): string {
  const { older, newest } = test
  const trades = older.trades + newest.trades
  if (!trades) return 'no long test for this market'
  const why =
    older.netR <= 0 ? `older part ${signed(older.netR)}`
    : newest.netR <= 0 ? `newest part ${signed(newest.netR)}`
    : older.trades < MIN_OLDER ? `only ${older.trades} of ${MIN_OLDER} older trades`
    : newest.trades < MIN_NEWEST ? `only ${newest.trades} of ${MIN_NEWEST} newest trades`
    : test.verdict !== 'PROVEN' ? 'but not over all coins'
    : ''
  return `${trades} trades, ${signed(older.netR + newest.netR)} after fees${why ? `, ${why}` : ''}`
}

const ACCOUNT = 100
const LEVERAGES = [10, 20, 40, 60]
const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const when = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const tone = (side: Side) => (side === 'LONG' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]')

export function CallCard({ sym, call, test, failed, pause, guardOn, mark, riskPct, leverage, onLeverage, rule, onUse }: {
  leverage: number
  onLeverage: (leverage: number) => void
  rule: RuleId
  sym: string
  call: Call | null
  test: RuleTest | null
  failed: boolean
  pause: string
  guardOn: boolean
  mark?: number
  riskPct: number
  onUse: (call: Call) => void
}) {
  const status = call ? callStatus(call, test, pause, guardOn, mark) : null
  const go = status === 'NOW'
  const title = failed && !call ? 'NO DATA' : !call ? 'THINKING…' : go ? (rule === 'scalp' || !guardOn ? `PRACTICE ${sideWord(call.side)}` : sideWord(call.side)) : 'NO TRADE YET'
  const proof = {
    name: 'Proven on past prices',
    ok: test?.verdict === 'PROVEN' && !pause,
    detail: pause || (test ? proofText(test) : failed ? 'Could not load' : 'Testing…'),
  }
  const price = (n: number) => formatPrice(sym, n)
  const started = call && planConfirmed(call)
  const checks = !call ? [] : started
    ? [
        call.checks[0]!,
        { name: `${call.state === 'READY' ? 'Order ready since' : 'Entry confirmed'} ${when(call.since!)}`, ok: true, detail: '' },
        { name: call.state === 'READY' ? 'Order still valid' : 'Entry still valid', ok: status !== 'TOO LATE' && status !== 'STOPPED OUT', detail: `Until ${when(call.joinUntil!)}` },
        { name: 'Price inside the zone', ok: Boolean(mark && mark >= call.zone[0] && mark <= call.zone[1]), detail: mark ? price(mark) : '' },
      ]
    : call.checks
  return (
    <section data-call="1" className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Final answer</h2>
        <span className="text-[11px] text-[#8A94A6]">{sym} · {rule === 'slow' ? 'big trade' : rule === 'fast' ? 'fast trade' : 'scalp'}</span>
        <span className={`ml-auto text-base font-bold ${go && rule !== 'scalp' ? tone(call!.side) : 'text-[#FFB800]'}`}>{title}</span>
      </div>
      <ul className="mt-2 space-y-1">
        {[...checks, proof].map((check) => (
          <li key={check.name} className="flex items-baseline gap-2 text-xs">
            <span aria-hidden="true" className={check.ok ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{check.ok ? '✓' : '✕'}</span>
            <span className="shrink-0">{check.name}<span className="sr-only">{check.ok ? ': yes' : ': no'}</span></span>
            <span className="num ml-auto text-right text-[11px] text-[#8A94A6]">{check.detail}</span>
          </li>
        ))}
      </ul>
      {call && status ? <Plan sym={sym} call={call} status={status} locked={proof.detail} mark={mark} riskPct={riskPct} leverage={leverage} onLeverage={onLeverage} test={test} onUse={() => onUse(call)} /> : null}
    </section>
  )
}

function Plan({ sym, call, status, locked, mark, riskPct, leverage, onLeverage, test, onUse }: { sym: string; call: Call; status: CallStatus; locked: string; mark?: number; riskPct: number; leverage: number; onLeverage: (leverage: number) => void; test: RuleTest | null; onUse: () => void }) {
  const price = (n: number) => formatPrice(sym, n)
  const word = sideWord(call.side)
  const candle = RULES[call.rule].candle
  const long = call.side === 'LONG'
  const waiting = call.state === 'WAITING'
  const scalp = call.rule === 'scalp'
  const lev = leverageCheck(sym, leverage, call.side, call.entry, call.stop)
  const lost = Math.round((1 - (test?.winRate ?? 0)) * 10)
  const zone = `${price(call.zone[0])}–${price(call.zone[1])}`
  const size = sizeFor(ACCOUNT, riskPct / 100, call.entry, call.stop, call.target)
  const advice: Record<CallStatus, string> = {
    NOW: scalp
      ? `Price is in the ${word.toLowerCase()} zone. Paper money only: on this coin the scalp made ${signed(test?.expectancy ?? 0, 2)} a trade after fees.`
      : `Price is in the ${word.toLowerCase()} zone. It can still lose: about ${lost} in 10 trades like this do.`,
    'COME BACK': `Do not enter yet. Price must ${mark && mark > call.zone[1] ? 'drop' : 'rise'} into ${zone}.`,
    WAITING: `Do not enter yet. ${call.waitingFor}. Stop and target are set only after that close confirms the entry.`,
    LOCKED: `Do not enter. This coin is locked: ${locked}.`,
    'TOO LATE': `This entry is more than ${scalp ? 'an hour' : call.rule === 'fast' ? '2 days' : '3 days'} old. Wait for the next one.`,
    'STOPPED OUT': `Price passed the stop. The next plan comes after this ${candle} candle closes.`,
  }
  const rows = waiting
    ? [
        ['When to enter', call.waitingFor],
        ...(mark ? [['Live price', price(mark)]] : []),
        ['Stop and target', 'After the entry confirms'],
      ]
    : [
        [`${word} zone`, zone],
        ['Stop (get out, small loss)', price(call.stop)],
        ...(call.first == null ? [] : [['Target 1 (optional)', price(call.first)]]),
        [scalp ? 'Target' : 'Big target', price(call.target)],
        ...(call.state === 'READY' ? (scalp ? [['Close it within', '24 hours']] : []) : scalp ? [['Close it by', when(call.closeBy!)]] : [[`Get out if a ${candle} candle closes ${long ? 'below' : 'above'}`, price(call.exitLine)]]),
      ]
  return (
    <div data-plan="1" data-plan-waiting={waiting ? '1' : '0'} className="mt-3 border-t border-white/10 pt-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">{waiting ? 'Next plan' : 'This plan'}: <span className={tone(call.side)}>{word}</span></h3>
        <span className={`ml-auto text-xs font-semibold ${status === 'NOW' ? tone(call.side) : 'text-[#FFB800]'}`}>{statusText(call, status)}</span>
      </div>
      <p className="mt-1 text-xs text-[#C5CCD8]">{advice[status]}</p>
      <dl className="mt-2 space-y-2 text-xs">
        {rows.map(([name, value]) => (
          waiting ? (
            <div key={name}>
              <dt className="text-[#8A94A6]">{name}</dt>
              <dd className="num mt-0.5 text-[#F3F6FA]">{value}</dd>
            </div>
          ) : (
            <div key={name} className="flex justify-between gap-3">
              <dt className="text-[#8A94A6]">{name}</dt>
              <dd className="num shrink-0">{value}</dd>
            </div>
          )
        ))}
      </dl>
      {waiting ? (
        <p className="mt-2 text-xs text-[#8A94A6]">Stop and target appear after the entry confirms. Until then, follow the wait condition and the live price.</p>
      ) : (
        <>
          <p className="mt-2 text-xs text-[#C5CCD8]">
            With a ${ACCOUNT} account at {riskPct}% risk: position {usd(size.position)}. Stop loses about {usd(size.loss)}, {call.first == null ? 'the target' : 'the big target'} makes about {usd(size.gain)}.
          </p>
          {call.first != null ? <p className="mt-1 text-xs text-[#8A94A6]">Target 1 is where you could close a third to feel safer. In tests that earned about 40% less, so the rule holds everything.</p> : null}
          <div data-leverage="1" className={`mt-2 rounded-xl p-2 text-xs ${lev.beforeStop ? 'bg-[#FF3B6B]/12' : 'bg-[#101826]'}`}>
            <div className="flex items-center gap-1">
              <span className="mr-auto font-semibold">Leverage</span>
              {LEVERAGES.map((n) => (
                <button key={n} aria-pressed={leverage === n} onClick={() => onLeverage(n)} className={`h-8 rounded-lg px-3 text-xs font-semibold ${leverage === n ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#171E2B] text-[#8A94A6]'}`}>{n}x</button>
              ))}
            </div>
            <p className={`mt-2 ${lev.beforeStop ? 'text-[#FF3B6B]' : 'text-[#C5CCD8]'}`}>
              At {leverage}x the exchange closes you at about {price(lev.liquidation)}. {lev.beforeStop ? `That is too close: your stop cannot protect you. ${lev.safe}x is the most this stop allows, and lower is safer.` : 'Your stop comes first.'}
            </p>
            <p className="mt-1 text-[#8A94A6]">Putting all ${ACCOUNT} in at {leverage}x: {lev.stopLoss >= 0.995 ? 'one losing trade takes all of it.' : `one stop loses about ${usd(ACCOUNT * lev.stopLoss)}.`}</p>
          </div>
        </>
      )}
      {status === 'NOW' ? <button className="mt-2 h-10 w-full rounded-xl bg-[#F3F6FA] text-sm font-semibold text-[#05070D]" onClick={onUse}>Fill paper ticket</button> : null}
    </div>
  )
}
