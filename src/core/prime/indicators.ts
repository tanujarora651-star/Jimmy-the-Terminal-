import type { Candle } from '../events'
import { DAY, MINUTE } from './bars.ts'

/** Everything that can be switched on the PRIME chart. Each one is drawn on its own. None of them reaches the engine. */
export const PANES = ['volume', 'rsi', 'cvd', 'oi', 'funding'] as const
export type PaneId = (typeof PANES)[number]
export const ON_PRICE = ['plan', 'trades', 'ema9', 'ema20', 'vwap', 'fib', 'blackbox', 'zones', 'fvg', 'structure', 'trendlines', 'channel', 'levels', 'dayprofile', 'profile', 'liquidity'] as const
export type IndicatorId = (typeof ON_PRICE)[number] | PaneId
export const INDICATORS: readonly IndicatorId[] = [...ON_PRICE, ...PANES]
export type IndicatorSet = Record<IndicatorId, boolean>

/** `label` is the name on its button. `about` says what it is and, where it applies, that it is an estimate. */
export const ABOUT: Record<IndicatorId, { label: string; about: string }> = {
  plan: { label: 'Plan', about: 'Paper plan: entry, stop and both targets' },
  trades: { label: 'Trade marks', about: 'Past paper entries and exits' },
  ema9: { label: 'EMA 9', about: '9-candle average, cyan' },
  ema20: { label: 'EMA 20', about: '20-candle average, green' },
  vwap: { label: 'VWAP', about: 'Average price by volume since 00:00 UTC, dashed' },
  fib: { label: 'Fib 0.5–0.618', about: 'Where price may come back to in the last 1H and 4H swing' },
  blackbox: { label: 'Black Box', about: 'Two zones that overlap. Jimmy’s own rule' },
  zones: { label: 'Order blocks', about: 'Supply and demand zones' },
  fvg: { label: 'FVG', about: 'Price gaps, cyan and violet' },
  structure: { label: 'Structure', about: 'Breaks of a swing: BOS and CHoCH' },
  trendlines: { label: 'Trendlines', about: 'Through the last two 1H swings' },
  channel: { label: 'Channel', about: 'Two parallel lines along the last 1H swings. Jimmy’s own way of drawing it' },
  levels: { label: 'Day & session levels', about: 'Highs and lows of the previous day, week and sessions, amber' },
  dayprofile: { label: 'POC / VAH / VAL est.', about: 'Yesterday’s volume levels, estimated from candles' },
  profile: { label: 'Volume profile est.', about: 'Volume by price on this chart, estimated from candles' },
  liquidity: { label: 'Liquidity est.', about: 'Where stops may rest, and sweeps. A guess from highs and lows' },
  volume: { label: 'Volume', about: 'Traded volume' },
  rsi: { label: 'RSI 14', about: 'Closed candles of this chart' },
  cvd: { label: 'CVD', about: 'Market buys minus market sells, counted from the first candle shown' },
  oi: { label: 'Open interest', about: 'As reported by Binance' },
  funding: { label: 'Funding', about: 'Payments as reported by Binance' },
}

export const GROUPS: { name: string; ids: IndicatorId[] }[] = [
  { name: 'Trade', ids: ['plan', 'trades'] },
  { name: 'Averages', ids: ['ema9', 'ema20', 'vwap'] },
  { name: 'Zones and structure', ids: ['fib', 'blackbox', 'zones', 'fvg', 'structure', 'trendlines', 'channel'] },
  { name: 'Levels', ids: ['levels', 'dayprofile', 'profile', 'liquidity'] },
  { name: 'Panels below the price', ids: [...PANES] },
]

