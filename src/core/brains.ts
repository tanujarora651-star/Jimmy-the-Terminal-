import type { Candle } from './events'
import { buildOverlayModel, nearest } from './overlays.ts'
import { adx, atr, lastFinite } from './math.ts'

export type BrainVerdict = 'LONG' | 'SHORT' | 'WAIT'

export interface BrainReport {
  name: 'Claude' | 'Grok'
  verdict: BrainVerdict
  score: number
  evidence: string[]
  invalidation: string
  warning: string
}

export interface DualBrainResult {
  claude: BrainReport
  grok: BrainReport
  aligned: boolean
  direction: BrainVerdict
  consensus: number
  debate: { take: string; kill: string }
  label: 'ALIGNED' | 'LEANING' | 'NO EDGE' | 'SPLIT / CONFLICT'
}

export interface DualBrainInput {
  candles: Candle[]
  imbalance: number
  cvd: number
  funding: number
  oiChange: number
  regime: string
  newsBias: number
  highImpactNews: boolean
  sprint?: boolean
}

function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)))
}

function verdictOf(score: number): BrainVerdict {
  if (score >= 56) return 'LONG'
  if (score <= 44) return 'SHORT'
  return 'WAIT'
}

export function runClaudeBrain(input: DualBrainInput): BrainReport {
  const model = buildOverlayModel(input.candles)
  const last = input.candles.at(-1)
  const price = last?.close ?? 0
  const evidence: string[] = []
  let score = 50
  const structure = model.structure.at(-1)
  if (structure?.side === 'bull') {
    score += 14
    evidence.push(`${structure.kind} bullish break at ${structure.price.toFixed(1)}`)
  } else if (structure?.side === 'bear') {
    score -= 14
    evidence.push(`${structure.kind} bearish break at ${structure.price.toFixed(1)}`)
  } else evidence.push('No fresh BOS/CHoCH on the last confirmed swings')

  const buy = nearest(model.zones.filter((z) => z.kind === 'buy'), (z) => (z.top + z.bottom) / 2, price, 1)[0]
  const sell = nearest(model.zones.filter((z) => z.kind === 'sell'), (z) => (z.top + z.bottom) / 2, price, 1)[0]
  if (buy && Math.abs(price - (buy.top + buy.bottom) / 2) / Math.max(price, 1) < 0.012) {
    score += 10
    evidence.push(`Price is working a buy zone ${buy.bottom.toFixed(1)}–${buy.top.toFixed(1)}`)
  }
  if (sell && Math.abs(price - (sell.top + sell.bottom) / 2) / Math.max(price, 1) < 0.012) {
    score -= 10
    evidence.push(`Price is working a sell zone ${sell.bottom.toFixed(1)}–${sell.top.toFixed(1)}`)
  }

  const gap = nearest(model.gaps, (g) => (g.top + g.bottom) / 2, price, 1)[0]
  if (gap?.side === 'bull') {
    score += 8
    evidence.push(`Unmitigated bull FVG ${gap.bottom.toFixed(1)}–${gap.top.toFixed(1)}`)
  } else if (gap?.side === 'bear') {
    score -= 8
    evidence.push(`Unmitigated bear FVG ${gap.bottom.toFixed(1)}–${gap.top.toFixed(1)}`)
  }

  const level = nearest(model.levels, (l) => l.price, price, 1)[0]
  if (level) evidence.push(`Nearest level ${level.label} ${level.price.toFixed(1)} · strength ${level.strength}`)

  const pattern = model.pattern?.name ?? ''
  if (/Bull|Ascending|Inverse|Falling Wedge|Double Bottom/.test(pattern)) {
    score += 8
    evidence.push(`Pattern ${pattern} leans long`)
  } else if (/Bear|Descending|Head|Rising Wedge|Double Top/.test(pattern)) {
    score -= 8
    evidence.push(`Pattern ${pattern} leans short`)
  } else if (pattern) evidence.push(`Pattern ${pattern} is unresolved`)

  if (input.newsBias > 0.15) {
    score += 6
    evidence.push('Headline tape leans bullish')
  } else if (input.newsBias < -0.15) {
    score -= 6
    evidence.push('Headline tape leans bearish')
  }
  if (input.highImpactNews) {
    score = 50 + (score - 50) * 0.7
    evidence.push('High-impact macro headline reduces structural conviction')
  }
  if (input.regime === 'Illiquid-Event') {
    score = 50
    evidence.push('Illiquid-event regime forces Claude to WAIT')
  }
  if (input.sprint) {
    const freshZone = Boolean(buy || sell)
    const freshGap = Boolean(gap)
    if (freshZone && freshGap) {
      score += verdictOf(score) === 'SHORT' ? -6 : 6
      evidence.push('Sprint lens: fresh zone plus unmitigated FVG is the compounding location')
    } else {
      score = 50 + (score - 50) * 0.65
      evidence.push('Sprint lens: skip chop unless price is at a fresh zone or FVG')
    }
  }

  score = clampScore(score)
  const verdict = verdictOf(score)
  return {
    name: 'Claude',
    verdict,
    score,
    evidence: evidence.slice(0, 5),
    invalidation: verdict === 'LONG'
      ? `Long thesis dies if price accepts below ${Math.min(buy?.bottom ?? price, model.poc || price).toFixed(1)}`
      : verdict === 'SHORT'
        ? `Short thesis dies if price accepts above ${Math.max(sell?.top ?? price, model.poc || price).toFixed(1)}`
        : 'No directional structure edge until a zone or BOS confirms',
    warning: input.highImpactNews ? 'Macro window can override the chart thesis.' : 'Structure fails if the opposing zone is accepted.',
  }
}

