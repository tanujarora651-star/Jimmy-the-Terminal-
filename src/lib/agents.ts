import type {
  AgentVote,
  AgentWeights,
  BotStyle,
  Candle,
  DebateTurn,
  Direction,
  MarketSnapshot,
  NewsItem,
  RiskSettings,
  Timeframe,
  TradeSignal,
} from '../types'
import { atr, closes, ema, lastFinite, rsi, slope, stdev, returns } from './indicators'
import {
  bookLiquidity,
  detectEqualLevels,
  detectFvgs,
  detectOrderBlocks,
  detectStructure,
  detectSweeps,
  findSwings,
  liquidityPools,
} from './structure'
import { aggregateNewsBias } from './news'
import { liquidationPrice, netRiskReward } from './risk'
import { pickLiveSetup } from './strategies'
import type { BacktestResult } from '../types'

export interface AnalysisContext {
  snapshot: MarketSnapshot
  timeframe: Timeframe
  style: BotStyle
  news: NewsItem[]
  settings: RiskSettings
  weights: AgentWeights
  backtest?: BacktestResult | null
}

function voteFromScore(score: number, threshold = 0.18): Direction {
  if (score > threshold) return 'LONG'
  if (score < -threshold) return 'SHORT'
  return 'NO-TRADE'
}

function tfForStyle(style: BotStyle): Timeframe {
  if (style === 'scalp') return '5m'
  if (style === 'intraday') return '15m'
  return '4h'
}

export function analyzeSmc(ctx: AnalysisContext): AgentVote {
  const candles = ctx.snapshot.candles[ctx.timeframe] ?? []
  const swings = findSwings(candles)
  const events = detectStructure(candles, swings)
  const fvgs = detectFvgs(candles).filter((g) => !g.filled)
  const obs = detectOrderBlocks(candles).filter((b) => !b.mitigated)
  const last = events[events.length - 1]
  let score = 0
  if (last?.side === 'bull') score += last.type === 'CHoCH' ? 0.35 : 0.28
  if (last?.side === 'bear') score -= last.type === 'CHoCH' ? 0.35 : 0.28
  const bullFvg = fvgs.filter((g) => g.side === 'bull').length
  const bearFvg = fvgs.filter((g) => g.side === 'bear').length
  score += (bullFvg - bearFvg) * 0.05
  const bullOb = obs.filter((b) => b.side === 'bull').length
  const bearOb = obs.filter((b) => b.side === 'bear').length
  score += (bullOb - bearOb) * 0.06
  const direction = voteFromScore(score)
  return {
    agentId: 'smc',
    agentName: 'Market Structure & SMC',
    direction,
    confidence: Math.min(92, Math.round(48 + Math.abs(score) * 90)),
    thesis: last
      ? `${last.type} ${last.side} at ${last.price.toFixed(2)}; unfilled FVGs bull/bear ${bullFvg}/${bearFvg}; live OBs ${bullOb}/${bearOb}.`
      : 'No confirmed BOS/CHoCH on the selected timeframe.',
    evidence: [
      { label: 'Last structure event', value: last ? `${last.type} ${last.side}` : 'none', weight: 0.4 },
      { label: 'Open FVGs', value: `${bullFvg} bull / ${bearFvg} bear`, weight: 0.2 },
      { label: 'Unmitigated order blocks', value: `${bullOb} bull / ${bearOb} bear`, weight: 0.2 },
      { label: 'Swing count', value: String(swings.length), weight: 0.2 },
    ],
  }
}

