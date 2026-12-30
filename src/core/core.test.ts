import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cvdFromTrades, sortEvents, type MarketEvent } from './events.ts'
import { govern } from './governor.ts'
import { walkForward } from './walkforward.ts'
import type { Candle } from './events.ts'

function candles(n: number): Candle[] {
  const out: Candle[] = []
  let px = 100
  for (let i = 0; i < n; i++) {
    px += Math.sin(i / 5)
    out.push({ time: i * 60_000, open: px, high: px + 1, low: px - 1, close: px + 0.2, volume: 10 + (i % 5) })
  }
  return out
}

test('event replay is deterministic', () => {
  const events: MarketEvent[] = [
    { seq: 2, tsExch: 2, tsRecv: 3, venue: 'BIN', sym: 'BTC', body: { kind: 'trade', price: 2, qty: 1, side: 'sell' } },
    { seq: 1, tsExch: 1, tsRecv: 2, venue: 'OKX', sym: 'BTC', body: { kind: 'trade', price: 1, qty: 2, side: 'buy' } },
  ]
  const a = sortEvents(events)
  const b = sortEvents([...events].reverse())
  assert.deepEqual(a.map((e) => e.seq), b.map((e) => e.seq))
  assert.equal(cvdFromTrades([{ qty: 2, side: 'buy' }, { qty: 1, side: 'sell' }]), 1)
})

test('governor never exceeds 50x, 0.5% risk, or daily lock', () => {
  const base = {
    equity: 10000,
    entry: 100,
    stop: 99,
    side: 'LONG' as const,
    requestedLeverage: 125,
    regime: 'Trend' as const,
    openRiskPct: 0,
    correlatedSameDirection: false,
    dayPnlPct: 0,
    weekPnlPct: 0,
    peakDrawdownPct: 0,
    lossStreak: 0,
    paperOnly: false,
  }
  const ok = govern(base)
  assert.ok(ok.leverage <= 50)
  assert.ok(ok.riskPct <= 0.5)
  const locked = govern({ ...base, dayPnlPct: -2 })
  assert.equal(locked.action, 'VETO')
  assert.equal(locked.qty, 0)
  const wild = govern({ ...base, requestedLeverage: 1000, regime: 'Volatility Expansion' })
  assert.ok(wild.leverage <= 5)
})

test('random-entry walk-forward returns a finite sample label', () => {
  const result = walkForward(candles(240), 7)
  assert.ok(Number.isFinite(result.oosExpectancy))
  assert.ok(result.trades > 0)
  assert.equal(result.label, 'Not enough evidence')
  assert.ok(result.equity.length > 1)
  assert.ok(result.winRate >= 0 && result.winRate <= 1)
})

function trend(n: number, drift: number): Candle[] {
  const out: Candle[] = []
  let px = 100
  for (let i = 0; i < n; i++) {
    px += drift + Math.sin(i / 4) * 0.4
    out.push({ time: i * 60_000, open: px - drift, high: px + 1.2, low: px - 1.2, close: px, volume: 12 + (i % 4) })
  }
  return out
}

test('setup geometry keeps stop and targets on the correct side', async () => {
  const { buildSetup } = await import('./setup.ts')
  const cases = [trend(80, 0.35), trend(80, -0.35), candles(80)]
  for (const rows of cases) {
    for (const side of ['LONG', 'SHORT'] as const) {
      const setup = buildSetup({
        sym: 'BTC',
        candles: rows,
        side,
        spread: 0.05,
        feeBps: 4,
        slipBps: 2,
        funding: 0.0001,
        similarCount: 0,
        gates: [],
        governor: null,
        regime: 'Trend',
      })
      assert.ok(setup, `${side} setup missing`)
      const risk = Math.abs(setup.entry - setup.sl)
      assert.ok(Math.abs(setup.tps[0] - setup.entry) / risk >= 1.5 - 1e-9)
      assert.ok(Math.abs(setup.tps[1] - setup.entry) / risk >= 2.5 - 1e-9)
      assert.ok(Math.abs(setup.tps[2] - setup.entry) / risk >= 4 - 1e-9)
      if (setup.side === 'LONG') {
        assert.ok(setup.sl < setup.entry && setup.entry < setup.tps[0] && setup.tps[0] < setup.tps[1] && setup.tps[1] < setup.tps[2])
        assert.ok(setup.liq < setup.sl)
      } else {
        assert.ok(setup.sl > setup.entry && setup.entry > setup.tps[0] && setup.tps[0] > setup.tps[1] && setup.tps[1] > setup.tps[2])
        assert.ok(setup.liq > setup.sl)
      }
      assert.ok(Math.abs(setup.tps[1] - setup.tps[0]) / risk >= 0.99)
      assert.ok(Math.abs(setup.tps[2] - setup.tps[1]) / risk >= 1.19)
      assert.ok(setup.playbook)
      assert.ok(setup.checklist.length > 0)
    }
  }
})

