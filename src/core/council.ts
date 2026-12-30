import type { Candle } from './events'
import { adx, atr, efficiencyRatio, lastFinite } from './math'
import { buildLevels } from './levels'
import type { RegimeResult } from './regime'

export interface AgentEvidence {
  featureId: string
  value: number
  threshold: number
}

export interface AgentVerdict {
  agent: 'Order Flow' | 'HTF Structure' | 'Regime & Volatility' | 'Funding Contrarian'
  stance: number
  abstain: boolean
  evidence: AgentEvidence[]
  falsifier: string
}

export interface CouncilInput {
  candles: Candle[]
  htf: Candle[]
  booksHealthy: number
  cvd: number
  imbalance: number
  funding: number
  oiChange: number
  regime: RegimeResult
  spread: number
}

function clamp(n: number): number {
  return Math.max(-1, Math.min(1, n))
}

export function runCouncil(input: CouncilInput): AgentVerdict[] {
  const flowAbstain = input.booksHealthy < 2
  const flow: AgentVerdict = {
    agent: 'Order Flow',
    stance: flowAbstain ? 0 : clamp(input.imbalance + Math.sign(input.cvd) * 0.25),
    abstain: flowAbstain,
    evidence: [
      { featureId: 'healthyBooks', value: input.booksHealthy, threshold: 2 },
      { featureId: 'imbalance', value: input.imbalance, threshold: 0.08 },
      { featureId: 'cvd', value: input.cvd, threshold: 0 },
    ],
    falsifier: 'A second healthy book flips imbalance against the stance.',
  }

  const levels = buildLevels(input.htf.length ? input.htf : input.candles)
  const last = (input.htf.at(-1) ?? input.candles.at(-1))?.close ?? 0
  const nearest = levels.magnets.reduce((best, m) => (Math.abs(m.price - last) < Math.abs(best - last) ? m.price : best), levels.profile.poc)
  const dist = Math.abs(last - nearest)
  const structureAbstain = dist > levels.atr
  const structure: AgentVerdict = {
    agent: 'HTF Structure',
    stance: structureAbstain ? 0 : clamp(last >= levels.profile.poc ? 0.45 : -0.45),
    abstain: structureAbstain,
    evidence: [
      { featureId: 'distanceToLevel', value: dist, threshold: levels.atr },
      { featureId: 'poc', value: levels.profile.poc, threshold: last },
    ],
    falsifier: 'Price accepts through the opposing higher-timeframe level.',
  }

  const a = lastFinite(atr(input.candles, 14))
  const regime: AgentVerdict = {
    agent: 'Regime & Volatility',
    stance: input.regime.allowEntries ? clamp(input.regime.name === 'Trend' ? 0.3 : 0) : 0,
    abstain: !input.regime.allowEntries,
    evidence: [
      { featureId: 'adx14', value: adx(input.candles, 14), threshold: 25 },
      { featureId: 'er20', value: efficiencyRatio(input.candles, 20), threshold: 0.35 },
      { featureId: 'spread', value: input.spread, threshold: a },
    ],
    falsifier: 'Regime flips to Illiquid-Event or Neutral.',
  }

  const funding: AgentVerdict = {
    agent: 'Funding Contrarian',
    stance: clamp(-Math.sign(input.funding) * Math.min(1, Math.abs(input.funding) / 0.0005) + Math.sign(-input.oiChange) * 0.1),
    abstain: false,
    evidence: [
      { featureId: 'funding', value: input.funding, threshold: 0.0003 },
      { featureId: 'oiChange', value: input.oiChange, threshold: 0 },
    ],
    falsifier: 'Funding normalizes while price continues with open interest.',
  }

  return [flow, structure, regime, funding]
}
