import type { ReactNode } from 'react'
import { GAMA, growth, moveOf, type GamaTrade, type GamaView } from '../core/gama'
import RESULTS from '../core/gamaResults.json'
import { when } from '../core/steps'
import { formatPrice } from '../venues/tfguard'
import type { GamaState } from './useGama'

const CARD = 'rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs'
const MUTED = 'text-[#8A94A6]'
const price = (n: number | null) => (n === null ? '—' : formatPrice('BTC', n))
const dollars = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : 2, minimumFractionDigits: n >= 1000 ? 0 : 2 })}`
const tone = (n: number) => (n > 0 ? 'text-[#00F5A0]' : n < 0 ? 'text-[#FF3B6B]' : MUTED)
const change = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(0)}%`
const sideOf = (t: GamaTrade) => (t.dir === 1 ? 'LONG' : 'SHORT')
const sideTone = (t: GamaTrade) => (t.dir === 1 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]')
const left = (until: number, now: number) => `${Math.max(0, Math.ceil((until - now) / 60_000))}m`
const [PAST, LATEST, ALL] = RESULTS.spans as [Span, Span, Span]
type Span = (typeof RESULTS.spans)[number]

function Cell({ name, children, note }: { name: string; children: ReactNode; note?: string }) {
  return (
    <div className="rounded-xl bg-[#101826] px-3 py-2">
      <div className={`text-[11px] ${MUTED}`}>{name}</div>
      <div className="num text-sm font-semibold">{children}</div>
      {note ? <div className={`text-[11px] ${MUTED}`}>{note}</div> : null}
    </div>
  )
}

const Waiting = ({ failed }: { failed: boolean }) => <p className={`py-3 ${MUTED}`}>{failed ? 'Prices could not be loaded. Trying again…' : 'Loading 5-minute candles…'}</p>

/** What the rule says now. */
export function GamaCard({ gama }: { gama: GamaState }) {
  const { view, data, failed, now } = gama
  const t = view?.state === 'OPEN' ? view.open : null
  const word = !view ? '…' : view.state === 'STALE' ? 'PRICES ARE OLD' : t ? sideOf(t) : 'WAITING'
  const move = t && view?.price ? GAMA.leverage * moveOf(t, view.price) : null
  return (
    <section data-gama-card={view?.state ?? ''} className={`${CARD} border-white/20`}>
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">GAMA</h2>
        <span className={`text-[11px] ${MUTED}`}>BTC · 5m breakout · 50x</span>
        <span className="ml-auto rounded-md bg-[#FFB800]/15 px-2 py-1 text-[10px] font-semibold text-[#FFB800]">PAPER ONLY</span>
      </div>
      {view ? (
        <div className="mt-3">
          <div className="flex items-end justify-between gap-2">
            <span data-gama-word={word} className={`text-2xl font-bold ${t ? sideTone(t) : 'text-[#C5CCD8]'}`}>{word}</span>
            {t ? <span className={`pb-1 text-[11px] font-semibold ${MUTED}`}>PAPER TRADE OPEN</span> : null}
          </div>
          {t ? (
            <>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Cell name="Entered at" note={when(t.opened)}>{price(t.entry)}</Cell>
                <Cell name="Now, at 50x" note="after costs">{move === null ? '—' : <span className={tone(move)}>{change(Math.max(-1, move))}</span>}</Cell>
                <Cell name="Stop, 1.5%"><span className="text-[#FF3B6B]">{price(t.stop)}</span></Cell>
                <Cell name="Target, 2%"><span className="text-[#00F5A0]">{price(t.target)}</span></Cell>
              </div>
              {!view.counts ? <p className={`mt-2 text-[11px] ${MUTED}`}>{view.status === 'RUNNING' ? 'This trade opened before the run began, so it does not count.' : 'This run is over, so the trade is shown but does not count.'}</p> : null}
            </>
          ) : view.state === 'WAIT' && view.levels ? (
            <div data-gama-levels="1" className="mt-2 space-y-1 rounded-xl bg-[#101826] px-3 py-2 text-[#C5CCD8]">
              <p><b className="text-[#00F5A0]">LONG</b> if a 5m candle closes above <span className="num">{price(view.levels.high)}</span></p>
              <p><b className="text-[#FF3B6B]">SHORT</b> if a 5m candle closes below <span className="num">{price(view.levels.low)}</span></p>
              {view.closes ? <p className={`text-[11px] ${MUTED}`}>This candle closes in {left(view.closes, now)}. The entry is the next candle’s open.</p> : null}
            </div>
          ) : view.state === 'WAIT' ? <p className={`mt-2 ${MUTED}`}>Some candles are missing, so there are no levels yet.</p> : <p className={`mt-2 ${MUTED}`}>Nothing is decided until prices update.</p>}
        </div>
      ) : <Waiting failed={failed} />}
      <p data-gama-warning="1" className="mt-2 rounded-xl bg-[#FF3B6B]/10 px-3 py-2 text-[#FFC2D0]">
        <b>{ALL.under10Pct}% of tested runs ended under $10.</b> Please don’t put real money on this.
      </p>
      {view && data ? (
        <p data-fresh={view.state === 'STALE' ? '0' : '1'} className={`mt-2 text-[11px] ${view.state === 'STALE' || failed ? 'text-[#FFB800]' : MUTED}`}>
          {failed ? 'Update failed, trying again. ' : ''}Binance {data.market === 'PERP' ? 'perpetual' : 'spot'} prices, checked {when(data.at)}.
        </p>
      ) : null}
    </section>
  )
}

