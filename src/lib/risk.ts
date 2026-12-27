export function liquidationPrice(
  entry: number,
  leverage: number,
  side: 'LONG' | 'SHORT',
  maintenanceMarginRate = 0.004,
): number {
  const lev = Math.max(1, leverage)
  if (side === 'LONG') return entry * (1 - 1 / lev + maintenanceMarginRate)
  return entry * (1 + 1 / lev - maintenanceMarginRate)
}

export function feeCost(notional: number, feeBps: number): number {
  return notional * (feeBps / 10000)
}

export function netRiskReward(
  entry: number,
  stop: number,
  target: number,
  side: 'LONG' | 'SHORT',
  takerFeeBps: number,
  slippageBps: number,
): number {
  const slip = slippageBps / 10000
  const fillEntry = side === 'LONG' ? entry * (1 + slip) : entry * (1 - slip)
  const fillStop = side === 'LONG' ? stop * (1 - slip) : stop * (1 + slip)
  const fillTp = side === 'LONG' ? target * (1 - slip) : target * (1 + slip)
  const risk = Math.abs(fillEntry - fillStop) + fillEntry * (takerFeeBps / 10000) + fillStop * (takerFeeBps / 10000)
  const reward = Math.abs(fillTp - fillEntry) - fillEntry * (takerFeeBps / 10000) - fillTp * (takerFeeBps / 10000)
  if (risk <= 0) return 0
  return reward / risk
}

export function positionSize(equity: number, riskPct: number, entry: number, stop: number, leverage: number): number {
  const riskUsd = equity * (riskPct / 100)
  const perUnit = Math.abs(entry - stop)
  if (perUnit <= 0) return 0
  const rawQty = riskUsd / perUnit
  const maxQty = (equity * leverage) / entry
  return Math.max(0, Math.min(rawQty, maxQty))
}

export function riskOfRuin(winRate: number, payoff: number, riskFraction: number, steps = 200): number {
  const p = Math.min(0.99, Math.max(0.01, winRate))
  const q = 1 - p
  const edge = p * payoff - q
  if (edge <= 0) return 1
  const ruin = ((q / p) * (1 / Math.max(payoff, 0.01))) ** Math.max(1, 1 / Math.max(riskFraction, 0.001) / 10)
  return Math.min(1, Math.max(0, Number.isFinite(ruin) ? ruin : 1) * (steps > 0 ? 1 : 1))
}
