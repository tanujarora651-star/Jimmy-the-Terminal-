import type { Trigger } from './rules.ts'
import { inShow, isOn, methodOf, type Show, type PlanView, type PrimeView } from './live.ts'
import { resultR } from './trade.ts'
import { DAY } from './bars.ts'

/** What one market had to say when it was last read. `view` is null until then, or when it could not be loaded. */
export interface Scan { market: string; kind: 'PERP' | 'SPOT' | null; view: PrimeView | null; error: string }
export interface ScanRow { market: string; kind: 'PERP' | 'SPOT' | null; trigger: Trigger; price: number; plan: PlanView; both?: boolean }

/** Every trade and every tapped zone of the chosen rules, over all markets and both triggers. Nothing is left out for looking bad. */
export function scanRows(scans: Scan[], show: Show, days = 14) {
  const open: ScanRow[] = []
  const zone: ScanRow[] = []
  const wait: ScanRow[] = []
  const closed: ScanRow[] = []
  for (const s of scans) {
    const v = s.view
    if (!v?.feed.ok) continue
    const row = (plan: PlanView): ScanRow => ({ market: s.market, kind: s.kind, trigger: plan.trigger, price: v.price, plan })
    for (const p of v.ended) {
      if (!inShow(p.rule, show) || p.stage === 'MISSED') continue
      if (isOn(p, v.asOf)) {
        // The early and the safer trigger often enter on the same candle: one row that says both.
        const twin = open.find((r) => r.market === s.market && r.trigger !== p.trigger && r.plan.rule.split('-')[1] === p.rule.split('-')[1] && r.plan.idea.side === p.idea.side && r.plan.signal!.ref === p.signal!.ref && r.plan.signal!.stop === p.signal!.stop)
        if (twin) {
          twin.both = true
          continue
        }
        // Two rules can confirm the same trade at once. Only one of them will fill.
        if (!open.some((r) => r.market === s.market && r.trigger === p.trigger && methodOf(r.plan.rule) === methodOf(p.rule))) open.push(row(p))
      }
      else if (p.trade?.closed != null && p.trade.closed >= v.asOf - days * DAY) closed.push(row(p))
    }
    for (const p of v.plans) {
      if (!inShow(p.rule, show)) continue
      if (p.stage !== 'TAPPED') {
        // Both triggers wait at the same zone.
        if (!wait.some((r) => r.market === s.market && r.plan.idea.side === p.idea.side && r.plan.idea.top === p.idea.top && r.plan.idea.bottom === p.idea.bottom)) wait.push(row(p))
        continue
      }
      // Overlapping zones that wait for the same close are one thing to watch.
      if (!zone.some((r) => r.market === s.market && r.trigger === p.trigger && r.plan.idea.side === p.idea.side && r.plan.needs === p.needs)) zone.push(row(p))
    }
  }
  open.sort((a, b) => b.plan.signal!.decided - a.plan.signal!.decided)
  closed.sort((a, b) => b.plan.trade!.closed! - a.plan.trade!.closed!)
  const far = (r: ScanRow) => Math.abs((r.plan.idea.side > 0 ? r.plan.idea.top : r.plan.idea.bottom) / r.price - 1)
  wait.sort((a, b) => far(a) - far(b))
  return { open, zone, wait, closed, sum: closed.reduce((n, r) => n + resultR(r.plan.trade!), 0) }
}

/** Trades fill and move on single minutes, zones only on 15-minute closes. */
export const needsMinutes = (v: PrimeView | null) => Boolean(v?.ended.some((p) => isOn(p, v.asOf)))
