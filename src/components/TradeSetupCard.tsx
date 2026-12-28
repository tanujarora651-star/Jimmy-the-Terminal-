import { Btn, Panel, Pill } from './ui'
import { clsChange, fmtPct, fmtPrice, fmtUsd } from '../lib/format'
import { positionSize } from '../lib/risk'
import { directionLabel, pctFrom, rewardPct, riskPct, rMultiple, TP_R, TP_SPLIT } from '../lib/setupMath'
import { useApp } from '../state/AppState'

export function TradeSetupCard({ compact = false }: { compact?: boolean }) {
  const { signal, snapshots, asset, paperCash, settings, openPaperFromSignal, paperPositions } = useApp()
  const snap = snapshots[asset]
  if (!signal) {
    return <Panel title="Trade setup">Waiting for live market structure before a setup can be scored.</Panel>
  }

  const live = snap?.lastPrice ?? signal.lastPrice
  const wait = signal.direction === 'NO-TRADE'
  const tone = signal.direction === 'LONG' ? 'long' : signal.direction === 'SHORT' ? 'short' : 'gold'
  const qty = wait ? 0 : positionSize(paperCash, settings.riskPerTradePct, signal.entry, signal.stopLoss, settings.maxLeverage)
  const riskUsd = qty * Math.abs(signal.entry - signal.stopLoss)
  const alreadyOpen = paperPositions.some((p) => p.asset === signal.asset)

  return (
    <Panel
      title={`${signal.asset} setup`}
      action={<Pill tone={tone}>{directionLabel(signal.direction)}</Pill>}
      className="border-gold/20"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[11px] uppercase tracking-[0.16em] text-muted">
            {signal.symbol} · {signal.timeframe.toUpperCase()} · {signal.style}
          </div>
          <div className="num mt-1 font-mono text-2xl font-semibold text-slate-50">{fmtPrice(live)}</div>
          <div className={`num text-xs ${clsChange(snap?.ticker?.priceChangePercent ?? 0)}`}>
            {fmtPct(snap?.ticker?.priceChangePercent)} 24h
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 text-right">
          <div>
            <div className="text-[10px] uppercase tracking-[0.14em] text-muted">Net R:R</div>
            <div className="num font-mono text-lg text-gold">{wait ? '—' : `${signal.netRR.toFixed(2)}R`}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-[0.14em] text-muted">Confidence</div>
            <div className="num font-mono text-lg">{signal.confidence}/100</div>
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        {wait ? (
          <div className="rounded-xl border border-line/80 bg-panel-2 px-3 py-3 text-sm text-muted">
            No entry or exit levels while consensus is WAIT. Agents have not cleared a live setup.
          </div>
        ) : (
          <>
            <LadderRow
              label="Entry"
              price={signal.entry}
              meta={`${fmtPrice(signal.entryZone[0])} – ${fmtPrice(signal.entryZone[1])} · ${fmtPct(pctFrom(signal.entry, live))} from last`}
              tone="gold"
            />
            <LadderRow
              label="Stop loss"
              price={signal.stopLoss}
              meta={`${riskPct(signal).toFixed(2)}% risk · invalidation ${fmtPrice(signal.stopLoss)}`}
              tone="short"
            />
            {signal.takeProfits.map((tp, i) => (
              <LadderRow
                key={`tp-${i}`}
                label={`TP${i + 1}`}
                price={tp}
                meta={`${rewardPct(signal, tp).toFixed(2)}% · ${rMultiple(signal, tp).toFixed(1)}R · exit ${Math.round(TP_SPLIT[i] * 100)}%`}
                tone="long"
              />
            ))}
          </>
        )}
      </div>

      {!compact && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <div className="text-[10px] uppercase tracking-[0.14em] text-muted">Entry confirmation</div>
            <p className="mt-1 text-sm text-slate-300">{signal.confirmation[0]}</p>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-[0.14em] text-muted">Invalidation</div>
            <p className="mt-1 text-sm text-slate-300">{signal.invalidation[0]}</p>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-[0.14em] text-muted">Liquidity target</div>
            <p className="num mt-1 font-mono text-sm">{signal.liquidityTargets[0] ? fmtPrice(signal.liquidityTargets[0]) : 'No mapped pool beyond entry'}</p>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-[0.14em] text-muted">Position size</div>
            <p className="num mt-1 font-mono text-sm">
              {wait ? '—' : `${qty.toFixed(4)} · risk ${fmtUsd(riskUsd)} · TP2 ${fmtUsd(riskUsd * (signal.netRR || TP_R[1]))}`}
            </p>
          </div>
        </div>
      )}

      <p className="mt-3 text-xs leading-5 text-muted">{signal.consensusNote}</p>
      <Btn
        className="mt-4 w-full border-gold/40 bg-gold/10 text-gold"
        disabled={wait || alreadyOpen}
        onClick={() => void openPaperFromSignal()}
      >
        {alreadyOpen ? 'Paper trade already open' : 'Execute Paper Trade'}
      </Btn>
    </Panel>
  )
}

function LadderRow({
  label,
  price,
  meta,
  tone,
}: {
  label: string
  price: number
  meta: string
  tone: 'gold' | 'short' | 'long'
}) {
  const color = tone === 'gold' ? 'text-gold' : tone === 'short' ? 'text-short' : 'text-long'
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-line/80 bg-panel-2 px-3 py-2.5">
      <div className="min-w-0">
        <div className={`text-[11px] font-semibold tracking-[0.14em] uppercase ${color}`}>{label}</div>
        <div className="break-words text-[11px] leading-4 text-muted">{meta}</div>
      </div>
      <div className="num shrink-0 font-mono text-sm text-slate-50">{fmtPrice(price)}</div>
    </div>
  )
}
