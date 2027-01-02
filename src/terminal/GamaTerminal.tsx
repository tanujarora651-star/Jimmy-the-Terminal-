import { useEffect, useMemo, useRef, useState } from 'react'
import { CandlestickChart, FlaskConical, ListOrdered } from 'lucide-react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import type { PlanSpec } from '../components/PlanOverlay'
import { IDS, mainOf, moveOf, type GamaView, type StrategyId } from '../core/gama'
import { FRAMES } from '../core/prime/box'
import { TIMEFRAME_MS, type Timeframe } from '../venues/fetch'
import { candlesAreStale, formatPrice } from '../venues/tfguard'
import { ChartPane, type TradeMark } from './ChartPane'
import { GamaBanner, GamaResults, GamaSetups, GamaSwitches, GamaTrades, INFO, sideOf } from './GamaCards'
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

const side = (dir: 1 | -1) => (dir === 1 ? ('LONG' as const) : ('SHORT' as const))

/** The trade or plan of one strategy in full, and one line for each of the others. */
function planOf(view: GamaView | null, id: StrategyId | null, on: StrategyId[], last: number | undefined): PlanSpec | null {
  if (!view?.fresh || !last || !id) return null
  const more = on.filter((x) => x !== id).flatMap((x) => {
    const { open: t, plans } = view.all[x]
    const p = plans[0]
    const name = INFO[x].short.toUpperCase()
    if (t) return [{ side: side(t.dir), entry: t.entry, stop: t.entry, plain: true, text: `${name}: ${sideOf(t.dir)} RUNNING FROM` }]
    return p ? [{ side: side(p.dir), entry: p.price, stop: p.price, plain: true, text: `${name}: ${sideOf(p.dir)} ${p.need}` }] : []
  })
  const s = view.all[id]
  const t = s.open
  const name = INFO[id].short.toUpperCase()
  if (t) {
    const level = id === 'keltner' ? s.exit!.price! : t.stop
    // The next buy of the bot.
    const next = id === 'dca' ? s.plans.slice(0, 1).map((p) => ({ side: side(p.dir), entry: p.price, stop: p.price, text: p.need })) : []
    // The exit of RSI(2) moves with every day, so it is a target only for now.
    return { name, side: side(t.dir), zone: [t.entry, t.entry], entry: t.entry, stop: level ?? t.entry, noStop: level === null, target: s.target ?? t.entry, runs: s.target === null, exit: id === 'keltner' ? 'EXIT IF DAY CLOSES BELOW' : undefined, price: last, mode: 'HOLD', note: '', always: true, more: [...next, ...more] }
  }
  const p = s.plans[0]
  if (!p) return null
  return { name, side: side(p.dir), zone: [p.price, p.price], entry: p.price, stop: p.stop ?? p.price, noStop: p.stop === null, target: p.target ?? p.price, runs: p.target === null, exit: id === 'keltner' ? 'FIRST EXIT' : undefined, price: last, mode: 'PLAN', note: p.need, tint: true, always: true, more }
}

/** What was switched off, and the timeframe, stay on this device. */
const KEY = 'jimmy.gama'
function saved(): { off: StrategyId[]; tf: Timeframe } {
  try {
    const x = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { off?: unknown; tf?: unknown }
    return { off: IDS.filter((id) => Array.isArray(x.off) && x.off.includes(id)), tf: FRAMES.find((f) => f === x.tf) ?? '5m' }
  } catch {
    return { off: [], tf: '5m' }
  }
}

/** Entry arrows and exit dots on the candles they happened in. Trades much shorter than a candle are left out. */
function marksOf(view: GamaView | null, on: StrategyId[], tf: Timeframe): TradeMark[] {
  const step = TIMEFRAME_MS[tf]
  const at = (time: number) => Math.floor(time / step) * step
  return on.filter((id) => step <= 3 * TIMEFRAME_MS[INFO[id].tf]).flatMap((id) => view?.all[id].trades.slice(-60).flatMap((t) => {
    const long = t.dir === 1
    const entry: TradeMark = { time: at(t.opened), kind: long ? 'BUY' : 'SELL', above: !long, text: '', color: long ? '#00F5A0' : '#FF3B6B' }
    if (t.closed === null || t.out === null) return [entry]
    const gain = moveOf(t) * 100
    return [entry, { time: at(t.closed - 1), kind: 'EXIT', above: long, text: `${INFO[id].short} ${gain >= 0 ? '+' : '−'}${Math.abs(gain).toFixed(1)}%`, color: gain >= 0 ? '#00F5A0' : '#FF3B6B' } satisfies TradeMark]
  }) ?? [])
}

