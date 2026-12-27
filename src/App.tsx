import {
  Activity,
  BookOpen,
  BrainCircuit,
  CandlestickChart,
  Droplets,
  Newspaper,
  Settings,
  TrendingUp,
} from 'lucide-react'
import { useApp } from './state/AppState'
import { MarketsView } from './views/MarketsView'
import { BrainsView } from './views/BrainsView'
import { LiquidityView } from './views/LiquidityView'
import { NewsView } from './views/NewsView'
import { BotsView } from './views/BotsView'
import { CompoundView } from './views/CompoundView'
import { JournalView } from './views/JournalView'
import { SettingsView } from './views/SettingsView'
import { clsChange, fmtPct, fmtPrice } from './lib/format'
import type { ViewId } from './types'

const NAV: { id: ViewId; label: string; icon: typeof Activity }[] = [
  { id: 'markets', label: 'Markets', icon: CandlestickChart },
  { id: 'brains', label: 'Brains', icon: BrainCircuit },
  { id: 'liquidity', label: 'Flow', icon: Droplets },
  { id: 'news', label: 'News', icon: Newspaper },
  { id: 'bots', label: 'Bots', icon: Activity },
  { id: 'compound', label: 'Compound', icon: TrendingUp },
  { id: 'journal', label: 'Journal', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: Settings },
]

export default function App() {
  const { view, setView, snapshots, liveError, settings } = useApp()
  const btc = snapshots.BTC
  const gold = snapshots.GOLD

  return (
    <div className="min-h-dvh bg-bg text-slate-100">
      <header className="sticky top-0 z-20 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-3">
          <div>
            <div className="text-sm font-semibold tracking-wide text-gold">JIMMY THE TERMINAL</div>
            <div className="text-[11px] text-muted">BTC & Gold intelligence · paper-first · live public data</div>
          </div>
          <div className="hidden items-center gap-4 font-mono text-xs sm:flex">
            <Ticker label="BTC" price={btc?.lastPrice} change={btc?.ticker?.priceChangePercent} />
            <Ticker label="GOLD" price={gold?.lastPrice} change={gold?.ticker?.priceChangePercent} />
          </div>
        </div>
        <div className="flex gap-3 overflow-x-auto px-3 pb-2 font-mono text-xs sm:hidden">
          <Ticker label="BTC" price={btc?.lastPrice} change={btc?.ticker?.priceChangePercent} />
          <Ticker label="GOLD" price={gold?.lastPrice} change={gold?.ticker?.priceChangePercent} />
        </div>
      </header>

      <div className="mx-auto flex max-w-7xl gap-4 px-3 py-3">
        <aside className="sticky top-20 hidden h-[calc(100dvh-6rem)] w-48 shrink-0 flex-col gap-1 lg:flex">
          {NAV.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-left text-sm ${view === item.id ? 'bg-panel-2 text-gold' : 'text-muted hover:bg-panel'}`}
              >
                <Icon size={16} />
                {item.label}
              </button>
            )
          })}
          <div className="mt-auto rounded-xl border border-line bg-panel p-3 text-[11px] text-muted">
            Mode: {settings.paperMode ? 'PAPER' : 'LIVE REQUESTED'}
            <div className="mt-1">Not financial advice. No guaranteed returns.</div>
          </div>
        </aside>

        <main className="safe-bottom min-w-0 flex-1">
          {liveError ? <div className="mb-3 rounded-xl border border-short/40 bg-short/10 px-3 py-2 text-xs text-short">{liveError}</div> : null}
          {view === 'markets' && <MarketsView />}
          {view === 'brains' && <BrainsView />}
          {view === 'liquidity' && <LiquidityView />}
          {view === 'news' && <NewsView />}
          {view === 'bots' && <BotsView />}
          {view === 'compound' && <CompoundView />}
          {view === 'journal' && <JournalView />}
          {view === 'settings' && <SettingsView />}
        </main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] lg:hidden">
        <div className="grid grid-cols-4">
          {NAV.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={`flex flex-col items-center gap-0.5 px-1 py-1.5 text-[10px] ${view === item.id ? 'text-gold' : 'text-muted'}`}
              >
                <Icon size={16} />
                {item.label}
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}

function Ticker({ label, price, change }: { label: string; price?: number; change?: number }) {
  return (
    <div className="whitespace-nowrap">
      <span className="text-muted">{label} </span>
      <span>{fmtPrice(price)}</span>{' '}
      <span className={clsChange(change ?? 0)}>{fmtPct(change)}</span>
    </div>
  )
}