test('near-mark setup arms when the governor approves', async () => {
  const { buildSetup } = await import('./setup.ts')
  const { atr, lastFinite } = await import('./math.ts')
  const rows = trend(80, 0.4)
  const setup = buildSetup({
    sym: 'BTC',
    candles: rows,
    side: 'LONG',
    spread: 0.05,
    feeBps: 4,
    slipBps: 2,
    funding: 0.0001,
    similarCount: 0,
    gates: [],
    governor: { action: 'APPROVE', leverage: 5, riskPct: 0.5, qty: 1, maxLossUsd: 50, reasons: ['ok'] },
    regime: 'Trend',
  })
  assert.ok(setup)
  const mark = rows.at(-1)!.close
  const a = lastFinite(atr(rows, 14)) || mark * 0.004
  assert.ok(setup.entryZone[0] <= setup.entryZone[1])
  assert.ok(['ARMED', 'PENDING'].includes(setup.status))
  assert.ok(setup.side === 'LONG' ? setup.sl < setup.entry && setup.entry < setup.tps[0] : setup.sl > setup.entry && setup.entry > setup.tps[0])
  const { refreshLockedSetup } = await import('./setup.ts')
  const frozen = refreshLockedSetup(setup, setup.entry, a, setup.governor, setup.createdAt + 60_000, 15 * 60_000)
  assert.equal(frozen.entry, setup.entry)
  assert.equal(frozen.sl, setup.sl)
  assert.deepEqual(frozen.tps, setup.tps)
  assert.ok(['ARMED', 'PENDING'].includes(frozen.status))
})

test('compound path and bots stay finite', async () => {
  const { compoundPlan, requiredDailyReturn, runBots } = await import('./intel.ts')
  assert.ok(requiredDailyReturn(100, 10000, 30) > 16)
  const plan = compoundPlan({ start: 100, target: 10000, days: 30, riskPct: 0.5, leverage: 5, winRate: 0.45, payoff: 1.8 })
  assert.ok(plan.survival >= 0 && plan.survival <= 1)
  assert.ok(plan.warnings.length >= 2)
  const bots = runBots(trend(80, 0.3), 0.0001)
  assert.equal(bots.length, 3)
  assert.ok(bots.every((b) => Number.isFinite(b.expectancy)))
})

test('overlay detectors find zones, gaps, and structure', async () => {
  const { buildOverlayModel, detectGaps, detectZones, nearest } = await import('./overlays.ts')
  const rows: Candle[] = []
  let px = 100
  for (let i = 0; i < 48; i++) {
    const open = px
    px += i === 20 ? 4 : Math.sin(i / 3)
    rows.push({ time: i * 60_000, open, high: Math.max(open, px) + 0.4, low: Math.min(open, px) - 0.4, close: px, volume: 10 + (i % 5) })
  }
  rows[18] = { time: 18 * 60_000, open: 104, high: 104.2, low: 102.4, close: 102.6, volume: 12 }
  rows[19] = { time: 19 * 60_000, open: 102.7, high: 108, low: 102.6, close: 107.5, volume: 30 }
  rows[22] = { time: 22 * 60_000, open: 107, high: 107.2, low: 106.4, close: 106.8, volume: 11 }
  rows[24] = { time: 24 * 60_000, open: 109, high: 110, low: 108.8, close: 109.6, volume: 11 }
  const model = buildOverlayModel(rows)
  assert.ok(detectZones(rows).some((z) => z.kind === 'buy'))
  assert.ok(detectGaps(rows).some((g) => g.side === 'bull' && g.bottom > 0))
  assert.ok(model.levels.length > 0)
  assert.ok(model.vwap.length === rows.length)
  assert.equal(nearest(model.levels, (l) => l.price, rows.at(-1)!.close, 3).length <= 3, true)
  const { timeframeBias, biasGauge, detectTrendlines, detectStructure, detectLiquidity } = await import('./overlays.ts')
  assert.ok(['Bull', 'Bear', 'Flat'].includes(timeframeBias(rows).bias))
  const up = trend(80, 0.8)
  const down = trend(80, -0.8)
  assert.notEqual(timeframeBias(up).score, timeframeBias(down).score)
  assert.ok(biasGauge([0.4, -0.2, 0.1, 0]) >= 0 && biasGauge([0.4, -0.2, 0.1, 0]) <= 100)
  assert.ok(Array.isArray(detectTrendlines(rows)))
  assert.ok(Array.isArray(detectStructure(rows)))
  assert.ok(Array.isArray(detectLiquidity(rows)))
})

