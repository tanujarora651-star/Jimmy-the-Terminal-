import assert from 'node:assert/strict'
import { test } from 'node:test'
import { INDICATORS, defaultsFor } from './prime/indicators.ts'
import {
  LAYOUT_KEY, MAX_PRESETS, addPreset, applyPreset, chartOf, cleanName, cleanView, defaultStore, exportPresets, importPresets, loadStore, matches, rangeOf, removePreset, renamePreset, resetChart, saveStore, toMarket, updatePreset, viewFor, viewOf, withChart, withView, type Store,
} from './layout.ts'

const c = { markets: ['BTC', 'ETH', 'PAXG'], phone: true }
function shelf(start: Record<string, string> = {}) {
  const data = new Map(Object.entries(start))
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
}
const ok = (x: Store | string): Store => {
  if (typeof x === 'string') throw new Error(x)
  return x
}

test('a layout comes back exactly as it was left, and holds no price or moment', () => {
  const s = shelf()
  let store = withChart(defaultStore(c), { tf: '4h', grid: false, log: true, tall: true, sizes: { rsi: 0.4 }, on: { ...defaultsFor(true), rsi: true, ema9: false } })
  store = withView(withView(store, 'BTC|4h', { bars: 40, right: -12.5 }), 'BTC|4h:replay', { bars: 90, right: 3 })
  store = { ...ok(addPreset(store, 'Mine')), tab: 'journal', trigger: 'early' }
  assert.equal(saveStore(s, store), true)
  assert.deepEqual(loadStore(s, c), { store, from: 'saved', locked: false })
  assert.ok(!/"(time|price|from|to|until|last)"/.test(s.data.get(LAYOUT_KEY)!))
})

test('the first PRIME settings move over, one old switch to each of its parts', () => {
  const old = shelf({ 'jimmy.prime.overlays': JSON.stringify({ ema: false, levels: true, patterns: true, volProfile: true, plan: false }), 'jimmy.prime.view': JSON.stringify({ market: 'ETH', tf: '1h', trigger: 'early' }) })
  const { store, from } = loadStore(old, c)
  assert.equal(from, 'migrated')
  assert.deepEqual([store.market, chartOf(store).tf, store.trigger], ['ETH', '1h', 'early'])
  const on = chartOf(store).on
  assert.deepEqual([on.ema9, on.ema20, on.vwap, on.levels, on.dayprofile, on.structure, on.profile, on.plan], [false, false, false, true, true, true, true, false])
  assert.equal(on.blackbox, true) // Not in the old settings, so the standard stays.
  assert.equal(old.data.size, 2) // Reading deletes nothing.
  saveStore(old, withChart(store, { tf: '1d' }))
  assert.equal(chartOf(loadStore(old, c).store).tf, '1d') // Once saved, the old keys no longer count.
})

test('damaged or hostile storage gives a usable layout', () => {
  for (const text of ['', '{', 'null', '[]', '7', '{"version":1}', '{"version":"1"}', '{"version":1,"charts":[],"presets":{},"market":5}', '{"version":1,"market":"__proto__","charts":{"__proto__":{"tf":"1h"}}}']) {
    const { store } = loadStore(shelf({ [LAYOUT_KEY]: text }), c)
    assert.deepEqual(store, defaultStore(c), text)
  }
  const bad = { version: 1, market: 'DOGE', tab: 'x', trigger: 'always', charts: { BTC: { tf: '3m', on: { ema9: 'yes', rsi: true, buy: true }, sizes: { rsi: 1e9, cvd: 0.3, x: 1 }, grid: 0, views: { '15m': { bars: -4, right: 0 }, '1h': { bars: 50, right: 2, price: 9 }, x: { bars: 50, right: 2 } } } }, presets: [null, { name: '  ' }, { name: 'A', chart: {} }, { name: 'a', chart: {} }] }
  const { store } = loadStore(shelf({ [LAYOUT_KEY]: JSON.stringify(bad) }), c)
  const chart = chartOf(store)
  assert.deepEqual([store.market, store.tab, store.trigger, chart.tf, chart.grid], ['BTC', 'chart', 'safe', '15m', true])
  assert.deepEqual(Object.keys(chart.on).sort(), [...INDICATORS].sort())
  assert.deepEqual([chart.on.ema9, chart.on.rsi, chart.sizes, chart.views], [true, true, { cvd: 0.3 }, { '1h': { bars: 50, right: 2 } }])
  assert.deepEqual(store.presets.map((p) => p.name), ['A'])
})

test('settings of a newer version are left alone, and blocked storage does not stop the app', () => {
  assert.equal(loadStore(shelf({ [LAYOUT_KEY]: '{"version":2}' }), c).locked, true)
  const blocked = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') } }
  assert.deepEqual(loadStore(blocked, c).store, defaultStore(c))
  assert.equal(saveStore(blocked, defaultStore(c)), false)
  assert.equal(saveStore(null, defaultStore(c)), false)
})

test('every market keeps its own chart', () => {
  let s = withView(withChart(defaultStore(c), { tf: '1h', grid: false }), 'BTC|1h', { bars: 30, right: 0 })
  s = toMarket(s, 'ETH')
  assert.deepEqual([chartOf(s).tf, chartOf(s).grid, chartOf(s).views], ['1h', false, {}])
  s = withChart(s, { tf: '4h', on: { ...chartOf(s).on, rsi: true } })
  s = toMarket(s, 'BTC')
  assert.deepEqual([chartOf(s).tf, chartOf(s).on.rsi, chartOf(s).views['1h']], ['1h', false, { bars: 30, right: 0 }])
  // A view that arrives late still goes to the chart it was made on.
  s = withView(toMarket(s, 'ETH'), 'BTC|1h', { bars: 60, right: 1 })
  assert.deepEqual([s.charts.BTC!.views['1h']!.bars, s.charts.ETH!.views['1h']], [60, undefined])
  assert.equal(withView(s, 'DOGE|1h', { bars: 60, right: 1 }), s)
})

