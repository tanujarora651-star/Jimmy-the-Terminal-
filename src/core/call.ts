import type { Candle, Sym } from './events'
import { runDualBrain, type DualBrainResult } from './brains.ts'
import { testRule, type RuleTest } from './guard.ts'
import { timeframeBias } from './overlays.ts'
import { buildSetup, type SetupRecord } from './setup.ts'

/**
 * One answer per market, the same on every chart. The 4-hour and 1-hour trends set the direction, both brains must
 * not oppose it, and a 15-minute setup gives the levels. Anything less is no trade.
 */
export interface CallCheck {
  name: string
  ok: boolean
  detail: string
}

/** What the app would do next on one side, and what still has to happen first. */
export interface Plan {
  side: 'LONG' | 'SHORT'
  setup: SetupRecord
  missing: string[]
}

export interface Call {
  /** The side the trends favour first, then the other. */
  plans: Plan[]
  side: 'LONG' | 'SHORT' | null
  setup: SetupRecord | null
  checks: CallCheck[]
  /** Close time of the 15-minute candle this was decided on. */
  decidedAt: number
}

export const CALL_STEP = 900_000
const HOUR = 3_600_000
const WINDOW = 180

/** Larger candles built from smaller ones, each with the time it is complete. */
function group(rows: Candle[], size: number): { candle: Candle; done: number }[] {
  const out: { candle: Candle; done: number }[] = []
  for (const c of rows) {
    const time = Math.floor(c.time / size) * size
    const last = out.at(-1)
    if (last?.candle.time === time) {
      const g = last.candle
      g.high = Math.max(g.high, c.high)
      g.low = Math.min(g.low, c.low)
      g.close = c.close
      g.volume += c.volume
    } else out.push({ candle: { ...c, time }, done: time + size })
  }
  return out
}

function lastComplete(rows: { candle: Candle; done: number }[], now: number): Candle[] {
  let end = rows.length
  while (end > 0 && rows[end - 1]!.done > now) end -= 1
  return rows.slice(Math.max(0, end - WINDOW), end).map((r) => r.candle)
}

function decide(seen: Candle[], hour: Candle[], fourHour: Candle[], sym: Sym, withPlans = false): Call {
  const mark = seen.at(-1)!.close
  const big = timeframeBias(fourHour)
  const mid = timeframeBias(hour)
  const enough = fourHour.length >= 30 && hour.length >= 30
  const side = enough && big.bias === mid.bias ? (big.bias === 'Bull' ? 'LONG' : big.bias === 'Bear' ? 'SHORT' : null) : null
  const cvd = seen.slice(-40).reduce((s, c) => s + (c.buyVolume != null ? 2 * c.buyVolume - c.volume : 0), 0)
  const brains: DualBrainResult = runDualBrain({ candles: seen, imbalance: 0, cvd, funding: 0, oiChange: 0, regime: 'Range', newsBias: 0, highImpactNews: false })
  const agree = side != null && brains.direction === side
  const levels = (towards: 'LONG' | 'SHORT', using: DualBrainResult) =>
    buildSetup({
        sym,
        candles: seen,
        side: towards,
        spread: mark * 0.00002,
        feeBps: 4,
        slipBps: 2,
        funding: 0,
        similarCount: 0,
        gates: [],
        governor: { action: 'APPROVE', leverage: 1, riskPct: 0.5, qty: 1, maxLossUsd: 1, reasons: [] },
        regime: 'Range',
        brains: using,
        tf: '15m',
        mark,
      })
  const built = agree ? levels(side, brains) : null
  const setup = built && built.side === side ? built : null
  const plans: Plan[] = []
  if (withPlans) {
    const lean = (big.score - 50) * 2 + (mid.score - 50) + (brains.consensus - 50) * 0.5
    const order: ('LONG' | 'SHORT')[] = (side ?? (lean >= 0 ? 'LONG' : 'SHORT')) === 'LONG' ? ['LONG', 'SHORT'] : ['SHORT', 'LONG']
    for (const towards of order) {
      // Same level finder as a real call, asked for this side.
      const plan = towards === side && setup ? setup : levels(towards, { ...brains, direction: towards })
      if (!plan || plan.side !== towards) continue
      const want = towards === 'LONG' ? 'Bull' : 'Bear'
      const missing: string[] = []
      if (big.bias !== want) missing.push(`4H trend must turn ${want} (now ${big.bias})`)
      if (mid.bias !== want) missing.push(`1H trend must turn ${want} (now ${mid.bias})`)
      if (brains.direction !== towards) missing.push(`Brains must lean ${towards} (now ${brains.direction})`)
      plans.push({ side: towards, setup: plan, missing })
    }
  }
  return {
    side: setup ? side : null,
    setup,
    plans,
    decidedAt: seen.at(-1)!.time + CALL_STEP,
    checks: [
      { name: '4H and 1H trends agree', ok: side != null, detail: enough ? `4H ${big.bias}, 1H ${mid.bias}` : 'Not enough history' },
      { name: 'Brains lean the same way', ok: agree, detail: `Claude ${brains.claude.verdict}, Grok ${brains.grok.verdict}` },
      { name: 'Clean 15m entry', ok: setup != null, detail: setup ? setup.playbook : 'None right now' },
    ],
  }
}

/** Reads closed 15-minute candles only. */
export function makeCall(rows: Candle[], sym: Sym): Call | null {
  if (rows.length < WINDOW) return null
  const now = rows.at(-1)!.time + CALL_STEP
  return decide(rows.slice(-WINDOW), lastComplete(group(rows, HOUR), now), lastComplete(group(rows, 4 * HOUR), now), sym, true)
}

export function testCall(rows: Candle[]): RuleTest {
  const hours = group(rows, HOUR)
  const fours = group(rows, 4 * HOUR)
  // The first 30 four-hour candles are needed before there is a trend to read.
  return testRule(rows, Math.max(WINDOW, 30 * 16), (i) => {
    const now = rows[i]!.time + CALL_STEP
    const { side, setup } = decide(rows.slice(i - WINDOW + 1, i + 1), lastComplete(hours, now), lastComplete(fours, now), 'BTC')
    if (!side || !setup) return null
    const long = side === 'LONG'
    const mark = rows[i]!.close
    const inside = mark >= setup.entryZone[0] && mark <= setup.entryZone[1]
    return { side: long ? 1 : -1, entry: inside ? mark : long ? setup.entryZone[1] : setup.entryZone[0], stop: setup.sl, target: setup.tps[0], wait: inside ? 0 : 6 }
  })
}
