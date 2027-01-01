import type { Candle } from './events'
import { atr } from './math.ts'

/**
 * Black Box: the overlap of two demand zones (buy) or two supply zones (sell).
 * The plan is not active until price comes back and taps the box. The stop sits just past the far side.
 * Zones come from this timeframe and the next one up. Everything is read from closed candles, in order,
 * so a box never changes after it appears.
 */
export interface Zone {
  side: 1 | -1
  top: number
  bottom: number
  /** Where the zone starts on the chart. */
  from: number
  /** First candle at which the zone is known. */
  known: number
  kind: string
  scale: 'chart' | 'higher'
}

export interface BlackBox {
  id: string
  state: 'BUY' | 'SELL'
  top: number
  bottom: number
  from: number
  zones: [Zone, Zone]
  signalTime: number
  signalIndex: number
  tapTime: number | null
  tapIndex: number | null
  entry: number
  stop: number
  target: number
  /** Where its plan stands, in words. Only PRIME fills this, and then the box is drawn on its own, without its two zones. */
  status?: string
}

export type BoxOutcome = 'WAITING' | 'MISSED' | 'OPEN' | 'WIN' | 'LOSS' | 'TIMEOUT'

const REWARD = 2
const MAX_HOLD = 96
/** How many candles price has to come back to the box. */
const TAP_WINDOW = 96
const ZONE_LIFE = 200
/** A stop closer than this is mostly fees and noise. */
const MIN_RISK = 0.0025
/** Taker fee and slippage, in and out. */
const ROUND_TRIP_COST = 0.0012

const HOUR = 3_600_000
const NEXT_UP: Record<number, number> = { 60_000: 5 * 60_000, 300_000: 15 * 60_000, 900_000: HOUR, [HOUR]: 4 * HOUR, [4 * HOUR]: 24 * HOUR }

/** Imbalances and order blocks left by a strong candle. */
function findZones(rows: Candle[], scale: Zone['scale'], knownAt: (index: number) => number): Zone[] {
  const out: Zone[] = []
  const label = scale === 'higher' ? 'higher ' : ''
  const ranges = atr(rows, 14)
  for (let i = 15; i < rows.length; i++) {
    const a = ranges[i - 1]!
    const push = rows[i]!
    const body = push.close - push.open
    if (!(a > 0) || Math.abs(body) < a) continue
    const side = body > 0 ? 1 : -1
    const before = rows[i - 1]!
    const after = rows[i + 1]
    if (after) {
      const top = side > 0 ? after.low : before.low
      const bottom = side > 0 ? before.high : after.high
      if (top - bottom >= a * 0.2) out.push({ side, top, bottom, from: push.time, known: knownAt(i + 1), kind: `${label}gap`, scale })
    }
    // The last candle against the move, once the move has closed beyond it.
    for (let j = i - 1; j >= i - 3 && j >= 0; j--) {
      const c = rows[j]!
      if ((c.close - c.open) * side >= 0) continue
      if (side > 0 ? push.close > c.high : push.close < c.low) out.push({ side, top: c.high, bottom: c.low, from: c.time, known: knownAt(i), kind: `${label}order block`, scale })
      break
    }
  }
  return out
}

function higherZones(candles: Candle[]): Zone[] {
  if (candles.length < 3) return []
  const step = Math.min(candles[1]!.time - candles[0]!.time, candles[2]!.time - candles[1]!.time)
  const big = NEXT_UP[step]
  if (!big) return []
  const rows: Candle[] = []
  /** First candle at which each larger candle is finished. With a missing candle that is the next one to arrive. */
  const doneIndex: number[] = []
  for (const [i, c] of candles.entries()) {
    const time = Math.floor(c.time / big) * big
    const row = rows.at(-1)
    if (row?.time === time) {
      row.high = Math.max(row.high, c.high)
      row.low = Math.min(row.low, c.low)
      row.close = c.close
      row.volume += c.volume
    } else {
      if (rows.length) doneIndex[rows.length - 1] ??= i
      rows.push({ ...c, time })
    }
    if (c.time + step >= time + big) doneIndex[rows.length - 1] = i
  }
  // A larger candle counts only when complete, at both ends of the history.
  if (candles[0]!.time !== rows[0]!.time) {
    rows.shift()
    doneIndex.shift()
  }
  if (rows.length && doneIndex[rows.length - 1] == null) rows.pop()
  return findZones(rows, 'higher', (i) => doneIndex[i]!)
}