test('dual brain stays honest when Claude and Grok split', async () => {
  const { runDualBrain } = await import('./brains.ts')
  const { buildSetup } = await import('./setup.ts')
  const rows = trend(80, 0.35)
  const aligned = runDualBrain({
    candles: rows,
    imbalance: 0.2,
    cvd: 12,
    funding: -0.0004,
    oiChange: 10,
    regime: 'Trend',
    newsBias: 0.4,
    highImpactNews: false,
  })
  assert.ok(aligned.claude.score >= 0 && aligned.claude.score <= 100)
  assert.ok(aligned.grok.score >= 0 && aligned.grok.score <= 100)
  const split = runDualBrain({
    candles: rows,
    imbalance: -0.25,
    cvd: -20,
    funding: 0.0006,
    oiChange: 8,
    regime: 'Trend',
    newsBias: 0.5,
    highImpactNews: false,
  })
  if (!split.aligned) {
    assert.equal(split.label, 'SPLIT / CONFLICT')
    assert.equal(split.direction, 'WAIT')
    const setup = buildSetup({
      sym: 'BTC',
      candles: rows,
      side: 'LONG',
      spread: 0.05,
      feeBps: 4,
      slipBps: 2,
      funding: 0.0001,
      similarCount: 0,
      gates: [],
      governor: { action: 'APPROVE', leverage: 5, riskPct: 0.5, qty: 1, maxLossUsd: 50, reasons: ['ok'] },
      regime: 'Trend',
      brains: split,
    })
    assert.ok(setup)
    assert.ok(['PENDING', 'ARMED', 'WATCH'].includes(setup.status))
  }
  if (aligned.aligned) {
    const setup = buildSetup({
      sym: 'BTC',
      candles: rows,
      side: aligned.direction === 'SHORT' ? 'SHORT' : 'LONG',
      spread: 0.05,
      feeBps: 4,
      slipBps: 2,
      funding: 0.0001,
      similarCount: 0,
      gates: [],
      governor: { action: 'APPROVE', leverage: 5, riskPct: 0.5, qty: 1, maxLossUsd: 50, reasons: ['ok'] },
      regime: 'Trend',
      brains: aligned,
    })
    assert.ok(setup)
    assert.equal(setup.brains?.aligned, true)
  }
})

test('sprint compounding math stays honest and scale-out protects the runner', async () => {
  const { compoundingImpact, sprintAllowsArm, sprintProgress, winStreak } = await import('./sprint.ts')
  const impact = compoundingImpact({ equity: 100, riskUsd: 12, entry: 100, sl: 99, tps: [101.5, 102.5, 104] })
  assert.equal(impact.tp1.toFixed(0), '118')
  assert.equal(impact.tp2.toFixed(0), '130')
  assert.equal(impact.tp3.toFixed(0), '148')
  assert.ok(impact.winsToTarget > 0)
  assert.equal(sprintAllowsArm(2.4, true), false)
  assert.equal(sprintAllowsArm(2.6, true), true)
  assert.ok(sprintProgress(100).requiredDaily > 16)
  assert.equal(winStreak([2, 1, -1]), 2)
  const { markBook, emptyBook, openPaper } = await import('./paper.ts')
  const opened = openPaper(emptyBook(), { id: 's1', sym: 'BTC', side: 'LONG', entry: 100, qty: 1, leverage: 5, sl: 99, tps: [101.5, 102.5, 104], openedAt: 1, riskUsd: 12 })
  const afterTp1 = markBook(opened, { BTC: 101.5 }, 'Trend')
  assert.equal(afterTp1.positions[0]?.hitTp1, true)
  assert.ok((afterTp1.positions[0]?.qty ?? 0) < 1)
  assert.equal(afterTp1.positions[0]?.sl, 100)
})

