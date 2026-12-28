import { Btn, Panel, Pill } from './ui'
import { fmtPrice, fmtUsd } from '../lib/format'
import { progressToTarget } from '../lib/setupMath'
import { useApp } from '../state/AppState'

export function OpenPaperTrades() {
  const { paperPositions, snapshots, closePaper, paperCash } = useApp()
  return (
    <Panel title="Open paper trades" action={<span className="num font-mono text-xs text-muted">{fmtUsd(paperCash)}</span>}>
      <div className="space-y-2">
        {paperPositions.map((p) => {
          const px = snapshots[p.asset]?.lastPrice ?? p.entry
          const upnl = p.direction === 'LONG' ? (px - p.entry) * p.qty : (p.entry - px) * p.qty
          const toSl = progressToTarget(p.direction === 'LONG' ? 'SHORT' : 'LONG', p.entry, p.stopLoss, px)
          const toTp = progressToTarget(p.direction, p.entry, p.takeProfits[2], px)
          return (
            <div key={p.id} className="rounded-xl border border-line/80 bg-panel-2 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{p.symbol}</span>
                  <Pill tone={p.direction === 'LONG' ? 'long' : 'short'}>{p.direction}</Pill>
                </div>
                <span className={`num font-mono text-sm ${upnl >= 0 ? 'text-long' : 'text-short'}`}>{fmtUsd(upnl)}</span>
              </div>
              <div className="num mt-2 grid grid-cols-2 gap-1 font-mono text-[11px] text-muted sm:grid-cols-4">
                <span>Entry {fmtPrice(p.entry)}</span>
                <span>SL {fmtPrice(p.stopLoss)}</span>
                <span>TP1 {fmtPrice(p.takeProfits[0])}</span>
                <span>Last {fmtPrice(px)}</span>
              </div>
              <div className="mt-2 space-y-1">
                <Meter label="Toward SL" value={toSl} tone="short" />
                <Meter label="Toward TP3" value={toTp} tone="long" />
              </div>
              <Btn className="mt-3 w-full" onClick={() => void closePaper(p.id, 'Manual paper close')}>
                Close paper
              </Btn>
            </div>
          )
        })}
        {!paperPositions.length && <div className="text-sm text-muted">No open paper positions. Execute a setup to track live unrealized P&L.</div>}
      </div>
    </Panel>
  )
}

function Meter({ label, value, tone }: { label: string; value: number; tone: 'long' | 'short' }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-[10px] uppercase tracking-[0.12em] text-muted">
        <span>{label}</span>
        <span className="num">{value.toFixed(0)}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-bg">
        <div className={`h-full ${tone === 'long' ? 'bg-long' : 'bg-short'}`} style={{ width: `${value}%` }} />
      </div>
    </div>
  )
}
