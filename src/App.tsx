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
import type { AssetId, ViewId } from './types'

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
  const { view, setView, snapshots, liveError, settings, asset, setAsset } = useApp()

  return (
    <div className="min-h-dvh bg-bg text-slate-100">
      <header className="sticky top-0 z-20 border-b border-line/80 bg-bg/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-3 py-2.5">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold tracking-[0.16em] text-gold">JIMMY THE TERMINAL</div>
            <div className="hidden text-[11px] text-muted sm:block">BTC & Gold intelligence · paper-first · live public data</div>
          </div>
          <div className="hidden items-center gap-2 lg:flex">
            <AssetChip id="BTC" active={asset === 'BTC'} onClick={() => setAsset('BTC')} price={snapshots.BTC?.lastPrice} change={snapshots.BTC?.ticker?.priceChangePercent} />
            <AssetChip id="GOLD" active={asset === 'GOLD'} onClick={() => setAsset('GOLD')} price={snapshots.GOLD?.lastPrice} change={snapshots.GOLD?.ticker?.priceChangePercent} />
          </div>
        </div>
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-2 px-3 pb-2 lg:hidden">
          <AssetChip id="BTC" active={asset === 'BTC'} onClick={() => setAsset('BTC')} price={snapshots.BTC?.lastPrice} change={snapshots.BTC?.ticker?.priceChangePercent} />
          <AssetChip id="GOLD" active={asset === 'GOLD'} onClick={() => setAsset('GOLD')} price={snapshots.GOLD?.lastPrice} change={snapshots.GOLD?.ticker?.priceChangePercent} />
        </div>
      </header>

      <div className="mx-auto flex max-w-7xl gap-5 px-3 py-4">
        <aside className="sticky top-24 hidden h-[calc(100dvh-7rem)] w-48 shrink-0 flex-col gap-1 lg:flex">
          {NAV.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={`flex min-h-11 items-center gap-2 rounded-xl px-3 py-2 text-left text-sm ${view === item.id ? 'bg-panel-2 text-gold' : 'text-muted hover:bg-panel'}`}
              >
                <Icon size={16} />
                {item.label}
              </button>
            )
          })}
          <div className="mt-auto rounded-xl border border-line/80 bg-panel p-3 text-[11px] leading-5 text-muted">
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

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line/80 bg-bg/95 pb-[env(safe-area-inset-bottom)] lg:hidden">
        <div className="grid grid-cols-4">
          {NAV.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={`flex min-h-11 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[10px] ${view === item.id ? 'text-gold' : 'text-muted'}`}
              >
                <Icon size={18} />
                {item.label}
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}

function AssetChip({
  id,
  active,
  onClick,
  price,
  change,
}: {
  id: AssetId
  active: boolean
  onClick: () => void
  price?: number
  change?: number
}) {
  return (
    <button
      onClick={onClick}
      className={`min-h-11 min-w-0 flex-1 rounded-xl border px-3 py-1.5 text-left ${active ? 'border-gold/50 bg-gold/10' : 'border-line bg-panel'}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold tracking-[0.12em] text-muted">{id === 'GOLD' ? 'GOLD' : 'BTC'}</span>
        <span className={`num text-[11px] ${clsChange(change ?? 0)}`}>{fmtPct(change)}</span>
      </div>
      <div className="num truncate font-mono text-sm">{fmtPrice(price)}</div>
    </button>
  )
}
