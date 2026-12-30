import type { AssetId } from '../types'

type Listener = (asset: AssetId, price: number, ts: number) => void

const listeners = new Set<Listener>()
const prices: Partial<Record<AssetId, number>> = {}

export function publishTick(asset: AssetId, price: number, ts: number): void {
  prices[asset] = price
  for (const listener of listeners) listener(asset, price, ts)
}

export function latestPrice(asset: AssetId): number | undefined {
  return prices[asset]
}

export function subscribeTicks(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
