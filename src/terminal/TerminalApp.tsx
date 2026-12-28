import { useEffect, useMemo, useRef, useState } from 'react'
import type { Sym } from '../core/events'
import { classifyRegime } from '../core/regime'
import { buildLevels, estimatedLiquidationLadder } from '../core/levels'
import { evaluateGates, type GateResult } from '../core/gates'
import { runCouncil } from '../core/council'
import { govern, liquidationPrice } from '../core/governor'
import { buildSetup, refreshLockedSetup, type SetupRecord } from '../core/setup'
import {
  closePaper,
  loadBook,
  markBook,
  moveStopToBe,
  openPaper,
  periodPnl,
  saveBook,
  unrealized,
  type PaperBook,
} from '../core/paper'
import type { WalkForwardResult } from '../core/walkforward'
import { enrichHistory, loadTickerStrip, loadVenue, type TickerQuote, type Timeframe, type VenueSnapshot } from '../venues/fetch'
import { readCache, writeCache } from '../venues/cache'
import { applyCandle, applyTrade, startStreams } from '../venues/stream'
import { ChartPane, type OverlayFlags } from './ChartPane'

const SYMS: Sym[] = ['BTC', 'ETH', 'SOL', 'XAU']
const TFS: { id: Timeframe; label: string }[] = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
]
const DOCK = ['Positions', 'Setups', 'Backtest', 'History', 'Performance', 'Kill Switch'] as const

interface Settings {
  riskPct: number
  maxLev: number
  dailyLock: number
  alerts: boolean
  gateway: string
}

const DEFAULT_SETTINGS: Settings = { riskPct: 0.5, maxLev: 50, dailyLock: -2, alerts: true, gateway: '' }

