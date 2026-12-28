import { useEffect, useMemo, useState } from 'react'
import { fmtPct, fmtPrice, fmtUsd } from '../lib/format'
import { useApp } from '../state/AppState'
import { LiveMark, LivePnl } from './LivePrice'
import type { AssetId, BacktestResult, JournalEntry, TradeSignal } from '../types'

type Period = 'Day' | 'Week' | 'Month' | 'Year'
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
  const [period, setPeriod] = useState<Period>('Year')
  const closedPaper = journal.filter((e) => e.kind === 'paper' && e.status === 'closed' && typeof e.pnl === 'number')
  const [source, setSource] = useState<'paper' | 'backtest'>(closedPaper.length ? 'paper' : 'backtest')
  useEffect(() => {
    if (!closedPaper.length) setSource('backtest')
  }, [closedPaper.length])
  const paperStats = useMemo(() => statsFromPaper(closedPaper, period, settings.accountEquity), [closedPaper, period, settings.accountEquity])
  const backStats = useMemo(() => {
    const result = backtests.BTC ?? backtests.GOLD ?? null
    return statsFromBacktest(result, period, settings.accountEquity)
  }, [backtests, period, settings.accountEquity])
  const stats = source === 'paper' ? paperStats : backStats

  return (
    <section className="h-full border-t border-white/8 bg-[#04060a] p-2 lg:overflow-auto">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[12px] font-semibold tracking-[0.16em] text-white uppercase">Trades, setups and P&L</h2>
        <div className="flex gap-1">
          <button className={`min-h-9 px-2 text-[11px] ${source === 'paper' ? 'bg-white/10 text-white' : 'text-muted'}`} onClick={() => setSource('paper')}>
            Paper ledger
          </button>
          <button className={`min-h-9 px-2 text-[11px] ${source === 'backtest' ? 'bg-white/10 text-gold' : 'text-muted'}`} onClick={() => setSource('backtest')}>
            Backtest
          </button>
        </div>
      </div>

      <div className="grid gap-2 lg:grid-cols-3">
        <div className="glass p-3">
          <div className="text-[10px] uppercase tracking-[0.14em] text-muted">Open trades</div>
          <div className="mt-2 space-y-2">
            {paperPositions.map((p) => {
              const mark = snapshots[p.asset]?.lastPrice ?? p.entry
              return (
                <div key={p.id} className="border border-white/8 p-2 text-[11px]">
                  <div className="flex justify-between">
                    <span>{p.symbol} {p.direction} · {p.style}</span>
                    <LivePnl asset={p.asset} entry={p.entry} qty={p.qty} direction={p.direction} fallback={mark} />
                  </div>
                  <div className="num mt-1 text-muted">
                    Entry {fmtPrice(p.entry)} · Mark <LiveMark asset={p.asset} fallback={mark} /> · SL {fmtPrice(p.stopLoss)} · {p.leverage}x
                  </div>
                  <div className="num text-muted">TP {p.takeProfits.map((tp) => fmtPrice(tp)).join(' / ')}</div>
                  <button className="mt-2 min-h-9 w-full border border-white/10 text-[11px]" onClick={() => void closePaper(p.id, 'Manual paper close')}>
                    Close
                  </button>
                </div>
              )
            })}
            {!paperPositions.length && <p className="text-[12px] text-muted">No open paper positions.</p>}
          </div>
          <div className="mt-3 text-[10px] uppercase tracking-[0.14em] text-muted">Open setups</div>
          <div className="mt-2 space-y-2">
            {setups.map(({ asset, signal }) =>
              signal ? (
                <div key={asset} className="border border-white/8 p-2 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span>{asset === 'GOLD' ? 'GOLD-XAU' : 'BTC-PERP'} · {signal.setupState === 'ACTIVE' ? signal.direction : `WATCH ${signal.watchSide}`}</span>
                    <span className="text-muted">{signal.strategyName}</span>
                  </div>
                  <div className="num mt-1 text-muted">
                    Entry {fmtPrice(frozenSetups[asset]?.entry ?? signal.entry)} · SL {fmtPrice(frozenSetups[asset]?.sl ?? signal.stopLoss)} · TP {(frozenSetups[asset]?.tps ?? signal.takeProfits).map((tp) => fmtPrice(tp)).join(' / ')}
                  </div>
                  <div className="mt-1 text-muted">
                    {backtests[asset]
                      ? backtests[asset]!.trades.length < 100
                        ? `Backtest · ${backtests[asset]!.trades.length} trades · low sample`
                        : `Backtest · ${backtests[asset]!.trades.length} trades · not a forecast`
                      : 'Measured win rate pending a real backtest'}
                  </div>
                  <button className="mt-2 min-h-9 w-full border border-white/10 text-[11px]" onClick={() => onLoad(asset)}>
                    Load levels on chart
                  </button>
                </div>
              ) : null,
            )}
          </div>
        </div>

        <div className="glass p-3 xl:col-span-1">
          <div className="text-[10px] uppercase tracking-[0.14em] text-muted">Previous trades</div>
          <div className="mt-2 max-h-64 overflow-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="text-muted">
                <tr>
                  <th className="py-1">Symbol</th>
                  <th>Side</th>
                  <th>P&L</th>
                  <th>R</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {closedPaper.slice(0, 12).map((e) => {
                  const risk = Math.abs(e.entry - e.stopLoss) || 1
                  const r = e.exit != null ? ((e.direction === 'SHORT' ? e.entry - e.exit : e.exit - e.entry) / risk) : 0
                  const pct = e.entry && e.exit ? (((e.direction === 'SHORT' ? e.entry - e.exit : e.exit - e.entry) / e.entry) * 100) : 0
                  return (
                    <tr key={e.id} className="border-t border-white/6">
                      <td className="py-1">{e.asset}</td>
                      <td>{e.direction}</td>
                      <td className={(e.pnl ?? 0) >= 0 ? 'text-long' : 'text-short'}>{fmtUsd(e.pnl)} · {fmtPct(pct)}</td>
                      <td className="num">{r.toFixed(2)}R</td>
                      <td>{(e.pnl ?? 0) > 0 ? 'WIN' : 'LOSS'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!closedPaper.length && <p className="mt-2 text-[12px] text-muted">No closed paper trades yet. History fills from the IndexedDB ledger after a close.</p>}
          </div>
        </div>

        <div className="glass p-3">
          <div className="flex gap-1">
            {PERIODS.map((p) => (
              <button key={p} className={`min-h-9 flex-1 text-[11px] ${period === p ? 'bg-white/10 text-white' : 'text-muted'}`} onClick={() => setPeriod(p)}>
                {p}
              </button>
            ))}
          </div>
          <div className="mt-2 text-[11px] text-[#E5A83B]">{source === 'backtest' ? `Backtest · ${(backtests.BTC ?? backtests.GOLD)?.trades.length ?? 0} trades · ${((backtests.BTC ?? backtests.GOLD)?.trades.length ?? 0) < 100 ? 'low sample' : 'measured historical candles'}` : 'Paper ledger · recorded closes only'}</div>
          {source === 'backtest' && (backtests.BTC ?? backtests.GOLD)?.strategyName ? (
            <div className="mt-1 text-[11px] text-muted">{(backtests.BTC ?? backtests.GOLD)?.strategyName}</div>
          ) : null}
          <div className="num mt-2 grid grid-cols-2 gap-2 text-[12px]">
            <span>P&L {fmtUsd(stats.pnl)}</span>
            <span>{fmtPct(stats.pnlPct)}</span>
            <span>Win rate {stats.trades ? `${(stats.winRate * 100).toFixed(1)}%` : '—'}</span>
            <span>Trades {stats.trades}</span>
            <span className="col-span-2">Profit factor {stats.trades ? stats.profitFactor.toFixed(2) : '—'}</span>
          </div>
          <Spark values={stats.curve} />
          {!stats.trades && <p className="mt-2 text-[11px] text-muted">No measured trades in this window. Switch to Backtest Verified after a historical run, or close a paper trade.</p>}
        </div>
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
  if (values.length < 2) return <div className="mt-3 h-16 border border-white/8" />
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 280},${56 - ((v - min) / span) * 48}`).join(' ')
  return (
    <svg viewBox="0 0 280 64" className="mt-3 h-16 w-full">
      <polyline points={pts} fill="none" stroke="#00F0FF" strokeWidth="2" />
    </svg>
  )
}
