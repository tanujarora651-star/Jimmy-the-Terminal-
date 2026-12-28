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
  maxLeverage?: number
  riskPctOverride?: number
  regime: 'Trend' | 'Range' | 'Volatility Expansion' | 'Illiquid-Event' | 'Neutral'
  openRiskPct: number
  correlatedSameDirection: boolean
  dayPnlPct: number
  weekPnlPct: number
  peakDrawdownPct: number
  lossStreak: number
  paperOnly: boolean
  dailyLockPct?: number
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
  Neutral: 10,
}

export function liquidationPrice(entry: number, leverage: number, side: 'LONG' | 'SHORT'): number {
  const lev = Math.max(1, leverage)
  if (side === 'LONG') return entry * (1 - 1 / lev)
  return entry * (1 + 1 / lev)
}

export function govern(input: GovernorInput): GovernorResult {
  const reasons: string[] = []
  let action: GovernorAction = 'APPROVE'
  const riskPct = input.riskPctOverride ?? (input.regime === 'Volatility Expansion' ? 0.25 : 0.5)
  if (input.regime === 'Illiquid-Event') {
    action = 'VETO'
    reasons.push('Illiquid spread or event lock.')
  } else if (input.regime === 'Neutral') {
    action = 'RESIZE'
    reasons.push('Neutral regime uses reduced size.')
  }
  const dailyLock = input.dailyLockPct ?? -2
  if (input.dayPnlPct <= dailyLock) {
    action = 'VETO'
    reasons.push(`Daily loss lock at ${dailyLock}%.`)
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
  const ceiling = Math.min(50, input.maxLeverage ?? 50)
  let leverage = Math.min(ceiling, Math.max(1, input.requestedLeverage), REGIME_CAP[input.regime] === 1 && input.regime === 'Neutral' ? ceiling : REGIME_CAP[input.regime])
  if (input.requestedLeverage > ceiling) reasons.push(`Requested leverage capped at the ${ceiling}x ceiling.`)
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
