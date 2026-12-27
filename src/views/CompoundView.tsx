import { useMemo, useState } from 'react'
import { Panel, Stat } from '../components/ui'
import { simulateCompound } from '../lib/compound'
import { fmtPrice, fmtUsd } from '../lib/format'
import { useApp } from '../state/AppState'

export function CompoundView() {
  const { settings, snapshots, lastBacktest } = useApp()
  const [riskPct, setRiskPct] = useState(settings.riskPerTradePct)
  const [leverage, setLeverage] = useState(Math.min(50, settings.maxLeverage))
  const [winRate, setWinRate] = useState(lastBacktest ? lastBacktest.winRate : 0.48)
  const [payoff, setPayoff] = useState(1.6)
  const price = snapshots.BTC?.lastPrice ?? 0
  const result = useMemo(
    () =>
      simulateCompound({
        start: 100,
        target: 10000,
        days: 30,
        winRate,
        payoff,
        riskPct,
        leverage,
        feeBps: settings.takerFeeBps,
        fundingDaily: Math.abs(snapshots.BTC?.funding?.lastFundingRate ?? 0) * 3,
        price: price || 1,
      }),
    [winRate, payoff, riskPct, leverage, settings.takerFeeBps, snapshots.BTC?.funding?.lastFundingRate, price],
  )

  return (
    <div className="space-y-3">
      <Panel title="$100 → $10,000 30-day explorer">
        <p className="text-sm text-muted">
          This is a risk laboratory. It shows the math required to compound $100 toward $10,000 in 30 days. It does not predict that the path is achievable.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">
            Risk per trade %
            <input className="mt-1 w-full" type="range" min={0.25} max={8} step={0.25} value={riskPct} onChange={(e) => setRiskPct(Number(e.target.value))} />
            <div className="font-mono text-slate-100">{riskPct}%</div>
          </label>
          <label className="text-xs text-muted">
            Adaptive leverage (max 50x)
            <input className="mt-1 w-full" type="range" min={1} max={50} step={1} value={leverage} onChange={(e) => setLeverage(Number(e.target.value))} />
            <div className="font-mono text-slate-100">{leverage}x</div>
          </label>
          <label className="text-xs text-muted">
            Assumed win rate
            <input className="mt-1 w-full" type="range" min={0.3} max={0.7} step={0.01} value={winRate} onChange={(e) => setWinRate(Number(e.target.value))} />
            <div className="font-mono text-slate-100">{(winRate * 100).toFixed(0)}%</div>
          </label>
          <label className="text-xs text-muted">
            Assumed payoff (R)
            <input className="mt-1 w-full" type="range" min={0.8} max={3} step={0.1} value={payoff} onChange={(e) => setPayoff(Number(e.target.value))} />
            <div className="font-mono text-slate-100">{payoff.toFixed(1)}R</div>
          </label>
        </div>
      </Panel>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="Required daily net" value={`${result.requiredDailyPct.toFixed(2)}%`} hint="To go 100 → 10,000 in 30 days" />
        <Stat label="BTC long liq" value={fmtPrice(result.liquidationExample.longLiq)} hint={`${leverage}x isolated approx.`} />
        <Stat label="BTC short liq" value={fmtPrice(result.liquidationExample.shortLiq)} />
        <Stat label="Live BTC" value={fmtPrice(price)} />
      </div>
      <Panel title="Simulated paths">
        <div className="space-y-3">
          {result.paths.map((p) => (
            <div key={p.name} className="rounded-xl border border-line bg-panel-2 p-3">
              <div className="flex justify-between text-sm">
                <span>{p.name}</span>
                <span className={p.ruined ? 'text-short' : 'text-gold'}>{p.ruined ? 'RUIN / HALT' : fmtUsd(p.endEquity)}</span>
              </div>
              <div className="mt-2 flex h-16 items-end gap-px">
                {p.points.map((pt) => (
                  <div
                    key={pt.day}
                    className="flex-1 rounded-t bg-gold/70"
                    style={{ height: `${Math.max(4, Math.min(100, (pt.equity / 10000) * 100))}%` }}
                    title={`Day ${pt.day}: ${pt.equity.toFixed(2)}`}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="Risk-of-ruin warnings">
        <ul className="list-disc space-y-1 pl-4 text-sm text-slate-300">
          {result.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </Panel>
    </div>
  )
}