export function runGrokBrain(input: DualBrainInput): BrainReport {
  const model = buildOverlayModel(input.candles)
  const last = input.candles.at(-1)
  const price = last?.close ?? 0
  const evidence: string[] = []
  let score = 50
  if (input.imbalance > 0.08) {
    score += 12
    evidence.push(`Book imbalance ${(input.imbalance * 100).toFixed(1)}% bid-heavy`)
  } else if (input.imbalance < -0.08) {
    score -= 12
    evidence.push(`Book imbalance ${(input.imbalance * 100).toFixed(1)}% ask-heavy`)
  } else evidence.push('Order book is balanced')

  if (input.cvd > 0) {
    score += 8
    evidence.push(`CVD ${input.cvd.toFixed(2)} favors buyers`)
  } else if (input.cvd < 0) {
    score -= 8
    evidence.push(`CVD ${input.cvd.toFixed(2)} favors sellers`)
  }

  const sweep = [...model.liquidity].reverse().find((m) => m.kind === 'SWEEP')
  if (sweep) {
    const bull = sweep.price < price
    score += bull ? 10 : -10
    evidence.push(`Stop-hunt sweep at ${sweep.price.toFixed(1)} ${bull ? 'reclaimed higher' : 'rejected lower'}`)
  }
  const pool = nearest(model.liquidity.filter((m) => m.kind !== 'SWEEP'), (m) => m.price, price, 1)[0]
  if (pool) evidence.push(`${pool.label} resting at ${pool.price.toFixed(1)}`)

  if (input.funding <= -0.0003) {
    score += 7
    evidence.push(`Funding ${(input.funding * 100).toFixed(3)}% shows crowded shorts`)
  } else if (input.funding >= 0.0003) {
    score -= 7
    evidence.push(`Funding ${(input.funding * 100).toFixed(3)}% shows crowded longs`)
  }

  if (input.oiChange > 0 && (last?.close ?? 0) >= (input.candles.at(-6)?.close ?? 0)) {
    score += 6
    evidence.push('Open interest rising with price')
  } else if (input.oiChange > 0 && (last?.close ?? 0) < (input.candles.at(-6)?.close ?? 0)) {
    score -= 6
    evidence.push('Open interest rising while price falls')
  }

  const mom = (input.candles.at(-1)?.close ?? 0) - (input.candles.at(-8)?.close ?? 0)
  if (mom > 0) {
    score += 6
    evidence.push('Short-horizon momentum is up')
  } else if (mom < 0) {
    score -= 6
    evidence.push('Short-horizon momentum is down')
  }

  const trend = adx(input.candles, 14)
  if (input.regime === 'Volatility Expansion' || trend < 16) {
    score = 50 + (score - 50) * 0.75
    evidence.push(`Volatility/ADX ${trend.toFixed(0)} keeps Grok cautious`)
  }
  if (input.regime === 'Illiquid-Event') {
    score = 50
    evidence.push('Illiquid-event regime forces Grok to WAIT')
  }
  if (input.sprint) {
    if (sweep) evidence.push('Sprint lens: post-sweep reversal is preferred over mid-range chase')
    else {
      score = 50 + (score - 50) * 0.7
      evidence.push('Sprint lens: no stop-hunt sweep yet, so Grok will not press a low-asymmetry chase')
    }
  }

  score = clampScore(score)
  const verdict = verdictOf(score)
  const a = lastFinite(atr(input.candles, 14)) || price * 0.004
  return {
    name: 'Grok',
    verdict,
    score,
    evidence: evidence.slice(0, 5),
    invalidation: verdict === 'WAIT' ? 'Flow has no clean squeeze or trend impulse' : `Flow thesis dies if CVD and book flip through ${a.toFixed(1)} of adverse travel`,
    warning: Math.abs(input.funding) >= 0.0003 ? 'Crowded funding can squeeze the crowded side.' : 'A sweep through the nearest liquidity pool can trap late entries.',
  }
}

export function runDualBrain(input: DualBrainInput): DualBrainResult {
  const claude = runClaudeBrain(input)
  const grok = runGrokBrain(input)
  const opposed = (claude.verdict === 'LONG' && grok.verdict === 'SHORT') || (claude.verdict === 'SHORT' && grok.verdict === 'LONG')
  const direction: BrainVerdict = opposed
    ? 'WAIT'
    : claude.verdict !== 'WAIT'
      ? claude.verdict
      : grok.verdict
  const aligned = !opposed && direction !== 'WAIT'
  const consensus = Math.round((claude.score + grok.score) / 2)
  const take = aligned
    ? `${direction} plan. Claude: ${claude.evidence[0] ?? 'structure'}. Grok: ${grok.evidence[0] ?? 'flow'}.`
    : opposed
      ? `Structure and flow oppose. Claude ${claude.verdict} ${claude.score} vs Grok ${grok.verdict} ${grok.score}.`
      : `No directional edge yet. Claude ${claude.verdict} ${claude.score}, Grok ${grok.verdict} ${grok.score}.`
  const kill = opposed ? `CONFLICT: ${claude.invalidation} ${grok.warning}` : `${claude.invalidation}. ${grok.warning}`
  return {
    claude,
    grok,
    aligned,
    direction,
    consensus: clampScore(consensus),
    debate: { take, kill },
    label: opposed ? 'SPLIT / CONFLICT' : direction === 'WAIT' ? 'NO EDGE' : claude.verdict === grok.verdict ? 'ALIGNED' : 'LEANING',
  }
}

export function newsBias(rows: { sentiment: 'Bullish' | 'Bearish' | 'Neutral' }[]): number {
  if (!rows.length) return 0
  const raw = rows.reduce((s, n) => s + (n.sentiment === 'Bullish' ? 1 : n.sentiment === 'Bearish' ? -1 : 0), 0)
  return raw / rows.length
}
