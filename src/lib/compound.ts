import type { CompoundResult } from '../types'
import { liquidationPrice, riskOfRuin } from './risk'

export function requiredDailyReturn(start: number, target: number, days: number): number {
  return (Math.pow(target / start, 1 / days) - 1) * 100
}

export function simulateCompound(opts: {
  start: number
  target: number
  days: number
  winRate: number
  payoff: number
  riskPct: number
  leverage: number
  feeBps: number
  fundingDaily: number
  price: number
}): CompoundResult {
  const required = requiredDailyReturn(opts.start, opts.target, opts.days)
  const warnings: string[] = []
  if (required > 5) {
    warnings.push(
      `Reaching $${opts.target.toLocaleString()} from $${opts.start} in ${opts.days} days requires about ${required.toFixed(2)}% net per day. That is an extreme compounding path, not a forecast.`,
    )
  }
  if (opts.leverage > 10) warnings.push('Leverage above 10x sharply increases liquidation and gap risk.')
  const ruin = riskOfRuin(opts.winRate, opts.payoff, opts.riskPct / 100)
  if (ruin > 0.2) warnings.push(`Estimated risk-of-ruin proxy is ${(ruin * 100).toFixed(1)}% under the supplied win-rate/payoff assumptions.`)
  warnings.push('Win rate and payoff here are user/backtest assumptions. They are not live performance claims.')

  const mkPath = (name: string, riskPct: number, lev: number, wr: number) => {
    let equity = opts.start
    let ruined = false
    const points = [{ day: 0, equity, riskPct, leverage: lev }]
    for (let day = 1; day <= opts.days; day++) {
      const trades = 2
      for (let t = 0; t < trades; t++) {
        const win = ((day * 17 + t * 13 + name.length) % 100) / 100 < wr
        const riskUsd = equity * (riskPct / 100)
        const fee = equity * lev * (opts.feeBps / 10000) * 0.15
        const funding = equity * lev * opts.fundingDaily
        const pnl = (win ? riskUsd * opts.payoff : -riskUsd) - fee - funding
        equity += pnl
        if (equity <= opts.start * 0.2) {
          ruined = true
          equity = Math.max(0, equity)
          break
        }
      }
      points.push({ day, equity, riskPct, leverage: lev })
      if (ruined) break
    }
    return { name, points, endEquity: equity, ruined }
  }

  return {
    start: opts.start,
    target: opts.target,
    days: opts.days,
    requiredDailyPct: required,
    paths: [
      mkPath('Conservative 0.75% risk', 0.75, Math.min(3, opts.leverage), Math.max(0.4, opts.winRate - 0.05)),
      mkPath('Base plan', opts.riskPct, opts.leverage, opts.winRate),
      mkPath('Aggressive path', Math.min(8, opts.riskPct * 2), Math.min(50, opts.leverage * 2), opts.winRate),
    ],
    liquidationExample: {
      leverage: opts.leverage,
      longLiq: liquidationPrice(opts.price, opts.leverage, 'LONG'),
      shortLiq: liquidationPrice(opts.price, opts.leverage, 'SHORT'),
    },
    warnings,
  }
}
