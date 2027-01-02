import type { ReactNode } from 'react'
import { IDS, moveOf, UNITS, type GamaView, type StrategyId, type Trade } from '../core/gama'
import { when } from '../core/steps'
import type { Timeframe } from '../venues/fetch'
import { formatPrice } from '../venues/tfguard'
import type { GamaState } from './useGama'

const CARD = 'rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs'
const MUTED = 'text-[#8A94A6]'
const price = (n: number | null) => (n === null ? '—' : formatPrice('BTC', n))
const percent = (x: number, digits = 1) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(digits)}%`
const tone = (n: number) => (n > 0 ? 'text-[#00F5A0]' : n < 0 ? 'text-[#FF3B6B]' : MUTED)
export const sideOf = (dir: 1 | -1) => (dir === 1 ? 'BUY' : 'SELL')
const sideTone = (dir: 1 | -1) => (dir === 1 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]')

interface Info { name: string; tf: Timeframe; frame: string; rules: string[]; won: string; of: string; facts: string[]; verdict: string; good: 'yes' | 'maybe' | 'no'; size: string }
/** Results are from research/popular and research/scalps, after costs. */
export const INFO: Record<StrategyId, Info> = {
  keltner: {
    name: 'Keltner breakout', tf: '1d', frame: 'Daily', won: '61%', of: '49 trades since 2015',
    rules: ['Buy when the day closes more than two average ranges above the 20-day average.', 'Sell when a day closes below the 20-day average.'],
    facts: ['About +50% a year since 2015. On the perpetual since 2020 about +18% a year, 41% of 29 trades won.', 'Worst fall on the way 34%, on the perpetual 40%.', 'Lost a little in 2018, 2022, 2025 and 2026. At 50x, 69% of the trades would have been liquidated.'],
    verdict: 'PASSED ITS TEST', good: 'yes', size: '',
  },
  rsi2: {
    name: 'RSI(2) dip', tf: '1d', frame: 'Daily', won: '72%', of: '93 trades since 2015',
    rules: ['Only when the day closes above the 200-day average.', 'Buy when the RSI of 2 days closes under 10.', 'Sell when a day closes above the 5-day average.'],
    facts: ['About +8% a year since 2015, about +6% on the perpetual since 2020.', 'Worst fall on the way 33%.', 'The profit is small enough to be luck. At 50x, 72% of the trades would have been liquidated.'],
    verdict: 'DID NOT PASS', good: 'maybe', size: 'The tested rule has no stop, so its loss has no limit. It was tested without leverage.',
  },
  halving: {
    name: 'Halving cycle', tf: '1d', frame: 'Years', won: '100%', of: '3 trades only',
    rules: ['Buy 500 days before a halving.', 'Sell 500 days after it.'],
    facts: ['Three trades are far too few to trust.', 'Worst fall on the way 62%.', 'At 50x every one of them would have been liquidated.'],
    verdict: 'TOO FEW TRADES', good: 'maybe', size: 'The tested rule has no stop and fell 62% on the way. It was tested without leverage.',
  },
  scalp: {
    name: 'Small-target scalp', tf: '5m', frame: '5m', won: '80%', of: '6,941 trades since 2020',
    rules: ['Buy a dip (RSI under 35) above the 600 EMA. Sell a jump (RSI over 65) below it. Enter at the next 5m open.', 'Target 0.3%, stop 1.2%, 12 hours at most.'],
    facts: ['Lost money in all 7 years, −0.11% a trade.', 'A full loss takes about what eight wins bring, and it won only four for each loss.', 'At 50x with 25% of the money, 90% of the account was gone after 164 trades.'],
    verdict: 'LOSES MONEY', good: 'no', size: 'For practice only. It lost after fees in every year.',
  },
  dca: {
    name: 'DCA bot', tf: '1h', frame: '1H', won: '100%', of: '1,211 closed deals since 2020',
    rules: ['Buy a little, then twice as much at every further 2% down, six times at most.', 'Sell everything 1.5% above the average cost.'],
    facts: ['The account fell 74% at its worst, and one deal was stuck for 836 days.', 'Losing deals never close, so they never show in the win rate.', 'The paper bot here starts anew each 1 January and reads hourly candles, so it closes fewer deals than in the test.'],
    verdict: 'CAN LOSE MOST OF IT', good: 'no', size: 'It doubles its buys into a fall and has no stop. Never with leverage.',
  },
}
const verdictTone = { yes: 'bg-[#00F5A0]/15 text-[#00F5A0]', maybe: 'bg-[#FFB800]/15 text-[#FFB800]', no: 'bg-[#FF3B6B]/15 text-[#FF3B6B]' }

function Cell({ name, children, note }: { name: string; children: ReactNode; note?: string }) {
  return (
    <div className="rounded-xl bg-[#101826] px-3 py-2">
      <div className={`text-[11px] ${MUTED}`}>{name}</div>
      <div className="num text-sm font-semibold">{children}</div>
      {note ? <div className={`text-[11px] ${MUTED}`}>{note}</div> : null}
    </div>
  )
}

const Waiting = ({ failed }: { failed: boolean }) => <p className={`py-3 ${MUTED}`}>{failed ? 'Prices could not be loaded. Trying again…' : 'Loading candles…'}</p>

/** At the top while a new trade can still be entered. */
export function GamaBanner({ view, onPick }: { view: GamaView | null; onPick: (id: StrategyId) => void }) {
  const id = view && ([view.pick, ...IDS] as StrategyId[]).find((x) => view.all[x].enter)
  const s = id ? view.all[id] : null
  if (!id || !s?.open) return null
  const t = s.open
  const bad = INFO[id].good === 'no'
  return (
    <button type="button" data-gama-enter={id} onClick={() => onPick(id)} className={`block w-full border-b border-black/30 px-3 py-2 text-left text-[#05070D] lg:px-4 ${bad ? 'bg-[#FFB800]' : t.dir > 0 ? 'bg-[#00F5A0]' : 'bg-[#FF6B8F]'}`}>
      <span className="flex items-center justify-between gap-2"><span className="text-[15px] font-extrabold leading-tight">{bad ? 'ACTIVE NOW · PRACTICE ONLY' : 'ACTIVE NOW · CAN ENTER'}</span><span className="shrink-0 rounded-full bg-black/15 px-2 py-0.5 text-[10px] font-bold">PAPER</span></span>
      <span className="block text-[13px] font-bold">{sideOf(t.dir)} BTC {INFO[id].name} at {price(t.entry)} <span className="num font-semibold">(now {price(view.price)})</span></span>
      <span className="num block text-[11px] font-semibold">{bad ? 'This one lost money in its test.' : id === 'keltner' ? `Exit if a day closes below ${price(s.exit!.price)}` : 'No stop in this rule. No leverage.'}</span>
    </button>
  )
}