/** How far the balance is from $5 to $100,000, in equal steps of growth. */
const way = (balance: number) => Math.min(1, Math.max(0, Math.log(balance / GAMA.bust) / Math.log(GAMA.goal / GAMA.bust))) * 100

export function GamaAccount({ gama }: { gama: GamaState }) {
  const { view, failed } = gama
  if (!view) return <section className={CARD}><Waiting failed={failed} /></section>
  const over = view.status === 'GOAL' ? 'REACHED $100,000' : view.status === 'BUST' ? 'WIPED OUT' : ''
  return (
    <section data-gama-account={view.status} className={CARD}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Paper account</h3>
        <span className={`text-[11px] ${MUTED}`}>run {view.run.n}, 30 days</span>
      </div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <span data-gama-balance="1" className={`num text-2xl font-bold ${tone(view.worth - GAMA.start)}`}>{dollars(view.worth)}</span>
        <span className={`pb-1 text-[11px] font-semibold ${view.status === 'GOAL' ? 'text-[#00F5A0]' : view.status === 'BUST' ? 'text-[#FF3B6B]' : MUTED}`}>{over || (view.counts ? 'if closed now' : 'balance')}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#101826]"><div className="h-full rounded-full bg-[#00D9FF]" style={{ width: `${way(Math.max(view.worth, 0.01))}%` }} /></div>
      <div className={`mt-1 flex justify-between text-[11px] ${MUTED}`}><span>$5</span><span>$100,000</span></div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <Cell name="Trades">{view.rows.length}</Cell>
        <Cell name="Won"><span className="text-[#00F5A0]">{view.won}</span></Cell>
        <Cell name="Lost"><span className="text-[#FF3B6B]">{view.rows.length - view.won}</span></Cell>
      </div>
      <p className={`mt-2 text-[11px] ${MUTED}`}>{view.started ? 'Started' : 'Starts'} with $100 on {when(view.run.from)}, ends {when(view.run.to)}. It stops early under $5 or at $100,000. The next run starts after the 30 days with a fresh $100.</p>
    </section>
  )
}

function Row({ t, balance }: { t: GamaTrade; balance?: number }) {
  const gain = growth(moveOf(t)) - 1
  return (
    <div data-gama-trade={t.opened} className="rounded-xl bg-[#101826] px-3 py-2">
      <div className="flex items-center gap-2">
        <span className={`font-semibold ${sideTone(t)}`}>{sideOf(t)}</span>
        <span className={`text-[11px] ${MUTED}`}>{t.why}</span>
        <span className={`num ml-auto font-semibold ${tone(gain)}`}>{change(gain)}{balance === undefined ? '' : ` → ${dollars(balance)}`}</span>
      </div>
      <div className={`num mt-1 flex justify-between gap-2 text-[11px] ${MUTED}`}><span>In {price(t.entry)}</span><span>Out {price(t.out)}</span></div>
      <div className={`mt-0.5 flex justify-between gap-2 text-[11px] ${MUTED}`}><span>{when(t.opened)}</span><span>{when(t.closed!)}</span></div>
    </div>
  )
}

