import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, CandlestickChart, FlaskConical, LayoutTemplate, ListOrdered, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import type { NextPlan, PlanSpec } from '../components/PlanOverlay'
import type { Candle } from '../core/events'
import { chartOf, toMarket, viewFor, withChart, withView } from '../core/layout'
import { DAY, H4, HOUR, M15, MINUTE, aggregate } from '../core/prime/bars'
import { ABOUT, PANES, onCandles, rsi, sessionVwap, whyNot, type Available, type IndicatorId, type IndicatorSet, type PaneId } from '../core/prime/indicators'
import { riskState, type Alert } from '../core/prime/journal'
import { decide, focusPlan, inShow, isOpen, mainPlan, methodOf, only, solo, type PlanView, type PrimeView } from '../core/prime/live'
import { liquidityMap } from '../core/prime/liquidity'
import { blackBoxes, primeOverlay } from '../core/prime/overlay'
import type { Trigger } from '../core/prime/rules'
import { resultR } from '../core/prime/trade'
import { when } from '../core/steps'
import type { Timeframe } from '../venues/fetch'
import { PRIME_MARKETS, costsOf } from '../venues/prime'
import { TIMEFRAME_MS, candlesAreStale, formatPrice } from '../venues/tfguard'
import { ChartPane, type OverlayFlags, type OwnLayout, type TradeMark } from './ChartPane'
import { EvidenceCard, LiquidityCard, MethodPick, PASSED, PlansCard, PrimeCard, PrimeJournal, PrimeResults, RiskCard, TriggerPick } from './PrimeCards'
import { sumUp, type LegendState } from '../core/legends'
import { LegendResults, LegendsCard, legendLines, type Follow } from './LegendsCard'
import { LayoutSheet, PrimeChips, PrimeIndicators } from './PrimeLayout'
import { TradesCard } from './PrimeTrades'
import { BookPanel, MtfStrip, TFS } from './shared'
import { alertState, notify, switchAlerts } from './tradeAlerts'
import { ScalpCard, scalpLine } from './ScalpCard'
import { useScalp } from './useScalp'
import type { ScalpState } from '../core/scalp'
import { SetupBar, fourStatus, setupStatus } from './SetupBar'
import { TrendCard } from './TrendCard'
import { useLegends } from './useLegends'
import { useLayout } from './useLayout'
import { usePrime } from './usePrime'
import { usePrimeScan } from './usePrimeScan'

const TABS = [
  { id: 'chart', label: 'Chart', icon: CandlestickChart },
  { id: 'plans', label: 'All plans', icon: ListOrdered },
  { id: 'risk', label: 'Risk', icon: ShieldCheck },
  { id: 'journal', label: 'Journal', icon: BookOpen },
  { id: 'tests', label: 'Test results', icon: FlaskConical },
] as const

const TITLES = Object.fromEntries(PANES.map((id) => [id, ABOUT[id].label])) as Record<PaneId, string>

const NONE: never[] = []

function planOf(p: PlanView | null, price: number | undefined): PlanSpec | null {
  const level = p?.signal ? { entry: p.trade?.entry ?? p.signal.ref, stop: p.trade?.stop ?? p.signal.stop, tp1: p.signal.tp1, tp2: p.signal.tp2 } : p?.draft
  if (!p || !level || !price) return null
  const long = p.idea.side > 0
  const half = p.stage === 'TP1'
  return {
    always: true, half,
    side: long ? 'LONG' : 'SHORT', // Before the tap the entry is the zone. Afterwards it is one price outside it, and the risk runs from there.
    zone: p.stage === 'WATCHING' || p.stage === 'CREATED' ? [p.idea.bottom, p.idea.top] : [level.entry, level.entry], entry: level.entry, stop: level.stop, target: half ? level.tp2 : level.tp1, target2: half ? undefined : level.tp2, price, mode: isOpen(p) ? 'HOLD' : 'PLAN',
    note: p.needs ? `if 15m closes ${long ? 'above' : 'below'}` : 'after tap and close,',
  }
}

/** The open trade of a followed strategy as the same green and red box. */
function boxOf(s: LegendState | undefined, price: number | undefined): PlanSpec | null {
  const t = s && sumUp(s)
  if (!s || !t || !price) return null
  const long = t.side > 0
  const half = s.open.length === 1 ? s.open[0]!.target : undefined
  const days = s.id === 'ensemble'
  return {
    always: true, side: long ? 'LONG' : 'SHORT', zone: [t.entry, t.entry], entry: t.entry, stop: long ? t.exits[1] : t.exits[0], target: half ?? t.entry, runs: half == null, price, mode: 'HOLD', note: '',
    exit: days ? `${t.n > 1 ? 'FIRST ' : ''}EXIT if a day closes ${long ? 'below' : 'above'}` : 'EXIT',
  }
}

