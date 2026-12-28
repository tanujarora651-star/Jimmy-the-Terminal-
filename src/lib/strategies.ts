import type { BacktestResult, BacktestTrade, BotStyle, Candle, RiskSettings, Timeframe } from '../types'
import { atr, closes, ema, lastFinite } from './indicators'
import { detectFvgs, detectOrderBlocks, detectStructure, detectSweeps, detectEqualLevels, findSwings } from './structure'
import { liquidationPrice } from './risk'
import { uid } from './format'

export const STRATEGY_NAMES = [
  'EMA Trend + BOS Pullback',
  'Order Block + FVG Confluence',
  'Liquidity Sweep + Structure Shift',
  'Momentum Breakout + Volume/OI Expansion',
] as const

export type StrategyName = (typeof STRATEGY_NAMES)[number]

export interface StrategySignal {
  name: StrategyName
  side: 'LONG' | 'SHORT'
  entry: number
  stop: number
  takeProfits: [number, number, number]
}

function htfSlope(candles: Candle[]): number {
  const c = closes(candles)
  const e20 = ema(c, 20)
  const e50 = ema(c, 50)
  const a = e20.at(-1) ?? 0
  const b = e50.at(-1) ?? 0
  const prev = e20.at(-6) ?? a
  if (a > b && a > prev) return 1
  if (a < b && a < prev) return -1
  return 0
}

export function liveStrategySignal(candles: Candle[], name: StrategyName): StrategySignal | null {
  if (candles.length < 60) return null
  const last = candles[candles.length - 1]
  const a = lastFinite(atr(candles, 14))
  if (!Number.isFinite(a) || a <= 0) return null
  const slope = htfSlope(candles)
  const swings = findSwings(candles)
  const events = detectStructure(candles, swings)
  const lastEvent = events[events.length - 1]
  const fvgs = detectFvgs(candles).filter((g) => !g.filled)
  const obs = detectOrderBlocks(candles).filter((b) => !b.mitigated)
  const equals = detectEqualLevels(swings)
  const sweeps = detectSweeps(candles, equals)
  const volAvg = candles.slice(-21, -1).reduce((s, c) => s + c.volume, 0) / 20

  let side: 'LONG' | 'SHORT' | null = null
  if (name === 'EMA Trend + BOS Pullback') {
    const e20 = ema(closes(candles), 20).at(-1) ?? last.close
    const nearEma = Math.abs(last.close - e20) <= a * 0.55
    const inFvg = fvgs.some((g) => last.low <= g.top && last.high >= g.bottom)
    if (slope > 0 && lastEvent?.side === 'bull' && (nearEma || inFvg)) side = 'LONG'
    if (slope < 0 && lastEvent?.side === 'bear' && (nearEma || inFvg)) side = 'SHORT'
  } else if (name === 'Order Block + FVG Confluence') {
    const bull = obs.find((b) => b.side === 'bull' && fvgs.some((g) => g.side === 'bull' && g.bottom <= b.top && g.top >= b.bottom))
    const bear = obs.find((b) => b.side === 'bear' && fvgs.some((g) => g.side === 'bear' && g.bottom <= b.top && g.top >= b.bottom))
    if (slope >= 0 && bull && last.low <= bull.top && last.close >= bull.bottom) side = 'LONG'
    if (slope <= 0 && bear && last.high >= bear.bottom && last.close <= bear.top) side = 'SHORT'
  } else if (name === 'Liquidity Sweep + Structure Shift') {
    const sweptLow = sweeps.some((s) => s.note.toLowerCase().includes('sell-side') || s.note.toLowerCase().includes('eql'))
    const sweptHigh = sweeps.some((s) => s.note.toLowerCase().includes('buy-side') || s.note.toLowerCase().includes('eqh'))
    if (sweptLow && lastEvent?.type === 'CHoCH' && lastEvent.side === 'bull') side = 'LONG'
    if (sweptHigh && lastEvent?.type === 'CHoCH' && lastEvent.side === 'bear') side = 'SHORT'
    if (!side && sweptLow && last.close > last.open) side = 'LONG'
    if (!side && sweptHigh && last.close < last.open) side = 'SHORT'
  } else {
    const rangeHigh = Math.max(...candles.slice(-21, -1).map((c) => c.high))
    const rangeLow = Math.min(...candles.slice(-21, -1).map((c) => c.low))
    const volExpand = last.volume > volAvg * 1.35
    if (volExpand && last.close > rangeHigh && slope >= 0) side = 'LONG'
    if (volExpand && last.close < rangeLow && slope <= 0) side = 'SHORT'
  }
  if (!side) return null
  const entry = last.close
  const stop = side === 'LONG' ? Math.min(last.low, entry - a * 1.05) : Math.max(last.high, entry + a * 1.05)
  const risk = Math.abs(entry - stop)
  if (risk <= 0) return null
  const takeProfits: [number, number, number] =
    side === 'LONG' ? [entry + risk * 1.2, entry + risk * 2.0, entry + risk * 3.0] : [entry - risk * 1.2, entry - risk * 2.0, entry - risk * 3.0]
  return { name, side, entry, stop, takeProfits }
}

