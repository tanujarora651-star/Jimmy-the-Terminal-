import { DepthChart, LiquidityHeatmap } from '../components/DepthViews'
import { Panel, Stat } from '../components/ui'
import { overlayBundle } from '../lib/agents'
import { bookLiquidity } from '../lib/structure'
import { fmtPrice, fmtQty } from '../lib/format'
import { useApp } from '../state/AppState'

export function LiquidityView() {
  const { snapshots, asset, timeframe } = useApp()
  const snap = snapshots[asset]
  const candles = snap?.candles[timeframe] ?? []
  const overlays = overlayBundle(candles)
  const book = bookLiquidity(snap?.book ?? null, snap?.lastPrice ?? 0)

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="Imbalance" value={`${(book.imbalance * 100).toFixed(2)}%`} hint="Positive = more resting bids" />
        <Stat label="Bid volume" value={fmtQty(book.bidVol, 3)} />
        <Stat label="Ask volume" value={fmtQty(book.askVol, 3)} />
        <Stat label="Open interest" value={fmtQty(snap?.openInterest, 2)} />
      </div>
      <Panel title="Order book depth">
        <DepthChart book={snap?.book ?? null} />
      </Panel>
      <Panel title="Liquidity heatmap">
        <LiquidityHeatmap book={snap?.book ?? null} />
      </Panel>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Walls & sweeps">
          <ul className="space-y-1 text-sm">
            {[...book.bidWalls, ...book.askWalls, ...overlays.sweeps].map((l, i) => (
              <li key={`${l.kind}-${i}`} className="rounded-lg border border-line bg-panel-2 px-2 py-1">
                <span className="text-gold">{l.kind}</span> {fmtPrice(l.price)} — {l.note}
              </li>
            ))}
            {!book.bidWalls.length && !book.askWalls.length && !overlays.sweeps.length && <li className="text-muted">No standout walls or sweeps on this snapshot.</li>}
          </ul>
        </Panel>
        <Panel title="EQH / EQL and pools">
          <ul className="space-y-1 text-sm">
            {[...overlays.equals, ...overlays.pools].map((l, i) => (
              <li key={`${l.kind}-${i}`} className="rounded-lg border border-line bg-panel-2 px-2 py-1">
                <span className="text-info">{l.kind}</span> {fmtPrice(l.price)} — {l.note}
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  )
}