export function analyzeLiquidity(ctx: AnalysisContext): AgentVote {
  const candles = ctx.snapshot.candles[ctx.timeframe] ?? []
  const swings = findSwings(candles)
  const equals = detectEqualLevels(swings)
  const sweeps = detectSweeps(candles, equals)
  const book = bookLiquidity(ctx.snapshot.book, ctx.snapshot.lastPrice)
  const oi = ctx.snapshot.openInterestHist
  const oiDelta = oi.length >= 2 ? oi[oi.length - 1].oi - oi[0].oi : 0
  const pxDelta =
    candles.length >= 2 ? candles[candles.length - 1].close - candles[Math.max(0, candles.length - 12)].close : 0
  const funding = ctx.snapshot.funding?.lastFundingRate ?? 0
  const bidWall = book.bidWalls[0]?.price
  const askWall = book.askWalls[0]?.price
  const last = ctx.snapshot.lastPrice || 1
  const bidDist = bidWall ? Math.abs(last - bidWall) / last : 1
  const askDist = askWall ? Math.abs(askWall - last) / last : 1
  let score = book.imbalance * 1.15
  if (askDist + 0.0004 < bidDist) score -= 0.1
  if (bidDist + 0.0004 < askDist) score += 0.1
  if (sweeps.some((s) => s.note.toLowerCase().includes('sell-side'))) score += 0.22
  if (sweeps.some((s) => s.note.toLowerCase().includes('buy-side'))) score -= 0.22
  if (oiDelta > 0 && pxDelta > 0) score += 0.12
  if (oiDelta > 0 && pxDelta < 0) score -= 0.12
  if (funding > 0.0003) score -= 0.08
  if (funding < -0.0003) score += 0.08
  const direction = voteFromScore(score, 0.08)
  return {
    agentId: 'liquidity',
    agentName: 'Liquidity & Order Flow',
    direction,
    confidence: Math.min(90, Math.round(46 + Math.abs(score) * 80)),
    thesis: `Book imbalance ${(book.imbalance * 100).toFixed(1)}%, ${book.bidWalls.length} bid walls / ${book.askWalls.length} ask walls, ${equals.length} EQH/EQL, ${sweeps.length} sweep prints. Funding ${(funding * 100).toFixed(4)}%.`,
    evidence: [
      { label: 'Bid/ask imbalance', value: `${(book.imbalance * 100).toFixed(2)}%`, weight: 0.3 },
      { label: 'Resting walls', value: `${book.bidWalls.length} bid / ${book.askWalls.length} ask`, weight: 0.2 },
      { label: 'EQH/EQL', value: String(equals.length), weight: 0.15 },
      { label: 'Sweeps', value: sweeps.map((s) => s.note).join('; ') || 'none', weight: 0.2 },
      { label: 'OI Δ / funding', value: `${oiDelta.toFixed(2)} / ${(funding * 100).toFixed(4)}%`, weight: 0.15 },
    ],
  }
}

export function analyzeNews(ctx: AnalysisContext): AgentVote {
  const bias = aggregateNewsBias(ctx.news)
  const goldTilt = ctx.snapshot.asset === 'GOLD' ? -bias.sentiment * 0.15 : 0
  const score = bias.sentiment + goldTilt
  const direction = voteFromScore(score, 0.12)
  return {
    agentId: 'news',
    agentName: 'Macro & News Intelligence',
    direction,
    confidence: Math.min(80, Math.round(40 + Math.abs(score) * 50 + bias.impact * 20)),
    thesis: ctx.news.length
      ? `Live headline bias ${bias.sentiment.toFixed(2)} with impact ${bias.impact.toFixed(2)}. Top: ${bias.headline}`
      : 'News feeds unavailable; agent abstains rather than inventing a macro view.',
    evidence: [
      { label: 'Headlines scored', value: String(ctx.news.length), weight: 0.3 },
      { label: 'Weighted sentiment', value: bias.sentiment.toFixed(3), weight: 0.4 },
      { label: 'Average impact', value: bias.impact.toFixed(3), weight: 0.3 },
    ],
  }
}