/** GAMA: five tested strategies side by side, on paper. It reads public prices and can send nothing. */
export default function GamaTerminal() {
  const [tab, setTab] = useState<Tab>('chart')
  const [{ off, tf }, setKept] = useState(saved)
  const [chosen, setChosen] = useState<StrategyId | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [wide, setWide] = useState(() => window.innerWidth >= 1024)
  const [toast, setToast] = useState('')
  const gama = useGama()
  const { view } = gama
  const on = useMemo(() => IDS.filter((id) => !off.includes(id)), [off])
  const has = (id: StrategyId) => Boolean(view?.all[id].open || view?.all[id].plans.length)
  // The one that was asked for, as long as it is on and has something to draw.
  const main = chosen && on.includes(chosen) && has(chosen) ? chosen : view ? mainOf(view, on) : null
  const { snap, error } = useBtcFeed(tf)

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ off, tf }))
    } catch {
      /* storage is optional */
    }
  }, [off, tf])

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
    const news = event.split(',').findIndex((x, i) => x !== before[i] && on.includes(IDS[i]!))
    if (first || news < 0) return
    const x = IDS[news]!
    const t = view.all[x].trades.at(-1)
    if (!t || view.all[x].state === 'OFF' || before[news]!.endsWith('OFF')) return
    setToast(`${INFO[x].name}: paper ${sideOf(t.dir)} ${t.closed === null ? `opened at ${formatPrice('BTC', t.entry)}` : 'closed'}`)
    const timer = window.setTimeout(() => setToast(''), 5000)
    return () => window.clearTimeout(timer)
  }, [event])

  const turn = (id: StrategyId) => setKept((k) => ({ ...k, off: k.off.includes(id) ? k.off.filter((x) => x !== id) : [...k.off, id] }))
  const show = (id: StrategyId) => {
    setChosen(id)
    setKept((k) => ({ ...k, tf: INFO[id].tf }))
    go('chart')
  }
  const go = (next: Tab) => {
    setTab(next)
    window.scrollTo({ top: 0 })
  }
  const marks = useMemo(() => marksOf(view, on, tf), [view, on, tf])

  const chart = (
    <div className="space-y-3">
      <div className="grid grid-cols-8 gap-1">
        {FRAMES.map((item) => (
          <button key={item} data-tf={item} aria-pressed={tf === item} onClick={() => setKept((k) => ({ ...k, tf: item }))} className={`h-11 rounded-xl text-[13px] font-semibold ${tf === item ? 'bg-[#00F5A0]/12 text-[#00F5A0] ring-1 ring-[#00F5A0]/40' : 'bg-[#101826] text-[#F3F6FA]'}`}>{NAME[item]}</button>
        ))}
      </div>
      <GamaSwitches on={on} onSwitch={turn} />
      <div className={`glass min-w-0 overflow-hidden ${expanded ? 'fixed inset-x-0 top-0 z-50 h-dvh pb-[env(safe-area-inset-bottom)]' : 'relative h-[52dvh] min-h-[340px] rounded-2xl lg:h-[calc(100dvh-160px)]'}`}>
        {snap?.candles.length ? (
          <ErrorBoundary label="chart" onReload={() => window.location.reload()}>
            <ChartPane
              chartKey={`GAMA:${tf}`}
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
              plan={planOf(view, main, on, snap.last)}
              planStatus={!view ? '' : !view.fresh ? 'PRICES ARE OLD' : on.length ? on.map((id) => INFO[id].short.toUpperCase()).join(' · ') : 'ALL STRATEGIES ARE OFF'}
              boxStatus=""
              trades={marks}
            />
          </ErrorBoundary>
        ) : <div className="flex h-full items-center justify-center text-sm text-[#8A94A6]">{error || 'Loading BTC…'}</div>}
        {snap?.candles.length && candlesAreStale(snap.candles, tf) ? <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 text-center text-xs text-[#FFB800]">Updating candles…</div> : null}
      </div>
      <p className="text-[11px] text-[#8A94A6]">All setups are on the chart. An arrow means the price is further up or down. Keltner, RSI(2) and Halving decide once a day, the DCA bot on 1H and the scalp on 5m candles.</p>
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
      <GamaBanner view={view} on={on} onPick={show} />

      {wide ? (
        <div className="grid gap-3 px-4 pt-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(320px,0.7fr)]">
          {chart}
          <div className="space-y-3">
            <GamaSetups gama={gama} on={on} main={main} onShow={show} />
            <GamaTrades gama={gama} on={on} />
            <GamaResults />
          </div>
        </div>
      ) : (
        <div className="px-3 pt-3">
          {tab === 'chart' ? (
            <div className="space-y-3">
              {chart}
              <GamaSetups gama={gama} on={on} main={main} onShow={show} />
            </div>
          ) : null}
          {tab === 'trades' ? <GamaTrades gama={gama} on={on} /> : null}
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
