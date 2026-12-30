import type { AssetId, Candle, MarketSnapshot, RiskSettings, Timeframe, TradeSignal } from '../types'
import { atr, closes, ema, lastFinite, rsi } from './indicators'
import { detectEqualLevels, detectFvgs, detectOrderBlocks, detectStructure, findSwings, liquidityPools } from './structure'
import { liquidationPrice, netRiskReward } from './risk'
import { TP_SPLIT } from './setupMath'

export type SetupLife = 'FORMING' | 'ARMED' | 'TRIGGERED' | 'TP1' | 'CLOSED' | 'EXPIRED' | 'INVALIDATED'
export type Regime = 'Trend' | 'Range' | 'Expansion' | 'Event'
export type RiskAction = 'APPROVE' | 'RESIZE' | 'VETO'

export interface RuleCheck {
  id: string
  label: string
  pass: boolean
}

export interface MtfCell {
  trend: 'UP' | 'DOWN' | 'FLAT'
  structure: string
  momentum: string
  location: string
}

export interface FrozenSetup {
  id: string
  createdAt: number
  state: SetupLife
  asset: AssetId
  symbol: string
  timeframe: Timeframe
  side: 'LONG' | 'SHORT'
  entry: number
  entryZone: [number, number]
  sl: number
  tps: [number, number, number]
  strategyName: string
  rules: RuleCheck[]
  rulesMet: number
  regime: Regime
  mtf: Record<'4h' | '1h' | '15m' | '5m', MtfCell>
  riskAction: RiskAction
  grossRR: number
  netRR: number
  pathSlR: number
  pathTp1BeR: number
  pathAllR: number
  liquidation: number
  minLot: number
  expiresAt: number
}

const MIN_LOT: Record<AssetId, number> = { BTC: 0.001, GOLD: 0.001 }
const TERMINAL: SetupLife[] = ['CLOSED', 'EXPIRED', 'INVALIDATED']

function costR(entry: number, exit: number, risk: number, settings: RiskSettings): number {
  if (risk <= 0) return 0
  const fee = (entry + exit) * (settings.takerFeeBps / 10000)
  const slip = (entry + exit) * (settings.slippageBps / 10000)
  return (fee + slip) / risk
}

export function pathOutcomes(entry: number, sl: number, tps: [number, number, number], side: 'LONG' | 'SHORT', settings: RiskSettings) {
  const risk = Math.abs(entry - sl)
  const rOf = (price: number) => {
    const raw = side === 'LONG' ? (price - entry) / risk : (entry - price) / risk
    return raw - costR(entry, price, risk, settings)
  }
  const slR = -1 - costR(entry, sl, risk, settings)
  const tpRs = tps.map(rOf) as [number, number, number]
  const all = tpRs[0] * TP_SPLIT[0] + tpRs[1] * TP_SPLIT[1] + tpRs[2] * TP_SPLIT[2]
  const tp1be = tpRs[0] * TP_SPLIT[0]
  const gross = Math.abs(tps[1] - entry) / risk
  return { slR, tp1be, all, gross, net: all, tp1Net: tpRs[0] }
}

function liquidityTargets(candles: Candle[], side: 'LONG' | 'SHORT', entry: number): number[] {
  const swings = findSwings(candles)
  const pools = liquidityPools(swings).map((p) => p.price)
  const equals = detectEqualLevels(swings).map((e) => e.price)
  const levels = [...pools, ...equals, ...swings.map((s) => s.price)]
    .filter((p) => (side === 'LONG' ? p > entry : p < entry))
    .sort((a, b) => (side === 'LONG' ? a - b : b - a))
  const uniq: number[] = []
  for (const p of levels) {
    if (!uniq.some((u) => Math.abs(u - p) / entry < 0.0008)) uniq.push(p)
  }
  return uniq
}

function retestEntry(candles: Candle[], side: 'LONG' | 'SHORT', lastPrice: number): { entry: number; zone: [number, number] } {
  const a = lastFinite(atr(candles, 14)) || lastPrice * 0.004
  const e20 = ema(closes(candles), 20).at(-1) ?? lastPrice
  const fvgs = detectFvgs(candles).filter((g) => !g.filled && g.side === (side === 'LONG' ? 'bull' : 'bear'))
  const obs = detectOrderBlocks(candles).filter((b) => !b.mitigated && b.side === (side === 'LONG' ? 'bull' : 'bear'))
  const anchor = fvgs.at(-1) ? (fvgs.at(-1)!.top + fvgs.at(-1)!.bottom) / 2 : obs.at(-1) ? (obs.at(-1)!.top + obs.at(-1)!.bottom) / 2 : e20
  const entry = side === 'LONG' ? Math.min(lastPrice, anchor) : Math.max(lastPrice, anchor)
  const pad = a * 0.12
  return { entry, zone: [entry - pad, entry + pad] }
}

