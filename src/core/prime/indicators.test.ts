import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChartOverlays, type OverlayDrawFlags } from '../../components/ChartOverlays.ts'
import { loadPrimeHistory } from '../../venues/prime.ts'
import type { Candle } from '../events.ts'
import type { OverlayModel } from '../overlays.ts'
import { DAY, HOUR, M15 } from './bars.ts'
import { ABOUT, GROUPS, INDICATORS, NOTHING, ON_PRICE, PANES, allOnPrice, defaultsFor, onCandles, rsi, sessionVwap, whyNot, type Available, type IndicatorId } from './indicators.ts'
import { Market } from './market.ts'

const T0 = Date.UTC(2024, 0, 1)
// Made-up candles, for these tests only.
const rows: Candle[] = Array.from({ length: 300 }, (_, i) => {
  const close = 1000 + 60 * Math.sin(i / 9) + (i % 7) * 3
  return { time: T0 + i * M15, open: close - 2, high: close + 6, low: close - 7, close, volume: 5 + (i % 5), buyVolume: 3 }
})

/** Draws with the real chart code on a sheet that only writes down what it is asked to paint. */
function painted(ids: IndicatorId[], older?: Partial<OverlayDrawFlags>): string[] {
  const on = (id: IndicatorId) => ids.includes(id)
  const list = rows.slice(-120)
  const t = (i: number) => list[i]!.time
  const values = (d: number) => list.map((c) => c.close + d)
  const model: OverlayModel = {
    boxes: [{ id: 'b', state: 'BUY', top: 990, bottom: 980, from: t(20), zones: [{ side: 1, top: 992, bottom: 980, from: t(10), known: 0, kind: 'OB', scale: 'chart' }], signalTime: 0, signalIndex: 0, tapIndex: null, tapTime: null, entry: 990, stop: 970, target: 1030 }] as unknown as OverlayModel['boxes'],
    zones: [{ kind: 'sell', top: 1052, bottom: 1044, time: t(30), label: 'zone' }], gaps: [{ side: 'bull', top: 1050, bottom: 1043, time: t(40), fill: 'fresh' }],
    levels: [{ price: 1048, label: 'Prev day high', strength: 1 }, { price: 1049, label: 'Prev day POC est.', strength: 1, volume: true }],
    fibs: [{ side: 'bear', top: 1060, bottom: 1054, time: t(25), label: '1H fib' }], channel: { t1: t(5), p1: 1040, t2: t(60), p2: 1030, offset: -40 },
    trends: [{ t1: t(5), p1: 1000, t2: t(60), p2: 1020, kind: 'support' }], pattern: null, structure: [{ kind: 'BOS', time: t(50), price: 1047, side: 'bull' }],
    liquidity: [{ kind: 'EQH', time: t(70), price: 1046, label: 'stops?' }], ema: [{ period: 9, values: values(1) }, { period: 20, values: values(2) }], vwap: values(3), profile: [{ price: 1000, volume: 3 }, { price: 1010, volume: 8 }], poc: 1010,
  }
  const flags: OverlayDrawFlags = {
    plan: false, blackbox: on('blackbox'), zones: on('zones'), fvg: on('fvg'), levels: on('levels'), trendlines: on('trendlines'), patterns: on('structure'), liquidity: on('liquidity'), volProfile: on('profile'), ema: false,
    each: { ema9: on('ema9'), ema20: on('ema20'), vwap: on('vwap'), dayprofile: on('dayprofile'), fib: on('fib'), channel: on('channel') },
    ...older,
  }
  const log: string[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get: (_, name: string) => name === 'measureText' ? (x: string) => ({ width: x.length * 6 }) : name in state ? state[name] : (...args: unknown[]) => { if (!['save', 'restore', 'beginPath'].includes(name)) log.push(`${name}(${args.map((a) => (typeof a === 'number' ? a.toFixed(2) : String(a))).join()})`) },
    set: (_, name: string, value) => { state[name] = value; return true },
  })
  const overlay = new ChartOverlays()
  overlay.chart = { timeScale: () => ({ timeToCoordinate: (s: number) => ((s * 1000 - t(0)) / M15) * 12 }) } as never
  overlay.series = { priceToCoordinate: (p: number) => (1100 - p) * 4 } as never
  overlay.setModel(model, flags, list)
  overlay.paneViews()[0]!.renderer()!.draw({ useBitmapCoordinateSpace: (fn: (scope: unknown) => void) => fn({ context: ctx, horizontalPixelRatio: 1, verticalPixelRatio: 1, bitmapSize: { width: 1440, height: 800 } }) } as never)
  return [...log, ...overlay.labels.map((l) => `label ${l.text} at ${l.y}`)]
}

