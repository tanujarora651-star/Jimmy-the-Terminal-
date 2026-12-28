import { useEffect, useMemo, useRef, useState } from 'react'
import type { Sym } from '../core/events'
import { classifyRegime } from '../core/regime'
import { buildLevels, estimatedLiquidationLadder } from '../core/levels'
import { evaluateGates, type GateResult } from '../core/gates'
import { runCouncil, type AgentVerdict } from '../core/council'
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
import { compoundPlan, loadHeadlines, macroRadar, runBots, type BotReport, type NewsHeadline } from '../core/intel'

const SYMS: Sym[] = ['BTC', 'ETH', 'SOL', 'XAU']
const TFS: { id: Timeframe; label: string }[] = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
]
const MOBILE_TABS = ['Chart', 'Signals', 'Trade', 'Positions', 'AI Brain'] as const
const DESK_TABS = ['Positions', 'Signals Scanner', 'Backtest Lab', 'History', 'AI Council'] as const

interface Settings {
  riskPct: number
  maxLev: number
  dailyLock: number
  alerts: boolean
  gateway: string
  riskGuard: boolean
  challenge: boolean
}

const DEFAULT_SETTINGS: Settings = { riskPct: 0.5, maxLev: 50, dailyLock: -2, alerts: true, gateway: '', riskGuard: true, challenge: false }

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
  const [mobileTab, setMobileTab] = useState<(typeof MOBILE_TABS)[number]>('Chart')
  const [deskTab, setDeskTab] = useState<(typeof DESK_TABS)[number]>('Signals Scanner')
  const [posView, setPosView] = useState<'Open' | 'History' | 'Performance'>('Open')
  const [wf, setWf] = useState<WalkForwardResult | null>(null)
  const [book, setBook] = useState<PaperBook>(() => loadBook())
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [gatewayHealth, setGatewayHealth] = useState('Not checked')
  const [overlays, setOverlays] = useState<OverlayFlags>({ poc: false, fvg: false, ob: false, setup: true, liq: false })
  const [showSub, setShowSub] = useState(false)
  const [indicatorsOpen, setIndicatorsOpen] = useState(false)
  const [marketOpen, setMarketOpen] = useState(false)
  const [chartExpanded, setChartExpanded] = useState(false)
  const [setupEpoch, setSetupEpoch] = useState(0)
  const [toast, setToast] = useState('')
  const [ticketSide, setTicketSide] = useState<'LONG' | 'SHORT'>('LONG')
  const [ticketLev, setTicketLev] = useState(12)
  const [ticketRisk, setTicketRisk] = useState(0.5)
  const [ticketEntry, setTicketEntry] = useState('')
  const [ticketSl, setTicketSl] = useState('')
  const [ticketTp, setTicketTp] = useState('')
  const lockRef = useRef<{ key: string; setup: SetupRecord } | null>(null)
  const [news, setNews] = useState<NewsHeadline[]>([])
  const [bots, setBots] = useState<BotReport[]>([])
  const [botAuto, setBotAuto] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('jimmy.bots') || '{}') as Record<string, boolean>
    } catch {
      return {}
    }
  })
  const botFired = useRef<Record<string, number>>({})
  const [wide, setWide] = useState(() => window.innerWidth >= 1024)
  const snapRef = useRef<VenueSnapshot | null>(snap)
  snapRef.current = snap

  const persist = (next: PaperBook) => {
    setBook(next)
    saveBook(next)
  }

  const flash = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(''), 2200)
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
          if (!dead && !snapRef.current?.candles.length) setError(err instanceof Error ? err.message : 'Market feed unavailable')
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
      onTrade: (trade) => setSnap((prev) => (prev && prev.sym === sym ? applyTrade(prev, trade) : prev)),
      onCandle: (candle) => setSnap((prev) => (prev && prev.sym === sym ? applyCandle(prev, candle) : prev)),
      onBook: (bids, asks) => setSnap((prev) => (prev && prev.sym === sym ? { ...prev, bids, asks, ts: Date.now() } : prev)),
      onLiquidation: (row) => setSnap((prev) => (prev && prev.sym === sym ? { ...prev, liquidations: [row, ...prev.liquidations].slice(0, 12) } : prev)),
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
              tp1: side === 'LONG' ? snapshot.last * 1.006 : snapshot.last * 0.994,
              magnets: levels.magnets.map((m) => m.price),
            }),
            governor,
            regime: regime.name,
          })
          if (built && !dead) setScanner((rows) => [built, ...rows.filter((r) => r.sym !== built.sym)].slice(0, 8))
        } catch {
          /* keep last scanner row */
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
  }, [snap?.candles])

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
    const tp1 = side === 'LONG' ? snap.last + riskGuess * 1.5 : snap.last - riskGuess * 1.5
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
    if (spreadBps > 12) gates.push({ id: 'spread-blowout', status: 'block', value: spreadBps, threshold: 12, reason: 'Spread is too wide to enter.' })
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
      setTicketSide(built.side)
      setTicketEntry(built.entry.toFixed(2))
      setTicketSl(built.sl.toFixed(2))
      setTicketTp(built.tps[0].toFixed(2))
      setTicketLev(built.governor?.leverage ?? 12)
    }
  }, [snap, derived, sym, tf, setupEpoch, wf?.trades, book, settings])

  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= 1024)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    void loadHeadlines().then(setNews)
    const id = window.setInterval(() => void loadHeadlines().then(setNews), 120000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    if (!snap?.candles.length) return
    setBots(runBots(snap.candles, snap.funding))
  }, [snap?.candles, snap?.funding])

  useEffect(() => {
    if (!snap || book.locked) return
    for (const bot of bots) {
      if (!botAuto[bot.id] || bot.stage === 'Quarantined' || bot.signal === 'FLAT' || !setup) continue
      if (bot.signal !== setup.side || setup.status !== 'ARMED') continue
      const last = botFired.current[bot.id] ?? 0
      if (Date.now() - last < 15 * 60_000) continue
      botFired.current[bot.id] = Date.now()
      openFromSetup(setup, snap.last)
    }
  }, [bots, botAuto, setup, snap, book.locked])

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
  const winRate = book.history.length ? book.history.filter((t) => t.pnl > 0).length / book.history.length : 0
  const ladder = snap ? estimatedLiquidationLadder(snap.last, snap.candles.slice(-3).map((c) => c.close)) : []
  const liqPrices = overlays.liq ? ladder.flatMap((r) => [r.longLiq, r.shortLiq]) : []
  const cvdSeries = useMemo(() => {
    if (!snap) return []
    let run = 0
    return snap.candles.map((_, i) => {
      const t = snap.trades[Math.min(snap.trades.length - 1, i)]
      if (t) run += t.side === 'buy' ? t.qty : -t.qty
      return run
    })
  }, [snap])

  const quote = (id: Sym) => {
    const q = quotes.find((row) => row.sym === id)
    return { last: id === sym && snap ? snap.last : q?.last, change: id === sym && snap ? snap.changePct : q?.changePct }
  }

  const openFromSetup = (row: SetupRecord, mark: number) => {
    if (book.locked || !row.governor || row.governor.action === 'VETO' || row.status === 'VETO') {
      flash(book.locked ? 'Trading is locked' : 'Setup is not executable')
      return
    }
    persist(
      openPaper(book, {
        id: `${row.id}_${Date.now()}`,
        sym: row.sym,
        side: row.side,
        entry: mark,
        qty: row.governor.qty,
        leverage: row.governor.leverage,
        sl: row.sl,
        tps: row.tps,
        openedAt: Date.now(),
        riskUsd: row.governor.maxLossUsd,
      }),
    )
    flash(`Paper ${row.side} opened`)
    setMobileTab('Positions')
    setDeskTab('Positions')
  }

  const openTicket = () => {
    if (!snap || book.locked) {
      flash(book.locked ? 'Trading is locked' : 'Waiting for market data')
      return
    }
    const entry = Number(ticketEntry) || snap.last
    const sl = Number(ticketSl)
    const tp = Number(ticketTp)
    if (!sl || !tp) {
      flash('Set a stop and target')
      return
    }
    const lev = settings.riskGuard ? Math.min(ticketLev, setup?.governor?.leverage ?? settings.maxLev, settings.maxLev) : Math.min(ticketLev, settings.maxLev)
    const riskUsd = book.equity * (ticketRisk / 100)
    const qty = riskUsd / Math.max(Math.abs(entry - sl), entry * 0.0001)
    persist(
      openPaper(book, {
        id: `ticket_${Date.now()}`,
        sym,
        side: ticketSide,
        entry,
        qty,
        leverage: lev,
        sl,
        tps: [tp, setup?.tps[1] ?? tp, setup?.tps[2] ?? tp],
        openedAt: Date.now(),
        riskUsd,
      }),
    )
    flash(`Paper ${ticketSide} opened`)
    setMobileTab('Positions')
  }

  const killAll = () => {
    let next = book
    for (const pos of book.positions) next = closePaper(next, pos.id, marks[pos.sym] ?? pos.entry, 'KILL', setup?.regime ?? '')
    persist({ ...next, locked: true })
    flash('Kill switch locked trading')
  }

  const runBacktest = () => {
    if (!snap?.candles.length) return
    void import('../core/walkforward').then((m) => setWf(m.walkForward(snap.candles, Date.now() % 1000)))
  }

  const signals = SYMS.map((id) => scanner.find((row) => row.sym === id)).filter((row): row is SetupRecord => Boolean(row))
  const chartBlock = (
    <div className={`relative min-w-0 overflow-hidden rounded-2xl border border-white/7 bg-[#080B10] ${chartExpanded ? 'fixed inset-x-3 top-16 z-30 h-[76vh]' : 'h-[46vh] min-h-[340px]'} lg:h-[calc(100dvh-220px)] lg:min-h-[420px]`}>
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
          oi={snap.oiHist.length ? snap.oiHist : snap.candles.map((c) => ({ time: c.time, value: snap.oi || 1 }))}
          funding={snap.fundingHist.length ? snap.fundingHist : [{ time: snap.candles.at(-1)!.time, value: snap.funding }]}
          overlays={overlays}
        />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-[#8A94A6]">Loading {sym} market…</div>
      )}
    </div>
  )

  return (
    <div className="min-h-dvh w-full max-w-[100vw] overflow-x-hidden bg-[#080B10] pb-[calc(76px+env(safe-area-inset-bottom))] text-[#F3F6FA] lg:pb-4">
      <header className="sticky top-0 z-20 border-b border-white/7 bg-[#080B10]/95 px-3 py-2 backdrop-blur lg:px-4">
        <div className="flex h-[52px] items-center gap-2 lg:hidden">
          <button className="flex min-w-0 items-center gap-2 rounded-xl bg-[#111620] px-3 py-2" onClick={() => setMarketOpen(true)}>
            <span className="text-sm font-semibold">{sym}/USDT</span>
            <span className="num text-sm">{snap ? snap.last.toFixed(sym === 'XAU' ? 1 : 1) : '—'}</span>
            <span className={`num rounded-full px-2 py-0.5 text-[11px] ${(snap?.changePct ?? 0) >= 0 ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#FF4D6A]/12 text-[#FF4D6A]'}`}>
              {snap ? `${snap.changePct.toFixed(2)}%` : '—'}
            </span>
          </button>
          <span className="ml-auto flex items-center gap-1 text-[11px] text-[#8A94A6]">
            <span className="h-2 w-2 rounded-full bg-[#00D084]" />
            BIN {snap?.latencyMs ?? '—'}ms
          </span>
          <button className="h-9 w-9 rounded-xl bg-[#171E2B] text-[#8A94A6]" aria-label="Settings" onClick={() => setSettingsOpen(true)}>⚙</button>
        </div>
        {news.some((n) => n.highImpact) ? (
          <button className="mt-2 w-full rounded-full bg-[#F5A623]/12 px-3 py-1 text-left text-[11px] text-[#F5A623]" onClick={() => setMobileTab('AI Brain')}>
            High-impact macro headline on the tape
          </button>
        ) : null}
        <div className="hidden items-center gap-3 lg:flex">
          <div className="flex items-center gap-2 pr-2">
            <span className="h-2 w-2 rounded-full bg-[#00D084] shadow-[0_0_10px_#00D084]" />
            <span className="text-sm font-semibold tracking-[0.16em]">JIMMY</span>
          </div>
          {SYMS.map((id) => {
            const q = quote(id)
            return (
              <button key={id} onClick={() => setSym(id)} className={`rounded-xl px-3 py-2 text-left ${sym === id ? 'bg-[#171E2B]' : 'bg-[#111620]'}`}>
                <div className="text-xs font-semibold">{id}</div>
                <div className="num text-xs text-[#8A94A6]">
                  {q.last ? q.last.toFixed(1) : '—'}{' '}
                  <span className={(q.change ?? 0) >= 0 ? 'text-[#00D084]' : 'text-[#FF4D6A]'}>{q.change == null ? '' : `${q.change.toFixed(2)}%`}</span>
                </div>
              </button>
            )
          })}
          <div className="num ml-auto rounded-xl bg-[#111620] px-3 py-2 text-xs">
            Equity ${equity.toFixed(2)} · <span className={openPnl >= 0 ? 'text-[#00D084]' : 'text-[#FF4D6A]'}>{openPnl >= 0 ? '+' : ''}{openPnl.toFixed(2)}</span>
          </div>
          {news.some((n) => n.highImpact) ? <button className="rounded-full bg-[#F5A623]/12 px-3 py-2 text-xs text-[#F5A623]" onClick={() => setDeskTab('AI Council')}>Macro alert</button> : null}
          <button className="rounded-xl bg-[#FF4D6A]/12 px-3 py-2 text-xs font-semibold text-[#FF4D6A]" onClick={killAll}>Kill Switch</button>
          <button className="h-9 w-9 rounded-xl bg-[#171E2B]" aria-label="Settings" onClick={() => setSettingsOpen(true)}>⚙</button>
        </div>
      </header>

      {error ? <div className="px-3 py-2 text-sm text-[#F5A623]">{error}</div> : null}

      {!wide ? <div className="px-3 pt-3">
        {mobileTab === 'Chart' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="no-scrollbar flex gap-1 overflow-x-auto">
                {TFS.map((item) => (
                  <button key={item.id} onClick={() => setTf(item.id)} className={`rounded-full px-3 py-1.5 text-xs ${tf === item.id ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#111620] text-[#8A94A6]'}`}>{item.label}</button>
                ))}
              </div>
              <button className="ml-auto rounded-full bg-[#171E2B] px-3 py-1.5 text-xs" onClick={() => setIndicatorsOpen((v) => !v)}>Indicators</button>
            </div>
            {indicatorsOpen ? <IndicatorSheet overlays={overlays} setOverlays={setOverlays} showSub={showSub} setShowSub={setShowSub} /> : null}
            {chartBlock}
            <SignalSummary setup={setup} snap={snap} onRefresh={() => setSetupEpoch((n) => n + 1)} onTrade={() => setup && snap && openFromSetup(setup, snap.last)} />
          </div>
        )}
        {mobileTab === 'Signals' && (
          <div className="space-y-3">
            {signals.map((row) => (
              <SignalCard key={row.id} row={row} quote={quote(row.sym)} wf={wf} onChart={() => { setSym(row.sym); setMobileTab('Chart') }} onTrade={() => openFromSetup(row, quote(row.sym).last ?? row.entry)} />
            ))}
            {!signals.length ? <p className="text-sm text-[#8A94A6]">Scanning markets…</p> : null}
          </div>
        )}
        {mobileTab === 'Trade' && (
          <div className="space-y-3">
            <TradeTicket side={ticketSide} setSide={setTicketSide} lev={ticketLev} setLev={setTicketLev} risk={ticketRisk} setRisk={setTicketRisk} entry={ticketEntry} setEntry={setTicketEntry} sl={ticketSl} setSl={setTicketSl} tp={ticketTp} setTp={setTicketTp} setup={setup} equity={book.equity} maxLev={settings.maxLev} riskGuard={settings.riskGuard} onOpen={openTicket} />
            <BookPanel snap={snap} ladder={ladder} />
          </div>
        )}
        {mobileTab === 'Positions' && (
          <div className="space-y-3">
            <PositionsPanel book={book} equity={equity} openPnl={openPnl} winRate={winRate} marks={marks} view={posView} setView={setPosView} onKill={killAll} onUnlock={() => persist({ ...book, locked: false })} onClose={(id) => persist(closePaper(book, id, marks[book.positions.find((p) => p.id === id)?.sym ?? sym] ?? 0, 'MANUAL', setup?.regime ?? ''))} onBe={(id) => persist(moveStopToBe(book, id))} />
            <CompoundCard start={100} winRate={wf?.winRate ?? 0.45} payoff={Math.max(1.2, wf?.profitFactor ?? 1.8)} riskPct={settings.riskPct} leverage={setup?.governor?.leverage ?? 5} equity={equity} />
          </div>
        )}
        {mobileTab === 'AI Brain' && (
          <div className="space-y-3">
            <BrainPanel council={derived?.council ?? []} gates={derived?.gates ?? []} setup={setup} wf={wf} onRun={runBacktest} />
            <NewsPanel news={news} />
            <BotPanel bots={bots} auto={botAuto} onToggle={(id) => setBotAuto((prev) => { const next = { ...prev, [id]: !prev[id] }; localStorage.setItem('jimmy.bots', JSON.stringify(next)); return next })} />
            <CompoundCard start={100} winRate={wf?.winRate ?? 0.45} payoff={Math.max(1.2, wf?.profitFactor ?? 1.8)} riskPct={settings.riskPct} leverage={setup?.governor?.leverage ?? 5} equity={equity} />
          </div>
        )}
      </div> : null}

      {wide ? <div className="grid gap-3 px-4 pt-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(240px,0.5fr)_minmax(280px,0.62fr)]">
        <div className="min-w-0 space-y-3">
          <div className="flex items-center gap-2">
            {TFS.map((item) => (
              <button key={item.id} onClick={() => setTf(item.id)} className={`rounded-full px-3 py-1.5 text-xs ${tf === item.id ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#111620] text-[#8A94A6]'}`}>{item.label}</button>
            ))}
            <button className="rounded-full bg-[#171E2B] px-3 py-1.5 text-xs" onClick={() => setIndicatorsOpen((v) => !v)}>Indicators</button>
            <button className={`rounded-full px-3 py-1.5 text-xs ${showSub ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#171E2B] text-[#8A94A6]'}`} onClick={() => setShowSub((v) => !v)}>Sub-panes</button>
          </div>
          {indicatorsOpen ? <IndicatorSheet overlays={overlays} setOverlays={setOverlays} showSub={showSub} setShowSub={setShowSub} /> : null}
          {chartBlock}
          <div className="rounded-2xl border border-white/7 bg-[#111620] p-3">
            <div className="mb-2 flex gap-2 overflow-x-auto">
              {DESK_TABS.map((tab) => (
                <button key={tab} onClick={() => setDeskTab(tab)} className={`rounded-full px-3 py-1 text-xs ${deskTab === tab ? 'bg-[#00D084]/12 text-[#00D084]' : 'text-[#8A94A6]'}`}>{tab}</button>
              ))}
            </div>
            {deskTab === 'Positions' && <PositionsPanel book={book} equity={equity} openPnl={openPnl} winRate={winRate} marks={marks} view={posView} setView={setPosView} onKill={killAll} onUnlock={() => persist({ ...book, locked: false })} onClose={(id) => persist(closePaper(book, id, marks[book.positions.find((p) => p.id === id)?.sym ?? sym] ?? 0, 'MANUAL', setup?.regime ?? ''))} onBe={(id) => persist(moveStopToBe(book, id))} />}
            {deskTab === 'Signals Scanner' && <div className="grid gap-2">{signals.map((row) => <SignalCard key={row.id} row={row} quote={quote(row.sym)} wf={wf} onChart={() => setSym(row.sym)} onTrade={() => openFromSetup(row, quote(row.sym).last ?? row.entry)} />)}</div>}
            {deskTab === 'Backtest Lab' && <BacktestCard wf={wf} onRun={runBacktest} />}
            {deskTab === 'History' && <HistoryList book={book} />}
            {deskTab === 'AI Council' && (
              <div className="space-y-3">
                <BrainPanel council={derived?.council ?? []} gates={derived?.gates ?? []} setup={setup} wf={wf} onRun={runBacktest} />
                <NewsPanel news={news} />
                <BotPanel bots={bots} auto={botAuto} onToggle={(id) => setBotAuto((prev) => { const next = { ...prev, [id]: !prev[id] }; localStorage.setItem('jimmy.bots', JSON.stringify(next)); return next })} />
              </div>
            )}
          </div>
        </div>
        <BookPanel snap={snap} ladder={ladder} />
        <div className="space-y-3">
          <SignalSummary setup={setup} snap={snap} onRefresh={() => setSetupEpoch((n) => n + 1)} onTrade={() => setup && snap && openFromSetup(setup, snap.last)} />
          <TradeTicket side={ticketSide} setSide={setTicketSide} lev={ticketLev} setLev={setTicketLev} risk={ticketRisk} setRisk={setTicketRisk} entry={ticketEntry} setEntry={setTicketEntry} sl={ticketSl} setSl={setTicketSl} tp={ticketTp} setTp={setTicketTp} setup={setup} equity={book.equity} maxLev={settings.maxLev} riskGuard={settings.riskGuard} onOpen={openTicket} />
        </div>
      </div> : null}

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-white/7 bg-[#080B10]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <div className="grid h-16 grid-cols-5">
          {MOBILE_TABS.map((tab) => (
            <button key={tab} onClick={() => setMobileTab(tab)} className={`flex flex-col items-center justify-center gap-1 text-[10px] ${mobileTab === tab ? 'text-[#00D084]' : 'text-[#8A94A6]'}`}>
              <TabIcon tab={tab} active={mobileTab === tab} />
              {tab}
            </button>
          ))}
        </div>
      </nav>

      {marketOpen ? (
        <div className="fixed inset-0 z-40 bg-black/60 p-4" onClick={() => setMarketOpen(false)}>
          <div className="mt-16 space-y-2 rounded-2xl border border-white/7 bg-[#111620] p-3" onClick={(e) => e.stopPropagation()}>
            {SYMS.map((id) => {
              const q = quote(id)
              return (
                <button key={id} className="flex w-full items-center justify-between rounded-xl bg-[#171E2B] px-3 py-3" onClick={() => { setSym(id); setMarketOpen(false) }}>
                  <span className="font-semibold">{id}/USDT</span>
                  <span className="num text-sm">{q.last ? q.last.toFixed(1) : '—'}</span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}

      {settingsOpen ? (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-3 lg:items-center">
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-white/7 bg-[#111620] p-4 text-sm">
            <div className="text-base font-semibold">Settings</div>
            <label className="block text-[#8A94A6]">Risk per trade %
              <input className="num mt-1 h-10 w-full rounded-xl bg-[#171E2B] px-3" type="number" step="0.05" value={settings.riskPct} onChange={(e) => setSettings({ ...settings, riskPct: Number(e.target.value) })} />
            </label>
            <label className="block text-[#8A94A6]">Max leverage
              <input className="num mt-1 h-10 w-full rounded-xl bg-[#171E2B] px-3" type="number" value={settings.maxLev} onChange={(e) => setSettings({ ...settings, maxLev: Math.min(50, Number(e.target.value)) })} />
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={settings.challenge} onChange={(e) => setSettings({ ...settings, challenge: e.target.checked })} /> $100 challenge preset</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={settings.riskGuard} onChange={(e) => setSettings({ ...settings, riskGuard: e.target.checked })} /> Risk Guard caps leverage</label>
            <label className="block text-[#8A94A6]">Binance API gateway URL
              <input className="mt-1 h-10 w-full rounded-xl bg-[#171E2B] px-3" value={settings.gateway} onChange={(e) => setSettings({ ...settings, gateway: e.target.value })} />
            </label>
            <p className="text-xs text-[#8A94A6]">Live API keys stay in server/gateway/.env and never in browser storage.</p>
            <p className="text-xs text-[#F5A623]">Gateway: {gatewayHealth}</p>
            <div className="flex flex-wrap gap-2">
              <button className="rounded-xl bg-[#00D084] px-3 py-2 text-sm font-semibold text-[#080B10]" onClick={() => { localStorage.setItem('jimmy.settings', JSON.stringify(settings)); setSettingsOpen(false) }}>Save</button>
              <button className="rounded-xl bg-[#171E2B] px-3 py-2" onClick={() => persist({ equity: settings.challenge ? 100 : 10000, startEquity: settings.challenge ? 100 : 10000, positions: [], history: [], locked: false })}>Reset paper equity</button>
              <button className="rounded-xl bg-[#171E2B] px-3 py-2" onClick={() => {
                if (!settings.gateway) { setGatewayHealth('No gateway URL'); return }
                void fetch(`${settings.gateway.replace(/\/$/, '')}/health`).then((r) => setGatewayHealth(r.ok ? 'Healthy' : `HTTP ${r.status}`)).catch(() => setGatewayHealth('Unreachable'))
              }}>Health check</button>
              <button className="rounded-xl bg-[#171E2B] px-3 py-2" onClick={() => setSettingsOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      ) : null}
      {toast ? <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[#171E2B] px-4 py-2 text-sm lg:bottom-6">{toast}</div> : null}
    </div>
  )
}

function padCandles(candles: VenueSnapshot['candles']) {
  if (candles.length >= 60) return candles
  const first = candles[0]
  if (!first) return candles
  return [...Array.from({ length: 60 - candles.length }, (_, i) => ({ ...first, time: first.time - (60 - candles.length - i) * 60000 })), ...candles]
}

function bookImbalance(snap: VenueSnapshot): number {
  const bid = snap.bids.reduce((s, l) => s + l.qty, 0)
  const ask = snap.asks.reduce((s, l) => s + l.qty, 0)
  return bid + ask ? (bid - ask) / (bid + ask) : 0
}

function SignalSummary({ setup, snap, onRefresh, onTrade }: { setup: SetupRecord | null; snap: VenueSnapshot | null; onRefresh: () => void; onTrade: () => void }) {
  if (!setup) return <div className="rounded-2xl border border-white/7 bg-[#111620] p-4 text-sm text-[#8A94A6]">Building the active signal…</div>
  const long = setup.side === 'LONG'
  return (
    <div className="rounded-2xl border border-white/7 bg-[#111620] p-4">
      <div className="flex items-center gap-2">
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${long ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#FF4D6A]/12 text-[#FF4D6A]'}`}>{setup.side}</span>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${setup.status === 'ARMED' ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#F5A623]/12 text-[#F5A623]'}`}>{setup.status}</span>
        <span className="rounded-full bg-[#171E2B] px-2.5 py-1 text-xs text-[#8A94A6]">{setup.regime}</span>
        <button className="ml-auto text-xs text-[#8A94A6]" onClick={onRefresh}>Refresh</button>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
        <Metric label="Entry" value={setup.entry.toFixed(2)} />
        <Metric label="Stop Loss (-1R)" value={setup.sl.toFixed(2)} />
        <Metric label="TP1 / TP2 / TP3" value={`${setup.tps[0].toFixed(0)} / ${setup.tps[1].toFixed(0)} / ${setup.tps[2].toFixed(0)}`} />
      </div>
      <div className="num mt-3 flex justify-between text-xs text-[#8A94A6]">
        <span>Net R:R {setup.netRR.toFixed(2)}R</span>
        <span>Max safe lev {setup.governor?.leverage ?? '—'}x · Liq {setup.liq.toFixed(0)}</span>
      </div>
      <button onClick={onTrade} className={`mt-3 h-12 w-full rounded-xl text-sm font-semibold text-[#080B10] ${long ? 'bg-[#00D084]' : 'bg-[#FF4D6A]'}`}>
        Open Paper Trade (${setup.governor?.maxLossUsd.toFixed(0) ?? '50'} risk · {setup.governor?.leverage ?? 0}x)
      </button>
      {snap ? <p className="mt-2 text-xs text-[#8A94A6]">Mark {snap.last.toFixed(2)}. Levels stay locked until the setup ends.</p> : null}
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-[#171E2B] p-2"><div className="text-[10px] text-[#8A94A6]">{label}</div><div className="num mt-1 text-xs">{value}</div></div>
}

function SignalCard({ row, quote, wf, onChart, onTrade }: { row: SetupRecord; quote: { last?: number; change?: number }; wf: WalkForwardResult | null; onChart: () => void; onTrade: () => void }) {
  return (
    <div className="rounded-2xl border border-white/7 bg-[#111620] p-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="font-semibold">{row.sym}/USDT</div>
          <div className="num text-xs text-[#8A94A6]">{quote.last ? quote.last.toFixed(2) : row.entry.toFixed(2)}</div>
        </div>
        <div className="flex gap-1">
          <span className={`rounded-full px-2 py-1 text-[11px] ${row.side === 'LONG' ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#FF4D6A]/12 text-[#FF4D6A]'}`}>{row.side}</span>
          <span className="rounded-full bg-[#171E2B] px-2 py-1 text-[11px]">{row.status}</span>
        </div>
      </div>
      <div className="num mt-3 grid grid-cols-2 gap-2 text-xs text-[#8A94A6]">
        <span>Entry {row.entry.toFixed(2)}</span><span>SL {row.sl.toFixed(2)}</span>
        <span>TP1 {row.tps[0].toFixed(2)}</span><span>TP2 {row.tps[1].toFixed(2)}</span>
        <span>TP3 {row.tps[2].toFixed(2)}</span><span>Lev {row.governor?.leverage ?? '—'}x</span>
        <span>Net R:R {row.netRR.toFixed(2)}R</span><span>Win {((wf?.winRate ?? 0) * 100).toFixed(0)}% · PF {(wf?.profitFactor ?? 0).toFixed(2)}</span>
      </div>
      <p className="mt-2 text-xs">{row.side === 'SHORT' ? `${row.regime} continuation with bearish structure.` : `${row.regime} continuation with bullish structure.`}</p>
      <p className="mt-1 text-xs text-[#8A94A6]">Invalidation: price trades through {row.sl.toFixed(2)}.</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button className="h-10 rounded-xl bg-[#171E2B] text-sm" onClick={onChart}>View Chart</button>
        <button className="h-10 rounded-xl bg-[#00D084] text-sm font-semibold text-[#080B10]" onClick={onTrade}>Paper Trade</button>
      </div>
    </div>
  )
}

function TradeTicket(props: { side: 'LONG' | 'SHORT'; setSide: (s: 'LONG' | 'SHORT') => void; lev: number; setLev: (n: number) => void; risk: number; setRisk: (n: number) => void; entry: string; setEntry: (s: string) => void; sl: string; setSl: (s: string) => void; tp: string; setTp: (s: string) => void; setup: SetupRecord | null; equity: number; maxLev: number; riskGuard: boolean; onOpen: () => void }) {
  const entry = Number(props.entry) || 0
  const cap = props.riskGuard ? Math.min(props.maxLev, props.setup?.governor?.leverage ?? props.maxLev) : props.maxLev
  const lev = Math.min(props.lev, cap)
  const liq = entry ? liquidationPrice(entry, lev, props.side) : 0
  const riskUsd = props.equity * (props.risk / 100)
  return (
    <div className="rounded-2xl border border-white/7 bg-[#111620] p-4">
      <div className="grid grid-cols-2 gap-2">
        <button className={`h-10 rounded-xl text-sm font-semibold ${props.side === 'LONG' ? 'bg-[#00D084] text-[#080B10]' : 'bg-[#171E2B]'}`} onClick={() => props.setSide('LONG')}>LONG</button>
        <button className={`h-10 rounded-xl text-sm font-semibold ${props.side === 'SHORT' ? 'bg-[#FF4D6A] text-[#080B10]' : 'bg-[#171E2B]'}`} onClick={() => props.setSide('SHORT')}>SHORT</button>
      </div>
      <label className="mt-3 block text-xs text-[#8A94A6]">Leverage {lev}x
        <input className="mt-2 w-full" type="range" min={1} max={50} value={props.lev} onChange={(e) => props.setLev(Number(e.target.value))} />
      </label>
      <div className="num mt-2 grid grid-cols-3 gap-2 text-[11px] text-[#8A94A6]"><span>Liq {liq ? liq.toFixed(1) : '—'}</span><span>Risk ${riskUsd.toFixed(0)}</span><span>Cap {cap}x</span></div>
      {props.lev > cap ? <p className="mt-2 text-xs text-[#F5A623]">Risk Guard caps leverage at {cap}x.</p> : null}
      <div className="mt-3 flex gap-1">{[0.25, 0.5, 1, 2].map((n) => <button key={n} onClick={() => props.setRisk(n)} className={`rounded-full px-2 py-1 text-[11px] ${props.risk === n ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#171E2B] text-[#8A94A6]'}`}>{n}%</button>)}</div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <input className="num h-10 rounded-xl bg-[#171E2B] px-2 text-xs" value={props.entry} onChange={(e) => props.setEntry(e.target.value)} />
        <input className="num h-10 rounded-xl bg-[#171E2B] px-2 text-xs" value={props.sl} onChange={(e) => props.setSl(e.target.value)} />
        <input className="num h-10 rounded-xl bg-[#171E2B] px-2 text-xs" value={props.tp} onChange={(e) => props.setTp(e.target.value)} />
      </div>
      <p className="mt-2 text-xs text-[#8A94A6]">Governor {props.setup?.governor?.action ?? '—'}</p>
      <button onClick={props.onOpen} className={`mt-3 h-12 w-full rounded-xl text-sm font-semibold text-[#080B10] ${props.side === 'LONG' ? 'bg-[#00D084]' : 'bg-[#FF4D6A]'}`}>Open {props.side} (Paper)</button>
    </div>
  )
}

function BookPanel({ snap, ladder }: { snap: VenueSnapshot | null; ladder: ReturnType<typeof estimatedLiquidationLadder> }) {
  const maxQty = Math.max(1, ...(snap?.bids ?? []).map((l) => l.qty), ...(snap?.asks ?? []).map((l) => l.qty))
  return (
    <div className="rounded-2xl border border-white/7 bg-[#111620] p-3">
      <div className="text-xs text-[#8A94A6]">Live order book</div>
      {(snap?.asks ?? []).slice(0, 6).reverse().map((l) => (
        <div key={`a${l.price}`} className="relative mt-1 flex h-6 items-center justify-between px-2 text-xs"><span className="absolute inset-y-0 right-0 rounded bg-[#FF4D6A]/15" style={{ width: `${(l.qty / maxQty) * 100}%` }} /><span className="num relative text-[#FF4D6A]">{l.price.toFixed(2)}</span><span className="num relative">{l.qty.toFixed(3)}</span></div>
      ))}
      {(snap?.bids ?? []).slice(0, 6).map((l) => (
        <div key={`b${l.price}`} className="relative mt-1 flex h-6 items-center justify-between px-2 text-xs"><span className="absolute inset-y-0 right-0 rounded bg-[#00D084]/15" style={{ width: `${(l.qty / maxQty) * 100}%` }} /><span className="num relative text-[#00D084]">{l.price.toFixed(2)}</span><span className="num relative">{l.qty.toFixed(3)}</span></div>
      ))}
      <div className="mt-3 text-xs text-[#8A94A6]">Recent trades</div>
      {(snap?.trades ?? []).slice(0, 5).map((t) => <div key={`${t.time}-${t.price}`} className={`num flex justify-between text-xs ${t.side === 'buy' ? 'text-[#00D084]' : 'text-[#FF4D6A]'}`}><span>{t.price.toFixed(2)}</span><span>{t.qty.toFixed(3)}</span></div>)}
      <div className="mt-3 text-xs text-[#F5A623]">Estimated liquidation clusters</div>
      {ladder.map((row) => <div key={row.leverage} className="num mt-1 flex justify-between text-[11px] text-[#8A94A6]"><span>{row.leverage}x</span><span>{row.longLiq.toFixed(0)} / {row.shortLiq.toFixed(0)}</span></div>)}
    </div>
  )
}

function PositionsPanel({ book, equity, openPnl, winRate, marks, view, setView, onKill, onUnlock, onClose, onBe }: { book: PaperBook; equity: number; openPnl: number; winRate: number; marks: Partial<Record<Sym, number>>; view: 'Open' | 'History' | 'Performance'; setView: (v: 'Open' | 'History' | 'Performance') => void; onKill: () => void; onUnlock: () => void; onClose: (id: string) => void; onBe: (id: string) => void }) {
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-white/7 bg-[#111620] p-4">
        <div className="text-xs text-[#8A94A6]">Paper equity</div>
        <div className="num text-3xl font-semibold">${equity.toFixed(2)}</div>
        <div className={`num mt-1 text-sm ${openPnl >= 0 ? 'text-[#00D084]' : 'text-[#FF4D6A]'}`}>Unrealized {openPnl.toFixed(2)}</div>
        <div className="num mt-3 grid grid-cols-4 gap-2 text-[11px] text-[#8A94A6]"><span>Today {periodPnl(book.history, 86400000).toFixed(1)}</span><span>7D {periodPnl(book.history, 7 * 86400000).toFixed(1)}</span><span>30D {periodPnl(book.history, 30 * 86400000).toFixed(1)}</span><span>Win {(winRate * 100).toFixed(0)}%</span></div>
        <button className="mt-3 h-11 w-full rounded-xl bg-[#FF4D6A]/12 text-sm font-semibold text-[#FF4D6A]" onClick={onKill}>Emergency Kill Switch</button>
        {book.locked ? <button className="mt-2 h-10 w-full rounded-xl bg-[#171E2B] text-sm" onClick={onUnlock}>Unlock trading</button> : null}
      </div>
      <div className="flex gap-2">{(['Open', 'History', 'Performance'] as const).map((v) => <button key={v} onClick={() => setView(v)} className={`rounded-full px-3 py-1 text-xs ${view === v ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#111620] text-[#8A94A6]'}`}>{v}</button>)}</div>
      {view === 'Open' && book.positions.map((p) => {
        const mark = marks[p.sym] ?? p.entry
        const pnl = unrealized(p, mark)
        return (
          <div key={p.id} className="rounded-2xl border border-white/7 bg-[#111620] p-4">
            <div className="flex justify-between"><span>{p.sym} {p.side}</span><span className={`num ${pnl >= 0 ? 'text-[#00D084]' : 'text-[#FF4D6A]'}`}>{pnl.toFixed(2)}</span></div>
            <div className="mt-3 grid grid-cols-2 gap-2"><button className="h-10 rounded-xl bg-[#171E2B] text-sm" onClick={() => onBe(p.id)}>Move SL to BE</button><button className="h-10 rounded-xl bg-[#FF4D6A]/12 text-sm text-[#FF4D6A]" onClick={() => onClose(p.id)}>Close Position</button></div>
          </div>
        )
      })}
      {view === 'Open' && !book.positions.length ? <p className="text-sm text-[#8A94A6]">No open paper positions.</p> : null}
      {view === 'History' && <HistoryList book={book} />}
      {view === 'Performance' && <div className="rounded-2xl bg-[#111620] p-4 text-sm">Realized {periodPnl(book.history, null).toFixed(2)}</div>}
    </div>
  )
}

function HistoryList({ book }: { book: PaperBook }) {
  return <div className="space-y-2">{book.history.map((t) => <div key={t.id} className="rounded-xl bg-[#171E2B] px-3 py-2 text-xs"><div className="flex justify-between"><span>{t.sym} {t.side}</span><span className="num">{t.pnl.toFixed(2)}</span></div></div>)}{!book.history.length ? <p className="text-sm text-[#8A94A6]">No closed trades yet.</p> : null}</div>
}

function BrainPanel({ council, gates, setup, wf, onRun }: { council: AgentVerdict[]; gates: GateResult[]; setup: SetupRecord | null; wf: WalkForwardResult | null; onRun: () => void }) {
  const bias = council.reduce((s, a) => s + (a.abstain ? 0 : a.stance), 0)
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-white/7 bg-[#111620] p-4">
        <div className="text-xl font-semibold">{bias > 0.15 ? 'Bullish' : bias < -0.15 ? 'Bearish' : 'Neutral'}</div>
        <div className="text-sm text-[#8A94A6]">Governor {setup?.governor?.action ?? '—'}</div>
        <div className="mt-2 flex flex-wrap gap-1">{gates.map((g) => <span key={g.id} className={`rounded-full px-2 py-1 text-[11px] ${g.status === 'pass' ? 'bg-[#00D084]/12 text-[#00D084]' : g.status === 'shrink' ? 'bg-[#F5A623]/12 text-[#F5A623]' : 'bg-[#FF4D6A]/12 text-[#FF4D6A]'}`}>{g.status === 'pass' ? 'Pass' : g.status === 'shrink' ? 'Resize' : 'Block'}</span>)}</div>
      </div>
      {council.map((agent) => (
        <div key={agent.agent} className="rounded-2xl border border-white/7 bg-[#111620] p-4">
          <div className="text-sm font-semibold">{agent.agent === 'Regime & Volatility' ? 'Volatility & Regime' : agent.agent === 'Funding Contrarian' ? 'Funding & Sentiment' : agent.agent}</div>
          <div className="mt-2 h-2 rounded-full bg-[#171E2B]"><div className={`h-2 rounded-full ${agent.stance >= 0 ? 'bg-[#00D084]' : 'bg-[#FF4D6A]'}`} style={{ width: `${((agent.stance + 1) / 2) * 100}%` }} /></div>
          <p className="mt-2 text-xs">{reading(agent)}</p>
          <p className="mt-1 text-xs text-[#8A94A6]">{agent.falsifier}</p>
        </div>
      ))}
      <BacktestCard wf={wf} onRun={onRun} />
    </div>
  )
}

function reading(agent: AgentVerdict): string {
  if (agent.agent === 'Order Flow') return agent.abstain ? 'Order book is not healthy enough to vote.' : `Order book lean is ${agent.stance >= 0 ? 'bid-heavy' : 'ask-heavy'}.`
  if (agent.agent === 'HTF Structure') return `Distance to key level: $${Math.abs(agent.evidence[0]?.value ?? 0).toFixed(0)}.`
  if (agent.agent === 'Regime & Volatility') return `Trend strength: ADX ${(agent.evidence[0]?.value ?? 0).toFixed(0)}.`
  return `Funding: ${((agent.evidence[0]?.value ?? 0) * 100).toFixed(2)}%.`
}

function BacktestCard({ wf, onRun }: { wf: WalkForwardResult | null; onRun: () => void }) {
  const pts = wf?.equity ?? []
  const min = Math.min(...pts, 0)
  const max = Math.max(...pts, 1)
  const span = max - min || 1
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${(i / Math.max(pts.length - 1, 1)) * 320} ${70 - ((p - min) / span) * 56}`).join(' ')
  return (
    <div className="rounded-2xl border border-white/7 bg-[#111620] p-4">
      <div className="flex justify-between"><span className="font-semibold">Walk-forward lab</span><span className="text-xs">{wf?.quarantined ? 'Quarantined' : wf?.stage ?? 'Paper'}</span></div>
      {pts.length > 1 ? <svg viewBox="0 0 320 80" className="mt-3 h-20 w-full"><path d={`${line} L 320 80 L 0 80 Z`} fill="rgba(0,208,132,0.16)" /><path d={line} fill="none" stroke="#00D084" strokeWidth="2" /></svg> : <p className="mt-2 text-xs text-[#8A94A6]">Run the test to draw the equity curve.</p>}
      <div className="num mt-2 grid grid-cols-4 gap-2 text-[11px] text-[#8A94A6]"><span>Win {((wf?.winRate ?? 0) * 100).toFixed(0)}%</span><span>PF {(wf?.profitFactor ?? 0).toFixed(2)}</span><span>Exp {(wf?.oosExpectancy ?? 0).toFixed(2)}</span><span>DD {(wf?.maxDrawdown ?? 0).toFixed(1)}</span></div>
      <button className="mt-3 h-10 w-full rounded-xl bg-[#00D084] text-sm font-semibold text-[#080B10]" onClick={onRun}>Run Walk-Forward Test</button>
    </div>
  )
}

function NewsPanel({ news }: { news: NewsHeadline[] }) {
  const radar = macroRadar()
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-white/7 bg-[#111620] p-4">
        <div className="font-semibold">Economic event radar</div>
        {radar.map((e) => <div key={e.name} className="mt-2 text-xs"><div className="font-medium">{e.name} · {e.when}</div><div className="text-[#8A94A6]">BTC: {e.btc}. Gold: {e.gold}.</div></div>)}
      </div>
      <div className="rounded-2xl border border-white/7 bg-[#111620] p-4">
        <div className="font-semibold">Live headlines</div>
        {news.slice(0, 8).map((n) => (
          <a key={n.id} href={n.url} target="_blank" rel="noreferrer" className="mt-3 block">
            <div className="flex gap-1 text-[11px]"><span className="rounded-full bg-[#171E2B] px-2 py-0.5">{n.tag}</span><span className={`rounded-full px-2 py-0.5 ${n.sentiment === 'Bullish' ? 'bg-[#00D084]/12 text-[#00D084]' : n.sentiment === 'Bearish' ? 'bg-[#FF4D6A]/12 text-[#FF4D6A]' : 'bg-[#171E2B] text-[#8A94A6]'}`}>{n.sentiment}</span><span className="text-[#8A94A6]">{new Date(n.publishedAt).toISOString().slice(11, 16)}</span></div>
            <div className="mt-1 text-sm">{n.title}</div>
            <div className="text-[11px] text-[#8A94A6]">{n.source}</div>
          </a>
        ))}
        {!news.length ? <p className="mt-2 text-xs text-[#8A94A6]">News tape unavailable. The radar still shows the macro windows.</p> : null}
      </div>
    </div>
  )
}

function BotPanel({ bots, auto, onToggle }: { bots: BotReport[]; auto: Record<string, boolean>; onToggle: (id: string) => void }) {
  return (
    <div className="space-y-2">
      {bots.map((bot) => (
        <div key={bot.id} className="rounded-2xl border border-white/7 bg-[#111620] p-4">
          <div className="flex items-center justify-between"><span className="font-semibold">{bot.id}</span><button className={`rounded-full px-2 py-1 text-[11px] ${auto[bot.id] ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#171E2B]'}`} onClick={() => onToggle(bot.id)}>Paper Auto {auto[bot.id] ? 'ON' : 'OFF'}</button></div>
          <p className="mt-1 text-xs text-[#8A94A6]">{bot.horizon} · {bot.thesis}</p>
          <div className="num mt-2 grid grid-cols-4 gap-2 text-[11px] text-[#8A94A6]"><span>{bot.stage}</span><span>Win {(bot.winRate * 100).toFixed(0)}%</span><span>PF {bot.profitFactor.toFixed(2)}</span><span>{bot.expectancy.toFixed(2)}R</span></div>
          <p className="mt-1 text-[11px] text-[#8A94A6]">Quarantine if expectancy drops below zero. Signal {bot.signal}.</p>
        </div>
      ))}
    </div>
  )
}

function CompoundCard({ start, winRate, payoff, riskPct, leverage, equity }: { start: number; winRate: number; payoff: number; riskPct: number; leverage: number; equity: number }) {
  const plan = compoundPlan({ start, target: 10000, days: 30, riskPct, leverage, winRate, payoff })
  return (
    <div className="rounded-2xl border border-white/7 bg-[#111620] p-4">
      <div className="font-semibold">Compounding path</div>
      <p className="mt-1 text-xs text-[#8A94A6]">Start ${start.toFixed(0)} · target $10,000 · 30 days. Live equity ${equity.toFixed(0)}.</p>
      <p className="num mt-2 text-sm">Required daily rate {plan.required.toFixed(1)}%</p>
      <p className="num text-sm">Simulated survival {(plan.survival * 100).toFixed(0)}%</p>
      {plan.warnings.map((w) => <p key={w} className="mt-1 text-xs text-[#F5A623]">{w}</p>)}
    </div>
  )
}

function IndicatorSheet({ overlays, setOverlays, showSub, setShowSub }: { overlays: OverlayFlags; setOverlays: (fn: (prev: OverlayFlags) => OverlayFlags) => void; showSub: boolean; setShowSub: (v: boolean) => void }) {
  return (
    <div className="flex flex-wrap gap-2 rounded-2xl border border-white/7 bg-[#111620] p-3">
      {([['poc', 'POC / VA'], ['fvg', 'FVG'], ['ob', 'Order blocks'], ['liq', 'Swings']] as const).map(([key, label]) => (
        <button key={key} onClick={() => setOverlays((prev) => ({ ...prev, [key]: !prev[key] }))} className={`rounded-full px-3 py-1 text-xs ${overlays[key] ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#171E2B] text-[#8A94A6]'}`}>{label}</button>
      ))}
      <button onClick={() => setShowSub(!showSub)} className={`rounded-full px-3 py-1 text-xs ${showSub ? 'bg-[#00D084]/12 text-[#00D084]' : 'bg-[#171E2B] text-[#8A94A6]'}`}>CVD / OI</button>
    </div>
  )
}

function TabIcon({ active }: { tab: string; active: boolean }) {
  const stroke = active ? '#00D084' : '#8A94A6'
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8"><circle cx="12" cy="12" r="7" /></svg>
}
