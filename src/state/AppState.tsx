import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type {
  AgentWeights,
  AssetId,
  BacktestResult,
  BotStyle,
  JournalEntry,
  MarketKind,
  MarketSnapshot,
  NewsItem,
  PaperPosition,
  RiskSettings,
  Timeframe,
  TradeSignal,
  ViewId,
  CalendarEvent,
} from '../types'
import { clearVenueCache, liveFeeds, loadChartBootstrap, loadMarketSnapshot, resolveVenue, SYMBOLS } from '../lib/market'
import { latestPrice, publishTick } from '../lib/liveBus'
import { calendarFromNews, loadCalendar, loadNews } from '../lib/news'
import { runDebate } from '../lib/agents'
import { loadSettings, loadWeights, saveSettings, saveWeights } from '../lib/settings'
import { adaptWeights, listJournal, putJournal } from '../lib/journal'
import { uid } from '../lib/format'
import { positionSize } from '../lib/risk'
import { applyFrozen, buildFrozenSetup, reconcileSetup, type FrozenSetup } from '../lib/frozenSetup'

interface AppStateValue {
  view: ViewId
  setView: (v: ViewId) => void
  asset: AssetId
  setAsset: (a: AssetId) => void
  kind: MarketKind
  setKind: (k: MarketKind) => void
  timeframe: Timeframe
  setTimeframe: (t: Timeframe) => void
  style: BotStyle
  setStyle: (s: BotStyle) => void
  snapshots: Record<AssetId, MarketSnapshot | null>
  loading: boolean
  news: NewsItem[]
  newsSources: string[]
  calendar: CalendarEvent[]
  calendarSource: string
  signal: TradeSignal | null
  frozenSetup: FrozenSetup | null
  frozenSetups: Record<AssetId, FrozenSetup | null>
  settings: RiskSettings
  updateSettings: (patch: Partial<RiskSettings>) => void
  weights: AgentWeights
  journal: JournalEntry[]
  refreshJournal: () => Promise<void>
  paperPositions: PaperPosition[]
  paperCash: number
  botRunning: boolean
  setBotRunning: (v: boolean) => void
  lastBacktest: BacktestResult | null
  setLastBacktest: (r: BacktestResult | null) => void
  openPaperFromSignal: () => Promise<void>
  closePaper: (id: string, reason: string) => Promise<void>
  recordSignal: (signal: TradeSignal) => Promise<void>
  liveError: string | null
  refreshMarkets: () => Promise<void>
}

