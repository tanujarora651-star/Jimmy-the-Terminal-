import { useState } from 'react'
import { OpenPaperTrades } from '../components/OpenPaperTrades'
import { Btn, Panel, Pill, Stat } from '../components/ui'
import { fetchHistoricalKlines, SYMBOLS } from '../lib/market'
import { runBacktest } from '../lib/backtest'
import { fmtUsd } from '../lib/format'
import { useApp } from '../state/AppState'
import type { BacktestTrade, BotStyle, Timeframe } from '../types'

function equityCurve(trades: BacktestTrade[], start: number): number[] {
  const out = [start]
  let equity = start
  for (const trade of trades) {
    equity += trade.pnl
    out.push(equity)
  }
  return out
}

function EquitySpark({ values }: { values: number[] }) {
  if (values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 320},${80 - ((v - min) / span) * 70}`).join(' ')
  return (
    <svg viewBox="0 0 320 88" className="mt-3 h-24 w-full">
      <polyline points={pts} fill="none" stroke="#00F0FF" strokeWidth="2" />
    </svg>
  )
}

export function BotsView() {
  const {
    asset,
    kind,
    style,
    setStyle,
    settings,
    lastBacktest,
    setLastBacktest,
    botRunning,
    setBotRunning,
    snapshots,
  } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tf: Timeframe = style === 'scalp' ? '5m' : style === 'intraday' ? '15m' : '4h'

  const run = async () => {
    setBusy(true)
    setError('')
    try {
      const symbol = kind === 'perp' ? SYMBOLS[asset].perp : SYMBOLS[asset].spot
      const hist = await fetchHistoricalKlines(symbol, tf, kind, 800, asset)
      const result = runBacktest({
        candles: hist.candles,
        asset,
        style,
        timeframe: tf,
        settings,
        source: `${hist.host} ${symbol} ${tf}`,
        fundingRate: snapshots[asset]?.funding?.lastFundingRate ?? 0,
      })
      setLastBacktest(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <Panel title="Strategy bots">
        <div className="flex flex-wrap gap-2">
          {(['scalp', 'intraday', 'swing'] as BotStyle[]).map((s) => (
            <Btn key={s} className={style === s ? 'border-gold text-gold' : ''} onClick={() => setStyle(s)}>
              {s}
            </Btn>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">
          Working sample uses live Binance historical klines for {SYMBOLS[asset][kind === 'perp' ? 'perp' : 'spot']} on {tf}. Fees, slippage, funding, and liquidation are modeled.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Btn onClick={() => void run()} disabled={busy}>
            {busy ? 'Running backtest…' : 'Run historical backtest'}
          </Btn>
          <Btn
            className={botRunning ? 'border-short text-short' : 'border-long text-long'}
            disabled={!lastBacktest?.passed}
            onClick={() => setBotRunning(!botRunning)}
          >
            {botRunning ? 'Pause paper bot' : 'Start paper bot'}
          </Btn>
          <Btn onClick={() => setBotRunning(false)}>Reset bot flag</Btn>
        </div>
        {!lastBacktest && (
          <p className="mt-3 text-sm text-slate-200">No backtest yet. Run one on live Binance history to unlock the paper bot and draw the equity curve.</p>
        )}
        {!lastBacktest?.passed && lastBacktest && <p className="mt-2 text-xs text-gold">Validation gate: paper bot stays locked until a real backtest passes fee-aware criteria.</p>}
        {error ? <p className="mt-2 text-sm text-short">{error}</p> : null}
      </Panel>

      {lastBacktest && (
        <Panel title="Backtest result" action={<Pill tone={lastBacktest.passed ? 'long' : 'short'}>{lastBacktest.passed ? 'GATE PASS' : 'GATE FAIL'}</Pill>}>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Stat label="Trades" value={String(lastBacktest.trades.length)} hint={`${lastBacktest.bars} bars · ${lastBacktest.source}`} />
            <Stat label="Win rate" value={`${(lastBacktest.winRate * 100).toFixed(2)}%`} hint="Sample statistic, not a forecast" />
            <Stat label="Expectancy" value={fmtUsd(lastBacktest.expectancy)} />
            <Stat label="Profit factor" value={lastBacktest.profitFactor.toFixed(2)} />
            <Stat label="Net P&L" value={fmtUsd(lastBacktest.netPnl)} />
            <Stat label="Max DD" value={`${lastBacktest.maxDrawdownPct.toFixed(2)}%`} />
            <Stat label="Fees / funding" value={`${fmtUsd(lastBacktest.feesPaid)} / ${fmtUsd(lastBacktest.fundingPaid)}`} />
            <Stat label="Liquidations" value={String(lastBacktest.liquidations)} />
          </div>
          <EquitySpark values={equityCurve(lastBacktest.trades, settings.accountEquity)} />
          <ul className="mt-3 list-disc pl-4 text-xs text-muted">
            {lastBacktest.gateNotes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Panel>
      )}

      <OpenPaperTrades />
    </div>
  )
}
