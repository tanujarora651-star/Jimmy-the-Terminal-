import type { Candle } from '../events'
import { govern } from '../governor.ts'
import { pauseReason } from '../guard.ts'
import { DAY, WEEK } from './bars.ts'
import { isOpen, type PlanView, type PrimeView } from './live.ts'
import type { Reason, Signal, Stage, Trigger } from './rules.ts'
import { resultR, riskOf, type Trade } from './trade.ts'

const KEY = 'jimmy.prime.v1'
const LIMIT = 300
const SNAPSHOT = 48
/** The workspace never risks more than this on a paper setup. The governor can only lower it. */
export const MAX_RISK = 0.5
export const START = 10_000

export interface Entry {
  id: string
  market: string
  /** Exact instrument and venue. Results of different ones are never added together as one record. */
  source: string
  rule: string
  trigger: Trigger
  side: 1 | -1
  top: number
  bottom: number
  why: string[]
  against: string[]
  /** When this device first saw the plan. */
  recorded: number
  /** Seen before its confirmation, so the result could not have been known. Only these count as a forward test. */
  forward: boolean
  stage: Stage
  log: { stage: Stage; time: number }[]
  reason?: Reason
  signal?: Pick<Signal, 'decided' | 'ref' | 'stop' | 'tp1' | 'tp2'>
  trade?: Trade
  /** Share of the paper account at risk. Zero when the governor or a pause blocked it. */
  risk?: number
  riskNote?: string
  /** The app was closed too long to follow it. Its result is unknown and is shown as that, not left out. */
  lost?: boolean
  /** 15-minute candles up to the confirmation, as [time, open, high, low, close]. */
  snapshot?: number[][]
}

export interface Book { entries: Entry[]; riskPct: number }

export const emptyBook = (): Book => ({ entries: [], riskPct: 0.25 })

export function readBook(): Book {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null') as Partial<Book> | null
    if (!saved || !Array.isArray(saved.entries)) return emptyBook()
    return { entries: saved.entries, riskPct: Math.min(MAX_RISK, Math.max(0.05, Number(saved.riskPct) || 0.25)) }
  } catch {
    return emptyBook()
  }
}

export function writeBook(book: Book): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(book))
  } catch {
    /* storage is full or off: the page keeps working without saving */
  }
}

const final = (e: Entry) => ['INVALIDATED', 'EXPIRED', 'MISSED'].includes(e.stage) || e.trade?.closed != null || e.lost === true
export const dollars = (e: Entry) => (e.trade && e.risk && e.trade.stage !== 'MISSED' ? (START * e.risk * e.trade.pnl) / 100 / (riskOf(e.trade) + 0.0016 * e.trade.entry) : 0)
/** Trades that were seen in time and closed. */
export const closedTrades = (book: Book, trigger: Trigger) => book.entries.filter((e) => e.trigger === trigger && e.forward && e.trade?.closed != null && e.trade.stage !== 'MISSED')

/** Losses, pauses and open risk over every market of this workspace together. */
export function riskState(book: Book, trigger: Trigger, now: number) {
  const closed = closedTrades(book, trigger).filter((e) => e.risk).map((e) => ({ pnl: dollars(e), closedAt: e.trade!.closed! })).sort((a, b) => b.closedAt - a.closedAt)
  const since = (ms: number) => (closed.filter((t) => now - t.closedAt < ms).reduce((s, t) => s + t.pnl, 0) / START) * 100
  let equity = START
  let peak = START
  let fall = 0
  for (const t of [...closed].reverse()) {
    equity += t.pnl
    peak = Math.max(peak, equity)
    fall = Math.max(fall, (1 - equity / peak) * 100)
  }
  const firstWin = closed.findIndex((t) => t.pnl > 0)
  return { equity, closed, day: since(DAY), week: since(WEEK), fall, streak: firstWin < 0 ? closed.length : firstWin, pause: pauseReason(closed, START, now) }
}

function sized(book: Book, e: Entry, now: number): Pick<Entry, 'risk' | 'riskNote'> {
  const s = riskState(book, e.trigger, now)
  if (s.pause) return { risk: 0, riskNote: s.pause }
  const open = book.entries.filter((x) => x !== e && x.trigger === e.trigger && x.forward && x.trade && x.trade.closed == null && !x.lost && x.risk)
  const g = govern({
    equity: s.equity, entry: e.signal!.ref, stop: e.signal!.stop, side: e.side > 0 ? 'LONG' : 'SHORT', requestedLeverage: 5, maxLeverage: 5,
    riskPctOverride: Math.min(MAX_RISK, book.riskPct), regime: 'Trend', openRiskPct: open.reduce((n, x) => n + x.risk!, 0),
    // Every market here tends to move together, so the same side anywhere counts as one bet.
    correlatedSameDirection: open.some((x) => x.side === e.side), dayPnlPct: s.day, weekPnlPct: s.week, peakDrawdownPct: s.fall, lossStreak: s.streak, paperOnly: false,
  })
  return { risk: g.action === 'VETO' ? 0 : g.riskPct, riskNote: g.reasons.join(' ') }
}

