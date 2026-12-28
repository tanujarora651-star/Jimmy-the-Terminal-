import { fmtPct, fmtPrice, fmtUsd } from '../lib/format'
import { positionSize } from '../lib/risk'
import { directionLabel, pctFrom, rewardPct, riskPct, rMultiple, TP_SPLIT } from '../lib/setupMath'
import { useApp } from '../state/AppState'
import type { AgentVote } from '../types'

const COUNCIL: { id: string; label: string }[] = [
  { id: 'smc', label: 'Structure' },
  { id: 'liquidity', label: 'Liquidity' },
  { id: 'quant', label: 'Flow' },
  { id: 'news', label: 'Macro' },
  { id: 'critic', label: 'Risk' },
]

export function TradeSetupCard() {
  const { signal, snapshots, asset, paperCash, settings, openPaperFromSignal, paperPositions } = useApp()
  const snap = snapshots[asset]
  if (!signal) {
    return <div className="glass p-4 text-sm text-muted">Waiting for live market structure.</div>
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
    <div className="glass flex h-full flex-col lg:rounded-none lg:border-y-0 lg:border-r-0">
      <div className="flex items-start justify-between gap-3 border-b border-white/8 px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-1 text-[11px] font-bold tracking-[0.16em] ${
                wait ? 'bg-gold/15 text-gold' : long ? 'bg-long/15 text-long shadow-[0_0_18px_rgba(52,211,153,0.35)]' : 'bg-short/15 text-short shadow-[0_0_18px_rgba(251,113,133,0.35)]'
              }`}
            >
              {directionLabel(signal.direction)}
            </span>
            <span className="text-sm font-semibold text-white">{signal.asset}</span>
            <span className="text-[11px] text-muted">{signal.timeframe.toUpperCase()}</span>
          </div>
          <div className="mt-2 text-[11px] tracking-[0.12em] text-muted">{signal.symbol}</div>
        </div>
        <ConfidenceArc score={signal.confidence} />
      </div>

      <div className="flex items-center justify-between px-4 pt-3">
        <div>
          <div className="text-[10px] uppercase tracking-[0.16em] text-muted">Net R:R</div>
          <div className="num text-lg text-white">{wait ? '—' : `${signal.netRR.toFixed(2)}R`}</div>
        </div>
        <div className="text-right text-[10px] uppercase tracking-[0.16em] text-muted">AI Council</div>
      </div>
      <CouncilStrip votes={signal.votes} />

      {!wait && <RewardBar signal={signal} />}

      <div className="flex-1">
        {wait ? (
          <p className="px-4 py-4 text-sm text-muted">WAIT — agents have not cleared a live entry.</p>
        ) : (
          <>
            <Ladder label="ENTRY" price={signal.entry} meta={`${fmtPct(pctFrom(signal.entry, live))} from last`} accent="#e0f2fe" />
            <Ladder label="STOP LOSS" price={signal.stopLoss} meta={`${riskPct(signal).toFixed(2)}% risk`} accent="#fb7185" priceClass="text-short" />
            {signal.takeProfits.map((tp, i) => (
              <Ladder
                key={tp}
                label={`TP ${i + 1}`}
                price={tp}
                meta={`+${rewardPct(signal, tp).toFixed(2)}% · ${rMultiple(signal, tp).toFixed(1)}R · ${Math.round(TP_SPLIT[i] * 100)}%`}
                accent="#34d399"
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
        <div className="num mt-3 text-[11px] text-muted">
          {wait ? 'No size while waiting' : `Risk ${fmtUsd(riskUsd)} · Size ${qty.toFixed(4)} ${unit} · Est. TP2 +${fmtUsd(tp2Usd)}`}
        </div>
        <button
          disabled={wait || alreadyOpen}
          onClick={() => void openPaperFromSignal()}
          className={`mt-3 flex min-h-12 w-full items-center justify-center text-sm font-bold tracking-wide text-[#041016] disabled:opacity-40 ${
            wait ? 'bg-white/10 text-white' : long ? 'bg-long shadow-[0_0_24px_rgba(52,211,153,0.45)]' : 'bg-short text-white shadow-[0_0_24px_rgba(251,113,133,0.45)]'
          }`}
        >
          {alreadyOpen ? 'Paper trade already open' : long ? 'Execute Long Paper Trade' : wait ? 'Waiting for setup' : 'Execute Short Paper Trade'}
        </button>
      </div>
    </div>
  )
}

function ConfidenceArc({ score }: { score: number }) {
  const r = 22
  const c = 2 * Math.PI * r
  const pct = Math.max(0, Math.min(100, score))
  return (
    <div className="relative h-16 w-16">
      <svg viewBox="0 0 56 56" className="h-16 w-16 -rotate-90">
        <circle cx="28" cy="28" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="4" />
        <circle
          cx="28"
          cy="28"
          r={r}
          fill="none"
          stroke="#67e8f9"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * c} ${c}`}
          style={{ filter: 'drop-shadow(0 0 6px rgba(103,232,249,0.8))' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="num text-sm font-semibold text-white">{pct}</span>
        <span className="text-[8px] tracking-[0.14em] text-muted">CONF</span>
      </div>
    </div>
  )
}

function CouncilStrip({ votes }: { votes: AgentVote[] }) {
  return (
    <div className="grid grid-cols-5 gap-1 px-3 py-2">
      {COUNCIL.map((agent) => {
        const vote = votes.find((v) => v.agentId === agent.id)
        const dir = vote?.veto ? 'VETO' : vote?.direction === 'NO-TRADE' ? 'WAIT' : vote?.direction ?? '—'
        const tone = dir === 'LONG' ? 'text-long border-long/40 shadow-[0_0_10px_rgba(52,211,153,0.25)]' : dir === 'SHORT' || dir === 'VETO' ? 'text-short border-short/40 shadow-[0_0_10px_rgba(251,113,133,0.25)]' : 'text-muted border-white/10'
        return (
          <div key={agent.id} className={`border px-1 py-1.5 text-center ${tone}`}>
            <div className="text-[9px] tracking-[0.08em]">{agent.label}</div>
            <div className="num mt-0.5 text-[10px] font-semibold">{dir}</div>
          </div>
        )
      })}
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
    <div className="grid grid-cols-[4px_1fr_auto] items-center gap-3 border-b border-white/6 px-4 py-2">
      <span className="h-8 w-1" style={{ background: accent, boxShadow: `0 0 10px ${accent}` }} />
      <div className="min-w-0">
        <div className="text-[10px] font-semibold tracking-[0.14em] text-muted">{label}</div>
        <div className="whitespace-nowrap text-[11px] text-muted">{meta}</div>
      </div>
      <div className={`num text-right text-base font-semibold ${priceClass}`}>{fmtPrice(price)}</div>
    </div>
  )
}

function RewardBar({ signal }: { signal: { entry: number; stopLoss: number; takeProfits: [number, number, number] } }) {
  const points = [signal.stopLoss, signal.entry, ...signal.takeProfits]
  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min || 1
  const x = (price: number) => ((price - min) / span) * 100
  return (
    <div className="px-4 pt-3 pb-2">
      <div className="relative h-2 overflow-hidden bg-white/6">
        <div
          className="absolute top-0 h-2 bg-short/80 shadow-[0_0_12px_rgba(251,113,133,0.6)]"
          style={{ left: `${Math.min(x(signal.entry), x(signal.stopLoss))}%`, width: `${Math.abs(x(signal.entry) - x(signal.stopLoss))}%` }}
        />
        <div
          className="absolute top-0 h-2 bg-long/80 shadow-[0_0_12px_rgba(52,211,153,0.6)]"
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