export function analyzeQuant(ctx: AnalysisContext): AgentVote {
  const candles = ctx.snapshot.candles[ctx.timeframe] ?? []
  const c = closes(candles)
  const e20 = ema(c, 20)
  const e50 = ema(c, 50)
  const r = lastFinite(rsi(c, 14))
  const a = lastFinite(atr(candles, 14))
  const vol = stdev(returns(c.slice(-40)))
  const mom = slope(e20, 8)
  const trendUp = lastFinite(e20) > lastFinite(e50)
  let score = 0
  score += trendUp ? 0.3 : -0.3
  score += mom * 10
  if (Number.isFinite(r)) {
    if (!trendUp && r < 48) score -= 0.12
    if (trendUp && r > 52) score += 0.12
    if (r < 28) score += 0.1
    if (r > 72) score -= 0.1
  }
  const regime = vol > 0.012 ? 'high-vol' : Math.abs(mom) > 0.003 ? 'trending' : 'mean-reverting'
  if (regime === 'mean-reverting' && Math.abs(score) < 0.28) score *= 0.85
  const direction = voteFromScore(score, 0.1)
  return {
    agentId: 'quant',
    agentName: 'Quantitative Strategy',
    direction,
    confidence: Math.min(88, Math.round(44 + Math.abs(score) * 85)),
    thesis: `Regime ${regime}; EMA20 ${trendUp ? '>' : '<'} EMA50; RSI ${Number.isFinite(r) ? r.toFixed(1) : 'n/a'}; ATR ${Number.isFinite(a) ? a.toFixed(2) : 'n/a'}.`,
    evidence: [
      { label: 'Regime', value: regime, weight: 0.25 },
      { label: 'EMA stack', value: trendUp ? 'bullish' : 'bearish', weight: 0.25 },
      { label: 'RSI(14)', value: Number.isFinite(r) ? r.toFixed(2) : 'n/a', weight: 0.25 },
      { label: 'ATR / realized vol', value: `${Number.isFinite(a) ? a.toFixed(3) : 'n/a'} / ${(vol * 100).toFixed(2)}%`, weight: 0.25 },
    ],
  }
}

export function analyzeCritic(ctx: AnalysisContext, others: AgentVote[], draft?: TradeSignal | null): AgentVote {
  const funding = Math.abs(ctx.snapshot.funding?.lastFundingRate ?? 0)
  const spread =
    ctx.snapshot.book && ctx.snapshot.book.asks[0] && ctx.snapshot.book.bids[0]
      ? (ctx.snapshot.book.asks[0].price - ctx.snapshot.book.bids[0].price) / ctx.snapshot.lastPrice
      : 0
  const longs = others.filter((v) => v.direction === 'LONG').length
  const shorts = others.filter((v) => v.direction === 'SHORT').length
  const aligned = Math.max(longs, shorts)
  const reasons: string[] = []
  let veto = false
  if (aligned < 2) {
    veto = true
    reasons.push('Fewer than two independent agents agree on direction.')
  }
  if (spread > 0.0015) {
    reasons.push(`Quoted spread ${(spread * 100).toFixed(3)}% raises slippage risk.`)
    if (ctx.style === 'scalp') veto = true
  }
  if (funding > 0.0008) reasons.push(`Elevated funding ${(funding * 100).toFixed(4)}% creates carry drag.`)
  if (draft && draft.netRR < 1.4) {
    veto = true
    reasons.push(`Net R:R ${draft.netRR.toFixed(2)} after fees/slippage is below 1.40.`)
  }
  if (draft && draft.direction !== 'NO-TRADE') {
    const liq = liquidationPrice(draft.entry, ctx.settings.maxLeverage, draft.direction)
    const dist = Math.abs(draft.entry - liq) / draft.entry
    const stopDist = Math.abs(draft.entry - draft.stopLoss) / draft.entry
    if (stopDist > dist * 0.85) {
      veto = true
      reasons.push('Stop sits too close to estimated liquidation at the configured leverage.')
    }
  }
  if (!ctx.snapshot.lastPrice) {
    veto = true
    reasons.push('No live last price.')
  }
  const riskAction = veto ? 'VETO' : aligned < 3 || spread > 0.001 ? 'RESIZE' : 'APPROVE'
  const direction: Direction = 'NO-TRADE'
  return {
    agentId: 'critic',
    agentName: "Devil's Advocate / Risk Critic",
    direction,
    riskAction,
    confidence: veto ? 80 : 55,
    thesis: reasons.join(' ') || 'No hard veto. Setup still requires confirmation and paper-mode discipline.',
    evidence: [
      { label: 'Aligned agents', value: `${aligned} of ${others.length}`, weight: 0.3 },
      { label: 'Spread', value: `${(spread * 100).toFixed(4)}%`, weight: 0.2 },
      { label: 'Funding abs', value: `${(funding * 100).toFixed(4)}%`, weight: 0.2 },
      { label: 'Risk action', value: riskAction, weight: 0.3 },
    ],
    veto,
  }
}