export interface Alert { id: string; text: string; entry: Entry }

/**
 * Adds plans seen for the first time and moves known ones forward. Levels are written once and never touched again,
 * and a finished entry never changes. A trade that was over, or already running, before it was seen is not added.
 */
export function record(book: Book, market: string, source: string, v: PrimeView, rows: Candle[], now: number): { book: Book; alerts: Alert[] } {
  const entries = [...book.entries]
  const at = new Map(entries.map((e, i) => [e.id, i]))
  const alerts: Alert[] = []
  let changed = false
  for (const p of [...v.ended].reverse().concat(v.plans)) {
    const id = `${source}:${p.key}`
    const i = at.get(id)
    const old = i == null ? null : entries[i]!
    if (old && final(old)) continue
    if (!old && !isLive(p, v.asOf)) continue
    // Coarser candles on a later visit cannot undo what finer ones already showed.
    if (old?.trade && (p.trade?.fills.length ?? 0) < old.trade.fills.length) continue
    const e: Entry = old ? { ...old } : {
      id, market, source, rule: p.rule, trigger: p.trigger, side: p.idea.side, top: p.idea.top, bottom: p.idea.bottom, why: p.for.map((x) => x.text), against: p.against.map((x) => x.text),
      recorded: now, forward: !p.signal, stage: p.stage, log: [],
    }
    if (old && old.stage === p.stage && old.trade?.fills.length === p.trade?.fills.length && Boolean(old.signal) === Boolean(p.signal) && Boolean(old.trade) === Boolean(p.trade)) continue
    e.stage = p.stage
    e.log = [...p.log]
    e.reason = p.reason
    e.trade = p.trade
    const first = Boolean(p.signal && !old?.signal)
    if (first) {
      const s = p.signal!
      e.signal = { decided: s.decided, ref: s.ref, stop: s.stop, tp1: s.tp1, tp2: s.tp2 }
      e.snapshot = rows.filter((c) => c.time < s.decided).slice(-SNAPSHOT).map((c) => [c.time, c.open, c.high, c.low, c.close])
      if (e.forward) Object.assign(e, sized({ ...book, entries }, e, now))
      else Object.assign(e, { risk: 0, riskNote: 'First seen after it was confirmed, so it does not count.' })
    }
    if (i == null) {
      at.set(id, entries.length)
      entries.push(e)
    } else entries[i] = e
    changed = true
    // Only real steps, only for plans already known, and never for one that simply ran out.
    const last = e.log.at(-1)
    if (old && last && (['TAPPED', 'CONFIRMED', 'ACTIVE', 'TP1', 'TP2', 'STOP', 'TIMEOUT'].includes(e.stage) || (old.stage === 'CONFIRMED' && e.stage === 'MISSED' && e.reason)) && old.stage !== e.stage) alerts.push({ id: `${id}:${e.stage}`, text: alertText(market, e), entry: e })
  }
  const seen = new Set([...v.ended, ...v.plans].map((p) => `${source}:${p.key}`))
  entries.forEach((e, i) => {
    if (e.source !== source || final(e) || seen.has(e.id) || now - e.recorded < 4 * DAY) return
    entries[i] = { ...e, lost: true }
    changed = true
  })
  if (!changed) return { book, alerts }
  // Open and traded entries stay longest. Plans that came to nothing go first.
  const spare = entries.length - LIMIT
  if (spare > 0) {
    const weak = new Set([...entries].filter((e) => final(e) && !e.trade).sort((a, b) => a.recorded - b.recorded).slice(0, spare).map((e) => e.id))
    return { book: { ...book, entries: entries.filter((e) => !weak.has(e.id)).slice(-LIMIT * 3) }, alerts }
  }
  return { book: { ...book, entries }, alerts }
}

const isLive = (p: PlanView, asOf: number) => ['CREATED', 'WATCHING', 'TAPPED'].includes(p.stage) || (isOpen(p) && p.signal!.decided === asOf) || (p.stage === 'CONFIRMED' && p.signal!.decided === asOf)

function alertText(market: string, e: Entry): string {
  const side = e.side > 0 ? 'buy' : 'sell'
  const kind = e.trigger === 'early' ? 'early ' : ''
  if (e.stage === 'TAPPED') return `${market}: price reached the ${side} zone. Not confirmed`
  if (e.stage === 'MISSED') return `${market}: ${kind}paper ${side} did not fill, so there is no trade`
  if (e.stage === 'CONFIRMED' || e.stage === 'ACTIVE') return `${market}: ${kind}paper ${side} activated`
  if (e.stage === 'TP1') return `${market}: paper ${side} reached target 1`
  return `${market}: paper ${side} closed ${resultR(e.trade!).toFixed(2)}R`
}
