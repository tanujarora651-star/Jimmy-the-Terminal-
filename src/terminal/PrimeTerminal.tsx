import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, BellOff, CandlestickChart, Flame, FlaskConical, LayoutTemplate, ListOrdered, SlidersHorizontal } from 'lucide-react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import type { PlanSpec } from '../components/PlanOverlay'
import type { PrimeDrawing } from '../components/PrimeLayer'
import { chartOf, toMarket, viewFor, withChart, withView } from '../core/layout'
import { canEnter, DAY, FRAMES, FRAME_MS, MINUTE, dotsAt, type Frame, type Read, type Trade } from '../core/prime/box'
import { ABOUT, PANES, onCandles, rsi, whyNot, type Available, type IndicatorId, type IndicatorSet, type PaneId } from '../core/prime/indicators'
import { PRIME_MARKETS } from '../venues/prime'
import { candlesAreStale, formatPrice, priceDigits } from '../venues/tfguard'
import { ChartPane, type OverlayFlags, type OwnLayout, type TradeMark } from './ChartPane'
import { EnterBanner, Dots, FramesCard, LastCard, NAME, SetupCard, TestCard, WatchList, statusOf, clock, wordOf } from './PrimeCards'
import { Liquidations } from './Liquidations'
import { LayoutSheet, PrimeIndicators } from './PrimeLayout'
import { BookPanel, CLEAN_OVERLAYS } from './shared'
import { alertState, notify, switchAlerts } from './tradeAlerts'
import { useForced } from './useForced'
import { useLayout } from './useLayout'
import { usePrime } from './usePrime'

const TABS = [
  { id: 'chart', label: 'Chart', icon: CandlestickChart },
  { id: 'setups', label: 'Setups', icon: ListOrdered },
  { id: 'liquidations', label: 'Liquidations', icon: Flame },
  { id: 'tests', label: 'Test results', icon: FlaskConical },
] as const
const TITLES = Object.fromEntries(PANES.map((id) => [id, ABOUT[id].label])) as Record<PaneId, string>
const NONE: never[] = []
const TRADE_ONLY: OverlayFlags = { ...CLEAN_OVERLAYS, plan: true }

function specOf(read: Read | undefined, price: number | undefined, digits: number, roof: number): PlanSpec | null {
  const t = read?.trade ?? read?.next
  if (!read || !t || !price) return null
  const { next } = read
  const sideOf = (side: number) => (side > 0 ? 'LONG' as const : 'SHORT' as const)
  const note = next?.forming ? `new box ${clock(next.box.from)}, about` : next?.missing.length ? `needs ${next.missing.join(' + ')}, about` : read.stage === 'TAPPED' ? 'box tapped, about' : 'after a tap, about'
  return {
    side: sideOf(t.side), zone: [t.entry, t.entry], entry: t.entry, stop: t.stop, target: t.target, price, mode: read.trade ? 'HOLD' : 'PLAN', note, always: true, tint: true, digits, roof,
    ...(read.trade && next ? { more: [{ side: sideOf(next.side), entry: next.entry, stop: next.stop, text: `${wordOf(next.side)} about` }] } : {}),
  }
}

/** Entry arrows and exit dots of the trades on this chart. */
function marksOf(trades: Trade[]): TradeMark[] {
  return trades.slice(-40).flatMap((t) => {
    const color = t.side > 0 ? '#00F5A0' : '#FF3B6B'
    const entry: TradeMark = { time: t.opened, kind: t.side > 0 ? 'BUY' : 'SELL', above: t.side < 0, text: '', color }
    return t.closed == null ? [entry] : [entry, { time: t.closed, kind: 'EXIT', above: t.side > 0, text: `${t.r! >= 0 ? '+' : '−'}${Math.abs(t.r!).toFixed(1)}R`, color: t.r! >= 0 ? '#00F5A0' : '#FF3B6B' } satisfies TradeMark]
  })
}