/** The chosen setup: what it is doing, or what it waits for. */
export function GamaCard({ gama, id, auto }: { gama: GamaState; id: StrategyId; auto: boolean }) {
  const { view, spot, failed, at } = gama
  const s = view?.all[id]
  const info = INFO[id]
  const t = s?.open ?? null
  const plan = s && !t ? s.plans[0] : undefined
  const word = !s ? '…' : !view!.fresh ? 'PRICES ARE OLD' : t ? `${sideOf(t.dir)} ${id === 'dca' ? 'DEAL ' : ''}RUNNING` : s.state === 'OFF' ? 'NO DATA' : plan ? `PLAN ${sideOf(plan.dir)}` : 'WAITING'
  const dir = t?.dir ?? plan?.dir
  // Risking 1% of the account: how much of it can be in the trade.
  const from = t ? t.entry : plan?.price
  const stop = t ? t.stop : plan?.stop
  const part = id === 'keltner' && from && stop ? Math.min(100, 1 / Math.abs(1 - stop / from)) : null
  return (
    <section data-gama-card={id} data-gama-state={s?.state ?? ''} className={`${CARD} border-white/20`}>
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">{info.name}</h2>
        <span className={`text-[11px] ${MUTED}`}>BTC · {info.frame}{auto ? ' · best fit now' : ''}</span>
        <span className="ml-auto shrink-0 rounded-md bg-[#FFB800]/15 px-2 py-1 text-[10px] font-semibold text-[#FFB800]">PAPER ONLY</span>
      </div>
      {s ? (
        <div className="mt-2">
          <span data-gama-word={word} className={`text-2xl font-bold ${view!.fresh && dir ? sideTone(dir) : 'text-[#C5CCD8]'}`}>{word}</span>
          {t ? (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Cell name={id === 'dca' ? 'Average cost' : 'Entry'} note={when(t.opened)}>{price(t.entry)}</Cell>
              <Cell name="Now" note="after costs, no leverage">{view!.price === null ? '—' : <span className={tone(moveOf(t, view!.price))}>{percent(moveOf(t, view!.price))}</span>}</Cell>
              {id === 'scalp' ? <Cell name="Stop"><span className="text-[#FF3B6B]">{price(t.stop)}</span></Cell> : null}
              {s.target !== null && id !== 'rsi2' ? <Cell name="Target"><span className="text-[#00F5A0]">{price(s.target)}</span></Cell> : null}
              {id !== 'scalp' ? <Cell name={id === 'dca' ? 'Money in' : 'Exit'} note={id === 'dca' ? undefined : s.exit?.text}>{id === 'dca' ? `${Math.round(view!.all.dca.used * 100)}%, buy ${view!.all.dca.bought} of ${UNITS.length}` : s.exit?.price == null ? 'By date' : price(s.exit.price)}</Cell> : null}
              {id === 'dca' && s.plans[0] ? <Cell name="Next buy" note="twice as much">{price(s.plans[0].price)}</Cell> : null}
            </div>
          ) : plan ? (
            <div data-gama-plan="1" className="mt-2 rounded-xl bg-[#101826] px-3 py-2 text-[#C5CCD8]">
              <p><b className={sideTone(plan.dir)}>{sideOf(plan.dir)}</b> {plan.need} <span className="num font-semibold">{price(plan.price)}</span></p>
              {plan.stop !== null ? <p className="num mt-1">{id === 'keltner' ? 'First exit' : 'Stop'} about {price(plan.stop)}{plan.target !== null ? ` · target ${price(plan.target)}` : ''}</p> : null}
              {view!.price ? <p className={`mt-1 text-[11px] ${MUTED}`}>Now {price(view!.price)}, {percent(plan.price / view!.price - 1, 2)} away.</p> : null}
            </div>
          ) : null}
          {s.note ? <p className={`mt-2 ${MUTED}`}>{s.note}</p> : null}
          <p data-gama-size="1" className={`mt-2 rounded-xl px-3 py-2 ${info.good === 'no' ? 'bg-[#FF3B6B]/10 text-[#FFC2D0]' : 'bg-[#101826] text-[#C5CCD8]'}`}>
            {part !== null ? `To risk about 1% of the account, put at most ${part.toFixed(0)}% of it in, without leverage. A fast fall can cost more.` : info.size || 'No leverage.'}
          </p>
        </div>
      ) : <Waiting failed={failed} />}
      {view && at ? (
        <p data-fresh={view.fresh ? '1' : '0'} className={`mt-2 text-[11px] ${!view.fresh || failed ? 'text-[#FFB800]' : MUTED}`}>
          {failed ? 'Update failed, trying again. ' : ''}Binance {spot ? 'spot' : 'perpetual'} prices, checked {when(at)}.
        </p>
      ) : null}
    </section>
  )
}

