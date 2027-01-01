import type { BlackBox } from '../blackbox'
import type { Candle } from '../events'
import { ema } from '../math.ts'
import { buildOverlayModel, type OverlayModel } from '../overlays.ts'
import { bucketOf } from './bars.ts'
import { tfName } from './market.ts'
import { isOn, type PlanView, type PrimeView } from './live.ts'
import { profileFromCandles } from './profile.ts'
import { FAMILY, type Stage, type Trigger } from './rules.ts'

const STEP: Partial<Record<Stage, [number, string]>> = { CREATED: [0, 'wait for tap'], WATCHING: [0, 'wait for tap'], TAPPED: [1, 'tapped, wait for 15m close'], CONFIRMED: [2, 'confirmed'], ACTIVE: [3, 'trade open'], TP1: [3, 'target 1 reached'] }

/**
 * The nearest black box above and below the price, with the step its plan has reached: tap, reaction, confirmed.
 * A box whose trade is open comes first and stays until the trade ends. Jimmy's own construction: the overlap of two zones of one side.
 */
export function blackBoxes(v: PrimeView, trigger: Trigger | 'both'): BlackBox[] {
  const found = new Map<string, { box: BlackBox; rank: number }>()
  for (const p of [...v.plans, ...v.ended.filter((x) => isOn(x, v.asOf))]) {
    const { idea } = p
    const level = p.signal ? { entry: p.trade?.entry ?? p.signal.ref, stop: p.trade?.stop ?? p.signal.stop, tp1: p.signal.tp1 } : p.draft
    const step = STEP[p.stage]
    if (idea.family !== 'D' || idea.parts.length !== 2 || !level || !step || (trigger !== 'both' && p.trigger !== trigger)) continue
    const zone = (x: (typeof idea.parts)[number]) => ({ side: idea.side, top: x.top, bottom: x.bottom, from: x.from, known: 0, kind: x.kind, scale: 'chart' as const })
    const tap = p.log.find((l) => l.stage === 'TAPPED')
    // Both triggers wait at the same box. It shows the one that is further on.
    const key = [idea.side, idea.top, idea.bottom].join()
    if ((found.get(key)?.rank ?? -1) >= step[0]) continue
    found.set(key, { rank: step[0], box: {
      id: idea.id, state: idea.side > 0 ? 'BUY' : 'SELL', top: idea.top, bottom: idea.bottom, from: idea.from, zones: [zone(idea.parts[0]!), zone(idea.parts[1]!)],
      signalTime: idea.created, signalIndex: 0, tapIndex: null, tapTime: tap ? tap.time - 1 : null, entry: level.entry, stop: level.stop, target: level.tp1, status: step[1],
    } })
  }
  const away = (b: BlackBox) => Math.max(0, b.bottom - v.price, v.price - b.top)
  const nearest = (state: BlackBox['state']) => [...found.values()].filter((x) => x.box.state === state).sort((a, b) => Number(b.rank > 2) - Number(a.rank > 2) || away(a.box) - away(b.box)).slice(0, 1).map((x) => x.box)
  return [...nearest('BUY'), ...nearest('SELL')]
}

