import { fmtPct, fmtPrice, fmtUsd } from '../lib/format'
import { positionSize } from '../lib/risk'
import { directionLabel, pctFrom, rewardPct, riskPct, rMultiple, TP_SPLIT } from '../lib/setupMath'
import { useApp } from '../state/AppState'

export function TradeSetupCard() {
  const { signal, snapshots, asset, paperCash, settings, openPaperFromSignal, paperPositions } = useApp()
  const snap = snapshots[asset]
  if (!signal) {
    return <div className="border border-white/8 bg-[#10131a] p-4 text-sm text-muted">Waiting for live market structure.</div>
  }

  const live = snap?.lastPrice ?? signal.lastPrice
  const wait = signal.direction === 'NO-TRADE'
  const long = signal.direction === 'LONG'
  const qty = wait ? 0 : positionSize(paperCash, settings.riskPerTradePct, signal.entry, signal.stopLoss, settings.maxLeverage)
  const riskUsd = qty * Math.abs(signal.entry - signal.stopLoss)
  const tp2Usd = qty * Math.abs(signal.takeProfits[1] - signal.entry)
  const alreadyOpen = paperPositions.some((p) => p.asset === signal.asset)
  const unit = signal.asset === 'GOLD' ? 'PAXG' : 'BTC'

  return (
    <div className="flex h-full flex-col border-white/8 bg-[#10131a] lg:border-l">
      <div className="flex items-start justify-between gap-3 border-b border-white/8 px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-1 text-[11px] font-bold tracking-[0.14em] ${
                wait ? 'bg-gold/15 text-gold' : long ? 'bg-long/15 text-long shadow-[0_0_18px_rgba(16,185,129,0.25)]' : 'bg-short/15 text-short shadow-[0_0_18px_rgba(244,63,94,0.25)]'
              }`}
            >
              {directionLabel(signal.direction)}
            </span>
            <span className="text-sm font-semibold text-white">{signal.asset}</span>
            <span className="text-[11px] text-muted">{signal.timeframe.toUpperCase()}</span>
          </div>
          <div className="mt-2 text-[11px] text-muted">{signal.symbol}</div>
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase tracking-[0.14em] text-muted">R:R</div>
          <div className="num font-mono text-lg text-white">{wait ? '—' : `${signal.netRR.toFixed(2)}R`}</div>
          <div className="text-[10px] uppercase tracking-[0.14em] text-muted">Confidence</div>
          <div className="num font-mono text-sm text-white">{signal.confidence}%</div>
        </div>
      </div>

      {!wait && <RewardBar signal={signal} />}

      <div className="flex-1 space-y-0 px-0 py-1">
        {wait ? (
          <p className="px-4 py-4 text-sm text-muted">WAIT — agents have not cleared a live entry.</p>
        ) : (
          <>
            <Ladder label="ENTRY" price={signal.entry} meta={`${fmtPct(pctFrom(signal.entry, live))} from last`} accent="#f8fafc" />
            <Ladder label="STOP LOSS" price={signal.stopLoss} meta={`${riskPct(signal).toFixed(2)}% risk`} accent="#f43f5e" priceClass="text-short" />
            {signal.takeProfits.map((tp, i) => (
              <Ladder
                key={tp}
                label={`TP ${i + 1}`}
                price={tp}
                meta={`+${rewardPct(signal, tp).toFixed(2)}% · ${rMultiple(signal, tp).toFixed(1)}R · ${Math.round(TP_SPLIT[i] * 100)}%`}
                accent="#10b981"
                priceClass="text-long"
              />
            ))}
          </>
        )}
      </div>

      <div className="mt-auto border-t border-white/8 px-4 py-3">
        <div className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-1 text-[11px]">
          <span className="text-muted">Trigger</span>
          <span className="truncate text-slate-200">{signal.confirmation[0]}</span>
          <span className="text-muted">Invalidation</span>
          <span className="truncate text-slate-200">{signal.invalidation[0]}</span>
        </div>
        <div className="num mt-3 font-mono text-[11px] text-muted">
          {wait ? 'No size while waiting' : `Risk ${fmtUsd(riskUsd)} · Size ${qty.toFixed(4)} ${unit} · Est. TP2 +${fmtUsd(tp2Usd)}`}
        </div>
        <button
          disabled={wait || alreadyOpen}
          onClick={() => void openPaperFromSignal()}
          className={`mt-3 flex min-h-12 w-full items-center justify-center text-sm font-bold tracking-wide text-white disabled:opacity-40 ${
            wait ? 'bg-white/10' : long ? 'bg-long' : 'bg-short'
          }`}
        >
          {alreadyOpen ? 'Paper trade already open' : long ? 'Execute Long Paper Trade' : wait ? 'Waiting for setup' : 'Execute Short Paper Trade'}
        </button>
      </div>
    </div>
  )
}

function Ladder({
  label,
  price,
  meta,
  accent,
  priceClass = 'text-white',
}: {
  label: string
  price: number
  meta: string
  accent: string
  priceClass?: string
}) {
  return (
    <div className="grid grid-cols-[4px_1fr_auto] items-center gap-3 border-b border-white/6 px-4 py-2.5">
      <span className="h-8 w-1" style={{ background: accent }} />
      <div className="min-w-0">
        <div className="text-[10px] font-semibold tracking-[0.14em] text-muted">{label}</div>
        <div className="whitespace-nowrap text-[11px] text-muted">{meta}</div>
      </div>
      <div className={`num text-right font-mono text-base font-semibold ${priceClass}`}>{fmtPrice(price)}</div>
    </div>
  )
}

function RewardBar({ signal }: { signal: { direction: string; entry: number; stopLoss: number; takeProfits: [number, number, number] } }) {
  const points = [signal.stopLoss, signal.entry, ...signal.takeProfits]
  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min || 1
  const x = (price: number) => ((price - min) / span) * 100
  return (
    <div className="px-4 pt-5 pb-3">
      <div className="relative h-2 bg-white/6">
        <div
          className="absolute top-0 h-2 bg-short/70"
          style={{ left: `${Math.min(x(signal.entry), x(signal.stopLoss))}%`, width: `${Math.abs(x(signal.entry) - x(signal.stopLoss))}%` }}
        />
        <div
          className="absolute top-0 h-2 bg-long/70"
          style={{ left: `${Math.min(x(signal.entry), x(signal.takeProfits[2]))}%`, width: `${Math.abs(x(signal.takeProfits[2]) - x(signal.entry))}%` }}
        />
      </div>
      <div className="mt-2 flex justify-between text-[9px] tracking-[0.12em] text-muted">
        <span>SL</span>
        <span>ENTRY</span>
        <span>TP1</span>
        <span>TP2</span>
        <span>TP3</span>
      </div>
    </div>
  )
}