function buildDraft(ctx: AnalysisContext, direction: Direction): TradeSignal | null {
  if (direction === 'NO-TRADE' || !ctx.snapshot.lastPrice) return null
  const candles = ctx.snapshot.candles[ctx.timeframe] ?? []
  const a = lastFinite(atr(candles, 14)) || ctx.snapshot.lastPrice * 0.004
  const swings = findSwings(candles)
  const lastPrice = ctx.snapshot.lastPrice
  const side = direction
  const recentLow = Math.min(...candles.slice(-12).map((c) => c.low))
  const recentHigh = Math.max(...candles.slice(-12).map((c) => c.high))
  const stop = side === 'LONG' ? Math.min(recentLow, lastPrice - a * 1.15) : Math.max(recentHigh, lastPrice + a * 1.15)
  const risk = Math.abs(lastPrice - stop)
  const pools = liquidityPools(swings).map((p) => p.price)
  const tp1 = side === 'LONG' ? lastPrice + risk * 1.5 : lastPrice - risk * 1.5
  const tp2 = side === 'LONG' ? lastPrice + risk * 2.5 : lastPrice - risk * 2.5
  const tp3 = side === 'LONG' ? lastPrice + risk * 4.0 : lastPrice - risk * 4.0
  const zonePad = a * 0.15
  const entryZone: [number, number] = [lastPrice - zonePad, lastPrice + zonePad]
  const netRR = netRiskReward(lastPrice, stop, tp2, side, ctx.settings.takerFeeBps, ctx.settings.slippageBps)
  return {
    id: `sig_${ctx.snapshot.asset}_${ctx.timeframe}_${side}_${Math.round(lastPrice * 10)}`,
    asset: ctx.snapshot.asset,
    symbol: ctx.snapshot.symbol,
    direction: side,
    timeframe: ctx.timeframe,
    style: ctx.style,
    entry: lastPrice,
    entryZone,
    stopLoss: stop,
    takeProfits: [tp1, tp2, tp3],
    netRR,
    expectedMovePct: (Math.abs(tp2 - lastPrice) / lastPrice) * 100,
    liquidityTargets: pools.filter((p) => (side === 'LONG' ? p > lastPrice : p < lastPrice)).slice(0, 4),
    confirmation: [
      'Wait for a candle close holding beyond the entry zone midpoint.',
      'Require order-book imbalance not to flip against the trade before fill.',
      'Skip if a fresh opposite CHoCH prints on the working timeframe.',
    ],
    invalidation: [
      `Hard stop at ${stop.toFixed(2)} (structure / 1.15 ATR).`,
      'Invalidate if price accepts beyond the opposing swing that defined the setup.',
      'Stand down if critic veto triggers on spread, funding, or liquidation distance.',
    ],
    confidence: 0,
    factors: [],
    votes: [],
    transcript: [],
    consensusNote: '',
    createdAt: Date.now(),
    source: `${ctx.snapshot.source} @ ${ctx.snapshot.sourceHost}`,
    lastPrice,
    setupState: 'ACTIVE',
    watchSide: side,
    strategyName: 'SMC Structure',
  }
}