function scalpBox(s: ScalpState, price: number | undefined): PlanSpec | null {
  const t = s.open
  return t && price ? { always: true, side: 'LONG', zone: [t.entry, t.entry], entry: t.entry, stop: t.exit, target: t.entry, runs: true, price, mode: 'HOLD', note: '', exit: 'EXIT if 1H closes below' } : null
}

const scalpLines = (s: ScalpState | null) => (s?.open ? [
  { side: 'bull' as const, top: s.open.entry, bottom: s.open.entry, time: 0, open: true, label: `Scalp LONG from ${Math.round(s.open.entry).toLocaleString('en-US')}` },
  { side: 'bear' as const, top: s.open.exit, bottom: s.open.exit, time: 0, open: true, label: `Scalp exit if 1H closes below ${Math.round(s.open.exit).toLocaleString('en-US')}` },
] : [])

/** What is planned next: the scalp, and the nearest waiting order of the followed strategies. Nearest first. */
function nextPlans(states: LegendState[], quick: ScalpState | null, price: number | undefined): NextPlan[] {
  if (!price) return []
  const orders = states.flatMap((s) => s.orders.map((o) => ({ ...o, half: s.id === 'steady' })))
  const nearest = orders.sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price) || Number(b.half) - Number(a.half)).slice(0, 1)
  return [
    ...(quick?.next ? [{ side: 'LONG' as const, entry: quick.next.price, stop: quick.next.stop, text: 'SCALP BUY if 1H closes above' }] : []),
    ...nearest.map((o) => ({ side: o.side > 0 ? 'LONG' as const : 'SHORT' as const, entry: o.price, stop: o.stop, ...(o.half ? { target: 2 * o.price - o.stop } : {}), text: o.side > 0 ? 'BUY above' : 'SELL below' })),
  ].sort((a, b) => Math.abs(a.entry - price) - Math.abs(b.entry - price))
}

/** With no trade open, the nearest plan is the main box. */
function planFrom(p: NextPlan | undefined, price: number | undefined): PlanSpec | null {
  if (!p || !price) return null
  const quick = p.text.startsWith('SCALP')
  return {
    always: true, tint: true, side: p.side, zone: [p.entry, p.entry], entry: p.entry, stop: p.stop, target: p.target ?? p.entry, runs: p.target == null, price, mode: 'PLAN',
    note: quick ? 'scalp if 1H closes above' : p.side === 'LONG' ? 'if BTC rises above' : 'if BTC falls below', exit: quick ? 'PLANNED EXIT if 1H closes below' : undefined,
  }
}

function statusOf(v: PrimeView | null, trigger: Trigger, paused: string): string {
  const d = decide(v, trigger, PASSED, paused)
  const side = d.side > 0 ? 'BUY' : 'SELL'
  if (d.paper === 'LONG' || d.paper === 'SHORT') return `${d.paper} OPEN · PAPER`
  return d.paper === 'WATCH' ? `WAITING TO ${side}` : v?.feed.ok ? 'WAITING FOR A SETUP' : 'NO TRADE · PRICES NOT READY'
}

/** Paper entries and exits on the chart candle that holds them. Several of a kind in one candle become one mark with their number or sum. */
function marksOf(v: PrimeView | null, trigger: Trigger | 'both', tf: number): TradeMark[] {
  const at = (time: number) => Math.floor(time / tf) * tf
  const entries = new Map<string, { time: number; long: boolean; n: number }>()
  // Weeks of trades fall into a few 4H or 1D candles, so there only the entries are marked.
  const bare = trigger === 'both' && tf >= H4
  const exits = new Map<string, { time: number; long: boolean; r: number }>()
  for (const p of v?.ended ?? []) {
    if ((trigger !== 'both' && p.trigger !== trigger) || !p.trade || p.stage === 'MISSED') continue
    const t = p.trade
    const long = t.side > 0
    const from = `${at(t.opened)}${long}`
    entries.set(from, { time: at(t.opened), long, n: (entries.get(from)?.n ?? 0) + 1 })
    if (t.closed == null || bare) continue
    const to = `${at(t.closed)}${long}`
    exits.set(to, { time: at(t.closed), long, r: (exits.get(to)?.r ?? 0) + resultR(t) })
  }
  return [
    ...[...entries.values()].map(({ time, long, n }): TradeMark => ({ time, kind: long ? 'BUY' : 'SELL', above: !long, text: n > 1 && !bare ? `${n}` : '', color: long ? '#00F5A0' : '#FF3B6B' })),
    ...[...exits.values()].map(({ time, long, r }): TradeMark => ({ time, kind: 'EXIT', above: long, text: `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(1)}R`, color: r >= 0 ? '#00F5A0' : '#FF3B6B' })),
  ]
}

