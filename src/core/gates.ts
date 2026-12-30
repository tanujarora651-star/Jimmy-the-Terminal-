import type { Candle } from './events'
import { atr, lastFinite, percentile, zscore } from './math'

export interface GateResult {
  id: string
  status: 'pass' | 'block' | 'shrink'
  value: number
  threshold: number
  reason: string
}

export interface GateInput {
  candles: Candle[]
  side: 'LONG' | 'SHORT'
  fundingHist: number[]
  oiHist: number[]
  cvdByVenue: Record<string, number>
  breakoutVenues: number
  sweepReclaimedBars: number | null
  tp1: number
  magnets: number[]
}

export function evaluateGates(input: GateInput): GateResult[] {
  const last = input.candles.at(-1)
  const a = lastFinite(atr(input.candles, 14)) || 1
  const funding = input.fundingHist.at(-1) ?? 0
  const fz = zscore(input.fundingHist, funding)
  const fp = input.fundingHist.length ? input.fundingHist.filter((v) => v <= funding).length / input.fundingHist.length : 0
  const fundingGate: GateResult =
    Math.abs(fz) >= 2 && fp >= 0.95
      ? { id: 'funding-crowding', status: 'shrink', value: fz, threshold: 2, reason: 'Funding crowding. Halve size.' }
      : { id: 'funding-crowding', status: 'pass', value: fz, threshold: 2, reason: 'Funding is not crowded.' }

  const pxMove = input.candles.length > 5 ? last!.close - input.candles[input.candles.length - 5].close : 0
  const oiNow = input.oiHist.at(-1) ?? 0
  const oiZ = zscore(input.oiHist, oiNow)
  const oiAgainst =
    Math.abs(pxMove) >= a && ((input.side === 'LONG' && pxMove > 0) || (input.side === 'SHORT' && pxMove < 0)) && oiZ <= -1
  const oiGate: GateResult = oiAgainst
    ? { id: 'oi-against-price', status: 'shrink', value: oiZ, threshold: -1, reason: 'Price moved with falling open interest. Halve size.' }
    : { id: 'oi-against-price', status: 'pass', value: oiZ, threshold: -1, reason: 'Open interest is not diverging against the move.' }

  const tight = Math.abs(pxMove) <= 0.3 * a && oiZ >= 2
  const levGate: GateResult = tight
    ? { id: 'leverage-buildup', status: 'shrink', value: oiZ, threshold: 2, reason: 'Tight range with rising open interest. Halve size.' }
    : { id: 'leverage-buildup', status: 'pass', value: oiZ, threshold: 2, reason: 'No leverage build-up.' }

  const cvds = Object.values(input.cvdByVenue)
  const signs = new Set(cvds.filter((v) => v !== 0).map((v) => Math.sign(v)))
  const cvdGate: GateResult =
    signs.size > 1
      ? { id: 'cvd-divergence', status: 'shrink', value: signs.size, threshold: 1, reason: 'Venue CVD signs disagree. Halve size.' }
      : { id: 'cvd-divergence', status: 'pass', value: signs.size, threshold: 1, reason: 'Venue CVD agrees or is flat.' }

  const breakGate: GateResult =
    input.breakoutVenues === 1
      ? { id: 'single-venue-breakout', status: 'shrink', value: 1, threshold: 2, reason: 'Breakout printed on only one venue. Halve size.' }
      : { id: 'single-venue-breakout', status: 'pass', value: input.breakoutVenues, threshold: 2, reason: 'Breakout is not single-venue.' }

  const sweepGate: GateResult =
    input.sweepReclaimedBars != null && input.sweepReclaimedBars > 3
      ? { id: 'sweep-reclaim', status: 'shrink', value: input.sweepReclaimedBars, threshold: 3, reason: 'Sweep was not reclaimed within 3 bars. Halve size.' }
      : { id: 'sweep-reclaim', status: 'pass', value: input.sweepReclaimedBars ?? 0, threshold: 3, reason: 'No unreclaimed sweep.' }

  const entry = last?.close ?? 0
  const blocking = input.magnets.some((m) => (input.side === 'LONG' ? m > entry && m < input.tp1 : m < entry && m > input.tp1))
  const magnetGate: GateResult = blocking
    ? { id: 'opposing-magnet', status: 'shrink', value: input.tp1, threshold: entry, reason: 'An opposing magnet sits before TP1. Halve size.' }
    : { id: 'opposing-magnet', status: 'pass', value: input.tp1, threshold: entry, reason: 'No magnet blocks TP1.' }

  void percentile
  return [fundingGate, oiGate, levGate, cvdGate, breakGate, sweepGate, magnetGate]
}
