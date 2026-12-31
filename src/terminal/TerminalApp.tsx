import { px } from '../core/math'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BrainCircuit, CandlestickChart, Radar, Settings as SettingsIcon, SlidersHorizontal, Wallet, ArrowLeftRight } from 'lucide-react'
import type { Candle, Sym } from '../core/events'
import { classifyRegime } from '../core/regime'
import { buildLevels, estimatedLiquidationLadder } from '../core/levels'
import { evaluateGates, type GateResult } from '../core/gates'
import { runCouncil, type AgentVerdict } from '../core/council'
import { govern, liquidationPrice } from '../core/governor'
import { buildSetup, classifyEntry, entryBlock, refreshLockedSetup, type LiveEntryStatus, type SetupRecord } from '../core/setup'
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
import { pauseReason, type RuleTest } from '../core/guard'
import { candlesMatchTimeframe, enrichHistory, loadHistory, loadTickerStrip, loadVenue, type TickerQuote, type Timeframe, type VenueSnapshot } from '../venues/fetch'
import { TIMEFRAME_MS, candlesAreStale, formatPrice } from '../venues/tfguard'
import { readCache, writeCache } from '../venues/cache'
import { applyCandle, applyTrade, mergeCandles, startStreams } from '../venues/stream'
import { ChartPane, type OverlayFlags } from './ChartPane'
import { BlackBoxCard, headline, isTouching } from './BlackBoxCard'
import { CallCard, callStatus, sideWord, statusText } from './CallCard'
import { SetupsCard, isFresh, rankScalps, rankSetups, type CallKey, type Calls, type CoinCall } from './SetupsCard'
import { RULES, leverageCheck, type RuleId } from '../core/call'
import { chartForRule, planConfirmed, ruleForChart } from '../core/plan'
import { guardMessage, MoneyGuardCard } from './MoneyGuardCard'
import { currentBox, type BlackBox, type BoxOutcome } from '../core/blackbox'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { compoundPlan, loadHeadlines, macroRadar, runBots, type BotReport, type NewsHeadline } from '../core/intel'
import { biasGauge, buildOverlayModel, nearest, timeframeBias } from '../core/overlays'
import { newsBias, runDualBrain, type DualBrainResult } from '../core/brains'
import { compoundingImpact, SCALE_RULE, sprintProgress, winStreak } from '../core/sprint'
import { loadLlmKeys, runLiveAudit, saveLlmKeys, type LlmAudit } from '../core/llmAudit'

const SYMS: Sym[] = ['BTC', 'ETH', 'SOL', 'XAU', 'BNB', 'XRP', 'ADA', 'DOGE', 'AVAX', 'LINK', 'DOT']
/** Markets the single-chart scanner reads on every timeframe. */
const SCANNED: Sym[] = ['BTC', 'ETH', 'SOL', 'XAU']
/** Coins the Final answer rule was tested on. Gold has too little history. */
const COINS: Sym[] = SYMS.filter((id) => id !== 'XAU')
const CALLS_KEY = 'jimmy.calls.v4'
/** Every coin with every rule. */
const JOBS: { sym: Sym; rule: RuleId }[] = (['slow', 'fast', 'scalp'] as const).flatMap((rule) => SYMS.map((id) => ({ sym: id, rule })))

/** Answers are kept until the next candle, so opening the app again does not load years of prices again. */
function loadCalls(): Calls {
  try {
    const saved = JSON.parse(localStorage.getItem(CALLS_KEY) || '{}') as Calls
    return Object.fromEntries(Object.entries(saved).filter(([, row]) => row?.call && row.test && Array.isArray(row.fills) && Date.now() < row.call.decidedAt + RULES[row.call.rule].step))
  } catch {
    return {}
  }
}
const TFS: { id: Timeframe; label: string }[] = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
]
const MOBILE_TABS = ['Chart', 'Signals', 'Trade', 'Positions', 'AI Brain'] as const
const DESK_TABS = ['Positions', 'Signals Scanner', 'Backtest Lab', 'History', 'AI Council'] as const

interface Settings {
  riskPct: number
  /** The person set the risk. Without this the current default is used, not an older, higher one. */
  riskChosen?: boolean
  /** Leverage the plans are checked against. */
  leverage: number
  maxLev: number
  dailyLock: number
  alerts: boolean
  chime: boolean
  gateway: string
  riskGuard: boolean
  guard: boolean
  challenge: boolean
  sprint: boolean
}

const DEFAULT_SETTINGS: Settings = { riskPct: 0.1, leverage: 60, maxLev: 50, dailyLock: -2, alerts: true, chime: true, gateway: '', riskGuard: true, guard: true, challenge: false, sprint: false }

function loadSettings(): Settings {
  try {
    const saved = { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem('jimmy.settings') || '{}') as Partial<Settings>) }
    return !saved.riskChosen ? { ...saved, riskPct: DEFAULT_SETTINGS.riskPct } : saved
  } catch {
    return DEFAULT_SETTINGS
  }
}

const OVERLAY_KEY = 'jimmy.overlays.v3'
/** One alert per setup in this window, however often price crosses the edge of the zone. */
const ALERT_COOLDOWN_MS = 5 * 60_000

function loadOverlays(): OverlayFlags {
  const phone = window.innerWidth < 1024
  const defaults: OverlayFlags = { blackbox: true, zones: !phone, fvg: !phone, levels: !phone, trendlines: !phone, patterns: !phone, liquidity: false, volProfile: false, ema: false, setup: false, plan: true }
  try {
    return { ...defaults, ...(JSON.parse(localStorage.getItem(OVERLAY_KEY) || '{}') as Partial<OverlayFlags>) }
  } catch {
    return defaults
  }
}