test('each indicator on the price paints itself, and turning on the others never removes it', () => {
  const drawn = ON_PRICE.filter((id) => id !== 'plan' && id !== 'trades') // These two are drawn by other parts of the chart. The browser test covers them.
  const all = painted([...drawn])
  assert.deepEqual(painted([]), [])
  const count = (list: string[], x: string) => list.filter((y) => y === x).length
  for (const id of drawn) {
    const alone = painted([id])
    assert.ok(alone.length > 0, `${id} paints nothing`)
    for (const op of new Set(alone)) assert.ok(count(all, op) >= count(alone, op), `${id} lost ${op}`)
    const rest = painted(drawn.filter((x) => x !== id))
    for (const op of new Set(rest)) assert.ok(count(all, op) >= count(rest, op))
    assert.equal(all.length, rest.length + alone.length, `${id} is tied to another indicator`)
  }
})

test('the chart of the other workspaces still draws both averages and VWAP with its one switch', () => {
  const lines = (log: string[]) => log.filter((x) => x === 'stroke()').length
  const one = painted([], { each: undefined, ema: true })
  assert.equal(lines(one), 3)
  assert.deepEqual(painted([], { each: undefined, ema: false }), [])
  // Its levels stay in one group, the two nearest to the price with their strength.
  assert.deepEqual(painted([], { each: undefined, levels: true }).filter((x) => x.startsWith('label')).map((x) => x.split(' at ')[0]).sort(), ['label Prev day POC est. 1049.0 · 1', 'label Prev day high 1048.0 · 1'].sort())
})

test('every indicator has a name, an explanation and one place in the list', () => {
  assert.deepEqual(GROUPS.flatMap((g) => g.ids).sort(), [...INDICATORS].sort())
  assert.equal(new Set(INDICATORS.map((id) => ABOUT[id].label)).size, INDICATORS.length)
  for (const id of ['dayprofile', 'profile', 'liquidity'] as const) assert.match(ABOUT[id].label, /est\./)
  const full = allOnPrice({ ...NOTHING, rsi: true })
  assert.deepEqual([ON_PRICE.every((id) => full[id]), full.rsi, PANES.filter((id) => full[id]).length], [true, true, 1])
  assert.equal(defaultsFor(true).zones, false)
})

test('an indicator without data gives the reason', () => {
  const have: Available = { kind: 'PERP', step: M15, closed: 179, sides: true, oi: 'ok', funding: 'ok', replay: false, yesterday: true }
  for (const id of INDICATORS) assert.equal(whyNot(id, have), '', id)
  const why = (id: IndicatorId, other: Partial<Available>) => whyNot(id, { ...have, ...other })
  assert.match(why('oi', { kind: 'SPOT' }), /Spot/)
  assert.match(why('funding', { kind: 'SPOT' }), /Spot/)
  assert.match(why('oi', { oi: 'none' }), /no history/)
  assert.match(why('funding', { funding: 'loading' }), /Loading/)
  assert.match(why('oi', { step: 60_000 }), /5-minute/)
  assert.match(why('funding', { replay: true }), /replay/)
  assert.match(why('vwap', { step: DAY }), /shorter/)
  assert.match(why('rsi', { closed: 15 }), /16/)
  assert.match(why('cvd', { sides: false }), /who bought/)
  assert.match(why('dayprofile', { yesterday: false }), /missing/)
})

