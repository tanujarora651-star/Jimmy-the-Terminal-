import type { Candle } from './events'
import { atr } from './math.ts'

/**
 * Black Box: an area where price has already turned at least twice. Once price has moved away, the box waits
 * for it to come back and tap. Boxes are built from closed candles in order, so they do not change after they appear.
 */
export interface BlackBox {
  id: string
  /** BUY when price has to drop into the box, SELL when it has to rise into it. */
  state: 'BUY' | 'SELL'
  top: number
  bottom: number
  from: number
  /** Where price turned before. */
  turns: { time: number; price: number }[]
  signalTime: number
  signalIndex: number
  tapTime: number | null
  tapIndex: number | null
  entry: number
  stop: number
  target: number
}

export type BoxOutcome = 'WAITING' | 'MISSED' | 'OPEN' | 'WIN' | 'LOSS' | 'TIMEOUT'

const REWARD = 2
const MAX_HOLD = 96
/** How many candles price has to come back to the box. */
export const TAP_WINDOW = 96
/** Candles on each side that make a turning point. */
const WING = 3
/** Turning points older than this no longer count. */
const MEMORY = 120
/** A stop closer than this is mostly fees and noise. */
const MIN_RISK = 0.0025
/** Taker fee and slippage, in and out. */
const ROUND_TRIP_COST = 0.0012

interface Turn {
  time: number
  price: number
  index: number
}

interface Area {
  top: number
  bottom: number
  turns: Turn[]
  box: BlackBox | null
}

/** A high or low that stands out from its neighbours, known only after the candles that follow it. */
function turnsKnownAt(candles: Candle[], i: number): Turn[] {
  const at = i - WING
  if (at < WING) return []
  const c = candles[at]!
  const before = candles.slice(at - WING, at)
  const after = candles.slice(at + 1, i + 1)
  const out: Turn[] = []
  // Two neighbours can share the same extreme. The first one counts, so a tie is one turn and not none.
  if (before.every((x) => x.high < c.high) && after.every((x) => x.high <= c.high)) out.push({ time: c.time, price: c.high, index: at })
  if (before.every((x) => x.low > c.low) && after.every((x) => x.low >= c.low)) out.push({ time: c.time, price: c.low, index: at })
  return out
}

export function detectBlackBoxes(candles: Candle[]): BlackBox[] {
  const ranges = atr(candles, 14)
  const out: BlackBox[] = []
  let loose: Turn[] = []
  let areas: Area[] = []
  for (let i = 14; i < candles.length; i++) {
    const c = candles[i]!
    const a = ranges[i]!
    if (!(a > 0)) continue
    for (const area of areas) {
      const box = area.box
      if (!box || box.tapIndex != null) continue
      if (box.state === 'BUY' ? c.low <= box.entry : c.high >= box.entry) {
        box.tapIndex = i
        box.tapTime = c.time
        area.box = null
      }
    }
    for (const turn of turnsKnownAt(candles, i)) {
      const near = areas.find((area) => turn.price <= area.top + a * 0.1 && turn.price >= area.bottom - a * 0.1)
      if (near) {
        near.turns.push(turn)
        continue
      }
      const match = loose.filter((t) => Math.abs(t.price - turn.price) <= a * 0.5).sort((x, y) => Math.abs(x.price - turn.price) - Math.abs(y.price - turn.price))[0]
      if (!match) {
        loose.push(turn)
        continue
      }
      loose = loose.filter((t) => t !== match)
      const middle = (match.price + turn.price) / 2
      const half = Math.max(Math.abs(match.price - turn.price) / 2, a * 0.12)
      areas.push({ top: middle + half, bottom: middle - half, turns: [match, turn], box: null })
    }
    loose = loose.filter((t) => i - t.index <= MEMORY)
    areas = areas.filter((area) => area.box || i - area.turns.at(-1)!.index <= MEMORY)
    for (const area of areas) {
      if (area.box) {
        // After the waiting time the area rests, and is dropped once its turns are old.
        if (i - area.box.signalIndex >= TAP_WINDOW) areas = areas.filter((x) => x !== area)
        continue
      }
      const buy = c.close > area.top + a
      if (!buy && !(c.close < area.bottom - a)) continue
      const entry = buy ? area.top : area.bottom
      const risk = Math.max(area.top - area.bottom + a * 0.3, entry * MIN_RISK)
      const stop = buy ? entry - risk : entry + risk
      area.box = {
        id: `${c.time}:${area.top}`,
        state: buy ? 'BUY' : 'SELL',
        top: area.top,
        bottom: area.bottom,
        from: area.turns[0]!.time,
        turns: area.turns.map(({ time, price }) => ({ time, price })),
        signalTime: c.time,
        signalIndex: i,
        tapTime: null,
        tapIndex: null,
        entry,
        stop,
        target: entry + (entry - stop) * REWARD,
      }
      out.push(area.box)
    }
  }
  return out
}

export interface TapRate {
  boxes: number
  tapped: number
  /** How often price reached a level at the same distance on the other side. The box means little unless it beats this. */
  random: number
}

export function tapRate(candles: Candle[]): TapRate {
  const rate: TapRate = { boxes: 0, tapped: 0, random: 0 }
  for (const box of detectBlackBoxes(candles)) {
    const end = box.signalIndex + TAP_WINDOW
    if (end >= candles.length) continue
    rate.boxes += 1
    if (box.tapIndex != null) rate.tapped += 1
    const mirror = 2 * candles[box.signalIndex]!.close - box.entry
    if (candles.slice(box.signalIndex + 1, end + 1).some((c) => (box.state === 'BUY' ? c.high >= mirror : c.low <= mirror))) rate.random += 1
  }
  return rate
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

/** Boxes worth drawing: the nearest one waiting below price and above it, and the one that is active. */
export function boxesInPlay(candles: Candle[]): { box: BlackBox; outcome: BoxOutcome }[] {
  const price = candles.at(-1)?.close ?? 0
  const rows = detectBlackBoxes(candles).map((box) => ({ box, outcome: boxOutcome(box, candles).outcome })).reverse()
  const nearest = (state: BlackBox['state']) =>
    rows.filter((r) => r.outcome === 'WAITING' && r.box.state === state).sort((x, y) => Math.abs(x.box.entry - price) - Math.abs(y.box.entry - price)).slice(0, 1)
  const waiting = [...nearest('BUY'), ...nearest('SELL')].sort((x, y) => Math.abs(x.box.entry - price) - Math.abs(y.box.entry - price))
  // A tap is news only while price is still at the box.
  const active = rows.filter((r) => r.outcome === 'OPEN' && r.box.tapIndex! >= candles.length - 4).slice(0, 1)
  return [...active, ...waiting]
}

export function currentBox(candles: Candle[]): { box: BlackBox; outcome: BoxOutcome } | null {
  return boxesInPlay(candles)[0] ?? null
}