export function detectBlackBoxes(candles: Candle[]): BlackBox[] {
  const zones = [...findZones(candles, 'chart', (i) => i), ...higherZones(candles)].sort((x, y) => x.known - y.known || x.from - y.from || x.kind.localeCompare(y.kind))
  const ranges = atr(candles, 14)
  const out: BlackBox[] = []
  let live: Zone[] = []
  let next = 0
  for (let i = 15; i < candles.length; i++) {
    const c = candles[i]!
    const a = ranges[i]!
    for (const box of out) {
      if (box.tapIndex != null || i - box.signalIndex > TAP_WINDOW) continue
      if (box.state === 'BUY' ? c.low <= box.entry : c.high >= box.entry) {
        box.tapIndex = i
        box.tapTime = c.time
      }
    }
    // A zone dies when a candle closes through it.
    live = live.filter((z) => i - z.known <= ZONE_LIFE && (z.side > 0 ? c.close >= z.bottom : c.close <= z.top))
    while (next < zones.length && zones[next]!.known <= i) {
      const zone = zones[next++]!
      if (zone.known < i || (zone.side > 0 ? c.close < zone.bottom : c.close > zone.top)) continue
      const buy = zone.side > 0
      const state = buy ? 'BUY' : 'SELL'
      // Of all the zones this one crosses, take the overlap whose edge is nearest to price.
      let best: { top: number; bottom: number; other: Zone } | null = null
      for (const other of live) {
        if (other.side !== zone.side) continue
        // The same candle can leave a zone on both timeframes. On one timeframe that would be a single zone counted twice.
        if (other.from === zone.from && other.scale === zone.scale) continue
        const top = Math.min(zone.top, other.top)
        const bottom = Math.max(zone.bottom, other.bottom)
        if (top - bottom < a * 0.15) continue
        // Price must be away from the box, or there is nothing to wait for.
        if (buy ? c.close <= top : c.close >= bottom) continue
        if (!best || (buy ? top > best.top : bottom < best.bottom)) best = { top, bottom, other }
      }
      if (best) {
        const { top, bottom, other } = best
        const waiting = out.some((b) => b.tapIndex == null && i - b.signalIndex <= TAP_WINDOW && b.state === state && Math.min(b.top, top) - Math.max(b.bottom, bottom) > (top - bottom) * 0.5)
        if (!waiting) {
          const entry = buy ? top : bottom
          const risk = Math.max(top - bottom + a * 0.05, entry * MIN_RISK)
          const stop = buy ? entry - risk : entry + risk
          out.push({
            id: `${c.time}:${state}:${top}:${bottom}`,
            state,
            top,
            bottom,
            from: Math.max(zone.from, other.from),
            zones: [other, zone],
            signalTime: c.time,
            signalIndex: i,
            tapTime: null,
            tapIndex: null,
            entry,
            stop,
            target: entry + (entry - stop) * REWARD,
          })
        }
      }
      live.push(zone)
    }
  }
  return out
}

/**
 * What happened to a box. Entry is a limit order at its near edge, filled when price taps it.
 * If the tap candle also reaches the stop it is a loss, and a target inside that same candle is not counted.
 */
export function boxOutcome(box: BlackBox, candles: Candle[]): { outcome: BoxOutcome; r: number; endIndex: number } {
  if (box.tapIndex == null) {
    const over = candles.length - 1 - box.signalIndex >= TAP_WINDOW
    return { outcome: over ? 'MISSED' : 'WAITING', r: 0, endIndex: Math.min(candles.length - 1, box.signalIndex + TAP_WINDOW) }
  }
  const risk = Math.abs(box.entry - box.stop)
  const cost = (box.entry * ROUND_TRIP_COST) / risk
  const buy = box.state === 'BUY'
  const last = Math.min(candles.length - 1, box.tapIndex + MAX_HOLD)
  for (let j = box.tapIndex; j <= last; j++) {
    const c = candles[j]!
    if (buy ? c.low <= box.stop : c.high >= box.stop) return { outcome: 'LOSS', r: -1 - cost, endIndex: j }
    if (j > box.tapIndex && (buy ? c.high >= box.target : c.low <= box.target)) return { outcome: 'WIN', r: REWARD - cost, endIndex: j }
  }
  if (last - box.tapIndex < MAX_HOLD) return { outcome: 'OPEN', r: 0, endIndex: last }
  return { outcome: 'TIMEOUT', r: ((candles[last]!.close - box.entry) * (buy ? 1 : -1)) / risk - cost, endIndex: last }
}

/** Boxes worth drawing: the active one, then the nearest one waiting below price and above it. */
export function boxesInPlay(candles: Candle[]): { box: BlackBox; outcome: BoxOutcome }[] {
  const price = candles.at(-1)?.close ?? 0
  const rows = detectBlackBoxes(candles).map((box) => ({ box, outcome: boxOutcome(box, candles).outcome })).reverse()
  const distance = (r: { box: BlackBox }) => Math.abs(r.box.entry - price)
  const nearest = (state: BlackBox['state']) => rows.filter((r) => r.outcome === 'WAITING' && r.box.state === state).sort((x, y) => distance(x) - distance(y)).slice(0, 1)
  // An active box stays on the chart until its plan ends, but only the latest one.
  const active = rows.filter((r) => r.outcome === 'OPEN').slice(0, 1)
  return [...active, ...[...nearest('BUY'), ...nearest('SELL')].sort((x, y) => distance(x) - distance(y))]
}

export function currentBox(candles: Candle[]): { box: BlackBox; outcome: BoxOutcome } | null {
  return boxesInPlay(candles)[0] ?? null
}
