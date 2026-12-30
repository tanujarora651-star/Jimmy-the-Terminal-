import { lazy, memo, Suspense, useEffect, useMemo, useState } from 'react'
import { PerformanceBlock } from '../components/PerformanceBlock'
import { runDebate } from '../lib/agents'
import { applyFrozen } from '../lib/frozenSetup'
import { fetchHistoricalKlines, SYMBOLS } from '../lib/market'
import { runBacktest } from '../lib/backtest'
import { CandleChart } from '../components/CandleChart'
import { TradeSetupCard } from '../components/TradeSetupCard'
import { BookTape } from '../components/BookTape'
const BrainsView = lazy(() => import('./BrainsView').then((m) => ({ default: m.BrainsView })))
import { useApp } from '../state/AppState'
import type { AssetId, BacktestResult, Timeframe } from '../types'

const TFS: { id: Timeframe; label: string }[] = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
]

const MOBILE_TABS = ['Setup', 'Trades & P&L', 'Book & Tape', 'AI Council'] as const

export const MarketsView = memo(function MarketsView() {
  const { asset, setAsset, kind, setKind, timeframe, setTimeframe, style, snapshots, signal, news, settings, weights, lastBacktest, setLastBacktest, refreshMarkets, frozenSetups } = useApp()
  const [backtests, setBacktests] = useState<Partial<Record<AssetId, BacktestResult>>>({})
  const setups = useMemo(
    () =>
      (['BTC', 'GOLD'] as const).map((id) => {
        const snap = snapshots[id]
        const frozen = frozenSetups[id]
        if (!frozen) return { asset: id, signal: null }
        const base = snap?.lastPrice ? runDebate({ snapshot: snap, timeframe, style, news, settings, weights, backtest: backtests[id] ?? (lastBacktest?.asset === id ? lastBacktest : null) }) : null
        return { asset: id, signal: base ? applyFrozen(base, frozen) : null }
      }),
    [snapshots.BTC?.candles[timeframe]?.at(-1)?.time, snapshots.GOLD?.candles[timeframe]?.at(-1)?.time, snapshots.BTC?.sourceHost, snapshots.GOLD?.sourceHost, timeframe, style, news, settings, weights, backtests, lastBacktest, frozenSetups],
  )
  const snap = snapshots[asset]
  const compact = typeof window !== 'undefined' && window.innerWidth < 768
  const [show, setShow] = useState({ ob: !compact, fvg: !compact, liq: !compact, eq: !compact, levels: true })
  const [mobileTab, setMobileTab] = useState<(typeof MOBILE_TABS)[number]>('Setup')
  const candles = snap?.candles[timeframe] ?? []

  useEffect(() => {
    const snap = snapshots[asset]
    if (!snap?.lastPrice) return
    if (lastBacktest && lastBacktest.asset === asset && lastBacktest.style === style && lastBacktest.timeframe === timeframe) return
    let cancelled = false
    const tf = timeframe
    const cacheId = `jimmy.bt.${asset}.${tf}.${style}`
    const run = () => {
    void fetchHistoricalKlines(SYMBOLS[asset][kind === 'perp' ? 'perp' : 'spot'], tf, kind, 900, asset)
      .then((hist) => {
        if (cancelled) return
        const result = runBacktest({
          candles: hist.candles,
          asset,
          style,
          timeframe: tf,
          settings,
          source: `${hist.host} ${SYMBOLS[asset].spot} ${tf}`,
          fundingRate: snap.funding?.lastFundingRate ?? 0,
        })
        setLastBacktest(result)
        setBacktests((prev) => ({ ...prev, [asset]: result }))
        try {
          localStorage.setItem(cacheId, JSON.stringify({ candle: hist.candles.at(-1)?.time, result }))
        } catch {
          /* quota */
        }
      })
      .catch(() => undefined)
    }
    try {
      const cached = JSON.parse(localStorage.getItem(cacheId) || 'null') as { candle?: number; result?: BacktestResult } | null
      if (cached?.result && cached.candle === snap.candles[tf]?.at(-1)?.time) {
        setLastBacktest(cached.result)
        setBacktests((prev) => ({ ...prev, [asset]: cached.result! }))
        return
      }
    } catch {
      /* ignore bad cache */
    }
    const idle = typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(run, { timeout: 1500 }) : window.setTimeout(run, 300)
    return () => {
      cancelled = true
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle as number)
      else window.clearTimeout(idle as number)
    }
  }, [asset, kind, style, timeframe, snapshots[asset]?.candles[timeframe]?.at(-1)?.time, lastBacktest, setLastBacktest, settings])

  useEffect(() => {
    const other: AssetId = asset === 'BTC' ? 'GOLD' : 'BTC'
    const snap = snapshots[other]
    if (!snap?.lastPrice || backtests[other]) return
    let cancelled = false
    const tf = timeframe
    const start = () => {
    void fetchHistoricalKlines(SYMBOLS[other][kind === 'perp' ? 'perp' : 'spot'], tf, kind, 900, other)
      .then((hist) => {
        if (cancelled) return
        const result = runBacktest({
          candles: hist.candles,
          asset: other,
          style,
          timeframe: tf,
          settings,
          source: `${hist.host} ${SYMBOLS[other].spot} ${tf}`,
          fundingRate: snap.funding?.lastFundingRate ?? 0,
        })
        setBacktests((prev) => ({ ...prev, [other]: result }))
      })
      .catch(() => undefined)
    }
    const idle = typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(start, { timeout: 2500 }) : window.setTimeout(start, 800)
    return () => {
      cancelled = true
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle as number)
      else window.clearTimeout(idle as number)
    }
  }, [asset, kind, style, timeframe, snapshots.BTC?.lastPrice ? 1 : 0, snapshots.GOLD?.lastPrice ? 1 : 0, backtests, settings])

  return (
    <div className="flex min-h-[calc(100dvh-48px)] flex-col lg:h-[calc(100vh-48px)] lg:overflow-hidden">
      <div className="flex h-9 items-center gap-1 overflow-x-auto border-b border-white/8 px-2">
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
        <span className="ml-auto shrink-0 border border-white/10 px-1.5 py-0.5 text-[10px] text-cyan-200 lg:hidden">{snap?.sourceLabel ?? '…'}</span>
        <button className="shrink-0 px-1.5 text-[10px] text-muted lg:hidden" onClick={() => void refreshMarkets()}>
          Refresh
        </button>
        {asset === 'GOLD' && snap?.goldSpot ? (
          <span className="num ml-auto hidden shrink-0 font-mono text-[11px] text-muted lg:inline">XAU {snap.goldSpot.price.toFixed(2)}</span>
        ) : null}
      </div>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_240px_340px]">
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="h-[54vh] min-h-[320px] lg:h-[68%] lg:min-h-0">
            {candles.length ? <CandleChart candles={candles} signal={signal} show={show} asset={asset} /> : <div className="flex h-[45vh] items-center justify-center text-sm text-muted">Fetching live candles…</div>}
          </div>
          <div className="hidden min-h-0 lg:block lg:h-[32%] lg:overflow-auto">
            <PerformanceBlock setups={setups} onLoad={setAsset} backtests={backtests} />
          </div>
        </div>
        <div className="hidden min-h-0 lg:block">
          <BookTape />
        </div>
        <div className="hidden min-h-0 w-[340px] lg:flex lg:flex-col">
          <TradeSetupCard />
        </div>
      </div>

      <button className="flex h-8 items-center justify-between border-t border-[#1B232D] bg-[#0C1015] px-3 text-[11px] lg:hidden" onClick={() => setMobileTab('Setup')}>
        <span>{signal ? `${signal.watchSide} · ${frozenSetups[asset]?.state ?? 'FORMING'} · ${frozenSetups[asset]?.rulesMet ?? 0}/6 gates` : 'Waiting for setup'}</span>
        <span className="text-[#5CE1E6]">Setup</span>
      </button>
      <div className="pb-4 lg:hidden">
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
          {mobileTab === 'Setup' && <TradeSetupCard />}
          {mobileTab === 'Trades & P&L' && (
            <PerformanceBlock setups={setups} onLoad={setAsset} backtests={backtests} />
          )}
          {mobileTab === 'Book & Tape' && (
            <div className="h-[42vh]">
              <BookTape />
            </div>
          )}
          {mobileTab === 'AI Council' && (
            <div className="p-3">
              <Suspense fallback={<div className="text-sm text-muted">Loading council…</div>}>
                <BrainsView />
              </Suspense>
            </div>
          )}
        </div>
      </div>
    </div>
  )
})