function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem('jimmy.settings') || '{}') as Partial<Settings>) }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export default function TerminalApp() {
  const [sym, setSym] = useState<Sym>('BTC')
  const [tf, setTf] = useState<Timeframe>('15m')
  const [snap, setSnap] = useState<VenueSnapshot | null>(() => readCache('BTC', '15m'))
  const [quotes, setQuotes] = useState<TickerQuote[]>([])
  const [scanner, setScanner] = useState<SetupRecord[]>([])
  const [error, setError] = useState('')
  const [setup, setSetup] = useState<SetupRecord | null>(null)
  const [dock, setDock] = useState<(typeof DOCK)[number]>('Setups')
  const [mobileTab, setMobileTab] = useState<'Setup' | 'Scanner' | 'Book' | 'Positions' | 'Backtest' | 'Kill'>('Setup')
  const [wf, setWf] = useState<WalkForwardResult | null>(null)
  const [book, setBook] = useState<PaperBook>(() => loadBook())
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [gatewayHealth, setGatewayHealth] = useState('Not checked')
  const [overlays, setOverlays] = useState<OverlayFlags>({ poc: true, fvg: true, ob: true, setup: true, liq: true })
  const [showSub, setShowSub] = useState(() => window.innerWidth >= 768)
  const [layersOpen, setLayersOpen] = useState(false)
  const [chartExpanded, setChartExpanded] = useState(false)
  const [setupEpoch, setSetupEpoch] = useState(0)
  const lockRef = useRef<{ key: string; setup: SetupRecord } | null>(null)
  const [holdPct, setHoldPct] = useState(0)
  const holdRef = useRef<number | null>(null)
  const holdStart = useRef(0)
  const snapRef = useRef<VenueSnapshot | null>(snap)
  snapRef.current = snap

  const persist = (next: PaperBook) => {
    setBook(next)
    saveBook(next)
  }

  useEffect(() => {
    const cached = readCache(sym, tf)
    if (cached) setSnap(cached)
    let dead = false
    let worker: Worker | null = null
    let fallbackTimer = 0
    const apply = (snapshot: VenueSnapshot) => {
      if (dead || snapshot.sym !== sym || snapshot.tf !== tf) return
      setSnap(snapshot)
      writeCache(snapshot, tf)
      setError('')
    }
    const mainLoad = () => {
      void loadVenue(sym, tf)
        .then(async (snapshot) => {
          apply(snapshot)
          apply(await enrichHistory(snapshot))
        })
        .catch((err: unknown) => {
          if (!dead && !snapRef.current?.candles.length) setError(err instanceof Error ? err.message : 'feed error')
        })
    }
    try {
      worker = new Worker(new URL('../workers/market.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (ev: MessageEvent<{ type: string; snapshot?: VenueSnapshot; message?: string }>) => {
        if (ev.data.type === 'snapshot' && ev.data.snapshot) apply(ev.data.snapshot)
        if (ev.data.type === 'error') mainLoad()
      }
      worker.onerror = () => mainLoad()
      worker.postMessage({ type: 'start', sym, tf })
      fallbackTimer = window.setTimeout(() => {
        if (!snapRef.current?.candles.length) mainLoad()
      }, 2500)
    } catch {
      mainLoad()
    }
    const poll = window.setInterval(() => {
      if (worker) worker.postMessage({ type: 'start', sym, tf })
      else mainLoad()
    }, 8000)
    return () => {
      dead = true
      worker?.terminate()
      window.clearTimeout(fallbackTimer)
      window.clearInterval(poll)
    }
  }, [sym, tf])

  useEffect(() => {
    return startStreams(sym, tf, {
      onTrade: (trade) => {
        setSnap((prev) => (prev && prev.sym === sym ? applyTrade(prev, trade) : prev))
      },
      onCandle: (candle) => {
        setSnap((prev) => (prev && prev.sym === sym ? applyCandle(prev, candle) : prev))
      },
      onBook: (bids, asks) => {
        setSnap((prev) => (prev && prev.sym === sym ? { ...prev, bids, asks, ts: Date.now() } : prev))
      },
      onLiquidation: (row) => {
        setSnap((prev) => (prev && prev.sym === sym ? { ...prev, liquidations: [row, ...prev.liquidations].slice(0, 12) } : prev))
      },
    })
  }, [sym, tf])

  useEffect(() => {
    const pull = () => {
      void loadTickerStrip().then(setQuotes)
    }
    pull()
    const id = window.setInterval(pull, 10000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    let dead = false
    const scan = async () => {
      for (const id of SYMS) {
        if (id === sym) continue
        try {
          const snapshot = await loadVenue(id, tf)
          if (dead || snapshot.candles.length < 40) continue
          const levels = buildLevels(snapshot.candles)
          const side: 'LONG' | 'SHORT' = snapshot.last >= levels.profile.poc ? 'LONG' : 'SHORT'
          const spread = snapshot.asks[0] && snapshot.bids[0] ? snapshot.asks[0].price - snapshot.bids[0].price : snapshot.last * 0.0002
          const regime = classifyRegime({
            candles: snapshot.candles.length >= 60 ? snapshot.candles : padCandles(snapshot.candles),
            spread,
            medianSpread: spread,
            depthUsd: [...snapshot.bids, ...snapshot.asks].reduce((s, l) => s + l.price * l.qty, 0),
            venueMids: [snapshot.last],
            staleVenues: 0,
            sym: id,
          })
          const governor = govern({
            equity: book.equity,
            entry: snapshot.last,
            stop: side === 'LONG' ? snapshot.last * 0.996 : snapshot.last * 1.004,
            side,
            requestedLeverage: Math.min(12, settings.maxLev),
            maxLeverage: settings.maxLev,
            riskPctOverride: settings.riskPct,
            regime: regime.name,
            openRiskPct: 0,
            correlatedSameDirection: false,
            dayPnlPct: 0,
            weekPnlPct: 0,
            peakDrawdownPct: 0,
            lossStreak: 0,
            paperOnly: book.locked,
            dailyLockPct: settings.dailyLock,
          })
          const built = buildSetup({
            sym: id,
            candles: snapshot.candles,
            side,
            spread,
            feeBps: 4,
            slipBps: 2,
            funding: snapshot.funding,
            similarCount: wf?.trades ?? 0,
            gates: evaluateGates({
              candles: snapshot.candles,
              side,
              fundingHist: [snapshot.funding],
              oiHist: [snapshot.oi],
              cvdByVenue: snapshot.cvdByVenue,
              breakoutVenues: 2,
              sweepReclaimedBars: null,
              tp1: side === 'LONG' ? snapshot.last * 1.004 : snapshot.last * 0.996,
              magnets: levels.magnets.map((m) => m.price),
            }),
            governor,
            regime: regime.name,
          })
          if (built && !dead) setScanner((rows) => [built, ...rows.filter((r) => r.sym !== built.sym)].slice(0, 8))
        } catch {
          /* scanner stays on last good row */
        }
      }
    }
    void scan()
    const id = window.setInterval(() => void scan(), 20000)
    return () => {
      dead = true
      window.clearInterval(id)
    }
  }, [sym, tf, book.equity, book.locked, settings, wf?.trades])

  useEffect(() => {
    if (!snap?.candles.length) return
    let worker: Worker | null = null
    try {
      worker = new Worker(new URL('../workers/backtest.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (ev: MessageEvent<{ result?: WalkForwardResult }>) => {
        if (ev.data.result) setWf(ev.data.result)
      }
      worker.onerror = () => {
        void import('../core/walkforward').then((m) => setWf(m.walkForward(snap.candles)))
      }
      worker.postMessage({ candles: snap.candles })
    } catch {
      void import('../core/walkforward').then((m) => setWf(m.walkForward(snap.candles)))
    }
    return () => worker?.terminate()
  }, [snap?.candles, dock])

  const derived = useMemo(() => {
    if (!snap || snap.candles.length < 40) return null
    const spread = snap.asks[0] && snap.bids[0] ? snap.asks[0].price - snap.bids[0].price : snap.last * 0.0002
    const regime = classifyRegime({
      candles: snap.candles.length >= 60 ? snap.candles : padCandles(snap.candles),
      spread,
      medianSpread: spread,
      depthUsd: [...snap.bids, ...snap.asks].reduce((s, l) => s + l.price * l.qty, 0),
      venueMids: [snap.last],
      staleVenues: Date.now() - snap.ts > 15000 ? 2 : 0,
      sym,
    })
    const levels = buildLevels(snap.candles)
    const side: 'LONG' | 'SHORT' = snap.last >= levels.profile.poc ? 'LONG' : 'SHORT'
    const riskGuess = Math.abs(snap.last - levels.profile.val) || snap.last * 0.004
    const tp1 = side === 'LONG' ? snap.last + riskGuess * 1.2 : snap.last - riskGuess * 1.2
    const gates = evaluateGates({
      candles: snap.candles,
      side,
      fundingHist: snap.fundingHist.length ? snap.fundingHist.map((p) => p.value) : [snap.funding],
      oiHist: snap.oiHist.length ? snap.oiHist.map((p) => p.value) : [snap.oi],
      cvdByVenue: snap.cvdByVenue,
      breakoutVenues: Object.keys(snap.cvdByVenue).length,
      sweepReclaimedBars: null,
      tp1,
      magnets: levels.magnets.map((m) => m.price),
    })
    const spreadBps = snap.last ? (spread / snap.last) * 10000 : 0
    if (spreadBps > 12) {
      gates.push({ id: 'spread-blowout', status: 'block', value: spreadBps, threshold: 12, reason: 'Illiquid spread blowout.' })
    }
    const council = runCouncil({
      candles: snap.candles,
      htf: snap.candles,
      booksHealthy: snap.bids.length && snap.asks.length ? 2 : 0,
      cvd: snap.cvd,
      imbalance: bookImbalance(snap),
      funding: snap.funding,
      oiChange: snap.oiHist.length > 1 ? snap.oiHist.at(-1)!.value - snap.oiHist[0]!.value : 0,
      regime,
      spread,
    })
    return { regime, levels, side, gates, council, spread, spreadBps }
  }, [snap, sym])

  useEffect(() => {
    if (!snap || !derived) return
    const dayPnlPct = book.startEquity ? (periodPnl(book.history, 86400000) / book.startEquity) * 100 : 0
    const weekPnlPct = book.startEquity ? (periodPnl(book.history, 7 * 86400000) / book.startEquity) * 100 : 0
    const stopGuess = derived.side === 'LONG' ? snap.last * 0.996 : snap.last * 1.004
    const governor = govern({
      equity: book.equity,
      entry: snap.last,
      stop: stopGuess,
      side: derived.side,
      requestedLeverage: Math.min(12, settings.maxLev),
      maxLeverage: settings.maxLev,
      riskPctOverride: settings.riskPct,
      regime: derived.regime.name,
      openRiskPct: book.positions.reduce((s, p) => s + (p.riskUsd / Math.max(book.equity, 1)) * 100, 0),
      correlatedSameDirection: book.positions.some((p) => p.side === derived.side),
      dayPnlPct,
      weekPnlPct,
      peakDrawdownPct: 0,
      lossStreak: 0,
      paperOnly: book.locked,
      dailyLockPct: settings.dailyLock,
    })
    const lockKey = `${sym}:${tf}:${setupEpoch}`
    const locked = lockRef.current
    if (locked && locked.key === lockKey && !['INVALIDATED', 'CLOSED', 'EXPIRED'].includes(locked.setup.state)) {
      const refreshed = refreshLockedSetup(locked.setup, snap.last, derived.levels.atr, governor, Date.now(), { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000 }[tf])
      if (!['INVALIDATED', 'CLOSED', 'EXPIRED'].includes(refreshed.state)) {
        lockRef.current = { key: lockKey, setup: refreshed }
        setSetup(refreshed)
        setScanner((rows) => [refreshed, ...rows.filter((r) => r.sym !== refreshed.sym)].slice(0, 8))
        return
      }
    }
    const built = buildSetup({
      sym,
      candles: snap.candles,
      side: derived.side,
      spread: derived.spread,
      feeBps: 4,
      slipBps: 2,
      funding: snap.funding,
      similarCount: wf?.trades ?? 0,
      gates: derived.gates,
      governor,
      regime: derived.regime.name,
    })
    if (built) {
      lockRef.current = { key: lockKey, setup: built }
      setSetup(built)
      setScanner((rows) => [built, ...rows.filter((r) => r.sym !== built.sym)].slice(0, 8))
    }
  }, [snap, derived, sym, tf, setupEpoch, wf?.trades, book, settings])

  useEffect(() => {
    if (!snap) return
    setBook((prev) => {
      const next = markBook(prev, { [snap.sym]: snap.last }, setup?.regime ?? '')
      if (next !== prev) saveBook(next)
      return next
    })
  }, [snap?.last, snap?.sym, setup?.regime])

  const marks = useMemo(() => {
    const map: Partial<Record<Sym, number>> = {}
    for (const q of quotes) map[q.sym] = q.last
    if (snap) map[snap.sym] = snap.last
    return map
  }, [quotes, snap])

  const openPnl = book.positions.reduce((s, p) => s + unrealized(p, marks[p.sym] ?? p.entry), 0)
  const equity = book.equity + openPnl
  const ladder = snap ? estimatedLiquidationLadder(snap.last, snap.candles.slice(-3).map((c) => c.close)) : []
  const liqPrices = ladder.flatMap((r) => [r.longLiq, r.shortLiq])
  const cvdSeries = useMemo(() => {
    if (!snap) return []
    let run = 0
    return snap.candles.map((_, i) => {
      const t = snap.trades[Math.min(snap.trades.length - 1, i)]
      if (t) run += t.side === 'buy' ? t.qty : -t.qty
      return run
    })
  }, [snap])

  const executable = Boolean(setup && setup.status === 'ARMED' && setup.governor && setup.governor.action !== 'VETO' && !book.locked && setup.governor.qty > 0)

  const executePaper = () => {
    if (!setup || !snap || !executable || !setup.governor) return
    persist(
      openPaper(book, {
        id: `${setup.id}_${Date.now()}`,
        sym: setup.sym,
        side: setup.side,
        entry: snap.last,
        qty: setup.governor.qty,
        leverage: setup.governor.leverage,
        sl: setup.sl,
        tps: setup.tps,
        openedAt: Date.now(),
        riskUsd: setup.governor.maxLossUsd,
      }),
    )
    setDock('Positions')
    setMobileTab('Positions')
  }

  const startHold = (kind: 'order' | 'kill') => {
    holdStart.current = Date.now()
    const tick = () => {
      const pct = Math.min(100, ((Date.now() - holdStart.current) / 800) * 100)
      setHoldPct(pct)
      if (pct >= 100) {
        if (kind === 'kill') {
          let next = book
          for (const pos of book.positions) next = closePaper(next, pos.id, marks[pos.sym] ?? pos.entry, 'KILL', setup?.regime ?? '')
          persist({ ...next, locked: true })
        } else executePaper()
        setHoldPct(0)
        holdRef.current = null
        return
      }
      holdRef.current = window.requestAnimationFrame(tick)
    }
    holdRef.current = window.requestAnimationFrame(tick)
  }
  const cancelHold = () => {
    if (holdRef.current) cancelAnimationFrame(holdRef.current)
    holdRef.current = null
    setHoldPct(0)
  }

  const runBacktest = () => {
    if (!snap?.candles.length) return
    void import('../core/walkforward').then((m) => setWf(m.walkForward(snap.candles, Date.now() % 1000)))
  }

  return (
    <div className="min-h-dvh w-full min-w-0 max-w-[100vw] overflow-x-hidden bg-[#0D1014] pb-[88px] text-[#E6E8EA] lg:pb-0">
      <header className="border-b border-[#232A33] bg-[#13171D]" data-terminal-header="1">
        <div className="flex h-9 items-center gap-1 px-2">
          <div className="no-scrollbar flex min-w-0 flex-1 items-center justify-between gap-0 overflow-x-auto">
          {SYMS.map((id) => {
            const q = quotes.find((row) => row.sym === id)
            const last = id === sym && snap ? snap.last : q?.last
            const chg = id === sym && snap ? snap.changePct : q?.changePct
            return (
              <button key={id} className={`num h-7 min-w-0 shrink px-1 text-[10px] ${sym === id ? 'text-[#2EE6A6]' : 'text-[#9AA3AB]'}`} onClick={() => setSym(id)}>
                {id} {last ? last.toFixed(id === 'XAU' ? 0 : 0) : '—'}
                <span className={(chg ?? 0) >= 0 ? 'text-[#2EE6A6]' : 'text-[#FF5A5F]'}>{chg == null ? '' : ` ${chg.toFixed(1)}%`}</span>
              </button>
            )
          })}
          </div>
          <button className="h-7 w-7 shrink-0 text-[14px] text-[#9AA3AB]" aria-label="Settings" onClick={() => setSettingsOpen(true)}>
            ⚙
          </button>
        </div>
        <div className="relative flex h-9 items-center gap-1 overflow-x-auto border-t border-[#232A33] px-2">
          {TFS.map((item) => (
            <button key={item.id} className={`h-7 shrink-0 px-2 text-[11px] ${tf === item.id ? 'text-[#2EE6A6]' : 'text-[#9AA3AB]'}`} onClick={() => setTf(item.id)}>
              {item.label}
            </button>
          ))}
          <button className={`h-7 shrink-0 border px-2 text-[11px] ${layersOpen ? 'border-[#2EE6A6] text-[#2EE6A6]' : 'border-[#232A33] text-[#9AA3AB]'}`} onClick={() => setLayersOpen((v) => !v)}>
            Layers
          </button>
          <button className={`h-7 shrink-0 border px-2 text-[11px] ${showSub ? 'border-[#2EE6A6] text-[#2EE6A6]' : 'border-[#232A33] text-[#9AA3AB]'}`} onClick={() => setShowSub((v) => !v)}>
            Sub
          </button>
          <span className={`num ml-auto shrink-0 text-[11px] ${openPnl >= 0 ? 'text-[#2EE6A6]' : 'text-[#FF5A5F]'}`}>uPnL {openPnl.toFixed(2)}</span>
          <span className="num hidden shrink-0 text-[11px] text-[#9AA3AB] lg:inline">Eq ${equity.toFixed(0)} · BIN {snap?.latencyMs ?? '—'}ms</span>
        </div>
        {layersOpen ? (
          <div className="flex flex-wrap gap-1 border-t border-[#232A33] px-2 py-1">
            {([
              ['poc', 'POC/VA'],
              ['fvg', 'FVG'],
              ['ob', 'OB'],
              ['setup', 'Setup'],
              ['liq', 'Liq'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                className={`h-7 border px-2 text-[11px] ${overlays[key] ? 'border-[#2EE6A6] text-[#2EE6A6]' : 'border-[#232A33] text-[#9AA3AB]'}`}
                onClick={() => setOverlays((prev) => ({ ...prev, [key]: !prev[key] }))}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </header>
      {error ? <div className="border-b border-[#232A33] px-2 py-1 text-[12px] text-[#F5B041]">{error}</div> : null}

      <div className="grid min-w-0 lg:grid-cols-[minmax(0,1fr)_280px_340px]">
        <div className={`relative min-w-0 max-w-full overflow-hidden border-b border-[#232A33] ${chartExpanded ? 'fixed inset-x-0 top-[72px] z-20 h-[82dvh] bg-[#0D1014]' : 'h-[54dvh] min-h-[390px]'} lg:static lg:h-[calc(100dvh-92px-220px)] lg:min-h-0`}>
          {snap?.candles.length ? (
            <ChartPane
              chartKey={`${sym}:${tf}`}
              showSubPanes={showSub}
              expanded={chartExpanded}
              onExpand={() => setChartExpanded((v) => !v)}
              candles={snap.candles}
              setup={setup}
              profile={derived?.levels.profile ?? null}
              gaps={derived?.levels.gaps ?? []}
              blocks={derived?.levels.blocks ?? []}
              swings={derived?.levels.swings ?? []}
              liqPrices={liqPrices}
              cvd={cvdSeries}
              oi={snap.oiHist.length ? snap.oiHist : snap.candles.map((c) => ({ time: c.time, value: snap.oi }))}
              funding={snap.fundingHist.length ? snap.fundingHist : [{ time: snap.candles.at(-1)!.time, value: snap.funding }]}
              overlays={overlays}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-[13px] text-[#9AA3AB]">Loading {sym}…</div>
          )}
        </div>
        <div className="no-scrollbar sticky top-0 z-10 flex gap-1 overflow-x-auto border-b border-[#232A33] bg-[#13171D] px-1 py-1 lg:hidden" data-mobile-tabs="1">
          {(['Setup', 'Scanner', 'Book', 'Positions', 'Backtest', 'Kill'] as const).map((tab) => (
            <button
              key={tab}
              className={`h-8 shrink-0 px-2 text-[11px] ${mobileTab === tab ? 'text-[#2EE6A6]' : 'text-[#9AA3AB]'}`}
              onClick={() => {
                setMobileTab(tab)
                if (tab === 'Scanner') setDock('Setups')
                if (tab === 'Positions') setDock('Positions')
                if (tab === 'Backtest') setDock('Backtest')
                if (tab === 'Kill') setDock('Kill Switch')
              }}
            >
              {tab}
            </button>
          ))}
        </div>

        <aside className={`min-w-0 border-b border-[#232A33] bg-[#13171D] pb-24 lg:block lg:h-[calc(100dvh-92px-220px)] lg:overflow-auto lg:pb-0 ${mobileTab === 'Book' ? 'block' : 'hidden lg:block'}`}>
          <BookTapeLadder snap={snap} ladder={ladder} />
        </aside>

        <aside className={`min-w-0 border-b border-[#232A33] bg-[#13171D] p-2 pb-24 lg:block lg:h-[calc(100dvh-92px-220px)] lg:overflow-auto lg:pb-2 ${mobileTab === 'Setup' ? 'block' : 'hidden lg:block'}`}>
          <SetupPanel setup={setup} snap={snap} derived={derived} wf={wf} executable={executable} holdPct={holdPct} onHold={() => startHold('order')} onCancel={cancelHold} onClickTrade={executePaper} onRefresh={() => setSetupEpoch((n) => n + 1)} />
        </aside>
      </div>

      <div className="hidden lg:block">
        <Dock
          dock={dock}
          setDock={setDock}
          book={book}
          marks={marks}
          scanner={scanner}
          wf={wf}
          settings={settings}
          onSelect={(id) => setSym(id)}
          onClose={(id) => persist(closePaper(book, id, marks[book.positions.find((p) => p.id === id)?.sym ?? sym] ?? 0, 'MANUAL', setup?.regime ?? ''))}
          onBe={(id) => persist(moveStopToBe(book, id))}
          onRun={runBacktest}
          onKill={() => startHold('kill')}
          onCancel={cancelHold}
          onUnlock={() => persist({ ...book, locked: false })}
          holdPct={holdPct}
        />
      </div>

      <div className="lg:hidden">
        {mobileTab === 'Scanner' || mobileTab === 'Positions' || mobileTab === 'Backtest' || mobileTab === 'Kill' ? (
          <Dock
            dock={mobileTab === 'Scanner' ? 'Setups' : mobileTab === 'Kill' ? 'Kill Switch' : mobileTab}
            setDock={(tab) => setMobileTab(tab === 'Setups' ? 'Scanner' : tab === 'Kill Switch' ? 'Kill' : tab === 'History' || tab === 'Performance' ? 'Positions' : tab)}
            book={book}
            marks={marks}
            scanner={scanner}
            wf={wf}
            settings={settings}
            onSelect={(id) => setSym(id)}
            onClose={(id) => persist(closePaper(book, id, marks[book.positions.find((p) => p.id === id)?.sym ?? sym] ?? 0, 'MANUAL', setup?.regime ?? ''))}
            onBe={(id) => persist(moveStopToBe(book, id))}
            onRun={runBacktest}
            onKill={() => startHold('kill')}
            onCancel={cancelHold}
            onUnlock={() => persist({ ...book, locked: false })}
            holdPct={holdPct}
          />
        ) : null}
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-20 flex h-12 items-center border-t border-[#232A33] bg-[#0D1014] px-2 lg:hidden">
        <span className="text-[12px] text-[#9AA3AB]">
          {sym} · {setup?.status ?? '—'}
        </span>
        <button className="ml-auto h-11 border border-[#FF5A5F] px-3 text-[12px] text-[#FF5A5F]" onMouseDown={() => startHold('kill')} onMouseUp={cancelHold} onTouchStart={() => startHold('kill')} onTouchEnd={cancelHold}>
          STOP ALL
        </button>
      </nav>

      {settingsOpen ? (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/60 p-3">
          <div className="w-full max-w-md border border-[#232A33] bg-[#13171D] p-3 text-[12px]">
            <div className="mb-2 text-[13px]">Settings</div>
            <label className="mb-2 block">
              Risk / trade %
              <input className="num mt-1 h-8 w-full border border-[#232A33] bg-[#0D1014] px-2" type="number" step="0.1" value={settings.riskPct} onChange={(e) => setSettings({ ...settings, riskPct: Number(e.target.value) })} />
            </label>
            <label className="mb-2 block">
              Max leverage ceiling
              <input className="num mt-1 h-8 w-full border border-[#232A33] bg-[#0D1014] px-2" type="number" value={settings.maxLev} onChange={(e) => setSettings({ ...settings, maxLev: Math.min(50, Number(e.target.value)) })} />
            </label>
            <label className="mb-2 block">
              Daily loss lock %
              <input className="num mt-1 h-8 w-full border border-[#232A33] bg-[#0D1014] px-2" type="number" value={settings.dailyLock} onChange={(e) => setSettings({ ...settings, dailyLock: Number(e.target.value) })} />
            </label>
            <label className="mb-2 flex items-center gap-2">
              <input type="checkbox" checked={settings.alerts} onChange={(e) => setSettings({ ...settings, alerts: e.target.checked })} />
              Alerts
            </label>
            <label className="mb-2 block">
              Binance API gateway URL
              <input className="mt-1 h-8 w-full border border-[#232A33] bg-[#0D1014] px-2" value={settings.gateway} onChange={(e) => setSettings({ ...settings, gateway: e.target.value })} />
            </label>
            <p className="mb-2 text-[11px] text-[#9AA3AB]">Live API keys stay in server/gateway/.env and never in browser storage.</p>
            <div className="mb-2 text-[11px] text-[#F5B041]">Gateway health: {gatewayHealth}</div>
            <div className="flex flex-wrap gap-2">
              <button
                className="h-8 border border-[#232A33] px-2"
                onClick={() => {
                  localStorage.setItem('jimmy.settings', JSON.stringify(settings))
                  setSettingsOpen(false)
                }}
              >
                Save
              </button>
              <button
                className="h-8 border border-[#232A33] px-2"
                onClick={() => {
                  persist({ equity: 10000, startEquity: 10000, positions: [], history: [], locked: false })
                }}
              >
                Reset paper equity
              </button>
              <button
                className="h-8 border border-[#232A33] px-2"
                onClick={() => {
                  if (!settings.gateway) {
                    setGatewayHealth('No gateway URL')
                    return
                  }
                  void fetch(`${settings.gateway.replace(/\/$/, '')}/health`)
                    .then((r) => setGatewayHealth(r.ok ? 'Healthy' : `HTTP ${r.status}`))
                    .catch(() => setGatewayHealth('Unreachable'))
                }}
              >
                Health check
              </button>
              <button className="h-8 border border-[#232A33] px-2" onClick={() => setSettingsOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function padCandles(candles: VenueSnapshot['candles']) {
  if (candles.length >= 60) return candles
  const first = candles[0]
  if (!first) return candles
  const pad = Array.from({ length: 60 - candles.length }, (_, i) => ({ ...first, time: first.time - (60 - candles.length - i) * 60000 }))
  return [...pad, ...candles]
}

function bookImbalance(snap: VenueSnapshot): number {
  const bid = snap.bids.reduce((s, l) => s + l.qty, 0)
  const ask = snap.asks.reduce((s, l) => s + l.qty, 0)
  return bid + ask ? (bid - ask) / (bid + ask) : 0
}

function SetupPanel({
  setup,
  snap,
  derived,
  wf,
  executable,
  holdPct,
  onHold,
  onCancel,
  onClickTrade,
  onRefresh,
}: {
  setup: SetupRecord | null
  snap: VenueSnapshot | null
  derived: { regime: { name: string }; council: ReturnType<typeof runCouncil>; gates: GateResult[] } | null
  wf: WalkForwardResult | null
  executable: boolean
  holdPct: number
  onHold: () => void
  onCancel: () => void
  onClickTrade: () => void
  onRefresh: () => void
}) {
  const liq = setup && setup.governor ? liquidationPrice(setup.entry, setup.governor.leverage, setup.side) : null
  return (
    <div>
      <div className="flex items-center justify-between text-[11px] tracking-[0.08em] text-[#9AA3AB]">
        <span className={setup?.status === 'ARMED' ? 'text-[#2EE6A6]' : setup?.status === 'VETO' ? 'text-[#FF5A5F]' : 'text-[#F5B041]'}>
          {setup?.side ?? '—'} · {setup?.status ?? 'WATCH'}
        </span>
        <span className="flex items-center gap-2">
          <button className="border border-[#232A33] px-1 text-[#9AA3AB]" onClick={onRefresh}>Refresh</button>
          <span className="border border-[#232A33] px-1 text-[#F5B041]">{setup?.regime ?? derived?.regime.name ?? '—'}</span>
        </span>
      </div>
      <div className="num mt-1 text-[24px]">{snap ? snap.last.toFixed(2) : '—'}</div>
      {setup ? <RrLadder setup={setup} last={snap?.last ?? setup.entry} liq={liq} /> : <p className="mt-2 text-[12px] text-[#F5B041]">Building setup from live candles…</p>}
      <div className="mt-2">
        {derived?.council.map((agent) => (
          <div key={agent.agent} className="border-t border-[#232A33] py-1 text-[12px]">
            <div className="flex justify-between">
              <span>{agent.agent === 'Regime & Volatility' ? 'Regime & Vol' : agent.agent}</span>
              <span className="num">{agent.abstain ? 'abstain' : agent.stance.toFixed(2)}</span>
            </div>
            <div className="mt-1 h-1 bg-[#232A33]">
              <div className="h-1 bg-[#2EE6A6]" style={{ width: `${((agent.stance + 1) / 2) * 100}%` }} />
            </div>
            <div className="num text-[11px] text-[#9AA3AB]">
              {agent.evidence[0]?.featureId} {agent.evidence[0]?.value.toFixed(3)} · {new Date(snap?.ts ?? Date.now()).toISOString().slice(11, 19)}
            </div>
            <div className="text-[11px] text-[#9AA3AB]">{agent.falsifier}</div>
          </div>
        ))}
      </div>
      <div className="num mt-2 text-[11px] text-[#9AA3AB]">
        Evidence n={wf?.trades ?? 0} · win {((wf?.winRate ?? 0) * 100).toFixed(0)}% · PF {(wf?.profitFactor ?? 0).toFixed(2)} · exp {(wf?.oosExpectancy ?? 0).toFixed(3)} · {wf?.label ?? 'pending'}
      </div>
      <div className="mt-2 text-[12px]">
        Governor {setup?.governor?.action ?? '—'} · {setup?.governor?.leverage ?? '—'}x · risk ${setup?.governor?.maxLossUsd.toFixed(0) ?? '—'} · qty {setup?.governor?.qty.toFixed(4) ?? '—'}
      </div>
      {setup?.caution ? <div className="mt-1 text-[11px] text-[#F5B041]">{setup.caution}</div> : null}
      {setup?.blockReason ? <div className="mt-1 text-[11px] text-[#FF5A5F]">{setup.blockReason}</div> : null}
      <button
        disabled={!executable}
        className={`relative mt-2 h-11 w-full overflow-hidden border text-[13px] ${executable ? 'border-[#2EE6A6] text-[#2EE6A6]' : 'cursor-not-allowed border-[#232A33] text-[#9AA3AB]'}`}
        onMouseDown={() => executable && onHold()}
        onMouseUp={onCancel}
        onMouseLeave={onCancel}
        onTouchStart={() => executable && onHold()}
        onTouchEnd={onCancel}
      >
        <span className="absolute inset-y-0 left-0 bg-[#2EE6A6]/20" style={{ width: `${holdPct}%` }} />
        <span className="relative">{executable ? `Hold to Execute Paper Trade · $${setup?.governor?.maxLossUsd.toFixed(0)} · ${setup?.governor?.leverage}x` : setup?.status === 'VETO' ? `VETO: ${setup.blockReason}` : 'Wait for executable setup'}</span>
      </button>
      <button disabled={!executable} className={`mt-1 h-8 w-full border text-[12px] ${executable ? 'border-[#232A33] text-[#E6E8EA]' : 'cursor-not-allowed border-[#232A33] text-[#9AA3AB]'}`} onClick={onClickTrade}>
        1-click paper trade
      </button>
    </div>
  )
}

function RrLadder({ setup, last, liq }: { setup: SetupRecord; last: number; liq: number | null }) {
  const risk = Math.abs(setup.entry - setup.sl) || 1
  const rows = [
    ['TP3 25%', setup.tps[2]],
    ['TP2 35%', setup.tps[1]],
    ['TP1 40%', setup.tps[0]],
    ['ENTRY', setup.entry],
    ['SL', setup.sl],
  ] as const
  const ordered = [...rows].sort((a, b) => b[1] - a[1])
  const prices = ordered.map(([, price]) => price)
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const span = max - min || 1
  const height = 176
  const tops = ordered.map(([, price]) => ((max - price) / span) * (height - 24))
  for (let i = 1; i < tops.length; i++) tops[i] = Math.max(tops[i]!, tops[i - 1]! + 24)
  const overflow = (tops.at(-1) ?? 0) + 24 - height
  if (overflow > 0) for (let i = 0; i < tops.length; i++) tops[i] = Math.max(0, tops[i]! - overflow)
  return (
    <div className="mt-2 border border-[#232A33]">
      <div className="relative h-44">
        {ordered.map(([label, price], i) => {
          const distPct = ((price - last) / last) * 100
          const rMult = ((price - setup.entry) / risk) * (setup.side === 'LONG' ? 1 : -1)
          return (
            <div key={label} className="num absolute right-0 left-0 flex h-6 min-w-0 items-center justify-between gap-2 px-2 text-xs tabular-nums" style={{ top: `${tops[i]}px` }}>
              <span className={`shrink-0 ${label === 'SL' ? 'text-[#FF5A5F]' : label === 'ENTRY' ? 'text-[#C5CDD4]' : 'text-[#2EE6A6]'}`}>{label}</span>
              <span className="min-w-0 truncate text-right">
                {price.toFixed(2)} · {distPct.toFixed(2)}% · {rMult.toFixed(2)}R
              </span>
            </div>
          )
        })}
      </div>
      <div className="num border-t border-[#232A33] px-2 py-1 text-[11px] text-[#9AA3AB]">
        Net R:R {setup.netRR.toFixed(2)} after fees, slippage, funding · Liq {liq?.toFixed(2) ?? '—'}
      </div>
    </div>
  )
}

function BookTapeLadder({ snap, ladder }: { snap: VenueSnapshot | null; ladder: ReturnType<typeof estimatedLiquidationLadder> }) {
  const maxQty = Math.max(1, ...(snap?.bids ?? []).map((l) => l.qty), ...(snap?.asks ?? []).map((l) => l.qty))
  const bid = snap?.bids[0]?.price
  const ask = snap?.asks[0]?.price
  const mid = bid && ask ? (bid + ask) / 2 : snap?.last
  const spreadBps = bid && ask && mid ? ((ask - bid) / mid) * 10000 : 0
  return (
    <div className="text-[12px]">
      <div className="flex h-6 items-center justify-between border-b border-[#232A33] px-2 text-[#9AA3AB]">
        <span>Book</span>
        <span className="num">
          mid {mid?.toFixed(2) ?? '—'} · {spreadBps.toFixed(1)} bps
        </span>
      </div>
      {(snap?.asks ?? []).slice(0, 8).reverse().map((l) => (
        <div key={`a${l.price}`} className="relative flex h-6 items-center justify-between px-2">
          <span className="absolute inset-y-0 right-0 bg-[#FF5A5F]/15" style={{ width: `${(l.qty / maxQty) * 100}%` }} />
          <span className="num relative text-[#FF5A5F]">{l.price.toFixed(2)}</span>
          <span className="num relative">{l.qty.toFixed(3)}</span>
        </div>
      ))}
      {(snap?.bids ?? []).slice(0, 8).map((l) => (
        <div key={`b${l.price}`} className="relative flex h-6 items-center justify-between px-2">
          <span className="absolute inset-y-0 right-0 bg-[#2EE6A6]/15" style={{ width: `${(l.qty / maxQty) * 100}%` }} />
          <span className="num relative text-[#2EE6A6]">{l.price.toFixed(2)}</span>
          <span className="num relative">{l.qty.toFixed(3)}</span>
        </div>
      ))}
      <div className="border-t border-[#232A33] px-2 py-1 text-[#9AA3AB]">Tape</div>
      {(snap?.trades ?? []).slice(0, 10).map((t) => (
        <div key={`${t.time}-${t.price}-${t.qty}`} className={`num flex h-6 items-center justify-between px-2 ${t.side === 'buy' ? 'text-[#2EE6A6]' : 'text-[#FF5A5F]'}`}>
          <span>
            {t.side === 'buy' ? '+' : '−'} {t.price.toFixed(2)}
          </span>
          <span className={t.qty > 1 ? 'bg-[#F5B041]/20 px-1' : ''}>{t.qty.toFixed(3)}</span>
        </div>
      ))}
      <div className="border-t border-[#232A33] px-2 py-1 text-[#F5B041]">Estimated liquidation ladder</div>
      {ladder.map((row) => (
        <div key={row.leverage} className="num flex h-6 items-center justify-between px-2 text-[11px]">
          <span>
            {row.leverage}x · {(row.weight * 100).toFixed(0)}%
          </span>
          <span>
            {row.longLiq.toFixed(1)} ({(((row.longLiq - (snap?.last ?? 0)) / (snap?.last || 1)) * 100).toFixed(2)}%) / {row.shortLiq.toFixed(1)} (
            {(((row.shortLiq - (snap?.last ?? 0)) / (snap?.last || 1)) * 100).toFixed(2)}%)
          </span>
        </div>
      ))}
    </div>
  )
}

function Dock({
  dock,
  setDock,
  book,
  marks,
  scanner,
  wf,
  settings,
  onSelect,
  onClose,
  onBe,
  onRun,
  onKill,
  onCancel,
  onUnlock,
  holdPct,
}: {
  dock: (typeof DOCK)[number]
  setDock: (d: (typeof DOCK)[number]) => void
  book: PaperBook
  marks: Partial<Record<Sym, number>>
  scanner: SetupRecord[]
  wf: WalkForwardResult | null
  settings: Settings
  onSelect: (sym: Sym) => void
  onClose: (id: string) => void
  onBe: (id: string) => void
  onRun: () => void
  onKill: () => void
  onCancel: () => void
  onUnlock: () => void
  holdPct: number
}) {
  const day = book.startEquity ? (periodPnl(book.history, 86400000) / book.startEquity) * 100 : 0
  const week = book.startEquity ? (periodPnl(book.history, 7 * 86400000) / book.startEquity) * 100 : 0
  const openRisk = book.positions.reduce((s, p) => s + (p.riskUsd / Math.max(book.equity, 1)) * 100, 0)
  return (
    <section className="border-t border-[#232A33] bg-[#13171D]">
      <div className="flex h-6 items-center gap-2 overflow-x-auto px-2 text-[11px]">
        {DOCK.map((tab) => (
          <button key={tab} className={dock === tab ? 'text-[#2EE6A6]' : 'text-[#9AA3AB]'} onClick={() => setDock(tab)}>
            {tab}
          </button>
        ))}
      </div>
      <div className="max-h-52 overflow-auto font-mono text-[11px]">
        {dock === 'Positions' && (
          <table className="w-full text-left">
            <thead className="text-[#9AA3AB]">
              <tr className="h-6">
                {['Symbol', 'Side', 'Qty', 'uPnL', 'SL', 'TP1', 'Liq', ''].map((h) => (
                  <th key={h} className="px-2 font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {book.positions.map((p) => {
                const mark = marks[p.sym] ?? p.entry
                const pnl = unrealized(p, mark)
                const liq = liquidationPrice(p.entry, p.leverage, p.side)
                return (
                  <tr key={p.id} className="h-6 border-t border-[#232A33]">
                    <td className="px-2">{p.sym}</td>
                    <td>{p.side}</td>
                    <td>{p.qty.toFixed(4)}</td>
                    <td className={pnl >= 0 ? 'text-[#2EE6A6]' : 'text-[#FF5A5F]'}>
                      {pnl.toFixed(2)} · {((pnl / Math.max(p.riskUsd, 1)) * 100).toFixed(0)}% · {(pnl / Math.max(p.riskUsd, 1)).toFixed(2)}R
                    </td>
                    <td>{(((p.sl - mark) / mark) * 100).toFixed(2)}%</td>
                    <td>{(((p.tps[0] - mark) / mark) * 100).toFixed(2)}%</td>
                    <td>{(((liq - mark) / mark) * 100).toFixed(2)}%</td>
                    <td className="px-2">
                      <button className="mr-2 text-[#F5B041]" onClick={() => onBe(p.id)}>
                        Move SL to BE
                      </button>
                      <button className="text-[#FF5A5F]" onClick={() => onClose(p.id)}>
                        Close
                      </button>
                    </td>
                  </tr>
                )
              })}
              {!book.positions.length && (
                <tr className="h-6">
                  <td className="px-2 text-[#9AA3AB]" colSpan={8}>
                    No open paper positions.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
        {dock === 'Setups' && (
          <div className="overflow-x-auto">
            <table className="min-w-[760px] w-full text-left">
              <thead className="text-[#9AA3AB]">
                <tr className="h-6">
                  {['Symbol', 'Regime', 'Dir', 'Entry', 'SL', 'TP1', 'Net R:R', 'Governor', 'Status'].map((h) => (
                    <th key={h} className="px-2 font-normal">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {scanner.map((row) => (
                  <tr key={row.id} className="h-6 cursor-pointer border-t border-[#232A33]" onClick={() => onSelect(row.sym)}>
                    <td className="px-2">{row.sym}</td>
                    <td>{row.regime}</td>
                    <td>{row.side}</td>
                    <td>{row.entry.toFixed(2)}</td>
                    <td>{row.sl.toFixed(2)}</td>
                    <td>{row.tps[0].toFixed(2)}</td>
                    <td>{row.netRR.toFixed(2)}</td>
                    <td>{row.governor?.action ?? '—'}</td>
                    <td className={row.status === 'VETO' ? 'text-[#FF5A5F]' : row.status === 'WATCH' ? 'text-[#F5B041]' : 'text-[#2EE6A6]'}>{row.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {dock === 'Backtest' && (
          <div className="px-2 py-1">
            <div className="flex h-6 items-center gap-3">
              <span>{wf?.stage ?? 'Research'}</span>
              <span>Win {((wf?.winRate ?? 0) * 100).toFixed(0)}%</span>
              <span>PF {(wf?.profitFactor ?? 0).toFixed(2)}</span>
              <span>Exp {(wf?.oosExpectancy ?? 0).toFixed(3)}R</span>
              <span>MaxDD {(wf?.maxDrawdown ?? 0).toFixed(2)}</span>
              <button className="border border-[#2EE6A6] px-2 text-[#2EE6A6]" onClick={onRun}>
                Run Walk-Forward
              </button>
            </div>
            <EquitySvg points={wf?.equity ?? []} />
          </div>
        )}
        {dock === 'History' && (
          <table className="w-full text-left">
            <thead className="text-[#9AA3AB]">
              <tr className="h-6">
                {['Time', 'Symbol', 'Entry', 'Exit', 'Lev', 'Fees', 'PnL', 'R', 'Reason'].map((h) => (
                  <th key={h} className="px-2 font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {book.history.map((t) => (
                <tr key={t.id} className="h-6 border-t border-[#232A33]">
                  <td className="px-2">{new Date(t.closedAt).toISOString().slice(11, 19)}</td>
                  <td>{t.sym}</td>
                  <td>{t.entry.toFixed(2)}</td>
                  <td>{t.exit.toFixed(2)}</td>
                  <td>{t.leverage}x</td>
                  <td>{t.fees.toFixed(2)}</td>
                  <td>{t.pnl.toFixed(2)}</td>
                  <td>{t.rMultiple.toFixed(2)}</td>
                  <td>{t.reason}</td>
                </tr>
              ))}
              {!book.history.length && (
                <tr className="h-6">
                  <td className="px-2 text-[#9AA3AB]" colSpan={9}>
                    No closed paper trades.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
        {dock === 'Performance' && (
          <div className="px-2 py-1">
            <div className="grid grid-cols-4 gap-2">
              {[
                ['Day', periodPnl(book.history, 86400000)],
                ['Week', periodPnl(book.history, 7 * 86400000)],
                ['Month', periodPnl(book.history, 30 * 86400000)],
                ['All', periodPnl(book.history, null)],
              ].map(([label, value]) => (
                <div key={String(label)} className="border border-[#232A33] p-2">
                  <div className="text-[#9AA3AB]">{label}</div>
                  <div className="num">{Number(value).toFixed(2)}</div>
                </div>
              ))}
            </div>
            <EquitySvg points={equityCurve(book)} />
            <div className="mt-1 text-[#9AA3AB]">
              Regime PnL{' '}
              {Object.entries(
                book.history.reduce<Record<string, number>>((acc, t) => {
                  acc[t.regime || '—'] = (acc[t.regime || '—'] ?? 0) + t.pnl
                  return acc
                }, {}),
              )
                .map(([k, v]) => `${k} ${v.toFixed(1)}`)
                .join(' · ') || '—'}
            </div>
          </div>
        )}
        {dock === 'Kill Switch' && (
          <div className="px-2 py-1">
            <Meter label="Daily loss" value={day} limit={settings.dailyLock} />
            <Meter label="Weekly" value={week} limit={-5} />
            <Meter label="Correlated open risk" value={openRisk} limit={1.5} invert />
            <Meter label="Max leverage" value={settings.maxLev} limit={50} invert />
            <div className="mt-1 text-[#F5B041]">{book.locked ? 'Locked. Unlock to resume paper execution.' : 'Armed'}</div>
            <button className="relative mt-1 h-11 overflow-hidden border border-[#FF5A5F] px-3 text-[#FF5A5F]" onMouseDown={onKill} onMouseUp={onCancel} onTouchStart={onKill} onTouchEnd={onCancel}>
              <span className="absolute inset-y-0 left-0 bg-[#FF5A5F]/20" style={{ width: `${holdPct}%` }} />
              <span className="relative">Hold STOP ALL</span>
            </button>
            {book.locked ? (
              <button className="ml-2 h-11 border border-[#232A33] px-3" onClick={onUnlock}>
                Unlock
              </button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  )
}

function Meter({ label, value, limit, invert = false }: { label: string; value: number; limit: number; invert?: boolean }) {
  const pct = invert ? Math.min(100, (Math.abs(value) / Math.abs(limit || 1)) * 100) : Math.min(100, (Math.abs(Math.min(0, value)) / Math.abs(limit || 1)) * 100)
  return (
    <div className="mb-1">
      <div className="flex h-6 items-center justify-between">
        <span>{label}</span>
        <span className="num">
          {value.toFixed(2)} / {limit}
        </span>
      </div>
      <div className="h-1 bg-[#232A33]">
        <div className="h-1 bg-[#F5B041]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function EquitySvg({ points }: { points: number[] }) {
  if (points.length < 2) return <div className="h-16 text-[#9AA3AB]">Equity curve pending</div>
  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min || 1
  const d = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(i / (points.length - 1)) * 320} ${60 - ((p - min) / span) * 52}`)
    .join(' ')
  return (
    <svg viewBox="0 0 320 64" className="mt-1 h-16 w-full">
      <path d={d} fill="none" stroke="#2EE6A6" strokeWidth="1.5" />
    </svg>
  )
}

function equityCurve(book: PaperBook): number[] {
  let eq = book.startEquity
  const pts = [eq]
  for (const t of [...book.history].reverse()) {
    eq += t.pnl
    pts.push(eq)
  }
  return pts
}