/** All strategies at once. Tapping one puts it on the chart. */
export function GamaList({ gama, id, auto, onPick }: { gama: GamaState; id: StrategyId; auto: boolean; onPick: (id: StrategyId | null) => void }) {
  const { view } = gama
  return (
    <section data-gama-list="1" className={CARD}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">All 5 strategies</h3>
        <button type="button" data-gama-auto="1" aria-pressed={auto} onClick={() => onPick(null)} className={`min-h-9 rounded-full px-3 text-[11px] font-semibold ${auto ? 'bg-[#00F5A0]/12 text-[#00F5A0] ring-1 ring-[#00F5A0]/40' : 'bg-[#101826] text-[#F3F6FA]'}`}>Best fit</button>
      </div>
      <div className="space-y-1">
        {IDS.map((x) => {
          const s = view?.all[x]
          const t = s?.open
          const plan = s?.plans[0]
          return (
            <button key={x} type="button" data-gama-row={x} aria-pressed={id === x} onClick={() => onPick(x)} className={`flex min-h-12 w-full items-center gap-2 rounded-xl bg-[#101826] px-2.5 py-1.5 text-left ${id === x ? 'ring-1 ring-[#00F5A0]/40' : ''}`}>
              <span className="min-w-0 flex-1">
                <span className="font-semibold">{INFO[x].name}</span> <span className={`text-[11px] ${MUTED}`}>{INFO[x].frame}</span>
                <span className={`block text-[11px] ${t ? sideTone(t.dir) : MUTED}`}>
                  {!s ? '…' : t ? `${sideOf(t.dir)} ${s.enter ? 'ACTIVE · NEW' : 'RUNNING'} from ${price(t.entry)}` : s.state === 'OFF' ? 'No data yet' : plan ? `${sideOf(plan.dir)} ${plan.need} ${price(plan.price)}` : x === 'rsi2' ? 'Waiting for a dip in an uptrend' : 'Waiting'}
                </span>
              </span>
              <span className={`shrink-0 rounded-md px-1.5 py-1 text-[10px] font-semibold ${verdictTone[INFO[x].good]}`}>{INFO[x].verdict}</span>
            </button>
          )
        })}
      </div>
      <p className={`mt-2 text-[11px] ${MUTED}`}>“Best fit” picks a new trade first, then a running one, then the closest plan. It never picks the scalp or the DCA bot, because of their test results.</p>
    </section>
  )
}

