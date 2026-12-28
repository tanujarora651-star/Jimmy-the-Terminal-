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
      if (side === 'LONG') {
        assert.ok(setup.sl < setup.entry && setup.entry < setup.tps[0] && setup.tps[0] < setup.tps[1] && setup.tps[1] < setup.tps[2])
        assert.ok(setup.liq < setup.sl)
      } else {
        assert.ok(setup.sl > setup.entry && setup.entry > setup.tps[0] && setup.tps[0] > setup.tps[1] && setup.tps[1] > setup.tps[2])
        assert.ok(setup.liq > setup.sl)
      }
      const mark = rows.at(-1)!.close
      assert.ok(Math.abs(setup.entry - mark) <= Math.max(mark * 0.05, 8))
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
  assert.ok(Math.abs(setup.entry - mark) <= 0.35 * a + 1e-6)
  assert.equal(setup.status, 'ARMED')
  assert.ok(setup.sl < setup.entry && setup.entry < setup.tps[0])
  const { refreshLockedSetup } = await import('./setup.ts')
  const frozen = refreshLockedSetup(setup, setup.entry, a, setup.governor, setup.createdAt + 60_000, 15 * 60_000)
  assert.equal(frozen.entry, setup.entry)
  assert.equal(frozen.sl, setup.sl)
  assert.deepEqual(frozen.tps, setup.tps)
  assert.equal(frozen.status, 'ARMED')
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
