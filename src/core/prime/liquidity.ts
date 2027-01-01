import type { BookLevel } from '../events'
import type { Pool } from './market'

/** Four different things that are often drawn as one "liquidity map". They are never added together. */
export type LiquidityKind = 'REAL LIQUIDATION' | 'ORDER BOOK' | 'CHART LEVEL' | 'MODEL'
export interface LiquidityRow {
  kind: LiquidityKind
  price: number
  side: 'above' | 'below'
  text: string
  /** Only for numbers that the venue itself reported. */
  usd?: number
  time: number
}

export interface Liquidation { price: number; qty: number; side: 'buy' | 'sell'; time: number }

const LEVERAGE = [10, 25, 50, 100]

/** `asOf` is when the levels were calculated, `bookTime` when the order book arrived. */
export function liquidityMap(price: number, pools: Pool[], asOf: number, book: { bids: BookLevel[]; asks: BookLevel[]; time: number } | null, events: Liquidation[]): LiquidityRow[] {
  const side = (p: number) => (p >= price ? 'above' as const : 'below' as const)
  const rows: LiquidityRow[] = []
  for (const p of pools) if (p.used == null) rows.push({ kind: 'CHART LEVEL', price: p.price, side: side(p.price), text: p.label, time: asOf })
  for (const list of book ? [book.bids, book.asks] : []) {
    const wall = [...list].sort((a, b) => b.price * b.qty - a.price * a.qty)[0]
    if (wall) rows.push({ kind: 'ORDER BOOK', price: wall.price, side: side(wall.price), text: 'Largest visible order nearby', usd: wall.price * wall.qty, time: book!.time })
  }
  for (const e of events.slice(0, 6)) rows.push({ kind: 'REAL LIQUIDATION', price: e.price, side: side(e.price), text: e.side === 'sell' ? 'A long was closed by force' : 'A short was closed by force', usd: e.price * e.qty, time: e.time })
  // Nobody outside the venue knows where positions were opened. This only says where they would end if opened at this price.
  for (const x of LEVERAGE) for (const way of [1, -1] as const) {
    const p = price * (1 + way * (1 / x - 0.005))
    rows.push({ kind: 'MODEL', price: p, side: side(p), text: `${x}x ${way > 0 ? 'shorts' : 'longs'} opened at this price`, time: asOf })
  }
  return rows.sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price))
}
