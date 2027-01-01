import { INDICATORS, PANES, defaultsFor, type IndicatorId, type IndicatorSet, type PaneId } from './prime/indicators.ts'

/**
 * What a person set up on a chart, saved on this device. Only settings are stored: no price, no time and no result,
 * so an old layout can never be mistaken for live data. Anything read back is checked field by field.
 */
export const LAYOUT_KEY = 'jimmy.layout.prime'
export const VERSION = 1
const OLD_OVERLAYS = 'jimmy.prime.overlays'
const OLD_VIEW = 'jimmy.prime.view'
export const MAX_PRESETS = 20
export const MAX_NAME = 32
const MAX_FILE = 200_000

export const FRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const
export type Frame = (typeof FRAMES)[number]
export const PRIME_TABS = ['chart', 'plans', 'risk', 'journal', 'tests'] as const
export type PrimeTab = (typeof PRIME_TABS)[number]

/** Zoom and scroll, counted in candles from the newest one. It fits live and replay without storing a moment. */
export interface View { bars: number; right: number }

export interface ChartLayout {
  tf: Frame
  on: IndicatorSet
  /** Height of each panel as a share of the price chart. */
  sizes: Partial<Record<PaneId, number>>
  grid: boolean
  log: boolean
  tall: boolean
  /** By timeframe. Replay has its own, such as `15m:replay`. */
  views: Record<string, View>
}
/** A preset fits every market, so it holds neither the market nor the trigger. */
export interface Preset { id: string; name: string; chart: Omit<ChartLayout, 'views'>; view: View | null }
export interface Store {
  version: number
  market: string
  tab: PrimeTab
  trigger: 'early' | 'safe'
  /** Which set of rules is shown. */
  show: 'all' | 'fib' | 'first'
  charts: Record<string, ChartLayout>
  presets: Preset[]
}
export interface Context { markets: string[]; phone: boolean }

type Raw = Record<string, unknown>
const isRaw = (x: unknown): x is Raw => typeof x === 'object' && x !== null && !Array.isArray(x)
const oneOf = <T extends string>(x: unknown, list: readonly T[], other: T): T => (list.includes(x as T) ? (x as T) : other)
const flag = (x: unknown, other: boolean) => (typeof x === 'boolean' ? x : other)
const within = (x: unknown, low: number, high: number): x is number => typeof x === 'number' && Number.isFinite(x) && x >= low && x <= high

export function cleanView(x: unknown): View | null {
  if (!isRaw(x) || !within(x.bars, 5, 2000) || !within(x.right, -2000, 1000)) return null
  return { bars: Math.round(x.bars * 100) / 100, right: Math.round(x.right * 100) / 100 }
}

export const defaultChart = (phone: boolean): ChartLayout => ({ tf: '15m', on: defaultsFor(phone), sizes: {}, grid: true, log: false, tall: false, views: {} })

function cleanChart(x: unknown, phone: boolean): ChartLayout {
  const d = defaultChart(phone)
  if (!isRaw(x)) return d
  const on = isRaw(x.on) ? x.on : {}
  const sizes = isRaw(x.sizes) ? x.sizes : {}
  const views: Record<string, View> = {}
  for (const tf of FRAMES) for (const key of [tf, `${tf}:replay`]) {
    const v = cleanView(isRaw(x.views) ? x.views[key] : null)
    if (v) views[key] = v
  }
  return {
    tf: oneOf(x.tf, FRAMES, d.tf),
    on: Object.fromEntries(INDICATORS.map((id) => [id, flag(on[id], d.on[id])])) as IndicatorSet,
    sizes: Object.fromEntries(PANES.filter((id) => within(sizes[id], 0.03, 5)).map((id) => [id, sizes[id]])),
    grid: flag(x.grid, d.grid), log: flag(x.log, d.log), tall: flag(x.tall, d.tall), views,
  }
}

/** Without control characters, so a name from a file cannot break the page. */
export const cleanName = (x: unknown) => (typeof x === 'string' ? [...x].filter((c) => c >= ' ' && c !== '\u007f').join('').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '')
const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()

const withoutViews = (c: ChartLayout): Preset['chart'] => ({ tf: c.tf, on: { ...c.on }, sizes: { ...c.sizes }, grid: c.grid, log: c.log, tall: c.tall })

function cleanPresets(x: unknown, phone: boolean): Preset[] {
  const out: Preset[] = []
  for (const p of Array.isArray(x) ? x : []) {
    const name = isRaw(p) ? cleanName(p.name) : ''
    if (!isRaw(p) || !name || !isRaw(p.chart) || out.length >= MAX_PRESETS || out.some((o) => same(o.name, name))) continue
    const id = typeof p.id === 'string' && /^[\w-]{1,40}$/.test(p.id) && !out.some((o) => o.id === p.id) ? p.id : newId(out)
    out.push({ id, name, chart: withoutViews(cleanChart(p.chart, phone)), view: cleanView(p.view) })
  }
  return out
}

