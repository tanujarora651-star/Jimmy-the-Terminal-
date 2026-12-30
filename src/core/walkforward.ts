import type { Candle } from './events'

export type Stage = 'Research' | 'Paper' | 'Canary' | 'Live'

export interface WalkForwardResult {
  stage: Stage
  oosExpectancy: number
  liveExpectancy: number
  trades: number
  wins: number
  winRate: number
  profitFactor: number
  maxDrawdown: number
  equity: number[]
  quarantined: boolean
  halfSize: boolean
  label: string
}

export function walkForward(candles: Candle[], seed = 1): WalkForwardResult {
  const split = Math.floor(candles.length * 0.7)
  const oos = candles.slice(split)
  let pnl = 0
  let trades = 0
  let wins = 0
  let grossWin = 0
  let grossLoss = 0
  let equity = 0
  let peak = 0
  let maxDrawdown = 0
  const curve = [0]
  let state = seed
  for (let i = 20; i < oos.length - 2; i += 3) {
    state = (state * 1664525 + 1013904223) >>> 0
    const side = state % 2 === 0 ? 1 : -1
    const entry = oos[i]!.close
    const exit = oos[i + 2]!.close
    const r = side * (exit - entry)
    pnl += r
    trades += 1
    if (r > 0) {
      wins += 1
      grossWin += r
    } else grossLoss += Math.abs(r)
    equity += r
    peak = Math.max(peak, equity)
    maxDrawdown = Math.max(maxDrawdown, peak - equity)
    curve.push(equity)
  }
  const oosExpectancy = trades ? pnl / trades : 0
  const quarantined = trades >= 30 && oosExpectancy < 0
  return {
    stage: quarantined ? 'Research' : 'Paper',
    oosExpectancy,
    liveExpectancy: 0,
    trades,
    wins,
    winRate: trades ? wins / trades : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0,
    maxDrawdown,
    equity: curve,
    quarantined,
    halfSize: quarantined,
    label: trades < 100 ? 'Not enough evidence' : quarantined ? 'Quarantined' : 'Paper',
  }
}
