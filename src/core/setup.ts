import type { Candle, Sym } from './events'
import { atr, ema, lastFinite } from './math.ts'
import { buildLevels } from './levels.ts'
import { buildOverlayModel } from './overlays.ts'
import type { GateResult } from './gates'
import type { GovernorResult } from './governor'
import type { DualBrainResult } from './brains'
import { sprintAllowsArm } from './sprint.ts'
import type { Timeframe } from '../venues/tfguard'

export type SetupState = 'FORMING' | 'ARMED' | 'TRIGGERED' | 'MANAGING' | 'CLOSED' | 'EXPIRED' | 'INVALIDATED'
export type SetupStatus = 'ARMED' | 'PENDING' | 'WATCH' | 'VETO'
export type Playbook = 'Zone / FVG Pullback' | 'Liquidity Sweep Reversal' | 'Trend Continuation'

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
  status: SetupStatus
  netRR: number
  regime: string
  liq: number
  brains: DualBrainResult | null
  sprint: boolean
  playbook: Playbook
  entryZone: [number, number]
  checklist: string[]
  confluence: number
  distancePct: number
  timing: 'ACTIVE' | 'WAIT' | 'INVALIDATED'
  tf: Timeframe
  /** Price has been inside the entry zone. Until then the plan cannot be hit, missed or completed. */
  touched?: boolean
}

export type LiveEntryStatus = 'BLOCKED' | 'ENTRY OPEN' | 'WAIT FOR ENTRY' | "MISSED · DON'T CHASE" | 'IN TRADE' | 'INVALIDATED' | 'TP HIT' | 'STOPPED'

export interface LiveEntryView {
  status: LiveEntryStatus
  detail: string
  rMultiple: number | null
  finished: boolean
}

export function classifyEntry(
  setup: SetupRecord,
  mark: number,
  position?: { side: 'LONG' | 'SHORT'; entry: number; sl: number; hitTp1?: boolean } | null,
): LiveEntryView {
  const zoneLow = Math.min(setup.entryZone[0], setup.entryZone[1])
  const zoneHigh = Math.max(setup.entryZone[0], setup.entryZone[1])
  const risk = Math.max(Math.abs(setup.entry - setup.sl), 1e-9)
  const runR = setup.side === 'LONG' ? (mark - setup.entry) / risk : (setup.entry - mark) / risk
  const hitSl = setup.side === 'LONG' ? mark <= setup.sl : mark >= setup.sl
  const hitTp = setup.side === 'LONG' ? mark >= setup.tps[0] : mark <= setup.tps[0]
  const inZone = mark >= zoneLow && mark <= zoneHigh
  if (position) {
    const posRisk = Math.abs(position.entry - position.sl)
    const posR = posRisk ? (position.side === 'LONG' ? mark - position.entry : position.entry - mark) / posRisk : 0
    const stopped = position.side === 'LONG' ? mark <= position.sl : mark >= position.sl
    if (stopped) return { status: 'STOPPED', detail: `Stop ${position.sl.toFixed(2)} hit`, rMultiple: posR, finished: true }
    if (hitTp && (setup.side === 'LONG' ? mark >= setup.tps[2] : mark <= setup.tps[2])) {
      return { status: 'TP HIT', detail: 'Final target reached', rMultiple: posR, finished: true }
    }
    const be = position.hitTp1 || Math.abs(position.sl - position.entry) <= Math.abs(position.entry) * 1e-6
    return {
      status: 'IN TRADE',
      detail: `${position.hitTp1 ? 'TP1 hit' : 'TP1 open'} · ${be ? 'breakeven' : 'stop live'} · ${posR >= 0 ? '+' : ''}${posR.toFixed(2)}R`,
      rMultiple: posR,
      finished: false,
    }
  }
  if (hitSl || setup.state === 'INVALIDATED') {
    return { status: 'INVALIDATED', detail: `Stop ${setup.sl.toFixed(2)} broke before entry`, rMultiple: runR, finished: true }
  }
  const touched = Boolean(setup.touched)
  if (touched && hitTp) return { status: 'TP HIT', detail: `TP1 ${setup.tps[0].toFixed(2)} reached`, rMultiple: runR, finished: true }
  const blocked = inZone ? entryBlock(setup) : ''
  if (blocked) return { status: 'BLOCKED', detail: blocked, rMultiple: runR, finished: false }
  if (inZone) {
    return { status: 'ENTRY OPEN', detail: `Entry still possible at $${zoneLow.toFixed(2)}–$${zoneHigh.toFixed(2)}`, rMultiple: runR, finished: false }
  }
  if (touched && runR >= 0.5) {
    return { status: "MISSED · DON'T CHASE", detail: `Price already ran ${runR.toFixed(2)}R toward TP1`, rMultiple: runR, finished: false }
  }
  const trigger = setup.side === 'LONG' ? zoneHigh : zoneLow
  const distancePct = mark ? (Math.abs(trigger - mark) / mark) * 100 : setup.distancePct
  return {
    status: 'WAIT FOR ENTRY',
    detail: `Trigger ${trigger.toFixed(2)} · ${distancePct.toFixed(2)}% away`,
    rMultiple: runR,
    finished: false,
  }
}

