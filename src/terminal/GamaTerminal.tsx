import { useEffect, useMemo, useRef, useState } from 'react'
import { CandlestickChart, FlaskConical, ListOrdered } from 'lucide-react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import type { PlanSpec } from '../components/PlanOverlay'
import { GAMA, growth, moveOf, type GamaTrade, type GamaView } from '../core/gama'
import { TIMEFRAME_MS, type Timeframe } from '../venues/fetch'
import { candlesAreStale, formatPrice } from '../venues/tfguard'
import { ChartPane, type TradeMark } from './ChartPane'
import { GamaAccount, GamaCard, GamaResults, GamaTrades, gamaLine } from './GamaCards'
import { CLEAN_OVERLAYS, TFS } from './shared'
import { useBtcFeed } from './useBtcFeed'
import { useGama } from './useGama'

const SHOWN = TFS.filter((t) => t.id === '5m' || t.id === '15m' || t.id === '1h' || t.id === '4h')
const TABS = [
  { id: 'chart', label: 'Chart', icon: CandlestickChart },
  { id: 'trades', label: 'Trades', icon: ListOrdered },
  { id: 'tests', label: 'Test results', icon: FlaskConical },
] as const
type Tab = (typeof TABS)[number]['id']
const OVERLAYS = { ...CLEAN_OVERLAYS, plan: true }

/** The open trade, or the nearer of the two levels with the other one as a line. */
function planOf(view: GamaView | null, last: number | undefined): PlanSpec | null {
  if (!view || !last || view.state === 'STALE') return null
  const t = view.open
  if (t) return { side: t.dir === 1 ? 'LONG' : 'SHORT', zone: [t.entry, t.entry], entry: t.entry, stop: t.stop, target: t.target, price: last, mode: 'HOLD', note: '', always: true }
  if (!view.levels) return null
  const { high, low } = view.levels
  const plan = (dir: 1 | -1) => {
    const entry = dir === 1 ? high : low
    return { side: dir === 1 ? ('LONG' as const) : ('SHORT' as const), entry, stop: entry * (1 - dir * GAMA.stop), target: entry * (1 + dir * GAMA.target) }
  }
  const up = high - last <= last - low
  const other = plan(up ? -1 : 1)
  return { ...plan(up ? 1 : -1), zone: up ? [high, high] : [low, low], price: last, mode: 'PLAN', note: `if 5m closes ${up ? 'above' : 'below'}`, tint: true, more: [{ ...other, text: up ? 'SELL if 5m closes below' : 'BUY if 5m closes above' }] }
}

/** Entry arrows and exit dots on the candles they happened in. */
function marksOf(trades: GamaTrade[], tf: Timeframe): TradeMark[] {
  const step = TIMEFRAME_MS[tf]
  const at = (time: number) => Math.floor(time / step) * step
  return trades.flatMap((t) => {
    const long = t.dir === 1
    const entry: TradeMark = { time: at(t.opened), kind: long ? 'BUY' : 'SELL', above: !long, text: '', color: long ? '#00F5A0' : '#FF3B6B' }
    if (t.closed === null) return [entry]
    const gain = Math.round((growth(moveOf(t)) - 1) * 100)
    return [entry, { time: at(t.closed - 1), kind: 'EXIT', above: long, text: `${gain >= 0 ? '+' : '−'}${Math.abs(gain)}%`, color: gain >= 0 ? '#00F5A0' : '#FF3B6B' } satisfies TradeMark]
  })
}

/** GAMA: the 5-minute breakout at 50x with the whole balance, on paper. It reads public prices and can send nothing. */
export default function GamaTerminal() {
  const [tab, setTab] = useState<Tab>('chart')
  const [tf, setTf] = useState<Timeframe>('5m')
  const [expanded, setExpanded] = useState(false)
  const [wide, setWide] = useState(() => window.innerWidth >= 1024)
  const [toast, setToast] = useState('')
  const gama = useGama()
  const { snap, error } = useBtcFeed(tf)
  const { view } = gama

  useEffect(() => {
    const size = () => setWide(window.innerWidth >= 1024)
    window.addEventListener('resize', size)
    return () => window.removeEventListener('resize', size)
  }, [])

  // Say when a paper trade opens or closes while the app is open.
  const last = view?.trades.at(-1)
  const event = last ? `${last.opened}:${last.why ?? 'open'}` : ''
  const seen = useRef<string | null>(null)
  useEffect(() => {
    if (!view) return
    const first = seen.current === null
    const news = seen.current !== event
    seen.current = event
    if (first || !news || !last) return
    const side = last.dir === 1 ? 'LONG' : 'SHORT'
    setToast(last.why ? `Paper ${side} closed at its ${last.why}` : `Paper ${side} opened at ${formatPrice('BTC', last.entry)}`)
    const id = window.setTimeout(() => setToast(''), 5000)
    return () => window.clearTimeout(id)
  }, [event, Boolean(view)])

  const go = (next: Tab) => {
    setTab(next)
    window.scrollTo({ top: 0 })
  }
  const marks = useMemo(() => marksOf(view?.trades ?? [], tf), [view?.trades, tf])

  const chart = (
    <div className="space-y-3">
      <div className="grid grid-cols-4 gap-1">
        {SHOWN.map((item) => (
          <button key={item.id} data-tf={item.id} aria-pressed={tf === item.id} onClick={() => setTf(item.id)} className={`h-11 rounded-xl text-[13px] font-semibold ${tf === item.id ? 'bg-[#00F5A0]/12 text-[#00F5A0] ring-1 ring-[#00F5A0]/40' : 'bg-[#101826] text-[#F3F6FA]'}`}>{item.label}</button>
        ))}
      </div>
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
              plan={planOf(view, snap.last)}
              planStatus={gamaLine(view)}
              boxStatus=""
              trades={marks}
            />
          </ErrorBoundary>
        ) : <div className="flex h-full items-center justify-center text-sm text-[#8A94A6]">{error || 'Loading BTC…'}</div>}
        {snap?.candles.length && candlesAreStale(snap.candles, tf) ? <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 text-center text-xs text-[#FFB800]">Updating candles…</div> : null}
      </div>
      {tf !== '5m' ? <p className="text-[11px] text-[#8A94A6]">The rule decides on 5m candles.</p> : null}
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

      {wide ? (
        <div className="grid gap-3 px-4 pt-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(320px,0.7fr)]">
          {chart}
          <div className="space-y-3">
            <GamaCard gama={gama} />
            <GamaAccount gama={gama} />
            <GamaTrades gama={gama} />
            <GamaResults />
          </div>
        </div>
      ) : (
        <div className="px-3 pt-3">
          {tab === 'chart' ? (
            <div className="space-y-3">
              {chart}
              <GamaCard gama={gama} />
              <GamaAccount gama={gama} />
            </div>
          ) : null}
          {tab === 'trades' ? <GamaTrades gama={gama} /> : null}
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
