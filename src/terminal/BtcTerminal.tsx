import { useEffect, useMemo, useRef, useState } from 'react'
import { CandlestickChart, FlaskConical, ListOrdered } from 'lucide-react'
import { ErrorBoundary } from '../components/ErrorBoundary'
import type { PlanSpec } from '../components/PlanOverlay'
import { H4, rOf, type Setup } from '../core/onePercent'
import type { LiveView } from '../core/onePercentLive'
import { loadBook } from '../core/paper'
import type { Timeframe } from '../venues/fetch'
import { candlesAreStale, formatPrice } from '../venues/tfguard'
import { ChartPane, type OverlayFlags, type TradeMark } from './ChartPane'
import { Candles, DecisionCard, Journal, Results, useOnePercent } from './OnePercentCard'
import { useBtcFeed } from './useBtcFeed'

const TFS: { id: Timeframe; label: string }[] = [
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
]
const TABS = [
  { id: 'chart', label: 'Chart', icon: CandlestickChart },
  { id: 'trades', label: 'All trades', icon: ListOrdered },
  { id: 'tests', label: 'Test results', icon: FlaskConical },
] as const
type Tab = (typeof TABS)[number]['id']
/** Only the strategy is drawn. */
const OVERLAYS: OverlayFlags = { blackbox: false, zones: false, fvg: false, levels: false, trendlines: false, patterns: false, liquidity: false, volProfile: false, ema: false, setup: false, plan: true }
const WORD = { LONG: 'BUY', SHORT: 'SELL' } as const

function planOf(view: LiveView | null, last: number | undefined): PlanSpec | null {
  if (!view || !last) return null
  if (view.state === 'WAITING' || view.state === 'OPEN') {
    const side = view.decision as 'LONG' | 'SHORT'
    const target = view.targets.find((t) => !t.done) ?? view.targets.at(-1)!
    return { side, zone: [view.entry!, view.entry!], entry: view.entry!, stop: view.stop!, target: target.price, price: last, mode: view.state === 'OPEN' ? 'HOLD' : 'PLAN', note: side === 'LONG' ? 'only above' : 'only below' }
  }
  if (view.preview) {
    const { side, entry, stop, target } = view.preview
    return { side, zone: [entry, entry], entry, stop, target, price: last, mode: 'PLAN', note: 'if this candle closes now, at' }
  }
  return null
}

function statusOf(view: LiveView | null) {
  if (!view) return ''
  if (view.state === 'STALE') return 'PRICES ARE OLD'
  if (view.state === 'OPEN') return `${WORD[view.decision as 'LONG' | 'SHORT']} PAPER TRADE OPEN`
  if (view.state === 'WAITING') return `WAITING TO ${WORD[view.decision as 'LONG' | 'SHORT']} THE BREAKOUT`
  return view.preview ? 'NO TRADE · POSSIBLE SETUP' : 'NO TRADE'
}

/** Entry arrows and exit dots on the 4-hour candles they happened in. */
function marksOf(setups: Setup[]): TradeMark[] {
  return setups.flatMap((s) => {
    const long = s.dir === 1
    const entries = s.legs.map((l): TradeMark => ({ time: Math.floor(l.time / H4) * H4, kind: long ? 'BUY' : 'SELL', above: !long, text: '', color: long ? '#00F5A0' : '#FF3B6B' }))
    if (!s.closed) return entries
    const r = rOf(s)
    return [...entries, { time: Math.floor(s.closed / H4) * H4, kind: 'EXIT', above: long, text: `${r >= 0 ? '+' : '−'}$${Math.abs(r).toFixed(2)}`, color: r >= 0 ? '#00F5A0' : '#FF3B6B' } satisfies TradeMark]
  })
}

