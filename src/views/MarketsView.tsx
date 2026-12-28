import { useState } from 'react'
import { CandleChart } from '../components/CandleChart'
import { OpenPaperTrades } from '../components/OpenPaperTrades'
import { TradeSetupCard } from '../components/TradeSetupCard'
import { BrainsView } from './BrainsView'
import { LiquidityView } from './LiquidityView'
import { useApp } from '../state/AppState'
import type { Timeframe } from '../types'

const TFS: { id: Timeframe; label: string }[] = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
]

const MOBILE_TABS = ['Trade Setup', 'Positions', 'Order Flow', 'AI Debate'] as const

export function MarketsView() {
  const { asset, kind, setKind, timeframe, setTimeframe, snapshots, signal } = useApp()
  const snap = snapshots[asset]
  const [show, setShow] = useState({ ob: false, fvg: false, liq: false, eq: false, levels: true })
  const [mobileTab, setMobileTab] = useState<(typeof MOBILE_TABS)[number]>('Trade Setup')
  const candles = snap?.candles[timeframe] ?? []

  return (
    <div className="flex min-h-[calc(100dvh-48px)] flex-col">
      <div className="flex min-h-9 flex-wrap items-center gap-1 border-b border-white/8 px-2 py-1">
        <button className={`h-7 px-2 text-[11px] ${kind === 'perp' ? 'bg-white/8 text-white' : 'text-muted'}`} onClick={() => setKind('perp')}>
          Perp
        </button>
        <button className={`h-7 px-2 text-[11px] ${kind === 'spot' ? 'bg-white/8 text-white' : 'text-muted'}`} onClick={() => setKind('spot')}>
          Spot
        </button>
        <span className="mx-1 h-4 w-px bg-white/10" />
        {TFS.map((tf) => (
          <button
            key={tf.id}
            onClick={() => setTimeframe(tf.id)}
            className={`h-7 px-2 text-[11px] ${timeframe === tf.id ? 'bg-white/10 text-white' : 'text-muted'}`}
          >
            {tf.label}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-white/10" />
        {(
          [
            ['levels', 'Levels'],
            ['liq', 'Liq'],
            ['ob', 'OB'],
            ['fvg', 'FVG'],
            ['eq', 'EQ'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setShow((s) => ({ ...s, [key]: !s[key] }))}
            className={`h-7 px-2 text-[11px] ${show[key] ? 'text-gold' : 'text-muted'}`}
          >
            {label}
          </button>
        ))}
        {asset === 'GOLD' && snap?.goldSpot ? (
          <span className="num ml-auto hidden shrink-0 font-mono text-[11px] text-muted lg:inline">XAU {snap.goldSpot.price.toFixed(2)}</span>
        ) : null}
      </div>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_372px]">
        <div className="h-[380px] lg:h-[calc(100dvh-84px)]">
          {candles.length ? <CandleChart candles={candles} signal={signal} show={show} /> : <div className="flex h-[380px] items-center justify-center text-sm text-muted">Fetching live candles…</div>}
        </div>
        <div className="hidden lg:block">
          <TradeSetupCard />
        </div>
      </div>

      <div className="lg:hidden">
        <div className="grid grid-cols-4 border-y border-white/8">
          {MOBILE_TABS.map((tab) => (
            <button
              key={tab}
              onClick={() => setMobileTab(tab)}
              className={`min-h-11 px-1 text-[11px] ${mobileTab === tab ? 'bg-white/6 text-white' : 'text-muted'}`}
            >
              {tab}
            </button>
          ))}
        </div>
        <div className="p-0">
          {mobileTab === 'Trade Setup' && <TradeSetupCard />}
          {mobileTab === 'Positions' && (
            <div className="p-3">
              <OpenPaperTrades />
            </div>
          )}
          {mobileTab === 'Order Flow' && (
            <div className="p-3">
              <LiquidityView />
            </div>
          )}
          {mobileTab === 'AI Debate' && (
            <div className="p-3">
              <BrainsView />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
