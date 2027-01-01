import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ORIGINAL, OPTIMISED, PAPER, WITH_TREND, netOf, rOf, type Bar, type Setup } from '../core/onePercent'
import { LOAD_FROM, PAPER_FROM, liveView, type LiveView } from '../core/onePercentLive'
import RESULTS from '../core/onePercentResults.json'
import { when } from '../core/steps'
import { loadCandlesSince } from '../venues/fetch'
import { formatPrice } from '../venues/tfguard'

const REFRESH_MS = 30_000
const LIVE = { A: PAPER, C: { ...PAPER, rules: WITH_TREND } }
const NAMES = { A: 'Original', B: '“Optimised”', C: 'With trend' }
const SOURCE: Record<string, string> = { bitstamp: 'Bitstamp spot', binance_spot: 'Binance spot', bybit_perp: 'Bybit perpetual', binance_perp: 'Binance perpetual' }
const sideTone = (side: string) => (side === 'LONG' ? 'text-[#00F5A0]' : side === 'SHORT' ? 'text-[#FF3B6B]' : 'text-[#C5CCD8]')
const good = (n: number) => (n > 0 ? 'text-[#00F5A0]' : n < 0 ? 'text-[#FF3B6B]' : 'text-[#8A94A6]')
const signed = (n: number, digits = 1) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(digits)}`
const money = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(n).toFixed(2)}`
const price = (n: number | null) => (n === null ? '—' : formatPrice('BTC', n))
const left = (until: number, now: number) => {
  const m = Math.max(0, Math.round((until - now) / 60_000))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

export type Version = 'A' | 'C'
const VERSION_KEY = 'jimmy.one.version'

/** Loads the 4-hour candles and keeps the chosen version's decision and journal up to date. */
export function useOnePercent() {
  const [data, setData] = useState<{ candles: Bar[]; market: 'PERP' | 'SPOT'; at: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [version, setVersion] = useState<Version>(() => {
    try {
      return localStorage.getItem(VERSION_KEY) === 'A' ? 'A' : 'C'
    } catch {
      return 'C'
    }
  })
  const busy = useRef(false)
  const known = useRef<Bar[]>([])
  useEffect(() => {
    let dead = false
    const load = async () => {
      if (busy.current || document.hidden) return
      busy.current = true
      try {
        // After the first load only the newest candles are read again.
        const from = known.current.at(-3)?.time ?? LOAD_FROM
        const got = await loadCandlesSince('BTC', '4h', from)
        if (!dead) {
          known.current = [...known.current.filter((c) => c.time < got.candles[0]!.time), ...got.candles]
          setData({ candles: known.current, market: got.market, at: Date.now() })
          setFailed(false)
        }
      } catch {
        if (!dead) setFailed(true)
      } finally {
        busy.current = false
      }
    }
    void load()
    const a = setInterval(() => void load(), REFRESH_MS)
    const b = setInterval(() => setNow(Date.now()), 15_000)
    const back = () => {
      if (document.hidden) return
      setNow(Date.now())
      void load()
    }
    document.addEventListener('visibilitychange', back)
    return () => {
      dead = true
      clearInterval(a)
      clearInterval(b)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
  const view = useMemo(() => (data ? liveView(data.candles, Math.max(now, data.at), LIVE[version]) : null), [data, now, version])
  const choose = (next: Version) => {
    setVersion(next)
    try {
      localStorage.setItem(VERSION_KEY, next)
    } catch {
      /* storage is optional */
    }
  }
  return { view, data, failed, now, version, choose }
}

export type OnePercentState = ReturnType<typeof useOnePercent>

export function DecisionCard({ one }: { one: OnePercentState }) {
  const { view, data, failed, now, version, choose } = one
  const checks = RESULTS.versions[version].checks
  const fails = checks.filter((c) => !c.pass).length
  return (
    <section data-decision-card="1" className="rounded-2xl border border-white/20 bg-[#0B1220] p-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">1% STRATEGY</h2>
        <span className="text-[11px] text-[#8A94A6]">BTC · 4H · paper</span>
        <span data-badge="1" className="ml-auto rounded-md bg-[#FFB800]/15 px-2 py-1 text-[10px] font-semibold text-[#FFB800]">EXPERIMENTAL</span>
      </div>
      {view ? <Now view={view} now={now} /> : <p className="py-4 text-xs text-[#8A94A6]">{failed ? 'Prices could not be loaded. Trying again…' : 'Loading 4-hour candles…'}</p>}
      <p data-warning="1" className="mt-2 rounded-xl bg-[#FF3B6B]/10 px-3 py-2 text-xs text-[#FFC2D0]">
        <b>Failed {fails} of {checks.length} tests.</b> Paper only. Please don’t put real money on this.
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {(['C', 'A'] as const).map((id) => (
          <button key={id} data-live={id} aria-pressed={version === id} onClick={() => choose(id)} className={`h-10 rounded-xl text-xs font-semibold ${version === id ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#101826] text-[#8A94A6]'}`}>{NAMES[id]}</button>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-[#8A94A6]">{version === 'C' ? `His rules, but only buys above the 200-day average and only sells below it.${view?.average ? ` The average is ${price(view.average)}.` : ''}` : 'His published rules, without the 5x sizing. It trades more often and did worse.'}</p>
      {view && data ? (
        <p data-fresh={view.fresh ? '1' : '0'} className={`mt-2 text-[11px] ${view.fresh && !failed ? 'text-[#8A94A6]' : 'text-[#FFB800]'}`}>
          {failed ? 'Update failed, trying again. ' : ''}Binance {data.market === 'PERP' ? 'perpetual' : 'spot'} prices, checked {when(data.at)}. Last candle closed {view.lastClosed ? when(view.lastClosed) : '—'}.
        </p>
      ) : null}
    </section>
  )
}

/** The strategy as one tab of the old terminal. */
export function OnePercentCard() {
  const one = useOnePercent()
  return (
    <div className="space-y-3" data-one-percent="1">
      <DecisionCard one={one} />
      {one.view ? <Candles view={one.view} now={one.now} /> : null}
      <Journal one={one} />
      <Results />
    </div>
  )
}

function Cell({ name, children, note }: { name: string; children: ReactNode; note?: string }) {
  return (
    <div className="rounded-xl bg-[#101826] px-3 py-2">
      <div className="text-[11px] text-[#8A94A6]">{name}</div>
      <div className="num text-sm font-semibold">{children}</div>
      {note ? <div className="text-[11px] text-[#8A94A6]">{note}</div> : null}
    </div>
  )
}

function Now({ view, now }: { view: LiveView; now: number }) {
  const word = view.state === 'WAITING' ? 'WAITING FOR THE BREAKOUT' : view.state === 'OPEN' ? 'PAPER TRADE OPEN' : view.state === 'STALE' ? 'PRICES ARE OLD' : ''
  return (
    <div className="mt-3">
      <div className="flex items-end justify-between gap-2">
        <span data-decision={view.decision} className={`text-2xl font-bold ${sideTone(view.decision)}`}>{view.decision}</span>
        {word ? <span data-state={view.state} className="pb-1 text-[11px] font-semibold text-[#8A94A6]">{word}</span> : null}
      </div>
      <p className="mt-1 text-xs text-[#C5CCD8]">{view.reason}</p>
      {view.state === 'WAITING' || view.state === 'OPEN' ? (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Cell name={view.state === 'OPEN' ? 'Entered at' : 'Entry trigger'} note={view.since ? `in the ${when(view.since)} candle` : undefined}>{price(view.entry)}</Cell>
          <Cell name={view.trailed ? 'Trailing stop' : 'Stop'} note={view.trailed ? 'moved with the trade' : 'trails after a strong candle'}><span className="text-[#FF3B6B]">{price(view.stop)}</span></Cell>
          {view.targets.map((t) => (
            <Cell key={t.leg} name={`${t.leg === 1 ? 'First' : 'Second'} entry: 4R target`} note={t.done ? 'half taken' : 'takes half off'}><span className="text-[#00F5A0]">{price(t.price)}</span></Cell>
          ))}
          <Cell name="Second entry" note={view.second.state === 'NOT YET' ? 'needs another candle the same way' : view.second.state === 'WAITING' ? 'trigger' : 'filled'}>{view.second.price === null ? 'Not yet' : price(view.second.price)}</Cell>
          {view.expires ? <Cell name={view.state === 'OPEN' ? 'Second entry expires in' : 'Setup expires in'}>{left(view.expires, now)}</Cell> : null}
          {view.openR !== null ? <Cell name="Result so far" note="for up to $1 at risk"><span className={good(view.openR)}>{money(view.openR)}</span></Cell> : null}
        </div>
      ) : null}
      {view.preview ? (
        <div data-preview="1" className="mt-2 rounded-xl bg-[#101826] px-3 py-2 text-xs text-[#C5CCD8]">
          <b>If this candle closed now:</b> {view.preview.side === 'LONG' ? 'buy above' : 'sell below'} <span className="num">{price(view.preview.entry)}</span>, stop <span className="num">{price(view.preview.stop)}</span>, 4R target <span className="num">{price(view.preview.target)}</span>. Not a trade yet.
        </div>
      ) : view.needs.length ? (
        <div data-needs="1" className="mt-2 space-y-1 rounded-xl bg-[#101826] px-3 py-2 text-xs text-[#C5CCD8]">
          {view.needs.map((n) => <p key={n.side}>Next <b className={sideTone(n.side)}>{n.side}</b> setup: this candle must close {n.side === 'LONG' ? 'above' : 'below'} <span className="num">{price(n.price)}</span>.</p>)}
        </div>
      ) : null}
    </div>
  )
}

export function Candles({ view, now }: { view: LiveView; now: number }) {
  const f = view.forming
  return (
    <section className="rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs">
      <h3 className="text-sm font-semibold">Qualifying candles</h3>
      {f ? (
        <p data-forming="1" className="mt-2 text-[#C5CCD8]">
          This candle is at <span className={`num font-semibold ${sideTone(f.side)}`}>{f.side === 'LONG' ? '+' : '−'}{f.body.toFixed(2)}%</span> and closes in {left(f.closes, now)}. {f.qualifies ? 'It would qualify if it closed now.' : 'It does not qualify so far.'}
        </p>
      ) : null}
      <div className="mt-2 space-y-1">
        {view.recent.map((c) => (
          <div key={c.time} data-candle={c.side} className="flex items-center justify-between rounded-xl bg-[#101826] px-3 py-2">
            <span className={`font-semibold ${sideTone(c.side)}`}>{c.side}</span>
            <span className="num">{c.side === 'LONG' ? '+' : '−'}{c.body.toFixed(2)}%</span>
            <span className="text-[11px] text-[#8A94A6]">{when(c.time)}</span>
          </div>
        ))}
        {!view.recent.length ? <p className="text-[#8A94A6]">None in the last weeks.</p> : null}
      </div>
    </section>
  )
}

const ENDED: Record<string, string> = { stop: 'stop', target: '4R target', liquidated: 'liquidated', end: 'end' }

function Row({ s }: { s: Setup }) {
  const two = s.legs[1]
  return (
    <div data-journal={s.id} className="rounded-xl bg-[#101826] px-3 py-2 text-xs">
      <div className="flex items-center gap-2">
        <span className={`font-semibold ${sideTone(s.dir === 1 ? 'LONG' : 'SHORT')}`}>{s.dir === 1 ? 'LONG' : 'SHORT'}</span>
        <span className="text-[11px] text-[#8A94A6]">{[...new Set(s.exits.map((x) => ENDED[x.reason]))].join(' + ')}</span>
        <span className={`num ml-auto font-semibold ${good(netOf(s))}`}>{money(rOf(s))}</span>
      </div>
      <div className="num mt-1 flex justify-between gap-2 text-[11px] text-[#8A94A6]">
        <span>In {price(s.entry)}{two ? ` and ${price(two.price)}` : ''}</span>
        <span>Out {price(s.exits.at(-1)!.price)}</span>
      </div>
      <div className="mt-0.5 flex justify-between gap-2 text-[11px] text-[#8A94A6]">
        <span>{when(s.legs[0]!.time)}</span>
        <span>{when(s.closed)}</span>
      </div>
    </div>
  )
}

const total = (list: Setup[]) => list.reduce((a, s) => a + rOf(s), 0)
const won = (list: Setup[]) => list.filter((s) => netOf(s) > 0).length

/** Every trade of the strategy: the one running now, the live ones that closed, and the year of back-test before. */
export function Journal({ one }: { one: OnePercentState }) {
  const [older, setOlder] = useState(true)
  const [all, setAll] = useState(false)
  const { view, failed } = one
  if (!view) return <section className="rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs text-[#8A94A6]">{failed ? 'Prices could not be loaded. Trying again…' : 'Loading trades…'}</section>
  const { closed, before } = view.journal
  const past = [...before].reverse()
  const active = view.state === 'OPEN' || view.state === 'WAITING'
  return (
    <section data-paper-journal="1" className="rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">All BTC trades</h3>
        <span className="text-[11px] text-[#8A94A6]">paper, up to $1 at risk each</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {([['Now', active ? view.decision : 'None', view.openR], ['Closed, live', String(closed.length), closed.length ? total(closed) : null], ['Year before', String(before.length), before.length ? total(before) : null]] as const).map(([name, count, sum]) => (
          <div key={name} data-tile={name} className="rounded-xl bg-[#101826] px-3 py-2">
            <div className="text-[11px] text-[#8A94A6]">{name}</div>
            <div className="text-[11px]">{count}</div>
            <div className={`num text-sm font-bold ${sum === null ? 'text-[#8A94A6]' : good(sum)}`}>{sum === null ? '—' : money(sum)}</div>
          </div>
        ))}
      </div>

      <h4 className="mt-3 font-semibold">Now</h4>
      {active ? (
        <div data-active-now="1" className="mt-1 rounded-xl bg-[#101826] px-3 py-2">
          <div className="flex items-center gap-2">
            <span className={`font-semibold ${sideTone(view.decision)}`}>{view.decision}</span>
            <span className="text-[11px] text-[#8A94A6]">{view.state === 'OPEN' ? 'open, too late to join' : 'waiting for the breakout'}</span>
            {view.openR !== null ? <span className={`num ml-auto font-semibold ${good(view.openR)}`}>{money(view.openR)}</span> : null}
          </div>
          <div className="num mt-1 flex justify-between gap-2 text-[11px] text-[#8A94A6]">
            <span>In {price(view.entry)}</span>
            <span>Stop {price(view.stop)}</span>
            <span>4R {price(view.targets.find((t) => !t.done)?.price ?? null)}</span>
          </div>
        </div>
      ) : <p className="mt-1 text-[#8A94A6]">No trade right now. {view.reason}</p>}

      <h4 className="mt-3 font-semibold">Closed since it went live</h4>
      <p className="text-[11px] text-[#8A94A6]">Rules frozen on {when(PAPER_FROM)}. {closed.length ? `${won(closed)} won, ${closed.length - won(closed)} lost.` : 'Nothing has closed since then.'} Fees and slippage are taken off. Each entry risks about $0.50, so a trade with one entry loses about $0.50 at its stop.</p>
      <div className="mt-1 space-y-1">{[...closed].reverse().map((s) => <Row key={s.id} s={s} />)}</div>

      <button data-journal-older="1" className="mt-3 h-10 w-full rounded-xl bg-[#171E2B] text-xs" onClick={() => setOlder((v) => !v)}>{older ? 'Hide the year before' : `Show the year before (${before.length})`}</button>
      {older ? (
        <div className="mt-2 space-y-1">
          <p className="text-[11px] text-[#FFB800]">Back-test. Nobody traded these: {won(before)} won, {before.length - won(before)} lost, {money(total(before))} in total.</p>
          {(all ? past : past.slice(0, 20)).map((s) => <Row key={s.id} s={s} />)}
          {!all && past.length > 20 ? <button data-journal-all="1" className="h-10 w-full rounded-xl bg-[#171E2B] text-xs" onClick={() => setAll(true)}>Show all {past.length}</button> : null}
        </div>
      ) : null}
    </section>
  )
}

export function Results() {
  const [version, setVersion] = useState<'A' | 'B' | 'C'>('C')
  const v = RESULTS.versions[version]
  const rules = { A: ORIGINAL, B: OPTIMISED, C: WITH_TREND }[version]
  const ruin = RESULTS.ruin.bitstamp
  return (
    <section data-one-results="1" className="rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Back-test results</h3>
        <span data-validated={v.validated ? '1' : '0'} className={`rounded-md px-2 py-1 text-[10px] font-semibold ${v.validated ? 'bg-[#00F5A0]/15 text-[#00F5A0]' : 'bg-[#FF3B6B]/15 text-[#FF3B6B]'}`}>{v.validated ? 'VALIDATED' : 'NOT VALIDATED'}</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {(['C', 'A', 'B'] as const).map((id) => (
          <button key={id} data-version={id} aria-pressed={version === id} onClick={() => setVersion(id)} className={`h-10 rounded-xl text-xs font-semibold ${version === id ? 'bg-[#F3F6FA] text-[#05070D]' : 'bg-[#101826] text-[#8A94A6]'}`}>{NAMES[id]}</button>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-[#8A94A6]">Candle body {rules.minBody}–{rules.maxBody}%, trailing above {rules.trailBody}%{rules.trend ? ', only with the 200-day trend' : ''}. Risk {RESULTS.riskPct}% per setup, no size multiplier, after fees and slippage.</p>
      <div className="mt-2 space-y-1">
        {v.sources.map((s) => (
          <div key={s.source} data-source={s.source} className="rounded-xl bg-[#101826] px-3 py-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{SOURCE[s.source]}</span>
              <span className={`num font-semibold ${good(s.perYearPct)}`}>{signed(s.perYearPct)}% a year</span>
            </div>
            <div className="mt-1 text-[11px] text-[#8A94A6]">{s.from.slice(0, 7)} to {s.to.slice(0, 7)} · {s.setups.toLocaleString('en-US')} setups · {s.winRate.toFixed(0)}% won</div>
            <div className="text-[11px] text-[#8A94A6]">Worst fall {s.maxDrawdownPct.toFixed(1)}% · longest losing run {s.losingStreak}</div>
          </div>
        ))}
      </div>
      <div className="mt-3 space-y-1">
        {v.checks.map((c) => (
          <div key={c.name} data-check={c.pass ? '1' : '0'} className="flex gap-2 text-[#C5CCD8]">
            <span className={`w-8 shrink-0 font-semibold ${c.pass ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}>{c.pass ? 'Pass' : 'Fail'}</span>
            <span>{c.name}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[#FFB800]">On Bitstamp, picking the side with a coin flip did as well or better in {v.coinFlip}% of tries.</p>
      <p className="mt-2 text-[#C5CCD8]">The video’s version makes trades 5 times bigger after 5 losses. Started in {ruin.starts} different months, it lost 90% or more of the account {ruin.wipedOut} times. This app never uses it.</p>
      <p className="mt-2 text-[#C5CCD8]">At 50x, {RESULTS.fifty.lost} of {RESULTS.fifty.starts} one-year tests lost 90% of the account, half of them within {RESULTS.fifty.days} days.</p>
      <p className="mt-2 text-[11px] text-[#8A94A6]">Past results, not a promise.</p>
    </section>
  )
}