test('a view means the same on any number of candles and never leaves them', () => {
  const v = viewOf({ from: 100, to: 185 }, 181)
  assert.deepEqual(v, { bars: 85, right: 5 })
  assert.deepEqual(rangeOf(v, 181), { from: 100, to: 185 })
  assert.deepEqual(rangeOf(v, 90), { from: 9, to: 94 })
  const far = rangeOf({ bars: 20, right: -900 }, 100)
  assert.ok(far.to >= 4 && far.from < far.to)
  const ahead = rangeOf({ bars: 20, right: 800 }, 100)
  assert.ok(ahead.from <= 95)
  for (const x of [null, {}, { bars: NaN, right: 0 }, { bars: '9', right: 0 }, { bars: 9 }, { bars: 9, right: Infinity }]) assert.equal(cleanView(x), null)
})

test('a replay zoom is kept apart from the live one', () => {
  let s = withView(defaultStore(c), 'BTC|15m', { bars: 50, right: 2 })
  assert.equal(viewFor(chartOf(s), true)!.bars, 50)
  s = withView(s, 'BTC|15m:replay', { bars: 20, right: 2 })
  assert.deepEqual([viewFor(chartOf(s), true)!.bars, viewFor(chartOf(s), false)!.bars], [20, 50])
})

test('presets: save, load on another market, update, rename, delete', () => {
  let s = withView(withChart(defaultStore(c), { tf: '1h', on: { ...defaultsFor(true), rsi: true } }), 'BTC|1h', { bars: 33, right: 4 })
  s = { ...ok(addPreset(s, '  Swing   view ')), trigger: 'early' }
  const id = s.presets[0]!.id
  assert.equal(s.presets[0]!.name, 'Swing view')
  for (const name of ['', '   ', 'swing VIEW']) assert.equal(typeof addPreset(s, name), 'string')
  s = withChart(toMarket(s, 'ETH'), { tf: '5m', on: { ...defaultsFor(true), cvd: true } })
  assert.equal(matches(s, s.presets[0]!), false)
  s = applyPreset(s, id)
  assert.ok(matches(s, s.presets[0]!))
  assert.deepEqual([s.market, s.trigger, chartOf(s).tf, chartOf(s).on.rsi, chartOf(s).on.cvd, chartOf(s).views['1h']], ['ETH', 'early', '1h', true, false, { bars: 33, right: 4 }])
  const before = JSON.stringify(s.presets)
  s = withChart(s, { on: { ...chartOf(s).on, fvg: true } })
  assert.equal(JSON.stringify(s.presets), before) // Changing the chart does not change the preset.
  s = updatePreset(s, id)
  assert.equal(s.presets[0]!.chart.on.fvg, true)
  s = ok(addPreset(s, 'Two'))
  assert.equal(typeof renamePreset(s, id, 'two'), 'string')
  s = ok(renamePreset(s, id, 'Swing View'))
  const chart = chartOf(s)
  s = removePreset(s, id)
  assert.deepEqual([s.presets.map((p) => p.name), chartOf(s)], [['Two'], chart])
  for (let i = s.presets.length; i < MAX_PRESETS; i++) s = ok(addPreset(s, `n${i}`))
  assert.equal(new Set(s.presets.map((p) => p.id)).size, MAX_PRESETS)
  assert.equal(typeof addPreset(s, 'one more'), 'string')
})

test('reset touches this market only', () => {
  let s = ok(addPreset({ ...withChart(defaultStore(c), { tf: '1d', log: true }), trigger: 'early' }, 'Keep'))
  s = resetChart(toMarket(s, 'ETH'), false)
  assert.deepEqual([chartOf(s).tf, chartOf(s).log, chartOf(s).on], ['15m', false, defaultsFor(false)])
  assert.deepEqual([s.charts.BTC!.tf, s.presets.length, s.trigger], ['1d', 1, 'early'])
})

test('export and import: a round trip, clashes, and files that are refused', () => {
  const s = ok(addPreset(withChart(defaultStore(c), { tf: '4h' }), 'A'))
  const text = exportPresets(s)
  const got = importPresets(s, text, true)
  if (typeof got === 'string') throw new Error(got)
  assert.deepEqual(got.store.presets.map((p) => [p.name, p.chart.tf]), [['A', '4h'], ['A (2)', '4h']])
  assert.notEqual(got.store.presets[0]!.id, got.store.presets[1]!.id)
  assert.deepEqual(got.store.charts, s.charts)
  const file = JSON.parse(text) as Record<string, unknown>
  for (const bad of ['', 'hello', '[]', '{}', JSON.stringify({ ...file, app: 'x' }), JSON.stringify({ ...file, version: 9 }), JSON.stringify({ ...file, presets: [] }), JSON.stringify({ ...file, presets: [3] }), ' '.repeat(200_001)]) assert.equal(typeof importPresets(s, bad, true), 'string')
  const odd = importPresets(s, JSON.stringify({ ...file, trigger: 'early', charts: { BTC: {} }, presets: [{ name: 'B', trigger: 'early', chart: { tf: '1h', on: { rsi: true }, entry: 5 } }, { name: '', chart: {} }] }), true)
  if (typeof odd === 'string') throw new Error(odd)
  assert.deepEqual([odd.added, odd.skipped, odd.store.trigger, Object.keys(odd.store.presets[1]!.chart).sort()], [1, 1, 'safe', ['grid', 'log', 'on', 'sizes', 'tall', 'tf']])
  assert.equal(cleanName('a\u0000\n b<i>'), 'a b<i>')
})