export function BtcTerminal({ onOld }: { onOld: () => void }) {
  const [tab, setTab] = useState<Tab>('chart')
  const [tf, setTf] = useState<Timeframe>('4h')
  const [expanded, setExpanded] = useState(false)
  const [wide, setWide] = useState(() => window.innerWidth >= 1024)
  const [toast, setToast] = useState('')
  const one = useOnePercent()
  const { snap, error } = useBtcFeed(tf)
  const { view } = one
  const oldTrades = useMemo(() => loadBook().positions.length, [])

  useEffect(() => {
    const size = () => setWide(window.innerWidth >= 1024)
    window.addEventListener('resize', size)
    return () => window.removeEventListener('resize', size)
  }, [])

  // Say when the strategy does something new while the app is open.
  const event = view && (view.state === 'WAITING' || view.state === 'OPEN') ? `${one.version}:${view.state}:${view.decision}:${view.state === 'OPEN' ? view.since : view.expires}` : ''
  const seen = useRef<string | null>(null)
  useEffect(() => {
    if (!view) return
    const first = seen.current === null || seen.current.split(':')[0] !== one.version
    const news = event && seen.current !== event
    seen.current = event || `${one.version}:`
    if (first || !news) return
    const side = WORD[view.decision as 'LONG' | 'SHORT']
    setToast(view.state === 'OPEN' ? `Paper ${side} opened at ${formatPrice('BTC', view.entry!)}` : `New setup: ${side} ${side === 'BUY' ? 'above' : 'below'} ${formatPrice('BTC', view.entry!)}`)
    const id = window.setTimeout(() => setToast(''), 5000)
    return () => window.clearTimeout(id)
  }, [event, one.version, Boolean(view)])

  const go = (next: Tab) => {
    setTab(next)
    window.scrollTo({ top: 0 })
  }
  const marks = useMemo(() => (view && tf === '4h' ? marksOf([...view.journal.before, ...view.journal.closed, ...(view.open ? [view.open] : [])]) : []), [view, tf])

  const chart = (
    <div className="space-y-3">
      <div className="grid grid-cols-4 gap-1">
        {TFS.map((item) => (
          <button key={item.id} data-tf={item.id} aria-pressed={tf === item.id} onClick={() => setTf(item.id)} className={`h-11 rounded-xl text-[13px] font-semibold ${tf === item.id ? 'bg-[#00F5A0]/12 text-[#00F5A0] ring-1 ring-[#00F5A0]/40' : 'bg-[#101826] text-[#F3F6FA]'}`}>{item.label}</button>
        ))}
      </div>
      <div className={`glass min-w-0 overflow-hidden ${expanded ? 'fixed inset-x-0 top-0 z-50 h-dvh pb-[env(safe-area-inset-bottom)]' : 'relative h-[52dvh] min-h-[340px] rounded-2xl lg:h-[calc(100dvh-160px)]'}`}>
        {snap?.candles.length ? (
          <ErrorBoundary label="chart" onReload={() => window.location.reload()}>
            <ChartPane
              chartKey={`BTC:${tf}`}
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
              planStatus={statusOf(view)}
              boxStatus=""
              trades={marks}
            />
          </ErrorBoundary>
        ) : <div className="flex h-full items-center justify-center text-sm text-[#8A94A6]">{error || 'Loading BTC…'}</div>}
        {snap?.candles.length && candlesAreStale(snap.candles, tf) ? <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 text-center text-xs text-[#FFB800]">Updating candles…</div> : null}
      </div>
      {tf !== '4h' ? <p className="text-[11px] text-[#8A94A6]">The strategy decides on 4H candles. Past trades are marked on the 4H chart.</p> : null}
    </div>
  )
  const tests = (
    <div className="space-y-3">
      <Results />
      <section className="rounded-2xl border border-white/10 bg-[#0B1220] p-3 text-xs">
        <h3 className="text-sm font-semibold">Old terminal</h3>
        <p className="mt-1 text-[#8A94A6]">The other coins, strategies and the paper ticket are still there.{oldTrades ? ` ${oldTrades} old paper ${oldTrades === 1 ? 'trade is' : 'trades are'} open in it. Stops and targets there are only checked while it is open.` : ''}</p>
        <button data-old="1" className="mt-2 h-10 w-full rounded-xl bg-[#171E2B] text-xs" onClick={onOld}>Open the old terminal</button>
      </section>
    </div>
  )

  return (
    <div data-btc-terminal="1" className="min-h-dvh w-full max-w-[100vw] overflow-x-hidden pb-[calc(5rem+env(safe-area-inset-bottom))] text-[#F3F6FA] lg:pb-4">
      <header className="sticky top-0 z-20 border-b border-[rgba(148,163,184,0.14)] bg-[#05070D]/80 px-3 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] backdrop-blur-xl">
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
            <DecisionCard one={one} />
            {view ? <Candles view={view} now={one.now} /> : null}
            <Journal one={one} />
            {tests}
          </div>
        </div>
      ) : (
        <div className="px-3 pt-3" data-mobile-scroll="1">
          {tab === 'chart' ? (
            <div className="space-y-3">
              {chart}
              <DecisionCard one={one} />
              {view ? <Candles view={view} now={one.now} /> : null}
            </div>
          ) : null}
          {tab === 'trades' ? <Journal one={one} /> : null}
          {tab === 'tests' ? tests : null}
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
