import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, CandlestickChart, FlaskConical, ListOrdered, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import type { PlanSpec } from '../components/PlanOverlay'
import type { Candle } from '../core/events'
import { DAY, H4, HOUR, M15, aggregate } from '../core/prime/bars'
import { riskState } from '../core/prime/journal'
import { decide, isOpen, mainPlan, type PlanView, type PrimeView } from '../core/prime/live'
import { liquidityMap } from '../core/prime/liquidity'
import { primeOverlay } from '../core/prime/overlay'
import type { Trigger } from '../core/prime/rules'
import { resultR } from '../core/prime/trade'
import { when } from '../core/steps'
import type { Timeframe } from '../venues/fetch'
import { PRIME_MARKETS, costsOf } from '../venues/prime'
import { TIMEFRAME_MS, candlesAreStale, formatPrice } from '../venues/tfguard'
import { ChartPane, type OverlayFlags, type TradeMark } from './ChartPane'
import { EvidenceCard, LiquidityCard, PASSED, PlansCard, PrimeCard, PrimeJournal, PrimeResults, RiskCard, TriggerPick } from './PrimeCards'
import { BookPanel, IndicatorSheet, MtfStrip, OverlayChips, TFS } from './shared'
import { usePrime } from './usePrime'

const TABS = [
  { id: 'chart', label: 'Chart', icon: CandlestickChart },
  { id: 'plans', label: 'All plans', icon: ListOrdered },
  { id: 'risk', label: 'Risk', icon: ShieldCheck },
  { id: 'journal', label: 'Journal', icon: BookOpen },
  { id: 'tests', label: 'Test results', icon: FlaskConical },
] as const
type Tab = (typeof TABS)[number]['id']

const OVERLAY_KEY = 'jimmy.prime.overlays'
const SETUP_KEY = 'jimmy.prime.view'
function loadOverlays(): OverlayFlags {
  const phone = window.innerWidth < 1024
  const defaults: OverlayFlags = { blackbox: true, zones: !phone, fvg: false, levels: !phone, trendlines: false, patterns: false, liquidity: false, volProfile: false, ema: true, setup: false, plan: true }
  try {
    return { ...defaults, ...(JSON.parse(localStorage.getItem(OVERLAY_KEY) || '{}') as Partial<OverlayFlags>) }
  } catch {
    return defaults
  }
}
function loadChoice(): { market: string; tf: Timeframe; trigger: Trigger } {
  const fallback = { market: 'BTC', tf: '15m' as const, trigger: 'safe' as const }
  try {
    const saved = { ...fallback, ...(JSON.parse(localStorage.getItem(SETUP_KEY) || '{}') as Partial<typeof fallback>) }
    return PRIME_MARKETS.some((m) => m.id === saved.market && !m.missing) && TFS.some((t) => t.id === saved.tf) ? saved : fallback
  } catch {
    return fallback
  }
}
const save = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage is optional */
  }
}

function planOf(p: PlanView | null, price: number | undefined): PlanSpec | null {
  const level = p?.signal ? { entry: p.trade?.entry ?? p.signal.ref, stop: p.trade?.stop ?? p.signal.stop, tp1: p.signal.tp1, tp2: p.signal.tp2 } : p?.draft
  if (!p || !level || !price) return null
  const long = p.idea.side > 0
  return {
    side: long ? 'LONG' : 'SHORT', // Before the tap the entry is the zone. Afterwards it is one price outside it, and the risk runs from there.
    zone: p.stage === 'WATCHING' || p.stage === 'CREATED' ? [p.idea.bottom, p.idea.top] : [level.entry, level.entry], entry: level.entry, stop: level.stop, target: level.tp1, target2: level.tp2, price, mode: isOpen(p) ? 'HOLD' : 'PLAN',
    note: p.needs ? `if 15m closes ${long ? 'above' : 'below'}` : 'after tap and close,',
  }
}

