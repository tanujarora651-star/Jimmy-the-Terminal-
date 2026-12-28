import type { BacktestResult, BotStyle, Candle, RiskSettings, Timeframe } from '../types'
import { runStrategyEnsemble } from './strategies'

export function runBacktest(opts: {
  candles: Candle[]
  asset: BacktestResult['asset']
  style: BotStyle
  timeframe: Timeframe
  settings: RiskSettings
  source: string
  fundingRate?: number
}): BacktestResult {
  return runStrategyEnsemble(opts)
}
