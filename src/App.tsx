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
import { lazy, Suspense, useEffect, useState } from 'react'
import { useApp } from './state/AppState'
import { MarketsView } from './views/MarketsView'

const BrainsView = lazy(() => import('./views/BrainsView').then((m) => ({ default: m.BrainsView })))
const LiquidityView = lazy(() => import('./views/LiquidityView').then((m) => ({ default: m.LiquidityView })))
const NewsView = lazy(() => import('./views/NewsView').then((m) => ({ default: m.NewsView })))
const BotsView = lazy(() => import('./views/BotsView').then((m) => ({ default: m.BotsView })))
const CompoundView = lazy(() => import('./views/CompoundView').then((m) => ({ default: m.CompoundView })))
const JournalView = lazy(() => import('./views/JournalView').then((m) => ({ default: m.JournalView })))
const SettingsView = lazy(() => import('./views/SettingsView').then((m) => ({ default: m.SettingsView })))
import { clsChange, fmtPct, fmtPrice, fmtQty } from './lib/format'
import { LiveLast } from './components/LivePrice'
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

const MOBILE_NAV = NAV.filter((item) => ['markets', 'brains', 'liquidity', 'bots', 'journal'].includes(item.id))

export default function App() {
  const { view, setView, snapshots, liveError, asset, setAsset, kind, refreshMarkets } = useApp()
  const snap = snapshots[asset]

  return (
    <div className="cockpit flex min-h-dvh w-full flex-col text-[#f8fafc]" data-asset={asset}>
      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#04060a]">
        <div className="hidden h-12 items-center gap-4 px-3 lg:flex">
          <div className="shrink-0 text-[11px] font-semibold tracking-[0.18em] text-gold">JIMMY</div>
          <div className="flex items-center gap-1">
            <AssetPill id="BTC" active={asset === 'BTC'} kind={kind} onClick={() => setAsset('BTC')} />
            <AssetPill id="GOLD" active={asset === 'GOLD'} kind={kind} onClick={() => setAsset('GOLD')} />
          </div>
          <div className="min-w-0">
            <div className="text-[9px] uppercase tracking-[0.14em] text-muted">Last</div>
            <LiveLast asset={asset} fallback={snap?.lastPrice} className="text-[12px] text-white" />
          </div>
          <RibbonStat label="24h" value={fmtPct(snap?.ticker?.priceChangePercent)} tone={snap?.ticker?.priceChangePercent} />
          <RibbonStat label="High" value={fmtPrice(snap?.ticker?.highPrice)} />
          <RibbonStat label="Low" value={fmtPrice(snap?.ticker?.lowPrice)} />
          <RibbonStat label="Funding" value={snap?.funding ? `${(snap.funding.lastFundingRate * 100).toFixed(4)}%` : '—'} />
          <RibbonStat label="OI" value={fmtQty(snap?.openInterest, 1)} />
          <LatencyPills onRefresh={() => void refreshMarkets()} />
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
          <span className="shrink-0 text-[9px] text-cyan-200">{snap?.sourceLabel ?? '…'}</span>
          <button className="ml-auto flex h-11 w-11 items-center justify-center text-muted" onClick={() => setView('settings')} aria-label="Settings">
            <Settings size={18} />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-[48px] shrink-0 flex-col border-r border-[#1B232D] bg-[#0C1015] lg:flex">
          {NAV.map((item) => {
            const Icon = item.icon
            const active = view === item.id
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={`flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 text-[10px] ${active ? 'bg-cyan-300/10 text-cyan-200 shadow-[inset_2px_0_0_#67e8f9]' : 'text-muted hover:text-white'}`}
              >
                <Icon size={16} />
                {item.short}
              </button>
            )
          })}
        </aside>

        <main className={`min-w-0 flex-1 pb-24 lg:pb-0 ${view === 'markets' ? '' : 'p-3 lg:p-4'}`}>
          {liveError ? <div className="border-b border-short/30 bg-short/10 px-3 py-2 text-xs text-short">{liveError}</div> : null}
          {view === 'markets' && <MarketsView />}
          {view !== 'markets' && (
            <Suspense fallback={<div className="p-4 text-sm text-muted">Loading panel…</div>}>
              {view === 'brains' && <BrainsView />}
              {view === 'liquidity' && <LiquidityView />}
              {view === 'news' && <NewsView />}
              {view === 'bots' && <BotsView />}
              {view === 'compound' && <CompoundView />}
              {view === 'journal' && <JournalView />}
              {view === 'settings' && <SettingsView />}
            </Suspense>
          )}
        </main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#060910] shadow-[0_-8px_24px_rgba(0,0,0,0.85)] lg:hidden" style={{ height: 'calc(60px + env(safe-area-inset-bottom))', paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <div className="grid h-[60px] grid-cols-5">
          {MOBILE_NAV.map((item) => {
            const Icon = item.icon
            const active = view === item.id
            return (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={`relative flex h-[60px] flex-col items-center justify-center gap-0.5 text-[10px] ${active ? 'text-cyan-200' : 'text-muted'}`}
              >
                {active ? <span className="absolute top-1 h-1 w-6 rounded-full bg-cyan-300" /> : null}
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

function LatencyPills({ onRefresh }: { onRefresh: () => void }) {
  const [lat, setLat] = useState({ bin: 0, byb: 0, okx: 0 })
  useEffect(() => {
    const ping = async (url: string) => {
      const t0 = performance.now()
      try {
        await fetch(url, { cache: 'no-store' })
      } catch {
        /* blocked hosts still report elapsed time */
      }
      return Math.round(performance.now() - t0)
    }
    const run = async () => {
      const [bin, byb, okx] = await Promise.all([
        ping('https://www.binance.com/fapi/v1/ping'),
        ping('https://api.bybit.com/v5/market/time'),
        ping('https://www.okx.com/api/v5/public/time'),
      ])
      setLat({ bin, byb, okx })
    }
    void run()
    const id = window.setInterval(() => void run(), 15000)
    return () => window.clearInterval(id)
  }, [])
  return (
    <button className="num border border-[#1B232D] px-2 py-1 text-[10px] text-[#5CE1E6]" onClick={onRefresh}>
      BIN {lat.bin || '—'}ms · BYB {lat.byb || '—'}ms · OKX {lat.okx || '—'}ms
    </button>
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

function RibbonStat({ label, value, tone, flash = '' }: { label: string; value: string; tone?: number; flash?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[9px] uppercase tracking-[0.14em] text-muted">{label}</div>
      <div className={`num text-[12px] ${flash} ${tone == null ? 'text-white' : clsChange(tone)}`}>{value}</div>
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
      <LiveLast asset={id} fallback={price} className="text-[12px] text-white" />
      <span className={`num hidden text-[11px] min-[420px]:inline ${clsChange(change ?? 0)}`}>{fmtPct(change)}</span>
    </button>
  )
}
