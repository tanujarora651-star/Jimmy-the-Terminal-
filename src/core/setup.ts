import type { Candle, Sym } from './events'
import { atr, lastFinite } from './math.ts'
import { buildLevels } from './levels.ts'
import type { GateResult } from './gates'
import type { GovernorResult } from './governor'
import type { DualBrainResult } from './brains'
import { sprintAllowsArm } from './sprint.ts'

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
  brains: DualBrainResult | null
  sprint: boolean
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
  brains?: DualBrainResult | null
  sprint?: boolean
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
  let sl =
    opts.side === 'LONG'
      ? Math.min(entry, swing?.price ?? last.low) - buffer
      : Math.max(entry, swing?.price ?? last.high) + buffer
  const minRisk = Math.max(entry * 0.0035, 0.8 * a)
  if (Math.abs(entry - sl) < minRisk) sl = opts.side === 'LONG' ? entry - minRisk : entry + minRisk
  const risk = Math.abs(entry - sl)
  if (risk <= 0) return null
  if (opts.side === 'LONG' && !(sl < entry)) return null
  if (opts.side === 'SHORT' && !(sl > entry)) return null
  const magnets = levels.magnets.map((m) => m.price).filter((p) => (opts.side === 'LONG' ? p > entry : p < entry))
  const floors = [1.5, 2.5, 4] as const
  const tps = floors.map((multiple, i) => {
    const floor = opts.side === 'LONG' ? entry + risk * multiple : entry - risk * multiple
    const magnet = magnets[i]
    if (magnet == null) return floor
    if (opts.side === 'LONG') return magnet >= floor ? magnet : floor
    return magnet <= floor ? magnet : floor
  }) as [number, number, number]
  if (opts.side === 'LONG') {
    if (!(entry < tps[0] && tps[0] < tps[1] && tps[1] < tps[2])) {
      tps[0] = entry + risk * 1.5
      tps[1] = entry + risk * 2.5
      tps[2] = entry + risk * 4
    }
  } else if (!(entry > tps[0] && tps[0] > tps[1] && tps[1] > tps[2])) {
    tps[0] = entry - risk * 1.5
    tps[1] = entry - risk * 2.5
    tps[2] = entry - risk * 4
  }
  const grossTp1 = Math.abs(tps[0] - entry) / risk
  const cost = ((opts.feeBps + opts.slipBps) / 10000) * 2 * entry
  const blended = tps[0] * 0.4 + tps[1] * 0.35 + tps[2] * 0.25
  const net = (Math.abs(blended - entry) - cost - Math.abs(opts.funding) * entry) / risk
  const gateBlock = opts.gates.find((g) => g.status === 'block')
  const shrink = opts.gates.find((g) => g.status === 'shrink')
  const hard = Boolean(gateBlock) || opts.governor?.action === 'VETO'
  const distant = Math.abs(entry - mark) > maxDist + 1e-9
  const governorReady = opts.governor?.action === 'APPROVE' || opts.governor?.action === 'RESIZE'
  const brains = opts.brains ?? null
  const brainsAgree = !brains || (brains.aligned && brains.direction === opts.side)
  const sprintOk = sprintAllowsArm(net, Boolean(opts.sprint))
  const armed = !hard && !distant && governorReady && brainsAgree && sprintOk
  const blockReason = gateBlock?.reason ?? (opts.governor?.action === 'VETO' ? opts.governor.reasons[0] ?? 'Governor veto' : '')
  const caution = !brainsAgree
    ? 'SPLIT / CONFLICT: Claude and Grok do not agree, so the setup stays on WAIT.'
    : !sprintOk
    ? 'Sprint Mode waits for Net R:R of at least 2.5R at a fresh zone, FVG, or post-sweep reversal.'
    : distant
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
    brains,
    sprint: Boolean(opts.sprint),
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

export function refreshLockedSetup(
  setup: SetupRecord,
  mark: number,
  atrValue: number,
  governor: GovernorResult | null,
  now: number,
  barMs: number,
): SetupRecord {
  const hitSl = setup.side === 'LONG' ? mark <= setup.sl : mark >= setup.sl
  const hitTp3 = setup.side === 'LONG' ? mark >= setup.tps[2] : mark <= setup.tps[2]
  if (hitSl) return { ...setup, state: 'INVALIDATED', status: 'WATCH', governor }
  if (hitTp3) return { ...setup, state: 'CLOSED', status: 'WATCH', governor }
  if (now - setup.createdAt > 6 * barMs) return { ...setup, state: 'EXPIRED', status: 'WATCH', governor }
  const hard = governor?.action === 'VETO' || Boolean(setup.blockReason)
  const distant = Math.abs(mark - setup.entry) > 0.35 * Math.max(atrValue, setup.entry * 0.0001)
  const ready = governor?.action === 'APPROVE' || governor?.action === 'RESIZE'
  const brainsAgree = !setup.brains || (setup.brains.aligned && setup.brains.direction === setup.side)
  const sprintOk = sprintAllowsArm(setup.netRR, setup.sprint)
  const armed = !hard && !distant && ready && brainsAgree && sprintOk
  return {
    ...setup,
    governor,
    liq: liquidationFor(setup.side, setup.entry, setup.sl, governor?.leverage ?? 1),
    status: hard ? 'VETO' : armed ? 'ARMED' : 'WATCH',
    state: armed ? 'ARMED' : 'FORMING',
    caution: !brainsAgree ? 'SPLIT / CONFLICT: Claude and Grok do not agree, so the setup stays on WAIT.' : !sprintOk ? 'Sprint Mode waits for Net R:R of at least 2.5R at a fresh zone, FVG, or post-sweep reversal.' : distant ? 'Waiting for price to reach the entry level.' : setup.caution,
  }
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