test('timeframe guard rejects a 15m series on a 5m chart', async () => {
  const { candlesMatchTimeframe, candleStepMs, candleFitsSeries } = await import('../venues/tfguard.ts')
  const five = Array.from({ length: 8 }, (_, i) => ({ time: i * 300_000 }))
  const fifteen = Array.from({ length: 8 }, (_, i) => ({ time: i * 900_000 }))
  assert.equal(candleStepMs(five), 300_000)
  assert.equal(candlesMatchTimeframe(five, '5m'), true)
  assert.equal(candlesMatchTimeframe(fifteen, '5m'), false)
  assert.equal(candlesMatchTimeframe(fifteen, '15m'), true)
  assert.equal(candleFitsSeries(7 * 300_000, 7 * 300_000, '5m'), true)
  assert.equal(candleFitsSeries(7 * 300_000, 8 * 300_000, '5m'), true)
  assert.equal(candleFitsSeries(7 * 300_000, 7 * 300_000 + 60_000, '5m'), false)
  const { formatPrice } = await import('../venues/tfguard.ts')
  assert.equal(formatPrice('BTC', 48181.6), '48181.6')
  assert.equal(formatPrice('ETH', 1532.05), '1532.05')
  assert.equal(formatPrice('SOL', 58.123), '58.123')
})

test('candle sanitizer drops bad bars and keeps time ordered', async () => {
  const { sanitizeCandles } = await import('../venues/bars.ts')
  const clean = sanitizeCandles([
    { time: 300_000, open: 2, high: 3, low: 1, close: 2, volume: 1 },
    { time: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 },
    { time: 300_000, open: 2, high: 4, low: 1, close: 3, volume: 2 },
    { time: 600_000, open: Number.NaN, high: 1, low: 1, close: 1, volume: 1 },
  ])
  assert.equal(clean.length, 1)
  assert.equal(clean[0]?.close, 3)
})

test('structural setups keep spaced targets and invalidate on the stop', async () => {
  const { buildSetup, refreshLockedSetup } = await import('./setup.ts')
  const rows = trend(90, 0.45)
  const setup = buildSetup({
    sym: 'BTC',
    candles: rows,
    side: 'LONG',
    spread: 0.05,
    feeBps: 4,
    slipBps: 2,
    funding: 0.0001,
    similarCount: 0,
    gates: [],
    governor: { action: 'APPROVE', leverage: 5, riskPct: 0.5, qty: 1, maxLossUsd: 50, reasons: ['ok'] },
    regime: 'Trend',
    tf: '15m',
    mark: rows.at(-1)!.close,
  })
  assert.ok(setup)
  const risk = Math.abs(setup.entry - setup.sl)
  assert.ok(Math.abs(setup.tps[0] - setup.entry) >= 1.5 * risk - 1e-6)
  assert.ok(Math.abs(setup.tps[1] - setup.tps[0]) >= 1.0 * risk - 1e-6)
  assert.ok(Math.abs(setup.tps[2] - setup.tps[1]) >= 1.2 * risk - 1e-6)
  assert.ok(setup.side === 'LONG' ? setup.liq < setup.sl : setup.liq > setup.sl)
  assert.ok(['Zone / FVG Pullback', 'Liquidity Sweep Reversal', 'Trend Continuation'].includes(setup.playbook))
  const dead = refreshLockedSetup(setup, setup.sl, risk, setup.governor, setup.createdAt + 60_000, 15 * 60_000)
  assert.equal(dead.state, 'INVALIDATED')
  assert.equal(dead.timing, 'INVALIDATED')
  const waitingMark = setup.side === 'LONG' ? (setup.entryZone[0] + setup.sl) / 2 : (setup.entryZone[1] + setup.sl) / 2
  const outsideZone = setup.side === 'LONG' ? waitingMark < setup.entryZone[0] && waitingMark > setup.sl : waitingMark > setup.entryZone[1] && waitingMark < setup.sl
  if (outsideZone) {
    const waiting = refreshLockedSetup(setup, waitingMark, risk, setup.governor, setup.createdAt + 60_000, 15 * 60_000)
    assert.equal(waiting.timing, 'WAIT')
  }
  const live = refreshLockedSetup(setup, (setup.entryZone[0] + setup.entryZone[1]) / 2, risk, setup.governor, setup.createdAt + 60_000, 15 * 60_000)
  assert.equal(live.timing, 'ACTIVE')
})

