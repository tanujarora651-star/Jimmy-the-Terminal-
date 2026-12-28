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
  const [rejected, setRejected] = useState<string>('')
  const [dock, setDock] = useState<(typeof DOCK)[number]>('Setups')
  const [mobileTab, setMobileTab] = useState<'Setup' | 'Dock' | 'Book/Tape' | 'Council'>('Setup')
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
      fundingHist: [snap.funding],
      oiHist: [snap.oi],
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
    })
    if (!built) {
      setRejected(derived.gates.find((g) => g.status === 'block')?.reason ?? 'Setup rejected: TP1 below 1.0R gross or 1.3R net.')
      return
    }
    setRejected('')
    void sha256Hex(canonicalSetup({ id: built.id, entry: built.entry, sl: built.sl, tps: built.tps })).then((hash) => {
      setSetup((prev) => {
        if (prev && prev.sym === sym && !['CLOSED', 'EXPIRED', 'INVALIDATED'].includes(prev.state)) return advanceSetup(prev, snap.last, Date.now())
        return { ...built, hash }
      })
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
    <div className="terminal min-h-dvh bg-[#121416] text-[#E6E8EA]">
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
              oi={snap.candles.map(() => snap.oi)}
              funding={snap.candles.map(() => snap.funding)}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-[13px] text-[#9AA3AB]">Loading {sym}…</div>
          )}
        </div>

        <aside className={`border-b border-[#2A2E32] lg:block lg:h-[calc(100dvh-44px-168px)] lg:overflow-auto ${mobileTab === 'Book/Tape' ? 'block' : 'hidden lg:block'}`}>
          <BookTapeLadder snap={snap} ladder={ladder} />
        </aside>

        <aside className={`border-b border-[#2A2E32] p-2 lg:block lg:h-[calc(100dvh-44px-168px)] lg:overflow-auto ${mobileTab === 'Setup' || mobileTab === 'Council' ? 'block' : 'hidden lg:block'}`}>
          <div className="text-[11px] tracking-[0.08em] text-[#9AA3AB]">{setup?.state ?? 'FORMING'} · {derived?.regime.name ?? '—'}</div>
          <div className="num mt-1 text-[24px]">{snap ? snap.last.toFixed(2) : '—'}</div>
          {setup ? (
            <div className="mt-2 border border-[#2A2E32]">
              {[
                ['TP3', setup.tps[2]],
                ['TP2', setup.tps[1]],
                ['TP1', setup.tps[0]],
                ['ENTRY', setup.entry],
                ['SL', setup.sl],
              ].map(([label, price]) => (
                <div key={String(label)} className="num flex h-6 items-center justify-between border-b border-[#2A2E32] px-2 text-[12px]">
                  <span>{label}</span>
                  <span>{Number(price).toFixed(2)}</span>
                </div>
              ))}
              <div className="num px-2 py-1 text-[11px] text-[#9AA3AB]">SL path after costs · blended TP 40/35/25 · {setup.evidenceLabel}</div>
            </div>
          ) : (
            <p className="mt-2 text-[12px] text-[#E0A526]">{rejected || 'No armed setup.'}</p>
          )}
          <div className={`mt-2 ${mobileTab === 'Council' || true ? '' : ''}`}>
            {derived?.council.map((agent) => (
              <div key={agent.agent} className="border-t border-[#2A2E32] py-1 text-[12px]">
                <div className="flex justify-between"><span>{agent.agent}</span><span className="num">{agent.abstain ? 'abstain' : agent.stance.toFixed(2)}</span></div>
                <div className="text-[11px] text-[#9AA3AB]">{agent.falsifier}</div>
              </div>
            ))}
          </div>
          <div className="mt-2 text-[12px]">
            Governor {setup?.governor?.action ?? '—'} · {setup?.governor?.leverage ?? '—'}x · risk {setup?.governor?.riskPct ?? '—'}%
          </div>
          <button
            className="mt-2 h-11 w-full border border-[#3FB5A3] text-[13px] text-[#3FB5A3]"
            onMouseDown={() => startHold('order')}
            onMouseUp={cancelHold}
            onMouseLeave={cancelHold}
            onTouchStart={() => startHold('order')}
            onTouchEnd={cancelHold}
          >
            Hold to risk ${maxLoss.toFixed(0)}
          </button>
        </aside>
      </div>

      <div className="hidden lg:block">
        <Dock dock={dock} setDock={setDock} setup={setup} rejected={rejected} wf={wf} killed={killed} killStep={killStep} onKill={() => startHold('kill')} onCancel={cancelHold} />
      </div>

      <div className="lg:hidden">
        <div className="grid grid-cols-4 border-t border-[#2A2E32]">
          {(['Setup', 'Dock', 'Book/Tape', 'Council'] as const).map((tab) => (
            <button key={tab} className={`h-11 text-[12px] ${mobileTab === tab ? 'text-[#3FB5A3]' : 'text-[#9AA3AB]'}`} onClick={() => setMobileTab(tab)}>{tab}</button>
          ))}
        </div>
        {mobileTab === 'Dock' ? <Dock dock={dock} setDock={setDock} setup={setup} rejected={rejected} wf={wf} killed={killed} killStep={killStep} onKill={() => startHold('kill')} onCancel={cancelHold} /> : null}
      </div>

      <nav className="fixed inset-x-0 bottom-0 flex h-12 items-center border-t border-[#2A2E32] bg-[#121416] px-2 lg:hidden">
        <span className="text-[12px] text-[#9AA3AB]">{sym} · {setup?.state ?? '—'}</span>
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
      <div className="h-16 lg:hidden" />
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
  rejected,
  wf,
  killed,
  killStep,
  onKill,
  onCancel,
}: {
  dock: (typeof DOCK)[number]
  setDock: (d: (typeof DOCK)[number]) => void
  setup: SetupRecord | null
  rejected: string
  wf: WalkForwardResult | null
  killed: boolean
  killStep: number
  onKill: () => void
  onCancel: () => void
}) {
  return (
    <section className="border-t border-[#2A2E32]">
      <div className="flex h-6 items-center gap-2 overflow-x-auto px-2 text-[11px]">
        {DOCK.map((tab) => (
          <button key={tab} className={dock === tab ? 'text-[#3FB5A3]' : 'text-[#9AA3AB]'} onClick={() => setDock(tab)}>{tab}</button>
        ))}
      </div>
      <div className="max-h-36 overflow-auto text-[12px]">
        {dock === 'Positions' && <div className="flex h-6 items-center px-2 text-[#9AA3AB]">No open positions. Paper only until the gateway is configured.</div>}
        {dock === 'Setups' && (
          <div className="flex h-6 items-center px-2">
            {setup ? `${setup.sym} ${setup.side} ${setup.state} · ${setup.entry.toFixed(2)} / ${setup.sl.toFixed(2)}` : `Rejected · ${rejected || 'none'}`}
          </div>
        )}
        {dock === 'Strategies' && <div className="flex h-6 items-center px-2">{wf ? `${wf.stage} · OOS ${wf.oosExpectancy.toFixed(3)} · ${wf.label}${wf.quarantined ? ' · quarantined' : ''}` : 'Walk-forward pending'}</div>}
        {dock === 'History' && <div className="flex h-6 items-center px-2 text-[#9AA3AB]">No closed trades in this session.</div>}
        {dock === 'Performance' && <div className="flex h-6 items-center px-2">Day / Week / Month / Year · Paper and Backtest stay separate · {wf?.label ?? 'Not enough evidence'}</div>}
        {dock === 'Kill Switch' && (
          <div className="px-2 py-1">
            <div className="text-[#E0A526]">{killed ? `Locked after step ${killStep}` : 'Armed'}</div>
            {KILL_SWITCH_STEPS.map((step, i) => <div key={step} className="h-6 leading-6">{i + 1}. {step}</div>)}
            <button className="mt-1 h-11 border border-[#E2603F] px-3 text-[#E2603F]" onMouseDown={onKill} onMouseUp={onCancel} onTouchStart={onKill} onTouchEnd={onCancel}>
              Hold Emergency Stop All
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