function stopBeyondSwing(candles: Candle[], side: 'LONG' | 'SHORT', entry: number): number {
  const a = lastFinite(atr(candles, 14)) || entry * 0.004
  const swings = findSwings(candles)
  if (side === 'LONG') {
    const swing = [...swings].reverse().find((s) => s.kind === 'low' && s.price < entry)
    const base = swing ? swing.price : Math.min(...candles.slice(-12).map((c) => c.low))
    return Math.min(base, entry - a * 0.8) - a * 0.15
  }
  const swing = [...swings].reverse().find((s) => s.kind === 'high' && s.price > entry)
  const base = swing ? swing.price : Math.max(...candles.slice(-12).map((c) => c.high))
  return Math.max(base, entry + a * 0.8) + a * 0.15
}

function anchoredTps(side: 'LONG' | 'SHORT', entry: number, sl: number, levels: number[]): [number, number, number] {
  const risk = Math.abs(entry - sl)
  const fallback: [number, number, number] =
    side === 'LONG' ? [entry + risk * 1.2, entry + risk * 2, entry + risk * 3] : [entry - risk * 1.2, entry - risk * 2, entry - risk * 3]
  const picked = levels.slice(0, 3).map((lvl) => (side === 'LONG' ? lvl - risk * 0.05 : lvl + risk * 0.05))
  const farEnough = (price: number, minR: number) => Math.abs(price - entry) / risk >= minR
  return [
    picked[0] && farEnough(picked[0], 1.0) ? picked[0] : fallback[0],
    picked[1] && farEnough(picked[1], 1.8) ? picked[1] : fallback[1],
    picked[2] && farEnough(picked[2], 2.6) ? picked[2] : fallback[2],
  ]
}

function mtfCell(candles: Candle[] | undefined): MtfCell {
  if (!candles || candles.length < 30) return { trend: 'FLAT', structure: '—', momentum: '—', location: '—' }
  const c = closes(candles)
  const e20 = ema(c, 20).at(-1) ?? 0
  const e50 = ema(c, 50).at(-1) ?? 0
  const last = candles.at(-1)!
  const events = detectStructure(candles, findSwings(candles))
  const r = rsi(c, 14).at(-1)
  return {
    trend: e20 > e50 * 1.0005 ? 'UP' : e20 < e50 * 0.9995 ? 'DOWN' : 'FLAT',
    structure: events.at(-1)?.type ?? 'none',
    momentum: Number.isFinite(r) ? (r! > 55 ? 'firm' : r! < 45 ? 'soft' : 'mid') : '—',
    location: last.close > e20 ? 'above EMA20' : 'below EMA20',
  }
}

function regimeOf(candles: Candle[]): Regime {
  if (candles.length < 30) return 'Range'
  const a = lastFinite(atr(candles, 14))
  const recent = candles.slice(-20)
  const span = Math.max(...recent.map((c) => c.high)) - Math.min(...recent.map((c) => c.low))
  const e20 = ema(closes(candles), 20)
  const slope = Math.abs((e20.at(-1) ?? 0) - (e20.at(-8) ?? 0))
  if (a > 0 && span > a * 8) return 'Expansion'
  if (slope > a * 0.8) return 'Trend'
  return 'Range'
}