test('live entry status follows the zone, the chase, and an open trade', async () => {
  const { buildSetup, classifyEntry } = await import('./setup.ts')
  const rows = trend(90, 0.4)
  const setup = buildSetup({
    sym: 'ETH',
    candles: rows,
    side: 'LONG',
    spread: 0.05,
    feeBps: 4,
    slipBps: 2,
    funding: 0,
    similarCount: 0,
    gates: [],
    governor: { action: 'APPROVE', leverage: 5, riskPct: 0.5, qty: 1, maxLossUsd: 50, reasons: ['ok'] },
    regime: 'Trend',
    tf: '15m',
    mark: rows.at(-1)!.close,
  })
  assert.ok(setup)
  const mid = (setup.entryZone[0] + setup.entryZone[1]) / 2
  assert.equal(classifyEntry(setup, mid).status, 'ENTRY OPEN')
  assert.match(classifyEntry(setup, mid).detail, /Entry still possible/)
  const risk = Math.abs(setup.entry - setup.sl)
  const missedMark = setup.side === 'LONG' ? setup.entry + risk * 0.6 : setup.entry - risk * 0.6
  const missedOutside = setup.side === 'LONG' ? missedMark > setup.entryZone[1] : missedMark < setup.entryZone[0]
  if (missedOutside && (setup.side === 'LONG' ? missedMark < setup.tps[0] : missedMark > setup.tps[0])) {
    assert.equal(classifyEntry(setup, missedMark).status, "MISSED · DON'T CHASE")
  }
  assert.equal(classifyEntry(setup, setup.sl).status, 'INVALIDATED')
  const trade = classifyEntry(setup, mid, { side: setup.side, entry: setup.entry, sl: setup.sl, hitTp1: true })
  assert.equal(trade.status, 'IN TRADE')
  assert.match(trade.detail, /TP1 hit/)
})

