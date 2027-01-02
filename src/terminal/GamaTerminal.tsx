import { useEffect, useMemo, useRef, useState } from 'react'
import { CandlestickChart, FlaskConical, ListOrdered } from 'lucide-react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import type { PlanSpec } from '../components/PlanOverlay'
import { IDS, moveOf, type GamaView, type StrategyId, type Trade } from '../core/gama'
import { FRAMES } from '../core/prime/box'
import { TIMEFRAME_MS, type Timeframe } from '../venues/fetch'
import { candlesAreStale, formatPrice } from '../venues/tfguard'
import { ChartPane, type TradeMark } from './ChartPane'
import { GamaBanner, GamaCard, GamaList, GamaResults, GamaTrades, INFO, sideOf } from './GamaCards'
import { NAME } from './PrimeCards'
import { CLEAN_OVERLAYS } from './shared'
import { useBtcFeed } from './useBtcFeed'
import { useGama } from './useGama'

const TABS = [
  { id: 'chart', label: 'Chart', icon: CandlestickChart },
  { id: 'trades', label: 'Trades', icon: ListOrdered },
  { id: 'tests', label: 'Test results', icon: FlaskConical },
] as const
type Tab = (typeof TABS)[number]['id']
const OVERLAYS = { ...CLEAN_OVERLAYS, plan: true }

/** The open trade of a strategy, or its next plan. */
function planOf(view: GamaView | null, id: StrategyId, last: number | undefined): PlanSpec | null {
  if (!view?.fresh || !last) return null
  const s = view.all[id]
  const t = s.open
  const side = (dir: 1 | -1) => (dir === 1 ? ('LONG' as const) : ('SHORT' as const))
  if (t) {
    const level = id === 'keltner' ? s.exit!.price! : t.stop
    // The exit of RSI(2) moves with every day, so it is a target only for now.
    return { side: side(t.dir), zone: [t.entry, t.entry], entry: t.entry, stop: level ?? t.entry, noStop: level === null, target: s.target ?? t.entry, runs: s.target === null, exit: id === 'keltner' ? 'EXIT IF DAY CLOSES BELOW' : undefined, price: last, mode: 'HOLD', note: '', always: true, more: s.plans.slice(0, 2).map((p) => ({ side: side(p.dir), entry: p.price, stop: p.price, text: p.need })) }
  }
  const p = s.plans[0]
  if (!p) return null
  return { side: side(p.dir), zone: [p.price, p.price], entry: p.price, stop: p.stop ?? p.price, noStop: p.stop === null, target: p.target ?? p.price, runs: p.target === null, exit: id === 'keltner' ? 'FIRST EXIT' : undefined, price: last, mode: 'PLAN', note: p.need, tint: true, always: true }
}

const lineOf = (view: GamaView | null, id: StrategyId) => {
  if (!view) return ''
  const s = view.all[id]
  const t = s.open
  return !view.fresh ? 'PRICES ARE OLD' : `${INFO[id].name.toUpperCase()} · ${t ? `${sideOf(t.dir)} RUNNING` : s.plans[0] ? `PLAN ${sideOf(s.plans[0].dir)}` : 'WAITING'}`
}

/** Entry arrows and exit dots on the candles they happened in. */
function marksOf(trades: Trade[], tf: Timeframe): TradeMark[] {
  const step = TIMEFRAME_MS[tf]
  const at = (time: number) => Math.floor(time / step) * step
  return trades.flatMap((t) => {
    const long = t.dir === 1
    const entry: TradeMark = { time: at(t.opened), kind: long ? 'BUY' : 'SELL', above: !long, text: '', color: long ? '#00F5A0' : '#FF3B6B' }
    if (t.closed === null || t.out === null) return [entry]
    const gain = moveOf(t) * 100
    return [entry, { time: at(t.closed - 1), kind: 'EXIT', above: long, text: `${gain >= 0 ? '+' : '−'}${Math.abs(gain).toFixed(1)}%`, color: gain >= 0 ? '#00F5A0' : '#FF3B6B' } satisfies TradeMark]
  })
}

