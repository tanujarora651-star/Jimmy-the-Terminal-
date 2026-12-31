import { RULES, openResult, type Call, type RuleId, type Side } from '../core/call'
import { isFresh, sideWord, stepFor, stepText, when, type CoinCall } from '../core/steps'
import { formatPrice } from '../venues/tfguard'

export const tone = (side: Side) => (side === 'LONG' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]')
/** Paper result with $1 at risk, so 1R is one dollar. */
export const dollars = (r: number) => `${r >= 0 ? '+' : '−'}$${Math.abs(r).toFixed(2)}`
export const resultTone = (r: number) => (r >= 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]')

export function CallCard({ sym, row, failed, pause, mark, rule, onUse }: {
  sym: string
  row: CoinCall | undefined
  failed: boolean
  pause: string
  mark?: number
  rule: RuleId
  onUse: (call: Call) => void
}) {
  const call = row?.call && isFresh(row.call) ? row.call : null
  const { step, why } = stepFor(row, pause, mark)
  const price = (n: number) => formatPrice(sym, n)
  const live = call && call.state !== 'WAITING' && step !== 'NOTHING' ? call : null
  const ended = step === 'EXIT' && !live ? row?.log[0] : null
  const side = live?.side ?? ended?.side ?? 'LONG'
  const lost = Math.round((1 - (row?.test?.winRate ?? 0)) * 10)
  const color = step === 'ENTER' ? tone(side) : step === 'EXIT' ? 'text-[#FFB800]' : step === 'HOLD' ? 'text-[#F3F6FA]' : 'text-[#8A94A6]'
  const rows = live
    ? [
        [step === 'ENTER' ? `${sideWord(side)} between` : `Entry, ${when(live.since!)}`, step === 'ENTER' ? `${price(live.zone[0])}–${price(live.zone[1])}` : price(live.entry)],
        ['Stop (get out, loss)', price(live.stop)],
        [`Get out if a ${RULES[rule].candle} candle closes ${side === 'LONG' ? 'below' : 'above'}`, price(live.exitLine)],
        ['Target (get out, big win)', price(live.target)],
      ]
    : ended ? [['Entry', price(ended.entry)], ['Exit', price(ended.exit)]] : []
  const result = live ? (mark ? openResult(live, mark) : null) : ended?.r ?? null
  return (
    <section data-call="1" className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <p className="text-[11px] text-[#8A94A6]">{sym} · {rule === 'slow' ? 'big trade' : 'fast trade'} · paper only</p>
      <h2 data-step={step} className={`mt-1 text-2xl font-bold ${color}`}>{call ? stepText(step, side) : failed ? 'NO DATA' : 'LOADING…'}</h2>
      <p className="mt-1 text-xs text-[#C5CCD8]">{failed && !call ? 'Could not load prices. The app tries again in a minute.' : why}{step === 'HOLD' && live ? `${price(live.exitLine)}.` : ''}</p>
      {rows.length ? (
        <dl className="mt-2 space-y-1 border-t border-white/10 pt-2 text-xs">
          {rows.map(([name, value]) => (
            <div key={name} className="flex justify-between gap-3">
              <dt className="text-[#8A94A6]">{name}</dt>
              <dd className="num shrink-0">{value}</dd>
            </div>
          ))}
          {result != null ? (
            <div className="flex justify-between gap-3">
              <dt className="text-[#8A94A6]">{live ? 'Paper result now' : 'Paper result'}, $1 at risk</dt>
              <dd className={`num shrink-0 font-semibold ${resultTone(result)}`}>{dollars(result)}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {step === 'ENTER' && live ? (
        <>
          <p className="mt-2 text-[11px] text-[#FFB800]">About {lost} in 10 trades like this lose.</p>
          <button className="mt-2 h-10 w-full rounded-xl bg-[#F3F6FA] text-sm font-semibold text-[#05070D]" onClick={() => onUse(live)}>Fill paper ticket</button>
        </>
      ) : null}
    </section>
  )
}