test('venue loader prefers futures and only then spot', async () => {
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../venues/fetch.ts', import.meta.url), 'utf8'))
  assert.match(src, /loadPerp\('https:\/\/www\.binance\.com'/)
  assert.match(src, /attempt < 2/)
  assert.doesNotMatch(src, /Promise\.any/)
  assert.doesNotMatch(src, /fapi\.binance\.com/)
  assert.match(src, /market: 'PERP'/)
  assert.match(src, /market: 'SPOT'/)
})

test('paper book opens and closes a stop', async () => {
  const { closePaper, emptyBook, openPaper } = await import('./paper.ts')
  const opened = openPaper(emptyBook(), {
    id: 't1',
    sym: 'BTC',
    side: 'LONG',
    entry: 100,
    qty: 1,
    leverage: 5,
    sl: 99,
    tps: [102, 103, 104],
    openedAt: 1,
    riskUsd: 50,
  })
  const closed = closePaper(opened, 't1', 99, 'SL', 'Trend')
  assert.equal(closed.positions.length, 0)
  assert.equal(closed.history[0]?.reason, 'SL')
})

test('a pullback setup is never built on a zone price already broke', async () => {
  const { buildSetup } = await import('./setup.ts')
  const governor = { action: 'APPROVE' as const, leverage: 5, riskPct: 0.5, qty: 1, maxLossUsd: 50, reasons: ['ok'] }
  let seed = 11
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  for (let run = 0; run < 200; run++) {
    let px = 48000
    const rows: Candle[] = Array.from({ length: 120 }, (_, i) => {
      const open = px
      px += rnd() * 320
      return { time: i * 900_000, open, high: Math.max(open, px) + 40, low: Math.min(open, px) - 40, close: px, volume: 10 }
    })
    const mark = rows.at(-1)!.close
    const setup = buildSetup({ sym: 'BTC', candles: rows, side: 'LONG', spread: 1, feeBps: 4, slipBps: 2, funding: 0, similarCount: 0, gates: [], governor, regime: 'Range', tf: '15m', mark })
    if (!setup) continue
    assert.ok(setup.side === 'LONG' ? mark > setup.sl : mark < setup.sl, `${setup.side} already stopped: mark ${mark} sl ${setup.sl}`)
    if (setup.playbook === 'Zone / FVG Pullback') assert.ok(setup.side === 'LONG' ? mark > setup.entryZone[0] : mark < setup.entryZone[1])
  }
})

test('a setup against the brains is blocked, not open', async () => {
  const { buildSetup, classifyEntry, refreshLockedSetup } = await import('./setup.ts')
  const { runDualBrain } = await import('./brains.ts')
  const rows = trend(90, 0.4)
  const base = runDualBrain({ candles: rows, imbalance: 0.2, cvd: 12, funding: 0, oiChange: 0, regime: 'Trend', newsBias: 0, highImpactNews: false })
  const governor = { action: 'APPROVE' as const, leverage: 5, riskPct: 0.5, qty: 1, maxLossUsd: 50, reasons: ['ok'] }
  const setup = buildSetup({ sym: 'BTC', candles: rows, side: 'LONG', spread: 0.05, feeBps: 4, slipBps: 2, funding: 0, similarCount: 0, gates: [], governor, regime: 'Trend', tf: '15m', mark: rows.at(-1)!.close })
  assert.ok(setup)
  const against = { ...setup, brains: { ...base, direction: setup.side === 'LONG' ? ('SHORT' as const) : ('LONG' as const) } }
  const mid = (setup.entryZone[0] + setup.entryZone[1]) / 2
  assert.equal(classifyEntry(against, mid).status, 'BLOCKED')
  assert.equal(refreshLockedSetup(against, mid, 1, governor, setup.createdAt, 900_000).timing, 'WAIT')
  assert.equal(classifyEntry({ ...setup, brains: { ...base, direction: setup.side } }, mid).status, 'ENTRY OPEN')
})

test('a setup waiting for its pullback is not hit or missed before entry', async () => {
  const { buildSetup, classifyEntry, refreshLockedSetup } = await import('./setup.ts')
  const governor = { action: 'APPROVE' as const, leverage: 5, riskPct: 0.5, qty: 1, maxLossUsd: 50, reasons: ['ok'] }
  let seed = 5
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  let waiting = 0
  for (let run = 0; run < 300; run++) {
    let px = 59
    const rows: Candle[] = Array.from({ length: 180 }, (_, i) => {
      const open = px
      px += rnd() * 0.35
      return { time: i * 900_000, open, high: Math.max(open, px) + 0.05, low: Math.min(open, px) - 0.05, close: px, volume: 10 }
    })
    const setup = buildSetup({ sym: 'SOL', candles: rows, side: 'LONG', spread: 0.001, feeBps: 4, slipBps: 2, funding: 0, similarCount: 0, gates: [], governor, regime: 'Range', tf: '15m', mark: px })
    if (!setup) continue
    const view = classifyEntry(setup, px)
    assert.ok(['ENTRY OPEN', 'WAIT FOR ENTRY'].includes(view.status), `${view.status} at creation`)
    if (view.status !== 'WAIT FOR ENTRY') continue
    waiting += 1
    // Entering the zone opens it, and only then can it run to target.
    const mid = (setup.entryZone[0] + setup.entryZone[1]) / 2
    const entered = refreshLockedSetup(setup, mid, 1, governor, setup.createdAt, 900_000)
    assert.equal(classifyEntry(entered, mid).status, 'ENTRY OPEN')
    assert.equal(classifyEntry(entered, setup.tps[0]).status, 'TP HIT')
  }
  assert.ok(waiting > 20)
})
