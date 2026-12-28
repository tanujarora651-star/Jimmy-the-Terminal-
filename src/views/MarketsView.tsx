import { useMemo, useState } from 'react'
import { CandleChart } from '../components/CandleChart'
import { OpenPaperTrades } from '../components/OpenPaperTrades'
import { TradeSetupCard } from '../components/TradeSetupCard'
import { Btn, Panel, Pill, Stat } from '../components/ui'
import { clsChange, fmtClock, fmtPct, fmtPrice, fmtQty } from '../lib/format'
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

export function MarketsView() {
  const { asset, kind, setKind, timeframe, setTimeframe, snapshots, signal, loading } = useApp()
  const snap = snapshots[asset]
  const [show, setShow] = useState({ ob: false, fvg: false, liq: false, eq: false, levels: true })
  const candles = snap?.candles[timeframe] ?? []
  const change = snap?.ticker?.priceChangePercent ?? 0
  const toggles = useMemo(
    () =>
      [
        ['levels', 'Setup levels'],
        ['liq', 'Liquidity'],
        ['ob', 'Order blocks'],
        ['fvg', 'FVGs'],
        ['eq', 'EQH/EQL'],
      ] as const,
    [],
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Btn className={kind === 'perp' ? 'border-info text-info' : ''} onClick={() => setKind('perp')}>
          Perp
        </Btn>
        <Btn className={kind === 'spot' ? 'border-info text-info' : ''} onClick={() => setKind('spot')}>
          Spot
        </Btn>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="Last" value={fmtPrice(snap?.lastPrice)} hint={snap ? `${snap.symbol} · ${fmtClock(snap.ts)}` : loading ? 'Loading live tape…' : 'No print'} />
        <Stat label="24h change" value={<span className={clsChange(change)}>{fmtPct(change)}</span>} />
        <Stat label="24h range" value={`${fmtPrice(snap?.ticker?.lowPrice)} – ${fmtPrice(snap?.ticker?.highPrice)}`} />
        <Stat label="Active source" value={snap?.sourceHost ?? '—'} hint={snap ? `${snap.kind.toUpperCase()} · ${snap.source}` : 'Waiting for Binance'} />
      </div>

      {asset === 'GOLD' && (
        <Panel title="Gold overlay">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Stat label="PAXG last" value={fmtPrice(snap?.lastPrice)} hint="Binance gold-backed token, 24/7" />
            <Stat
              label="XAU spot"
              value={fmtPrice(snap?.goldSpot?.price)}
              hint={snap?.goldSpot ? `${snap.goldSpot.source} · ${snap.goldSpot.symbol} · ${fmtClock(snap.goldSpot.ts)}` : 'XAU feed unavailable'}
            />
            <Stat label="Mark" value={fmtPrice(snap?.funding?.markPrice)} />
            <Stat label="Basis vs XAU" value={snap?.goldSpot && snap.lastPrice ? fmtPct(((snap.lastPrice - snap.goldSpot.price) / snap.goldSpot.price) * 100) : '—'} />
          </div>
        </Panel>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(320px,0.8fr)]">
        <Panel title={`${snap?.symbol ?? ''} ${timeframe.toUpperCase()} live chart`} action={<Pill tone="info">{snap?.kind ?? '—'}</Pill>}>
          <div className="mb-3 grid grid-cols-6 gap-1">
            {TFS.map((tf) => (
              <Btn key={tf.id} className={`px-1 text-xs ${timeframe === tf.id ? 'border-gold text-gold' : ''}`} onClick={() => setTimeframe(tf.id)}>
                {tf.label}
              </Btn>
            ))}
          </div>
          <div className="mb-3 flex flex-wrap gap-1">
            {toggles.map(([key, label]) => (
              <Btn
                key={key}
                className={`shrink-0 px-3 text-xs ${show[key] ? 'border-info text-info' : ''}`}
                onClick={() => setShow((s) => ({ ...s, [key]: !s[key] }))}
              >
                {label}
              </Btn>
            ))}
          </div>
          {candles.length ? <CandleChart candles={candles} signal={signal} show={show} /> : <div className="py-16 text-center text-muted">Fetching live candles…</div>}
        </Panel>
        <div className="space-y-4">
          <TradeSetupCard />
          <OpenPaperTrades />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Funding, OI, volume">
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Funding" value={snap?.funding ? `${(snap.funding.lastFundingRate * 100).toFixed(4)}%` : 'n/a'} hint={snap?.funding ? `next ${fmtClock(snap.funding.nextFundingTime)}` : 'Perp endpoint fallback'} />
            <Stat label="Open interest" value={fmtQty(snap?.openInterest, 2)} />
            <Stat label="24h volume" value={fmtQty(snap?.ticker?.volume, 2)} />
            <Stat label="Quote volume" value={fmtQty(snap?.ticker?.quoteVolume, 0)} />
          </div>
        </Panel>
        <Panel title="Recent trades">
          <div className="max-h-56 space-y-1 overflow-auto font-mono text-xs">
            {(snap?.trades ?? []).slice(0, 16).map((t) => (
              <div key={t.id} className="flex justify-between gap-2">
                <span className={t.isBuyerMaker ? 'text-short' : 'text-long'}>{fmtPrice(t.price)}</span>
                <span className="text-muted">{fmtQty(t.qty, 4)}</span>
                <span className="text-muted">{fmtClock(t.time)}</span>
              </div>
            ))}
            {!snap?.trades.length && <div className="text-muted">No trades yet.</div>}
          </div>
        </Panel>
      </div>
    </div>
  )
}