const Ctx = createContext<AppStateValue | null>(null)

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<ViewId>('markets')
  const [asset, setAsset] = useState<AssetId>('BTC')
  const [kind, setKind] = useState<MarketKind>('perp')
  const [timeframe, setTimeframe] = useState<Timeframe>('15m')
  const [style, setStyle] = useState<BotStyle>('intraday')
  const [snapshots, setSnapshots] = useState<Record<AssetId, MarketSnapshot | null>>({ BTC: null, GOLD: null })
  const [loading, setLoading] = useState(true)
  const [news, setNews] = useState<NewsItem[]>([])
  const [newsSources, setNewsSources] = useState<string[]>([])
  const [calendar, setCalendar] = useState<CalendarEvent[]>([])
  const [calendarSource, setCalendarSource] = useState('')
  const [settings, setSettings] = useState<RiskSettings>(() => loadSettings())
  const [weights, setWeights] = useState<AgentWeights>(() => loadWeights())
  const [journal, setJournal] = useState<JournalEntry[]>([])
  const [paperPositions, setPaperPositions] = useState<PaperPosition[]>([])
  const [paperCash, setPaperCash] = useState(settings.accountEquity)
  const [botRunning, setBotRunning] = useState(false)
  const [lastBacktest, setLastBacktest] = useState<BacktestResult | null>(null)
  const [liveError, setLiveError] = useState<string | null>(null)
  const [analysisEpoch, setAnalysisEpoch] = useState(0)
  const recorded = useRef<Set<string>>(new Set())
  const frozenRef = useRef<Record<AssetId, FrozenSetup | null>>({ BTC: null, GOLD: null })
  const [frozenSetups, setFrozenSetups] = useState<Record<AssetId, FrozenSetup | null>>({ BTC: null, GOLD: null })

  const refreshJournal = useCallback(async () => {
    const rows = await listJournal()
    setJournal(rows)
    setWeights(adaptWeights(rows))
  }, [])

  const refreshMarkets = useCallback(async (force = false) => {
    if (force) clearVenueCache()
    try {
      const cached = readSnapshotCache(kind)
      if (cached) {
        setSnapshots(cached)
        setLoading(false)
      } else {
        const boot = await loadChartBootstrap(asset, kind, '15m')
        if (boot.lastPrice) {
          setSnapshots((prev) => ({ ...prev, [asset]: boot }))
          setLoading(false)
        }
      }
      const primary = await loadMarketSnapshot(asset, kind)
      setSnapshots((prev) => ({ ...prev, [asset]: primary }))
      setLiveError(primary.errors[0] || null)
      const other: AssetId = asset === 'BTC' ? 'GOLD' : 'BTC'
      const secondary = await loadMarketSnapshot(other, kind)
      const next = { BTC: asset === 'BTC' ? primary : secondary, GOLD: asset === 'GOLD' ? primary : secondary }
      setSnapshots(next)
      writeSnapshotCache(kind, next)
      setLiveError(primary.errors[0] || secondary.errors[0] || null)
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [kind, asset])

  useEffect(() => {
    void refreshMarkets()
    const id = window.setInterval(() => void refreshMarkets(), 15000)
    return () => window.clearInterval(id)
  }, [refreshMarkets])

  useEffect(() => {
    const start = () => {
      void (async () => {
        const n = await loadNews()
        setNews(n.items)
        setNewsSources(n.sources)
        const c = await loadCalendar()
        setCalendar(c.events.length ? c.events : calendarFromNews(n.items))
        setCalendarSource(c.events.length ? c.source : 'Macro watch derived from live headlines')
      })()
    }
    const idle = typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(start, { timeout: 1200 }) : window.setTimeout(start, 400)
    const id = window.setInterval(() => {
      void loadNews().then((n) => {
        setNews(n.items)
        setNewsSources(n.sources)
      })
    }, 180000)
    return () => {
      window.clearInterval(id)
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle as number)
      else window.clearTimeout(idle as number)
    }
  }, [])

  useEffect(() => {
    void refreshJournal()
  }, [refreshJournal])

  useEffect(() => {
    const snap = snapshots[asset]
    if (!snap) return
    let ws: WebSocket | null = null
    let closed = false
    const connect = async (i: number, feeds: ReturnType<typeof liveFeeds>) => {
      if (closed || i >= feeds.length) return
      const feed = feeds[i]
      try {
        ws = new WebSocket(feed.url)
        ws.onopen = () => {
          if (feed.subscribe) ws?.send(feed.subscribe)
        }
        ws.onmessage = (ev) => {
          try {
            const price = feed.parse(String(ev.data))
            if (price == null) return
            publishTick(asset, price, Date.now())
          } catch {
            /* ignore malformed ticks */
          }
        }
        ws.onerror = () => {
          ws?.close()
          void connect(i + 1, feeds)
        }
        ws.onclose = () => {
          if (!closed) void connect(i + 1, feeds)
        }
      } catch {
        void connect(i + 1, feeds)
      }
    }
    void resolveVenue(asset, kind).then((venue) => {
      if (!closed) void connect(0, liveFeeds(venue))
    })
    return () => {
      closed = true
      ws?.close()
    }
  }, [asset, kind, snapshots[asset]?.symbol, snapshots[asset]?.sourceLabel])

  useEffect(() => {
    const id = window.setInterval(() => setAnalysisEpoch((n) => n + 1), 2500)
    return () => window.clearInterval(id)
  }, [])

  const analysisKey = `${asset}|${timeframe}|${style}|${snapshots[asset]?.sourceHost}|${snapshots[asset]?.candles[timeframe]?.at(-1)?.time}|${news.length}|${analysisEpoch}|${lastBacktest?.id ?? ''}`
  const rawSignals = useMemo(() => {
    const out: Record<AssetId, TradeSignal | null> = { BTC: null, GOLD: null }
    for (const id of ['BTC', 'GOLD'] as const) {
      const snap = snapshots[id]
      if (!snap?.lastPrice) continue
      const live = id === asset ? latestPrice(id) : undefined
      out[id] = runDebate({
        snapshot: live ? { ...snap, lastPrice: live } : snap,
        timeframe,
        style,
        news,
        settings,
        weights,
        backtest: lastBacktest?.asset === id ? lastBacktest : null,
      })
    }
    return out
  }, [analysisKey, settings, weights, lastBacktest, snapshots, asset, timeframe, style, news])

  useEffect(() => {
    const now = Date.now()
    const next: Record<AssetId, FrozenSetup | null> = { BTC: frozenRef.current.BTC, GOLD: frozenRef.current.GOLD }
    let changed = false
    for (const id of ['BTC', 'GOLD'] as const) {
      const snap = snapshots[id]
      const raw = rawSignals[id]
      if (!snap || !raw) continue
      const price = (id === asset ? latestPrice(id) : undefined) ?? snap.lastPrice
      const candidate = buildFrozenSetup(raw, snap, settings)
      const reconciled = reconcileSetup(frozenRef.current[id], candidate, price, now)
      if (reconciled !== frozenRef.current[id]) {
        next[id] = reconciled
        changed = true
      }
    }
    if (changed) {
      frozenRef.current = next
      setFrozenSetups(next)
    }
  }, [rawSignals, snapshots, settings, asset, analysisEpoch])

  const frozenSetup = frozenSetups[asset]
  const signal = rawSignals[asset] ? applyFrozen(rawSignals[asset]!, frozenSetup) : null

  const updateSettings = (patch: Partial<RiskSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      saveSettings(next)
      return next
    })
  }

  const recordSignal = async (sig: TradeSignal) => {
    if (recorded.current.has(sig.id)) return
    recorded.current.add(sig.id)
    await putJournal({
      id: sig.id,
      kind: 'signal',
      asset: sig.asset,
      direction: sig.direction,
      status: 'open',
      entry: sig.entry,
      stopLoss: sig.stopLoss,
      takeProfits: sig.takeProfits,
      confidence: sig.confidence,
      regime: sig.factors.find((f) => f.name === 'Quant regime')?.detail ?? 'unknown',
      mistakeTags: [],
      notes: sig.consensusNote,
      openedAt: sig.createdAt,
      signalId: sig.id,
    })
    await refreshJournal()
  }

  const openPaperFromSignal = async () => {
    if (!signal || !signal.lastPrice) return
    const side = signal.direction === 'NO-TRADE' ? signal.watchSide : signal.direction
    const qty = positionSize(paperCash, settings.riskPerTradePct, signal.entry, signal.stopLoss, settings.maxLeverage)
    if (qty <= 0) return
    const pos: PaperPosition = {
      id: uid('paper'),
      asset: signal.asset,
      symbol: signal.symbol,
      direction: side,
      qty,
      entry: signal.entry,
      stopLoss: signal.stopLoss,
      takeProfits: signal.takeProfits,
      leverage: settings.maxLeverage,
      openedAt: Date.now(),
      style: signal.style,
      signalId: signal.id,
    }
    setPaperPositions((p) => [...p, pos])
    await putJournal({
      id: pos.id,
      kind: 'paper',
      asset: pos.asset,
      direction: pos.direction,
      status: 'open',
      entry: pos.entry,
      stopLoss: pos.stopLoss,
      takeProfits: pos.takeProfits,
      confidence: signal.confidence,
      regime: signal.strategyName,
      mistakeTags: [],
      notes: signal.setupState === 'CONDITIONAL' ? 'Paper test of conditional watch setup' : 'Paper fill from consensus signal',
      openedAt: pos.openedAt,
      signalId: signal.id,
    })
    await refreshJournal()
  }

  const closePaper = async (id: string, reason: string) => {
    const pos = paperPositions.find((p) => p.id === id)
    const snap = pos ? snapshots[pos.asset] : null
    if (!pos || !snap) return
    const exit = latestPrice(pos.asset) ?? snap.lastPrice
    const pnlRaw = pos.direction === 'LONG' ? (exit - pos.entry) * pos.qty : (pos.entry - exit) * pos.qty
    const fees = (pos.entry + exit) * pos.qty * (settings.takerFeeBps / 10000)
    const pnl = pnlRaw - fees
    setPaperCash((c) => c + pnl)
    setPaperPositions((rows) => rows.filter((r) => r.id !== id))
    await putJournal({
      id: pos.id,
      kind: 'paper',
      asset: pos.asset,
      direction: pos.direction,
      status: 'closed',
      entry: pos.entry,
      exit,
      stopLoss: pos.stopLoss,
      takeProfits: pos.takeProfits,
      pnl,
      fees,
      confidence: 0,
      regime: pos.style,
      mistakeTags: pnl < 0 ? ['review-stop'] : [],
      notes: reason,
      openedAt: pos.openedAt,
      closedAt: Date.now(),
      signalId: pos.signalId,
    })
    await refreshJournal()
  }

  useEffect(() => {
    if (!paperPositions.length) return
    for (const pos of paperPositions) {
      const px = latestPrice(pos.asset) ?? snapshots[pos.asset]?.lastPrice
      if (!px) continue
      if (pos.direction === 'LONG') {
        if (px <= pos.stopLoss) void closePaper(pos.id, 'Paper stop hit')
        else if (px >= pos.takeProfits[2]) void closePaper(pos.id, 'Paper TP3 hit')
      } else {
        if (px >= pos.stopLoss) void closePaper(pos.id, 'Paper stop hit')
        else if (px <= pos.takeProfits[2]) void closePaper(pos.id, 'Paper TP3 hit')
      }
    }
  }, [snapshots, paperPositions, analysisEpoch])

  useEffect(() => {
    if (!botRunning || !signal || signal.direction === 'NO-TRADE') return
    if (!lastBacktest?.passed) return
    if (paperPositions.some((p) => p.asset === signal.asset)) return
    void openPaperFromSignal()
  }, [botRunning, signal, lastBacktest, paperPositions])

  useEffect(() => {
    saveWeights(weights)
  }, [weights])

  const value: AppStateValue = {
    view,
    setView,
    asset,
    setAsset,
    kind,
    setKind,
    timeframe,
    setTimeframe,
    style,
    setStyle,
    snapshots,
    loading,
    news,
    newsSources,
    calendar,
    calendarSource,
    signal,
    frozenSetup,
    frozenSetups,
    settings,
    updateSettings,
    weights,
    journal,
    refreshJournal,
    paperPositions,
    paperCash,
    botRunning,
    setBotRunning,
    lastBacktest,
    setLastBacktest,
    openPaperFromSignal,
    closePaper,
    recordSignal,
    liveError,
    refreshMarkets: () => refreshMarkets(true),
  }

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useApp(): AppStateValue {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useApp must be used within AppStateProvider')
  return ctx
}

function cacheKey(kind: MarketKind): string {
  return `jimmy.snap.${kind}`
}

function readSnapshotCache(kind: MarketKind): Record<AssetId, MarketSnapshot | null> | null {
  try {
    const raw = localStorage.getItem(cacheKey(kind))
    if (!raw) return null
    const parsed = JSON.parse(raw) as { savedAt: number; snapshots: Record<AssetId, MarketSnapshot | null> }
    if (Date.now() - parsed.savedAt > 15 * 60 * 1000) return null
    return parsed.snapshots
  } catch {
    return null
  }
}

function writeSnapshotCache(kind: MarketKind, snapshots: Record<AssetId, MarketSnapshot | null>): void {
  try {
    localStorage.setItem(cacheKey(kind), JSON.stringify({ savedAt: Date.now(), snapshots }))
  } catch {
    /* quota */
  }
}

export { SYMBOLS }
