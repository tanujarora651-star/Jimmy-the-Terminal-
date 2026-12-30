import { useMemo } from 'react'
import type { OrderBook } from '../types'
import { fmtPrice, fmtQty } from '../lib/format'

export function DepthChart({ book }: { book: OrderBook | null }) {
  const model = useMemo(() => {
    if (!book) return null
    const bids = [...book.bids].slice(0, 40)
    const asks = [...book.asks].slice(0, 40)
    let bidCum = 0
    let askCum = 0
    const bidPts = bids.map((l) => {
      bidCum += l.qty
      return { price: l.price, cum: bidCum }
    })
    const askPts = asks.map((l) => {
      askCum += l.qty
      return { price: l.price, cum: askCum }
    })
    const maxCum = Math.max(bidCum, askCum, 1)
    const minP = bidPts[bidPts.length - 1]?.price ?? 0
    const maxP = askPts[askPts.length - 1]?.price ?? 1
    return { bidPts, askPts, maxCum, minP, maxP }
  }, [book])

  if (!model) return <div className="text-sm text-muted">Order book unavailable.</div>
  const w = 640
  const h = 220
  const x = (price: number) => ((price - model.minP) / Math.max(1e-9, model.maxP - model.minP)) * w
  const y = (cum: number) => h - (cum / model.maxCum) * (h - 8)
  const bidPath = model.bidPts.map((p, i) => `${i ? 'L' : 'M'} ${x(p.price)} ${y(p.cum)}`).join(' ')
  const askPath = model.askPts.map((p, i) => `${i ? 'L' : 'M'} ${x(p.price)} ${y(p.cum)}`).join(' ')

  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-56 w-full">
      <defs>
        <linearGradient id="bidFill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="rgba(52,211,153,0.55)" />
          <stop offset="100%" stopColor="rgba(52,211,153,0.04)" />
        </linearGradient>
        <linearGradient id="askFill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="rgba(251,113,133,0.55)" />
          <stop offset="100%" stopColor="rgba(251,113,133,0.04)" />
        </linearGradient>
      </defs>
      <path d={`${bidPath} L ${x(model.bidPts[model.bidPts.length - 1]?.price ?? 0)} ${h} L ${x(model.bidPts[0]?.price ?? 0)} ${h} Z`} fill="url(#bidFill)" />
      <path d={`${askPath} L ${x(model.askPts[model.askPts.length - 1]?.price ?? 0)} ${h} L ${x(model.askPts[0]?.price ?? 0)} ${h} Z`} fill="url(#askFill)" />
      <path d={bidPath} fill="none" stroke="#34d399" strokeWidth="2" />
      <path d={askPath} fill="none" stroke="#fb7185" strokeWidth="2" />
    </svg>
  )
}

export function LiquidityHeatmap({ book }: { book: OrderBook | null }) {
  if (!book) return <div className="text-sm text-muted">No depth to map.</div>
  const rows = [
    ...book.asks.slice(0, 18).reverse().map((l) => ({ ...l, side: 'ask' as const })),
    ...book.bids.slice(0, 18).map((l) => ({ ...l, side: 'bid' as const })),
  ]
  const maxQty = Math.max(...rows.map((r) => r.qty), 1)
  return (
    <div className="space-y-1">
      {rows.map((r) => (
        <div key={`${r.side}-${r.price}`} className="grid grid-cols-[72px_1fr_64px] items-center gap-2 text-xs">
          <span className={`font-mono ${r.side === 'bid' ? 'text-long' : 'text-short'}`}>{fmtPrice(r.price)}</span>
          <div className="h-3 overflow-hidden rounded bg-panel-2">
            <div
              className={`h-full ${r.side === 'bid' ? 'bg-long/70' : 'bg-short/70'}`}
              style={{ width: `${Math.max(4, (r.qty / maxQty) * 100)}%` }}
            />
          </div>
          <span className="text-right font-mono text-muted">{fmtQty(r.qty, 3)}</span>
        </div>
      ))}
    </div>
  )
}
