import { useMemo } from 'react'
import { fmtPct, fmtPrice, fmtUsd } from '../lib/format'
import { liquidationPrice, positionSize } from '../lib/risk'
import { bookLiquidity, detectEqualLevels, findSwings } from '../lib/structure'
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
  const { signal, snapshots, asset, timeframe, paperCash, settings, updateSettings, openPaperFromSignal, paperPositions, lastBacktest } = useApp()
  const snap = snapshots[asset]
  const magnets = useMemo(() => {
    if (!snap) return []
    const book = bookLiquidity(snap.book, snap.lastPrice)
    const equals = detectEqualLevels(findSwings(snap.candles[timeframe] ?? []))
    const rows = [
      book.askWalls[0] ? { label: 'Ask wall', price: book.askWalls[0].price } : null,
      book.bidWalls[0] ? { label: 'Bid wall', price: book.bidWalls[0].price } : null,
      equals.find((e) => e.kind === 'EQH') ? { label: 'EQH', price: equals.find((e) => e.kind === 'EQH')!.price } : null,
      equals.find((e) => e.kind === 'EQL') ? { label: 'EQL', price: equals.find((e) => e.kind === 'EQL')!.price } : null,
    ].filter((row): row is { label: string; price: number } => Boolean(row))
    return rows.map((row) => ({ ...row, dist: pctFrom(row.price, snap.lastPrice) }))
  }, [snap, timeframe])

  if (!signal) {
    return <div className="glass p-4 text-sm text-muted">Waiting for live market structure.</div>
  }

  const live = snap?.lastPrice ?? signal.lastPrice
  const active = signal.setupState === 'ACTIVE' && signal.direction !== 'NO-TRADE'
  const side = active ? (signal.direction as 'LONG' | 'SHORT') : signal.watchSide
  const long = side === 'LONG'
  const qty = positionSize(paperCash, settings.riskPerTradePct, signal.entry, signal.stopLoss, settings.maxLeverage)
  const riskUsd = qty * Math.abs(signal.entry - signal.stopLoss)
  const notional = qty * signal.entry
  const margin = settings.maxLeverage > 0 ? notional / settings.maxLeverage : notional
  const fees = notional * ((settings.takerFeeBps + settings.slippageBps) / 10000) * 2
  const liq = liquidationPrice(signal.entry, settings.maxLeverage, side)
  const alreadyOpen = paperPositions.some((p) => p.asset === signal.asset)
  const unit = signal.asset === 'GOLD' ? 'PAXG' : 'BTC'
  const hasPlan = signal.stopLoss !== signal.entry

  return (
    <div className="glass flex h-full min-h-0 flex-col lg:rounded-none lg:border-y-0 lg:border-r-0">
      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex items-start justify-between gap-3 border-b border-white/8 px-3 py-2 lg:px-3 lg:py-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2 py-1 text-[11px] font-bold tracking-[0.14em] ${active ? (long ? 'bg-long/15 text-long' : 'bg-short/15 text-short') : 'bg-gold/15 text-gold'}`}>
              {signal.strategyName === 'LOW EDGE / WATCH ONLY' ? 'LOW EDGE / WATCH ONLY' : active ? directionLabel(signal.direction) : 'CONDITIONAL WATCH'}
            </span>
            <span className="text-sm font-semibold text-white">{signal.asset}</span>
            <span className="text-[11px] text-muted">{signal.timeframe.toUpperCase()}</span>
          </div>
          <div className="mt-1 text-[12px] text-muted">
            {signal.strategyName === 'LOW EDGE / WATCH ONLY' ? 'WATCH ONLY' : active ? 'ACTIVE SIGNAL' : `Watching ${side}`} · {signal.symbol}
          </div>
          <div className="mt-1 text-[12px] text-white">{signal.strategyName}</div>
          <div className="text-[11px] text-gold">
            {signal.edgeLabel
              ? signal.edgeLabel
              : lastBacktest && lastBacktest.asset === signal.asset
                ? `Backtest measured win rate ${(lastBacktest.winRate * 100).toFixed(1)}% · PF ${lastBacktest.profitFactor.toFixed(2)} · ${lastBacktest.trades.length} trades · not a forecast`
                : 'Measured win rate pending real backtest'}
          </div>
        </div>
        <ConfidenceArc score={signal.confidence} />
      </div>

      <div className="flex items-end justify-between px-3 pt-2">
        <div>
          <div className="text-[10px] uppercase tracking-[0.16em] text-muted">Net R:R</div>
          <div className="num text-xl text-white">{hasPlan ? `${signal.netRR.toFixed(2)}R` : '—'}</div>
        </div>
        <div className="text-[10px] uppercase tracking-[0.16em] text-muted">AI Council</div>
      </div>
      <CouncilStrip votes={signal.votes} />
      {hasPlan && <RewardBar signal={signal} />}

      <div className="grid grid-cols-1 gap-1 px-3 py-1.5">
        {hasPlan ? (
          <>
            <Matrix label="ENTRY" price={signal.entry} dist={pctFrom(signal.entry, live)} extra={`${fmtPrice(signal.entryZone[0])} – ${fmtPrice(signal.entryZone[1])}`} tone="text-white" />
            <Matrix label="STOP LOSS" price={signal.stopLoss} dist={-riskPct(signal)} extra="1.0R risk" tone="text-short" />
            {signal.takeProfits.map((tp, i) => (
              <Matrix
                key={tp}
                label={`TP${i + 1}`}
                price={tp}
                dist={rewardPct(signal, tp)}
                extra={`${rMultiple(signal, tp).toFixed(1)}R · ${Math.round(TP_SPLIT[i] * 100)}%`}
                tone="text-long"
              />
            ))}
          </>
        ) : (
          <p className="px-1 py-3 text-sm text-muted">Live price is unavailable, so no conditional levels can be computed.</p>
        )}
      </div>

      <div className="border-t border-white/8 px-3 py-2">
        <div className="text-[10px] uppercase tracking-[0.16em] text-muted">Risk and sizing</div>
        <div className="mt-2 flex gap-1">
          {[0.5, 1, 2, 5].map((pct) => (
            <button
              key={pct}
              onClick={() => updateSettings({ riskPerTradePct: pct })}
              className={`min-h-9 flex-1 text-[11px] ${settings.riskPerTradePct === pct ? 'bg-white/10 text-white' : 'text-muted'}`}
            >
              {pct}%
            </button>
          ))}
        </div>
        <label className="mt-2 block text-[11px] text-muted">
          Leverage {settings.maxLeverage}x
          <input
            className="mt-1 w-full"
            type="range"
            min={1}
            max={50}
            value={settings.maxLeverage}
            onChange={(e) => updateSettings({ maxLeverage: Number(e.target.value) })}
          />
        </label>
        <div className="num mt-2 grid grid-cols-2 gap-2 text-[11px]">
          <span>Size {qty.toFixed(4)} {unit}</span>
          <span>Margin {fmtUsd(margin)}</span>
          <span>Risk {fmtUsd(riskUsd)}</span>
          <span>Fees+slip {fmtUsd(fees)}</span>
          <span className="col-span-2 text-gold">Liq {fmtPrice(liq)} · {settings.maxLeverage >= 20 ? 'high leverage warning' : 'isolated estimate'}</span>
        </div>
      </div>

      <div className="border-t border-white/8 px-3 py-2">
        <div className="text-[10px] uppercase tracking-[0.16em] text-muted">Key liquidity magnets</div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {magnets.map((m) => (
            <div key={m.label} className="border border-white/8 px-2 py-1.5">
              <div className="text-[10px] text-muted">{m.label}</div>
              <div className="num text-xs text-white">{fmtPrice(m.price)}</div>
              <div className="num text-[10px] text-muted">{fmtPct(m.dist)}</div>
            </div>
          ))}
          {!magnets.length && <div className="col-span-2 text-xs text-muted">No nearby wall or equal-high/low magnet on this snapshot.</div>}
        </div>
      </div>

      <div className="border-t border-white/8 px-3 py-2">
        <div className="grid grid-cols-[88px_1fr] gap-x-2 gap-y-1 text-[12px]">
          <span className="text-muted">Trigger</span>
          <span className="text-slate-100">{signal.confirmation[0]}</span>
          <span className="text-muted">Invalidation</span>
          <span className="text-slate-100">{signal.invalidation[0]}</span>
        </div>
      </div>
      </div>
      <div className="shrink-0 border-t border-white/8 bg-[#060910] px-3 py-2">
        <button
          disabled={!hasPlan || alreadyOpen}
          onClick={() => void openPaperFromSignal()}
          className={`flex min-h-11 w-full items-center justify-center text-sm font-bold tracking-wide disabled:opacity-40 ${
            long ? 'bg-long text-[#041016] shadow-[0_0_24px_rgba(52,211,153,0.45)]' : 'bg-short text-white shadow-[0_0_24px_rgba(251,113,133,0.45)]'
          }`}
        >
          {alreadyOpen ? 'Paper trade already open' : active ? (long ? 'Execute Paper Long' : 'Execute Paper Short') : 'Paper Test Setup'}
        </button>
      </div>
    </div>
  )
}

function Matrix({ label, price, dist, extra, tone }: { label: string; price: number; dist: number; extra: string; tone: string }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-center border border-white/8 bg-white/[0.03] px-2 py-1.5">
      <div>
        <div className="text-[10px] font-semibold tracking-[0.14em] text-muted">{label}</div>
        <div className="text-[11px] text-muted">{fmtPct(dist)} · {extra}</div>
      </div>
      <div className={`num text-base font-semibold ${tone}`}>{fmtPrice(price)}</div>
    </div>
  )
}

function ConfidenceArc({ score }: { score: number }) {
  const r = 22
  const c = 2 * Math.PI * r
  const pct = Math.max(0, Math.min(100, score))
  return (
    <div className="relative h-16 w-16 shrink-0">
      <svg viewBox="0 0 56 56" className="h-16 w-16 -rotate-90">
        <circle cx="28" cy="28" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="4" />
        <circle cx="28" cy="28" r={r} fill="none" stroke="#00F0FF" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(pct / 100) * c} ${c}`} />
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
        const tone = dir === 'LONG' ? 'text-long border-long/40' : dir === 'SHORT' || dir === 'VETO' ? 'text-short border-short/40' : 'text-muted border-white/10'
        return (
          <div key={agent.id} className={`border px-1 py-1.5 text-center ${tone}`}>
            <div className="text-[10px] tracking-[0.06em]">{agent.label}</div>
            <div className="num mt-0.5 text-[11px] font-semibold">{dir}</div>
          </div>
        )
      })}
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
    <div className="px-4 pt-2 pb-1">
      <div className="relative h-2 overflow-hidden bg-white/6">
        <div className="absolute top-0 h-2 bg-short/80" style={{ left: `${Math.min(x(signal.entry), x(signal.stopLoss))}%`, width: `${Math.abs(x(signal.entry) - x(signal.stopLoss))}%` }} />
        <div className="absolute top-0 h-2 bg-long/80" style={{ left: `${Math.min(x(signal.entry), x(signal.takeProfits[2]))}%`, width: `${Math.abs(x(signal.takeProfits[2]) - x(signal.entry))}%` }} />
      </div>
      <div className="mt-2 flex justify-between text-[9px] tracking-[0.12em] text-muted">
        <span>SL</span><span>ENTRY</span><span>TP1</span><span>TP2</span><span>TP3</span>
      </div>
    </div>
  )
}