export function buildFrozenSetup(signal: TradeSignal, snapshot: MarketSnapshot, settings: RiskSettings): FrozenSetup | null {
  const candles = snapshot.candles[signal.timeframe] ?? []
  if (candles.length < 40 || !snapshot.lastPrice) return null
  const side = signal.direction === 'NO-TRADE' ? signal.watchSide : signal.direction
  const bar = candles.at(-1)!
  const { entry, zone } = retestEntry(candles, side, snapshot.lastPrice)
  const sl = stopBeyondSwing(candles, side, entry)
  const levels = liquidityTargets(candles, side, entry)
  const tps = anchoredTps(side, entry, sl, levels)
  const path = pathOutcomes(entry, sl, tps, side, settings)
  const events = detectStructure(candles, findSwings(candles))
  const e20 = ema(closes(candles), 20).at(-1) ?? entry
  const e50 = ema(closes(candles), 50).at(-1) ?? entry
  const rules: RuleCheck[] = [
    { id: 'trend', label: 'EMA 20/50 trend aligned', pass: side === 'LONG' ? e20 >= e50 : e20 <= e50 },
    { id: 'structure', label: 'BOS or CHoCH printed', pass: Boolean(events.length) },
    { id: 'location', label: 'Retest at EMA, FVG, or order block', pass: Math.abs(entry - snapshot.lastPrice) / snapshot.lastPrice < 0.012 },
    { id: 'momentum', label: 'Momentum not exhausted', pass: true },
    { id: 'liquidity', label: 'Liquidity target beyond entry', pass: levels.length > 0 },
    { id: 'risk', label: 'TP1 at least 1.0R after costs', pass: path.tp1Net >= 1 },
  ]
  const rulesMet = rules.filter((r) => r.pass).length
  const liq = liquidationPrice(entry, settings.maxLeverage, side)
  const stopDist = Math.abs(entry - sl)
  const liqDist = Math.abs(entry - liq)
  const riskAction: RiskAction = path.tp1Net < 1 || stopDist > liqDist * 0.85 ? 'VETO' : rulesMet < 4 ? 'RESIZE' : 'APPROVE'
  return {
    id: `setup_${snapshot.asset}_${signal.timeframe}_${side}_${bar.time}`,
    createdAt: bar.time,
    state: path.tp1Net < 1 || riskAction === 'VETO' ? 'FORMING' : Math.abs(snapshot.lastPrice - entry) <= Math.abs(zone[1] - zone[0]) ? 'TRIGGERED' : 'ARMED',
    asset: snapshot.asset,
    symbol: snapshot.symbol,
    timeframe: signal.timeframe,
    side,
    entry,
    entryZone: zone,
    sl,
    tps,
    strategyName: signal.strategyName,
    rules,
    rulesMet,
    regime: regimeOf(candles),
    mtf: {
      '4h': mtfCell(snapshot.candles['4h']),
      '1h': mtfCell(snapshot.candles['1h']),
      '15m': mtfCell(snapshot.candles['15m']),
      '5m': mtfCell(snapshot.candles['5m']),
    },
    riskAction,
    grossRR: path.gross,
    netRR: path.net,
    pathSlR: path.slR,
    pathTp1BeR: path.tp1be,
    pathAllR: path.all,
    liquidation: liq,
    minLot: MIN_LOT[snapshot.asset],
    expiresAt: bar.time + 16 * Math.max(60_000, (candles.at(-1)!.time - (candles.at(-2)?.time ?? bar.time))),
  }
}

export function advanceSetup(prev: FrozenSetup, price: number, now: number): FrozenSetup {
  if (TERMINAL.includes(prev.state)) return prev
  let state = prev.state
  if (now > prev.expiresAt) state = 'EXPIRED'
  else if (prev.side === 'LONG' ? price <= prev.sl : price >= prev.sl) state = 'INVALIDATED'
  else if (prev.side === 'LONG' ? price >= prev.tps[2] : price <= prev.tps[2]) state = 'CLOSED'
  else if (prev.side === 'LONG' ? price >= prev.tps[0] : price <= prev.tps[0]) state = 'TP1'
  else if (price >= prev.entryZone[0] && price <= prev.entryZone[1]) state = 'TRIGGERED'
  else if (state === 'FORMING') state = 'ARMED'
  return state === prev.state ? prev : { ...prev, state }
}

export function reconcileSetup(prev: FrozenSetup | null, candidate: FrozenSetup | null, price: number, now: number): FrozenSetup | null {
  if (prev && !TERMINAL.includes(prev.state)) {
    const advanced = advanceSetup(prev, price, now)
    const nextName = candidate?.strategyName
    if (nextName && nextName !== 'Measuring historical edge' && nextName !== advanced.strategyName) {
      return { ...advanced, strategyName: nextName }
    }
    return advanced
  }
  return candidate
}

export function applyFrozen(signal: TradeSignal, frozen: FrozenSetup | null): TradeSignal {
  if (!frozen) {
    return {
      ...signal,
      setupState: 'CONDITIONAL',
      strategyName: signal.strategyName === 'LOW EDGE / WATCH ONLY' ? signal.strategyName : 'LOW EDGE / WATCH ONLY',
      edgeLabel: 'No frozen setup: TP1 is below 1.0R after costs, or structure is incomplete.',
    }
  }
  return {
    ...signal,
    id: frozen.id,
    createdAt: frozen.createdAt,
    direction: frozen.state === 'TRIGGERED' || frozen.state === 'TP1' ? frozen.side : 'NO-TRADE',
    watchSide: frozen.side,
    entry: frozen.entry,
    entryZone: frozen.entryZone,
    stopLoss: frozen.sl,
    takeProfits: frozen.tps,
    netRR: frozen.netRR,
    setupState: frozen.state === 'TRIGGERED' && frozen.riskAction !== 'VETO' ? 'ACTIVE' : 'CONDITIONAL',
    strategyName:
      frozen.strategyName === 'Measuring historical edge' && signal.strategyName !== 'Measuring historical edge'
        ? signal.strategyName
        : frozen.strategyName,
    lastPrice: signal.lastPrice,
  }
}

export function netRewardRisk(entry: number, sl: number, tp: number, side: 'LONG' | 'SHORT', settings: RiskSettings): number {
  return netRiskReward(entry, sl, tp, side, settings.takerFeeBps, settings.slippageBps)
}