export default function PrimeTerminal() {
  const { store, change, problem, latest } = useLayout()
  const saved = chartOf(store)
  const { tf, on } = saved
  const { tab, prime } = store
  const market = PRIME_MARKETS.find((m) => m.id === store.market)!
  const sym = market.id
  const { source, history, snap, candles, error, quotes, reported } = usePrime(market, tf)
  const forced = useForced()
  const [sheet, setSheet] = useState<'' | 'indicators' | 'layout'>('')
  const [moved, setMoved] = useState(0)
  const [listOpen, setListOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [wide, setWide] = useState(() => window.innerWidth >= 1024)
  const [toast, setToast] = useState('')
  const [alerts, setAlerts] = useState(alertState)
  const timer = useRef(0)

  useEffect(() => {
    const size = () => setWide(window.innerWidth >= 1024)
    window.addEventListener('resize', size)
    return () => window.removeEventListener('resize', size)
  }, [])

  const say = (text: string) => {
    setToast(text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(''), 9000)
  }
  // Said once when a trade opens and once when it ends. The 1m and 3m charts speak only while they are open.
  const told = useRef(new Map<string, string>())
  useEffect(() => {
    if (!history) return
    for (const f of FRAMES) for (const t of history.reads[f]?.trades.slice(-2) ?? []) {
      const key = `${source?.label}|${t.id}`
      const before = told.current.get(key)
      told.current.set(key, t.state)
      if (FRAME_MS[f] < 5 * MINUTE && f !== tf) continue
      const price = (n: number) => formatPrice(sym, n)
      if (t.state === 'OPEN' && !before && history.at - t.opened <= Math.max(2 * MINUTE, FRAME_MS[f] / 4)) {
        const text = `Entry ${price(t.entry)}, stop ${price(t.stop)}, target ${price(t.target)}.`
        const state = canEnter(t, history.rows[f]?.at(-1)?.close, history.at) ? 'active now, can enter' : 'active, entry passed'
        say(`${sym} ${NAME[f]} ${wordOf(t.side)} ${state}. ${text}`)
        void notify(`${sym} ${NAME[f]} ${wordOf(t.side)} ${state} (paper)`, `${text} Paper only, these setups did not pass their test.`, key)
      } else if (before === 'OPEN' && t.state !== 'OPEN') {
        const text = `${t.state === 'TARGET' ? 'Target reached' : t.state === 'STOP' ? 'Stop reached' : 'Time ran out'} at ${price(t.exit!)}, ${t.r! >= 0 ? '+' : '−'}${Math.abs(t.r!).toFixed(1)}R after costs.`
        say(`${sym} ${NAME[f]} ${wordOf(t.side)} closed. ${text}`)
        void notify(`${sym} ${NAME[f]} ${wordOf(t.side)} closed (paper)`, text, `${key}|end`)
      }
    }
  }, [history])

  const step = FRAME_MS[tf]
  const read = history?.reads[tf]
  const last = snap?.last
  const live = Boolean(snap?.live)
  const dots = history && last ? dotsAt(history.periods, history.at, last) : null
  const closed = candles.slice(0, -1)
  const stateOf = (rows: unknown[] | undefined) => (rows == null ? 'loading' as const : rows.length ? 'ok' as const : 'none' as const)
  const oi = useMemo(() => (reported ? onCandles(reported.oi, candles, step) : undefined), [reported, candles.at(-1)?.time, candles.length, step])
  const funding = useMemo(() => (reported ? onCandles(reported.funding, candles, step) : undefined), [reported, candles.at(-1)?.time, candles.length, step])
  const have: Available = { kind: source?.kind ?? null, step, closed: candles.length ? closed.length : 180, sides: !candles.length || candles.some((c) => (c.buyVolume ?? 0) > 0), oi: stateOf(oi), funding: stateOf(funding) }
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
  }, [candles, on, oi, funding, have.kind, have.sides])

  const first = candles[0]?.time ?? 0
  const yesterday = history ? history.periods.d.get(Math.floor(history.at / DAY) * DAY - DAY) : undefined
  const draw = useMemo((): PrimeDrawing => {
    if (!read || !prime) return { boxes: [], current: null, next: null, past: [], lines: [], levels: [], zones: [] }
    const since = <T extends { time: number }>(rows: T[]) => rows.filter((p) => p.time >= first)
    const level = (text: string, price: number | null | undefined, color: string, dash: number[], band?: number) => (price == null ? [] : [{ text: `${text} ${formatPrice(sym, price)}`, price, color, dash, band }])
    return {
      current: read.box,
      next: on.box && read.next?.forming ? read.next.box : null,
      past: on.marks ? read.trades.filter((t) => t.closed != null && t.closed > first).slice(-12) : [],
      boxes: read.boxes.filter((b) => b.to > first && (b === read.box ? on.box : on.past)),
      lines: [...(on.ema21 ? [{ color: '#F04438', points: since(read.slow) }] : []), ...(on.ema9 ? [{ color: '#FF9F2E', points: since(read.fast) }] : [])],
      levels: [
        ...(on.pdh && yesterday ? [...level('PDH', yesterday.high, '#C5CCD8', [6, 4]), ...level('PDL', yesterday.low, '#C5CCD8', [6, 4])] : []),
        ...(on.core ? [...level('Core est.', read.core, '#2DD4BF', [], read.core ? read.core * 0.0008 : 0), ...level('Upper Node est.', read.upper, '#5B8DEF', [2, 3]), ...level('Lower Node est.', read.lower, '#5B8DEF', [2, 3])] : []),
      ],
      zones: on.orders ? read.zones : [],
    }
  }, [read, prime, on, first, yesterday?.high, yesterday?.low, sym])
  // Only with fresh candles: an old price must never say that there is still time. The open chart comes first, then the newest.
  const fresh = Boolean(history && last && candles.length && Date.now() - history.at < 45_000 && !candlesAreStale(candles, tf))
  const entries = fresh ? FRAMES.map((f) => history!.reads[f]?.trade).filter((t): t is Trade => canEnter(t, last, Date.now())).sort((a, b) => Number(b.tf === tf) - Number(a.tf === tf) || b.opened - a.opened) : []
  const enters = entries.map((t) => t.tf)
  const spec = prime && on.trade ? specOf(read, last, priceDigits(sym), expanded && entries.length ? 100 : 52) : null
  const marks = useMemo(() => (prime && on.marks && read ? marksOf(read.trades) : NONE), [prime, on.marks, read])

  const pickTf = (next: Frame) => change((s) => withChart(s, { tf: next }))
  const pickMarket = (id: string) => { change((s) => toMarket(s, id)); setListOpen(false) }
  const setOn = (fn: (on: IndicatorSet) => IndicatorSet) => change((s) => withChart(s, { on: fn(chartOf(s).on) }))
  const toggle = (id: 'indicators' | 'layout') => setSheet((now) => (now === id ? '' : id))

  // Trades that run on the other charts first, then plans there that lack nothing but the tap and the close.
  const rank = (f: Frame) => (history?.reads[f]?.trade ? 2 : history?.reads[f]?.plan ? 1 : 0)
  const others = FRAMES.filter((f) => f !== tf && rank(f)).sort((a, b) => rank(b) - rank(a))
  const now = read?.trade ?? read?.next
  const side = now?.side ?? 0
  const status = (
    <div data-status={read?.stage ?? 'LOADING'} className="flex items-center gap-2 border-b border-[rgba(148,163,184,0.14)] bg-[#05070D] px-3 py-2 lg:px-4">
      <div className="min-w-0 flex-1">
        {entries[0]?.tf === tf ? null : <>
        <div className={`text-[13px] font-bold leading-snug ${side > 0 ? 'text-[#00F5A0]' : side < 0 ? 'text-[#FF3B6B]' : 'text-[#F3F6FA]'}`}>{sym} {NAME[tf]} · {statusOf(read, enters.includes(tf))}</div>
        <div className="num line-clamp-2 text-[11px] text-[#8A94A6]">{now ? `Entry ${read!.trade ? '' : 'about '}${formatPrice(sym, now.entry)} · stop ${formatPrice(sym, now.stop)} · target ${formatPrice(sym, now.target)}` : read?.why || error || 'Loading'}</div>
        </>}
        {others.length ? <div data-also="1" className="no-scrollbar mt-1 flex gap-1 overflow-x-auto">{others.map((f) => { const r = history!.reads[f]!; const t = r.trade ?? r.plan!; return <button key={f} data-also-tf={f} onClick={() => pickTf(f)} className={`shrink-0 rounded-full bg-[#101826] px-2.5 py-1 text-[11px] font-semibold ${t.side > 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}>{NAME[f]} {wordOf(t.side)} {r.trade ? 'active' : 'planned'}</button> })}</div> : null}
      </div>
      <button type="button" data-alerts={alerts} aria-pressed={alerts === 'on'} aria-label={alerts === 'on' ? 'Turn setup alerts off' : 'Turn setup alerts on'} disabled={alerts === 'missing' || alerts === 'blocked'} title={alerts === 'blocked' ? 'Notifications are blocked in the browser settings' : alerts === 'missing' ? 'On iPhone, add Jimmy to the Home Screen first' : 'Alerts while Jimmy is open'} onClick={() => void switchAlerts(alerts !== 'on').then(setAlerts)} className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl disabled:opacity-40 ${alerts === 'on' ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#101826] text-[#8A94A6]'}`}>{alerts === 'on' ? <Bell size={17} /> : <BellOff size={17} />}</button>
      <button type="button" data-prime-switch="1" aria-pressed={prime} onClick={() => change((s) => ({ ...s, prime: !s.prime }))} className={`h-10 shrink-0 rounded-xl px-3 text-[11px] font-bold leading-tight ${prime ? 'bg-[#E6C84F]/16 text-[#E6C84F] ring-1 ring-[#E6C84F]/50' : 'bg-[#101826] text-[#8A94A6]'}`}>PRIME SETUP<br />{prime ? 'ON' : 'OFF'}</button>
    </div>
  )
  const frames = (
    <div className="flex items-center gap-1.5">
      <div className="grid min-w-0 flex-1 grid-cols-8 gap-1 lg:flex">
        {FRAMES.map((f) => {
          const r = history?.reads[f]
          const t = r?.trade ?? r?.next
          return (
            <button key={f} data-tf={f} aria-pressed={tf === f} onClick={() => pickTf(f)} className={`relative flex h-10 items-center justify-center rounded-lg text-xs font-semibold lg:px-4 ${tf === f ? 'bg-[#00F5A0]/12 text-[#00F5A0] ring-1 ring-[#00F5A0]/40' : 'bg-[#101826] text-[#C5CCD8]'}`}>
              {NAME[f]}
              {t ? <span aria-label={r!.trade ? 'trade open' : 'trade planned'} className={`absolute right-1 top-1 h-1.5 w-1.5 rounded-full ${t.side > 0 ? 'bg-[#00F5A0]' : 'bg-[#FF3B6B]'} ${r!.trade ? '' : 'opacity-40'}`} /> : null}
            </button>
          )
        })}
      </div>
      {([['indicators', 'Indicators', SlidersHorizontal], ['layout', 'Chart layout', LayoutTemplate]] as const).map(([id, label, Icon]) => <button key={id} data-sheet={id} aria-label={label} aria-expanded={sheet === id} className={`flex h-10 w-9 shrink-0 items-center justify-center gap-1.5 rounded-lg text-xs lg:w-auto lg:px-3 ${sheet === id ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#101826] text-[#8A94A6]'}`} onClick={() => toggle(id)}><Icon size={17} /><span className="hidden lg:inline">{label}</span></button>)}
    </div>
  )
  const sheets = sheet === 'indicators' ? <PrimeIndicators on={on} setOn={setOn} have={have} /> : sheet === 'layout' ? <LayoutSheet store={store} change={change} latest={latest} problem={problem} phone={!wide} move={() => setMoved((n) => n + 1)} /> : null
  const chart = (
    <div className={`glass min-w-0 overflow-hidden ${expanded ? 'fixed inset-x-0 top-0 z-50 h-dvh pb-[env(safe-area-inset-bottom)] lg:relative lg:z-auto' : `relative rounded-2xl ${saved.tall ? 'h-[74dvh] min-h-[460px]' : 'h-[56dvh] min-h-[360px]'}`} lg:min-h-[420px] ${saved.tall ? 'lg:h-[calc(100dvh-130px)]' : 'lg:h-[calc(100dvh-235px)]'}`}>
      {candles.length && snap ? (
        <ErrorBoundary label="chart" onReload={() => setMoved((n) => n + 1)}>
          <ChartPane
            chartKey={`prime:${source?.label}:${tf}`}
            chartSym={sym}
            showSubPanes={false}
            expanded={expanded}
            onExpand={() => setExpanded((v) => !v)}
            candles={candles}
            setup={null}
            liqPrices={NONE}
            cvd={NONE}
            oi={NONE}
            funding={NONE}
            own={{
              draw, panes, titles: TITLES, sizes: saved.sizes, grid: saved.grid, log: saved.log, where: `${sym}|${tf}`, view: viewFor(saved), moved,
              onSizes: (sizes) => change((s) => withChart(s, { sizes })),
              onView: (at, v) => change((s) => withView(s, at, v)),
            }}
            overlays={TRADE_ONLY}
            plan={spec}
            planStatus={expanded && entries[0] ? `ACTIVE NOW · CAN ENTER · ${wordOf(entries[0].side)} ${NAME[entries[0].tf]} ${formatPrice(sym, entries[0].entry)}` : ''}
            boxStatus=""
            trades={marks}
          />
        </ErrorBoundary>
      ) : <div className="flex h-full items-center justify-center px-4 text-center text-sm text-[#8A94A6]">{error || `Loading ${market.name}…`}</div>}
      {candles.length && candlesAreStale(candles, tf) ? <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 text-center text-xs text-[#FFB800]">Updating candles…</div> : null}
    </div>
  )
  const sourceLine = (
    <p data-source="1" className="text-[11px] text-[#8A94A6]">
      {source ? source.label : market.name}. {market.note}.{source?.kind === 'SPOT' && market.perp ? <span className="text-[#FFB800]"> The perpetual could not be reached, so everything here is spot.</span> : null}
      {prime ? <> Yellow: black box. <span className="text-[#FF9F2E]">EMA 9</span>, <span className="text-[#F04438]">EMA 21</span>.</> : null}
    </p>
  )
  const card = <SetupCard sym={sym} read={read} last={last} enter={enters.includes(tf)} perp={source?.kind !== 'SPOT'} />
  const all = <FramesCard sym={sym} reads={history?.reads} tf={tf} enters={enters} onPick={(f) => { pickTf(f); change((s) => ({ ...s, tab: 'chart' })); window.scrollTo({ top: 0 }) }} />
  const past = <LastCard sym={sym} read={read} />
  const liq = <Liquidations key={sym} market={market} source={source} last={last} candles={history?.rows} forced={(market.perp && forced.rows[market.perp]) || NONE} live={forced.live} />
  const book = <BookPanel snap={snap} />

  return (
    <div data-prime="1" className="min-h-dvh w-full max-w-[100vw] overflow-x-clip pb-[calc(5rem+env(safe-area-inset-bottom))] text-[#F3F6FA] lg:pb-4">
      <div data-pinned="1" className="sticky top-[calc(45px+env(safe-area-inset-top))] z-20">
        <header className="border-b border-[rgba(148,163,184,0.14)] bg-[#05070D]/90 px-3 py-2 backdrop-blur-xl lg:flex lg:items-center lg:gap-5 lg:px-4">
          <div className="flex items-center gap-2">
            <button data-market-button="1" className="glass flex h-10 min-w-0 items-center gap-2 rounded-xl px-3" onClick={() => setListOpen(true)}>
              <span className="truncate text-sm font-semibold">{market.name.replace(' perp', '')}</span>
              <span data-market-badge="1" className="rounded-full bg-[#00D9FF]/12 px-1.5 py-0.5 text-[10px] text-[#00D9FF]">{source?.kind ?? '…'}</span>
            </button>
            <span data-live-price="1" className="num text-base font-semibold">{last ? formatPrice(sym, last) : '—'}</span>
            <span className={`num text-[11px] ${(snap?.changePct ?? 0) >= 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}>{snap && Number.isFinite(snap.changePct) ? `${snap.changePct >= 0 ? '+' : ''}${snap.changePct.toFixed(2)}%` : ''}</span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-5 lg:mt-0 lg:flex-1">
            <Dots dots={dots} />
            <div className="ml-auto hidden gap-1.5 lg:flex">{([['chart', 'Prime terminal'], ['liquidations', 'Liquidations']] as const).map(([id, label]) => <button key={id} data-desk-tab={id} aria-pressed={(tab === 'liquidations') === (id === 'liquidations')} onClick={() => { change((s) => ({ ...s, tab: id })); window.scrollTo({ top: 0 }) }} className={`h-9 rounded-lg px-3 text-xs font-semibold ${(tab === 'liquidations') === (id === 'liquidations') ? 'bg-[#E6C84F]/16 text-[#E6C84F] ring-1 ring-[#E6C84F]/50' : 'bg-[#101826] text-[#8A94A6]'}`}>{label}</button>)}</div>
            <span className="flex items-center gap-1 text-[11px] text-[#8A94A6]"><span className={`h-2 w-2 rounded-full ${live ? 'pulse-dot bg-[#00F5A0]' : 'bg-[#8A94A6]'}`} />{live ? 'LIVE' : 'DELAYED'}</span>
          </div>
        </header>
        <EnterBanner sym={sym} trades={entries} last={last ?? 0} onPick={(f) => { pickTf(f); change((s) => ({ ...s, tab: 'chart' })); window.scrollTo({ top: 0 }) }} />
        {status}
      </div>

      {wide ? (
        <div className="grid gap-3 px-4 pt-3 lg:grid-cols-[minmax(0,1.9fr)_minmax(270px,0.55fr)_minmax(220px,0.42fr)]">
          {tab === 'liquidations' ? <div className="min-w-0">{liq}</div> : <div className="min-w-0 space-y-3">{frames}{sheets}{chart}{sourceLine}<div className="grid grid-cols-2 gap-3">{past}<TestCard /></div></div>}
          <div className="space-y-3">{card}{all}{book}</div>
          <div><h3 className="mb-2 text-sm font-semibold">Watchlist</h3><WatchList sym={sym} last={last} quotes={quotes} onPick={pickMarket} /></div>
        </div>
      ) : (
        <div className="space-y-3 px-3 pt-3" data-mobile-scroll="1">
          {tab === 'chart' ? <>{frames}{sheets}{chart}{sourceLine}{card}{book}</> : null}
          {tab === 'setups' ? <>{all}{past}</> : null}
          {tab === 'liquidations' ? liq : null}
          {tab === 'tests' ? <TestCard /> : null}
        </div>
      )}

      <nav className="bottom-nav fixed inset-x-0 bottom-0 z-30 lg:hidden">
        <div className="grid h-14 grid-cols-4" data-bottom-nav="1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} data-tab={id} aria-pressed={tab === id} onClick={() => { change((s) => ({ ...s, tab: id })); window.scrollTo({ top: 0 }) }} className={`relative flex flex-col items-center justify-center gap-1 whitespace-nowrap text-[10px] ${tab === id ? 'text-[#00F5A0]' : 'text-[#8A94A6]'}`}>
              {tab === id ? <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-[#00F5A0]" /> : null}
              <Icon size={20} strokeWidth={1.8} />
              {label}
            </button>
          ))}
        </div>
      </nav>

      {listOpen ? (
        <div className="fixed inset-0 z-50 bg-black/60 p-4" onClick={() => setListOpen(false)}>
          <div data-market-list="1" className="glass mx-auto mt-10 max-h-[80dvh] max-w-md overflow-y-auto rounded-2xl p-3" onClick={(e) => e.stopPropagation()}><WatchList sym={sym} last={last} quotes={quotes} onPick={pickMarket} /></div>
        </div>
      ) : null}
      {toast ? createPortal(<div data-toast="1" className="fixed bottom-24 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl bg-[#F3F6FA] px-4 py-2 text-center text-xs font-semibold text-[#05070D]">{toast}</div>, document.body) : null}
    </div>
  )
}