const BIAS = { up: 'Bull', down: 'Bear', range: 'Flat' } as const
/** The structure the engine reads on each of the chart's timeframes. It does not read 1 and 5-minute structure. */
const READS: Partial<Record<Timeframe, number>> = { '15m': M15, '1h': HOUR, '4h': H4, '1d': DAY }

export default function PrimeTerminal() {
  const { store, change, problem, latest } = useLayout()
  const { tab, show } = store
  const [picked, setPicked] = useState('')
  const saved = chartOf(store)
  const { tf, on } = saved
  const market = PRIME_MARKETS.find((m) => m.id === store.market)!
  const setOn = (fn: (on: IndicatorSet) => IndicatorSet) => change((s) => withChart(s, { on: fn(chartOf(s).on) }))
  const [sheet, setSheet] = useState<'' | 'indicators' | 'layout'>('')
  const [moved, setMoved] = useState(0)
  const [marketOpen, setMarketOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [until, setUntil] = useState<number | null>(null)
  const [wide, setWide] = useState(() => window.innerWidth >= 1024)
  const [toast, setToast] = useState('')
  const timer = useRef(0)
  const told = useRef(new Set<string>())
  const [alerts, setAlerts] = useState(alertState)
  const one = usePrime(market, tf, until, tell)
  const [follow, setFollow] = useState<Follow>(() => {
    // 'all' is what "All four" was saved as when it still brought every PRIME plan with it.
    try { const v = localStorage.getItem('jimmy.prime.mode'); return v === 'one' || v === 'four' ? v : 'every' } catch { return 'every' }
  })
  const scans = usePrimeScan(alerts === 'on', one.setBook, tell)
  function tell(a: Alert) {
    // The many PRIME plans stay quiet unless they are asked for. They are still listed.
    if (follow !== 'every') return
    const e = a.entry
    if (!inShow(e.rule, show) || (e.stage === 'TAPPED' && (show === 'all' || e.trigger !== store.trigger))) return
    const s = e.stage === 'ACTIVE' || e.stage === 'CONFIRMED' ? e.signal : undefined
    // Said once: when it is confirmed, not again when it fills or when a second rule confirms the same trade.
    if (s) {
      const once = `${e.source}|${e.trigger}|${methodOf(e.rule)}|${s.decided}`
      if (told.current.has(once)) return
      told.current.add(once)
    }
    const price = (n: number) => formatPrice(e.market, n)
    const levels = s ? `Entry ${e.trade ? '' : 'about '}${price(e.trade?.entry ?? s.ref)}, stop ${price(s.stop)}, targets ${price(s.tp1)} and ${price(s.tp2)}.` : ''
    setToast(s ? `${a.text}. ${levels}` : a.text)
    if (e.stage !== 'TAPPED') void notify(s ? `${e.market} ${e.side > 0 ? 'LONG' : 'SHORT'} activated (paper)` : a.text, `${levels} Paper test only, these rules are not proven.`.trim(), a.id)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(''), 9000)
  }
  const { snap, history, source, now } = one
  // With all rules shown, one plan is in focus and the cards about a single plan follow it.
  const all = show === 'all'
  const view = useMemo(() => (one.view && show !== 'all' ? only(one.view, show) : one.view), [one.view, show])
  const focus = useMemo(() => (!view ? null : all ? focusPlan(view, picked) : mainPlan(view, store.trigger)), [view, all, picked, store.trigger])
  const trigger = all ? focus?.trigger ?? 'safe' : store.trigger
  const both = all ? 'both' as const : trigger
  const single = useMemo(() => (view && all ? solo(view, focus) : view), [view, all, focus])
  const sym = market.id

  useEffect(() => {
    const size = () => setWide(window.innerWidth >= 1024)
    window.addEventListener('resize', size)
    return () => window.removeEventListener('resize', size)
  }, [])
  const pickMarket = (id: string) => {
    if (id !== sym) setUntil(null)
    setPicked('')
    change((s) => toMarket(s, id))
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
  // VWAP starts at midnight, which is often earlier than the first candle shown, so it is added up from the longer history.
  const base = history ? (step < M15 ? { rows: history.fine, step: MINUTE } : { rows: history.rows, step: M15 }) : null
  const whole = base?.rows.filter((c) => c.time + base.step <= history!.at)
  const vwap = useMemo(() => (whole && base ? sessionVwap(whole, base.step, closed, step) : []), [whole?.at(-1)?.time, whole?.length, closed[0]?.time, closed.at(-1)?.time, step])
  const model = useMemo(() => (view && closed.length > 20 ? primeOverlay(view, closed, until != null ? Math.max(step, M15) : step, trigger, vwap, focus) : null), [view, closed.at(-1)?.time, closed.length, step, trigger, vwap, focus])
  const last = until != null ? view?.price : snap?.last
  // Bitcoin only. They are about today, so a replay does not show them.
  const btc = sym === 'BTC' && until == null
  // The setup is watched on every market, so that its status and its alert are not missed while another one is open.
  const quoted = one.quotes.find((q) => q.id === 'BTC')
  const btcKind = sym === 'BTC' ? source?.kind : quoted?.kind
  const btcPrice = sym === 'BTC' ? snap?.last : quoted?.price
  const announce = (title: string, text: string, id: string) => {
    setToast(`${title}. ${text}`)
    void notify(title, text, id)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(''), 9000)
  }
  const kindOf = btcKind === 'PERP' ? 'perp' : btcKind === 'SPOT' ? 'spot' : null
  const legend = useLegends(kindOf, btcPrice, follow !== 'one', announce)
  const quick = useScalp(follow === 'every' ? kindOf : null, btcPrice, now, announce)
  const [draw, setDraw] = useState(() => { try { return localStorage.getItem('jimmy.prime.legends') !== '0' } catch { return true } })
  // The Bitcoin chart draws the strategies that are followed and the black box. A PRIME plan appears there only after a tap on it.
  const calm = btc && follow !== 'every' && !picked
  const today = Math.floor(now / DAY) * DAY
  const steady = legend.states?.find((s) => s.id === 'steady')
  const plan = view?.feed.ok ? focus : null
  const prime = calm ? null : planOf(plan, last)
  // One open trade gets the box: the best setup first, and on charts up to 1H an open scalp before that (15m, then 1H). The others keep their lines.
  const showing = btc && draw && on.plan && !picked
  const followed = legend.states?.filter((s) => follow !== 'one' || s.id === 'steady') ?? NONE
  const daily = showing ? followed.find((s) => s.open.length) : undefined
  const short = step <= TIMEFRAME_MS['1h'] || !daily
  const mine = showing && short && plan && isOpen(plan) ? prime : null
  const fast = showing && !mine && quick.state?.open && short ? scalpBox(quick.state, btcPrice) : null
  const boxed = mine || fast ? undefined : daily
  const next = showing ? nextPlans(followed, step <= TIMEFRAME_MS['1h'] ? quick.state : null, btcPrice) : NONE
  const main = mine ?? fast ?? boxOf(boxed, btcPrice) ?? prime ?? planFrom(next[0], btcPrice)
  const spec = main && showing ? { ...main, more: [...(prime && main !== prime ? [{ side: prime.side, entry: prime.entry, stop: prime.stop, target: prime.target, text: `15m SCALP ${prime.side === 'LONG' ? 'BUY' : 'SELL'} ${plan && isOpen(plan) ? 'OPEN from' : 'at'}` }] : []), ...(fast || boxed || prime ? next : next.slice(1))] } : main
  const lines = followed.filter((s) => s !== boxed).map((s) => ({ ...s, orders: s.orders.filter((o) => !next.some((n) => n.entry === o.price)) }))
  const drawn = useMemo(() => (model && btc && ((draw && legend.states) || calm) ? { ...model, boxes: calm ? model.boxes.map(quiet) : model.boxes, plans: [...(calm ? [] : model.plans ?? []), ...(!draw || !legend.states ? [] : [...legendLines(lines), ...(fast ? [] : scalpLines(quick.state))])] } : model), [model, btc, draw, follow, calm, boxed, fast === null, next.map((n) => n.entry).join(), quick.state, legend.states])
  const paused = riskState(one.book, trigger, now).pause
  const marks = useMemo(() => marksOf(view, both, step), [view, both, step])
  const stateOf = (rows: { time: number }[] | undefined) => (rows == null ? 'loading' as const : rows.length ? 'ok' as const : 'none' as const)
  const oi = useMemo(() => (one.reported ? onCandles(one.reported.oi, candles, step) : undefined), [one.reported, candles.at(-1)?.time, candles.length, step])
  const funding = useMemo(() => (one.reported ? onCandles(one.reported.funding, candles, step) : undefined), [one.reported, candles.at(-1)?.time, candles.length, step])
  const have: Available = {
    kind: source?.kind ?? null, step, closed: candles.length ? closed.length : 180, sides: !candles.length || candles.some((c) => (c.buyVolume ?? 0) > 0),
    oi: stateOf(oi), funding: stateOf(funding), replay: until != null, yesterday: view ? Boolean(view.profile) : null,
  }
  const shown = (id: IndicatorId) => on[id] && !whyNot(id, have)
  const panes = useMemo(() => {
    const out: OwnLayout['panes'] = {}
    const tint = (up: boolean) => (up ? 'rgba(0,245,160,0.5)' : 'rgba(255,59,107,0.5)')
    if (shown('volume')) out.volume = candles.map((c) => ({ time: c.time, value: c.volume, color: tint(c.close >= c.open) }))
    if (shown('rsi')) {
      const values = rsi(closed.map((c) => c.close))
      out.rsi = closed.flatMap((c, i) => (Number.isFinite(values[i]) ? [{ time: c.time, value: values[i]! }] : []))
    }
    if (shown('cvd')) {
      let sum = 0
      out.cvd = candles.map((c) => ({ time: c.time, value: (sum += c.buyVolume == null ? 0 : 2 * c.buyVolume - c.volume) }))
    }
    if (shown('oi')) out.oi = oi
    if (shown('funding')) out.funding = funding?.map((p) => ({ ...p, color: tint(p.value >= 0) }))
    return out
  }, [candles, on, oi, funding, have.kind, have.replay, have.sides])
  const overlays = useMemo((): OverlayFlags => ({
    plan: on.plan, blackbox: on.blackbox, zones: on.zones, fvg: on.fvg, levels: on.levels, trendlines: on.trendlines, patterns: on.structure, liquidity: on.liquidity, volProfile: on.profile, ema: false, setup: false,
  }), [on])
  const each = useMemo(() => ({ ema9: on.ema9, ema20: on.ema20, vwap: on.vwap, dayprofile: on.dayprofile, fib: on.fib, channel: on.channel, plans: on.plan }), [on])
  const where = `${sym}|${tf}${until != null ? ':replay' : ''}`
  const liquidity = view && last ? liquidityMap(last, view.pools, view.asOf, snap && until == null ? { bids: snap.bids, asks: snap.asks, time: snap.ts } : null, until == null ? one.forced : []) : []
  const quote = (id: string) => one.quotes.find((q) => q.id === id)
  const trends = TFS.map((t) => {
    const found = view?.trends.find((x) => x.tf === READS[t.id])
    return { tf: t.id, bias: found ? BIAS[found.trend] : ('…' as const), score: null }
  })
  const pickTf = (next: Timeframe) => change((s) => withChart(s, { tf: next }))
  const blocked = (id: Timeframe) => until != null && TIMEFRAME_MS[id] < M15

  const chart = (
    <div className={`glass min-w-0 overflow-hidden ${expanded ? 'fixed inset-x-0 top-0 z-50 h-dvh pb-[env(safe-area-inset-bottom)] lg:relative lg:z-auto' : `relative rounded-2xl ${saved.tall ? 'h-[74dvh] min-h-[460px]' : 'h-[50dvh] min-h-[340px]'}`} ${saved.tall ? 'lg:h-[calc(100dvh-130px)]' : 'lg:h-[calc(100dvh-320px)]'} lg:min-h-[420px]`}>
      {candles.length && (past || snap?.tf === tf) ? (
        <ErrorBoundary label="chart" onReload={() => setMoved((n) => n + 1)}>
          <ChartPane
            chartKey={`prime:${source?.label}:${tf}${until != null ? ':replay' : ''}`}
            chartSym={sym}
            showSubPanes={false}
            expanded={expanded}
            onExpand={() => setExpanded((v) => !v)}
            candles={candles}
            setup={null}
            liqPrices={[]}
            cvd={NONE}
            oi={NONE}
            funding={NONE}
            own={{
              each, panes, titles: TITLES, sizes: saved.sizes, grid: saved.grid, log: saved.log, where, view: viewFor(saved, until != null), moved,
              onSizes: (sizes) => change((s) => withChart(s, { sizes })),
              onView: (at, v) => change((s) => withView(s, at, v)),
            }}
            overlays={overlays}
            model={drawn ?? EMPTY}
            plan={spec}
            planStatus={fast ? 'SCALP LONG ACTIVE · PAPER' : calm || boxed ? `${follow === 'one' ? 'BTC SETUP' : 'ALL FOUR'}: ${(follow === 'one' ? setupStatus(steady, btcPrice, today) : fourStatus(legend.states, btcPrice, today)).title} · PAPER` : view ? `${btc ? 'PRIME PLAN: ' : ''}${statusOf(single, trigger, paused)}` : 'READING CANDLES…'}
            boxStatus=""
            trades={on.trades && !calm ? marks : NONE}
          />
        </ErrorBoundary>
      ) : <div className="flex h-full items-center justify-center px-4 text-center text-sm text-[#8A94A6]">{one.error || `Loading ${market.name}…`}</div>}
      {until == null && candles.length && candlesAreStale(candles, tf) ? <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 text-center text-xs text-[#FFB800]">Updating candles…</div> : null}
    </div>
  )
  const boxes = view?.feed.ok && on.blackbox ? blackBoxes(view, both).map((b) => (calm ? quiet(b) : b)) : []
  const boxLine = view?.feed.ok && on.blackbox ? (
    <section data-black-boxes={boxes.length} className="rounded-2xl border border-white/10 bg-black px-3 py-2 text-xs">
      <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Black box</h3><span className="text-[10px] text-[#8A94A6]">{calm ? 'To look at only, failed its test' : 'Jimmy’s own, failed its test · paper'}</span></div>
      {boxes.length ? boxes.map((b) => {
        const away = last ? Math.max(0, b.bottom - last, last - b.top) / last * 100 : null
        return <div key={b.id} data-black-box={b.state} className="num mt-1 flex flex-wrap justify-between gap-x-3"><span><span className={b.state === 'BUY' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{b.state}</span> {formatPrice(sym, b.bottom)} to {formatPrice(sym, b.top)}</span><span className="text-[#C5CCD8]">{b.status}{away == null ? '' : away === 0 ? ' · price is inside' : ` · ${away.toFixed(1)}% away`}</span></div>
      }) : <p className="mt-1 text-[#8A94A6]">No black box near the price now.</p>}
    </section>
  ) : null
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
  const call = <PrimeCard sym={sym} view={single} trigger={trigger} paused={paused} now={until ?? now} replay={until != null} mark={snap?.last} />
  const trades = <TradesCard scans={scans} sym={sym} method={show} quotes={one.quotes} alerts={alerts} onAlerts={(on) => void switchAlerts(on).then(setAlerts)} onPick={(id, p) => { if (id !== sym) pickMarket(id); setPicked(p.key); setMoved((n) => n + 1); change((s) => ({ ...s, trigger: p.trigger })); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
  const famous = btc ? <><LegendsCard states={legend.states} error={legend.error} few={legend.few} follow={follow} onFollow={(v) => { setFollow(v); setPicked(''); try { localStorage.setItem('jimmy.prime.mode', v) } catch { /* storage is optional */ } }} drawn={draw} onDraw={(on) => { setDraw(on); try { localStorage.setItem('jimmy.prime.legends', on ? '1' : '0') } catch { /* storage is optional */ } }} />{follow === 'every' ? <ScalpCard state={quick.state} error={quick.error} few={quick.few} price={btcPrice} /> : null}</> : null
  const meter = btc ? <TrendCard days={legend.days} now={now} /> : null
  const evidence = <EvidenceCard view={single} trigger={trigger} />
  const trigs = <><MethodPick method={show} onPick={(m) => { setPicked(''); change((s) => ({ ...s, show: m })) }} />{all ? null : <TriggerPick trigger={trigger} onPick={(t) => change((s) => ({ ...s, trigger: t }))} />}</>
  const plans = <PlansCard sym={sym} view={view} trigger={both} now={until ?? now} main={focus} onPick={all ? (p) => { setPicked(p.key); change((s) => ({ ...s, tab: 'chart' })); window.scrollTo({ top: 0, behavior: 'smooth' }) } : undefined} />
  const map = <LiquidityCard sym={sym} rows={liquidity} perp={source?.kind === 'PERP'} />
  const risk = <RiskCard key={`${sym}:${trigger}:${show}:${all ? focus?.key : ''}`} sym={sym} view={single} trigger={trigger} book={one.book} costs={costsOf(source?.kind ?? 'PERP')} now={now} onRisk={one.setRisk} />
  const journal = <PrimeJournal book={one.book} trigger={both} method={show} now={now} />
  const live = until == null && snap?.live
  const move24 = snap && Number.isFinite(snap.changePct) ? `${snap.changePct.toFixed(2)}%` : '—'
  const words: [IndicatorId, ReactNode][] = [
    ['ema9', <span className="text-[#00D9FF]">EMA 9</span>], ['ema20', <span className="text-[#00F5A0]">EMA 20</span>], ['vwap', 'dashed: VWAP since 00:00 UTC'], ['fib', 'green and red bands: 0.5–0.618 of the 1H and 4H swing'], ['blackbox', 'black box: two zones overlap, wait for a tap and a 15m close'], ['channel', 'white: 1H channel'], ['fvg', 'cyan and violet: gaps'],
    ['levels', <span className="text-[#FFB800]">amber: day, week and session levels</span>], ['dayprofile', <span className="text-[#FFB800]">amber “est.”: volume levels estimated from candles</span>], ['profile', 'bars on the right: estimated volume by price'], ['liquidity', 'dotted: where stops may rest, a guess'],
  ]
  const key = words.filter(([id]) => shown(id))
  const legendLine = key.length ? <p data-legend="1" className="text-[11px] text-[#8A94A6]">{key.map(([id, text], i) => <Fragment key={id}>{i ? ' · ' : ''}{text}</Fragment>)}</p> : null
  const sheets = sheet === 'indicators' ? <PrimeIndicators on={on} setOn={setOn} have={have} /> : sheet === 'layout' ? <LayoutSheet store={store} change={change} latest={latest} problem={problem} phone={!wide} replay={until != null} move={() => setMoved((n) => n + 1)} /> : null
  const toggle = (id: 'indicators' | 'layout') => setSheet((now) => (now === id ? '' : id))

  return (
    <div data-prime="1" className="min-h-dvh w-full max-w-[100vw] overflow-x-clip pb-[calc(5rem+env(safe-area-inset-bottom))] text-[#F3F6FA] lg:pb-4">
      <div data-pinned="1" className="sticky top-[calc(45px+env(safe-area-inset-top))] z-20">
      <header className="sticky top-0 z-20 border-b border-[rgba(148,163,184,0.14)] bg-[#05070D]/80 px-3 pb-2 pt-2 backdrop-blur-xl lg:px-4">
        <div className="flex h-11 items-center gap-2 lg:hidden">
          <button data-market-button="1" className="glass flex min-w-0 items-center gap-2 rounded-xl px-3 py-2" onClick={() => setMarketOpen(true)}>
            <span className="truncate text-sm font-semibold">{market.name.replace(' perp', '')}</span>
            <span data-live-price="1" className="num text-sm">{last ? formatPrice(sym, last) : '—'}</span>
            <span data-market-badge="1" className="rounded-full bg-[#00D9FF]/12 px-1.5 py-0.5 text-[10px] text-[#00D9FF]">{source?.kind ?? '…'}</span>
            <span className={`num rounded-full px-2 py-0.5 text-[11px] ${(snap?.changePct ?? 0) >= 0 ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#FF3B6B]/12 text-[#FF3B6B]'}`}>{move24}</span>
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
                <button key={m.id} data-market={m.id} disabled={m.missing} title={m.note} onClick={() => pickMarket(m.id)} className={`shrink-0 rounded-xl px-3 py-2 text-left disabled:opacity-60 ${sym === m.id ? 'bg-[#101826] shadow-[0_0_16px_rgba(0,217,255,0.18)]' : 'glass'}`}>
                  <div className="text-xs font-semibold">{m.id}</div>
                  <div className="num text-xs text-[#8A94A6]">{price ? formatPrice(m.id, price) : m.missing ? 'no feed' : '—'} <span className="text-[10px] text-[#00D9FF]">{m.id === sym ? source?.kind : q?.kind}</span> <span className={(q?.change ?? 0) >= 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{q?.change == null ? '' : `${q.change.toFixed(2)}%`}</span></div>
                </button>
              )
            })}
          </div>
        </div>
      </header>
      <div className="border-b border-[rgba(148,163,184,0.14)] bg-[#05070D] px-3 py-2 lg:px-4">
        <SetupBar state={steady} four={follow === 'one' ? undefined : legend.states} scalp={follow === 'every' ? scalpLine(quick.state, btcPrice) : undefined} price={btcPrice} problem={legend.error || (legend.few ? 'Too few daily candles from this price source.' : '')} now={now} onOpen={() => {
          if (sym !== 'BTC') pickMarket('BTC')
          setPicked('')
          setUntil(null)
          change((s) => ({ ...s, tab: 'chart' }))
          window.setTimeout(() => document.querySelector('[data-legends]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250)
        }} />
      </div>
      </div>

      {wide ? (
        <div className="grid gap-3 px-4 pt-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(240px,0.5fr)_minmax(280px,0.62fr)]">
          <div className="min-w-0 space-y-3">
            <div className="flex items-center gap-2">
              {TFS.map((item) => <button key={item.id} data-tf={item.id} aria-pressed={tf === item.id} disabled={blocked(item.id)} onClick={() => pickTf(item.id)} className={`rounded-full px-3 py-1.5 text-xs disabled:opacity-40 ${tf === item.id ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'glass text-[#8A94A6]'}`}>{item.label}</button>)}
              <span className="ml-auto flex gap-2">
                {([['indicators', 'Indicators', SlidersHorizontal], ['layout', 'Layout', LayoutTemplate]] as const).map(([id, label, Icon]) => <button key={id} data-sheet={id} aria-expanded={sheet === id} onClick={() => toggle(id)} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs ${sheet === id ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'glass text-[#8A94A6]'}`}><Icon size={14} />{label}</button>)}
              </span>
            </div>
            {sheet === 'indicators' ? null : <PrimeChips on={on} setOn={setOn} have={have} />}
            {sheets}
            <MtfStrip rows={trends} active={tf} onPick={(next) => { if (!blocked(next)) pickTf(next) }} />
            {boxLine}
            {chart}
            {legendLine}
            {source_line}
            {replay}
            {journal}
          </div>
          <div className="space-y-3">
            {meter}
            {famous}
            {trades}
            {trigs}
            {call}
            {evidence}
            {plans}
            <BookPanel snap={until == null ? snap : null} />
          </div>
          <div className="space-y-3">
            {risk}
            {map}
            <LegendResults />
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
                {([['indicators', 'Indicators', SlidersHorizontal], ['layout', 'Chart layout', LayoutTemplate]] as const).map(([id, label, Icon]) => <button key={id} data-sheet={id} aria-label={label} aria-expanded={sheet === id} className={`flex h-11 w-10 shrink-0 items-center justify-center rounded-xl ${sheet === id ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#101826] text-[#8A94A6]'}`} onClick={() => toggle(id)}><Icon size={18} /></button>)}
              </div>
              {sheets}
              {boxLine}
              {chart}
              {legendLine}
              {source_line}
              {meter}
              {famous}
              {trades}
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
          {tab === 'tests' ? <div className="space-y-3"><LegendResults /><PrimeResults /></div> : null}
        </div>
      )}

      <nav className="bottom-nav fixed inset-x-0 bottom-0 z-30 lg:hidden">
        <div className="grid h-14 grid-cols-5" data-bottom-nav="1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} data-tab={id} aria-pressed={tab === id} onClick={() => { change((s) => ({ ...s, tab: id })); window.scrollTo({ top: 0 }) }} className={`relative flex flex-col items-center justify-center gap-1 whitespace-nowrap text-[10px] ${tab === id ? 'text-[#00F5A0]' : 'text-[#8A94A6]'}`}>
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
                <button key={m.id} data-market={m.id} disabled={m.missing} className="flex w-full items-center justify-between gap-3 rounded-xl bg-[#171E2B] px-3 py-2.5 text-left disabled:opacity-60" onClick={() => { pickMarket(m.id); setMarketOpen(false) }}>
                  <span className="min-w-0"><span className="block font-semibold">{m.name}</span><span className="block text-[11px] text-[#8A94A6]">{m.note}</span></span>
                  <span className="num shrink-0 text-right text-sm">{q ? formatPrice(m.id, q.price) : m.missing ? 'no feed' : '—'}<span className="block text-[10px] text-[#00D9FF]">{q?.kind ?? ''}</span></span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
      {toast ? createPortal(<div data-toast="1" className="fixed bottom-24 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl bg-[#F3F6FA] px-4 py-2 text-center text-xs font-semibold text-[#05070D]">{toast}</div>, document.body) : null}
    </div>
  )
}

/** Until the engine has answered, nothing is drawn. The chart must not fall back to the other workspace's levels. */
/** A box that is only there to be looked at does not speak of a trade: the trade of the day is the one in the bar at the top. */
const quiet = <T extends { status?: string }>(b: T): T => ({ ...b, status: b.status === 'wait for tap' ? 'not touched yet' : 'already touched' })
const EMPTY = { boxes: [], zones: [], gaps: [], levels: [], trends: [], pattern: null, structure: [], liquidity: [], ema: [], vwap: [], profile: [], poc: 0 }
