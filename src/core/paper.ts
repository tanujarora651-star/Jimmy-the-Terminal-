import type { Sym } from './events'

export interface PaperPosition {
  id: string
  sym: Sym
  side: 'LONG' | 'SHORT'
  entry: number
  qty: number
  leverage: number
  sl: number
  tps: [number, number, number]
  openedAt: number
  riskUsd: number
}

export interface ClosedTrade {
  id: string
  sym: Sym
  side: 'LONG' | 'SHORT'
  entry: number
  exit: number
  qty: number
  leverage: number
  fees: number
  pnl: number
  rMultiple: number
  reason: string
  closedAt: number
  regime: string
}

export interface PaperBook {
  equity: number
  startEquity: number
  positions: PaperPosition[]
  history: ClosedTrade[]
  locked: boolean
}

const KEY = 'jimmy.paper.v1'

export function emptyBook(): PaperBook {
  return { equity: 10000, startEquity: 10000, positions: [], history: [], locked: false }
}

export function loadBook(): PaperBook {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return emptyBook()
    return { ...emptyBook(), ...(JSON.parse(raw) as PaperBook) }
  } catch {
    return emptyBook()
  }
}

export function saveBook(book: PaperBook): void {
  localStorage.setItem(KEY, JSON.stringify(book))
}

export function unrealized(pos: PaperPosition, mark: number): number {
  const dir = pos.side === 'LONG' ? 1 : -1
  return dir * (mark - pos.entry) * pos.qty
}

export function openPaper(book: PaperBook, pos: PaperPosition): PaperBook {
  if (book.locked) return book
  return { ...book, positions: [...book.positions, pos] }
}

export function closePaper(book: PaperBook, id: string, mark: number, reason: string, regime: string): PaperBook {
  const pos = book.positions.find((p) => p.id === id)
  if (!pos) return book
  const fees = (pos.entry + mark) * pos.qty * 0.0004
  const pnl = unrealized(pos, mark) - fees
  const trade: ClosedTrade = {
    id: pos.id,
    sym: pos.sym,
    side: pos.side,
    entry: pos.entry,
    exit: mark,
    qty: pos.qty,
    leverage: pos.leverage,
    fees,
    pnl,
    rMultiple: pos.riskUsd ? pnl / pos.riskUsd : 0,
    reason,
    closedAt: Date.now(),
    regime,
  }
  return {
    ...book,
    equity: book.equity + pnl,
    positions: book.positions.filter((p) => p.id !== id),
    history: [trade, ...book.history].slice(0, 200),
  }
}

export function markBook(book: PaperBook, marks: Partial<Record<Sym, number>>, regime: string): PaperBook {
  let next = book
  for (const pos of book.positions) {
    const mark = marks[pos.sym]
    if (!mark) continue
    const hitSl = pos.side === 'LONG' ? mark <= pos.sl : mark >= pos.sl
    const hitTp = pos.side === 'LONG' ? mark >= pos.tps[0] : mark <= pos.tps[0]
    if (hitSl) next = closePaper(next, pos.id, pos.sl, 'SL', regime)
    else if (hitTp) next = closePaper(next, pos.id, pos.tps[0], 'TP1', regime)
  }
  return next
}

export function moveStopToBe(book: PaperBook, id: string): PaperBook {
  return {
    ...book,
    positions: book.positions.map((p) => (p.id === id ? { ...p, sl: p.entry } : p)),
  }
}

export function periodPnl(history: ClosedTrade[], ms: number | null): number {
  const from = ms == null ? 0 : Date.now() - ms
  return history.filter((t) => t.closedAt >= from).reduce((s, t) => s + t.pnl, 0)
}