const setOf = (on: readonly IndicatorId[]) => Object.fromEntries(INDICATORS.map((id) => [id, on.includes(id)])) as IndicatorSet
export const NOTHING = setOf([])
/** Switches on all that is drawn on the price. Panels keep their own state, because they take height from it. */
export const allOnPrice = (now: IndicatorSet): IndicatorSet => ({ ...now, ...Object.fromEntries(ON_PRICE.map((id) => [id, true])) })
export const defaultsFor = (phone: boolean) => setOf(['plan', 'trades', 'ema9', 'ema20', 'vwap', 'fib', 'blackbox', ...(phone ? [] : ['zones', 'levels', 'dayprofile'] as const)])

export type HistoryState = 'loading' | 'ok' | 'none'
export interface Available {
  kind: 'PERP' | 'SPOT' | null
  /** Length of one chart candle. */
  step: number
  closed: number
  /** The exchange reports how much was bought at market. */
  sides: boolean
  oi: HistoryState
  funding: HistoryState
  replay: boolean
  /** Yesterday's profile. Null while the engine has not answered. */
  yesterday: boolean | null
}

/** Why an indicator cannot be drawn here. Empty when it can. The person's own choice is kept either way. */
export function whyNot(id: IndicatorId, a: Available): string {
  const history = (state: HistoryState, spot: string) => (a.kind === 'SPOT' ? spot : a.kind == null || state === 'loading' ? 'Loading' : state === 'none' ? 'Binance sent no history for this chart' : '')
  if (id === 'vwap' && a.step >= DAY) return 'Needs candles shorter than a day'
  if (id === 'rsi' && a.closed < 16) return 'Needs 16 closed candles'
  if (id === 'cvd' && !a.sides) return 'The exchange does not say who bought'
  if (id === 'dayprofile' && a.yesterday === false) return 'Yesterday’s candles are missing'
  if ((id === 'oi' || id === 'funding') && a.kind === 'PERP' && a.replay) return 'Not in a replay'
  if (id === 'oi' && a.kind === 'PERP' && a.step < 5 * MINUTE) return 'Starts at 5-minute candles'
  if (id === 'oi') return history(a.oi, 'Spot markets have none')
  if (id === 'funding') return history(a.funding, 'Spot markets have none')
  return ''
}

/** Wilder's RSI, the same sums as the engine. NaN until there are enough candles. */
export function rsi(closes: number[], period = 14): number[] {
  let gain = 0
  let loss = 0
  return closes.map((c, i) => {
    if (!i) return NaN
    const d = c - closes[i - 1]!
    const k = Math.min(i, period)
    gain += (Math.max(d, 0) - gain) / k
    loss += (Math.max(-d, 0) - loss) / k
    return i < period ? NaN : loss ? 100 - 100 / (1 + gain / loss) : 100
  })
}

/**
 * Volume-weighted price since 00:00 UTC at the close of each chart candle, added up from smaller candles that reach back
 * to midnight. A day whose start or middle is missing stays empty: a figure from half a day would only look right.
 */
export function sessionVwap(base: Candle[], baseStep: number, candles: Candle[], step: number): number[] {
  const at = new Map<number, number>()
  let day = -1
  let next = -1
  let money = 0
  let volume = 0
  for (const c of base) {
    const start = Math.floor(c.time / DAY) * DAY
    if (start !== day) {
      day = start
      next = start
      money = volume = 0
    }
    if (c.time !== next) {
      next = -1
      continue
    }
    next += baseStep
    money += ((c.high + c.low + c.close) / 3) * c.volume
    volume += c.volume
    if (volume > 0) at.set(c.time + baseStep, money / volume)
  }
  return candles.map((c) => at.get(c.time + step) ?? NaN)
}

/** Puts reported values on the candle that contains them. Candles without one stay empty. */
export function onCandles(points: { time: number; value: number }[], candles: Candle[], step: number): { time: number; value: number }[] {
  const times = new Set(candles.map((c) => c.time))
  const out = new Map<number, number>()
  for (const p of [...points].sort((a, b) => a.time - b.time)) {
    const time = Math.floor((p.time + MINUTE / 2) / step) * step
    if (times.has(time) && Number.isFinite(p.value)) out.set(time, p.value)
  }
  return [...out].map(([time, value]) => ({ time, value }))
}
