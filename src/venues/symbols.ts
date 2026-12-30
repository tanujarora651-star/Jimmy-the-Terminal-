import type { Sym, VenueCode } from '../core/events'

export const SYMBOLS: Record<Sym, { binance: string; okx: string; bybit: string; spot: string }> = {
  BTC: { binance: 'BTCUSDT', okx: 'BTC-USDT-SWAP', bybit: 'BTCUSDT', spot: 'BTCUSDT' },
  ETH: { binance: 'ETHUSDT', okx: 'ETH-USDT-SWAP', bybit: 'ETHUSDT', spot: 'ETHUSDT' },
  SOL: { binance: 'SOLUSDT', okx: 'SOL-USDT-SWAP', bybit: 'SOLUSDT', spot: 'SOLUSDT' },
  BNB: { binance: 'BNBUSDT', okx: 'BNB-USDT-SWAP', bybit: 'BNBUSDT', spot: 'BNBUSDT' },
  XRP: { binance: 'XRPUSDT', okx: 'XRP-USDT-SWAP', bybit: 'XRPUSDT', spot: 'XRPUSDT' },
  ADA: { binance: 'ADAUSDT', okx: 'ADA-USDT-SWAP', bybit: 'ADAUSDT', spot: 'ADAUSDT' },
  DOGE: { binance: 'DOGEUSDT', okx: 'DOGE-USDT-SWAP', bybit: 'DOGEUSDT', spot: 'DOGEUSDT' },
  AVAX: { binance: 'AVAXUSDT', okx: 'AVAX-USDT-SWAP', bybit: 'AVAXUSDT', spot: 'AVAXUSDT' },
  LINK: { binance: 'LINKUSDT', okx: 'LINK-USDT-SWAP', bybit: 'LINKUSDT', spot: 'LINKUSDT' },
  DOT: { binance: 'DOTUSDT', okx: 'DOT-USDT-SWAP', bybit: 'DOTUSDT', spot: 'DOTUSDT' },
  XAU: { binance: 'XAUUSDT', okx: 'XAU-USDT-SWAP', bybit: 'XAUUSDT', spot: 'PAXGUSDT' },
}

export const OKX_CONTRACT: Record<Sym, number> = {
  BTC: 0.01,
  ETH: 0.1,
  SOL: 1,
  XAU: 0.001,
  BNB: 0.01,
  XRP: 100,
  ADA: 100,
  DOGE: 1000,
  AVAX: 1,
  LINK: 1,
  DOT: 1,
}

export function venueSymbol(sym: Sym, venue: VenueCode): string {
  if (venue === 'OKX') return SYMBOLS[sym].okx
  if (venue === 'BYB') return SYMBOLS[sym].bybit
  return SYMBOLS[sym].binance
}
