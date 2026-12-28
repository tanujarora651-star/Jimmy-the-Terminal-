import type { Candle, Sym } from './events'
import { adx, atr, efficiencyRatio, ema, lastFinite, percentile, stdev } from './math'
import { confirmedSwings, volumeProfile } from './levels'

export type RegimeName = 'Illiquid-Event' | 'Volatility Expansion' | 'Trend' | 'Range' | 'Neutral'

export interface RegimeInput {
  candles: Candle[]
  candles1m?: Candle[]
  spread: number
  medianSpread: number
  depthUsd: number
  venueMids: number[]
  staleVenues: number
  sym: Sym
  now?: number
}

export interface RegimeResult {
  name: RegimeName
  reason: string
  allowEntries: boolean
  sizeMult: number
}

export function goldMarketClosed(now = Date.now()): boolean {
  const d = new Date(now)
  const day = d.getUTCDay()
  const hour = d.getUTCHours()
  if (day === 6) return true
  if (day === 0 && hour < 22) return true
  if (day === 5 && hour >= 21) return true
  return false
}

export function classifyRegime(input: RegimeInput): RegimeResult {
  const candles = input.candles
  const last = candles.at(-1)
  if (!last || candles.length < 60) {
    return { name: 'Neutral', reason: 'Not enough bars to classify regime.', allowEntries: false, sizeMult: 0 }
  }
  const mids = input.venueMids.filter((m) => m > 0)
  const midDiv = mids.length >= 2 ? (Math.max(...mids) - Math.min(...mids)) / mids[0] : 0
  const rets = candles.slice(-40).map((c, i, arr) => (i ? (c.close - arr[i - 1].close) / arr[i - 1].close : 0)).slice(1)
  const sigma = stdev(rets)
  const lastRet = rets.at(-1) ?? 0
  const shock = sigma > 0 && Math.abs(lastRet) > 6 * sigma
  const thin = input.depthUsd > 0 && input.depthUsd < 25000
  const wide = input.medianSpread > 0 && input.spread > input.medianSpread * 3
  if (wide || thin || shock || midDiv > 0.0015 || input.staleVenues >= 2 || (input.sym === 'XAU' && goldMarketClosed(input.now))) {
    return { name: 'Illiquid-Event', reason: 'Spread, depth, shock, venue divergence, stale feeds, or gold cash close.', allowEntries: false, sizeMult: 0 }
  }

  const atrSeries = atr(candles, 14).filter(Number.isFinite)
  const atrNow = lastFinite(atrSeries)
  const atrPct = atrNow / last.close
  const atrPcts = atrSeries.map((v, i) => v / (candles[Math.min(candles.length - 1, i + 14)]?.close || last.close))
  const atr5 = lastFinite(atr(candles, 5))
  const atr50 = lastFinite(atr(candles, 50))
  if (atrPct >= percentile(atrPcts, 0.85) && atr50 > 0 && atr5 / atr50 >= 1.4) {
    return { name: 'Volatility Expansion', reason: 'ATR percentile and ATR5/ATR50 expansion.', allowEntries: true, sizeMult: 0.5 }
  }

  const adx14 = adx(candles, 14)
  const er20 = efficiencyRatio(candles, 20)
  const e50 = ema(candles.map((c) => c.close), 50)
  const slope = (e50.at(-1) ?? 0) - (e50.at(-6) ?? 0)
  const swings = confirmedSwings(candles)
  const lastHigh = [...swings].reverse().find((s) => s.kind === 'high')
  const prevHigh = [...swings].reverse().filter((s) => s.kind === 'high')[1]
  const structureUp = Boolean(lastHigh && prevHigh && lastHigh.price > prevHigh.price)
  const structureDown = Boolean(lastHigh && prevHigh && lastHigh.price < prevHigh.price)
  const slopeAgrees = (slope > 0 && structureUp) || (slope < 0 && structureDown)
  if (adx14 >= 25 && er20 >= 0.35 && slopeAgrees) {
    return { name: 'Trend', reason: 'ADX, efficiency, and swing structure agree.', allowEntries: true, sizeMult: 1 }
  }

  const profile = volumeProfile(candles.slice(-80))
  const inValue = candles.slice(-40).filter((c) => c.close <= profile.vah && c.close >= profile.val).length / 40
  if (adx14 < 20 && er20 < 0.25 && inValue >= 0.7) {
    return { name: 'Range', reason: 'Low ADX, low efficiency, closes inside value.', allowEntries: true, sizeMult: 1 }
  }
  return { name: 'Neutral', reason: 'No regime rule cleared. Entries stay reduced.', allowEntries: true, sizeMult: 0.5 }
}
