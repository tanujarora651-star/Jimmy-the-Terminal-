import { SCALP_TEST, type ScalpState } from '../core/scalp'
import { when } from '../core/steps'
import { resultTone } from './CallCard'

const MUTED = 'text-[#8A94A6]'
const usd = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 })
const signedR = (r: number) => `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}R`

/** One line for the bar at the top. */
export function scalpLine(s: ScalpState | null, price: number | undefined): string {
  if (!s) return 'Scalp: reading hourly candles…'
  if (s.open) return `Scalp LONG ${usd(s.open.entry)}, exit 1H close < ${usd(s.open.exit)}, ${signedR(s.open.r)}`
  const away = price ? (s.next!.price / price - 1) * 100 : null
  return `Next scalp: BUY, 1H close > ${usd(s.next!.price)}${away == null ? '' : away > 0 ? `, ${away.toFixed(1)}% away` : ', there now'}`
}

export function ScalpCard({ state, error, few, price }: { state: ScalpState | null; error: string; few: boolean; price: number | undefined }) {
  const t = state?.open
  return (
    <section data-scalp={t ? 'LONG' : state ? 'WAIT' : ''} className="rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs">
      <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Scalps · BTC</h3><span className="rounded-md bg-[#FFB800]/15 px-2 py-1 text-[10px] font-semibold text-[#FFB800]">PAPER ONLY</span></div>
      {error ? <p className="mt-1 text-[#FFB800]">{error}</p> : few ? <p className="mt-1 text-[#FFB800]">This price source gave too few hourly candles.</p> : null}
      <div className="mt-2 rounded-xl bg-[#101826] px-3 py-2">
        <div className="flex justify-between gap-2"><span className="font-semibold">1-hour breakout</span><span className={`font-semibold ${t ? 'text-[#00F5A0]' : MUTED}`}>{t ? 'LONG' : 'WAITING'}</span></div>
        {t ? <div className="num mt-1 flex justify-between gap-2"><span>Entry {usd(t.entry)}, exit if 1H closes below {usd(t.exit)}</span><span className={resultTone(t.r)}>{signedR(t.r)}</span></div>
          : state?.next ? <div className="num mt-1"><span className="text-[#00F5A0]">BUY if 1H closes above {usd(state.next.price)}</span>, exit then {usd(state.next.stop)}{price && state.next.price > price ? ` · ${((state.next.price / price - 1) * 100).toFixed(1)}% away` : ''}</div> : null}
        <div className={`mt-1 text-[11px] ${MUTED}`}>Keltner channel, buys only. Test 2020 to 2026: {SCALP_TEST.trades} trades, {Math.round(SCALP_TEST.won * 100)}% won, about {SCALP_TEST.perWeek} a week, held {SCALP_TEST.hours} hours. Average +{(SCALP_TEST.avg * 100).toFixed(2)}% a trade after costs. <span className="text-[#FFB800]">Failed its test: it lost in {SCALP_TEST.lostIn.slice(0, -1).join(', ')} and {SCALP_TEST.lostIn.at(-1)}.</span></div>
        {state?.closed.length ? <div className="mt-2 space-y-1">{state.closed.slice(-3).reverse().map((x) => <div key={x.opened} className="num flex justify-between gap-2"><span>{usd(x.entry)} to {usd(x.out)} <span className={MUTED}>{when(x.closed!)}</span></span><span className={resultTone(x.r)}>{signedR(x.r)}</span></div>)}</div> : null}
      </div>
      <p className={`mt-2 ${MUTED}`}>The 15-minute scalps, buys and sells, are the PRIME plans in the list below. They lost money in their tests, like the eight 5-minute scalps tried here, so none of these is for real money.</p>
    </section>
  )
}