/** PRIME's own levels in the shape the shared chart already draws. `candles` are the closed ones on the chart. */
export function primeOverlay(v: PrimeView, candles: Candle[], tf: number, trigger: Trigger, vwap: number[] = [], main: PlanView | null = null): OverlayModel {
  const shared = buildOverlayModel(candles)
  const first = candles[0]?.time ?? 0
  const last = candles.at(-1)?.time ?? 0
  // Zones start on other timeframes, so they are moved to the chart candle that contains that moment.
  const at = (time: number) => Math.min(last, Math.max(first, bucketOf(time, tf)))
  const boxes = blackBoxes(v, main ? 'both' : trigger).map((b) => ({ ...b, from: at(b.from), tapTime: b.tapTime == null ? null : at(b.tapTime), zones: b.zones.map((z) => ({ ...z, from: at(z.from) })) as BlackBox['zones'] }))
  const fresh = (touches: number) => (touches ? 'tested' : 'fresh')
  const line = (kind: 'high' | 'low') => {
    const [a, b] = v.pivots.filter((p) => p.kind === kind).slice(-2)
    if (!a || !b || at(b.time) <= first || at(a.time) >= at(b.time)) return []
    // When it begins before the chart does, it enters at the price it has there, so that its slope stays true.
    const t1 = at(a.time)
    const p1 = a.time < first ? b.price - ((b.price - a.price) * (at(b.time) - first)) / (at(b.time) - a.time) : a.price
    return [{ t1, p1, t2: at(b.time), p2: b.price, kind: kind === 'high' ? 'resistance' as const : 'support' as const }]
  }
  // The line follows falling highs, or else rising lows. The other one is moved to the furthest wick since it began.
  const channel = () => {
    const pair = (kind: 'high' | 'low') => v.pivots.filter((p) => p.kind === kind).slice(-2)
    const [highs, lows] = [pair('high'), pair('low')]
    const down = highs.length === 2 && highs[1]!.price < highs[0]!.price
    if (!down && !(lows.length === 2 && lows[1]!.price > lows[0]!.price)) return null
    const [a, b] = down ? highs : lows
    const [t1, t2] = [at(a!.time), at(b!.time)]
    if (t1 >= t2 || a!.time < first) return null
    const on = (time: number) => a!.price + ((b!.price - a!.price) * (time - t1)) / (t2 - t1)
    const away = candles.filter((c) => c.time >= t1).map((c) => (down ? c.low : c.high) - on(c.time))
    return { t1, p1: a!.price, t2, p2: b!.price, offset: down ? Math.min(...away) : Math.max(...away) }
  }
  // The early and the safer trigger wait at the same zone, so each zone is drawn once.
  const plans = (): NonNullable<OverlayModel['plans']> => {
    const out = new Map<string, NonNullable<OverlayModel['plans']>[number]>()
    const side = (p: PlanView) => (p.idea.side > 0 ? 'bull' as const : 'bear' as const)
    const entry = (p: PlanView) => p.trade?.entry ?? p.signal!.ref
    // The main trade has its own drawing beside the last candle. Both triggers can hold the very same entry.
    for (const p of v.ended) if (isOn(p, v.asOf) && !(main?.signal && main.idea.side === p.idea.side && entry(main) === entry(p))) {
      const price = entry(p)
      out.set(`open${p.idea.side}${price}`, { side: side(p), top: price, bottom: price, time: first, open: true, label: `${p.idea.side > 0 ? 'LONG' : 'SHORT'} open · ${FAMILY[p.idea.family]}` })
    }
    for (const p of v.plans) out.set([p.idea.side, p.idea.top, p.idea.bottom].join(), { side: side(p), top: p.idea.top, bottom: p.idea.bottom, time: at(p.idea.from), open: false, label: `${p.idea.side > 0 ? 'BUY' : 'SELL'} plan · ${FAMILY[p.idea.family]}` })
    return [...out.values()]
  }
  const pools = v.pools.filter((p) => p.used == null)
  const closes = candles.map((c) => c.close)
  const profile = profileFromCandles(candles)
  return {
    ...shared,
    boxes,
    zones: v.zones.filter((z) => z.kind === 'OB').map((z) => ({ kind: z.side > 0 ? 'buy' : 'sell', top: z.top, bottom: z.bottom, time: at(z.from), label: `${tfName(z.tf)} ${z.side > 0 ? 'demand' : 'supply'} · ${fresh(z.touches)}` })),
    gaps: v.zones.filter((z) => z.kind === 'FVG').map((z) => ({ side: z.side > 0 ? 'bull' : 'bear', top: z.top, bottom: z.bottom, time: at(z.from), fill: z.fill > 0 ? 'partial' : 'fresh' })),
    levels: [
      ...pools.map((p) => ({ price: p.price, label: p.label.replace('Previous ', 'Prev ').replace(' session', ''), strength: 1 })),
      ...(v.profile ? [{ price: v.profile.poc, label: 'Prev day POC est.', strength: 1, volume: true }, { price: v.profile.vah, label: 'Prev day VAH est.', strength: 1, volume: true }, { price: v.profile.val, label: 'Prev day VAL est.', strength: 1, volume: true }] : []),
    ],
    trends: [...line('high'), ...line('low')],
    fibs: v.swings.map((s) => ({ side: s.side > 0 ? 'bull' as const : 'bear' as const, top: s.top, bottom: s.bottom, time: at(s.to), label: `${tfName(s.tf)} fib 0.5–0.618 ${s.side > 0 ? 'buy' : 'sell'}${s.side === v.lean ? '' : ', against 4H'}` })),
    channel: channel(),
    plans: plans(),
    pattern: null,
    // Marks of older candles keep their own time, so they are not put on the first candle of the chart.
    structure: v.breaks.map((b) => ({ kind: b.kind, time: Math.min(last, bucketOf(b.known - 1, tf)), price: b.price, side: b.side > 0 ? 'bull' : 'bear' })),
    liquidity: [
      ...pools.map((p) => ({ kind: p.kind === 'high' ? 'EQH' as const : 'EQL' as const, time: at(p.time), price: p.price, label: `${p.label} stops?` })),
      ...v.pools.filter((p) => p.breached != null && p.used != null).map((p) => ({ kind: 'SWEEP' as const, time: Math.min(last, bucketOf(p.used! - 1, tf)), price: p.price, label: `${p.label} swept` })),
    ],
    ema: [9, 20].map((period) => ({ period, values: ema(closes, period) })),
    vwap,
    profile: profile?.bins ?? [],
    poc: profile?.poc ?? 0,
  }
}