function simulate(
  candles: Candle[],
  name: StrategyName,
  settings: RiskSettings,
  timeframe: Timeframe,
  fundingRate: number,
): { trades: BacktestTrade[]; maxDd: number; feesPaid: number; fundingPaid: number; liquidations: number } {
  const trades: BacktestTrade[] = []
  let equity = settings.accountEquity
  let peak = equity
  let maxDd = 0
  let feesPaid = 0
  let fundingPaid = 0
  let liquidations = 0
  const feeRate = settings.takerFeeBps / 10000
  const slip = settings.slippageBps / 10000
  const hold = timeframe === '1m' || timeframe === '5m' ? 16 : timeframe === '1d' ? 12 : 24

  for (let i = 60; i < candles.length - 2; i++) {
    const window = candles.slice(Math.max(0, i - 180), i + 1)
    const signal = liveStrategySignal(window, name)
    if (!signal) continue
    const direction = signal.side
    const entry = direction === 'LONG' ? signal.entry * (1 + slip) : signal.entry * (1 - slip)
    const stop = signal.stop
    const target = signal.takeProfits[1]
    const liq = liquidationPrice(entry, settings.maxLeverage, direction)
    const riskPerUnit = Math.abs(entry - stop)
    const qty = Math.min((equity * (settings.riskPerTradePct / 100)) / riskPerUnit, (equity * settings.maxLeverage) / entry)
    if (qty <= 0) continue

    let exit = candles[Math.min(candles.length - 1, i + hold)].close
    let exitTime = candles[Math.min(candles.length - 1, i + hold)].time
    let reason = 'time'
    for (let j = i + 1; j <= Math.min(candles.length - 1, i + hold); j++) {
      const bar = candles[j]
      if (direction === 'LONG') {
        if (bar.low <= liq) {
          exit = liq
          exitTime = bar.time
          reason = 'liquidation'
          liquidations += 1
          break
        }
        if (bar.low <= stop) {
          exit = stop * (1 - slip)
          exitTime = bar.time
          reason = 'stop'
          break
        }
        if (bar.high >= target) {
          exit = target * (1 - slip)
          exitTime = bar.time
          reason = 'target'
          break
        }
      } else {
        if (bar.high >= liq) {
          exit = liq
          exitTime = bar.time
          reason = 'liquidation'
          liquidations += 1
          break
        }
        if (bar.high >= stop) {
          exit = stop * (1 + slip)
          exitTime = bar.time
          reason = 'stop'
          break
        }
        if (bar.low <= target) {
          exit = target * (1 + slip)
          exitTime = bar.time
          reason = 'target'
          break
        }
      }
    }

    const barsHeld = Math.max(1, Math.round((exitTime - candles[i].time) / Math.max(1, candles[Math.min(i + 1, candles.length - 1)].time - candles[i].time)))
    const fundingWindows = barsHeld / (timeframe === '1d' ? 3 : timeframe === '4h' ? 2 : 8)
    const notional = qty * entry
    const fees = notional * feeRate + qty * exit * feeRate
    const fundingCost = notional * fundingRate * fundingWindows * (direction === 'LONG' ? 1 : -1)
    const raw = direction === 'LONG' ? (exit - entry) * qty : (entry - exit) * qty
    const pnl = raw - fees - fundingCost
    feesPaid += fees
    fundingPaid += fundingCost
    equity += pnl
    peak = Math.max(peak, equity)
    maxDd = Math.max(maxDd, peak > 0 ? ((peak - equity) / peak) * 100 : 0)
    trades.push({ entryTime: candles[i].time, exitTime, direction, entry, exit, pnl, fees, funding: fundingCost, reason })
    i += 2
    if (maxDd >= settings.maxDrawdownPct) break
  }
  return { trades, maxDd, feesPaid, fundingPaid, liquidations }
}

