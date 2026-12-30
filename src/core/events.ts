export type VenueCode = 'BIN' | 'BYB' | 'OKX'
export type Sym = 'BTC' | 'ETH' | 'SOL' | 'XAU' | 'BNB' | 'XRP' | 'ADA' | 'DOGE' | 'AVAX' | 'LINK' | 'DOT'

export interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  /** Part of volume bought at market, when the venue reports it. */
  buyVolume?: number
}

export interface BookLevel {
  price: number
  qty: number
}

export type MarketBody =
  | { kind: 'trade'; price: number; qty: number; side: 'buy' | 'sell' }
  | { kind: 'book'; bids: BookLevel[]; asks: BookLevel[]; seqId?: number; prevSeqId?: number }
  | { kind: 'candle'; tf: string; candle: Candle }
  | { kind: 'funding'; rate: number; nextTs: number }
  | { kind: 'oi'; value: number }
  | { kind: 'liquidation'; price: number; qty: number; side: 'buy' | 'sell' }
  | { kind: 'heartbeat'; ageMs: number }

export interface MarketEvent {
  seq: number
  tsExch: number
  tsRecv: number
  venue: VenueCode
  sym: Sym
  body: MarketBody
}

export function sortEvents(events: MarketEvent[]): MarketEvent[] {
  return [...events].sort((a, b) => a.seq - b.seq || a.tsExch - b.tsExch || a.tsRecv - b.tsRecv)
}

export function extractTrades(events: MarketEvent[]): Extract<MarketBody, { kind: 'trade' }>[] {
  return sortEvents(events).flatMap((e) => (e.body.kind === 'trade' ? [e.body] : []))
}

export function extractLastBook(events: MarketEvent[], venue?: VenueCode): Extract<MarketBody, { kind: 'book' }> | null {
  const rows = sortEvents(events).filter((e) => e.body.kind === 'book' && (!venue || e.venue === venue))
  const last = rows.at(-1)
  return last && last.body.kind === 'book' ? last.body : null
}

export function cvdFromTrades(trades: { qty: number; side: 'buy' | 'sell' }[]): number {
  return trades.reduce((sum, t) => sum + (t.side === 'buy' ? t.qty : -t.qty), 0)
}

export function okxGap(prevSeqId: number | undefined, seqId: number | undefined, expectedPrev: number | undefined): boolean {
  if (seqId == null || prevSeqId == null || expectedPrev == null) return false
  return prevSeqId !== expectedPrev
}
