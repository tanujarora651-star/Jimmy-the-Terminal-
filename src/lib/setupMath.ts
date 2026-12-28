import type { Direction, TradeSignal } from '../types'

export const TP_SPLIT = [0.4, 0.35, 0.25] as const
export const TP_R = [1.5, 2.5, 4.0] as const

export function pctFrom(price: number, ref: number): number {
  if (!ref) return 0
  return ((price - ref) / ref) * 100
}

export function riskPct(signal: TradeSignal): number {
  if (!signal.entry) return 0
  return (Math.abs(signal.entry - signal.stopLoss) / signal.entry) * 100
}

export function rewardPct(signal: TradeSignal, target: number): number {
  if (!signal.entry) return 0
  const raw = ((target - signal.entry) / signal.entry) * 100
  return signal.direction === 'SHORT' ? -raw : raw
}

export function rMultiple(signal: TradeSignal, target: number): number {
  const risk = Math.abs(signal.entry - signal.stopLoss)
  if (!risk) return 0
  return Math.abs(target - signal.entry) / risk
}

export function directionLabel(direction: Direction): string {
  if (direction === 'NO-TRADE') return 'WAIT'
  return direction
}

export function progressToTarget(direction: 'LONG' | 'SHORT', entry: number, target: number, price: number): number {
  const span = Math.abs(target - entry)
  if (!span) return 0
  const moved = direction === 'LONG' ? price - entry : entry - price
  return Math.max(0, Math.min(100, (moved / span) * 100))
}