export function GamaTrades({ gama }: { gama: GamaState }) {
  const { view, failed } = gama
  if (!view) return <section className={CARD}><Waiting failed={failed} /></section>
  const counted = new Set(view.rows.map((r) => r.trade))
  const rest = view.trades.filter((t) => t.closed !== null && !counted.has(t))
  const before = rest.filter((t) => t.opened < view.run.from).reverse()
  const after = rest.filter((t) => t.opened >= view.run.from).reverse()
  return (
    <section data-gama-trades="1" className={CARD}>
      <h3 className="text-sm font-semibold">Trades in this run</h3>
      {after.length && view.status !== 'RUNNING' ? <p className={`mt-1 text-[11px] ${MUTED}`}>The run is over. {after.length} later {after.length === 1 ? 'trade does' : 'trades do'} not count.</p> : null}
      <div className="mt-2 space-y-1">{[...view.rows].reverse().map((r) => <Row key={r.trade.opened} t={r.trade} balance={r.balance} />)}</div>
      {!view.rows.length ? <p className={`mt-1 ${MUTED}`}>None has closed yet. The rule makes about two a day.</p> : null}
      {before.length ? (
        <>
          <h4 className="mt-3 font-semibold">Just before the run</h4>
          <p className={`text-[11px] ${MUTED}`}>Worked out afterwards. These do not change the balance.</p>
          <div className="mt-1 space-y-1">{before.slice(0, 10).map((t) => <Row key={t.opened} t={t} />)}</div>
        </>
      ) : null}
    </section>
  )
}

export function GamaResults() {
  return (
    <section data-gama-results="1" className={CARD}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Test results</h3>
        <span className="rounded-md bg-[#FF3B6B]/15 px-2 py-1 text-[10px] font-semibold text-[#FF3B6B]">LOSES MONEY</span>
      </div>
      <p className={`mt-1 text-[11px] ${MUTED}`}>$100 started on every day, 30 days each. Bitstamp prices, 0.12% costs a trade.</p>
      <div className="mt-2 space-y-1">
        {[LATEST, PAST].map((s) => (
          <div key={s.name} data-gama-span={s.name} className="rounded-xl bg-[#101826] px-3 py-2">
            <div className="flex items-center justify-between gap-2"><span className="font-semibold">{s.name}</span><span className="num">{s.hits} of {s.runs.toLocaleString('en-US')} reached $100,000</span></div>
            <div className={`mt-1 text-[11px] ${MUTED}`}>{s.under10Pct}% ended under $10 · typical end {dollars(s.median)}</div>
            <div className={`text-[11px] ${MUTED}`}>{s.trades.toLocaleString('en-US')} trades · {s.wonPct.toFixed(1)}% won</div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[#C5CCD8]">All {LATEST.hits} successes are one streak: 11 wins in a row from 10 to 21 August 2026. This rule was picked afterwards because of that streak, out of 5,184 versions.</p>
      <p className="mt-2 text-[#FFB800]">A win turns $100 into ${RESULTS.afterWin} and a loss leaves ${RESULTS.afterLoss}. Betting everything each time, it has to win {RESULTS.growPct}% of trades to grow. It wins {ALL.wonPct.toFixed(0)}%.</p>
      <h4 className="mt-3 font-semibold">Rules</h4>
      <ol className="mt-1 list-decimal space-y-1 pl-4 text-[#C5CCD8]">
        <li>Long when a 5m candle closes above the highest high of the 55 before it.</li>
        <li>Short when it closes below the lowest low of those 55.</li>
        <li>Enter at the next candle’s open with 100% of the balance at 50x.</li>
        <li>Stop 1.5%, target 2%. One trade at a time.</li>
      </ol>
      <p className={`mt-2 text-[11px] ${MUTED}`}>Funding is left out, and at 50x the exchange would liquidate close to the stop, so real results would be worse. There is no way to send an order from here.</p>
    </section>
  )
}

/** One line for the chart. */
export function gamaLine(view: GamaView | null): string {
  if (!view) return ''
  if (view.state === 'STALE') return 'PRICES ARE OLD'
  return view.open ? `${sideOf(view.open)} PAPER TRADE OPEN` : 'WAITING FOR A BREAKOUT'
}
