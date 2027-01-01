import { px } from '../core/math'
import type { estimatedLiquidationLadder } from '../core/levels'
import type { Timeframe, VenueSnapshot } from '../venues/fetch'
import type { OverlayFlags } from './ChartPane'

/** Controls that the terminal and the PRIME workspace both use, so they look and work the same. */
export const TFS: { id: Timeframe; label: string }[] = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
]
export const CLEAN_OVERLAYS: OverlayFlags = { blackbox: false, zones: false, fvg: false, levels: false, trendlines: false, patterns: false, liquidity: false, volProfile: false, ema: false, setup: false, plan: false }
export const PRO_OVERLAYS: OverlayFlags = { blackbox: true, zones: true, fvg: true, levels: true, trendlines: true, patterns: true, liquidity: true, volProfile: true, ema: true, setup: true, plan: true }
export const CHIP_KEYS: { key: keyof OverlayFlags; label: string }[] = [
  { key: 'plan', label: 'Next plan' },
  { key: 'blackbox', label: 'Black Box' },
  { key: 'zones', label: 'Zones' },
  { key: 'fvg', label: 'FVG' },
  { key: 'levels', label: 'Levels' },
  { key: 'trendlines', label: 'Trendlines' },
  { key: 'patterns', label: 'Patterns' },
  { key: 'liquidity', label: 'Liquidity' },
  { key: 'volProfile', label: 'Vol Profile' },
  { key: 'ema', label: 'EMA/VWAP' },
  { key: 'setup', label: 'Trade Box' },
]

export function OverlayChips({ overlays, setOverlays }: { overlays: OverlayFlags; setOverlays: (fn: (prev: OverlayFlags) => OverlayFlags) => void }) {
  return (
    <div className="relative" data-overlay-chips="1">
      <div className="no-scrollbar flex gap-1 overflow-x-auto pr-6">
        {CHIP_KEYS.map((chip) => (
          <button key={chip.key} data-overlay-chip={chip.label} onClick={() => setOverlays((prev) => ({ ...prev, [chip.key]: !prev[chip.key] }))} className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] ${overlays[chip.key] ? 'bg-[#00D9FF]/12 text-[#00D9FF] shadow-[0_0_12px_rgba(0,217,255,0.25)]' : 'glass text-[#8A94A6]'}`}>{chip.label}</button>
        ))}
        <button data-overlay-chip="Clean" onClick={() => setOverlays(() => CLEAN_OVERLAYS)} className="glass shrink-0 rounded-full px-3 py-1.5 text-[11px] text-[#8A94A6]">Clean</button>
        <button data-overlay-chip="Full Pro" onClick={() => setOverlays(() => PRO_OVERLAYS)} className="shrink-0 rounded-full bg-[#8B5CF6]/16 px-3 py-1.5 text-[11px] text-[#8B5CF6]">Full Pro</button>
      </div>
      <div className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-[#05070D] to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-[#05070D] to-transparent" />
    </div>
  )
}

export function MtfStrip({ rows, active, onPick }: { rows: { tf: Timeframe; bias: 'Bull' | 'Bear' | 'Flat' | '…'; score: number | null }[]; active: Timeframe; onPick: (tf: Timeframe) => void }) {
  return (
    <div className="no-scrollbar flex gap-1 overflow-x-auto" data-mtf="1">
      {(rows.length ? rows : TFS.map((item) => ({ tf: item.id, bias: '…' as const, score: null }))).map((row) => (
        <button key={row.tf} type="button" data-mtf-tf={row.tf} data-mtf-score={row.score ?? ''} onClick={() => onPick(row.tf)} className={`glass shrink-0 rounded-full px-3 py-1 text-[11px] ${active === row.tf ? 'shadow-[0_0_12px_rgba(0,217,255,0.25)]' : ''}`}>
          <span className="text-[#8A94A6]">{TFS.find((item) => item.id === row.tf)?.label ?? row.tf}</span>
          <span className={`ml-2 ${row.bias === 'Bull' ? 'text-[#00F5A0]' : row.bias === 'Bear' ? 'text-[#FF3B6B]' : 'text-[#00D9FF]'}`}>{row.score == null ? row.bias : `${row.bias} ${row.score}`}</span>
        </button>
      ))}
    </div>
  )
}

export function IndicatorSheet({ overlays, setOverlays, showSub, setShowSub }: { overlays: OverlayFlags; setOverlays: (fn: (prev: OverlayFlags) => OverlayFlags) => void; showSub: boolean; setShowSub: (v: boolean) => void }) {
  return (
    <div className="glass flex flex-wrap gap-2 rounded-2xl p-3">
      {CHIP_KEYS.map((chip) => (
        <button key={chip.key} onClick={() => setOverlays((prev) => ({ ...prev, [chip.key]: !prev[chip.key] }))} className={`rounded-full px-3 py-1 text-xs ${overlays[chip.key] ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#101826] text-[#8A94A6]'}`}>{chip.label}</button>
      ))}
      <button onClick={() => setOverlays(() => CLEAN_OVERLAYS)} className="rounded-full bg-[#101826] px-3 py-1 text-xs text-[#8A94A6] lg:hidden">Clean</button>
      <button onClick={() => setOverlays(() => PRO_OVERLAYS)} className="rounded-full bg-[#8B5CF6]/16 px-3 py-1 text-xs text-[#8B5CF6] lg:hidden">Full Pro</button>
      <button onClick={() => setShowSub(!showSub)} className={`rounded-full px-3 py-1 text-xs ${showSub ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#101826] text-[#8A94A6]'}`}>CVD / OI</button>
    </div>
  )
}