function newId(list: Preset[]): string {
  let n = list.length + 1
  while (list.some((p) => p.id === `p${n}`)) n++
  return `p${n}`
}

export function defaultStore(c: Context): Store {
  const market = c.markets[0]!
  return { version: VERSION, market, tab: 'chart', trigger: 'safe', show: 'all', charts: { [market]: defaultChart(c.phone) }, presets: [] }
}

export function cleanStore(x: Raw, c: Context): Store {
  const d = defaultStore(c)
  const market = oneOf(x.market, c.markets, d.market)
  const charts: Store['charts'] = {}
  if (isRaw(x.charts)) for (const id of c.markets) if (isRaw(x.charts[id])) charts[id] = cleanChart(x.charts[id], c.phone)
  charts[market] ??= defaultChart(c.phone)
  return { version: VERSION, market, tab: oneOf(x.tab, PRIME_TABS, d.tab), trigger: oneOf(x.trigger, ['early', 'safe'], d.trigger), show: oneOf(x.show, ['all', 'fib', 'first'], d.show), charts, presets: cleanPresets(x.presets, c.phone) }
}

/** Settings of the first PRIME version: one switch for several lines becomes one switch for each. */
export function migrate(overlays: unknown, view: unknown, c: Context): Store {
  const store = defaultStore(c)
  const v = isRaw(view) ? view : {}
  const market = oneOf(v.market, c.markets, store.market)
  const chart = defaultChart(c.phone)
  chart.tf = oneOf(v.tf, FRAMES, chart.tf)
  if (isRaw(overlays)) {
    const from: Record<string, IndicatorId[]> = { ema: ['ema9', 'ema20', 'vwap'], levels: ['levels', 'dayprofile'], patterns: ['structure'], volProfile: ['profile'], plan: ['plan'], blackbox: ['blackbox'], zones: ['zones'], fvg: ['fvg'], trendlines: ['trendlines'], liquidity: ['liquidity'] }
    for (const [old, ids] of Object.entries(from)) for (const id of ids) chart.on[id] = flag(overlays[old], chart.on[id])
  }
  return { ...store, market, trigger: oneOf(v.trigger, ['early', 'safe'], 'safe'), charts: { [market]: chart } }
}

type Shelf = Pick<Storage, 'getItem' | 'setItem'>
/** `locked`: written by a newer version of the app. It is left alone rather than overwritten. */
export interface Loaded { store: Store; from: 'new' | 'saved' | 'migrated' | 'repaired'; locked: boolean }

export function loadStore(shelf: Shelf | null, c: Context): Loaded {
  const read = (key: string): unknown => {
    try {
      const text = shelf?.getItem(key)
      return text == null ? null : JSON.parse(text)
    } catch {
      return undefined
    }
  }
  const saved = read(LAYOUT_KEY)
  if (isRaw(saved) && typeof saved.version === 'number' && saved.version > VERSION) return { store: defaultStore(c), from: 'new', locked: true }
  if (isRaw(saved) && saved.version === VERSION) return { store: cleanStore(saved, c), from: 'saved', locked: false }
  const [overlays, view] = [read(OLD_OVERLAYS), read(OLD_VIEW)]
  const old = isRaw(overlays) || isRaw(view)
  return { store: old ? migrate(overlays, view, c) : defaultStore(c), from: saved !== null ? 'repaired' : old ? 'migrated' : 'new', locked: false }
}

export function saveStore(shelf: Shelf | null, store: Store): boolean {
  try {
    if (!shelf) return false
    shelf.setItem(LAYOUT_KEY, JSON.stringify(store))
    return true
  } catch {
    return false
  }
}

export const chartOf = (s: Store): ChartLayout => s.charts[s.market]!
export const withChart = (s: Store, next: Partial<ChartLayout>, market = s.market): Store => (s.charts[market] ? { ...s, charts: { ...s.charts, [market]: { ...s.charts[market], ...next } } } : s)

/** A market opened for the first time starts with the look of the one before. After that each keeps its own. */
export function toMarket(s: Store, market: string): Store {
  return { ...s, market, charts: s.charts[market] ? s.charts : { ...s.charts, [market]: { ...chartOf(s), on: { ...chartOf(s).on }, sizes: { ...chartOf(s).sizes }, views: {} } } }
}