function statusOf(v: PrimeView | null, trigger: Trigger, paused: string): string {
  const d = decide(v, trigger, PASSED, paused)
  const side = d.side > 0 ? 'BUY' : 'SELL'
  return d.paper === 'NO TRADE' ? 'NO TRADE' : d.paper === 'WATCH' ? `${d.word} · WATCHING ${side} ZONE` : `${d.word} · PAPER ${side} OPEN`
}

/** Past paper entries and exits of this rule set, on the chart candle that holds them. */
function marksOf(v: PrimeView | null, trigger: Trigger, tf: number): TradeMark[] {
  return (v?.ended ?? []).filter((p) => p.trigger === trigger && p.trade && p.stage !== 'MISSED').flatMap((p): TradeMark[] => {
    const t = p.trade!
    const long = t.side > 0
    const at = (time: number) => Math.floor(time / tf) * tf
    const r = resultR(t)
    return [
      { time: at(t.opened), kind: long ? 'BUY' : 'SELL', above: !long, text: '', color: long ? '#00F5A0' : '#FF3B6B' },
      ...(t.closed != null ? [{ time: at(t.closed), kind: 'EXIT' as const, above: long, text: `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(1)}R`, color: r >= 0 ? '#00F5A0' : '#FF3B6B' }] : []),
    ]
  })
}

const BIAS = { up: 'Bull', down: 'Bear', range: 'Flat' } as const
/** The structure the engine reads on each of the chart's timeframes. It does not read 1 and 5-minute structure. */
const READS: Partial<Record<Timeframe, number>> = { '15m': M15, '1h': HOUR, '4h': H4, '1d': DAY }

