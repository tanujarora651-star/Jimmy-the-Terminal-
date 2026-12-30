import type { Sym, VenueCode } from '../core/events'

export const SYMBOLS: Record<Sym, { binance: string; okx: string; bybit: string; spot: string }> = {
  BTC: { binance: 'BTCUSDT', okx: 'BTC-USDT-SWAP', bybit: 'BTCUSDT', spot: 'BTCUSDT' },
  ETH: { binance: 'ETHUSDT', okx: 'ETH-USDT-SWAP', bybit: 'ETHUSDT', spot: 'ETHUSDT' },
  SOL: { binance: 'SOLUSDT', okx: 'SOL-USDT-SWAP', bybit: 'SOLUSDT', spot: 'SOLUSDT' },
  XAU: { binance: 'XAUUSDT', okx: 'XAU-USDT-SWAP', bybit: 'XAUUSDT', spot: 'PAXGUSDT' },
}

export const OKX_CONTRACT: Record<Sym, number> = {
  BTC: 0.01,
  ETH: 0.1,
  SOL: 1,
  XAU: 0.001,
}

export function venueSymbol(sym: Sym, venue: VenueCode): string {
  if (venue === 'OKX') return SYMBOLS[sym].okx
  if (venue === 'BYB') return SYMBOLS[sym].bybit
  return SYMBOLS[sym].binance
}
