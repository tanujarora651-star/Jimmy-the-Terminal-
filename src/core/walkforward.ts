import type { Candle } from './events'

export type Stage = 'Research' | 'Paper' | 'Canary' | 'Live'

export interface WalkForwardResult {
  stage: Stage
  oosExpectancy: number
  liveExpectancy: number
  trades: number
  quarantined: boolean
  halfSize: boolean
  label: string
}

export function walkForward(candles: Candle[], seed = 1): WalkForwardResult {
  const split = Math.floor(candles.length * 0.7)
  const oos = candles.slice(split)
  let pnl = 0
  let trades = 0
  let state = seed
  for (let i = 20; i < oos.length - 2; i += 3) {
    state = (state * 1664525 + 1013904223) >>> 0
    const side = state % 2 === 0 ? 1 : -1
    const entry = oos[i].close
    const exit = oos[i + 2].close
    pnl += side * (exit - entry)
    trades += 1
  }
  const oosExpectancy = trades ? pnl / trades : 0
  const quarantined = trades >= 30 && oosExpectancy < 0
  return {
    stage: quarantined ? 'Research' : 'Paper',
    oosExpectancy,
    liveExpectancy: 0,
    trades,
    quarantined,
    halfSize: quarantined,
    label: trades < 100 ? 'Not enough evidence' : quarantined ? 'Quarantined' : 'Paper',
  }
}
