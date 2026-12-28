import type { Candle, Sym } from './events'
import { atr, lastFinite } from './math.ts'
import { buildLevels } from './levels.ts'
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
  caution: string
  status: 'ARMED' | 'WATCH' | 'VETO'
  netRR: number
  regime: string
  liq: number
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
  councilStance?: number
}): SetupRecord | null {
  const candles = opts.candles
  const last = candles.at(-1)
  if (!last || candles.length < 40) return null
  const levels = buildLevels(candles)
  const a = lastFinite(atr(candles, 14)) || last.close * 0.004
  const mark = last.close
  const maxDist = 0.35 * a
  const swing = [...levels.swings].reverse().find((s) => (opts.side === 'LONG' ? s.kind === 'low' : s.kind === 'high'))
  const buffer = Math.max(0.25 * a, 3 * opts.spread)
  const zone = [...levels.gaps.filter((g) => !g.expired), ...levels.blocks.filter((b) => !b.expired)]
    .map((z) => (mark >= z.bottom && mark <= z.top ? mark : (z.top + z.bottom) / 2))
    .filter((price) => Math.abs(price - mark) <= maxDist)
    .sort((x, y) => Math.abs(x - mark) - Math.abs(y - mark))[0]
  const rawEntry = zone ?? mark
  const entry = Math.min(mark + maxDist, Math.max(mark - maxDist, rawEntry))
  const sl =
    opts.side === 'LONG'
      ? Math.min(entry, swing?.price ?? last.low) - buffer
      : Math.max(entry, swing?.price ?? last.high) + buffer
  const risk = Math.abs(entry - sl)
  if (risk <= 0) return null
  if (opts.side === 'LONG' && !(sl < entry)) return null
  if (opts.side === 'SHORT' && !(sl > entry)) return null
  const magnets = levels.magnets.map((m) => m.price).filter((p) => (opts.side === 'LONG' ? p > entry : p < entry))
  const raw: [number, number, number] =
    opts.side === 'LONG'
      ? [entry + risk * 1.2, entry + risk * 2, entry + risk * 3]
      : [entry - risk * 1.2, entry - risk * 2, entry - risk * 3]
  const drafted = [
    magnets[0] ? (opts.side === 'LONG' ? Math.min(raw[0], magnets[0] - opts.spread) : Math.max(raw[0], magnets[0] + opts.spread)) : raw[0],
    magnets[1] ?? raw[1],
    magnets[2] ?? raw[2],
  ]
    .map((price, i) => {
      const fallback = raw[i]!
      if (opts.side === 'LONG') return price > entry ? price : fallback
      return price < entry ? price : fallback
    })
    .sort((x, y) => (opts.side === 'LONG' ? x - y : y - x))
  const tps: [number, number, number] = [drafted[0]!, drafted[1]!, drafted[2]!]
  if (opts.side === 'LONG' && !(entry < tps[0] && tps[0] < tps[1] && tps[1] < tps[2])) {
    tps[0] = entry + risk * 1.2
    tps[1] = entry + risk * 2
    tps[2] = entry + risk * 3
  }
  if (opts.side === 'SHORT' && !(entry > tps[0] && tps[0] > tps[1] && tps[1] > tps[2])) {
    tps[0] = entry - risk * 1.2
    tps[1] = entry - risk * 2
    tps[2] = entry - risk * 3
  }
  const grossTp1 = Math.abs(tps[0] - entry) / risk
  const cost = ((opts.feeBps + opts.slipBps) / 10000) * 2 * entry
  const blended = tps[0] * 0.4 + tps[1] * 0.35 + tps[2] * 0.25
  const net = (Math.abs(blended - entry) - cost - Math.abs(opts.funding) * entry) / risk
  const gateBlock = opts.gates.find((g) => g.status === 'block')
  const shrink = opts.gates.find((g) => g.status === 'shrink')
  const hard = Boolean(gateBlock) || opts.governor?.action === 'VETO'
  const distant = Math.abs(entry - mark) > maxDist + 1e-9
  const councilAgrees = opts.councilStance == null || (opts.side === 'LONG' ? opts.councilStance >= -0.05 : opts.councilStance <= 0.05)
  const governorReady = opts.governor?.action === 'APPROVE' || opts.governor?.action === 'RESIZE'
  const armed = !hard && !distant && councilAgrees && governorReady
  const blockReason = gateBlock?.reason ?? (opts.governor?.action === 'VETO' ? opts.governor.reasons[0] ?? 'Governor veto' : '')
  const caution = distant
    ? 'Waiting for price to reach the entry level.'
    : shrink?.reason ?? (grossTp1 < 1 || net < 1.3 ? 'Net R:R is thin after costs.' : opts.governor?.action === 'RESIZE' ? opts.governor.reasons[0] ?? 'Governor resize' : '')
  return {
    id: `${opts.sym}_${last.time}_${opts.side}`,
    hash: '',
    createdAt: last.time,
    sym: opts.sym,
    side: opts.side,
    state: armed ? 'ARMED' : 'FORMING',
    entry,
    sl,
    tps,
    split: [0.4, 0.35, 0.25],
    gates: opts.gates,
    governor: opts.governor,
    evidenceLabel: opts.similarCount < 100 ? 'Not enough evidence' : `${opts.similarCount} similar setups`,
    blockReason,
    caution,
    status: hard ? 'VETO' : armed ? 'ARMED' : 'WATCH',
    netRR: net,
    regime: opts.regime,
    liq: liquidationFor(opts.side, entry, sl, opts.governor?.leverage ?? 1),
  }
}

function liquidationFor(side: 'LONG' | 'SHORT', entry: number, sl: number, leverage: number): number {
  let lev = Math.max(1, leverage)
  let liq = side === 'LONG' ? entry * (1 - 1 / lev) : entry * (1 + 1 / lev)
  while (lev > 1 && (side === 'LONG' ? liq >= sl : liq <= sl)) {
    lev -= 1
    liq = side === 'LONG' ? entry * (1 - 1 / lev) : entry * (1 + 1 / lev)
  }
  return liq
}

export function advanceSetup(setup: SetupRecord, price: number, now: number): SetupRecord {
  if (setup.status === 'VETO' || setup.state === 'CLOSED' || setup.state === 'EXPIRED' || setup.state === 'INVALIDATED') return setup
  let state: SetupState = setup.state
  if (now - setup.createdAt > 16 * 15 * 60_000) state = 'EXPIRED'
  else if (setup.side === 'LONG' ? price <= setup.sl : price >= setup.sl) state = 'INVALIDATED'
  else if (setup.side === 'LONG' ? price >= setup.tps[2] : price <= setup.tps[2]) state = 'CLOSED'
  else if (setup.state === 'TRIGGERED' || setup.state === 'MANAGING') state = 'MANAGING'
  else if (Math.abs(price - setup.entry) / setup.entry < 0.0008) state = 'TRIGGERED'
  return state === setup.state ? setup : { ...setup, state }
}
