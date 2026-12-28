import type { Candle, Sym } from './events'
import { atr, lastFinite } from './math'
import { buildLevels } from './levels'
import type { GateResult } from './gates'
import type { GovernorResult } from './governor'

export type SetupState = 'FORMING' | 'ARMED' | 'TRIGGERED' | 'MANAGING' | 'CLOSED' | 'EXPIRED' | 'INVALIDATED'

export interface SetupRecord {
  id: string
  hash: string
  createdAt: number
  sym: Sym
  side: 'LONG' | 'SHORT'
  state: SetupState
  entry: number
  sl: number
  tps: [number, number, number]
  split: [0.4, 0.35, 0.25]
  gates: GateResult[]
  governor: GovernorResult | null
  evidenceLabel: string
  blockReason: string
  netRR: number
  regime: string
}

export function buildSetup(opts: {
  sym: Sym
  candles: Candle[]
  side: 'LONG' | 'SHORT'
  spread: number
  feeBps: number
  slipBps: number
  funding: number
  similarCount: number
  gates: GateResult[]
  governor: GovernorResult | null
  regime: string
}): SetupRecord | null {
  const candles = opts.candles
  const last = candles.at(-1)
  if (!last || candles.length < 40) return null
  const levels = buildLevels(candles)
  const a = lastFinite(atr(candles, 14)) || last.close * 0.004
  const swing = [...levels.swings].reverse().find((s) => (opts.side === 'LONG' ? s.kind === 'low' : s.kind === 'high'))
  const buffer = Math.max(0.25 * a, 3 * opts.spread)
  const entry = opts.side === 'LONG' ? Math.min(last.close, levels.profile.poc) : Math.max(last.close, levels.profile.poc)
  const sl = opts.side === 'LONG' ? (swing?.price ?? last.low) - buffer : (swing?.price ?? last.high) + buffer
  const risk = Math.abs(entry - sl)
  if (risk <= 0) return null
  const magnets = levels.magnets.map((m) => m.price).filter((p) => (opts.side === 'LONG' ? p > entry : p < entry))
  const raw: [number, number, number] =
    opts.side === 'LONG'
      ? [entry + risk * 1.2, entry + risk * 2, entry + risk * 3]
      : [entry - risk * 1.2, entry - risk * 2, entry - risk * 3]
  const drafted = [
    magnets[0] ? (opts.side === 'LONG' ? Math.min(raw[0], magnets[0] - opts.spread) : Math.max(raw[0], magnets[0] + opts.spread)) : raw[0],
    magnets[1] ?? raw[1],
    magnets[2] ?? raw[2],
  ].sort((a, b) => (opts.side === 'LONG' ? a - b : b - a))
  const tps: [number, number, number] = [drafted[0]!, drafted[1]!, drafted[2]!]
  const grossTp1 = Math.abs(tps[0] - entry) / risk
  const cost = ((opts.feeBps + opts.slipBps) / 10000) * 2 * entry
  const blended = tps[0] * 0.4 + tps[1] * 0.35 + tps[2] * 0.25
  const net = (Math.abs(blended - entry) - cost - Math.abs(opts.funding) * entry) / risk
  const gateBlock = opts.gates.find((g) => g.status === 'block')
  const blocked = Boolean(gateBlock) || grossTp1 < 1 || net < 1.3 || opts.governor?.action === 'VETO'
  const blockReason = gateBlock?.reason ?? (grossTp1 < 1 || net < 1.3 ? 'TP1 below 1.0R gross or 1.3R net' : opts.governor?.action === 'VETO' ? opts.governor.reasons[0] ?? 'Governor veto' : '')
  return {
    id: `${opts.sym}_${last.time}_${opts.side}`,
    hash: '',
    createdAt: last.time,
    sym: opts.sym,
    side: opts.side,
    state: blocked ? 'FORMING' : 'ARMED',
    entry,
    sl,
    tps,
    split: [0.4, 0.35, 0.25],
    gates: opts.gates,
    governor: opts.governor,
    evidenceLabel: opts.similarCount < 100 ? 'Not enough evidence' : `${opts.similarCount} similar setups`,
    blockReason,
    netRR: net,
    regime: opts.regime,
  }
}

export function advanceSetup(setup: SetupRecord, price: number, now: number): SetupRecord {
  if (setup.blockReason || setup.state === 'CLOSED' || setup.state === 'EXPIRED' || setup.state === 'INVALIDATED') return setup
  let state: SetupState = setup.state
  if (now - setup.createdAt > 16 * 15 * 60_000) state = 'EXPIRED'
  else if (setup.side === 'LONG' ? price <= setup.sl : price >= setup.sl) state = 'INVALIDATED'
  else if (setup.side === 'LONG' ? price >= setup.tps[2] : price <= setup.tps[2]) state = 'CLOSED'
  else if (setup.state === 'TRIGGERED' || setup.state === 'MANAGING') state = 'MANAGING'
  else if (Math.abs(price - setup.entry) / setup.entry < 0.0008) state = 'TRIGGERED'
  return state === setup.state ? setup : { ...setup, state }
}
