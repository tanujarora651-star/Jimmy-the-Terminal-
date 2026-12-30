import type { BlackBox, BoxOutcome } from '../core/blackbox'
import type { RuleTest } from '../core/guard'
import { formatPrice } from '../venues/tfguard'

function headline(box: BlackBox | null, outcome: BoxOutcome, touching: boolean): { text: string; tone: string; detail: string } {
  if (!box) return { text: 'NO BOX', tone: 'text-[#8A94A6]', detail: 'No tight cluster on this chart yet.' }
  if (box.state === 'FORMING') return { text: 'BOX FORMING', tone: 'text-[#F3F6FA]', detail: 'Candles are tight. Wait for a strong close outside the box.' }
  const tone = box.state === 'BUY' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'
  if (outcome === 'OPEN' || (outcome === 'WAITING' && touching)) return { text: `${box.state} TAP`, tone, detail: 'Price came back and tapped the box. The plan is running.' }
  if (outcome === 'WAITING') return { text: 'WAIT FOR TAP', tone: 'text-[#FFB800]', detail: `Price broke ${box.state === 'BUY' ? 'up' : 'down'} out of the box. ${box.state} only if it comes back and taps the box.` }
  const ended = outcome === 'WIN' ? 'reached its target' : outcome === 'LOSS' ? 'hit its stop' : outcome === 'MISSED' ? 'was never tapped' : 'ran out of time'
  return { text: 'WAIT', tone: 'text-[#FFB800]', detail: `The last ${box.state} box ${ended}. Wait for a new box.` }
}

export function BlackBoxCard({ sym, tf, box, outcome, mark, test, failed, blocked, onUse }: {
  sym: string
  tf: string
  box: BlackBox | null
  outcome: BoxOutcome
  mark?: number
  test: RuleTest | null
  failed: boolean
  blocked: string
  onUse: (box: BlackBox) => void
}) {
  const touching = Boolean(box && mark && box.state !== 'FORMING' && (box.state === 'BUY' ? mark <= box.entry && mark > box.stop : mark >= box.entry && mark < box.stop))
  const view = headline(box, outcome, touching)
  const live = box && box.state !== 'FORMING' && (outcome === 'OPEN' || outcome === 'WAITING') ? box : null
  const waiting = outcome === 'WAITING' && !touching
  const risk = live ? Math.abs(live.entry - live.stop) : 0
  const gone = live && mark ? ((mark - live.entry) * (live.state === 'BUY' ? 1 : -1)) / risk : 0
  const late = !waiting && gone > 0.5
  const trades = test ? test.older.trades + test.newest.trades : 0
  const net = test ? test.older.netR + test.newest.netR : 0
  return (
    <section data-black-box="1" className="rounded-2xl border border-white/20 bg-black p-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Black Box</h2>
        <span className="text-[11px] text-[#8A94A6]">{sym} · {tf}</span>
        <span className={`ml-auto text-sm font-bold ${view.tone}`}>{view.text}</span>
      </div>
      <p className="mt-1 text-xs text-[#8A94A6]">{view.detail}</p>
      {live ? (
        <>
          <div className="num mt-2 grid grid-cols-3 gap-2 text-xs">
            {[['Tap entry', live.entry], ['Stop', live.stop], ['Target 2R', live.target]].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-[#101826] p-2">
                <div className="text-[10px] text-[#8A94A6]">{label}</div>
                <div className="mt-0.5">{formatPrice(sym, Number(value))}</div>
              </div>
            ))}
          </div>
          <button disabled={late || waiting || Boolean(blocked)} onClick={() => onUse(live)} className={`mt-2 h-10 w-full rounded-xl text-sm font-semibold ${late || waiting || blocked ? 'bg-[#171E2B] text-[#8A94A6]' : 'bg-[#F3F6FA] text-[#05070D]'}`}>
            {blocked ? 'Locked by Money Guard' : waiting ? 'Waiting for the tap' : late ? 'Too late, price already moved' : 'Fill paper ticket'}
          </button>
        </>
      ) : null}
      <div className="mt-2 border-t border-white/10 pt-2 text-xs" data-box-record="1">
        {test ? (
          <>
            <div className="num flex flex-wrap gap-x-3">
              <span>{trades} past taps</span>
              <span>{(test.winRate * 100).toFixed(0)}% won</span>
              <span className={net > 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{net >= 0 ? '+' : ''}{net.toFixed(1)}R after fees</span>
            </div>
            <p className={`mt-1 text-[11px] ${test.verdict === 'PROVEN' ? 'text-[#8A94A6]' : 'text-[#FFB800]'}`}>
              {test.verdict === 'LOSING' ? `This rule lost money on ${sym} ${tf}. Do not trade it here.` : test.verdict === 'UNPROVEN' ? 'Not enough proof that this works here.' : 'Past results can stop working at any time.'}{' '}
              Tested on the last {test.candles.toLocaleString('en-US')} candles.
            </p>
          </>
        ) : (
          <p className="text-[11px] text-[#8A94A6]">{failed ? 'Past results could not be loaded.' : 'Testing this rule on past candles…'}</p>
        )}
      </div>
    </section>
  )
}
