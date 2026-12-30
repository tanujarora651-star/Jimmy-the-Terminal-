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
  const { signal, snapshots, asset, timeframe, paperCash, settings, updateSettings, openPaperFromSignal, paperPositions, lastBacktest, frozenSetup } = useApp()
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
                ? lastBacktest.trades.length < 100
                  ? `Backtest · ${lastBacktest.trades.length} trades · low sample`
                  : `Backtest · ${lastBacktest.trades.length} trades · not a forecast`
                : 'Measured win rate pending real backtest'}
          </div>
        </div>
        <div className="num shrink-0 text-right text-[12px] text-[#5CE1E6]">Rules met {frozenSetup?.rulesMet ?? 0}/6</div>
      </div>

      <div className="flex items-end justify-between px-3 pt-2">
        <div>
          <div className="text-[10px] uppercase tracking-[0.16em] text-muted">Net R:R</div>
          <div className="num text-xl text-white">{hasPlan ? `${signal.netRR.toFixed(2)}R` : '—'}</div>
        </div>
        <div className="text-[10px] uppercase tracking-[0.16em] text-muted">AI Council</div>
      </div>
      <CouncilStrip votes={signal.votes} />
      <MtfGrid snapshot={snap} />
      {hasPlan && <RiskLadder signal={signal} live={live} liq={liq} />}
      {hasPlan ? (
        <div className="num px-3 pb-2 text-[11px] text-[#8593A3]">
          SL {(frozenSetup?.pathSlR ?? -1.08).toFixed(2)}R · TP1→BE +{(frozenSetup?.pathTp1BeR ?? 0.5).toFixed(2)}R · All TPs +{(frozenSetup?.pathAllR ?? signal.netRR).toFixed(2)}R
        </div>
      ) : null}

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
            className="lev-slider mt-1 w-full"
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
          {qty > 0 && qty < (signal.asset === 'GOLD' ? 0.001 : 0.001) ? <span className="col-span-2 text-[#E5A83B]">Size {qty.toFixed(4)} is below the exchange minimum lot.</span> : null}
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
          {alreadyOpen ? 'Paper trade already open' : active ? 'Arm paper trade' : 'Waiting for retest'}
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

function MtfGrid({ snapshot }: { snapshot: { candles: Record<string, { close: number; high: number; low: number; open: number; time: number; volume: number }[]> } | null }) {
  const rows = ['4h', '1h', '15m', '5m'] as const
  return (
    <div className="mx-3 mb-2 border border-[#1B232D] text-[11px]">
      <div className="grid grid-cols-5 border-b border-[#1B232D] px-2 py-1 text-[#8593A3]">
        <span>TF</span><span>Trend</span><span>Structure</span><span>Momentum</span><span>Location</span>
      </div>
      {rows.map((tf) => {
        const candles = snapshot?.candles[tf] ?? []
        const last = candles.at(-1)
        const prev = candles.at(-6)
        const trend = last && prev ? (last.close > prev.close ? 'UP' : last.close < prev.close ? 'DOWN' : 'FLAT') : '—'
        return (
          <div key={tf} className="grid h-7 grid-cols-5 items-center px-2">
            <span>{tf.toUpperCase()}</span>
            <span>{trend}</span>
            <span>{candles.length > 20 ? 'mapped' : '—'}</span>
            <span>{last && prev ? (Math.abs(last.close - prev.close) / prev.close > 0.004 ? 'firm' : 'mid') : '—'}</span>
            <span>{last && prev ? (last.close >= prev.close ? 'bid' : 'offer') : '—'}</span>
          </div>
        )
      })}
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
            <div className="num mt-0.5 text-[11px] font-semibold">{agent.id === 'critic' ? vote?.riskAction ?? 'APPROVE' : dir}</div>
          </div>
        )
      })}
    </div>
  )
}

function RiskLadder({ signal, live, liq }: { signal: { entry: number; stopLoss: number; takeProfits: [number, number, number] }; live: number; liq: number }) {
  const rows = [
    { label: 'TP3', price: signal.takeProfits[2], tone: 'text-[#2EBD85]' },
    { label: 'TP2', price: signal.takeProfits[1], tone: 'text-[#2EBD85]' },
    { label: 'TP1', price: signal.takeProfits[0], tone: 'text-[#2EBD85]' },
    { label: 'ENTRY', price: signal.entry, tone: 'text-[#E8EDF2]' },
    { label: 'SL', price: signal.stopLoss, tone: 'text-[#F0525F]' },
    { label: 'LIQ', price: liq, tone: 'text-[#E5A83B]' },
  ].sort((a, b) => b.price - a.price)
  return (
    <div className="mx-3 my-2 border border-[#1B232D]">
      {rows.map((row) => (
        <div key={row.label} className="flex h-7 items-center justify-between border-b border-[#1B232D] px-2 text-[11px] last:border-b-0">
          <span className={row.tone}>{row.label}</span>
          <span className="num">{fmtPrice(row.price)}</span>
        </div>
      ))}
      <div className="num flex h-7 items-center justify-between bg-[#121820] px-2 text-[11px] text-[#5CE1E6]">
        <span>LIVE</span>
        <span>{fmtPrice(live)}</span>
      </div>
    </div>
  )
}