export function BookPanel({ snap, ladder = [] }: { snap: VenueSnapshot | null; ladder?: ReturnType<typeof estimatedLiquidationLadder> }) {
  const maxQty = Math.max(1, ...(snap?.bids ?? []).map((l) => l.qty), ...(snap?.asks ?? []).map((l) => l.qty))
  return (
    <div className="glass rounded-2xl p-3">
      <div className="text-xs text-[#8A94A6]">Live order book</div>
      {(snap?.asks ?? []).slice(0, 6).reverse().map((l) => (
        <div key={`a${l.price}`} className="relative mt-1 flex h-6 items-center justify-between px-2 text-xs"><span className="absolute inset-y-0 right-0 rounded bg-[#FF3B6B]/25 shadow-[0_0_12px_rgba(255,59,107,0.25)]" style={{ width: `${(l.qty / maxQty) * 100}%` }} /><span className="num relative text-[#FF3B6B]">{px(l.price, 2)}</span><span className="num relative">{l.qty.toFixed(3)}</span></div>
      ))}
      {(snap?.bids ?? []).slice(0, 6).map((l) => (
        <div key={`b${l.price}`} className="relative mt-1 flex h-6 items-center justify-between px-2 text-xs"><span className="absolute inset-y-0 right-0 rounded bg-[#00F5A0]/25 shadow-[0_0_12px_rgba(0,245,160,0.25)]" style={{ width: `${(l.qty / maxQty) * 100}%` }} /><span className="num relative text-[#00F5A0]">{px(l.price, 2)}</span><span className="num relative">{l.qty.toFixed(3)}</span></div>
      ))}
      <div className="mt-3 text-xs text-[#8A94A6]">Recent trades</div>
      {(snap?.trades ?? []).slice(0, 5).map((t, i) => <div key={`${t.time}-${t.price}-${t.qty}-${i}`} className={`num flex justify-between text-xs ${t.side === 'buy' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}><span>{px(t.price, 2)}</span><span>{t.qty.toFixed(3)}</span></div>)}
      {ladder.length ? <div className="mt-3 text-xs text-[#FFB800]">Estimated liquidation clusters</div> : null}
      {ladder.map((row) => <div key={row.leverage} className="num mt-1 flex justify-between text-[11px] text-[#8A94A6]"><span>{row.leverage}x</span><span>{px(row.longLiq, 0)} / {px(row.shortLiq, 0)}</span></div>)}
    </div>
  )
}

export function playEntryChime() {
  try {
    const ctx = new AudioContext()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = 880
    gain.gain.setValueAtTime(0.0001, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.05, ctx.currentTime + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.24)
    osc.onended = () => void ctx.close()
  } catch {
    /* audio is optional */
  }
}
