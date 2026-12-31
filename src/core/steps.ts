import { RULES, openResult, type Call, type Fill, type PastTrade, type RuleId, type Side } from './call.ts'
import type { Sym } from './events'
import { MIN_NEWEST, MIN_OLDER, type RuleTest } from './guard.ts'

export interface CoinCall {
  call: Call | null
  test: RuleTest | null
  /** Every trade of the long test. */
  fills: Fill[]
  /** The latest finished trades with their prices, newest first. */
  log: PastTrade[]
}

export type CallKey = `${Sym}:${RuleId}`
export type Calls = Partial<Record<CallKey, CoinCall>>

/** An answer is used until half a candle after the next one was due. */
export const isFresh = (call: Call, now = Date.now()) => now - call.decidedAt < RULES[call.rule].step * 1.5

export const sideWord = (side: Side) => (side === 'LONG' ? 'BUY' : 'SELL')
export const when = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

const signed = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}R`

/** Says which part of the test is holding the rule back, so a positive total never looks like a pass. */
export function proofText(test: RuleTest): string {
  const { older, newest } = test
  const trades = older.trades + newest.trades
  if (!trades) return 'too little price history'
  const why =
    older.netR <= 0 ? `older part ${signed(older.netR)}`
    : newest.netR <= 0 ? `newest part ${signed(newest.netR)}`
    : older.trades < MIN_OLDER ? `only ${older.trades} of ${MIN_OLDER} older trades`
    : newest.trades < MIN_NEWEST ? `only ${newest.trades} of ${MIN_NEWEST} newest trades`
    : ''
  return `${trades} trades, ${signed(older.netR + newest.netR)} after fees${why ? `, ${why}` : ''}`
}

export type Step = 'ENTER' | 'HOLD' | 'EXIT' | 'NOTHING'

/**
 * The one instruction for a coin. ENTER needs a rule that passed its test, a confirmed entry that is still valid,
 * and price inside the zone. A coin that failed the test never gets an instruction.
 */
export function stepFor(row: CoinCall | undefined, pause: string, mark?: number, now = Date.now()): { step: Step; why: string } {
  const { call, test, log } = row ?? {}
  if (!call || !isFresh(call, now)) return { step: 'NOTHING', why: 'Loading the latest candles.' }
  if (test?.verdict !== 'PROVEN') return { step: 'NOTHING', why: `This coin failed the test: ${test ? proofText(test) : 'not tested yet'}.` }
  const { candle } = RULES[call.rule]
  if (call.state === 'WAITING') {
    const last = log?.[0]
    if (last && last.close === call.decidedAt) return { step: 'EXIT', why: `The ${sideWord(last.side)} from ${when(last.open)} just ended. ${REASON[last.reason]}` }
    return { step: 'NOTHING', why: `No trade on this coin yet. ${call.waitingFor}.` }
  }
  const dir = call.side === 'LONG' ? 1 : -1
  if (mark && (mark - call.stop) * dir <= 0) return { step: 'EXIT', why: REASON.STOP }
  if (mark && (mark - call.target) * dir >= 0) return { step: 'EXIT', why: REASON.TARGET }
  const inside = Boolean(mark && mark >= call.zone[0] && mark <= call.zone[1])
  if (inside && now < (call.joinUntil ?? 0) && !pause) return { step: 'ENTER', why: 'Every check passed and price is in the entry zone.' }
  const late = now >= (call.joinUntil ?? 0) ? 'the entry is too old' : inside ? pause : 'price has left the entry zone'
  return { step: 'HOLD', why: `Only if you already have it on paper. Do not join now: ${late}. Get out if a ${candle} candle closes ${dir > 0 ? 'below' : 'above'} ` }
}

export const REASON: Record<PastTrade['reason'], string> = { STOP: 'Price hit the stop.', TARGET: 'Price hit the target.', 'TREND ENDED': 'The trend ended.' }

export function stepText(step: Step, side: Side): string {
  return step === 'NOTHING' ? 'WAIT' : `${step} ${sideWord(side)}`
}

export const IDS: RuleId[] = ['fast', 'slow']

export interface ActiveTrade {
  sym: Sym
  rule: RuleId
  call: Call
  step: Step
  mark?: number
  r: number | null
}

/** Every trade the terminal has open on coins that passed the test, entries first. */
export function activeTrades(syms: Sym[], calls: Calls, marks: Partial<Record<Sym, number>>, pause: string, now = Date.now()): ActiveTrade[] {
  const rank: Record<Step, number> = { ENTER: 0, EXIT: 1, HOLD: 2, NOTHING: 3 }
  return syms
    .flatMap((sym) =>
      IDS.flatMap((rule) => {
        const row = calls[`${sym}:${rule}`]
        const call = row?.call
        if (!call || call.state === 'WAITING' || !isFresh(call, now) || row.test?.verdict !== 'PROVEN') return []
        const mark = marks[sym]
        return [{ sym, rule, call, step: stepFor(row, pause, mark, now).step, mark, r: mark ? openResult(call, mark, now) : null }]
      }),
    )
    .sort((a, b) => rank[a.step] - rank[b.step] || (b.call.since ?? 0) - (a.call.since ?? 0))
}

/** Every finished trade on the same coins, newest first. */
export function closedTrades(syms: Sym[], calls: Calls): (PastTrade & { sym: Sym; rule: RuleId })[] {
  return syms
    .flatMap((sym) => IDS.flatMap((rule) => (calls[`${sym}:${rule}`]?.test?.verdict === 'PROVEN' ? calls[`${sym}:${rule}`]!.log.map((t) => ({ ...t, sym, rule })) : [])))
    .sort((a, b) => b.close - a.close)
}

export interface NextSetup {
  sym: Sym
  rule: RuleId
  call: Call
  /** Both trends already point the same way, so only the price is missing. */
  ready: boolean
  /** Distance from price now to the trend line, in percent. */
  away: number
}

/** Setups that are not trades yet on coins that passed the test, the closest first. */
export function nextSetups(syms: Sym[], calls: Calls, marks: Partial<Record<Sym, number>>, now = Date.now()): NextSetup[] {
  return syms
    .flatMap((sym) =>
      IDS.flatMap((rule) => {
        const row = calls[`${sym}:${rule}`]
        const call = row?.call
        const mark = marks[sym]
        if (!call || !mark || call.state !== 'WAITING' || !isFresh(call, now) || row.test?.verdict !== 'PROVEN') return []
        return [{ sym, rule, call, ready: call.checks[0]!.ok, away: (Math.abs(mark - call.entry) / mark) * 100 }]
      }),
    )
    .sort((a, b) => Number(b.ready) - Number(a.ready) || a.away - b.away)
}