export default function PrimeTerminal() {
  const [choice, setChoice] = useState(loadChoice)
  const { tf, trigger } = choice
  const market = PRIME_MARKETS.find((m) => m.id === choice.market)!
  const [tab, setTab] = useState<Tab>('chart')
  const [overlays, setOverlays] = useState(loadOverlays)
  const [indicatorsOpen, setIndicatorsOpen] = useState(false)
  const [showSub, setShowSub] = useState(false)
  const [marketOpen, setMarketOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [until, setUntil] = useState<number | null>(null)
  const [wide, setWide] = useState(() => window.innerWidth >= 1024)
  const [toast, setToast] = useState('')
  const timer = useRef(0)
  const one = usePrime(market, tf, until, (a) => {
    setToast(a.text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(''), 5000)
  })
  const { snap, view, history, source, now } = one
  const sym = market.id

  useEffect(() => save(OVERLAY_KEY, overlays), [overlays])
  useEffect(() => save(SETUP_KEY, choice), [choice])
  useEffect(() => {
    const size = () => setWide(window.innerWidth >= 1024)
    window.addEventListener('resize', size)
    return () => window.removeEventListener('resize', size)
  }, [])
  const pick = (next: Partial<typeof choice>) => {
    if (next.market && next.market !== choice.market) setUntil(null)
    setChoice((c) => ({ ...c, ...next }))
  }

  const step = TIMEFRAME_MS[tf]
  // In a replay the chart is cut at the chosen moment too. Candles are rebuilt from the 15-minute ones.
  const past = useMemo(() => {
    if (until == null || !history) return null
    const rows = history.rows.filter((c) => c.time + M15 <= until)
    return (step > M15 ? aggregate(rows, M15, step).candles : rows).slice(-180)
  }, [until, history === null, step])
  const candles: Candle[] = past ?? snap?.candles ?? []
  const closed = candles.slice(0, -1)
  const model = useMemo(() => (view && closed.length > 20 ? primeOverlay(view, closed, until != null ? Math.max(step, M15) : step, trigger) : null), [view, closed.at(-1)?.time, closed.length, step, trigger])
  const last = until != null ? view?.price : snap?.last
  const plan = view?.feed.ok ? mainPlan(view, trigger) : null
  const paused = riskState(one.book, trigger, now).pause
  const marks = useMemo(() => marksOf(view, trigger, step), [view, trigger, step])
  const liquidity = view && last ? liquidityMap(last, view.pools, view.asOf, snap && until == null ? { bids: snap.bids, asks: snap.asks, time: snap.ts } : null, until == null ? one.forced : []) : []
  const quote = (id: string) => one.quotes.find((q) => q.id === id)
  const trends = TFS.map((t) => {
    const found = view?.trends.find((x) => x.tf === READS[t.id])
    return { tf: t.id, bias: found ? BIAS[found.trend] : ('…' as const), score: null }
  })
  const pickTf = (next: Timeframe) => pick({ tf: next })
  const blocked = (id: Timeframe) => until != null && TIMEFRAME_MS[id] < M15

  const chart = (
    <div className={`glass min-w-0 overflow-hidden ${expanded ? 'fixed inset-x-0 top-0 z-50 h-dvh pb-[env(safe-area-inset-bottom)] lg:relative lg:z-auto' : 'relative h-[50dvh] min-h-[340px] rounded-2xl'} lg:h-[calc(100dvh-320px)] lg:min-h-[420px]`}>
      {candles.length && (past || snap?.tf === tf) ? (
        <ErrorBoundary label="chart" onReload={() => pick({})}>
          <ChartPane
            chartKey={`prime:${source?.label}:${tf}${until != null ? ':replay' : ''}`}
            chartSym={sym}
            showSubPanes={showSub && until == null}
            expanded={expanded}
            onExpand={() => setExpanded((v) => !v)}
            candles={candles}
            setup={null}
            liqPrices={[]}
            cvd={candles.reduce<number[]>((a, c) => [...a, (a.at(-1) ?? 0) + (c.buyVolume == null ? 0 : 2 * c.buyVolume - c.volume)], [])}
            oi={snap?.oi ? [{ time: candles.at(-1)!.time, value: snap.oi }] : []}
            funding={snap?.funding ? [{ time: candles.at(-1)!.time, value: snap.funding }] : []}
            overlays={overlays}
            model={model ?? EMPTY}
            plan={planOf(plan, last)}
            planStatus={view ? statusOf(view, trigger, paused) : 'READING CANDLES…'}
            boxStatus=""
            trades={marks}
          />
        </ErrorBoundary>
      ) : <div className="flex h-full items-center justify-center px-4 text-center text-sm text-[#8A94A6]">{one.error || `Loading ${market.name}…`}</div>}
      {until == null && candles.length && candlesAreStale(candles, tf) ? <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 text-center text-xs text-[#FFB800]">Updating candles…</div> : null}
    </div>
  )
  const source_line = (
    <p data-source="1" className="text-[11px] text-[#8A94A6]">
      {source ? source.label : market.name}. {market.note}.{source?.kind === 'SPOT' && market.perp ? <span className="text-[#FFB800]"> The perpetual could not be reached, so everything here is spot.</span> : null}{source?.kind === 'SPOT' ? ' Spot plans are buys only.' : null}
      {view?.feed.missing ? <span className="text-[#FFB800]"> {view.feed.missing} candles are missing and were not filled in.</span> : null}
    </p>
  )
  const replay = (
    <section data-replay={until ?? ''} className="rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Replay</h3>
        <span className={`num text-[11px] ${until == null ? 'text-[#8A94A6]' : 'text-[#FFB800]'}`}>{until == null ? 'Live now' : when(until)}</span>
      </div>
      {one.span ? (
        <>
          <input aria-label="Replay moment" className="mt-2 w-full" type="range" min={Math.max(one.span.first + 21 * DAY, one.span.last - 30 * DAY)} max={one.span.last} step={M15} value={until ?? one.span.last}
            onChange={(e) => { const t = Number(e.target.value); setUntil(t >= one.span!.last ? null : t); if (step < M15) pickTf('15m') }} />
          <div className="mt-2 grid grid-cols-3 gap-2">
            {([['−15 min', -M15], ['+15 min', M15]] as const).map(([name, d]) => <button key={name} data-replay-step={d} className="h-10 rounded-xl bg-[#171E2B]" onClick={() => { const t = (until ?? one.span!.last) + d; setUntil(t >= one.span!.last ? null : t); if (step < M15) pickTf('15m') }}>{name}</button>)}
            <button data-replay-live="1" className="h-10 rounded-xl bg-[#171E2B] disabled:opacity-40" disabled={until == null} onClick={() => setUntil(null)}>Back to live</button>
          </div>
        </>
      ) : null}
      <p className="mt-2 text-[11px] text-[#8A94A6]">Shows only what was known at that moment. It writes nothing to the journal.</p>
    </section>
  )
  const call = <PrimeCard sym={sym} view={view} trigger={trigger} paused={paused} now={until ?? now} replay={until != null} mark={snap?.last} />
  const evidence = <EvidenceCard view={view} trigger={trigger} />
  const trigs = <TriggerPick trigger={trigger} onPick={(t) => pick({ trigger: t })} />
  const plans = <PlansCard sym={sym} view={view} trigger={trigger} now={until ?? now} />
  const map = <LiquidityCard sym={sym} rows={liquidity} perp={source?.kind === 'PERP'} />
  const risk = <RiskCard key={`${sym}:${trigger}`} sym={sym} view={view} trigger={trigger} book={one.book} costs={costsOf(source?.kind ?? 'PERP')} now={now} onRisk={one.setRisk} />
  const journal = <PrimeJournal book={one.book} trigger={trigger} now={now} />
  const live = until == null && snap?.live
  const change = snap && Number.isFinite(snap.changePct) ? `${snap.changePct.toFixed(2)}%` : '—'
  const legend = overlays.ema || overlays.blackbox ? (
    <p data-legend="1" className="text-[11px] text-[#8A94A6]">
      {overlays.ema ? <><span className="text-[#00D9FF]">9 average</span> · <span className="text-[#00F5A0]">20 average</span> · dashed: VWAP. </> : null}
      {overlays.blackbox ? 'Black: two zones overlap. ' : null}
      {overlays.fvg ? 'Cyan and violet: gaps. ' : null}
      {overlays.levels ? 'Amber: day, week, session and estimated volume levels.' : null}
    </p>
  ) : null

  return (
    <div data-prime="1" className="min-h-dvh w-full max-w-[100vw] overflow-x-hidden pb-[calc(5rem+env(safe-area-inset-bottom))] text-[#F3F6FA] lg:pb-4">
      <header className="sticky top-0 z-20 border-b border-[rgba(148,163,184,0.14)] bg-[#05070D]/80 px-3 pb-2 pt-2 backdrop-blur-xl lg:px-4">
        <div className="flex h-11 items-center gap-2 lg:hidden">
          <button data-market-button="1" className="glass flex min-w-0 items-center gap-2 rounded-xl px-3 py-2" onClick={() => setMarketOpen(true)}>
            <span className="truncate text-sm font-semibold">{market.name.replace(' perp', '')}</span>
            <span data-live-price="1" className="num text-sm">{last ? formatPrice(sym, last) : '—'}</span>
            <span data-market-badge="1" className="rounded-full bg-[#00D9FF]/12 px-1.5 py-0.5 text-[10px] text-[#00D9FF]">{source?.kind ?? '…'}</span>
            <span className={`num rounded-full px-2 py-0.5 text-[11px] ${(snap?.changePct ?? 0) >= 0 ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#FF3B6B]/12 text-[#FF3B6B]'}`}>{change}</span>
          </button>
          <span className="ml-auto flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-[#8A94A6]">
            <span className={`h-2 w-2 rounded-full ${live ? 'pulse-dot bg-[#00F5A0]' : 'bg-[#8A94A6]'}`} />
            {until != null ? 'REPLAY' : live ? 'LIVE' : 'DELAYED'}
          </span>
        </div>
        <div className="hidden items-center gap-3 lg:flex">
          <div className="flex items-center gap-2 pr-2">
            <span className={`h-2 w-2 rounded-full ${live ? 'pulse-dot bg-[#00F5A0] shadow-[0_0_10px_#00F5A0]' : 'bg-[#8A94A6]'}`} />
            <span className="text-sm font-semibold tracking-[0.16em]">JIMMY</span>
            <span className="text-[11px] text-[#8A94A6]">{until != null ? 'REPLAY' : live ? `LIVE ${snap.latencyMs}ms` : 'DELAYED'}</span>
          </div>
          <div className="no-scrollbar flex min-w-0 gap-3 overflow-x-auto">
            {PRIME_MARKETS.map((m) => {
              const q = quote(m.id)
              const price = m.id === sym && last ? last : q?.price
              return (
                <button key={m.id} data-market={m.id} disabled={m.missing} title={m.note} onClick={() => pick({ market: m.id })} className={`shrink-0 rounded-xl px-3 py-2 text-left disabled:opacity-60 ${sym === m.id ? 'bg-[#101826] shadow-[0_0_16px_rgba(0,217,255,0.18)]' : 'glass'}`}>
                  <div className="text-xs font-semibold">{m.id}</div>
                  <div className="num text-xs text-[#8A94A6]">{price ? formatPrice(m.id, price) : m.missing ? 'no feed' : '—'} <span className="text-[10px] text-[#00D9FF]">{m.id === sym ? source?.kind : q?.kind}</span> <span className={(q?.change ?? 0) >= 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{q?.change == null ? '' : `${q.change.toFixed(2)}%`}</span></div>
                </button>
              )
            })}
          </div>
        </div>
      </header>

      {wide ? (
        <div className="grid gap-3 px-4 pt-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(240px,0.5fr)_minmax(280px,0.62fr)]">
          <div className="min-w-0 space-y-3">
            <div className="flex items-center gap-2">
              {TFS.map((item) => <button key={item.id} data-tf={item.id} aria-pressed={tf === item.id} disabled={blocked(item.id)} onClick={() => pickTf(item.id)} className={`rounded-full px-3 py-1.5 text-xs disabled:opacity-40 ${tf === item.id ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'glass text-[#8A94A6]'}`}>{item.label}</button>)}
              <button className={`rounded-full px-3 py-1.5 text-xs ${showSub ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'glass text-[#8A94A6]'}`} onClick={() => setShowSub((v) => !v)}>Sub-panes</button>
            </div>
            <OverlayChips overlays={overlays} setOverlays={setOverlays} />
            <MtfStrip rows={trends} active={tf} onPick={(next) => { if (!blocked(next)) pickTf(next) }} />
            {chart}
            {legend}
            {source_line}
            {replay}
            {journal}
          </div>
          <div className="space-y-3">
            {trigs}
            {call}
            {evidence}
            {plans}
            <BookPanel snap={until == null ? snap : null} />
          </div>
          <div className="space-y-3">
            {risk}
            {map}
            <PrimeResults />
          </div>
        </div>
      ) : (
        <div className="px-3 pt-3" data-mobile-scroll="1">
          {tab === 'chart' ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="grid min-w-0 flex-1 grid-cols-6 gap-1">
                  {TFS.map((item) => {
                    const bias = trends.find((t) => t.tf === item.id)!.bias
                    return (
                      <button key={item.id} data-tf={item.id} aria-pressed={tf === item.id} disabled={blocked(item.id)} onClick={() => pickTf(item.id)} className={`flex h-11 flex-col items-center justify-center rounded-xl disabled:opacity-40 ${tf === item.id ? 'bg-[#00F5A0]/12 ring-1 ring-[#00F5A0]/40' : 'bg-[#101826]'}`}>
                        <span className={`text-[13px] font-semibold ${tf === item.id ? 'text-[#00F5A0]' : 'text-[#F3F6FA]'}`}>{item.label}</span>
                        {READS[item.id] ? <span className={`text-[10px] ${bias === 'Bull' ? 'text-[#00F5A0]' : bias === 'Bear' ? 'text-[#FF3B6B]' : 'text-[#8A94A6]'}`}>{bias}</span> : null}
                      </button>
                    )
                  })}
                </div>
                <button aria-label="Indicators" aria-expanded={indicatorsOpen} className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${indicatorsOpen ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#101826] text-[#8A94A6]'}`} onClick={() => setIndicatorsOpen((v) => !v)}><SlidersHorizontal size={18} /></button>
              </div>
              {indicatorsOpen ? <IndicatorSheet overlays={overlays} setOverlays={setOverlays} showSub={showSub} setShowSub={setShowSub} /> : null}
              {chart}
              {legend}
              {source_line}
              {trigs}
              {call}
              {evidence}
              {replay}
              {map}
              <BookPanel snap={until == null ? snap : null} />
            </div>
          ) : null}
          {tab === 'plans' ? <div className="space-y-3">{trigs}{plans}</div> : null}
          {tab === 'risk' ? risk : null}
          {tab === 'journal' ? <div className="space-y-3">{trigs}{journal}</div> : null}
          {tab === 'tests' ? <PrimeResults /> : null}
        </div>
      )}

      <nav className="bottom-nav fixed inset-x-0 bottom-0 z-30 lg:hidden">
        <div className="grid h-14 grid-cols-5" data-bottom-nav="1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} data-tab={id} aria-pressed={tab === id} onClick={() => { setTab(id); window.scrollTo({ top: 0 }) }} className={`relative flex flex-col items-center justify-center gap-1 whitespace-nowrap text-[10px] ${tab === id ? 'text-[#00F5A0]' : 'text-[#8A94A6]'}`}>
              {tab === id ? <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-[#00F5A0]" /> : null}
              <Icon size={20} strokeWidth={1.8} />
              {label}
            </button>
          ))}
        </div>
      </nav>

      {marketOpen ? (
        <div className="fixed inset-0 z-50 bg-black/60 p-4" onClick={() => setMarketOpen(false)}>
          <div data-market-list="1" className="glass mt-10 max-h-[80dvh] space-y-2 overflow-y-auto rounded-2xl p-3" onClick={(e) => e.stopPropagation()}>
            {PRIME_MARKETS.map((m) => {
              const q = quote(m.id)
              return (
                <button key={m.id} data-market={m.id} disabled={m.missing} className="flex w-full items-center justify-between gap-3 rounded-xl bg-[#171E2B] px-3 py-2.5 text-left disabled:opacity-60" onClick={() => { pick({ market: m.id }); setMarketOpen(false) }}>
                  <span className="min-w-0"><span className="block font-semibold">{m.name}</span><span className="block text-[11px] text-[#8A94A6]">{m.note}</span></span>
                  <span className="num shrink-0 text-right text-sm">{q ? formatPrice(m.id, q.price) : m.missing ? 'no feed' : '—'}<span className="block text-[10px] text-[#00D9FF]">{q?.kind ?? ''}</span></span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
      {toast ? <div data-toast="1" className="fixed bottom-24 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-full bg-[#F3F6FA] px-4 py-2 text-center text-xs font-semibold text-[#05070D]">{toast}</div> : null}
    </div>
  )
}

/** Until the engine has answered, nothing is drawn. The chart must not fall back to the other workspace's levels. */
const EMPTY = { boxes: [], zones: [], gaps: [], levels: [], trends: [], pattern: null, structure: [], liquidity: [], ema: [], vwap: [], profile: [], poc: 0 }