export default function TerminalApp() {
  const [sym, setSym] = useState<Sym>('BTC')
  const [tf, setTf] = useState<Timeframe>('4h')
  const [snap, setSnap] = useState<VenueSnapshot | null>(() => readCache('BTC', '4h'))
  const [quotes, setQuotes] = useState<TickerQuote[]>([])
  const [scanner, setScanner] = useState<SetupRecord[]>([])
  const [error, setError] = useState('')
  const [setup, setSetup] = useState<SetupRecord | null>(null)
  const [selectedSetupId, setSelectedSetupId] = useState('')
  const [showAllSetups, setShowAllSetups] = useState(false)
  const [setupHistory, setSetupHistory] = useState<SetupRecord[]>([])
  const entryStatusRef = useRef<Record<string, LiveEntryStatus>>({})
  const [mobileTab, setMobileTab] = useState<(typeof MOBILE_TABS)[number]>('Chart')
  const [deskTab, setDeskTab] = useState<(typeof DESK_TABS)[number]>('Signals Scanner')
  const [posView, setPosView] = useState<'Open' | 'History' | 'Performance'>('Open')
  const [tests, setTests] = useState<Record<string, { setups: RuleTest; box: RuleTest }>>({})
  const [testFailed, setTestFailed] = useState('')
  const [testRun, setTestRun] = useState(0)
  const wf = tests[`${sym}:${tf}`]?.setups ?? null
  const [book, setBook] = useState<PaperBook>(() => loadBook())
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  useEffect(() => {
    localStorage.setItem('jimmy.settings', JSON.stringify(settings))
  }, [settings])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [gatewayHealth, setGatewayHealth] = useState('Not checked')
  const [overlays, setOverlays] = useState<OverlayFlags>(() => loadOverlays())
  const [mtf, setMtf] = useState<{ tf: Timeframe; bias: 'Bull' | 'Bear' | 'Flat' | '…'; score: number | null }[]>([])
  const [priceFlash, setPriceFlash] = useState<'up' | 'down' | ''>('')
  const prevLast = useRef<number | null>(null)
  const [showSub, setShowSub] = useState(false)
  const [indicatorsOpen, setIndicatorsOpen] = useState(false)
  const [marketOpen, setMarketOpen] = useState(false)
  const [chartExpanded, setChartExpanded] = useState(false)
  const [setupEpoch, setSetupEpoch] = useState(0)
  const [toast, setToast] = useState('')
  const [llmKeys, setLlmKeys] = useState(() => loadLlmKeys())
  const [audit, setAudit] = useState<LlmAudit | null>(null)
  const [auditBusy, setAuditBusy] = useState(false)
  const [ticketSide, setTicketSide] = useState<'LONG' | 'SHORT'>('LONG')
  const [ticketLev, setTicketLev] = useState(12)
  const [ticketRisk, setTicketRisk] = useState(0.1)
  const [ticketEntry, setTicketEntry] = useState('')
  const [ticketSl, setTicketSl] = useState('')
  const [ticketTp, setTicketTp] = useState('')
  useEffect(() => {
    try {
      localStorage.setItem(OVERLAY_KEY, JSON.stringify(overlays))
    } catch {
      /* storage is optional */
    }
  }, [overlays])
  const lockRef = useRef<{ key: string; setup: SetupRecord; endedBar?: number } | null>(null)
  const alertedRef = useRef<Record<string, number>>({})
  const toastTimer = useRef(0)
  const guardRef = useRef<(rule: 'setups' | 'box', forSym: Sym, forTf: Timeframe) => string>(() => 'Not tested yet')
  const timingRef = useRef<SetupRecord['timing'] | ''>('')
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

  const switchMarket = (nextSym: Sym, nextTf: Timeframe = tf) => {
    setSym(nextSym)
    setTf(nextTf)
    setSelectedSetupId((id) => {
      const row = scanner.find((item) => item.id === id)
      return row && row.sym === nextSym && row.tf === nextTf ? id : ''
    })
    setSetup((prev) => (prev && prev.sym === nextSym && prev.tf === nextTf ? prev : null))
    lockRef.current = null
    const cached = readCache(nextSym, nextTf)
    if (cached && cached.sym === nextSym && (!cached.tf || cached.tf === nextTf) && candlesMatchTimeframe(cached.candles, nextTf)) {
      setSnap({ ...cached, tf: nextTf, live: false })
    } else {
      setSnap(null)
    }
  }

  const persist = (next: PaperBook) => {
    setBook(next)
    saveBook(next)
  }

  const flash = (msg: string) => {
    setToast(msg)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2600)
  }

  const alertOnce = (key: string, msg: string, chime: boolean, blocked = '') => {
    // A locked rule must not call the person into a trade.
    if (blocked) return
    const now = Date.now()
    if (now - (alertedRef.current[key] ?? 0) < ALERT_COOLDOWN_MS) return
    alertedRef.current[key] = now
    flash(msg)
    if (chime) playEntryChime()
  }

  const runAudit = async () => {
    if (!setup) {
      flash('No active setup to audit')
      return
    }
    if (!llmKeys.claude && !llmKeys.grok) {
      flash('Add a Claude or Grok API key first')
      setSettingsOpen(true)
      return
    }
    setAuditBusy(true)
    const result = await runLiveAudit(setup, llmKeys)
    setAudit(result)
    setAuditBusy(false)
    if (result.error) flash(result.error)
  }

  useEffect(() => {
    const cached = readCache(sym, tf)
    if (cached && cached.sym === sym && (!cached.tf || cached.tf === tf) && candlesMatchTimeframe(cached.candles, tf)) setSnap({ ...cached, tf })
    else setSnap((prev) => (prev && prev.sym === sym && prev.tf === tf ? prev : prev ? { ...prev, tf, candles: [] } : null))
    let dead = false
    let seq = 0
    let worker: Worker | null = null
    let fallbackTimer = 0
    const apply = (snapshot: VenueSnapshot) => {
      if (dead || snapshot.sym !== sym || snapshot.tf !== tf || !candlesMatchTimeframe(snapshot.candles, tf)) return
      setSnap((prev) => {
        if (prev?.live && prev.sym === snapshot.sym && prev.tf === snapshot.tf && prev.candles.length) {
          return {
            ...snapshot,
            last: prev.last,
            // PAXG spot history must not be spliced into the XAUUSDT futures chart.
            candles: snapshot.market === 'PERP' || snapshot.sym !== 'XAU' || prev.market === 'SPOT' ? mergeCandles(snapshot.candles, prev.candles) : prev.candles,
            bids: prev.bids.length ? prev.bids : snapshot.bids,
            asks: prev.asks.length ? prev.asks : snapshot.asks,
            trades: prev.trades.length ? prev.trades : snapshot.trades,
            live: true,
            latencyMs: prev.latencyMs,
            ts: prev.ts,
          }
        }
        return { ...snapshot, live: false }
      })
      writeCache(snapshot, tf)
      setError('')
    }
    const mainLoad = () => {
      const mine = ++seq
      void loadVenue(sym, tf)
        .then(async (snapshot) => {
          if (mine !== seq) return
          apply(snapshot)
          const rich = await enrichHistory(snapshot)
          if (mine !== seq) return
          apply(rich)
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
    if (!snap?.candles.length) return
    let dead = false
    const timer = window.setTimeout(() => {
      for (const id of SCANNED) {
        if (id === sym || dead) continue
        void loadVenue(id, tf).then((snapshot) => {
          if (!dead) writeCache(snapshot, tf)
        }).catch(() => undefined)
      }
    }, 300)
    return () => {
      dead = true
      window.clearTimeout(timer)
    }
  }, [sym, tf, snap?.candles.length])

  useEffect(() => {
    let frame = 0
    let pendingTrades: { price: number; qty: number; side: 'buy' | 'sell'; time: number; venue: 'BIN' | 'BYB' }[] = []
    let pendingCandle: Parameters<typeof applyCandle>[1] | null = null
    let pendingBook: { bids: { price: number; qty: number }[]; asks: { price: number; qty: number }[] } | null = null
    const flush = () => {
      frame = 0
      const trades = pendingTrades
      const candle = pendingCandle
      const book = pendingBook
      pendingTrades = []
      pendingCandle = null
      pendingBook = null
      if (!trades.length && !candle && !book) return
      setSnap((prev) => {
        if (!prev || prev.sym !== sym || prev.tf !== tf) return prev
        let next = prev
        if (candle && next.candles.length) next = applyCandle(next, candle, tf)
        for (const trade of trades) if (next.candles.length) next = applyTrade(next, trade)
        if (book) next = { ...next, bids: book.bids, asks: book.asks, ts: Date.now() }
        return next
      })
    }
    // Redrawing on every trade makes phones stutter and drains the battery. Five updates a second still reads as live.
    const schedule = () => {
      if (!frame) frame = window.setTimeout(flush, 200)
    }
    const stop = startStreams(sym, tf, {
      onTrade: (trade) => {
        pendingTrades.push(trade)
        if (pendingTrades.length > 500) pendingTrades = pendingTrades.slice(-500)
        schedule()
      },
      onCandle: (candle) => {
        pendingCandle = candle
        schedule()
      },
      onBook: (bids, asks) => {
        pendingBook = { bids, asks }
        schedule()
      },
      onStatus: (status) => {
        // Trades mark the feed live. Losing it hands the price back to REST polling instead of freezing it.
        if (!status.live) setSnap((prev) => (prev?.live && prev.sym === sym && prev.tf === tf ? { ...prev, live: false } : prev))
      },
      // Gold futures (XAUUSDT) and the spot fallback (PAXG) trade at different prices.
      allowSpot: () => sym !== 'XAU' || snapRef.current?.market === 'SPOT',
      onLiquidation: (row) => setSnap((prev) => (prev && prev.sym === sym && prev.tf === tf ? { ...prev, liquidations: [row, ...prev.liquidations].slice(0, 12) } : prev)),
    })
    return () => {
      stop()
      if (frame) window.clearTimeout(frame)
    }
  }, [sym, tf])

  useEffect(() => {
    const id = window.setInterval(() => {
      const current = snapRef.current
      if (!current || current.live || current.sym !== sym || current.tf !== tf || !current.candles.length) return
      const perp = current.sym === 'XAU' ? 'XAUUSDT' : `${current.sym}USDT`
      const spot = current.sym === 'XAU' ? 'PAXGUSDT' : `${current.sym}USDT`
      const preferSpot = current.market === 'SPOT'
      const url = preferSpot
        ? `https://data-api.binance.vision/api/v3/ticker/price?symbol=${spot}`
        : `https://www.binance.com/fapi/v1/ticker/price?symbol=${perp}`
      void fetch(url, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then(async (row: { price?: string } | null) => {
          let price = Number(row?.price)
          if (!Number.isFinite(price) || price <= 0) return
          if (!Number.isFinite(price) || price <= 0) return
          setSnap((prev) => (prev && !prev.live && prev.sym === sym && prev.tf === tf ? applyTrade(prev, { price, qty: 0, side: 'buy', time: Date.now(), venue: 'BIN' }) : prev))
        })
        .catch(() => undefined)
    }, 400)
    return () => window.clearInterval(id)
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
      for (const id of SCANNED) {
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
          const brains = runDualBrain({
            candles: snapshot.candles,
            imbalance: bookImbalance(snapshot),
            cvd: snapshot.cvd,
            funding: snapshot.funding,
            oiChange: snapshot.oiHist.length > 1 ? snapshot.oiHist.at(-1)!.value - snapshot.oiHist[0]!.value : 0,
            regime: regime.name,
            newsBias: newsBias(news),
            highImpactNews: news.some((n) => n.highImpact),
            sprint: settings.sprint,
          })
          const decided = brains.aligned && brains.direction !== 'WAIT' ? brains.direction : side
          const governor = govern({
            equity: book.equity,
            entry: snapshot.last,
            stop: decided === 'LONG' ? snapshot.last * 0.996 : snapshot.last * 1.004,
            side: decided,
            requestedLeverage: settings.sprint ? settings.maxLev : Math.min(12, settings.maxLev),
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
            side: decided,
            spread,
            feeBps: 4,
            slipBps: 2,
            funding: snapshot.funding,
            similarCount: wf ? wf.older.trades + wf.newest.trades : 0,
            brains,
            gates: evaluateGates({
              candles: snapshot.candles,
              side: decided,
              fundingHist: [snapshot.funding],
              oiHist: [snapshot.oi],
              cvdByVenue: snapshot.cvdByVenue,
              breakoutVenues: 2,
              sweepReclaimedBars: null,
              tp1: decided === 'LONG' ? snapshot.last * 1.006 : snapshot.last * 0.994,
              magnets: levels.magnets.map((m) => m.price),
            }),
            governor,
            regime: regime.name,
            sprint: settings.sprint,
            tf,
            mark: snapshot.last,
          })
          if (built && !dead) setScanner((rows) => {
            // Keep a setup that is still running. Replacing it on every scan made its levels wander.
            const running = rows.find((r) => r.sym === id && r.tf === tf && !['INVALIDATED', 'CLOSED', 'EXPIRED'].includes(r.state) && !classifyEntry(r, snapshot.last).finished)
            return running ? rows : [built, ...rows.filter((r) => r.sym !== built.sym)].slice(0, 8)
          })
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
  }, [sym, tf, book.equity, book.locked, settings, wf, news])

  // Changes when a candle closes, not on every trade.
  const barKey = snap?.candles.length ? `${snap.sym}:${snap.tf}:${snap.candles[0]!.time}:${snap.candles.length}:${snap.candles.at(-1)!.time}` : ''

  // Every rule is tested on past candles of this exact market and timeframe before it may be used.
  useEffect(() => {
    const key = `${sym}:${tf}`
    let dead = false
    let worker: Worker | null = null
    setTestFailed('')
    const timer = window.setTimeout(() => {
      loadHistory(sym, tf)
        .then((candles) => {
          if (dead) return
          worker = new Worker(new URL('../workers/backtest.worker.ts', import.meta.url), { type: 'module' })
          worker.onmessage = (ev: MessageEvent<{ key: string; setups: RuleTest; box: RuleTest }>) => {
            setTests((prev) => ({ ...prev, [ev.data.key]: { setups: ev.data.setups, box: ev.data.box } }))
            worker?.terminate()
          }
          worker.onerror = () => setTestFailed(key)
          worker.postMessage({ key, candles, tf })
        })
        .catch(() => !dead && setTestFailed(key))
    }, 1500)
    return () => {
      dead = true
      window.clearTimeout(timer)
      worker?.terminate()
    }
  }, [sym, tf, testRun])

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
    if (!snap || !derived || snap.sym !== sym || snap.tf !== tf || !candlesMatchTimeframe(snap.candles, tf)) return
    // Saved candles paint instantly, but a setup built on them would use hours-old levels.
    if (candlesAreStale(snap.candles, tf)) return
    const lastBar = snap.candles.at(-1)!.time
    const dayPnlPct = book.startEquity ? (periodPnl(book.history, 86400000) / book.startEquity) * 100 : 0
    const weekPnlPct = book.startEquity ? (periodPnl(book.history, 7 * 86400000) / book.startEquity) * 100 : 0
    const brains = runDualBrain({
      candles: snap.candles,
      imbalance: bookImbalance(snap),
      cvd: snap.cvd,
      funding: snap.funding,
      oiChange: snap.oiHist.length > 1 ? snap.oiHist.at(-1)!.value - snap.oiHist[0]!.value : 0,
      regime: derived.regime.name,
      newsBias: newsBias(news),
      highImpactNews: news.some((n) => n.highImpact),
      sprint: settings.sprint,
    })
    const decided = brains.aligned && brains.direction !== 'WAIT' ? brains.direction : derived.side
    const gates = decided === derived.side ? derived.gates : evaluateGates({
      candles: snap.candles,
      side: decided,
      fundingHist: snap.fundingHist.length ? snap.fundingHist.map((p) => p.value) : [snap.funding],
      oiHist: snap.oiHist.length ? snap.oiHist.map((p) => p.value) : [snap.oi],
      cvdByVenue: snap.cvdByVenue,
      breakoutVenues: Object.keys(snap.cvdByVenue).length,
      sweepReclaimedBars: null,
      tp1: decided === 'LONG' ? snap.last * 1.006 : snap.last * 0.994,
      magnets: derived.levels.magnets.map((m) => m.price),
    })
    const stopGuess = decided === 'LONG' ? snap.last * 0.996 : snap.last * 1.004
    const governor = govern({
      equity: book.equity,
      entry: snap.last,
      stop: stopGuess,
      side: decided,
      requestedLeverage: settings.sprint ? settings.maxLev : Math.min(12, settings.maxLev),
      maxLeverage: settings.maxLev,
      riskPctOverride: settings.riskPct,
      regime: derived.regime.name,
      openRiskPct: book.positions.reduce((s, p) => s + (p.riskUsd / Math.max(book.equity, 1)) * 100, 0),
      correlatedSameDirection: book.positions.some((p) => p.side === decided),
      dayPnlPct,
      weekPnlPct,
      peakDrawdownPct: 0,
      lossStreak: 0,
      paperOnly: book.locked,
      dailyLockPct: settings.dailyLock,
    })
    const lockKey = `${sym}:${tf}:${setupEpoch}`
    const locked = lockRef.current
    if (locked && locked.key === lockKey && locked.setup.state === 'INVALIDATED' && locked.endedBar === lastBar) {
      setSetup(locked.setup)
      return
    }
    if (locked && locked.key === lockKey && !['INVALIDATED', 'CLOSED', 'EXPIRED'].includes(locked.setup.state)) {
      const refreshed = refreshLockedSetup(locked.setup, snap.last, derived.levels.atr, governor, Date.now(), TIMEFRAME_MS[tf])
      if (refreshed.state === 'INVALIDATED' || !['CLOSED', 'EXPIRED'].includes(refreshed.state)) {
        lockRef.current = { key: lockKey, setup: refreshed, endedBar: refreshed.state === 'INVALIDATED' ? lastBar : undefined }
        setSetup(refreshed)
        setScanner((rows) => [refreshed, ...rows.filter((r) => r.sym !== refreshed.sym)].slice(0, 8))
        return
      }
    }
    const built = buildSetup({
      sym,
      candles: snap.candles,
      side: decided,
      spread: derived.spread,
      feeBps: 4,
      slipBps: 2,
      funding: snap.funding,
      similarCount: wf ? wf.older.trades + wf.newest.trades : 0,
      gates,
      governor,
      regime: derived.regime.name,
      brains,
      sprint: settings.sprint,
      tf,
      mark: snap.last,
    })
    if (built) {
      lockRef.current = { key: lockKey, setup: built }
      setSetup(built)
      setScanner((rows) => [built, ...rows.filter((r) => r.sym !== built.sym)].slice(0, 8))
      setTicketSide(built.side)
      setTicketEntry(px(built.entry, 2))
      setTicketSl(px(built.sl, 2))
      setTicketTp(px(built.tps[0], 2))
      setTicketLev(built.governor?.leverage ?? 12)
    }
  }, [snap, derived, sym, tf, setupEpoch, wf, book, settings, news])

  useEffect(() => {
    timingRef.current = ''
  }, [sym, tf, setupEpoch])

  useEffect(() => {
    if (!setup) return
    const previous = timingRef.current
    timingRef.current = setup.timing
    if (previous === 'WAIT' && setup.timing === 'ACTIVE') {
      alertOnce(`${setup.id}:open`, `Entry open: ${setup.sym} ${setup.side} at ${px(setup.entry, 2)}`, settings.chime, guardRef.current('setups', setup.sym, setup.tf))
    }
    if (setup.timing === 'INVALIDATED' && previous && previous !== 'INVALIDATED') {
      alertOnce(`${setup.id}:invalid`, `Setup ended: ${setup.sym} broke ${px(setup.sl, 2)} before entry`, false)
    }
  }, [setup, settings.chime])

  useEffect(() => {
    setScanner((rows) => rows.map((row) => {
      const mark = row.sym === sym && snap?.last ? snap.last : quotes.find((q) => q.sym === row.sym)?.last
      if (!mark) return row
      return refreshLockedSetup(row, mark, Math.abs(row.entry - row.sl), row.governor, Date.now(), TIMEFRAME_MS[row.tf] ?? 900_000)
    }))
  }, [snap?.last, quotes, sym])

  useEffect(() => {
    const finished: SetupRecord[] = []
    for (const row of scanner) {
      const mark = row.sym === sym && snap?.last ? snap.last : quotes.find((q) => q.sym === row.sym)?.last
      if (!mark) continue
      const pos = book.positions.find((p) => p.sym === row.sym) ?? null
      const view = classifyEntry(row, mark, pos)
      const previous = entryStatusRef.current[row.id]
      if (previous && previous !== 'ENTRY OPEN' && view.status === 'ENTRY OPEN') {
        alertOnce(`${row.id}:open`, `Entry open: ${row.sym} ${row.side} at ${px(row.entryZone[0], 2)}–${px(row.entryZone[1], 2)}`, settings.chime, guardRef.current('setups', row.sym, row.tf))
      }
      entryStatusRef.current[row.id] = view.status
      if (view.finished) finished.push(row)
    }
    if (finished.length) {
      setSetupHistory((rows) => [...finished, ...rows.filter((row) => !finished.some((item) => item.id === row.id))].slice(0, 6))
    }
  }, [scanner, snap?.last, quotes, sym, book.positions, settings.chime])

  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= 1024)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    if (!snap) return
    if (prevLast.current != null && snap.last !== prevLast.current) setPriceFlash(snap.last > prevLast.current ? 'up' : 'down')
    prevLast.current = snap.last
    const id = window.setTimeout(() => setPriceFlash(''), 420)
    return () => window.clearTimeout(id)
  }, [snap?.last])

  useEffect(() => {
    let dead = false
    setMtf(TFS.map((item) => ({ tf: item.id, bias: '…' as const, score: null })))
    const pull = async () => {
      const rows = await Promise.all(TFS.map(async (item) => {
        try {
          const current = snapRef.current
          const reuse = item.id === tf && current?.sym === sym && current.tf === item.id && candlesMatchTimeframe(current.candles, item.id)
          const snapshot = reuse && current ? current : await loadVenue(sym, item.id)
          if (snapshot.sym !== sym || snapshot.tf !== item.id || !candlesMatchTimeframe(snapshot.candles, item.id) || snapshot.candles.length < 30) {
            return { tf: item.id, bias: '…' as const, score: null }
          }
          return { tf: item.id, ...timeframeBias(snapshot.candles) }
        } catch {
          return { tf: item.id, bias: '…' as const, score: null }
        }
      }))
      if (!dead) setMtf(rows)
    }
    void pull()
    const id = window.setInterval(() => void pull(), 30000)
    return () => {
      dead = true
      window.clearInterval(id)
    }
  }, [sym, tf])

  useEffect(() => {
    void loadHeadlines().then(setNews)
    const id = window.setInterval(() => void loadHeadlines().then(setNews), 120000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    if (!snap?.candles.length) return
    setBots(runBots(snap.candles, snap.funding))
  }, [barKey, snap?.funding])

  useEffect(() => {
    if (!snap || book.locked) return
    for (const bot of bots) {
      if (guardBlock('setups', sym, tf)) continue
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
  const liqPrices = overlays.liquidity ? ladder.flatMap((r) => [r.longLiq, r.shortLiq]) : []
  const overlayModel = useMemo(() => (snap?.candles.length ? buildOverlayModel(snap.candles) : null), [snap?.candles])
  const pulse = useMemo(() => {
    if (!snap || !overlayModel) return null
    const buy = nearest(overlayModel.zones.filter((z) => z.kind === 'buy'), (z) => (z.top + z.bottom) / 2, snap.last, 1)[0]
    const sell = nearest(overlayModel.zones.filter((z) => z.kind === 'sell'), (z) => (z.top + z.bottom) / 2, snap.last, 1)[0]
    const magnet = ladder.flatMap((r) => [r.longLiq, r.shortLiq]).sort((a, b) => Math.abs(a - snap.last) - Math.abs(b - snap.last))[0]
    const gauge = biasGauge((derived?.council ?? []).map((a) => (a.abstain ? 0 : a.stance)))
    return { buy, sell, magnet, gauge, pattern: overlayModel.pattern?.name ?? 'No pattern' }
  }, [snap, overlayModel, ladder, derived])
  const cvdSeries = useMemo(() => {
    if (!snap) return []
    // Market buys minus market sells per candle, from the exchange's own volume split.
    let run = 0
    return snap.candles.map((c) => {
      if (c.buyVolume != null) run += 2 * c.buyVolume - c.volume
      return run
    })
  }, [snap])

  const quote = (id: Sym) => {
    const q = quotes.find((row) => row.sym === id)
    return { last: id === sym && snap ? snap.last : q?.last, change: id === sym && snap ? snap.changePct : q?.changePct }
  }

  const openFromSetup = (row: SetupRecord, mark: number) => {
    const blocked = guardBlock('setups', row.sym, row.tf ?? tf)
    if (blocked) {
      flash(blocked)
      return
    }
    if (book.locked || !row.governor || row.governor.action === 'VETO' || row.status === 'VETO' || row.timing !== 'ACTIVE') {
      flash(book.locked ? 'Trading is locked' : row.timing === 'INVALIDATED' ? 'INVALIDATED — stop broke before entry' : row.timing === 'WAIT' ? entryBlock(row) || `WAIT FOR ENTRY — trigger ${px(row.entryZone[0], 2)}–${px(row.entryZone[1], 2)}` : 'Setup is not executable')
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
    if (pause) {
      flash(`Money Guard: ${pause}`)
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
    // A ticket filled from the Final answer has one target and follows that rule's exit.
    const trail = freshCall && ticketSide === freshCall.side && ticketSl === formatPrice(sym, freshCall.stop) && ticketTp === formatPrice(sym, freshCall.target) ? freshCall.rule : undefined
    persist(
      openPaper(book, {
        id: `ticket_${Date.now()}`,
        trail,
        sym,
        side: ticketSide,
        entry,
        qty,
        leverage: lev,
        sl,
        tps: trail ? [tp, tp, tp] : [tp, setup?.tps[1] ?? tp, setup?.tps[2] ?? tp],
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

  const runBacktest = () => setTestRun((n) => n + 1)

  const latestBox = useMemo(() => {
    if (!snap || snap.sym !== sym || snap.tf !== tf || candlesAreStale(snap.candles, tf)) return null
    return currentBox(snap.candles.slice(0, -1))
  }, [barKey, sym, tf])

  const pause = settings.guard ? pauseReason(book.history, book.startEquity) : ''
  /** Why Money Guard will not open a trade from this rule. Empty when it may. */
  const guardBlock = (rule: 'setups' | 'box', forSym: Sym, forTf: Timeframe): string => {
    if (!settings.guard) return ''
    if (pause) return pause
    const test = tests[`${forSym}:${forTf}`]?.[rule] ?? null
    if (test?.verdict === 'PROVEN') return ''
    return `Money Guard: ${guardMessage(rule === 'box' ? 'Black Box taps' : 'Setups', test)}`
  }
  guardRef.current = guardBlock

  // Alert on the live touch, not when the candle closes later.
  useEffect(() => {
    const box = latestBox?.box
    if (!box || latestBox?.outcome !== 'WAITING' || !snap?.live || snap.sym !== sym) return
    const tapped = box.state === 'BUY' ? snap.last <= box.entry && snap.last > box.stop : snap.last >= box.entry && snap.last < box.stop
    if (tapped) alertOnce(`box:${sym}:${tf}:${box.id}`, `Black Box ${box.state} tap (now active): ${sym} ${tf} at ${formatPrice(sym, box.entry)}`, settings.chime, guardRef.current('box', sym, tf))
  }, [latestBox, snap?.last, snap?.live])

  const goTo = (tab: (typeof MOBILE_TABS)[number]) => {
    setMobileTab(tab)
    window.scrollTo({ top: 0 })
  }
  const boxCard = (
    <BlackBoxCard
      sym={sym}
      tf={tf}
      box={latestBox?.box ?? null}
      outcome={latestBox?.outcome ?? 'WAITING'}
      mark={snap?.sym === sym ? snap.last : undefined}
      test={tests[`${sym}:${tf}`]?.box ?? null}
      failed={testFailed === `${sym}:${tf}`}
      blocked={guardBlock('box', sym, tf)}
      onUse={(box) => {
        setTicketSide(box.state === 'BUY' ? 'LONG' : 'SHORT')
        setTicketEntry(formatPrice(sym, snap?.last ?? box.entry))
        setTicketSl(formatPrice(sym, box.stop))
        setTicketTp(formatPrice(sym, box.target))
        goTo('Trade')
      }}
    />
  )

  const [calls, setCalls] = useState<Calls>(loadCalls)
  const [callFailed, setCallFailed] = useState<Partial<Record<CallKey, boolean>>>({})
  const callsRef = useRef(calls)
  callsRef.current = calls
  const symRef = useRef(sym)
  symRef.current = sym
  // Every coin is read from the same candles, so the answers do not depend on the chart being viewed.
  useEffect(() => {
    let dead = false
    let timer = 0
    const busy = new Set<CallKey>()
    const retryAt: Partial<Record<CallKey, number>> = {}
    const worker = new Worker(new URL('../workers/call.worker.ts', import.meta.url), { type: 'module' })
    const fresh = (key: CallKey, step: number) => Date.now() < (callsRef.current[key]?.call?.decidedAt ?? 0) + step
    const fail = (key: CallKey) => {
      busy.delete(key)
      retryAt[key] = Date.now() + 60_000
      if (!dead) setCallFailed((prev) => ({ ...prev, [key]: true }))
    }
    const trends: Partial<Record<Sym, { until: number; rows: Promise<Candle[]> }>> = {}
    const trendOf = (id: Sym) => {
      const kept = trends[id]
      if (kept && Date.now() < kept.until) return kept.rows
      const rows = loadHistory(id, '4h', 1)
      trends[id] = { until: Date.now() - (Date.now() % RULES.slow.step) + RULES.slow.step, rows }
      rows.catch(() => delete trends[id])
      return rows
    }
    // The coin on screen goes first, and two load at a time.
    const next = () => {
      if (dead) return
      window.clearTimeout(timer)
      let missing = false
      for (const job of [...JOBS.filter((row) => row.sym === symRef.current), ...JOBS]) {
        const key: CallKey = `${job.sym}:${job.rule}`
        const rule = RULES[job.rule]
        if (fresh(key, rule.step)) continue
        missing = true
        if (busy.size >= 2 || busy.has(key) || Date.now() < (retryAt[key] ?? 0)) continue
        busy.add(key)
        const candles = loadHistory(job.sym, rule.id === 'scalp' ? '15m' : rule.id === 'fast' ? '1h' : '4h', rule.pages)
        // Scalps need the 4-hour trend, which 15-minute candles do not reach back far enough to show.
        const trend = rule.id === 'scalp' ? trendOf(job.sym) : undefined
        Promise.all([candles, trend]).then(([rows, big]) => !dead && worker.postMessage({ ...job, candles: rows, trend: big })).catch(() => {
          fail(key)
          next()
        })
      }
      // Look again just after the next 15-minute candle closes, or sooner if something is still missing.
      timer = window.setTimeout(next, missing ? 15_000 : RULES.scalp.step - (Date.now() % RULES.scalp.step) + 4000)
    }
    worker.onmessage = (ev: MessageEvent<{ sym: Sym; rule: RuleId } & CoinCall>) => {
      if (dead) return
      const { sym: id, rule, ...row } = ev.data
      const key: CallKey = `${id}:${rule}`
      if (!row.call || Date.now() >= row.call.decidedAt + RULES[rule].step) fail(key)
      else {
        busy.delete(key)
        setCallFailed((prev) => ({ ...prev, [key]: false }))
      }
      callsRef.current = { ...callsRef.current, [key]: row }
      setCalls(callsRef.current)
      try {
        localStorage.setItem(CALLS_KEY, JSON.stringify(callsRef.current))
      } catch {
        /* storage full or blocked: the answers are loaded again next time */
      }
      next()
    }
    timer = window.setTimeout(next, 600)
    // Timers sleep with the phone, so old answers are renewed as soon as the app is opened again.
    const onVisible = () => document.visibilityState === 'visible' && next()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      dead = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      worker.terminate()
    }
  }, [])

  const allSetups = rankSetups(SYMS, calls, marks, pause, settings.guard)
  const practiceScalps = rankScalps(SYMS, calls, marks, pause, settings.guard)
  // Big trades on 4H and 1D, fast trades on 1H, practice scalps on the smaller charts.
  const ruleId: RuleId = ruleForChart(tf)
  const setups = allSetups
  const rawCall = calls[`${sym}:${ruleId}`]?.call ?? null
  // An answer more than one candle old is not an answer.
  const freshCall = rawCall && isFresh(rawCall) ? rawCall : null
  const callTest = calls[`${sym}:${ruleId}`]?.test ?? null
  const callLive = snap?.sym === sym ? snap.last : undefined
  const callNow = freshCall ? callStatus(freshCall, callTest, pause, settings.guard, callLive) : null
  const openSetups = allSetups.filter((row) => row.status === 'NOW' && row.call.rule !== 'scalp')
  const openKey = openSetups.map((row) => `${row.sym}:${row.call.rule}:${row.call.since}`).join()
  const announced = useRef(new Set<string>())
  useEffect(() => {
    if (!settings.guard) return
    for (const row of openSetups) {
      const key = `${row.sym}:${row.call.rule}:${row.call.since}`
      if (announced.current.has(key)) continue
      announced.current.add(key)
      alertOnce(`call:${key}`, `Setup open: ${row.sym} ${sideWord(row.call.side)}, ${row.call.rule === 'slow' ? 'big trade on 4H' : 'fast trade on 1H'}`, settings.chime)
    }
  }, [openKey, settings.guard])

  // Stops and targets are watched on every coin with a paper trade, not only the one on screen.
  useEffect(() => {
    setBook((prev) => {
      const next = markBook(prev, marks, '')
      if (next !== prev) saveBook(next)
      return next
    })
  }, [quotes])

  // A paper trade opened from the Final answer ends the way the rule was tested: on a candle close beyond the exit line.
  useEffect(() => {
    let next = book
    for (const pos of book.positions) {
      const call = pos.trail ? calls[`${pos.sym}:${pos.trail === true ? 'slow' : pos.trail}`]?.call : null
      const mark = marks[pos.sym]
      if (!call || !mark || call.decidedAt <= pos.openedAt) continue
      const over = call.rule === 'scalp' ? call.decidedAt - pos.openedAt >= RULES.scalp.maxHold! * RULES.scalp.step : pos.side === 'LONG' ? call.close < call.channel[0] : call.close > call.channel[1]
      if (over) next = closePaper(next, pos.id, mark, 'TREND EXIT', '')
    }
    if (next !== book) persist(next)
  }, [calls, book, quotes])

  const planSpec = freshCall && callLive && planConfirmed(freshCall) && callNow !== 'STOPPED OUT' && callNow !== 'TOO LATE'
    ? { side: freshCall.side, zone: freshCall.zone, stop: freshCall.stop, target: freshCall.target, price: callLive, active: callNow === 'NOW' && ruleId !== 'scalp', targetName: ruleId === 'scalp' ? 'TARGET' : 'BIG TARGET', first: freshCall.first }
    : null

  const setupsCard = (
    <SetupsCard
      rows={setups}
      scalps={practiceScalps}
      loading={JOBS.filter((job) => job.rule !== 'scalp' && !calls[`${job.sym}:${job.rule}`]).length}
      coins={COINS}
      calls={calls}
      sym={sym}
      rule={ruleId}
      riskPct={settings.riskPct}
      onRisk={(riskPct) => {
        setSettings((prev) => ({ ...prev, riskPct, riskChosen: true }))
        setTicketRisk(riskPct)
      }}
      onOpen={(id, nextRule) => {
        switchMarket(id, chartForRule(nextRule))
        goTo('Chart')
      }}
    />
  )

  const callCard = (
    <CallCard
      sym={sym}
      call={freshCall}
      test={callTest}
      failed={Boolean(callFailed[`${sym}:${ruleId}`])}
      rule={ruleId}
      pause={pause}
      guardOn={settings.guard}
      mark={callLive}
      riskPct={settings.riskPct}
      leverage={settings.leverage}
      onLeverage={(leverage) => setSettings((prev) => ({ ...prev, leverage }))}
      onUse={(call) => {
        setTicketLev(Math.min(settings.leverage, settings.maxLev, leverageCheck(sym, settings.leverage, call.side, call.entry, call.stop).safe))
        setTicketRisk(settings.riskPct)
        setTicketSide(call.side)
        setTicketEntry(formatPrice(sym, snap?.last ?? call.entry))
        setTicketSl(formatPrice(sym, call.stop))
        setTicketTp(formatPrice(sym, call.target))
        goTo('Trade')
      }}
    />
  )

  const guardCard = (
    <MoneyGuardCard
      sym={sym}
      tf={tf}
      setups={tests[`${sym}:${tf}`]?.setups ?? null}
      box={tests[`${sym}:${tf}`]?.box ?? null}
      failed={testFailed === `${sym}:${tf}`}
      pause={pause}
      on={settings.guard}
      onToggle={() => setSettings((prev) => ({ ...prev, guard: !prev.guard }))}
    />
  )

  const signals = SCANNED.map((id) => scanner.find((row) => row.sym === id)).filter((row): row is SetupRecord => Boolean(row))
  const chartSetup = (() => {
    const selected = selectedSetupId ? scanner.find((row) => row.id === selectedSetupId && row.sym === sym && row.tf === tf) : null
    const candidate = selected || setup
    return candidate && candidate.sym === sym && candidate.tf === tf && !['INVALIDATED', 'CLOSED', 'EXPIRED'].includes(candidate.state) ? candidate : null
  })()
  const markFor = (id: Sym) => (id === sym && snap ? snap.last : quotes.find((row) => row.sym === id)?.last)
  const activeRows = signals.filter((row) => {
    const mark = markFor(row.sym)
    if (!mark) return true
    return !classifyEntry(row, mark, book.positions.find((p) => p.sym === row.sym) ?? null).finished
  })
  const openActivePanel = (row: SetupRecord) => {
    switchMarket(row.sym, row.tf)
    // Lock the tapped setup in, so the chart shows these levels and not a freshly built one.
    lockRef.current = { key: `${row.sym}:${row.tf}:${setupEpoch}`, setup: row }
    setSelectedSetupId(row.id)
    setSetup(row)
    goTo('Chart')
  }
  const activePanel = (
    <ActiveSetupsPanel
      rows={activeRows}
      history={setupHistory}
      selectedId={selectedSetupId || chartSetup?.id || ''}
      showAll={showAllSetups}
      onShowAll={setShowAllSetups}
      markFor={markFor}
      lockFor={(row) => guardBlock('setups', row.sym, row.tf ?? tf)}
      positions={book.positions}
      onPick={openActivePanel}
    />
  )
  const chartBlock = (
    <div className={`glass min-w-0 overflow-hidden ${chartExpanded ? 'fixed inset-x-0 top-0 z-50 h-dvh pb-[env(safe-area-inset-bottom)] lg:relative lg:z-auto' : 'relative h-[50dvh] min-h-[340px] rounded-2xl'} lg:h-[calc(100dvh-280px)] lg:min-h-[420px]`}>
      {snap?.sym === sym && snap.candles.length && snap.tf === tf && candlesMatchTimeframe(snap.candles, tf) ? (
        <ErrorBoundary label="chart" onReload={() => setTf((current) => current)}>
        <ChartPane
          chartKey={`${sym}:${tf}`}
          chartSym={sym}
          showSubPanes={showSub}
          expanded={chartExpanded}
          onExpand={() => setChartExpanded((v) => !v)}
          candles={snap.candles}
          setup={chartSetup}
          extraSetups={showAllSetups ? scanner.filter((row) => row.sym === sym && row.id !== chartSetup?.id) : []}
          liqPrices={liqPrices}
          cvd={cvdSeries}
          oi={snap.oiHist.length ? snap.oiHist : snap.candles.map((c) => ({ time: c.time, value: snap.oi || 1 }))}
          funding={snap.fundingHist.length ? snap.fundingHist : [{ time: snap.candles.at(-1)!.time, value: snap.funding }]}
          overlays={overlays}
          plan={planSpec}
          planStatus={freshCall && callNow ? (callNow === 'NOW' ? `${statusText(freshCall, callNow)} · in zone` : planConfirmed(freshCall) ? `${sideWord(freshCall.side)} · ${statusText(freshCall, callNow)}` : `${sideWord(freshCall.side)} · WAITING · ${freshCall.waitingFor}`) : ''}
          // A box for the other side would argue with the plan, so its text is left out.
          boxStatus={latestBox && (!freshCall || (latestBox.box.state === 'BUY') === (freshCall.side === 'LONG')) ? boxStatusText(latestBox, snap.last, Boolean(guardBlock('box', sym, tf))) : ''}
        />
        </ErrorBoundary>
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-[#8A94A6]">Loading {sym} market…</div>
      )}
      {snap?.candles.length && candlesAreStale(snap.candles, tf) ? <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 text-center text-xs text-[#FFB800]">Updating candles…</div> : null}
    </div>
  )

  return (
    <div className="min-h-dvh w-full max-w-[100vw] overflow-x-hidden pb-[calc(9rem+env(safe-area-inset-bottom))] text-[#F3F6FA] lg:pb-4">
      <header className="sticky top-0 z-20 border-b border-[rgba(148,163,184,0.14)] bg-[#05070D]/80 px-3 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] backdrop-blur-xl lg:px-4">
        <div className="flex h-[52px] items-center gap-2 lg:hidden">
          <button className="glass flex min-w-0 items-center gap-2 rounded-xl px-3 py-2" onClick={() => setMarketOpen(true)}>
            <span className="text-sm font-semibold">{sym}/USDT</span>
            <span data-live-price="1" className={`num text-sm ${priceFlash === 'up' ? 'flash-up' : priceFlash === 'down' ? 'flash-down' : ''}`}>{snap ? formatPrice(sym, snap.last) : '—'}</span>
            <span data-market-badge="1" className="rounded-full bg-[#00D9FF]/12 px-1.5 py-0.5 text-[10px] text-[#00D9FF]">{snap?.market ?? 'PERP'}</span>
            <span className={`num rounded-full px-2 py-0.5 text-[11px] ${(snap?.changePct ?? 0) >= 0 ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#FF3B6B]/12 text-[#FF3B6B]'}`}>
              {snap && Number.isFinite(snap.changePct) ? `${snap.changePct.toFixed(2)}%` : '—'}
            </span>
          </button>
          <span className="ml-auto flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-[#8A94A6]">
            <span className={`h-2 w-2 rounded-full ${snap?.live ? 'pulse-dot bg-[#00F5A0]' : 'bg-[#8A94A6]'}`} />
            {snap?.live ? 'LIVE' : 'DELAYED'}
          </span>
          <button className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#171E2B] text-[#8A94A6]" aria-label="Settings" onClick={() => setSettingsOpen(true)}><SettingsIcon size={18} /></button>
        </div>
        {news.some((n) => n.highImpact) ? (
          <button className="mt-1 block w-full truncate rounded-full bg-[#FFB800]/12 px-3 py-1 text-left text-[11px] text-[#FFB800]" onClick={() => setMobileTab('AI Brain')}>
            {news.find((n) => n.highImpact)?.title}
          </button>
        ) : null}
        <div className="hidden items-center gap-3 lg:flex">
          <div className="flex items-center gap-2 pr-2">
            <span className={`h-2 w-2 rounded-full ${snap?.live ? 'pulse-dot bg-[#00F5A0] shadow-[0_0_10px_#00F5A0]' : 'bg-[#8A94A6]'}`} />
            <span className="text-sm font-semibold tracking-[0.16em]">JIMMY</span>
            <span className="text-[11px] text-[#8A94A6]">{snap?.live ? `LIVE ${snap.latencyMs}ms` : 'CACHED'}</span>
          </div>
          {SYMS.map((id) => {
            const q = quote(id)
            return (
              <button key={id} onClick={() => switchMarket(id)} className={`rounded-xl px-3 py-2 text-left ${sym === id ? 'bg-[#101826] shadow-[0_0_16px_rgba(0,217,255,0.18)]' : 'glass'}`}>
                <div className="text-xs font-semibold">{id}</div>
                <div className="num text-xs text-[#8A94A6]">
                  <span data-live-price={id === sym ? '1' : undefined}>{q.last ? formatPrice(id, q.last) : '—'}</span>{' '}
                  {id === sym ? <span data-market-badge="1" className="text-[10px] text-[#00D9FF]">{snap?.market ?? 'PERP'}</span> : null}{' '}
                  <span className={(q.change ?? 0) >= 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{q.change == null ? '' : `${q.change.toFixed(2)}%`}</span>
                </div>
              </button>
            )
          })}
          <div className="num glass ml-auto rounded-xl px-3 py-2 text-xs">
            Equity ${equity.toFixed(2)} · <span className={openPnl >= 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{openPnl >= 0 ? '+' : ''}{openPnl.toFixed(2)}</span>
          </div>
          {news.some((n) => n.highImpact) ? <button className="rounded-full bg-[#FFB800]/12 px-3 py-2 text-xs text-[#FFB800]" onClick={() => setDeskTab('AI Council')}>Macro alert</button> : null}
          <button className="rounded-xl bg-[#FF3B6B]/12 px-3 py-2 text-xs font-semibold text-[#FF3B6B]" onClick={killAll}>Kill Switch</button>
          <button className="h-9 w-9 rounded-xl bg-[#171E2B]" aria-label="Settings" onClick={() => setSettingsOpen(true)}>⚙</button>
        </div>
      </header>

      {error ? <div className="px-3 py-2 text-sm text-[#FFB800]">{error}</div> : null}

      {!wide ? <div className="px-3 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]" data-mobile-scroll="1">
        {mobileTab === 'Chart' && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="grid min-w-0 flex-1 grid-cols-6 gap-1">
                {TFS.map((item) => {
                  const bias = mtf.find((row) => row.tf === item.id)
                  return (
                    <button key={item.id} data-tf={item.id} data-mtf-score={bias?.score ?? ''} onClick={() => switchMarket(sym, item.id)} className={`flex h-11 flex-col items-center justify-center rounded-xl ${tf === item.id ? 'bg-[#00F5A0]/12 ring-1 ring-[#00F5A0]/40' : 'bg-[#101826]'}`}>
                      <span className={`text-[13px] font-semibold ${tf === item.id ? 'text-[#00F5A0]' : 'text-[#F3F6FA]'}`}>{item.label}</span>
                      <span className={`text-[10px] ${bias?.bias === 'Bull' ? 'text-[#00F5A0]' : bias?.bias === 'Bear' ? 'text-[#FF3B6B]' : 'text-[#8A94A6]'}`}>{bias?.score == null ? '…' : `${bias.bias} ${bias.score}`}</span>
                    </button>
                  )
                })}
              </div>
              <button aria-label="Indicators" aria-expanded={indicatorsOpen} className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${indicatorsOpen ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#101826] text-[#8A94A6]'}`} onClick={() => setIndicatorsOpen((v) => !v)}><SlidersHorizontal size={18} /></button>
            </div>
            {indicatorsOpen ? <IndicatorSheet overlays={overlays} setOverlays={setOverlays} showSub={showSub} setShowSub={setShowSub} /> : null}
            {chartBlock}
            {callCard}
            {setupsCard}
            {guardCard}
            {boxCard}
            {activePanel}
            <PulseHud pulse={pulse} last={snap?.last} />
            <LiqHeatmap last={snap?.last} ladder={ladder} />
            <ModeToggle sprint={settings.sprint} onChange={(sprint) => { setSettings((prev) => ({ ...prev, sprint })); setSetupEpoch((n) => n + 1) }} />
            <SignalSummary locked={setup ? guardBlock('setups', setup.sym, setup.tf ?? tf) : ''} setup={setup} snap={snap} equity={equity} sprint={settings.sprint} onRefresh={() => setSetupEpoch((n) => n + 1)} onTrade={() => setup && snap && openFromSetup(setup, snap.last)} />
          </div>
        )}
        {mobileTab === 'Signals' && (
          <div className="space-y-3">
            {setupsCard}
            <h2 className="pt-1 text-sm font-semibold">Ideas from single charts</h2>
            {signals.map((row) => (
              <SignalCard key={row.id} locked={guardBlock('setups', row.sym, row.tf ?? tf)} row={row} quote={quote(row.sym)} wf={tests[`${row.sym}:${row.tf}`]?.setups ?? null} equity={equity} sprint={settings.sprint} onChart={() => openActivePanel(row)} onTrade={() => openFromSetup(row, quote(row.sym).last ?? row.entry)} />
            ))}
            {!signals.length ? <p className="text-sm text-[#8A94A6]">Scanning markets…</p> : null}
          </div>
        )}
        {mobileTab === 'Trade' && (
          <div className="space-y-3">
            <ModeToggle sprint={settings.sprint} onChange={(sprint) => { setSettings((prev) => ({ ...prev, sprint })); setSetupEpoch((n) => n + 1) }} />
            <TradeTicket side={ticketSide} setSide={setTicketSide} lev={ticketLev} setLev={setTicketLev} risk={ticketRisk} setRisk={setTicketRisk} entry={ticketEntry} setEntry={setTicketEntry} sl={ticketSl} setSl={setTicketSl} tp={ticketTp} setTp={setTicketTp} setup={setup} equity={book.equity} maxLev={settings.maxLev} riskGuard={settings.riskGuard} liveMark={snap ? formatPrice(sym, snap.last) : '—'} onOpen={openTicket} />
            {setup ? <SprintImpact setup={setup} equity={equity} /> : null}
            <BookPanel snap={snap} ladder={ladder} />
          </div>
        )}
        {mobileTab === 'Positions' && (
          <div className="space-y-3">
            <ModeToggle sprint={settings.sprint} onChange={(sprint) => { setSettings((prev) => ({ ...prev, sprint })); setSetupEpoch((n) => n + 1) }} />
            <SprintTracker equity={equity} history={book.history} winRate={wf?.winRate ?? 0} payoff={wf?.payoff ?? 0} riskPct={settings.riskPct} leverage={setup?.governor?.leverage ?? 5} />
            <PositionsPanel book={book} equity={equity} openPnl={openPnl} winRate={winRate} marks={marks} view={posView} setView={setPosView} onKill={killAll} onUnlock={() => persist({ ...book, locked: false })} onClose={(id) => persist(closePaper(book, id, marks[book.positions.find((p) => p.id === id)?.sym ?? sym] ?? 0, 'MANUAL', setup?.regime ?? ''))} onBe={(id) => persist(moveStopToBe(book, id))} />
            <CompoundCard start={100} winRate={wf?.winRate ?? 0} payoff={wf?.payoff ?? 0} riskPct={settings.riskPct} leverage={setup?.governor?.leverage ?? 5} equity={equity} />
          </div>
        )}
        {mobileTab === 'AI Brain' && (
          <div className="space-y-3">
            <ModeToggle sprint={settings.sprint} onChange={(sprint) => { setSettings((prev) => ({ ...prev, sprint })); setSetupEpoch((n) => n + 1) }} />
            <DualBrainCenter setup={setup} council={derived?.council ?? []} audit={audit} busy={auditBusy} equity={equity} sprint={settings.sprint} onAudit={() => void runAudit()} />
            <BrainPanel council={derived?.council ?? []} gates={derived?.gates ?? []} setup={setup} wf={wf} onRun={runBacktest} />
            <NewsPanel news={news} />
            <BotPanel bots={bots} auto={botAuto} onToggle={(id) => setBotAuto((prev) => { const next = { ...prev, [id]: !prev[id] }; localStorage.setItem('jimmy.bots', JSON.stringify(next)); return next })} />
            <CompoundCard start={100} winRate={wf?.winRate ?? 0} payoff={wf?.payoff ?? 0} riskPct={settings.riskPct} leverage={setup?.governor?.leverage ?? 5} equity={equity} />
          </div>
        )}
      </div> : null}

      {wide ? <div className="grid gap-3 px-4 pt-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(240px,0.5fr)_minmax(280px,0.62fr)]">
        <div className="min-w-0 space-y-3">
          <div className="flex items-center gap-2">
            {TFS.map((item) => (
              <button key={item.id} data-tf={item.id} onClick={() => switchMarket(sym, item.id)} className={`rounded-full px-3 py-1.5 text-xs ${tf === item.id ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'glass text-[#8A94A6]'}`}>{item.label}</button>
            ))}
            <button className="rounded-full glass px-3 py-1.5 text-xs" onClick={() => setIndicatorsOpen((v) => !v)}>Indicators</button>
            <button className={`rounded-full px-3 py-1.5 text-xs ${showSub ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'glass text-[#8A94A6]'}`} onClick={() => setShowSub((v) => !v)}>Sub-panes</button>
          </div>
          <OverlayChips overlays={overlays} setOverlays={setOverlays} />
          <MtfStrip rows={mtf} active={tf} onPick={(next) => switchMarket(sym, next)} />
          {indicatorsOpen ? <IndicatorSheet overlays={overlays} setOverlays={setOverlays} showSub={showSub} setShowSub={setShowSub} /> : null}
          {chartBlock}
          <PulseHud pulse={pulse} last={snap?.last} />
          <LiqHeatmap last={snap?.last} ladder={ladder} />
          <div className="glass rounded-2xl p-3">
            <div className="mb-2 flex gap-2 overflow-x-auto">
              {DESK_TABS.map((tab) => (
                <button key={tab} onClick={() => setDeskTab(tab)} className={`rounded-full px-3 py-1 text-xs ${deskTab === tab ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'text-[#8A94A6]'}`}>{tab}</button>
              ))}
            </div>
            {deskTab === 'Positions' && <div className="space-y-3"><SprintTracker equity={equity} history={book.history} winRate={wf?.winRate ?? 0} payoff={wf?.payoff ?? 0} riskPct={settings.riskPct} leverage={setup?.governor?.leverage ?? 5} /><PositionsPanel book={book} equity={equity} openPnl={openPnl} winRate={winRate} marks={marks} view={posView} setView={setPosView} onKill={killAll} onUnlock={() => persist({ ...book, locked: false })} onClose={(id) => persist(closePaper(book, id, marks[book.positions.find((p) => p.id === id)?.sym ?? sym] ?? 0, 'MANUAL', setup?.regime ?? ''))} onBe={(id) => persist(moveStopToBe(book, id))} /></div>}
            {deskTab === 'Signals Scanner' && <div className="grid gap-2">{signals.map((row) => <SignalCard key={row.id} locked={guardBlock('setups', row.sym, row.tf ?? tf)} row={row} quote={quote(row.sym)} wf={tests[`${row.sym}:${row.tf}`]?.setups ?? null} equity={equity} sprint={settings.sprint} onChart={() => switchMarket(row.sym, row.tf)} onTrade={() => openFromSetup(row, quote(row.sym).last ?? row.entry)} />)}</div>}
            {deskTab === 'Backtest Lab' && <BacktestCard wf={wf} onRun={runBacktest} />}
            {deskTab === 'History' && <HistoryList book={book} />}
            {deskTab === 'AI Council' && (
              <div className="space-y-3">
                <DualBrainCenter setup={setup} council={derived?.council ?? []} audit={audit} busy={auditBusy} equity={equity} sprint={settings.sprint} onAudit={() => void runAudit()} />
                <BrainPanel council={derived?.council ?? []} gates={derived?.gates ?? []} setup={setup} wf={wf} onRun={runBacktest} />
                <NewsPanel news={news} />
                <BotPanel bots={bots} auto={botAuto} onToggle={(id) => setBotAuto((prev) => { const next = { ...prev, [id]: !prev[id] }; localStorage.setItem('jimmy.bots', JSON.stringify(next)); return next })} />
              </div>
            )}
          </div>
        </div>
        <div className="space-y-3">
          {callCard}
          {setupsCard}
          {guardCard}
          {boxCard}
          {activePanel}
          <BookPanel snap={snap} ladder={ladder} />
        </div>
        <div className="space-y-3">
          <ModeToggle sprint={settings.sprint} onChange={(sprint) => { setSettings((prev) => ({ ...prev, sprint })); setSetupEpoch((n) => n + 1) }} />
          <SignalSummary locked={setup ? guardBlock('setups', setup.sym, setup.tf ?? tf) : ''} setup={setup} snap={snap} equity={equity} sprint={settings.sprint} onRefresh={() => setSetupEpoch((n) => n + 1)} onTrade={() => setup && snap && openFromSetup(setup, snap.last)} />
          <TradeTicket side={ticketSide} setSide={setTicketSide} lev={ticketLev} setLev={setTicketLev} risk={ticketRisk} setRisk={setTicketRisk} entry={ticketEntry} setEntry={setTicketEntry} sl={ticketSl} setSl={setTicketSl} tp={ticketTp} setTp={setTicketTp} setup={setup} equity={book.equity} maxLev={settings.maxLev} riskGuard={settings.riskGuard} liveMark={snap ? formatPrice(sym, snap.last) : '—'} onOpen={openTicket} />
        </div>
      </div> : null}

      <nav className="bottom-nav fixed inset-x-0 bottom-0 z-30 lg:hidden">
        <div className="grid h-14 grid-cols-5" data-bottom-nav="1">
          {MOBILE_TABS.map((tab) => (
            <button key={tab} onClick={() => goTo(tab)} className={`relative flex flex-col items-center justify-center gap-1 text-[10px] ${mobileTab === tab ? 'text-[#00F5A0]' : 'text-[#8A94A6]'}`}>
              {mobileTab === tab ? <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-[#00F5A0]" /> : null}
              <TabIcon tab={tab} />
              {tab}
            </button>
          ))}
        </div>
      </nav>

      {marketOpen ? (
        <div className="fixed inset-0 z-40 bg-black/60 p-4" onClick={() => setMarketOpen(false)}>
          <div className="glass mt-10 max-h-[80dvh] space-y-2 overflow-y-auto rounded-2xl p-3" onClick={(e) => e.stopPropagation()}>
            {SYMS.map((id) => {
              const q = quote(id)
              return (
                <button key={id} className="flex w-full items-center justify-between rounded-xl bg-[#171E2B] px-3 py-3" onClick={() => { switchMarket(id); setMarketOpen(false) }}>
                  <span className="font-semibold">{id}/USDT</span>
                  <span className="num text-sm">{q.last ? formatPrice(id, q.last) : '—'}</span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}

      {settingsOpen ? (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-3 lg:items-center">
          <div className="glass w-full max-w-md space-y-3 rounded-2xl p-4 text-sm">
            <div className="text-base font-semibold">Settings</div>
            <label className="block text-[#8A94A6]">Risk per trade %
              <input className="num mt-1 h-10 w-full rounded-xl bg-[#171E2B] px-3" type="number" step="0.05" value={settings.riskPct} onChange={(e) => setSettings({ ...settings, riskPct: Number(e.target.value), riskChosen: true })} />
            </label>
            <label className="block text-[#8A94A6]">Max leverage
              <input className="num mt-1 h-10 w-full rounded-xl bg-[#171E2B] px-3" type="number" value={settings.maxLev} onChange={(e) => setSettings({ ...settings, maxLev: Math.min(50, Number(e.target.value)) })} />
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={settings.challenge} onChange={(e) => setSettings({ ...settings, challenge: e.target.checked })} /> $100 challenge preset</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={settings.riskGuard} onChange={(e) => setSettings({ ...settings, riskGuard: e.target.checked })} /> Risk Guard caps leverage</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={settings.chime} onChange={(e) => setSettings({ ...settings, chime: e.target.checked })} /> Chime when the entry zone goes live</label>
            <label className="block text-[#8A94A6]">Binance API gateway URL
              <input className="mt-1 h-10 w-full rounded-xl bg-[#171E2B] px-3" value={settings.gateway} onChange={(e) => setSettings({ ...settings, gateway: e.target.value })} />
            </label>
            <p className="text-xs text-[#8A94A6]">Live API keys stay in server/gateway/.env and never in browser storage.</p>
            <div className="rounded-xl bg-[#101826] p-3">
              <div className="text-sm font-semibold">Live LLM API connectors</div>
              <p className="mt-1 text-xs text-[#8A94A6]">Optional. Keys stay only in this browser’s localStorage and are never sent to Jimmy servers. The quantitative Claude × Grok engine runs live with zero keys.</p>
              <label className="mt-2 block text-xs text-[#8A94A6]">Anthropic Claude API key
                <input className="mt-1 h-10 w-full rounded-xl bg-[#171E2B] px-3" type="password" autoComplete="off" value={llmKeys.claude} onChange={(e) => setLlmKeys({ ...llmKeys, claude: e.target.value })} />
              </label>
              <label className="mt-2 block text-xs text-[#8A94A6]">xAI Grok API key
                <input className="mt-1 h-10 w-full rounded-xl bg-[#171E2B] px-3" type="password" autoComplete="off" value={llmKeys.grok} onChange={(e) => setLlmKeys({ ...llmKeys, grok: e.target.value })} />
              </label>
            </div>
            <p className="text-xs text-[#FFB800]">Gateway: {gatewayHealth}</p>
            <div className="flex flex-wrap gap-2">
              <button className="rounded-xl bg-[#00F5A0] px-3 py-2 text-sm font-semibold text-[#05070D]" onClick={() => { localStorage.setItem('jimmy.settings', JSON.stringify(settings)); saveLlmKeys(llmKeys); setSettingsOpen(false) }}>Save</button>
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
      {toast ? <div className="pointer-events-none fixed left-1/2 top-[calc(4.75rem+env(safe-area-inset-top))] z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl border border-white/10 bg-[#171E2B] px-4 py-2 text-center text-sm shadow-xl lg:bottom-6 lg:top-auto">{toast}</div> : null}
    </div>
  )
}

function boxStatusText(now: { box: BlackBox; outcome: BoxOutcome }, mark: number, locked: boolean): string {
  const { text } = headline(now.box, now.outcome, isTouching(now.box, mark), locked)
  return text === 'NOT ACTIVE' ? `NOT ACTIVE · wait for ${now.box.state} box tap` : text === 'WAIT' ? '' : text
}

function ActiveSetupsPanel({
  rows,
  history,
  selectedId,
  showAll,
  onShowAll,
  markFor,
  lockFor,
  positions,
  onPick,
}: {
  lockFor: (row: SetupRecord) => string
  rows: SetupRecord[]
  history: SetupRecord[]
  selectedId: string
  showAll: boolean
  onShowAll: (value: boolean) => void
  markFor: (id: Sym) => number | undefined
  positions: PaperBook['positions']
  onPick: (row: SetupRecord) => void
}) {
  return (
    <section data-active-setups="1" className="glass rounded-2xl p-3">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-sm font-semibold">Ideas from single charts</h2>
        <button className={`ml-auto rounded-full px-2 py-1 text-[11px] ${showAll ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#171E2B] text-[#8A94A6]'}`} onClick={() => onShowAll(!showAll)}>
          Show all on chart
        </button>
      </div>
      <p className="mb-2 text-[11px] text-[#8A94A6]">Each looks at one timeframe only, so they can disagree. The final answer above weighs them together.</p>
      <div className="space-y-2">
        {rows.map((row) => {
          const mark = markFor(row.sym)
          const pos = positions.find((p) => p.sym === row.sym) ?? null
          const raw = mark ? classifyEntry(row, mark, pos) : null
          const lock = raw?.status === 'ENTRY OPEN' ? lockFor(row) : ''
          const view = raw && lock ? { ...raw, status: 'LOCKED' as const, detail: `In the zone, but do not enter. ${lock}` } : raw
          const glow = view?.status === 'ENTRY OPEN' ? (row.side === 'LONG' ? 'shadow-[0_0_16px_rgba(0,245,160,0.35)]' : 'shadow-[0_0_16px_rgba(255,59,107,0.35)]') : ''
          return (
            <button
              key={row.id}
              data-setup-row={row.sym}
              onClick={() => onPick(row)}
              className={`w-full rounded-xl bg-[#101826] p-2 text-left ${glow} ${selectedId === row.id ? 'ring-1 ring-[#00D9FF]' : ''}`}
            >
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold">{row.sym}</span>
                <span className={row.side === 'LONG' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{row.side}</span>
                <span className="text-[#8A94A6]">{row.tf}</span>
                <span className={`ml-auto font-semibold ${view?.status === 'ENTRY OPEN' ? 'text-[#00F5A0]' : view?.status === 'IN TRADE' ? 'text-[#00D9FF]' : 'text-[#FFB800]'}`}>{view?.status ?? 'SCANNING'}</span>
              </div>
              <div className="num mt-1 grid grid-cols-2 gap-x-2 text-[11px] text-[#8A94A6]">
                <span>Zone {px(row.entryZone[0], 2)}–{px(row.entryZone[1], 2)}</span>
                <span>Live {mark ? formatPrice(row.sym, mark) : '—'}</span>
                <span>SL {px(row.sl, 2)}</span>
                <span>TP {row.tps.map((tp) => (tp >= 1000 ? px(tp, 0) : px(tp, 2))).join(' / ')}</span>
                {view?.rMultiple != null && pos ? <span>P&L {view.rMultiple >= 0 ? '+' : ''}{view.rMultiple.toFixed(2)}R</span> : null}
              </div>
              <p className="mt-1 text-[11px] text-[#8A94A6]">{view?.detail ?? 'Waiting for a live price'}</p>
            </button>
          )
        })}
        {!rows.length ? <p className="text-xs text-[#8A94A6]">Scanning BTC, ETH, SOL, and XAU…</p> : null}
      </div>
      {history.length ? (
        <div className="mt-3 border-t border-white/5 pt-2">
          <div className="text-[11px] text-[#8A94A6]">Finished</div>
          <div className="mt-1 flex flex-wrap gap-1">
            {history.map((row) => (
              <span key={row.id} className="rounded-full bg-[#171E2B] px-2 py-1 text-[10px] text-[#8A94A6]">{row.sym} {row.side} · done</span>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  )
}

function playEntryChime() {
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

function timingLabel(setup: SetupRecord, locked = ''): string {
  if (setup.timing === 'INVALIDATED') return 'INVALIDATED'
  if (locked && setup.timing === 'ACTIVE') return 'LOCKED'
  if (setup.timing === 'ACTIVE') return 'ENTER NOW · ACTIVE'
  return 'WAIT FOR ENTRY'
}

function EntryTiming({ setup, mark, locked }: { setup: SetupRecord; mark?: number; locked: string }) {
  const zone = setup.entryZone
  const low = Math.min(zone[0], zone[1])
  const high = Math.max(zone[0], zone[1])
  const price = mark ?? setup.entry
  const outside = price < low ? low - price : price > high ? price - high : 0
  const risk = Math.max(Math.abs(setup.entry - setup.sl), 1e-9)
  const fill = setup.timing === 'ACTIVE' ? 100 : setup.timing === 'INVALIDATED' ? 0 : Math.max(6, Math.min(96, 100 - (outside / (risk * 3)) * 100))
  const go = setup.timing === 'ACTIVE' && !locked
  const tone = go ? 'bg-[#00F5A0]' : setup.timing === 'INVALIDATED' ? 'bg-[#FF3B6B]' : 'bg-[#FFB800]'
  return (
    <div data-entry-timing="1" className="mt-3 rounded-xl bg-[#101826] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className={`text-xs font-semibold ${go ? 'text-[#00F5A0]' : setup.timing === 'INVALIDATED' ? 'text-[#FF3B6B]' : 'text-[#FFB800]'}`}>{timingLabel(setup, locked)}</span>
        <span className="num text-[11px] text-[#8A94A6]">{setup.distancePct.toFixed(2)}% from trigger</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#171E2B]">
        <div className={`h-2 rounded-full ${tone}`} style={{ width: `${fill}%` }} />
      </div>
      <p className="mt-2 text-xs text-[#8A94A6]">
        {setup.timing === 'ACTIVE' && locked
          ? `Price is in the zone, but do not enter. ${locked}`
          : setup.timing === 'ACTIVE'
          ? `Price is inside ${px(low, 2)}–${px(high, 2)}. Enter now.`
          : setup.timing === 'INVALIDATED'
            ? `Stop ${px(setup.sl, 2)} broke before the entry zone.`
            : outside === 0 && entryBlock(setup)
              ? entryBlock(setup)
              : `Trigger zone ${px(low, 2)}–${px(high, 2)}. Wait for price to reach it.`}
      </p>
    </div>
  )
}

function SignalSummary({ setup, snap, equity, sprint, locked, onRefresh, onTrade }: { locked: string; setup: SetupRecord | null; snap: VenueSnapshot | null; equity: number; sprint: boolean; onRefresh: () => void; onTrade: () => void }) {
  if (!setup) return <div className="glass rounded-2xl p-4 text-sm text-[#8A94A6]">Building the active signal…</div>
  const long = setup.side === 'LONG'
  return (
    <div className="glass rounded-2xl p-4">
      <div className="flex items-center gap-2">
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${long ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#FF3B6B]/12 text-[#FF3B6B]'}`}>{setup.side}</span>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${setup.timing === 'ACTIVE' && !locked ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : setup.timing === 'INVALIDATED' ? 'bg-[#FF3B6B]/12 text-[#FF3B6B]' : 'bg-[#FFB800]/12 text-[#FFB800]'}`}>{timingLabel(setup, locked)}</span>
        <span className="rounded-full bg-[#171E2B] px-2.5 py-1 text-xs text-[#8A94A6]">{setup.playbook}</span>
        <button className="ml-auto text-xs text-[#8A94A6]" onClick={onRefresh}>Refresh</button>
      </div>
      <EntryTiming setup={setup} mark={snap?.last} locked={locked} />
      <DualBrainStrip brains={setup.brains} />
      {sprint ? <SprintImpact setup={setup} equity={equity} /> : null}
      <ul className="mt-3 space-y-1 text-xs text-[#8A94A6]">
        {setup.checklist.map((line) => <li key={line}>{line}</li>)}
      </ul>
      <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
        <Metric label="Entry" value={px(setup.entry, 2)} />
        <Metric label="Stop Loss (-1R)" value={px(setup.sl, 2)} />
        <Metric label="TP1 / TP2 / TP3" value={setup.tps.map((tp) => (tp >= 1000 ? px(tp, 0) : px(tp, 2))).join(' / ')} />
      </div>
      <div className="num mt-3 flex justify-between text-xs text-[#8A94A6]">
        <span>Net R:R {setup.netRR.toFixed(2)}R</span>
        <span>Max safe lev {setup.governor?.leverage ?? '—'}x · Liq {px(setup.liq, 0)}</span>
      </div>
      <p className="mt-2 text-xs text-[#8A94A6]">{locked || setup.caution}</p>
      <button onClick={onTrade} className={`mt-3 h-12 w-full rounded-xl text-sm font-semibold ${locked ? 'bg-[#171E2B] text-[#8A94A6]' : `text-[#05070D] ${long ? 'bg-[#00F5A0]' : 'bg-[#FF3B6B]'}`}`}>
        {locked ? 'Locked by Money Guard' : <>{setup.timing === 'ACTIVE' ? 'Enter Now' : setup.timing === 'INVALIDATED' ? 'Setup Invalidated' : 'Waiting for Entry'} (${setup.governor?.maxLossUsd.toFixed(0) ?? '50'} risk · {setup.governor?.leverage ?? 0}x)</>}
      </button>
      {snap ? <p className="mt-2 text-xs text-[#8A94A6]">Mark {px(snap.last, 2)}. Levels stay locked until the setup ends.</p> : null}
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-[#101826] p-2"><div className="text-[10px] text-[#8A94A6]">{label}</div><div className="num mt-1 text-xs">{value}</div></div>
}

function SignalCard({ row, quote, wf, equity, sprint, locked, onChart, onTrade }: { locked: string; row: SetupRecord; quote: { last?: number; change?: number }; wf: RuleTest | null; equity: number; sprint: boolean; onChart: () => void; onTrade: () => void }) {
  return (
    <div className="glass rounded-2xl p-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="font-semibold">{row.sym}/USDT</div>
          <div className="num text-xs text-[#8A94A6]">{quote.last ? px(quote.last, 2) : px(row.entry, 2)}</div>
        </div>
        <div className="flex gap-1">
          <span className={`rounded-full px-2 py-1 text-[11px] ${row.side === 'LONG' ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#FF3B6B]/12 text-[#FF3B6B]'}`}>{row.side}</span>
          <span className="rounded-full bg-[#171E2B] px-2 py-1 text-[11px]">{timingLabel(row, locked)}</span>
        </div>
      </div>
      <div className="num mt-3 grid grid-cols-2 gap-2 text-xs text-[#8A94A6]">
        <span>Entry {px(row.entry, 2)}</span><span>SL {px(row.sl, 2)}</span>
        <span>TP1 {px(row.tps[0], 2)}</span><span>TP2 {px(row.tps[1], 2)}</span>
        <span>TP3 {px(row.tps[2], 2)}</span><span>Lev {row.governor?.leverage ?? '—'}x</span>
        <span>Net R:R {row.netRR.toFixed(2)}R</span><span>{wf ? `Tested win ${(wf.winRate * 100).toFixed(0)}% · ${wf.older.netR + wf.newest.netR >= 0 ? '+' : ''}${(wf.older.netR + wf.newest.netR).toFixed(1)}R` : 'Not tested: open its chart'}</span>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#101826]">
        <div className={`h-2 rounded-full ${row.side === 'LONG' ? 'bg-[#00F5A0]' : 'bg-[#FF3B6B]'}`} style={{ width: `${Math.min(100, Math.max(8, row.netRR * 28))}%` }} />
      </div>
      <DualBrainStrip brains={row.brains} />
      {sprint ? <SprintImpact setup={row} equity={equity} /> : null}
      <EntryTiming setup={row} mark={quote.last} locked={locked} />
      <p className="mt-2 text-xs">{row.playbook}. {row.checklist[0] ?? row.regime}</p>
      <p className="mt-1 text-xs text-[#8A94A6]">Invalidation: price trades through {px(row.sl, 2)}.</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button className="h-10 rounded-xl bg-[#171E2B] text-sm" onClick={onChart}>View Chart</button>
        <button className={`h-10 rounded-xl text-sm font-semibold ${row.timing === 'ACTIVE' && !locked ? 'bg-[#00F5A0] text-[#05070D]' : 'bg-[#171E2B] text-[#8A94A6]'}`} onClick={onTrade}>{locked && row.timing !== 'INVALIDATED' ? 'Locked' : row.timing === 'ACTIVE' ? 'Paper Trade' : row.timing === 'INVALIDATED' ? 'Setup ended' : 'Not ready yet'}</button>
      </div>
    </div>
  )
}

function TradeTicket(props: { side: 'LONG' | 'SHORT'; setSide: (s: 'LONG' | 'SHORT') => void; lev: number; setLev: (n: number) => void; risk: number; setRisk: (n: number) => void; entry: string; setEntry: (s: string) => void; sl: string; setSl: (s: string) => void; tp: string; setTp: (s: string) => void; setup: SetupRecord | null; equity: number; maxLev: number; riskGuard: boolean; liveMark: string; onOpen: () => void }) {
  const entry = Number(props.entry) || 0
  const cap = props.riskGuard ? Math.min(props.maxLev, props.setup?.governor?.leverage ?? props.maxLev) : props.maxLev
  const lev = Math.min(props.lev, cap)
  const liq = entry ? liquidationPrice(entry, lev, props.side) : 0
  const riskUsd = props.equity * (props.risk / 100)
  return (
    <div className="glass rounded-2xl p-4">
      <div className="grid grid-cols-2 gap-2">
        <button className={`h-10 rounded-xl text-sm font-semibold ${props.side === 'LONG' ? 'bg-[#00F5A0] text-[#05070D]' : 'bg-[#171E2B]'}`} onClick={() => props.setSide('LONG')}>LONG</button>
        <button className={`h-10 rounded-xl text-sm font-semibold ${props.side === 'SHORT' ? 'bg-[#FF3B6B] text-[#05070D]' : 'bg-[#171E2B]'}`} onClick={() => props.setSide('SHORT')}>SHORT</button>
      </div>
      <label className="mt-3 block text-xs text-[#8A94A6]">Leverage {lev}x
        <input className="mt-2 w-full" type="range" min={1} max={50} value={props.lev} onChange={(e) => props.setLev(Number(e.target.value))} />
      </label>
      <div className="num mt-2 grid grid-cols-3 gap-2 text-[11px] text-[#8A94A6]"><span>Liq {liq ? px(liq, 1) : '—'}</span><span>Risk ${riskUsd.toFixed(0)}</span><span>Cap {cap}x</span></div>
      {props.lev > cap ? <p className="mt-2 text-xs text-[#FFB800]">Risk Guard caps leverage at {cap}x.</p> : null}
      <div className="mt-3 flex gap-1">{[0.25, 0.5, 1, 2].map((n) => <button key={n} onClick={() => props.setRisk(n)} className={`rounded-full px-2 py-1 text-[11px] ${props.risk === n ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#171E2B] text-[#8A94A6]'}`}>{n}%</button>)}</div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <input className="num h-10 rounded-xl bg-[#171E2B] px-2 text-xs" inputMode="decimal" aria-label="Entry price" value={props.entry} onChange={(e) => props.setEntry(e.target.value)} />
        <input className="num h-10 rounded-xl bg-[#171E2B] px-2 text-xs" inputMode="decimal" aria-label="Stop loss" value={props.sl} onChange={(e) => props.setSl(e.target.value)} />
        <input className="num h-10 rounded-xl bg-[#171E2B] px-2 text-xs" inputMode="decimal" aria-label="Take profit" value={props.tp} onChange={(e) => props.setTp(e.target.value)} />
      </div>
      <p className="num mt-2 text-xs text-[#00D9FF]" data-ticket-mark="1">Live mark {props.liveMark}</p>
      <p className="mt-1 text-xs text-[#8A94A6]">Governor {props.setup?.governor?.action ?? '—'}</p>
      <button onClick={props.onOpen} className={`mt-3 h-12 w-full rounded-xl text-sm font-semibold text-[#05070D] ${props.side === 'LONG' ? 'bg-[#00F5A0]' : 'bg-[#FF3B6B]'}`}>Open {props.side} (Paper)</button>
    </div>
  )
}

function BookPanel({ snap, ladder }: { snap: VenueSnapshot | null; ladder: ReturnType<typeof estimatedLiquidationLadder> }) {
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
      <div className="mt-3 text-xs text-[#FFB800]">Estimated liquidation clusters</div>
      {ladder.map((row) => <div key={row.leverage} className="num mt-1 flex justify-between text-[11px] text-[#8A94A6]"><span>{row.leverage}x</span><span>{px(row.longLiq, 0)} / {px(row.shortLiq, 0)}</span></div>)}
    </div>
  )
}

function PositionsPanel({ book, equity, openPnl, winRate, marks, view, setView, onKill, onUnlock, onClose, onBe }: { book: PaperBook; equity: number; openPnl: number; winRate: number; marks: Partial<Record<Sym, number>>; view: 'Open' | 'History' | 'Performance'; setView: (v: 'Open' | 'History' | 'Performance') => void; onKill: () => void; onUnlock: () => void; onClose: (id: string) => void; onBe: (id: string) => void }) {
  return (
    <div className="space-y-3">
      <div className="glass rounded-2xl p-4">
        <div className="text-xs text-[#8A94A6]">Paper equity</div>
        <div className="num text-3xl font-semibold">${equity.toFixed(2)}</div>
        <div className={`num mt-1 text-sm ${openPnl >= 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}>Unrealized {openPnl.toFixed(2)}</div>
        <EquityCurve history={book.history} equity={equity} />
        <div className="num mt-3 grid grid-cols-4 gap-2 text-[11px] text-[#8A94A6]"><span>Today {periodPnl(book.history, 86400000).toFixed(1)}</span><span>7D {periodPnl(book.history, 7 * 86400000).toFixed(1)}</span><span>30D {periodPnl(book.history, 30 * 86400000).toFixed(1)}</span><span>Win {(winRate * 100).toFixed(0)}%</span></div>
        <button className="mt-3 h-11 w-full rounded-xl bg-[#FF3B6B]/12 text-sm font-semibold text-[#FF3B6B]" onClick={onKill}>Emergency Kill Switch</button>
        {book.locked ? <button className="mt-2 h-10 w-full rounded-xl bg-[#171E2B] text-sm" onClick={onUnlock}>Unlock trading</button> : null}
      </div>
      <div className="flex gap-2">{(['Open', 'History', 'Performance'] as const).map((v) => <button key={v} onClick={() => setView(v)} className={`rounded-full px-3 py-1 text-xs ${view === v ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#111620] text-[#8A94A6]'}`}>{v}</button>)}</div>
      {view === 'Open' && book.positions.map((p) => {
        const mark = marks[p.sym] ?? p.entry
        const pnl = unrealized(p, mark)
        return (
          <div key={p.id} className="glass rounded-2xl p-4">
            <div className="flex justify-between"><span>{p.sym} {p.side}</span><span className={`num ${pnl >= 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}`}>{pnl.toFixed(2)}</span></div>
            <div className="mt-3 grid grid-cols-2 gap-2"><button className="h-10 rounded-xl bg-[#171E2B] text-sm" onClick={() => onBe(p.id)}>Move SL to BE</button><button className="h-10 rounded-xl bg-[#FF3B6B]/12 text-sm text-[#FF3B6B]" onClick={() => onClose(p.id)}>Close Position</button></div>
          </div>
        )
      })}
      {view === 'Open' && !book.positions.length ? <p className="text-sm text-[#8A94A6]">No open paper positions.</p> : null}
      {view === 'History' && <HistoryList book={book} />}
      {view === 'Performance' && <div className="glass rounded-2xl p-4 text-sm">Realized {periodPnl(book.history, null).toFixed(2)}</div>}
    </div>
  )
}

function HistoryList({ book }: { book: PaperBook }) {
  return <div className="space-y-2">{book.history.map((t) => <div key={t.id} className="rounded-xl bg-[#171E2B] px-3 py-2 text-xs"><div className="flex justify-between"><span>{t.sym} {t.side}</span><span className="num">{t.pnl.toFixed(2)}</span></div></div>)}{!book.history.length ? <p className="text-sm text-[#8A94A6]">No closed trades yet.</p> : null}</div>
}

const GATE_NAMES: Record<string, string> = {
  'funding-crowding': 'Funding',
  'oi-against-price': 'Open interest',
  'leverage-buildup': 'Leverage',
  'cvd-divergence': 'Volume flow',
  'single-venue-breakout': 'Breakout',
  'sweep-reclaim': 'Sweep',
  'opposing-magnet': 'Path to TP1',
  'spread-blowout': 'Spread',
}

function BrainPanel({ council, gates, setup, wf, onRun }: { council: AgentVerdict[]; gates: GateResult[]; setup: SetupRecord | null; wf: RuleTest | null; onRun: () => void }) {
  const bias = council.reduce((s, a) => s + (a.abstain ? 0 : a.stance), 0)
  return (
    <div className="space-y-3">
      <div className="glass flex items-center gap-4 rounded-2xl p-4">
        <ConsensusRing value={biasGauge(council.map((a) => (a.abstain ? 0 : a.stance)))} />
        <div>
          <div className="text-xl font-semibold">{bias > 0.15 ? 'Bullish' : bias < -0.15 ? 'Bearish' : 'Neutral'}</div>
          <div className="text-sm text-[#8A94A6]">Governor {setup?.governor?.action ?? '—'}</div>
          <div className="mt-2 flex flex-wrap gap-1">{gates.map((g) => <span key={g.id} className={`rounded-full px-2 py-1 text-[11px] ${g.status === 'pass' ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : g.status === 'shrink' ? 'bg-[#FFB800]/12 text-[#FFB800]' : 'bg-[#FF3B6B]/12 text-[#FF3B6B]'}`}>{GATE_NAMES[g.id] ?? g.id}: {g.status === 'pass' ? 'OK' : g.status === 'shrink' ? 'half size' : 'blocked'}</span>)}</div>
        </div>
      </div>
      {council.map((agent) => (
        <div key={agent.agent} className="glass rounded-2xl p-4">
          <div className="text-sm font-semibold">{agent.agent === 'Regime & Volatility' ? 'Volatility & Regime' : agent.agent === 'Funding Contrarian' ? 'Funding & Sentiment' : agent.agent}</div>
          <div className="mt-2 h-2 rounded-full bg-[#171E2B]"><div className={`h-2 rounded-full ${agent.stance >= 0 ? 'bg-[#00F5A0]' : 'bg-[#FF3B6B]'}`} style={{ width: `${((agent.stance + 1) / 2) * 100}%` }} /></div>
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

function BacktestCard({ wf, onRun }: { wf: RuleTest | null; onRun: () => void }) {
  const pts = wf?.equity ?? []
  const min = Math.min(...pts, 0)
  const max = Math.max(...pts, 1)
  const span = max - min || 1
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${(i / Math.max(pts.length - 1, 1)) * 320} ${70 - ((p - min) / span) * 56}`).join(' ')
  return (
    <div className="glass rounded-2xl p-4">
      <div className="flex justify-between"><span className="font-semibold">Setup test on past prices</span><span className={`text-xs ${wf?.verdict === 'PROVEN' ? 'text-[#00F5A0]' : 'text-[#FFB800]'}`}>{wf?.verdict ?? 'Testing…'}</span></div>
      {pts.length > 1 ? <svg viewBox="0 0 320 80" className="mt-3 h-20 w-full"><path d={`${line} L 320 80 L 0 80 Z`} fill="rgba(0,245,160,0.16)" /><path d={line} fill="none" stroke="#00F5A0" strokeWidth="2" /></svg> : <p className="mt-2 text-xs text-[#8A94A6]">The curve appears when the test is done.</p>}
      <div className="num mt-2 grid grid-cols-4 gap-2 text-[11px] text-[#8A94A6]"><span>Win {((wf?.winRate ?? 0) * 100).toFixed(0)}%</span><span>PF {(wf?.profitFactor ?? 0).toFixed(2)}</span><span>Avg {(wf?.expectancy ?? 0).toFixed(2)}R</span><span>Worst {(wf?.maxDrawdown ?? 0).toFixed(1)}R</span></div>
      <button className="mt-3 h-10 w-full rounded-xl bg-[#00F5A0] text-sm font-semibold text-[#05070D]" onClick={onRun}>Test again</button>
    </div>
  )
}

function NewsPanel({ news }: { news: NewsHeadline[] }) {
  const radar = macroRadar()
  return (
    <div className="space-y-3">
      <div className="glass rounded-2xl p-4">
        <div className="font-semibold">Economic event radar</div>
        {radar.map((e) => <div key={e.name} className="mt-2 text-xs"><div className="font-medium">{e.name} · {e.when}</div><div className="text-[#8A94A6]">BTC: {e.btc}. Gold: {e.gold}.</div></div>)}
      </div>
      <div className="glass rounded-2xl p-4">
        <div className="font-semibold">Live headlines</div>
        {news.slice(0, 8).map((n) => (
          <a key={n.id} href={n.url} target="_blank" rel="noreferrer" className="mt-3 block">
            <div className="flex gap-1 text-[11px]"><span className="rounded-full bg-[#171E2B] px-2 py-0.5">{n.tag}</span><span className={`rounded-full px-2 py-0.5 ${n.sentiment === 'Bullish' ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : n.sentiment === 'Bearish' ? 'bg-[#FF3B6B]/12 text-[#FF3B6B]' : 'bg-[#171E2B] text-[#8A94A6]'}`}>{n.sentiment}</span><span className="text-[#8A94A6]">{new Date(n.publishedAt).toISOString().slice(11, 16)}</span></div>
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
        <div key={bot.id} className="glass rounded-2xl p-4">
          <div className="flex items-center justify-between"><span className="font-semibold">{bot.id}</span><button className={`rounded-full px-2 py-1 text-[11px] ${auto[bot.id] ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#171E2B]'}`} onClick={() => onToggle(bot.id)}>Paper Auto {auto[bot.id] ? 'ON' : 'OFF'}</button></div>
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
    <div className="glass rounded-2xl p-4">
      <div className="font-semibold">Compounding path</div>
      <p className="mt-1 text-xs text-[#8A94A6]">Start ${start.toFixed(0)} · target $10,000 · 30 days. Live equity ${equity.toFixed(0)}.</p>
      <p className="num mt-2 text-sm">Required daily rate {plan.required.toFixed(1)}%</p>
      <p className="num text-sm">Simulated months that reach $10,000: {(plan.reached * 100).toFixed(0)}%</p>
      {plan.warnings.map((w) => <p key={w} className="mt-1 text-xs text-[#FFB800]">{w}</p>)}
    </div>
  )
}

const CLEAN_OVERLAYS: OverlayFlags = { blackbox: false, zones: false, fvg: false, levels: false, trendlines: false, patterns: false, liquidity: false, volProfile: false, ema: false, setup: false, plan: false }
const PRO_OVERLAYS: OverlayFlags = { blackbox: true, zones: true, fvg: true, levels: true, trendlines: true, patterns: true, liquidity: true, volProfile: true, ema: true, setup: true, plan: true }
const CHIP_KEYS: { key: keyof OverlayFlags; label: string }[] = [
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

function OverlayChips({ overlays, setOverlays }: { overlays: OverlayFlags; setOverlays: (fn: (prev: OverlayFlags) => OverlayFlags) => void }) {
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

function MtfStrip({ rows, active, onPick }: { rows: { tf: Timeframe; bias: 'Bull' | 'Bear' | 'Flat' | '…'; score: number | null }[]; active: Timeframe; onPick: (tf: Timeframe) => void }) {
  return (
    <div className="no-scrollbar flex gap-1 overflow-x-auto" data-mtf="1">
      {(rows.length ? rows : TFS.map((item) => ({ tf: item.id, bias: '…' as const, score: null }))).map((row) => (
        <button key={row.tf} type="button" data-mtf-tf={row.tf} data-mtf-score={row.score ?? ''} onClick={() => onPick(row.tf)} className={`glass shrink-0 rounded-full px-3 py-1 text-[11px] ${active === row.tf ? 'shadow-[0_0_12px_rgba(0,217,255,0.25)]' : ''}`}>
          <span className="text-[#8A94A6]">{TFS.find((item) => item.id === row.tf)?.label ?? row.tf}</span>
          <span className={`ml-2 ${row.bias === 'Bull' ? 'text-[#00F5A0]' : row.bias === 'Bear' ? 'text-[#FF3B6B]' : 'text-[#00D9FF]'}`}>{row.score == null ? '…' : `${row.bias} ${row.score}`}</span>
        </button>
      ))}
    </div>
  )
}

function PulseHud({ pulse, last }: { pulse: { buy?: { bottom: number; top: number }; sell?: { bottom: number; top: number }; magnet?: number; gauge: number; pattern: string } | null; last?: number }) {
  if (!pulse) return <div className="glass rounded-2xl p-3 text-xs text-[#8A94A6]">Waiting for market pulse…</div>
  return (
    <div className="glass grid grid-cols-2 gap-2 rounded-2xl p-3 text-xs lg:grid-cols-5" data-pulse="1">
      <div>
        <div className="text-[10px] text-[#8A94A6]">AI Bias</div>
        <div className="mt-1 h-2 rounded-full bg-[#101826]"><div className="h-2 rounded-full bg-[#00D9FF]" style={{ width: `${pulse.gauge}%` }} /></div>
        <div className="num mt-1 text-[#00D9FF]">{pulse.gauge}/100</div>
      </div>
      <div><div className="text-[10px] text-[#8A94A6]">Active Pattern</div><div className="mt-1 text-[#8B5CF6]">{pulse.pattern}</div></div>
      <div><div className="text-[10px] text-[#8A94A6]">Nearest Buy Zone</div><div className="num mt-1 text-[#00F5A0]">{pulse.buy ? `${px(pulse.buy.bottom, 1)}–${px(pulse.buy.top, 1)}` : '—'}</div></div>
      <div><div className="text-[10px] text-[#8A94A6]">Nearest Sell Zone</div><div className="num mt-1 text-[#FF3B6B]">{pulse.sell ? `${px(pulse.sell.bottom, 1)}–${px(pulse.sell.top, 1)}` : '—'}</div></div>
      <div><div className="text-[10px] text-[#8A94A6]">Liq Magnet</div><div className="num mt-1 text-[#FFB800]">{pulse.magnet && last ? pulse.magnet.toFixed(1) : '—'}</div></div>
    </div>
  )
}

function LiqHeatmap({ last, ladder }: { last?: number; ladder: ReturnType<typeof estimatedLiquidationLadder> }) {
  if (!last || !ladder.length) return null
  const longs = ladder.map((r) => r.longLiq)
  const shorts = ladder.map((r) => r.shortLiq)
  return (
    <div className="glass rounded-2xl p-3" data-liq-heat="1">
      <div className="mb-2 text-[10px] text-[#8A94A6]">Liquidation magnet · estimated clusters</div>
      <div className="flex h-8 items-end gap-1">
        {longs.map((px, i) => <div key={`l${px}`} className="flex-1 rounded-t bg-[#00F5A0]/70" style={{ height: `${30 + i * 12}%` }} title={`Long liq ${px.toFixed(1)}`} />)}
        <div className="w-1 rounded bg-[#F3F6FA]" />
        {shorts.map((px, i) => <div key={`s${px}`} className="flex-1 rounded-t bg-[#FF3B6B]/70" style={{ height: `${70 - i * 10}%` }} title={`Short liq ${px.toFixed(1)}`} />)}
      </div>
      <div className="num mt-1 flex justify-between text-[10px] text-[#8A94A6]"><span>Longs {px(Math.min(...longs), 0)}</span><span>{px(last, 1)}</span><span>Shorts {px(Math.max(...shorts), 0)}</span></div>
    </div>
  )
}

function IndicatorSheet({ overlays, setOverlays, showSub, setShowSub }: { overlays: OverlayFlags; setOverlays: (fn: (prev: OverlayFlags) => OverlayFlags) => void; showSub: boolean; setShowSub: (v: boolean) => void }) {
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

function EquityCurve({ history, equity }: { history: PaperBook['history']; equity: number }) {
  const pts = [equity - history.reduce((s, t) => s + t.pnl, 0), ...history.map((_, i) => equity - history.slice(i + 1).reduce((s, t) => s + t.pnl, 0))]
  if (pts.length < 2) return <p className="mt-3 text-xs text-[#8A94A6]">Equity curve appears after the first closed paper trade.</p>
  const min = Math.min(...pts)
  const max = Math.max(...pts)
  const span = max - min || 1
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${(i / (pts.length - 1)) * 320} ${70 - ((p - min) / span) * 56}`).join(' ')
  return <svg viewBox="0 0 320 80" className="mt-3 h-16 w-full"><path d={`${line} L 320 80 L 0 80 Z`} fill="rgba(0,217,255,0.12)" /><path d={line} fill="none" stroke="#00D9FF" strokeWidth="2" /></svg>
}

function ConsensusRing({ value }: { value: number }) {
  const r = 28
  const c = 2 * Math.PI * r
  const dash = (value / 100) * c
  return (
    <svg width="76" height="76" viewBox="0 0 76 76" className="shrink-0">
      <circle cx="38" cy="38" r={r} fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth="6" />
      <circle cx="38" cy="38" r={r} fill="none" stroke="#00D9FF" strokeWidth="6" strokeDasharray={`${dash} ${c}`} strokeLinecap="round" transform="rotate(-90 38 38)" />
      <text x="38" y="42" textAnchor="middle" fill="#00D9FF" fontSize="14" fontFamily="JetBrains Mono, monospace">{value}</text>
    </svg>
  )
}

function DualBrainStrip({ brains }: { brains: DualBrainResult | null }) {
  const [open, setOpen] = useState(false)
  if (!brains) return null
  return (
    <div className="mt-3" data-dual-brain="1">
      <div className="flex flex-wrap items-center gap-1">
        <span className={`rounded-full px-2 py-1 text-[11px] ${brains.claude.verdict === 'LONG' ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : brains.claude.verdict === 'SHORT' ? 'bg-[#FF3B6B]/12 text-[#FF3B6B]' : 'bg-[#101826] text-[#8A94A6]'}`}>Claude {brains.claude.verdict} {brains.claude.score}</span>
        <span className={`rounded-full px-2 py-1 text-[11px] ${brains.grok.verdict === 'LONG' ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : brains.grok.verdict === 'SHORT' ? 'bg-[#FF3B6B]/12 text-[#FF3B6B]' : 'bg-[#101826] text-[#8A94A6]'}`}>Grok {brains.grok.verdict} {brains.grok.score}</span>
        <span className={`rounded-full px-2 py-1 text-[11px] ${brains.aligned ? 'bg-[#00D9FF]/12 text-[#00D9FF]' : 'bg-[#FFB800]/12 text-[#FFB800]'}`}>{brains.label} {brains.consensus}%</span>
        <button className="ml-auto text-[11px] text-[#8A94A6]" onClick={() => setOpen((v) => !v)}>{open ? 'Hide debate' : 'Debate'}</button>
      </div>
      {open ? (
        <div className="mt-2 space-y-1 text-xs">
          <p><span className="text-[#00F5A0]">Why take it:</span> {brains.debate.take}</p>
          <p><span className="text-[#FF3B6B]">What kills it:</span> {brains.debate.kill}</p>
        </div>
      ) : null}
    </div>
  )
}

function DualBrainCenter({ setup, council, audit, busy, equity, sprint, onAudit }: { setup: SetupRecord | null; council: AgentVerdict[]; audit: LlmAudit | null; busy: boolean; equity: number; sprint: boolean; onAudit: () => void }) {
  const brains = setup?.brains
  return (
    <div className="glass rounded-2xl p-4" data-dual-center="1">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold tracking-[0.14em] text-[#00D9FF]">CLAUDE × GROK</div>
          <div className="text-xs text-[#8A94A6]">Built-in rule scores named after the two AIs. The real Claude and Grok answer only through the audit button, with your own API keys.</div>
        </div>
        <button className="shrink-0 rounded-full bg-[#8B5CF6]/16 px-3 py-2 text-xs text-[#8B5CF6]" onClick={onAudit}>{busy ? 'Auditing…' : 'Ask real AIs'}</button>
      </div>
      {sprint ? <div className="mt-2 rounded-full bg-[#FFB800]/12 px-3 py-1 text-[11px] text-[#FFB800]">$100 → $10,000 Sprint Mode · equity ${equity.toFixed(0)} · next milestone ${sprintProgress(equity).next}</div> : <div className="mt-2 text-[11px] text-[#8A94A6]">Standard Risk Mode</div>}
      {brains ? (
        <div className="mt-3 grid gap-2 lg:grid-cols-2">
          {[brains.claude, brains.grok].map((brain) => (
            <div key={brain.name} className="rounded-xl bg-[#101826] p-3">
              <div className="flex justify-between text-sm"><span>{brain.name} Brain</span><span className="num">{brain.verdict} {brain.score}</span></div>
              {brain.evidence.map((line) => <p key={line} className="mt-1 text-xs text-[#8A94A6]">{line}</p>)}
              <p className="mt-2 text-xs">{brain.invalidation}</p>
              <p className="mt-1 text-xs text-[#FFB800]">{brain.warning}</p>
            </div>
          ))}
        </div>
      ) : <p className="mt-3 text-xs text-[#8A94A6]">Waiting for a live setup.</p>}
      {brains ? (
        <div className="mt-3 rounded-xl bg-[#101826] p-3 text-xs">
          <div className={brains.aligned ? 'text-[#00D9FF]' : 'text-[#FFB800]'}>{brains.label} · consensus {brains.consensus}%</div>
          <p className="mt-1">{brains.debate.take}</p>
          <p className="mt-1 text-[#8A94A6]">{brains.debate.kill}</p>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-1">{council.map((agent) => <span key={agent.agent} className="rounded-full bg-[#101826] px-2 py-1 text-[11px]">{agent.agent}: {agent.abstain ? 'abstain' : agent.stance.toFixed(2)}</span>)}</div>
      {audit ? <div className="mt-3 space-y-1 text-xs"><p>Claude audit: {audit.claude || '—'}</p><p>Grok audit: {audit.grok || '—'}</p>{audit.error ? <p className="text-[#FFB800]">{audit.error}</p> : null}</div> : null}
    </div>
  )
}

function ModeToggle({ sprint, onChange }: { sprint: boolean; onChange: (sprint: boolean) => void }) {
  return (
    <div className="glass flex gap-1 rounded-2xl p-1" data-mode-toggle="1">
      <button className={`flex-1 rounded-xl px-3 py-2 text-xs ${!sprint ? 'bg-[#00D9FF]/12 text-[#00D9FF]' : 'text-[#8A94A6]'}`} onClick={() => onChange(false)}>Standard Risk</button>
      <button className={`flex-1 rounded-xl px-3 py-2 text-xs ${sprint ? 'bg-[#FFB800]/16 text-[#FFB800] shadow-[0_0_16px_rgba(255,184,0,0.25)]' : 'text-[#8A94A6]'}`} onClick={() => onChange(true)}>$100 → $10,000 Sprint</button>
    </div>
  )
}

function SprintImpact({ setup, equity }: { setup: SetupRecord; equity: number }) {
  const riskPct = setup.governor?.riskPct ?? 0.5
  const live = compoundingImpact({
    equity,
    riskUsd: setup.governor?.maxLossUsd ?? equity * (riskPct / 100),
    entry: setup.entry,
    sl: setup.sl,
    tps: setup.tps,
    split: setup.split,
  })
  const seed = compoundingImpact({
    equity: 100,
    riskUsd: 100 * (riskPct / 100),
    entry: setup.entry,
    sl: setup.sl,
    tps: setup.tps,
    split: setup.split,
  })
  return (
    <div className="mt-2 rounded-xl bg-[#101826] p-2 text-[11px]" data-sprint-impact="1">
      <div className="num text-[#FFB800]">{seed.label}</div>
      <div className="num mt-1 text-[#8A94A6]">Live book {live.label}</div>
      <div className="mt-1 text-[#8A94A6]">Scaled path ${seed.blended.toFixed(0)} from $100 · {seed.winsToTarget} winning R-multiples remain to $10,000 at this risk. {SCALE_RULE}.</div>
      <div className="mt-1 text-[#8A94A6]">This is arithmetic from the stop and targets, not a forecast. Liquidation stays beyond the stop only while the governor cap holds.</div>
    </div>
  )
}

function SprintTracker({ equity, history, winRate, payoff, riskPct, leverage }: { equity: number; history: PaperBook['history']; winRate: number; payoff: number; riskPct: number; leverage: number }) {
  const progress = sprintProgress(equity)
  const plan = compoundPlan({ start: 100, target: 10000, days: 30, riskPct, leverage, winRate, payoff })
  const streak = winStreak(history.map((t) => t.pnl))
  return (
    <div className="glass rounded-2xl p-4" data-sprint-tracker="1">
      <div className="flex items-center justify-between">
        <div className="font-semibold">$100 → $10,000 milestone</div>
        <div className="num text-xs text-[#FFB800]">{progress.pct.toFixed(1)}%</div>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#101826]"><div className="h-2 rounded-full bg-[#FFB800]" style={{ width: `${progress.pct}%` }} /></div>
      <div className="mt-2 flex flex-wrap gap-1">{[100, 250, 500, 1000, 2500, 5000, 10000].map((m) => <span key={m} className={`rounded-full px-2 py-0.5 text-[10px] ${equity >= m ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#101826] text-[#8A94A6]'}`}>${m >= 1000 ? `${m / 1000}K` : m}</span>)}</div>
      <div className="num mt-3 grid grid-cols-2 gap-2 text-xs text-[#8A94A6]">
        <span>Equity ${equity.toFixed(0)}</span><span>Streak {streak}</span>
        <span>{equity >= 10000 ? 'Target reached' : `Need ${progress.requiredDaily.toFixed(1)}%/day`}</span><span>Next ${progress.next}</span>
      </div>
      {equity >= 10000 ? <p className="mt-2 text-xs text-[#8A94A6]">This paper book is already at $10,000. Reset equity to $100 in Settings to run the sprint from the seed.</p> : null}
      <p className="mt-2 text-xs text-[#FFB800]">$100 to $10,000 in 30 days needs about {plan.required.toFixed(1)}% compounded per day. That is a required rate, not a forecast.</p>
      <p className="mt-1 text-xs text-[#8A94A6]">Simulated months that reach $10,000 at this risk: {(plan.reached * 100).toFixed(0)}%. One oversized loss can end the sprint. The governor, daily brake, and kill switch stay on.</p>
    </div>
  )
}

const TAB_ICONS = { Chart: CandlestickChart, Signals: Radar, Trade: ArrowLeftRight, Positions: Wallet, 'AI Brain': BrainCircuit } as const

function TabIcon({ tab }: { tab: keyof typeof TAB_ICONS }) {
  const Icon = TAB_ICONS[tab]
  return <Icon size={20} strokeWidth={1.8} />
}
