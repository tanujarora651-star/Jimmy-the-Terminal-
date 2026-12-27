import { useState } from 'react'
import { Btn, Panel, Pill, Stat } from '../components/ui'
import { fetchHistoricalKlines, SYMBOLS } from '../lib/market'
import { runBacktest } from '../lib/backtest'
import { fmtPrice, fmtUsd } from '../lib/format'
import { useApp } from '../state/AppState'
import type { BotStyle, Timeframe } from '../types'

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
    paperPositions,
    paperCash,
    closePaper,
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
      const hist = await fetchHistoricalKlines(symbol, tf, kind, 800)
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
        {!lastBacktest?.passed && <p className="mt-2 text-xs text-gold">Validation gate: paper bot stays locked until a real backtest passes fee-aware criteria.</p>}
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
          <ul className="mt-3 list-disc pl-4 text-xs text-muted">
            {lastBacktest.gateNotes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel title="Paper book">
        <Stat label="Paper cash" value={fmtUsd(paperCash)} hint="Starts from Settings equity; live trading remains off by default" />
        <div className="mt-3 space-y-2">
          {paperPositions.map((p) => {
            const px = snapshots[p.asset]?.lastPrice ?? p.entry
            const upnl = p.direction === 'LONG' ? (px - p.entry) * p.qty : (p.entry - px) * p.qty
            return (
              <div key={p.id} className="rounded-xl border border-line bg-panel-2 p-3 text-sm">
                <div className="flex justify-between">
                  <span>
                    {p.symbol} {p.direction}
                  </span>
                  <span className={upnl >= 0 ? 'text-long' : 'text-short'}>{fmtUsd(upnl)}</span>
                </div>
                <div className="mt-1 font-mono text-xs text-muted">
                  qty {p.qty.toFixed(4)} @ {fmtPrice(p.entry)} · SL {fmtPrice(p.stopLoss)} · {p.leverage}x
                </div>
                <Btn className="mt-2" onClick={() => void closePaper(p.id, 'Manual paper close')}>
                  Close paper
                </Btn>
              </div>
            )
          })}
          {!paperPositions.length && <div className="text-sm text-muted">No open paper positions.</div>}
        </div>
      </Panel>
    </div>
  )
}