/** `where` is `BTC|15m` or `BTC|15m:replay`. Null forgets the zoom, so the chart opens on its usual view again. */
export function withView(s: Store, where: string, view: View | null): Store {
  const [market, key] = where.split('|') as [string, string]
  const chart = s.charts[market]
  if (!chart) return s
  const views = { ...chart.views }
  const v = cleanView(view)
  if (v) views[key] = v
  else delete views[key]
  return withChart(s, { views }, market)
}

/** Where a saved view lies on a chart with this many candles. At least five of them stay in sight. */
export function rangeOf(v: View, count: number): { from: number; to: number } {
  const last = count - 1
  const to = Math.max(last + v.right, Math.min(4, last))
  return { from: Math.min(to - v.bars, last - 4), to }
}
export const viewOf = (range: { from: number; to: number }, count: number): View => ({ bars: range.to - range.from, right: range.to - (count - 1) })

/** A replay that was never zoomed looks like the live chart. */
export const viewFor = (c: ChartLayout, replay: boolean): View | null => (replay ? c.views[`${c.tf}:replay`] : null) ?? c.views[c.tf] ?? null

const taken = (s: Store, name: string, but = '') => s.presets.some((p) => p.id !== but && same(p.name, name))
/** Each of these gives the new store, or a sentence that says why not. */
export function addPreset(s: Store, input: string, replay = false): Store | string {
  const name = cleanName(input)
  if (!name) return 'Give the layout a name'
  if (taken(s, name)) return 'This name is already used'
  if (s.presets.length >= MAX_PRESETS) return `At most ${MAX_PRESETS} layouts can be saved`
  const c = chartOf(s)
  return { ...s, presets: [...s.presets, { id: newId(s.presets), name, chart: withoutViews(c), view: viewFor(c, replay) }] }
}
export function updatePreset(s: Store, id: string, replay = false): Store {
  const c = chartOf(s)
  return { ...s, presets: s.presets.map((p) => (p.id === id ? { ...p, chart: withoutViews(c), view: viewFor(c, replay) } : p)) }
}
export function renamePreset(s: Store, id: string, input: string): Store | string {
  const name = cleanName(input)
  if (!name) return 'Give the layout a name'
  if (taken(s, name, id)) return 'This name is already used'
  return { ...s, presets: s.presets.map((p) => (p.id === id ? { ...p, name } : p)) }
}
export const removePreset = (s: Store, id: string): Store => ({ ...s, presets: s.presets.filter((p) => p.id !== id) })
export function applyPreset(s: Store, id: string): Store {
  const p = s.presets.find((x) => x.id === id)
  if (!p) return s
  const next = withChart(s, { ...p.chart, on: { ...p.chart.on }, sizes: { ...p.chart.sizes } })
  return withView(withView(next, `${s.market}|${p.chart.tf}:replay`, null), `${s.market}|${p.chart.tf}`, p.view)
}
/** The chart looks as the preset says, zoom aside. */
export function matches(s: Store, p: Preset): boolean {
  const c = chartOf(s)
  return c.tf === p.chart.tf && c.grid === p.chart.grid && c.log === p.chart.log && c.tall === p.chart.tall && INDICATORS.every((id) => c.on[id] === p.chart.on[id])
}
/** This market's chart only. Presets, other markets and the trigger stay. */
export const resetChart = (s: Store, phone: boolean): Store => withChart(s, defaultChart(phone))

export const exportPresets = (s: Store) => JSON.stringify({ app: 'jimmy', kind: 'prime-layouts', version: VERSION, presets: s.presets }, null, 2)

/** Adds the layouts in a file to the saved ones. The chart on screen does not change. */
export function importPresets(s: Store, text: string, phone: boolean): { store: Store; added: number; skipped: number } | string {
  if (text.length > MAX_FILE) return 'This file is too large'
  let x: unknown
  try {
    x = JSON.parse(text)
  } catch {
    return 'This is not a layout file'
  }
  if (!isRaw(x) || x.app !== 'jimmy' || x.kind !== 'prime-layouts' || !Array.isArray(x.presets)) return 'This is not a layout file'
  if (x.version !== VERSION) return 'This file is from another version of Jimmy'
  const found = cleanPresets(x.presets, phone)
  if (!found.length) return 'No usable layout in this file'
  let store = s
  let added = 0
  for (const p of found) {
    if (store.presets.length >= MAX_PRESETS) break
    let name = p.name
    for (let n = 2; taken(store, name); n++) name = `${p.name.slice(0, MAX_NAME - 5)} (${n})`
    store = { ...store, presets: [...store.presets, { ...p, id: newId(store.presets), name }] }
    added++
  }
  return added ? { store, added, skipped: x.presets.length - added } : `At most ${MAX_PRESETS} layouts can be saved`
}