/** GAMA: five tested strategies side by side, on paper. It reads public prices and can send nothing. */
export default function GamaTerminal() {
  const [tab, setTab] = useState<Tab>('chart')
  const [chosen, setChosen] = useState<StrategyId | null>(null)
  const [asked, setAsked] = useState<{ id: StrategyId; tf: Timeframe } | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [wide, setWide] = useState(() => window.innerWidth >= 1024)
  const [toast, setToast] = useState('')
  const gama = useGama()
  const { view } = gama
  const id = chosen ?? view?.pick ?? 'keltner'
  // A strategy opens on its own timeframe. Another one stays until the strategy changes.
  const tf = asked?.id === id ? asked.tf : INFO[id].tf
  const { snap, error } = useBtcFeed(tf)

  useEffect(() => {
    const size = () => setWide(window.innerWidth >= 1024)
    window.addEventListener('resize', size)
    return () => window.removeEventListener('resize', size)
  }, [])

  // Say when a paper trade opens or closes while the app is open.
  const event = view?.fresh ? IDS.map((x) => `${x}:${view.all[x].trades.at(-1)?.opened ?? 0}:${view.all[x].state}`).join() : ''
  const seen = useRef('')
  useEffect(() => {
    if (!view || !event) return
    const before = seen.current.split(',')
    const first = !seen.current
    seen.current = event
    const news = event.split(',').findIndex((x, i) => x !== before[i])
    if (first || news < 0) return
    const x = IDS[news]!
    const t = view.all[x].trades.at(-1)
    if (!t || view.all[x].state === 'OFF' || before[news]!.endsWith('OFF')) return
    setToast(`${INFO[x].name}: paper ${sideOf(t.dir)} ${t.closed === null ? `opened at ${formatPrice('BTC', t.entry)}` : 'closed'}`)
    const timer = window.setTimeout(() => setToast(''), 5000)
    return () => window.clearTimeout(timer)
  }, [event])

  const pick = (next: StrategyId | null) => {
    setChosen(next)
    setAsked(null)
  }
  const go = (next: Tab) => {
    setTab(next)
    window.scrollTo({ top: 0 })
  }
  const marks = useMemo(() => marksOf(view?.all[id].trades.slice(-60) ?? [], tf), [view, id, tf])

  const chart = (
    <div className="space-y-3">
      <div className="grid grid-cols-8 gap-1">
        {FRAMES.map((item) => (
          <button key={item} data-tf={item} aria-pressed={tf === item} onClick={() => setAsked({ id, tf: item })} className={`h-11 rounded-xl text-[13px] font-semibold ${tf === item ? 'bg-[#00F5A0]/12 text-[#00F5A0] ring-1 ring-[#00F5A0]/40' : 'bg-[#101826] text-[#F3F6FA]'}`}>{NAME[item]}</button>
        ))}
      </div>
      <div className={`glass min-w-0 overflow-hidden ${expanded ? 'fixed inset-x-0 top-0 z-50 h-dvh pb-[env(safe-area-inset-bottom)]' : 'relative h-[52dvh] min-h-[340px] rounded-2xl lg:h-[calc(100dvh-160px)]'}`}>
        {snap?.candles.length ? (
          <ErrorBoundary label="chart" onReload={() => window.location.reload()}>
            <ChartPane
              chartKey={`GAMA:${id}:${tf}`}
              chartSym="BTC"
              showSubPanes={false}
              expanded={expanded}
              onExpand={() => setExpanded((v) => !v)}
              candles={snap.candles}
              setup={null}
              liqPrices={[]}
              cvd={[]}
              oi={[]}
              funding={[]}
              overlays={OVERLAYS}
              plan={planOf(view, id, snap.last)}
              planStatus={lineOf(view, id)}
              boxStatus=""
              trades={marks}
            />
          </ErrorBoundary>
        ) : <div className="flex h-full items-center justify-center text-sm text-[#8A94A6]">{error || 'Loading BTC…'}</div>}
        {snap?.candles.length && candlesAreStale(snap.candles, tf) ? <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 text-center text-xs text-[#FFB800]">Updating candles…</div> : null}
      </div>
      {tf !== INFO[id].tf ? <p className="text-[11px] text-[#8A94A6]">{INFO[id].name} decides on {NAME[INFO[id].tf]} candles.</p> : null}
    </div>
  )

  return (
    <div data-gama-terminal="1" className="min-h-dvh w-full max-w-[100vw] overflow-x-hidden pb-[calc(5rem+env(safe-area-inset-bottom))] text-[#F3F6FA] lg:pb-4">
      <header className="sticky top-0 z-20 border-b border-[rgba(148,163,184,0.14)] bg-[#05070D]/80 px-3 pb-2 pt-2 backdrop-blur-xl">
        <div className="flex h-11 items-center gap-2">
          <span className="text-sm font-semibold">BTC/USDT</span>
          <span data-live-price="1" className="num text-sm">{snap ? formatPrice('BTC', snap.last) : '—'}</span>
          <span data-market-badge="1" className="rounded-full bg-[#00D9FF]/12 px-1.5 py-0.5 text-[10px] text-[#00D9FF]">{snap?.market ?? 'PERP'}</span>
          <span className={`num rounded-full px-2 py-0.5 text-[11px] ${(snap?.changePct ?? 0) >= 0 ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#FF3B6B]/12 text-[#FF3B6B]'}`}>{snap && Number.isFinite(snap.changePct) ? `${snap.changePct.toFixed(2)}%` : '—'}</span>
          <span className="ml-auto flex items-center gap-1 text-[11px] text-[#8A94A6]">
            <span className={`h-2 w-2 rounded-full ${snap?.live ? 'pulse-dot bg-[#00F5A0]' : 'bg-[#8A94A6]'}`} />
            {snap?.live ? 'LIVE' : 'DELAYED'}
          </span>
        </div>
      </header>
      <GamaBanner view={view} onPick={pick} />

      {wide ? (
        <div className="grid gap-3 px-4 pt-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(320px,0.7fr)]">
          {chart}
          <div className="space-y-3">
            <GamaCard gama={gama} id={id} auto={chosen === null} />
            <GamaList gama={gama} id={id} auto={chosen === null} onPick={pick} />
            <GamaTrades gama={gama} id={id} />
            <GamaResults />
          </div>
        </div>
      ) : (
        <div className="px-3 pt-3">
          {tab === 'chart' ? (
            <div className="space-y-3">
              {chart}
              <GamaCard gama={gama} id={id} auto={chosen === null} />
              <GamaList gama={gama} id={id} auto={chosen === null} onPick={pick} />
            </div>
          ) : null}
          {tab === 'trades' ? <GamaTrades gama={gama} id={id} /> : null}
          {tab === 'tests' ? <GamaResults /> : null}
        </div>
      )}

      {toast ? <div data-toast="1" className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#F3F6FA] px-4 py-2 text-xs font-semibold text-[#05070D]">{toast}</div> : null}

      <nav className="bottom-nav fixed inset-x-0 bottom-0 z-30 lg:hidden">
        <div className="grid h-14 grid-cols-3" data-bottom-nav="1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} data-tab={id} onClick={() => go(id)} className={`relative flex flex-col items-center justify-center gap-1 text-[10px] ${tab === id ? 'text-[#00F5A0]' : 'text-[#8A94A6]'}`}>
              {tab === id ? <span className="absolute inset-x-8 top-0 h-0.5 rounded-full bg-[#00F5A0]" /> : null}
              <Icon size={20} strokeWidth={1.8} />
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  )
}
