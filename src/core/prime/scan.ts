import type { Trigger } from './rules.ts'
import { isOn, methodOf, type Method, type PlanView, type PrimeView } from './live.ts'
import { resultR } from './trade.ts'
import { DAY } from './bars.ts'

/** What one market had to say when it was last read. `view` is null until then, or when it could not be loaded. */
export interface Scan { market: string; kind: 'PERP' | 'SPOT' | null; view: PrimeView | null; error: string }
export interface ScanRow { market: string; kind: 'PERP' | 'SPOT' | null; trigger: Trigger; price: number; plan: PlanView }

/** Every trade and every tapped zone of one set of rules, over all markets and both triggers. Nothing is left out for looking bad. */
export function scanRows(scans: Scan[], method: Method, days = 14) {
  const open: ScanRow[] = []
  const zone: ScanRow[] = []
  const closed: ScanRow[] = []
  for (const s of scans) {
    const v = s.view
    if (!v?.feed.ok) continue
    const row = (plan: PlanView): ScanRow => ({ market: s.market, kind: s.kind, trigger: plan.trigger, price: v.price, plan })
    for (const p of v.ended) {
      if (methodOf(p.rule) !== method || p.stage === 'MISSED') continue
      if (isOn(p, v.asOf)) {
        // Two rules can confirm the same trade at once. Only one of them will fill.
        if (!open.some((r) => r.market === s.market && r.trigger === p.trigger)) open.push(row(p))
      }
      else if (p.trade?.closed != null && p.trade.closed >= v.asOf - days * DAY) closed.push(row(p))
    }
    for (const p of v.plans) {
      if (methodOf(p.rule) !== method || p.stage !== 'TAPPED') continue
      // Overlapping zones that wait for the same close are one thing to watch.
      if (!zone.some((r) => r.market === s.market && r.trigger === p.trigger && r.plan.idea.side === p.idea.side && r.plan.needs === p.needs)) zone.push(row(p))
    }
  }
  open.sort((a, b) => b.plan.signal!.decided - a.plan.signal!.decided)
  closed.sort((a, b) => b.plan.trade!.closed! - a.plan.trade!.closed!)
  return { open, zone, closed, sum: closed.reduce((n, r) => n + resultR(r.plan.trade!), 0) }
}

/** Trades fill and move on single minutes, zones only on 15-minute closes. */
export const needsMinutes = (v: PrimeView | null) => Boolean(v?.ended.some((p) => isOn(p, v.asOf)))