interface Anchor {
  side: 'LONG' | 'SHORT'
  playbook: Playbook
  low: number
  high: number
  invalidation: number
  checklist: string[]
}

function riskBand(tf: Timeframe | undefined): { min: number; max: number } {
  if (tf === '1h' || tf === '4h') return { min: 0.005, max: 0.03 }
  return { min: 0.0025, max: 0.015 }
}

function spacedTargets(side: 'LONG' | 'SHORT', entry: number, risk: number, magnets: number[]): [number, number, number] {
  const dir = side === 'LONG' ? 1 : -1
  const floors = [1.5, 2.5, 4]
  const gaps = [1.5, 1.0, 1.2]
  const tps: number[] = []
  let prev = entry
  for (let i = 0; i < 3; i++) {
    const floor = entry + dir * risk * floors[i]!
    const minStep = risk * gaps[i]!
    const magnet = magnets.find((price) => (side === 'LONG' ? price >= Math.max(floor, prev + minStep) : price <= Math.min(floor, prev - minStep)))
    const chosen = magnet ?? (side === 'LONG' ? Math.max(floor, prev + minStep) : Math.min(floor, prev - minStep))
    tps.push(chosen)
    prev = chosen
  }
  return tps as [number, number, number]
}

/** Why a setup may not be entered even though price is in its zone. Empty when nothing blocks it. */
export function entryBlock(setup: Pick<SetupRecord, 'side' | 'brains' | 'blockReason' | 'governor' | 'netRR' | 'sprint'>): string {
  if (setup.blockReason) return setup.blockReason
  if (setup.governor?.action === 'VETO') return setup.governor.reasons[0] ?? 'The risk governor blocked this trade.'
  if (setup.brains?.label === 'SPLIT / CONFLICT') return 'The two brains point in opposite directions.'
  if (brainsDisagree(setup.side, setup.brains)) return `The brains lean ${setup.brains!.direction}, against this ${setup.side}.`
  if (!sprintAllowsArm(setup.netRR, setup.sprint)) return 'Sprint Mode waits for Net R:R of at least 2.5R.'
  return ''
}

function brainsDisagree(side: 'LONG' | 'SHORT', brains: DualBrainResult | null | undefined): boolean {
  return Boolean(brains && brains.direction !== 'WAIT' && brains.direction !== side)
}