function Row({ t }: { t: Trade }) {
  const gain = moveOf(t)
  return (
    <div data-gama-trade={t.opened} className="rounded-xl bg-[#101826] px-3 py-2">
      <div className="flex items-center gap-2"><span className={`font-semibold ${sideTone(t.dir)}`}>{sideOf(t.dir)}</span><span className={`num ml-auto font-semibold ${tone(gain)}`}>{percent(gain)}</span></div>
      <div className={`num mt-1 flex justify-between gap-2 text-[11px] ${MUTED}`}><span>In {price(t.entry)}</span><span>Out {price(t.out)}</span></div>
      <div className={`mt-0.5 flex justify-between gap-2 text-[11px] ${MUTED}`}><span>{when(t.opened)}</span><span>{when(t.closed!)}</span></div>
    </div>
  )
}

export function GamaTrades({ gama, id }: { gama: GamaState; id: StrategyId }) {
  const s = gama.view?.all[id]
  if (!s) return <section className={CARD}><Waiting failed={gama.failed} /></section>
  const done = s.trades.filter((t) => t.out !== null).reverse()
  return (
    <section data-gama-trades={id} className={CARD}>
      <h3 className="text-sm font-semibold">Last trades · {INFO[id].name}</h3>
      <p className={`mt-1 text-[11px] ${MUTED}`}>Worked out from past prices, after fees, without leverage and funding. Nobody traded them.</p>
      {id === 'dca' && s.open ? <p className="mt-1 text-[11px] text-[#FFB800]">Only closed deals are listed, and those always win. The running deal is not in this list.</p> : null}
      <div className="mt-2 space-y-1">{done.slice(0, 15).map((t) => <Row key={t.opened} t={t} />)}</div>
      {!done.length ? <p className={`mt-1 ${MUTED}`}>None has closed yet.</p> : null}
    </section>
  )
}

export function GamaResults() {
  return (
    <section data-gama-results="1" className={CARD}>
      <h3 className="text-sm font-semibold">Test results</h3>
      <p className={`mt-1 text-[11px] ${MUTED}`}>Real Bitcoin prices, after fees. Past results do not promise future ones, and none of these wins every trade.</p>
      <div className="mt-2 space-y-2">
        {IDS.map((id) => {
          const x = INFO[id]
          return (
            <div key={id} data-gama-result={id} className="rounded-xl bg-[#101826] px-3 py-2">
              <div className="flex items-center justify-between gap-2"><span className="font-semibold">{x.name}</span><span className={`shrink-0 rounded-md px-1.5 py-1 text-[10px] font-semibold ${verdictTone[x.good]}`}>{x.verdict}</span></div>
              <div className="mt-1"><span className="num text-sm font-semibold">{x.won} won</span> <span className={MUTED}>of {x.of}</span></div>
              <ul className={`mt-1 list-disc space-y-0.5 pl-4 ${MUTED}`}>{x.facts.map((f) => <li key={f}>{f}</li>)}</ul>
              <p className="mt-2 font-semibold">Rules</p>
              <ol className="mt-0.5 list-decimal space-y-0.5 pl-4 text-[#C5CCD8]">{x.rules.map((f) => <li key={f}>{f}</li>)}</ol>
            </div>
          )
        })}
      </div>
      <p className={`mt-2 text-[11px] ${MUTED}`}>There is no way to send an order from here.</p>
    </section>
  )
}