test('RSI on the chart is the same figure the engine works out', () => {
  const market = new Market(M15)
  const values = rsi(rows.map((c) => c.close))
  rows.forEach((c, i) => {
    market.push(c)
    if (Number.isFinite(market.rsi)) assert.ok(Math.abs(market.rsi - values[i]!) < 1e-9, `candle ${i}`)
  })
  assert.equal(values.findIndex(Number.isFinite), 14)
  assert.deepEqual([rsi(Array.from({ length: 20 }, (_, i) => i)).at(-1), rsi(Array.from({ length: 20 }, (_, i) => -i)).at(-1)], [100, 0])
})

test('VWAP starts at midnight, and a day with a hole stays empty', () => {
  const by = (list: Candle[]) => list.reduce((a, c) => a + ((c.high + c.low + c.close) / 3) * c.volume, 0) / list.reduce((a, c) => a + c.volume, 0)
  const hour = (i: number): Candle => ({ ...rows[i * 4]!, time: T0 + i * HOUR })
  const chart = Array.from({ length: 40 }, (_, i) => hour(i)).slice(5)
  const values = sessionVwap(rows, M15, chart, HOUR)
  assert.ok(Math.abs(values[0]! - by(rows.slice(0, 24))) < 1e-9) // 06:00, from 24 candles although the chart starts at 05:00.
  assert.ok(Math.abs(values[19]! - by(rows.slice(96, 100))) < 1e-9) // 01:00 the next day counts one hour.
  const hole = sessionVwap(rows.filter((_, i) => i !== 50), M15, chart, HOUR)
  assert.ok(Number.isFinite(hole[6]!) && Number.isNaN(hole[8]!) && Number.isFinite(hole[19]!))
  assert.ok(sessionVwap(rows.slice(10), M15, chart, HOUR).slice(0, 18).every(Number.isNaN))
})

test('reported figures sit on their own candle and gaps stay gaps', () => {
  const list = rows.slice(0, 8)
  assert.deepEqual(onCandles([{ time: T0 + M15 - 9, value: 1 }, { time: T0 + 3 * M15 + 5, value: 2 }, { time: T0 + 3 * M15 + 9, value: 3 }, { time: T0 - DAY, value: 4 }, { time: T0 + 5 * M15, value: NaN }], list, M15), [{ time: T0 + M15, value: 1 }, { time: T0 + 3 * M15, value: 3 }])
})

test('open interest and funding come from the same contract, and a failure stays empty', async () => {
  const real = globalThis.fetch
  const asked: string[] = []
  const source = { kind: 'PERP' as const, symbol: 'XAUUSDT', base: 'https://x.test/fapi/v1', label: '' }
  try {
    globalThis.fetch = (async (u: string) => { asked.push(String(u)); return new Response(JSON.stringify(String(u).includes('openInterest') ? [{ timestamp: T0, sumOpenInterest: '12.5' }, { timestamp: T0 + 1, sumOpenInterest: '0' }] : [{ fundingTime: T0, fundingRate: '-0.0001' }, { fundingTime: T0 + 2, fundingRate: '' }])) }) as typeof fetch
    assert.deepEqual(await loadPrimeHistory(source, '1h'), { oi: [{ time: T0, value: 12.5 }], funding: [{ time: T0, value: -0.0001 }] })
    assert.ok(asked.length === 2 && asked.every((u) => u.includes('symbol=XAUUSDT')))
    assert.deepEqual(await loadPrimeHistory({ ...source, kind: 'SPOT' }, '1h'), { oi: [], funding: [] })
    assert.equal(asked.length, 2)
    globalThis.fetch = (async () => { throw new Error('down') }) as typeof fetch
    assert.deepEqual(await loadPrimeHistory(source, '1h'), { oi: [], funding: [] })
  } finally {
    globalThis.fetch = real
  }
})