function summarize(trades: BacktestTrade[], equity: number) {
  const wins = trades.filter((t) => t.pnl > 0)
  const losses = trades.filter((t) => t.pnl <= 0)
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0)
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0))
  const winRate = trades.length ? wins.length / trades.length : 0
  const expectancy = trades.length ? trades.reduce((s, t) => s + t.pnl, 0) / trades.length : 0
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0
  const riskUnit = Math.abs(equity * 0.01) || 1
  const expectancyR = trades.length ? expectancy / riskUnit : 0
  return { winRate, expectancy, profitFactor, expectancyR, netPnl: trades.reduce((s, t) => s + t.pnl, 0) }
}

export function runStrategyEnsemble(opts: {
  candles: Candle[]
  asset: BacktestResult['asset']
  style: BotStyle
  timeframe: Timeframe
  settings: RiskSettings
  source: string
  fundingRate?: number
}): BacktestResult {
  const rows = STRATEGY_NAMES.map((name) => {
    const sim = simulate(opts.candles, name, opts.settings, opts.timeframe, opts.fundingRate ?? 0)
    const stats = summarize(sim.trades, opts.settings.accountEquity)
    return { name, sim, stats }
  })
  const ranked = [...rows].sort((a, b) => b.stats.expectancy - a.stats.expectancy)
  const bestPositive = ranked.find((r) => r.stats.expectancy > 0 && r.stats.profitFactor >= 1 && r.sim.trades.length >= 8)
  const chosen = bestPositive ?? ranked[0]
  const gateNotes: string[] = []
  if (!bestPositive) gateNotes.push('No strategy showed positive historical expectancy after fees on this sample.')
  if ((chosen?.sim.trades.length ?? 0) < 8) gateNotes.push('Need at least 8 simulated trades.')
  if ((chosen?.stats.profitFactor ?? 0) < 1) gateNotes.push('Profit factor is below 1.00 after fees.')
  if ((chosen?.sim.maxDd ?? 0) > opts.settings.maxDrawdownPct) gateNotes.push('Max drawdown breached the risk setting.')
  const passed = Boolean(bestPositive) && gateNotes.length === 0

  return {
    id: uid('bt'),
    asset: opts.asset,
    style: opts.style,
    timeframe: opts.timeframe,
    bars: opts.candles.length,
    trades: chosen?.sim.trades ?? [],
    winRate: chosen?.stats.winRate ?? 0,
    expectancy: chosen?.stats.expectancy ?? 0,
    profitFactor: chosen?.stats.profitFactor ?? 0,
    netPnl: chosen?.stats.netPnl ?? 0,
    maxDrawdownPct: chosen?.sim.maxDd ?? 0,
    feesPaid: chosen?.sim.feesPaid ?? 0,
    fundingPaid: chosen?.sim.fundingPaid ?? 0,
    liquidations: chosen?.sim.liquidations ?? 0,
    passed,
    gateNotes: passed ? [`Selected ${chosen?.name} from measured historical expectancy.`] : gateNotes,
    ranAt: Date.now(),
    source: opts.source,
    strategyName: bestPositive ? bestPositive.name : 'LOW EDGE / WATCH ONLY',
    expectancyR: chosen?.stats.expectancyR ?? 0,
    ensemble: ranked.map((r) => ({
      name: r.name,
      winRate: r.stats.winRate,
      profitFactor: r.stats.profitFactor,
      expectancyR: r.stats.expectancyR,
      maxDrawdownPct: r.sim.maxDd,
      trades: r.sim.trades.length,
      expectancy: r.stats.expectancy,
    })),
  }
}

export function pickLiveSetup(candles: Candle[], backtest: BacktestResult | null): StrategySignal | null {
  if (!backtest?.passed || !backtest.strategyName || backtest.strategyName === 'LOW EDGE / WATCH ONLY') return null
  return liveStrategySignal(candles, backtest.strategyName as StrategyName)
}
