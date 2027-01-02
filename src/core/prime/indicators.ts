import type { Candle } from '../events'
import { MINUTE } from './box.ts'

/** Everything that can be switched on the PRIME chart, each on its own. None of it changes the setups. */
export const PANES = ['volume', 'rsi', 'cvd', 'oi', 'funding'] as const
export type PaneId = (typeof PANES)[number]
export const ON_PRICE = ['trade', 'marks', 'box', 'past', 'ema9', 'ema21', 'pdh', 'orders', 'core'] as const
export type IndicatorId = (typeof ON_PRICE)[number] | PaneId
export const INDICATORS: readonly IndicatorId[] = [...ON_PRICE, ...PANES]
export type IndicatorSet = Record<IndicatorId, boolean>

/** `label` is the name on its button. `about` says what it is and, where it applies, that it is an estimate. */
export const ABOUT: Record<IndicatorId, { label: string; about: string }> = {
  trade: { label: 'Trade box', about: 'Entry, red stop side and green target side' },
  marks: { label: 'Trade marks', about: 'Past paper entries and exits' },
  box: { label: 'Black box', about: 'The Central Pivot Range of the last finished period' },
  past: { label: 'Past boxes', about: 'The boxes before this one' },
  ema9: { label: 'EMA 9', about: '9-candle average, orange' },
  ema21: { label: 'EMA 21', about: '21-candle average, red' },
  pdh: { label: 'PDH / PDL', about: 'High and low of the previous UTC day' },
  orders: { label: 'Order blocks', about: 'Last candle before a fast move. Jimmy’s own rule' },
  core: { label: 'Core / nodes est.', about: 'Prices with the most volume, estimated from the last 288 candles. Jimmy’s own rule' },
  volume: { label: 'Volume', about: 'Traded volume' },
  rsi: { label: 'RSI 14', about: 'Closed candles of this chart' },
  cvd: { label: 'CVD', about: 'Market buys minus market sells, counted from the first candle shown' },
  oi: { label: 'Open interest', about: 'As reported by Binance' },
  funding: { label: 'Funding', about: 'Payments as reported by Binance' },
}

export const GROUPS: { name: string; ids: IndicatorId[] }[] = [
  { name: 'Setup', ids: ['trade', 'marks', 'box', 'past'] },
  { name: 'Lines and levels', ids: ['ema9', 'ema21', 'pdh', 'orders', 'core'] },
  { name: 'Panels below the price', ids: [...PANES] },
]

const setOf = (on: readonly IndicatorId[]) => Object.fromEntries(INDICATORS.map((id) => [id, on.includes(id)])) as IndicatorSet
export const NOTHING = setOf([])
/** Switches on all that is drawn on the price. Panels keep their own state, because they take height from it. */
export const allOnPrice = (now: IndicatorSet): IndicatorSet => ({ ...now, ...Object.fromEntries(ON_PRICE.map((id) => [id, true])) })
export const defaultsFor = (phone: boolean) => setOf(ON_PRICE.filter((id) => !phone || id !== 'marks'))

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
}

/** Why an indicator cannot be drawn here. Empty when it can. The person's own choice is kept either way. */
export function whyNot(id: IndicatorId, a: Available): string {
  const history = (state: HistoryState) => (a.kind === 'SPOT' ? 'Spot markets have none' : a.kind == null || state === 'loading' ? 'Loading' : state === 'none' ? 'Binance sent no history for this chart' : '')
  if (id === 'rsi' && a.closed < 16) return 'Needs 16 closed candles'
  if (id === 'cvd' && !a.sides) return 'The exchange does not say who bought'
  if (id === 'oi' && a.kind === 'PERP' && a.step < 5 * MINUTE) return 'Starts at 5-minute candles'
  if (id === 'oi') return history(a.oi)
  if (id === 'funding') return history(a.funding)
  return ''
}

/** Wilder's RSI. NaN until there are enough candles. */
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