export function runDebate(ctx: AnalysisContext): TradeSignal {
  const timeframe = ctx.timeframe || tfForStyle(ctx.style)
  const local = { ...ctx, timeframe }
  const smc = analyzeSmc(local)
  const liq = analyzeLiquidity(local)
  const news = analyzeNews(local)
  const quant = analyzeQuant(local)
  const preliminary = [smc, liq, news, quant]
  const weighted =
    (dirScore(smc.direction) * ctx.weights.smc +
      dirScore(liq.direction) * ctx.weights.liquidity +
      dirScore(news.direction) * ctx.weights.news +
      dirScore(quant.direction) * ctx.weights.quant) /
    (ctx.weights.smc + ctx.weights.liquidity + ctx.weights.news + ctx.weights.quant)
  let direction = voteFromScore(weighted, 0.2)
  let draft = buildDraft(local, direction)
  const critic = analyzeCritic(local, preliminary, draft)
  if (critic.veto) {
    direction = 'NO-TRADE'
    draft = null
  }
  const votes = [...preliminary, critic]
  const factors = [
    { name: 'SMC structure', score: smc.confidence, detail: smc.thesis },
    { name: 'Liquidity / flow', score: liq.confidence, detail: liq.thesis },
    { name: 'News / macro', score: news.confidence, detail: news.thesis },
    { name: 'Quant regime', score: quant.confidence, detail: quant.thesis },
    { name: 'Critic risk audit', score: critic.veto ? 20 : 70, detail: critic.thesis },
  ]
  const confidence =
    direction === 'NO-TRADE'
      ? Math.round(factors.reduce((s, f) => s + f.score, 0) / factors.length / 2)
      : Math.round(
          (smc.confidence * ctx.weights.smc +
            liq.confidence * ctx.weights.liquidity +
            news.confidence * ctx.weights.news +
            quant.confidence * ctx.weights.quant) /
            (ctx.weights.smc + ctx.weights.liquidity + ctx.weights.news + ctx.weights.quant),
        )

  const transcript: DebateTurn[] = [
    { speaker: smc.agentName, text: smc.thesis, stance: smc.direction },
    { speaker: liq.agentName, text: `Challenge: ${liq.thesis}`, stance: liq.direction },
    { speaker: news.agentName, text: news.thesis, stance: news.direction },
    { speaker: quant.agentName, text: `Cross-check vs SMC: ${quant.thesis}`, stance: quant.direction },
    {
      speaker: critic.agentName,
      text: critic.veto ? `VETO. ${critic.thesis}` : `No veto. ${critic.thesis}`,
      stance: critic.direction,
    },
    {
      speaker: 'Consensus Engine',
      text:
        direction === 'NO-TRADE'
          ? 'Validated consensus: NO-TRADE. Capital preservation takes priority over forced setups.'
          : `Validated consensus: ${direction} ${ctx.snapshot.symbol} using live ${ctx.snapshot.sourceHost} prints.`,
      stance: direction,
    },
  ]

  const measured = ctx.backtest && ctx.backtest.asset === ctx.snapshot.asset ? ctx.backtest : null
  const livePick = pickLiveSetup(ctx.snapshot.candles[timeframe] ?? [], measured)
  if (measured && !measured.passed) {
    direction = 'NO-TRADE'
    draft = null
  } else if (measured?.passed && livePick) {
    direction = livePick.side
    draft = buildDraft(local, livePick.side)
    if (draft) {
      draft.entry = livePick.entry
      draft.stopLoss = livePick.stop
      draft.takeProfits = livePick.takeProfits
      draft.strategyName = livePick.name
    }
  } else if (measured?.passed && !livePick) {
    direction = 'NO-TRADE'
    draft = null
  } else if (!measured) {
    direction = 'NO-TRADE'
    draft = null
  }

  if (!draft) {
    const leanScore =
      dirScore(smc.direction) * 1.2 + dirScore(quant.direction) + dirScore(liq.direction) + dirScore(news.direction) * 0.4
    const watchSide: 'LONG' | 'SHORT' = leanScore < 0 ? 'SHORT' : 'LONG'
    const watch = buildDraft(local, watchSide)
    const px = ctx.snapshot.lastPrice
    return {
      ...(watch ?? {
        id: `sig_${ctx.snapshot.asset}_${timeframe}_NO-TRADE_${Math.round(px * 10)}`,
        asset: ctx.snapshot.asset,
        symbol: ctx.snapshot.symbol,
        direction: 'NO-TRADE' as const,
        timeframe,
        style: ctx.style,
        entry: px,
        entryZone: [px, px] as [number, number],
        stopLoss: px,
        takeProfits: [px, px, px] as [number, number, number],
        netRR: 0,
        expectedMovePct: 0,
        liquidityTargets: [],
        confirmation: ['No entry until agents reconverge on a non-vetoed setup.'],
        invalidation: ['Any new trade idea is invalid while consensus remains NO-TRADE.'],
        confidence,
        factors,
        votes,
        transcript,
        consensusNote: critic.thesis,
        createdAt: Date.now(),
        source: `${ctx.snapshot.source} @ ${ctx.snapshot.sourceHost}`,
        lastPrice: px,
        setupState: 'CONDITIONAL' as const,
        watchSide,
        strategyName: 'SMC Structure',
      }),
      id: `sig_${ctx.snapshot.asset}_${timeframe}_WATCH_${watchSide}_${Math.round(px * 10)}`,
      direction: 'NO-TRADE',
      setupState: 'CONDITIONAL',
      watchSide,
      strategyName: measured?.passed ? measured.strategyName ?? strategyFromVotes(votes, watchSide) : measured ? 'LOW EDGE / WATCH ONLY' : 'Measuring historical edge',
      edgeLabel: measured?.passed
        ? `Measured edge · PF ${measured.profitFactor.toFixed(2)} · expectancy ${measured.expectancy.toFixed(2)}`
        : measured
          ? 'LOW EDGE / WATCH ONLY · no positive historical expectancy on this timeframe'
          : 'Measuring historical edge on real candles',
      confidence,
      factors,
      votes,
      transcript,
      consensusNote: `CONDITIONAL WATCH ${watchSide}. ${critic.thesis} Levels are a monitored plan, not an active entry.`,
      confirmation: [
        `Trigger: ${watchSide} only after a candle close holds the entry zone and at least two agents reconverge.`,
        ...(watch?.confirmation.slice(0, 1) ?? []),
      ],
      invalidation: watch?.invalidation ?? ['Stand aside while structure and momentum disagree.'],
    }
  }

  return {
    ...draft,
    direction,
    confidence,
    factors,
    votes,
    transcript,
    consensusNote: `Weighted vote ${weighted.toFixed(3)} with critic clearance. Confidence is a weighted blend of measured agent scores, not a win-rate promise.`,
    strategyName: livePick?.name ?? measured?.strategyName ?? strategyFromVotes(votes, draft.watchSide),
    edgeLabel: measured
      ? `Measured edge · WR ${(measured.winRate * 100).toFixed(1)}% · PF ${measured.profitFactor.toFixed(2)} · not a forecast`
      : undefined,
  }
}

function strategyFromVotes(votes: AgentVote[], side: 'LONG' | 'SHORT'): string {
  const liq = votes.find((v) => v.agentId === 'liquidity')
  const smc = votes.find((v) => v.agentId === 'smc')
  const quant = votes.find((v) => v.agentId === 'quant')
  if (liq?.thesis.toLowerCase().includes('sweep')) return 'Liquidity Sweep Reversal'
  if (smc?.thesis.includes('BOS') && smc.thesis.includes('FVG')) return 'SMC BOS + FVG Retest'
  if (quant?.thesis.includes('EMA20')) return 'EMA20/50 Trend Continuation'
  return side === 'LONG' ? 'SMC Structure Long' : 'SMC Structure Short'
}

function dirScore(d: Direction): number {
  if (d === 'LONG') return 1
  if (d === 'SHORT') return -1
  return 0
}

export function overlayBundle(candles: Candle[]) {
  const swings = findSwings(candles)
  return {
    swings,
    fvgs: detectFvgs(candles),
    orderBlocks: detectOrderBlocks(candles),
    structure: detectStructure(candles, swings),
    equals: detectEqualLevels(swings),
    pools: liquidityPools(swings),
    sweeps: detectSweeps(candles, detectEqualLevels(swings)),
  }
}
