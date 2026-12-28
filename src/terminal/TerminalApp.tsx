import { useEffect, useMemo, useRef, useState } from 'react'
import type { Sym } from '../core/events'
import { classifyRegime } from '../core/regime'
import { buildLevels, estimatedLiquidationLadder } from '../core/levels'
import { evaluateGates } from '../core/gates'
import { runCouncil } from '../core/council'
import { govern, KILL_SWITCH_STEPS } from '../core/governor'
import { advanceSetup, buildSetup, type SetupRecord } from '../core/setup'
import { sha256Hex, canonicalSetup } from '../core/hash'
import type { VenueSnapshot } from '../venues/fetch'
import type { WalkForwardResult } from '../core/walkforward'
import { ChartPane } from './ChartPane'

const SYMS: Sym[] = ['BTC', 'ETH', 'SOL', 'XAU']
const DOCK = ['Positions', 'Setups', 'Strategies', 'History', 'Performance', 'Kill Switch'] as const

export default function TerminalApp() {
  const [sym, setSym] = useState<Sym>('BTC')
  const [snap, setSnap] = useState<VenueSnapshot | null>(null)
  const [error, setError] = useState('')
  const [setup, setSetup] = useState<SetupRecord | null>(null)
  const [setupLog, setSetupLog] = useState<SetupRecord[]>([])
  const [rejected, setRejected] = useState<string>('')
  const [perfMode, setPerfMode] = useState<'Paper' | 'Backtest'>('Backtest')
  const [dock, setDock] = useState<(typeof DOCK)[number]>('Setups')
  const [mobileTab, setMobileTab] = useState<'Setup' | 'Book' | 'Dock'>('Setup')
  const [wf, setWf] = useState<WalkForwardResult | null>(null)
  const [killed, setKilled] = useState(false)
  const [killStep, setKillStep] = useState(0)
  const holdRef = useRef<number | null>(null)
  const workerRef = useRef<Worker | null>(null)

  useEffect(() => {
    const worker = new Worker(new URL('../workers/market.worker.ts', import.meta.url), { type: 'module' })
    workerRef.current = worker
    worker.onmessage = (ev: MessageEvent<{ type: string; snapshot?: VenueSnapshot; message?: string }>) => {
      if (ev.data.type === 'snapshot' && ev.data.snapshot) {
        setSnap(ev.data.snapshot)
        setError('')
      }
      if (ev.data.type === 'error') setError(ev.data.message ?? 'feed error')
    }
    worker.postMessage({ type: 'start', sym })
    return () => worker.terminate()
  }, [sym])

  useEffect(() => {
    if (!snap?.candles.length) return
    const worker = new Worker(new URL('../workers/backtest.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (ev: MessageEvent<{ result: WalkForwardResult }>) => setWf(ev.data.result)
    worker.postMessage({ candles: snap.candles })
    return () => worker.terminate()
  }, [snap?.candles])

  const derived = useMemo(() => {
    if (!snap || snap.candles.length < 60) return null
    const spread = snap.asks[0] && snap.bids[0] ? snap.asks[0].price - snap.bids[0].price : snap.last * 0.0002
    const regime = classifyRegime({
      candles: snap.candles,
      spread,
      medianSpread: spread,
      depthUsd: [...snap.bids, ...snap.asks].reduce((s, l) => s + l.price * l.qty, 0),
      venueMids: [snap.last],
      staleVenues: Date.now() - snap.ts > 8000 ? 2 : 0,
      sym,
    })
    const levels = buildLevels(snap.candles)
    const side: 'LONG' | 'SHORT' = snap.last >= levels.profile.poc ? 'LONG' : 'SHORT'
    const riskGuess = Math.abs(snap.last - levels.profile.val) || snap.last * 0.004
    const tp1 = side === 'LONG' ? snap.last + riskGuess * 1.2 : snap.last - riskGuess * 1.2
    const gates = evaluateGates({
      candles: snap.candles,
      side,
      fundingHist: snap.fundingHist.length ? snap.fundingHist.map((p) => p.value) : [snap.funding],
      oiHist: snap.oiHist.length ? snap.oiHist.map((p) => p.value) : [snap.oi],
      cvdByVenue: { [snap.venue]: snap.cvd },
      breakoutVenues: 2,
      sweepReclaimedBars: null,
      tp1,
      magnets: levels.magnets.map((m) => m.price),
    })
    const council = runCouncil({
      candles: snap.candles,
      htf: snap.candles,
      booksHealthy: snap.bids.length && snap.asks.length ? 2 : 0,
      cvd: snap.cvd,
      imbalance: bookImbalance(snap),
      funding: snap.funding,
      oiChange: 0,
      regime,
      spread,
    })
    return { regime, levels, side, gates, council, spread }
  }, [snap, sym])

  useEffect(() => {
    if (!snap || !derived) return
    const stopGuess = derived.side === 'LONG' ? snap.last * 0.996 : snap.last * 1.004
    const governor = govern({
      equity: 10000,
      entry: snap.last,
      stop: stopGuess,
      side: derived.side,
      requestedLeverage: 10,
      regime: derived.regime.name,
      openRiskPct: 0,
      correlatedSameDirection: false,
      dayPnlPct: 0,
      weekPnlPct: 0,
      peakDrawdownPct: 0,
      lossStreak: 0,
      paperOnly: killed,
    })
    const built = buildSetup({
      sym,
      candles: snap.candles,
      side: derived.side,
      spread: derived.spread,
      feeBps: 4,
      slipBps: 2,
      funding: snap.funding,
      similarCount: wf?.trades ?? 0,
      gates: derived.gates,
      governor,
      regime: derived.regime.name,
    })
    if (!built) {
      setRejected('Not enough bars to draft a candidate.')
      return
    }
    setRejected(built.blockReason)
    void sha256Hex(canonicalSetup({ id: built.id, entry: built.entry, sl: built.sl, tps: built.tps })).then((hash) => {
      const next = { ...built, hash }
      setSetup((prev) => {
        if (prev && prev.sym === sym && !['CLOSED', 'EXPIRED', 'INVALIDATED'].includes(prev.state) && prev.blockReason === next.blockReason) {
          return advanceSetup(prev, snap.last, Date.now())
        }
        return next
      })
      setSetupLog((rows) => [next, ...rows.filter((r) => r.id !== next.id)].slice(0, 12))
    })
  }, [snap, derived, sym, wf?.trades, killed])

  const age = snap ? ((Date.now() - snap.ts) / 1000).toFixed(1) : '—'
  const stale = snap ? Date.now() - snap.ts > 8000 : true
  const ladder = snap ? estimatedLiquidationLadder(snap.last, snap.candles.slice(-3).map((c) => c.close)) : []
  const maxLoss = setup?.governor?.maxLossUsd ?? 50

  const startHold = (kind: 'order' | 'kill') => {
    holdRef.current = window.setTimeout(() => {
      if (kind === 'kill') {
        setKilled(true)
        setKillStep(KILL_SWITCH_STEPS.length)
      }
    }, 800)
  }
  const cancelHold = () => {
    if (holdRef.current) window.clearTimeout(holdRef.current)
  }

  return (
    <div className="terminal min-h-dvh bg-[#121416] pb-[72px] text-[#E6E8EA] lg:pb-0">
      <header className="flex h-11 items-center gap-2 border-b border-[#2A2E32] px-2">
        {SYMS.map((id) => (
          <button key={id} className={`h-8 min-w-11 px-2 text-[12px] ${sym === id ? 'text-[#3FB5A3]' : 'text-[#9AA3AB]'}`} onClick={() => setSym(id)}>
            {id}
          </button>
        ))}
        <span className={`num ml-auto text-[11px] ${stale ? 'text-[#E0A526]' : 'text-[#9AA3AB]'}`}>
          {snap?.label ?? '…'} {age}s
        </span>
      </header>
      {error ? <div className="border-b border-[#2A2E32] px-2 py-1 text-[12px] text-[#E0A526]">{error}</div> : null}

      <div className="grid lg:grid-cols-[minmax(0,1fr)_280px_320px]">
        <div className="h-[50vh] border-b border-[#2A2E32] lg:h-[calc(100dvh-44px-168px)]">
          {snap?.candles.length ? (
            <ChartPane
              candles={snap.candles}
              setup={setup}
              profile={derived?.levels.profile ?? null}
              cvd={snap.candles.map((_, i) => snap.trades.slice(0, i + 1).reduce((s, t) => s + (t.side === 'buy' ? t.qty : -t.qty), 0))}
              oi={snap.oiHist.length ? snap.oiHist : snap.candles.map((c) => ({ time: c.time, value: snap.oi }))}
              funding={snap.fundingHist.length ? snap.fundingHist : [{ time: snap.candles.at(-1)!.time, value: snap.funding }]}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-[13px] text-[#9AA3AB]">Loading {sym}…</div>
          )}
        </div>

        <aside className={`border-b border-[#2A2E32] pb-20 lg:block lg:h-[calc(100dvh-44px-168px)] lg:overflow-auto lg:pb-0 ${mobileTab === 'Book' ? 'block' : 'hidden lg:block'}`}>
          <BookTapeLadder snap={snap} ladder={ladder} />
        </aside>

        <aside className={`border-b border-[#2A2E32] p-2 pb-20 lg:block lg:h-[calc(100dvh-44px-168px)] lg:overflow-auto lg:pb-2 ${mobileTab === 'Setup' ? 'block' : 'hidden lg:block'}`}>
          <div className="text-[11px] tracking-[0.08em] text-[#9AA3AB]">{setup?.blockReason ? 'BLOCKED' : setup?.state ?? 'FORMING'} · {derived?.regime.name ?? '—'}</div>
          <div className="num mt-1 text-[24px]">{snap ? snap.last.toFixed(2) : '—'}</div>
          {setup ? <RrLadder setup={setup} last={snap?.last ?? setup.entry} /> : (
            <p className="mt-2 text-[12px] text-[#E0A526]">{rejected || 'No candidate yet.'}</p>
          )}
          <div className="mt-2">
            {derived?.council.map((agent) => (
              <div key={agent.agent} className="border-t border-[#2A2E32] py-1 text-[12px]">
                <div className="flex justify-between"><span>{agent.agent}</span><span className="num">{agent.abstain ? 'abstain' : agent.stance.toFixed(2)}</span></div>
                <div className="text-[11px] text-[#9AA3AB]">{agent.falsifier}</div>
              </div>
            ))}
          </div>
          <div className="mt-2 text-[12px]">
            Governor {setup?.governor?.action ?? '—'} · cap {setup?.governor?.leverage ?? '—'}x · risk ${setup?.governor?.maxLossUsd?.toFixed(0) ?? '—'} · {setup?.governor?.riskPct ?? '—'}% equity
          </div>
          {(() => {
            const armed = setup?.state === 'ARMED' && (setup.governor?.action === 'APPROVE' || setup.governor?.action === 'RESIZE') && !setup.blockReason
            const label = !setup ? 'Wait for ARMED' : setup.blockReason ? `Blocked: ${setup.blockReason}` : setup.state !== 'ARMED' ? 'Wait for ARMED' : `Hold to risk $${maxLoss.toFixed(0)} · ${setup.governor?.leverage ?? 0}x`
            return (
              <button
                disabled={!armed}
                className={`mt-2 h-11 w-full border text-[13px] ${armed ? 'border-[#3FB5A3] text-[#3FB5A3]' : 'cursor-not-allowed border-[#2A2E32] text-[#9AA3AB]'}`}
                onMouseDown={() => armed && startHold('order')}
                onMouseUp={cancelHold}
                onMouseLeave={cancelHold}
                onTouchStart={() => armed && startHold('order')}
                onTouchEnd={cancelHold}
              >
                {label}
              </button>
            )
          })()}
        </aside>
      </div>

      <div className="hidden lg:block">
        <Dock dock={dock} setDock={setDock} setup={setup} setupLog={setupLog} rejected={rejected} wf={wf} killed={killed} killStep={killStep} regime={derived?.regime.name ?? '—'} perfMode={perfMode} setPerfMode={setPerfMode} onKill={() => startHold('kill')} onCancel={cancelHold} />
      </div>

      <div className="pb-20 lg:hidden">
        <div className="flex gap-2 border-t border-[#2A2E32] px-2 py-2">
          {(['Setup', 'Book', 'Dock'] as const).map((tab) => (
            <button
              key={tab}
              className={`h-8 flex-1 rounded-full border text-[12px] ${mobileTab === tab ? 'border-[#3FB5A3] text-[#3FB5A3]' : 'border-[#2A2E32] text-[#9AA3AB]'}`}
              onClick={() => setMobileTab(tab)}
            >
              {tab}
            </button>
          ))}
        </div>
        {mobileTab === 'Dock' ? <Dock dock={dock} setDock={setDock} setup={setup} setupLog={setupLog} rejected={rejected} wf={wf} killed={killed} killStep={killStep} regime={derived?.regime.name ?? '—'} perfMode={perfMode} setPerfMode={setPerfMode} onKill={() => startHold('kill')} onCancel={cancelHold} /> : null}
      </div>

      <nav className="fixed inset-x-0 bottom-0 flex h-12 items-center border-t border-[#2A2E32] bg-[#121416] px-2 lg:hidden">
        <span className="text-[12px] text-[#9AA3AB]">{sym} · {setup?.blockReason ? 'BLOCKED' : setup?.state ?? '—'}</span>
        <button
          className="ml-auto h-11 border border-[#E2603F] px-3 text-[12px] text-[#E2603F]"
          onMouseDown={() => startHold('kill')}
          onMouseUp={cancelHold}
          onTouchStart={() => startHold('kill')}
          onTouchEnd={cancelHold}
        >
          STOP ALL
        </button>
      </nav>
      <div className="h-[72px] lg:hidden" />
    </div>
  )
}

function RrLadder({ setup, last }: { setup: SetupRecord; last: number }) {
  const risk = Math.abs(setup.entry - setup.sl) || 1
  const rows = [
    ['TP3', setup.tps[2]],
    ['TP2', setup.tps[1]],
    ['TP1', setup.tps[0]],
    ['ENTRY', setup.entry],
    ['SL', setup.sl],
  ] as const
  const ordered = [...rows].sort((a, b) => b[1] - a[1])
  const prices = ordered.map(([, price]) => price)
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const span = max - min || 1
  const height = 176
  const tops = ordered.map(([, price]) => ((max - price) / span) * (height - 24))
  for (let i = 1; i < tops.length; i++) tops[i] = Math.max(tops[i]!, tops[i - 1]! + 24)
  const overflow = (tops.at(-1) ?? 0) + 24 - height
  if (overflow > 0) for (let i = 0; i < tops.length; i++) tops[i] = Math.max(0, tops[i]! - overflow)
  return (
    <div className="mt-2 border border-[#2A2E32]">
      <div className="relative h-44">
        {ordered.map(([label, price], i) => {
          const distPct = ((price - last) / last) * 100
          const rMult = ((price - setup.entry) / risk) * (setup.side === 'LONG' ? 1 : -1)
          return (
            <div
              key={label}
              className="num absolute right-0 left-0 flex h-6 items-center justify-between px-2 text-[12px]"
              style={{ top: `${tops[i]}px` }}
            >
              <span className={label === 'SL' ? 'text-[#E2603F]' : label === 'ENTRY' ? 'text-[#C5CDD4]' : 'text-[#3FB5A3]'}>{label}</span>
              <span>{price.toFixed(2)} · {distPct.toFixed(2)}% · {rMult.toFixed(2)}R</span>
            </div>
          )
        })}
      </div>
      <div className="num border-t border-[#2A2E32] px-2 py-1 text-[11px] text-[#9AA3AB]">Net R:R {setup.netRR.toFixed(2)} after fees, slippage, funding · {setup.evidenceLabel}</div>
      {setup.blockReason ? <div className="px-2 pb-1 text-[11px] text-[#E0A526]">{setup.blockReason}</div> : null}
    </div>
  )
}

function bookImbalance(snap: VenueSnapshot): number {
  const bid = snap.bids.reduce((s, l) => s + l.qty, 0)
  const ask = snap.asks.reduce((s, l) => s + l.qty, 0)
  return bid + ask ? (bid - ask) / (bid + ask) : 0
}

function BookTapeLadder({ snap, ladder }: { snap: VenueSnapshot | null; ladder: ReturnType<typeof estimatedLiquidationLadder> }) {
  return (
    <div className="text-[12px]">
      <div className="flex h-6 items-center justify-between border-b border-[#2A2E32] px-2 text-[#9AA3AB]"><span>Book</span><span className="num">CVD {(snap?.cvd ?? 0).toFixed(3)}</span></div>
      {(snap?.asks ?? []).slice(0, 6).reverse().map((l) => (
        <div key={`a${l.price}`} className="num flex h-6 items-center justify-between px-2 text-[#E2603F]"><span>{l.price.toFixed(2)}</span><span>{l.qty.toFixed(3)}</span></div>
      ))}
      {(snap?.bids ?? []).slice(0, 6).map((l) => (
        <div key={`b${l.price}`} className="num flex h-6 items-center justify-between px-2 text-[#3FB5A3]"><span>{l.price.toFixed(2)}</span><span>{l.qty.toFixed(3)}</span></div>
      ))}
      <div className="border-t border-[#2A2E32] px-2 py-1 text-[#9AA3AB]">Tape</div>
      {(snap?.trades ?? []).slice(0, 8).map((t) => (
        <div key={`${t.time}-${t.price}`} className={`num flex h-6 items-center justify-between px-2 ${t.side === 'buy' ? 'text-[#3FB5A3]' : 'text-[#E2603F]'}`}>
          <span>{t.side === 'buy' ? '+' : '−'} {t.price.toFixed(2)}</span><span>{t.qty.toFixed(3)}</span>
        </div>
      ))}
      <div className="border-t border-[#2A2E32] px-2 py-1 text-[#E0A526]">Estimated liquidation ladder</div>
      {ladder.map((row) => (
        <div key={row.leverage} className="num flex h-6 items-center justify-between px-2 text-[11px]">
          <span>{row.leverage}x · {(row.weight * 100).toFixed(0)}%</span>
          <span>{row.active ? `${row.longLiq.toFixed(1)} / ${row.shortLiq.toFixed(1)}` : 'traded through'}</span>
        </div>
      ))}
    </div>
  )
}

function Dock({
  dock,
  setDock,
  setup,
  setupLog,
  rejected,
  wf,
  killed,
  killStep,
  regime,
  perfMode,
  setPerfMode,
  onKill,
  onCancel,
}: {
  dock: (typeof DOCK)[number]
  setDock: (d: (typeof DOCK)[number]) => void
  setup: SetupRecord | null
  setupLog: SetupRecord[]
  rejected: string
  wf: WalkForwardResult | null
  killed: boolean
  killStep: number
  regime: string
  perfMode: 'Paper' | 'Backtest'
  setPerfMode: (m: 'Paper' | 'Backtest') => void
  onKill: () => void
  onCancel: () => void
}) {
  const rows = setupLog.length ? setupLog : setup ? [setup] : []
  return (
    <section className="border-t border-[#2A2E32]">
      <div className="flex h-6 items-center gap-2 overflow-x-auto px-2 text-[11px]">
        {DOCK.map((tab) => (
          <button key={tab} className={dock === tab ? 'text-[#3FB5A3]' : 'text-[#9AA3AB]'} onClick={() => setDock(tab)}>{tab}</button>
        ))}
      </div>
      <div className="max-h-48 overflow-auto font-mono text-[11px]">
        {dock === 'Positions' && (
          <table className="w-full text-left">
            <thead className="text-[#9AA3AB]"><tr className="h-6"><th className="px-2 font-normal">Symbol</th><th className="font-normal">Side</th><th className="font-normal">Qty</th><th className="font-normal">State</th></tr></thead>
            <tbody><tr className="h-6 border-t border-[#2A2E32]"><td className="px-2" colSpan={4}>No open positions. Paper only until the gateway is configured.</td></tr></tbody>
          </table>
        )}
        {dock === 'Setups' && (
          <div className="overflow-x-auto">
          <table className="min-w-[720px] w-full text-left">
            <thead className="text-[#9AA3AB]">
              <tr className="h-6">
                {['Time', 'Symbol', 'Regime', 'Dir', 'Entry', 'SL', 'TP1', 'Net R:R', 'State / Gate'].map((h) => <th key={h} className="px-2 font-normal">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="h-6 border-t border-[#2A2E32]">
                  <td className="px-2">{new Date(row.createdAt).toISOString().slice(11, 16)}</td>
                  <td className="px-2">{row.sym}</td>
                  <td className="px-2">{row.regime || regime}</td>
                  <td className="px-2">{row.side}</td>
                  <td className="px-2">{row.entry.toFixed(2)}</td>
                  <td className="px-2">{row.sl.toFixed(2)}</td>
                  <td className="px-2">{row.tps[0].toFixed(2)}</td>
                  <td className="px-2">{row.netRR.toFixed(2)}</td>
                  <td className={`px-2 ${row.blockReason ? 'text-[#E0A526]' : ''}`}>{row.blockReason ? `BLOCKED · ${row.blockReason}` : row.state}</td>
                </tr>
              ))}
              {!rows.length && <tr className="h-6"><td className="px-2 text-[#E0A526]" colSpan={9}>{rejected || 'No setups yet'}</td></tr>}
            </tbody>
          </table>
          </div>
        )}
        {dock === 'Strategies' && (
          <table className="w-full text-left">
            <thead className="text-[#9AA3AB]"><tr className="h-6"><th className="px-2 font-normal">Stage</th><th className="font-normal">OOS exp</th><th className="font-normal">Live exp</th><th className="font-normal">Status</th></tr></thead>
            <tbody><tr className="h-6 border-t border-[#2A2E32]"><td className="px-2">{wf?.stage ?? 'Research'}</td><td>{wf ? wf.oosExpectancy.toFixed(3) : '—'}</td><td>{wf ? wf.liveExpectancy.toFixed(3) : '—'}</td><td>{wf ? `${wf.label}${wf.quarantined ? ' · quarantined' : ''}` : 'pending'}</td></tr></tbody>
          </table>
        )}
        {dock === 'History' && (
          <table className="w-full text-left">
            <thead className="text-[#9AA3AB]"><tr className="h-6"><th className="px-2 font-normal">Time</th><th className="font-normal">Symbol</th><th className="font-normal">Result</th></tr></thead>
            <tbody><tr className="h-6 border-t border-[#2A2E32]"><td className="px-2" colSpan={3}>No closed trades in this session.</td></tr></tbody>
          </table>
        )}
        {dock === 'Performance' && (
          <div>
            <div className="flex h-6 items-center gap-2 px-2">
              <button className={perfMode === 'Paper' ? 'text-[#3FB5A3]' : 'text-[#9AA3AB]'} onClick={() => setPerfMode('Paper')}>Paper</button>
              <button className={perfMode === 'Backtest' ? 'text-[#E0A526]' : 'text-[#9AA3AB]'} onClick={() => setPerfMode('Backtest')}>Backtest</button>
            </div>
            <table className="w-full text-left">
              <thead className="text-[#9AA3AB]"><tr className="h-6"><th className="px-2 font-normal">Window</th><th className="font-normal">Mode</th><th className="font-normal">Expectancy</th><th className="font-normal">Evidence</th></tr></thead>
              <tbody>
                {['Day', 'Week', 'Month', 'Year'].map((w) => (
                  <tr key={w} className="h-6 border-t border-[#2A2E32]"><td className="px-2">{w}</td><td>{perfMode}</td><td>{perfMode === 'Backtest' && wf ? wf.oosExpectancy.toFixed(3) : '—'}</td><td>{wf?.label ?? 'Not enough evidence'}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {dock === 'Kill Switch' && (
          <div>
            <div className="flex h-6 items-center px-2 text-[#E0A526]">{killed ? `Locked after step ${killStep}` : 'Armed'}</div>
            {KILL_SWITCH_STEPS.map((step, i) => <div key={step} className="flex h-6 items-center border-t border-[#2A2E32] px-2">{i + 1}. {step}</div>)}
            <button className="m-2 h-11 border border-[#E2603F] px-3 text-[#E2603F]" onMouseDown={onKill} onMouseUp={onCancel} onTouchStart={onKill} onTouchEnd={onCancel}>
              Hold Emergency Stop All
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
