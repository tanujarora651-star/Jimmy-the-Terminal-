export type GovernorAction = 'APPROVE' | 'RESIZE' | 'VETO'
export type KillStep = 'Block new orders' | 'Cancel entries' | 'Reduce-only close' | 'Confirm flat' | 'Cancel stops & lock'

export const KILL_SWITCH_STEPS: KillStep[] = [
  'Block new orders',
  'Cancel entries',
  'Reduce-only close',
  'Confirm flat',
  'Cancel stops & lock',
]

export interface GovernorInput {
  equity: number
  entry: number
  stop: number
  side: 'LONG' | 'SHORT'
  requestedLeverage: number
  regime: 'Trend' | 'Range' | 'Volatility Expansion' | 'Illiquid-Event' | 'Neutral'
  openRiskPct: number
  correlatedSameDirection: boolean
  dayPnlPct: number
  weekPnlPct: number
  peakDrawdownPct: number
  lossStreak: number
  paperOnly: boolean
}

export interface GovernorResult {
  action: GovernorAction
  leverage: number
  riskPct: number
  qty: number
  maxLossUsd: number
  reasons: string[]
}

const REGIME_CAP: Record<GovernorInput['regime'], number> = {
  Trend: 20,
  Range: 15,
  'Volatility Expansion': 5,
  'Illiquid-Event': 1,
  Neutral: 1,
}

export function liquidationPrice(entry: number, leverage: number, side: 'LONG' | 'SHORT'): number {
  const lev = Math.max(1, leverage)
  if (side === 'LONG') return entry * (1 - 1 / lev)
  return entry * (1 + 1 / lev)
}

export function govern(input: GovernorInput): GovernorResult {
  const reasons: string[] = []
  let action: GovernorAction = 'APPROVE'
  const riskPct = input.regime === 'Volatility Expansion' ? 0.25 : 0.5
  if (input.regime === 'Illiquid-Event' || input.regime === 'Neutral') {
    action = 'VETO'
    reasons.push('Regime does not allow new entries.')
  }
  if (input.dayPnlPct <= -2) {
    action = 'VETO'
    reasons.push('Daily loss lock at -2%.')
  }
  if (input.weekPnlPct <= -5) {
    action = 'VETO'
    reasons.push('Weekly loss lock at -5%.')
  }
  if (input.peakDrawdownPct >= 10 || input.paperOnly) {
    action = 'VETO'
    reasons.push('Peak drawdown lock. Return to paper.')
  }
  const stopDist = Math.abs(input.entry - input.stop)
  if (stopDist <= 0) {
    action = 'VETO'
    reasons.push('Stop distance is zero.')
  }
  let leverage = Math.min(50, Math.max(1, input.requestedLeverage), REGIME_CAP[input.regime])
  if (input.requestedLeverage > 50) reasons.push('Requested leverage capped at the 50x ceiling.')
  for (let lev = leverage; lev >= 1; lev--) {
    const liq = liquidationPrice(input.entry, lev, input.side)
    if (Math.abs(input.entry - liq) >= 2 * stopDist) {
      leverage = lev
      break
    }
    leverage = 1
  }
  if (input.correlatedSameDirection && input.openRiskPct + riskPct > 1.5) {
    action = 'VETO'
    reasons.push('Correlated open risk would exceed 1.5%.')
  }
  let sizeMult = 1
  if (input.lossStreak >= 4) {
    sizeMult = 0.5
    if (action === 'APPROVE') action = 'RESIZE'
    reasons.push('Four-loss streak halves size.')
  }
  if (input.regime === 'Volatility Expansion') {
    sizeMult *= 0.5
    if (action === 'APPROVE') action = 'RESIZE'
    reasons.push('Expansion regime uses half size.')
  }
  const riskUsd = input.equity * (riskPct / 100) * sizeMult
  const qty = action === 'VETO' || stopDist <= 0 ? 0 : riskUsd / stopDist
  if (action !== 'VETO' && !reasons.length) reasons.push('Stops, leverage, and loss locks are inside limits.')
  return { action, leverage, riskPct: riskPct * sizeMult, qty, maxLossUsd: riskUsd, reasons }
}

export function nextKillStep(current: number): KillStep | null {
  return KILL_SWITCH_STEPS[current] ?? null
}
