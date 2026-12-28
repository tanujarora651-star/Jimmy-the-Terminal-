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
import { clsChange, fmtPct, fmtPrice, fmtQty } from './lib/format'
import type { AssetId, ViewId } from './types'

const NAV: { id: ViewId; label: string; short: string; icon: typeof Activity }[] = [
  { id: 'markets', label: 'Markets', short: 'Markets', icon: CandlestickChart },
  { id: 'brains', label: 'AI Brains', short: 'Brains', icon: BrainCircuit },
  { id: 'liquidity', label: 'Flow', short: 'Flow', icon: Droplets },
  { id: 'news', label: 'News', short: 'News', icon: Newspaper },
  { id: 'bots', label: 'Bots', short: 'Bots', icon: Activity },
  { id: 'compound', label: 'Compound', short: 'Compound', icon: TrendingUp },
  { id: 'journal', label: 'Journal', short: 'Journal', icon: BookOpen },
  { id: 'settings', label: 'Settings', short: 'Settings', icon: Settings },
]

const MOBILE_NAV = NAV.filter((item) => ['markets', 'brains', 'bots', 'compound', 'journal'].includes(item.id))

export default function App() {
  const { view, setView, snapshots, liveError, asset, setAsset, kind } = useApp()
  const snap = snapshots[asset]

  return (
    <div className="flex min-h-dvh w-full flex-col bg-bg text-[#f8fafc]">
      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#090b10]/95 backdrop-blur">
        <div className="hidden h-12 items-center gap-4 px-3 lg:flex">
          <div className="shrink-0 text-[11px] font-semibold tracking-[0.18em] text-gold">JIMMY</div>
          <div className="flex items-center gap-1">
            <AssetPill id="BTC" active={asset === 'BTC'} kind={kind} onClick={() => setAsset('BTC')} />
            <AssetPill id="GOLD" active={asset === 'GOLD'} kind={kind} onClick={() => setAsset('GOLD')} />
          </div>
          <RibbonStat label="Last" value={fmtPrice(snap?.lastPrice)} />
          <RibbonStat label="24h" value={fmtPct(snap?.ticker?.priceChangePercent)} tone={snap?.ticker?.priceChangePercent} />
          <RibbonStat label="High" value={fmtPrice(snap?.ticker?.highPrice)} />
          <RibbonStat label="Low" value={fmtPrice(snap?.ticker?.lowPrice)} />
          <RibbonStat label="Funding" value={snap?.funding ? `${(snap.funding.lastFundingRate * 100).toFixed(4)}%` : '—'} />
          <RibbonStat label="OI" value={fmtQty(snap?.openInterest, 1)} />
          <div className="ml-auto flex items-center gap-2 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1.5 text-long">
              <span className="h-1.5 w-1.5 rounded-full bg-long" />
              Live
            </span>
            <button className="min-h-8 px-2 text-muted hover:text-white" onClick={() => setView('settings')}>
              Settings
            </button>
          </div>
        </div>

        <div className="flex h-12 items-center gap-2 px-2 lg:hidden">
          <MobileAsset id="BTC" active={asset === 'BTC'} price={snapshots.BTC?.lastPrice} change={snapshots.BTC?.ticker?.priceChangePercent} onClick={() => setAsset('BTC')} />
          <MobileAsset id="GOLD" active={asset === 'GOLD'} price={snapshots.GOLD?.lastPrice} change={snapshots.GOLD?.ticker?.priceChangePercent} onClick={() => setAsset('GOLD')} />
          <button className="ml-auto flex h-11 w-11 items-center justify-center text-muted" onClick={() => setView('settings')} aria-label="Settings">
            <Settings size={18} />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-[72px] shrink-0 flex-col border-r border-white/8 bg-[#0c0f15] lg:flex">
          {NAV.map((item) => {
            const Icon = item.icon
            const active = view === item.id
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={`flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 text-[10px] ${active ? 'bg-white/5 text-gold' : 'text-muted hover:text-white'}`}
              >
                <Icon size={16} />
                {item.short}
              </button>
            )
          })}
        </aside>

        <main className={`safe-bottom min-w-0 flex-1 ${view === 'markets' ? '' : 'p-3 lg:p-4'}`}>
          {liveError ? <div className="border-b border-short/30 bg-short/10 px-3 py-2 text-xs text-short">{liveError}</div> : null}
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

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-white/8 bg-[#090b10]/90 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <div className="grid grid-cols-5">
          {MOBILE_NAV.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={`flex min-h-11 flex-col items-center justify-center gap-0.5 text-[10px] ${view === item.id ? 'text-gold' : 'text-muted'}`}
              >
                <Icon size={18} />
                {item.short}
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}

function AssetPill({ id, active, kind, onClick }: { id: AssetId; active: boolean; kind: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`h-8 px-2.5 text-[11px] font-semibold tracking-wide ${active ? 'bg-white/8 text-white' : 'text-muted hover:text-white'}`}
    >
      {id === 'GOLD' ? 'GOLD-XAU' : `BTC-${kind === 'perp' ? 'PERP' : 'SPOT'}`}
    </button>
  )
}

function RibbonStat({ label, value, tone }: { label: string; value: string; tone?: number }) {
  return (
    <div className="min-w-0">
      <div className="text-[9px] uppercase tracking-[0.14em] text-muted">{label}</div>
      <div className={`num font-mono text-[12px] ${tone == null ? 'text-white' : clsChange(tone)}`}>{value}</div>
    </div>
  )
}

function MobileAsset({
  id,
  active,
  price,
  change,
  onClick,
}: {
  id: AssetId
  active: boolean
  price?: number
  change?: number
  onClick: () => void
}) {
  return (
    <button onClick={onClick} className={`flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 px-2 ${active ? 'bg-white/6' : ''}`}>
      <span className="text-[11px] font-semibold text-muted">{id}</span>
      <span className="num font-mono text-[12px] text-white">{fmtPrice(price)}</span>
      <span className={`num text-[11px] ${clsChange(change ?? 0)}`}>{fmtPct(change)}</span>
    </button>
  )
}
