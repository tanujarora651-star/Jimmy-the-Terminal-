import type { Sym } from './events'

export interface PaperPosition {
  /** Opened from the Final answer, so it also ends when that rule's trend breaks. Older trades hold `true` for slow. */
  trail?: boolean | 'slow' | 'fast' | 'scalp'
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
  origQty?: number
  hitTp1?: boolean
  hitTp2?: boolean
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
  return { ...book, positions: [...book.positions, { ...pos, origQty: pos.origQty ?? pos.qty }] }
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

function realizePartial(book: PaperBook, pos: PaperPosition, qty: number, mark: number, reason: string, regime: string, patch: Partial<PaperPosition>): PaperBook {
  const slice = { ...pos, qty }
  const fees = (pos.entry + mark) * qty * 0.0004
  const pnl = unrealized(slice, mark) - fees
  const trade: ClosedTrade = {
    id: `${pos.id}_${reason}_${Date.now()}`,
    sym: pos.sym,
    side: pos.side,
    entry: pos.entry,
    exit: mark,
    qty,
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
    positions: book.positions.map((p) => (p.id === pos.id ? { ...p, ...patch, qty: Math.max(0, p.qty - qty) } : p)).filter((p) => p.qty > 1e-12),
    history: [trade, ...book.history].slice(0, 200),
  }
}

export function markBook(book: PaperBook, marks: Partial<Record<Sym, number>>, regime: string): PaperBook {
  let next = book
  for (const pos of [...book.positions]) {
    const live = next.positions.find((p) => p.id === pos.id)
    if (!live) continue
    const mark = marks[live.sym]
    if (!mark) continue
    const hitSl = live.side === 'LONG' ? mark <= live.sl : mark >= live.sl
    const hit = (tp: number) => (live.side === 'LONG' ? mark >= tp : mark <= tp)
    const orig = live.origQty ?? live.qty
    if (hitSl) next = closePaper(next, live.id, live.sl, 'SL', regime)
    else if (live.trail && hit(live.tps[0])) next = closePaper(next, live.id, live.tps[0], 'TARGET', regime)
    else if (!live.hitTp1 && hit(live.tps[0])) {
      next = realizePartial(next, live, orig * 0.4, live.tps[0], 'TP1', regime, { hitTp1: true, origQty: orig, sl: live.entry })
    } else if (live.hitTp1 && !live.hitTp2 && hit(live.tps[1])) {
      next = realizePartial(next, live, orig * 0.35, live.tps[1], 'TP2', regime, { hitTp2: true, origQty: orig })
    } else if (live.hitTp2 && hit(live.tps[2])) {
      next = closePaper(next, live.id, live.tps[2], 'TP3', regime)
    }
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