function pickAnchor(candles: Candle[], mark: number, atrValue: number, prefer: 'LONG' | 'SHORT' | null): Anchor {
  const model = buildOverlayModel(candles)
  const levels = buildLevels(candles)
  const closes = candles.map((c) => c.close)
  const e9 = ema(closes, 9).at(-1) ?? mark
  const e21 = ema(closes, 21).at(-1) ?? mark
  const e50 = ema(closes, 50).at(-1) ?? mark
  const structure = model.structure.at(-1)
  const sweep = [...model.liquidity].reverse().find((m) => m.kind === 'SWEEP')
  // A pullback needs price on the right side of the zone, and a zone that no later candle closed through.
  const buyHolds = (z: { bottom: number; time: number }) => mark > z.bottom && !candles.some((c) => c.time > z.time && c.close < z.bottom)
  const sellHolds = (z: { top: number; time: number }) => mark < z.top && !candles.some((c) => c.time > z.time && c.close > z.top)
  const buy = model.zones.filter((z) => z.kind === 'buy' && buyHolds(z)).sort((a, b) => Math.abs((a.top + a.bottom) / 2 - mark) - Math.abs((b.top + b.bottom) / 2 - mark))[0]
  const sell = model.zones.filter((z) => z.kind === 'sell' && sellHolds(z)).sort((a, b) => Math.abs((a.top + a.bottom) / 2 - mark) - Math.abs((b.top + b.bottom) / 2 - mark))[0]
  const bullGap = model.gaps.filter((g) => g.side === 'bull').sort((a, b) => Math.abs((a.top + a.bottom) / 2 - mark) - Math.abs((b.top + b.bottom) / 2 - mark))[0]
  const bearGap = model.gaps.filter((g) => g.side === 'bear').sort((a, b) => Math.abs((a.top + a.bottom) / 2 - mark) - Math.abs((b.top + b.bottom) / 2 - mark))[0]
  const support = model.levels.filter((l) => l.price <= mark).sort((a, b) => b.price - a.price)[0]
  const resistance = model.levels.filter((l) => l.price >= mark).sort((a, b) => a.price - b.price)[0]
  const pattern = model.pattern?.name ?? ''
  const bullPattern = /Bull|Ascending|Inverse|Falling Wedge|Double Bottom/.test(pattern)
  const bearPattern = /Bear|Descending|Head|Rising Wedge|Double Top/.test(pattern)

  if (sweep && structure) {
    const longSweep = sweep.price < mark && structure.side === 'bull'
    const shortSweep = sweep.price > mark && structure.side === 'bear'
    if ((longSweep && prefer !== 'SHORT') || (shortSweep && prefer !== 'LONG')) {
      const side = longSweep ? 'LONG' : 'SHORT'
      const low = side === 'LONG' ? Math.min(sweep.price, mark - atrValue * 0.15) : mark - atrValue * 0.1
      const high = side === 'SHORT' ? Math.max(sweep.price, mark + atrValue * 0.15) : mark + atrValue * 0.1
      return {
        side,
        playbook: 'Liquidity Sweep Reversal',
        low: Math.min(low, high),
        high: Math.max(low, high),
        invalidation: side === 'LONG' ? sweep.price : sweep.price,
        checklist: [`✓ Sweep reclaimed ${sweep.price.toFixed(1)}`, `✓ ${structure.kind} ${structure.side}`],
      }
    }
  }

  const buyDist = buy ? Math.abs(mark - (buy.top + buy.bottom) / 2) : Infinity
  const sellDist = sell ? Math.abs(mark - (sell.top + sell.bottom) / 2) : Infinity
  const takeLong = Boolean(buy) && (prefer === 'LONG' || (prefer !== 'SHORT' && buyDist <= sellDist))
  const takeShort = Boolean(sell) && !takeLong && prefer !== 'LONG'
  if (takeLong && buy) {
    const checklist = [`✓ Fresh Buy Zone ${buy.bottom.toFixed(1)}–${buy.top.toFixed(1)}`]
    if (bullGap) checklist.push(`✓ Bull FVG ${bullGap.bottom.toFixed(1)}–${bullGap.top.toFixed(1)}`)
    if (support) checklist.push(`✓ ${support.label} ${support.price.toFixed(1)}`)
    if (bullPattern) checklist.push(`✓ ${pattern}`)
    return { side: 'LONG', playbook: 'Zone / FVG Pullback', low: buy.bottom, high: buy.top, invalidation: buy.bottom, checklist }
  }
  if (takeShort && sell) {
    const checklist = [`✓ Fresh Sell Zone ${sell.bottom.toFixed(1)}–${sell.top.toFixed(1)}`]
    if (bearGap) checklist.push(`✓ Bear FVG ${bearGap.bottom.toFixed(1)}–${bearGap.top.toFixed(1)}`)
    if (resistance) checklist.push(`✓ ${resistance.label} ${resistance.price.toFixed(1)}`)
    if (bearPattern) checklist.push(`✓ ${pattern}`)
    return { side: 'SHORT', playbook: 'Zone / FVG Pullback', low: sell.bottom, high: sell.top, invalidation: sell.top, checklist }
  }

  const longTrend = e9 >= e21 && e21 >= e50 && structure?.side !== 'bear' && !bearPattern
  const side: 'LONG' | 'SHORT' = prefer ?? (longTrend ? 'LONG' : 'SHORT')
  const swing = [...levels.swings].reverse().find((s) => (side === 'LONG' ? s.kind === 'low' : s.kind === 'high'))
  const edge = swing?.price ?? (side === 'LONG' ? mark - atrValue : mark + atrValue)
  const checklist = [
    e9 >= e21 && e21 >= e50 ? '✓ EMA 9/21/50 stacked up' : e9 <= e21 && e21 <= e50 ? '✓ EMA 9/21/50 stacked down' : '• EMA 9/21/50 mixed',
    structure ? `• Last structure ${structure.kind} ${structure.side}` : '• No fresh structure break',
  ]
  if (pattern) checklist.push(`✓ ${pattern}`)
  return {
    side,
    playbook: 'Trend Continuation',
    low: side === 'LONG' ? Math.min(edge, mark) : mark - atrValue * 0.2,
    high: side === 'SHORT' ? Math.max(edge, mark) : mark + atrValue * 0.2,
    invalidation: edge,
    checklist,
  }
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
  tf?: Timeframe
  mark?: number
}): SetupRecord | null {
  const candles = opts.candles
  const last = candles.at(-1)
  if (!last || candles.length < 40) return null
  const a = lastFinite(atr(candles, 14)) || last.close * 0.004
  const mark = opts.mark && Number.isFinite(opts.mark) ? opts.mark : last.close
  const lean = opts.brains?.direction
  const anchor = pickAnchor(candles, mark, a, lean === 'LONG' || lean === 'SHORT' ? lean : null)
  const side = anchor.side
  const zoneLow = Math.min(anchor.low, anchor.high)
  const zoneHigh = Math.max(anchor.low, anchor.high)
  const inZone = mark >= zoneLow && mark <= zoneHigh
  const entry = inZone ? mark : (zoneLow + zoneHigh) / 2
  const buffer = Math.max(0.25 * a, 3 * opts.spread)
  let sl = side === 'LONG' ? Math.min(anchor.invalidation, zoneLow) - buffer : Math.max(anchor.invalidation, zoneHigh) + buffer
  const band = riskBand(opts.tf)
  const minRisk = Math.max(entry * band.min, 0.35 * a)
  const maxRisk = entry * band.max
  if (Math.abs(entry - sl) < minRisk) sl = side === 'LONG' ? entry - minRisk : entry + minRisk
  if (Math.abs(entry - sl) > maxRisk) sl = side === 'LONG' ? entry - maxRisk : entry + maxRisk
  const risk = Math.abs(entry - sl)
  if (!(risk > 0)) return null
  if (side === 'LONG' && !(sl < entry)) return null
  if (side === 'SHORT' && !(sl > entry)) return null

  const model = buildOverlayModel(candles)
  const magnets = [
    ...model.levels.map((l) => l.price),
    ...model.gaps.map((g) => (g.top + g.bottom) / 2),
    ...model.liquidity.map((m) => m.price),
    model.pattern?.target ?? NaN,
  ].filter((price) => Number.isFinite(price) && (side === 'LONG' ? price > entry : price < entry))
    .sort((x, y) => (side === 'LONG' ? x - y : y - x))
  const tps = spacedTargets(side, entry, risk, magnets)
  const cost = ((opts.feeBps + opts.slipBps) / 10000) * 2 * entry
  const blended = tps[0] * 0.4 + tps[1] * 0.35 + tps[2] * 0.25
  const net = (Math.abs(blended - entry) - cost - Math.abs(opts.funding) * entry) / risk
  const gateBlock = opts.gates.find((g) => g.status === 'block')
  const hard = Boolean(gateBlock) || opts.governor?.action === 'VETO'
  const brains = opts.brains ?? null
  const split = brains?.label === 'SPLIT / CONFLICT'
  const opposed = split || brainsDisagree(side, brains)
  const governorReady = opts.governor?.action === 'APPROVE' || opts.governor?.action === 'RESIZE'
  const sprintOk = sprintAllowsArm(net, Boolean(opts.sprint))
  const active = inZone && !hard && governorReady && !opposed && sprintOk
  const distancePct = mark ? (Math.abs(entry - mark) / mark) * 100 : 0
  const status: SetupStatus = hard ? 'VETO' : active ? 'ARMED' : 'PENDING'
  const caution = hard
    ? gateBlock?.reason ?? opts.governor?.reasons[0] ?? 'Governor veto'
    : opposed
      ? split
        ? 'The two brains point in opposite directions. Waiting for them to agree.'
        : `The brains lean ${brains!.direction}, against this ${side}. Waiting for them to agree.`
      : !sprintOk
        ? 'Sprint Mode waits for Net R:R of at least 2.5R.'
        : active
          ? `Trade is ACTIVE — enter now at ${entry.toFixed(2)}`
          : `Wait for price to reach ${zoneLow.toFixed(2)}–${zoneHigh.toFixed(2)} (${distancePct.toFixed(2)}% away). Do not chase.`
  return {
    id: `${opts.sym}_${last.time}_${side}`,
    hash: '',
    createdAt: last.time,
    sym: opts.sym,
    side,
    state: active ? 'ARMED' : 'FORMING',
    entry,
    sl,
    tps,
    split: [0.4, 0.35, 0.25],
    gates: opts.gates,
    governor: opts.governor,
    evidenceLabel: anchor.playbook,
    blockReason: hard ? caution : '',
    caution,
    status,
    netRR: net,
    regime: opts.regime,
    liq: liquidationFor(side, entry, sl, opts.governor?.leverage ?? 1),
    brains,
    sprint: Boolean(opts.sprint),
    playbook: anchor.playbook,
    entryZone: [zoneLow, zoneHigh],
    checklist: anchor.checklist,
    confluence: brains?.consensus ?? 50,
    distancePct,
    timing: active ? 'ACTIVE' : 'WAIT',
    touched: inZone,
    tf: opts.tf ?? '15m',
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
  if (hitSl) return { ...setup, state: 'INVALIDATED', status: 'WATCH', timing: 'INVALIDATED', governor, caution: 'INVALIDATED — price broke the stop before the plan completed.' }
  const touched = Boolean(setup.touched)
  if (touched && hitTp3) return { ...setup, state: 'CLOSED', status: 'WATCH', governor }
  if (now - setup.createdAt > 6 * barMs) return { ...setup, state: 'EXPIRED', status: 'WATCH', governor }
  const zone = setup.entryZone ?? [setup.entry, setup.entry]
  const inZone = mark >= Math.min(zone[0], zone[1]) && mark <= Math.max(zone[0], zone[1])
  const hard = governor?.action === 'VETO' || Boolean(setup.blockReason)
  const ready = governor?.action === 'APPROVE' || governor?.action === 'RESIZE'
  const sprintOk = sprintAllowsArm(setup.netRR, setup.sprint)
  const blocked = entryBlock({ ...setup, governor })
  const active = inZone && !hard && ready && sprintOk && !blocked
  const distancePct = mark ? (Math.abs(setup.entry - mark) / mark) * 100 : setup.distancePct
  void atrValue
  return {
    ...setup,
    touched: touched || inZone,
    governor,
    liq: liquidationFor(setup.side, setup.entry, setup.sl, governor?.leverage ?? 1),
    status: hard ? 'VETO' : active ? 'ARMED' : 'PENDING',
    state: active ? 'ARMED' : 'FORMING',
    timing: active ? 'ACTIVE' : 'WAIT',
    distancePct,
    caution: active
      ? `Trade is ACTIVE — enter now at ${mark.toFixed(2)}`
      : inZone && blocked
        ? blocked
        : `Wait for price to reach ${Math.min(zone[0], zone[1]).toFixed(2)}–${Math.max(zone[0], zone[1]).toFixed(2)} (${distancePct.toFixed(2)}% away). Do not chase.`,
  }
}

export function advanceSetup(setup: SetupRecord, price: number, now: number): SetupRecord {
  if (setup.status === 'VETO' || setup.state === 'CLOSED' || setup.state === 'EXPIRED' || setup.state === 'INVALIDATED') return setup
  let state: SetupState = setup.state
  if (now - setup.createdAt > 16 * 15 * 60_000) state = 'EXPIRED'
  else if (setup.side === 'LONG' ? price <= setup.sl : price >= setup.sl) state = 'INVALIDATED'
  else if (setup.side === 'LONG' ? price >= setup.tps[2] : price <= setup.tps[2]) state = 'CLOSED'
  else if (setup.state === 'TRIGGERED' || setup.state === 'MANAGING') state = 'MANAGING'
  else if (setup.entryZone && price >= setup.entryZone[0] && price <= setup.entryZone[1]) state = 'TRIGGERED'
  return state === setup.state ? setup : { ...setup, state }
}
