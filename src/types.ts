export type AssetId = 'BTC' | 'GOLD'
export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d'
export type Direction = 'LONG' | 'SHORT' | 'NO-TRADE'
export type MarketKind = 'spot' | 'perp'
export type BotStyle = 'scalp' | 'intraday' | 'swing'
export type TradeStatus = 'open' | 'closed' | 'cancelled'
export type ViewId =
  | 'markets'
  | 'brains'
  | 'liquidity'
  | 'news'
  | 'bots'
  | 'compound'
  | 'journal'
  | 'settings'

export interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface BookLevel {
  price: number
  qty: number
}

export interface OrderBook {
  bids: BookLevel[]
  asks: BookLevel[]
  lastUpdateId: number
  ts: number
}

export interface TradeTick {
  id: number
  price: number
  qty: number
  time: number
  isBuyerMaker: boolean
}

export interface Ticker24h {
  lastPrice: number
  priceChangePercent: number
  highPrice: number
  lowPrice: number
  volume: number
  quoteVolume: number
  openPrice: number
}

export interface FundingInfo {
  markPrice: number
  indexPrice: number
  lastFundingRate: number
  nextFundingTime: number
}

export interface SourceStatus {
  id: string
  label: string
  ok: boolean
  detail: string
  ts: number
}

export interface GoldSpotQuote {
  source: string
  symbol: string
  price: number
  bid?: number
  ask?: number
  ts: number
}

export interface MarketSnapshot {
  asset: AssetId
  symbol: string
  kind: MarketKind
  source: string
  sourceHost: string
  sourceLabel: string
  ts: number
  lastPrice: number
  ticker: Ticker24h | null
  candles: Record<Timeframe, Candle[]>
  book: OrderBook | null
  trades: TradeTick[]
  funding: FundingInfo | null
  openInterest: number | null
  openInterestHist: { time: number; oi: number }[]
  goldSpot: GoldSpotQuote | null
  sources: SourceStatus[]
  errors: string[]
}

export interface SwingPoint {
  index: number
  time: number
  price: number
  kind: 'high' | 'low'
}

export interface FairValueGap {
  side: 'bull' | 'bear'
  top: number
  bottom: number
  time: number
  filled: boolean
}

export interface OrderBlock {
  side: 'bull' | 'bear'
  top: number
  bottom: number
  time: number
  mitigated: boolean
}

export interface StructureEvent {
  type: 'BOS' | 'CHoCH'
  side: 'bull' | 'bear'
  price: number
  time: number
}

export interface LiquidityLevel {
  kind: 'EQH' | 'EQL' | 'POOL_HIGH' | 'POOL_LOW' | 'WALL_BID' | 'WALL_ASK' | 'SWEEP'
  price: number
  strength: number
  note: string
}

export interface NewsItem {
  id: string
  title: string
  url: string
  source: string
  publishedAt: number
  summary: string
  sentiment: number
  impact: number
  tags: string[]
}

export interface CalendarEvent {
  title: string
  country: string
  impact: string
  date: number
  forecast: string
  previous: string
}

export interface AgentVote {
  agentId: string
  agentName: string
  direction: Direction
  confidence: number
  thesis: string
  evidence: { label: string; value: string; weight: number }[]
  veto?: boolean
  riskAction?: 'APPROVE' | 'RESIZE' | 'VETO'
}

export interface DebateTurn {
  speaker: string
  text: string
  stance: Direction
}

export interface ConfidenceFactor {
  name: string
  score: number
  detail: string
}

export interface TradeSignal {
  id: string
  asset: AssetId
  symbol: string
  direction: Direction
  timeframe: Timeframe
  style: BotStyle
  entry: number
  entryZone: [number, number]
  stopLoss: number
  takeProfits: [number, number, number]
  netRR: number
  expectedMovePct: number
  liquidityTargets: number[]
  confirmation: string[]
  invalidation: string[]
  confidence: number
  factors: ConfidenceFactor[]
  votes: AgentVote[]
  transcript: DebateTurn[]
  consensusNote: string
  createdAt: number
  source: string
  lastPrice: number
  setupState: 'ACTIVE' | 'CONDITIONAL'
  watchSide: 'LONG' | 'SHORT'
  strategyName: string
  edgeLabel?: string
}

export interface BacktestTrade {
  entryTime: number
  exitTime: number
  direction: 'LONG' | 'SHORT'
  entry: number
  exit: number
  pnl: number
  fees: number
  funding: number
  reason: string
}

export interface BacktestResult {
  id: string
  asset: AssetId
  style: BotStyle
  timeframe: Timeframe
  bars: number
  trades: BacktestTrade[]
  winRate: number
  expectancy: number
  profitFactor: number
  netPnl: number
  maxDrawdownPct: number
  feesPaid: number
  fundingPaid: number
  liquidations: number
  passed: boolean
  gateNotes: string[]
  ranAt: number
  source: string
  strategyName?: string
  expectancyR?: number
  ensemble?: { name: string; winRate: number; profitFactor: number; expectancyR: number; maxDrawdownPct: number; trades: number; expectancy: number }[]
}

export interface PaperPosition {
  id: string
  asset: AssetId
  symbol: string
  direction: 'LONG' | 'SHORT'
  qty: number
  entry: number
  stopLoss: number
  takeProfits: [number, number, number]
  leverage: number
  openedAt: number
  style: BotStyle
  signalId?: string
}

export interface JournalEntry {
  id: string
  kind: 'signal' | 'paper' | 'live' | 'backtest'
  asset: AssetId
  direction: Direction
  status: TradeStatus
  entry: number
  exit?: number
  stopLoss: number
  takeProfits: number[]
  pnl?: number
  fees?: number
  confidence: number
  regime: string
  mistakeTags: string[]
  notes: string
  openedAt: number
  closedAt?: number
  signalId?: string
}

export interface AgentWeights {
  smc: number
  liquidity: number
  news: number
  quant: number
  critic: number
}

export interface RiskSettings {
  paperMode: boolean
  accountEquity: number
  riskPerTradePct: number
  maxLeverage: number
  maxDrawdownPct: number
  makerFeeBps: number
  takerFeeBps: number
  slippageBps: number
  backendUrl: string
  backendToken: string
  llmApiKey: string
  llmBaseUrl: string
  llmModel: string
  allowLiveAfterGate: boolean
}

export interface CompoundPathPoint {
  day: number
  equity: number
  riskPct: number
  leverage: number
}

export interface CompoundResult {
  start: number
  target: number
  days: number
  requiredDailyPct: number
  paths: { name: string; points: CompoundPathPoint[]; endEquity: number; ruined: boolean }[]
  liquidationExample: { leverage: number; longLiq: number; shortLiq: number }
  warnings: string[]
}
