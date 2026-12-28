import { fmtPrice, fmtQty } from '../lib/format'
import { useApp } from '../state/AppState'

export function BookTape() {
  const { snapshots, asset } = useApp()
  const snap = snapshots[asset]
  const bids = snap?.book?.bids.slice(0, 8) ?? []
  const asks = snap?.book?.asks.slice(0, 8) ?? []
  const trades = snap?.trades.slice(0, 12) ?? []
  const cvd = trades.reduce((s, t) => s + (t.isBuyerMaker ? -t.qty : t.qty), 0)
  return (
    <div className="flex h-full min-h-0 flex-col border-l border-[#1B232D] bg-[#0C1015] text-[11px]">
      <div className="flex h-7 items-center justify-between border-b border-[#1B232D] px-2 text-[#8593A3]">
        <span>Book</span>
        <span className="num text-[#5CE1E6]">CVD {cvd.toFixed(3)}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {asks.slice().reverse().map((l) => (
          <div key={`a-${l.price}`} className="num flex h-7 items-center justify-between px-2 text-[#F0525F]">
            <span>{fmtPrice(l.price)}</span>
            <span>{fmtQty(l.qty, 3)}</span>
          </div>
        ))}
        <div className="num flex h-7 items-center justify-between border-y border-[#1B232D] px-2 text-[#E8EDF2]">
          <span>Last</span>
          <span>{fmtPrice(snap?.lastPrice)}</span>
        </div>
        {bids.map((l) => (
          <div key={`b-${l.price}`} className="num flex h-7 items-center justify-between px-2 text-[#2EBD85]">
            <span>{fmtPrice(l.price)}</span>
            <span>{fmtQty(l.qty, 3)}</span>
          </div>
        ))}
      </div>
      <div className="border-t border-[#1B232D]">
        <div className="h-7 px-2 leading-7 text-[#8593A3]">Tape</div>
        {trades.map((t) => (
          <div key={`${t.id}-${t.time}`} className={`num flex h-7 items-center justify-between px-2 ${t.isBuyerMaker ? 'text-[#F0525F]' : 'text-[#2EBD85]'}`}>
            <span>{fmtPrice(t.price)}</span>
            <span>{fmtQty(t.qty, 3)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
