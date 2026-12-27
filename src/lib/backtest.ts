import type { BacktestResult, BacktestTrade, BotStyle, Candle, RiskSettings, Timeframe } from '../types'
import { atr, lastFinite } from './indicators'
import { detectStructure, findSwings } from './structure'
import { liquidationPrice } from './risk'
import { uid } from './format'

function styleParams(style: BotStyle): { lookback: number; atrStop: number; rr: number; hold: number } {
  if (style === 'scalp') return { lookback: 8, atrStop: 0.8, rr: 1.3, hold: 12 }
  if (style === 'intraday') return { lookback: 14, atrStop: 1.2, rr: 1.8, hold: 24 }
  return { lookback: 20, atrStop: 1.8, rr: 2.4, hold: 40 }
}

export function runBacktest(opts: {
  candles: Candle[]
  asset: BacktestResult['asset']
  style: BotStyle
  timeframe: Timeframe
  settings: RiskSettings
  source: string
  fundingRate?: number
}): BacktestResult {
  const { candles, settings } = opts
  const p = styleParams(opts.style)
  const trades: BacktestTrade[] = []
  let equity = settings.accountEquity
  let peak = equity
  let maxDd = 0
  let feesPaid = 0
  let fundingPaid = 0
  let liquidations = 0
  const feeRate = settings.takerFeeBps / 10000
  const slip = settings.slippageBps / 10000
  const funding = opts.fundingRate ?? 0

  for (let i = Math.max(40, p.lookback + 5); i < candles.length - 2; i++) {
    const window = candles.slice(0, i + 1)
    const swings = findSwings(window, 2, 2)
    const events = detectStructure(window, swings)
    const last = events[events.length - 1]
    if (!last) continue
    const a = lastFinite(atr(window, 14))
    if (!Number.isFinite(a) || a <= 0) continue
    const direction = last.side === 'bull' ? 'LONG' : 'SHORT'
    const entryRaw = candles[i].close
    const entry = direction === 'LONG' ? entryRaw * (1 + slip) : entryRaw * (1 - slip)
    const stop = direction === 'LONG' ? entry - a * p.atrStop : entry + a * p.atrStop
    const target = direction === 'LONG' ? entry + a * p.atrStop * p.rr : entry - a * p.atrStop * p.rr
    const liq = liquidationPrice(entry, settings.maxLeverage, direction)
    const riskPerUnit = Math.abs(entry - stop)
    const rawQty = (equity * (settings.riskPerTradePct / 100)) / riskPerUnit
    const maxQty = (equity * settings.maxLeverage) / entry
    const qty = Math.min(rawQty, maxQty)
    if (qty <= 0) continue

    let exit = candles[Math.min(candles.length - 1, i + p.hold)].close
    let exitTime = candles[Math.min(candles.length - 1, i + p.hold)].time
    let reason = 'time'
    for (let j = i + 1; j <= Math.min(candles.length - 1, i + p.hold); j++) {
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

    const barsHeld = Math.max(1, Math.round((exitTime - candles[i].time) / Math.max(1, candles[i + 1].time - candles[i].time)))
    const fundingWindows = barsHeld / (opts.timeframe === '1d' ? 3 : opts.timeframe === '4h' ? 2 : 8)
    const notional = qty * entry
    const fees = notional * feeRate + qty * exit * feeRate
    const fundingCost = notional * funding * fundingWindows * (direction === 'LONG' ? 1 : -1)
    const raw = direction === 'LONG' ? (exit - entry) * qty : (entry - exit) * qty
    const pnl = raw - fees - fundingCost
    feesPaid += fees
    fundingPaid += fundingCost
    equity += pnl
    peak = Math.max(peak, equity)
    maxDd = Math.max(maxDd, peak > 0 ? ((peak - equity) / peak) * 100 : 0)
    trades.push({
      entryTime: candles[i].time,
      exitTime,
      direction,
      entry,
      exit,
      pnl,
      fees,
      funding: fundingCost,
      reason,
    })
    i += 2
    if (maxDd >= settings.maxDrawdownPct) break
  }

  const wins = trades.filter((t) => t.pnl > 0)
  const losses = trades.filter((t) => t.pnl <= 0)
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0)
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0))
  const winRate = trades.length ? wins.length / trades.length : 0
  const expectancy = trades.length ? trades.reduce((s, t) => s + t.pnl, 0) / trades.length : 0
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0
  const netPnl = trades.reduce((s, t) => s + t.pnl, 0)
  const gateNotes: string[] = []
  if (trades.length < 12) gateNotes.push('Need at least 12 simulated trades.')
  if (profitFactor < 1.1) gateNotes.push('Profit factor must be ≥ 1.10 after fees.')
  if (expectancy <= 0) gateNotes.push('Expectancy after fees/funding must be positive.')
  if (maxDd > settings.maxDrawdownPct) gateNotes.push('Max drawdown breached the risk setting.')
  if (liquidations > 0) gateNotes.push('At least one simulated liquidation occurred.')
  const passed = gateNotes.length === 0

  return {
    id: uid('bt'),
    asset: opts.asset,
    style: opts.style,
    timeframe: opts.timeframe,
    bars: candles.length,
    trades,
    winRate,
    expectancy,
    profitFactor,
    netPnl,
    maxDrawdownPct: maxDd,
    feesPaid,
    fundingPaid,
    liquidations,
    passed,
    gateNotes: passed ? ['Passed fee-aware validation gate on this historical sample.'] : gateNotes,
    ranAt: Date.now(),
    source: opts.source,
  }
}
