import { useEffect, useMemo, useState } from 'react'
import { fmtPct, fmtPrice, fmtUsd } from '../lib/format'
import { useApp } from '../state/AppState'
import { LiveMark, LivePnl } from './LivePrice'
import type { AssetId, BacktestResult, JournalEntry, TradeSignal } from '../types'

type Period = 'Day' | 'Week' | 'Month' | 'Year'
type DockTab = 'Positions' | 'Setups' | 'History' | 'Performance'
const PERIODS: Period[] = ['Day', 'Week', 'Month', 'Year']
const WINDOW: Record<Period, number> = {
  Day: 86400000,
  Week: 7 * 86400000,
  Month: 30 * 86400000,
  Year: 365 * 86400000,
}

export function PerformanceBlock({
  setups,
  onLoad,
  backtests,
}: {
  setups: { asset: AssetId; signal: TradeSignal | null }[]
  onLoad: (asset: AssetId) => void
  backtests: Partial<Record<AssetId, BacktestResult>>
}) {
  const { paperPositions, snapshots, closePaper, journal, settings, frozenSetups } = useApp()
  const [tab, setTab] = useState<DockTab>('Performance')
  const [period, setPeriod] = useState<Period>('Year')
  const closedPaper = journal.filter((e) => e.kind === 'paper' && e.status === 'closed' && typeof e.pnl === 'number')
  const [source, setSource] = useState<'paper' | 'backtest'>(closedPaper.length ? 'paper' : 'backtest')
  useEffect(() => {
    if (!closedPaper.length) setSource('backtest')
  }, [closedPaper.length])
  const paperStats = useMemo(() => statsFromPaper(closedPaper, period, settings.accountEquity), [closedPaper, period, settings.accountEquity])
  const backStats = useMemo(() => statsFromBacktest(backtests.BTC ?? backtests.GOLD ?? null, period, settings.accountEquity), [backtests, period, settings.accountEquity])
  const stats = source === 'paper' ? paperStats : backStats
  const setupCount = setups.filter((row) => row.signal).length

  return (
    <section className="flex h-full min-h-0 flex-col border-t border-[#1B232D] bg-[#0C1015]">
      <div className="flex h-7 shrink-0 items-center gap-1 border-b border-[#1B232D] px-2 text-[11px]">
        {(
          [
            ['Positions', paperPositions.length],
            ['Setups', setupCount],
            ['History', closedPaper.length],
            ['Performance', stats.trades],
          ] as const
        ).map(([id, count]) => (
          <button key={id} className={`h-7 px-2 ${tab === id ? 'text-[#5CE1E6]' : 'text-[#8593A3]'}`} onClick={() => setTab(id)}>
            {id} ({count})
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {tab === 'Positions' && (
          <table className="w-full text-left text-[11px]">
            <thead className="text-[#8593A3]">
              <tr className="h-7">
                <th className="px-2 font-normal">Symbol</th>
                <th className="font-normal">Side</th>
                <th className="font-normal">Entry</th>
                <th className="font-normal">Mark</th>
                <th className="font-normal">P&L</th>
                <th className="font-normal"></th>
              </tr>
            </thead>
            <tbody>
              {paperPositions.map((p) => {
                const mark = snapshots[p.asset]?.lastPrice ?? p.entry
                return (
                  <tr key={p.id} className="h-7 border-t border-[#1B232D]">
                    <td className="px-2">{p.symbol}</td>
                    <td>{p.direction}</td>
                    <td className="num">{fmtPrice(p.entry)}</td>
                    <td className="num"><LiveMark asset={p.asset} fallback={mark} /></td>
                    <td className="num"><LivePnl asset={p.asset} entry={p.entry} qty={p.qty} direction={p.direction} fallback={mark} /></td>
                    <td className="px-2">
                      <button className="text-[#5CE1E6]" onClick={() => void closePaper(p.id, 'Manual paper close')}>Close</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {tab === 'Positions' && !paperPositions.length ? <p className="px-2 py-2 text-[11px] text-[#8593A3]">No open paper positions.</p> : null}

        {tab === 'Setups' && (
          <table className="w-full text-left text-[11px]">
            <thead className="text-[#8593A3]">
              <tr className="h-7">
                <th className="px-2 font-normal">Symbol</th>
                <th className="font-normal">Side</th>
                <th className="font-normal">Strategy</th>
                <th className="font-normal">Entry</th>
                <th className="font-normal">SL</th>
                <th className="font-normal">TP1</th>
                <th className="font-normal"></th>
              </tr>
            </thead>
            <tbody>
              {setups.map(({ asset, signal }) =>
                signal ? (
                  <tr key={asset} className="h-7 border-t border-[#1B232D]">
                    <td className="px-2">{asset === 'GOLD' ? 'GOLD-XAU' : 'BTC-PERP'}</td>
                    <td>{signal.setupState === 'ACTIVE' ? signal.direction : `WATCH ${signal.watchSide}`}</td>
                    <td>{frozenSetups[asset]?.strategyName ?? signal.strategyName}</td>
                    <td className="num">{fmtPrice(frozenSetups[asset]?.entry ?? signal.entry)}</td>
                    <td className="num">{fmtPrice(frozenSetups[asset]?.sl ?? signal.stopLoss)}</td>
                    <td className="num">{fmtPrice((frozenSetups[asset]?.tps ?? signal.takeProfits)[0])}</td>
                    <td className="px-2">
                      <button className="text-[#5CE1E6]" onClick={() => onLoad(asset)}>Load</button>
                    </td>
                  </tr>
                ) : null,
              )}
            </tbody>
          </table>
        )}

        {tab === 'History' && (
          <table className="w-full text-left text-[11px]">
            <thead className="text-[#8593A3]">
              <tr className="h-7">
                <th className="px-2 font-normal">Symbol</th>
                <th className="font-normal">Side</th>
                <th className="font-normal">P&L</th>
                <th className="font-normal">R</th>
                <th className="font-normal">Result</th>
              </tr>
            </thead>
            <tbody>
              {closedPaper.slice(0, 24).map((e) => {
                const risk = Math.abs(e.entry - e.stopLoss) || 1
                const r = e.exit != null ? (e.direction === 'SHORT' ? e.entry - e.exit : e.exit - e.entry) / risk : 0
                const pct = e.entry && e.exit ? (((e.direction === 'SHORT' ? e.entry - e.exit : e.exit - e.entry) / e.entry) * 100) : 0
                return (
                  <tr key={e.id} className="h-7 border-t border-[#1B232D]">
                    <td className="px-2">{e.asset}</td>
                    <td>{e.direction}</td>
                    <td className={`num ${(e.pnl ?? 0) >= 0 ? 'text-[#2EBD85]' : 'text-[#F0525F]'}`}>{fmtUsd(e.pnl)} · {fmtPct(pct)}</td>
                    <td className="num">{r.toFixed(2)}R</td>
                    <td>{(e.pnl ?? 0) > 0 ? 'WIN' : 'LOSS'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {tab === 'History' && !closedPaper.length ? <p className="px-2 py-2 text-[11px] text-[#8593A3]">No closed paper trades yet.</p> : null}

        {tab === 'Performance' && (
          <div className="px-2 py-1">
            <div className="flex h-7 items-center gap-1">
              {PERIODS.map((p) => (
                <button key={p} className={`h-7 px-2 text-[11px] ${period === p ? 'text-white' : 'text-[#8593A3]'}`} onClick={() => setPeriod(p)}>
                  {p}
                </button>
              ))}
              <span className="mx-1 h-3 w-px bg-[#1B232D]" />
              <button className={`h-7 px-2 text-[11px] ${source === 'paper' ? 'text-white' : 'text-[#8593A3]'}`} onClick={() => setSource('paper')}>
                Paper ledger
              </button>
              <button className={`h-7 px-2 text-[11px] ${source === 'backtest' ? 'text-[#E5A83B]' : 'text-[#8593A3]'}`} onClick={() => setSource('backtest')}>
                Backtest
              </button>
            </div>
            <div className="text-[11px] text-[#E5A83B]">
              {source === 'backtest'
                ? `Backtest · ${(backtests.BTC ?? backtests.GOLD)?.trades.length ?? 0} trades · ${((backtests.BTC ?? backtests.GOLD)?.trades.length ?? 0) < 100 ? 'low sample' : 'measured historical candles'}`
                : 'Paper ledger · recorded closes only'}
            </div>
            <div className="num mt-1 grid grid-cols-4 gap-2 text-[12px]">
              <span>P&L {fmtUsd(stats.pnl)}</span>
              <span>{fmtPct(stats.pnlPct)}</span>
              <span>Win rate {stats.trades ? `${(stats.winRate * 100).toFixed(1)}%` : '—'}</span>
              <span>PF {stats.trades ? stats.profitFactor.toFixed(2) : '—'}</span>
            </div>
            <Spark values={stats.curve} />
          </div>
        )}
      </div>
    </section>
  )
}

function statsFromPaper(entries: JournalEntry[], period: Period, equity: number) {
  const since = Date.now() - WINDOW[period]
  const rows = entries.filter((e) => (e.closedAt ?? e.openedAt) >= since)
  return summarize(rows.map((e) => e.pnl ?? 0), equity)
}

function statsFromBacktest(result: BacktestResult | null, period: Period, equity: number) {
  if (!result) return summarize([], equity)
  const since = Date.now() - WINDOW[period]
  const rows = result.trades.filter((t) => t.exitTime >= since).map((t) => t.pnl)
  if (!rows.length && result.trades.length) return summarize(result.trades.map((t) => t.pnl), equity)
  return summarize(rows, equity)
}

function summarize(pnls: number[], equity: number) {
  const wins = pnls.filter((p) => p > 0)
  const losses = pnls.filter((p) => p <= 0)
  const pnl = pnls.reduce((s, p) => s + p, 0)
  const grossWin = wins.reduce((s, p) => s + p, 0)
  const grossLoss = Math.abs(losses.reduce((s, p) => s + p, 0))
  let run = equity
  const curve = [run, ...pnls.map((p) => (run += p))]
  return {
    pnl,
    pnlPct: equity ? (pnl / equity) * 100 : 0,
    winRate: pnls.length ? wins.length / pnls.length : 0,
    trades: pnls.length,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0,
    curve,
  }
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return <div className="mt-2 h-10 border border-[#1B232D]" />
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 280},${36 - ((v - min) / span) * 28}`).join(' ')
  return (
    <svg viewBox="0 0 280 40" className="mt-1 h-10 w-full">
      <polyline points={pts} fill="none" stroke="#5CE1E6" strokeWidth="1.5" />
    </svg>
  )
}
