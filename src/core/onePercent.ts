/*
 * 1% candle strategy (BTCUSDT, 4-hour candles), PAPER ONLY.
 *
 * TypeScript port of the rules in "MIRRORPIP BTC 4H BODY BAND STRATEGY V1" (Pine v6), (c) Mirrorpip.
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
 * If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 *
 * The same engine runs the back-tests in research/one-percent and the paper journal in the app.
 * Nothing in this file can send an order anywhere.
 */

export interface Bar {
  time: number
  open: number
  high: number
  low: number
  close: number
}

export const H4 = 14_400_000

/** What the published script uses. */
export interface Rules {
  minBody: number
  maxBody: number
  trailBody: number
  targetR: number
  partial: number
  scaleIn: boolean
  riskFilter: boolean
  /** breakout: stop order at the candle's high/low. open: market order at the next candle's open. */
  entry: 'breakout' | 'open'
  /** Not in the published script: start a setup only on the same side as the average of this many closes. */
  trend?: number
}

export const ORIGINAL: Rules = { minBody: 1, maxBody: 3, trailBody: 1, targetR: 4, partial: 0.5, scaleIn: true, riskFilter: true, entry: 'breakout' }
export const OPTIMISED: Rules = { ...ORIGINAL, maxBody: 3.4, trailBody: 1.3 }

/** The published rules plus one change: buy only above the 200-day average, sell only below it. */
export const WITH_TREND: Rules = { ...ORIGINAL, trend: 1200 }

export type Sizing =
  /** Same dollar size for every entry. `streak` multiplies the size after a run of losses: reproduction only. */
  | { kind: 'notional'; usd: number; streak?: { after: number; by: number } }
  /** Risk a share of equity on the complete setup, both entries together. The only sizing the app uses. */
  | { kind: 'risk'; pct: number; maxLeverage: number }
  /** Isolated margin at high leverage. Only for the hypothetical liquidation stress test. */
  | { kind: 'isolated'; marginPct: number; leverage: number }

export interface Costs {
  /** Percent of notional per fill. */
  fee: number
  /** Percent lost to spread and slippage on stop and market fills (not on the limit target). */
  slip: number
}

export const PRESENTER_COSTS: Costs = { fee: 0.055, slip: 0 }
/** 0.06% taker fee plus 0.03% spread and slippage on stop orders. */
export const REAL_COSTS: Costs = { fee: 0.06, slip: 0.03 }

export interface Config {
  rules: Rules
  sizing: Sizing
  costs: Costs
  capital: number
  /** Share of notional that must stay in the account before the exchange closes the position. */
  maintenance: number
  /** Initial margin needed to open, as a share of notional (the script uses 1%). */
  initialMargin: number
  /** Decides the side of a setup; used only by the random-direction baseline. */
  side?: (green: boolean, index: number) => 1 | -1
}

/** The app's fixed paper settings: original rules, no multiplier, 0.25% of equity per complete setup. */
export const PAPER: Config = {
  rules: ORIGINAL,
  sizing: { kind: 'risk', pct: 0.25, maxLeverage: 5 },
  costs: REAL_COSTS,
  capital: 10_000,
  maintenance: 0.005,
  initialMargin: 0.2,
}

export type ExitReason = 'stop' | 'target' | 'liquidated' | 'end'

export interface Exit {
  leg: 1 | 2
  time: number
  price: number
  qty: number
  reason: ExitReason
}

export interface Leg {
  n: 1 | 2
  time: number
  price: number
  qty: number
  left: number
  target: number
  half: boolean
  liq: number
}

export interface Setup {
  id: number
  dir: 1 | -1
  signal: number
  entry: number
  firstStop: number
  stop: number
  legs: Leg[]
  exits: Exit[]
  gross: number
  fees: number
  funding: number
  /** Dollars at risk when the setup was placed (first entry only for fixed-dollar sizing). */
  risk: number
  equityBefore: number
  multiplier: number
  closed: number
  liquidated: boolean
}

export interface Order {
  leg: 1 | 2
  dir: 1 | -1
  /** Trigger price, or NaN for a market order at the next open. */
  price: number
  stop: number
  target: number
  qty: number
  placed: number
  expires: number
}

export type Decision = 'NO TRADE' | 'LONG' | 'SHORT'

export const bodyPct = (bar: Bar) => (Math.abs(bar.close - bar.open) / bar.open) * 100

/** Body strictly between the limits. */
export const qualifies = (bar: Bar, rules: Rules) => {
  const body = bodyPct(bar)
  return body > rules.minBody && body < rules.maxBody
}

export const netOf = (s: Setup) => s.gross - s.fees - s.funding
export const rOf = (s: Setup) => (s.risk > 0 ? netOf(s) / s.risk : 0)

export class OnePercent {
  readonly cfg: Config
  equity: number
  setup: Setup | null = null
  orders: Order[] = []
  closed: Setup[] = []
  losses = 0
  /** After a win, the next setup must risk less (in %) than that win made (in %). */
  filter: { winPct: number } | null = null
  skipped: { dir: 1 | -1; price: number } | null = null
  index = 0
  /** Small candles where the order of events could not be known, so the worst was assumed. */
  ambiguous = 0
  missed = 0
  filtered = 0
  rejected = 0
  orphans = 0
  bust = false
  /** Equity at the last 4-hour close, and the worst point inside that candle, marked to market. */
  mark: number
  worst: number
  /** True when the last qualifying candle went against the 200-day average. */
  against = false
  private ids = 0
  private closes: number[] = []
  private total = 0
  private firstNotional = 0

  constructor(cfg: Config) {
    this.cfg = cfg
    this.equity = cfg.capital
    this.mark = cfg.capital
    this.worst = cfg.capital
  }

  /** Add a finished candle to the long average only. */
  learn(bar: Bar) {
    const n = this.cfg.rules.trend
    if (!n) return
    this.closes.push(bar.close)
    this.total += bar.close
    if (this.closes.length > n) this.total -= this.closes[this.closes.length - 1 - n]
  }

  /** The long average, or null until there are enough candles. */
  get average() {
    const n = this.cfg.rules.trend
    return n && this.closes.length >= n ? this.total / n : null
  }

  /** Feed one finished 4-hour candle. `subs` are the smaller candles inside it, in order, when they exist. */
  step(bar: Bar, subs?: Iterable<Bar>) {
    if (this.bust) return
    this.worst = this.setup ? this.equityAt(bar.open) : this.equity
    if (this.touches(bar)) {
      let any = false
      if (subs) for (const sub of subs) {
        any = true
        this.trade(sub)
      }
      if (!any) this.trade(bar)
    } else if (this.setup) this.dip(bar)
    this.close(bar)
    this.index++
  }

  /** Show what the moving candle has already done, without closing it. Use on a throwaway engine. */
  live(bar: Bar) {
    if (!this.bust && this.touches(bar)) this.trade(bar)
  }

  /** Charge funding on the open position. Positive rates are paid by longs to shorts. */
  fund(rate: number, price: number) {
    if (!this.setup) return
    const paid = this.size() * price * rate * this.setup.dir
    this.setup.funding += paid
    this.equity -= paid
  }

  size() {
    return this.setup ? this.setup.legs.reduce((sum, leg) => sum + leg.left, 0) : 0
  }

  equityAt(price: number) {
    const s = this.setup
    if (!s) return this.equity
    return s.legs.reduce((sum, leg) => sum + s.dir * (price - leg.price) * leg.left, this.equity)
  }

  /** Close whatever is open at this price (end of a test). */
  finish(bar: Bar) {
    if (!this.setup) return
    for (const leg of this.setup.legs) if (leg.left > 0) this.exit(leg, leg.left, bar.close, bar.time + H4, 'end', true)
    this.settle(bar.time + H4)
    this.mark = this.equity
  }

  private touches(bar: Bar) {
    for (const o of this.orders) if (Number.isNaN(o.price) || (o.dir === 1 ? bar.high >= o.price : bar.low <= o.price)) return true
    const s = this.setup
    if (!s) return false
    if (s.dir === 1 ? bar.low <= s.stop : bar.high >= s.stop) return true
    for (const leg of s.legs) {
      if (leg.left <= 0) continue
      if (!leg.half && (s.dir === 1 ? bar.high >= leg.target : bar.low <= leg.target)) return true
      if (s.dir === 1 ? bar.low <= leg.liq : bar.high >= leg.liq) return true
    }
    const cross = this.crossLiquidation()
    return s.dir === 1 ? bar.low <= cross : bar.high >= cross
  }

  /** Price at which the whole account no longer covers the maintenance margin. */
  private crossLiquidation() {
    const s = this.setup
    if (!s || this.cfg.sizing.kind === 'isolated') return Number.NaN
    let qty = 0
    let cost = 0
    for (const leg of s.legs) {
      qty += leg.left
      cost += leg.left * leg.price
    }
    if (!qty) return Number.NaN
    // equity + dir * (p * qty - cost) = maintenance * p * qty
    const p = (s.dir * cost - this.equity) / (qty * (s.dir - this.cfg.maintenance))
    return p > 0 ? p : Number.NaN
  }

  private dip(bar: Bar) {
    if (!this.setup) return
    const edge = this.setup.dir === 1 ? Math.max(bar.low, this.setup.stop) : Math.min(bar.high, this.setup.stop)
    this.worst = Math.min(this.worst, this.equityAt(edge))
  }

  private trade(bar: Bar) {
    const { costs, sizing } = this.cfg
    const fresh: Leg[] = []
    const sure: Leg[] = []
    for (const o of [...this.orders]) {
      const market = Number.isNaN(o.price)
      if (!market && !(o.dir === 1 ? bar.high >= o.price : bar.low <= o.price)) continue
      this.orders = this.orders.filter((x) => x !== o)
      const raw = market ? bar.open : o.dir === 1 ? Math.max(bar.open, o.price) : Math.min(bar.open, o.price)
      // A market order at an open beyond its own stop has no trade left in it.
      if (market && (raw - o.stop) * o.dir <= 0) continue
      const price = raw * (1 + (o.dir * costs.slip) / 100)
      if ((this.size() * price + o.qty * price) * this.cfg.initialMargin > this.equityAt(price)) {
        this.rejected++
        continue
      }
      let s = this.setup
      if (!s) {
        s = {
          id: ++this.ids, dir: o.dir, signal: o.placed, entry: price, firstStop: o.stop, stop: o.stop, legs: [], exits: [],
          gross: 0, fees: 0, funding: 0, risk: this.riskOf(o), equityBefore: this.equity, multiplier: this.multiplier, closed: 0, liquidated: false,
        }
        this.setup = s
        this.firstNotional = o.qty * (market ? raw : o.price)
      } else if (!this.size()) this.orphans++
      const liq = sizing.kind === 'isolated' ? price * (1 - o.dir * (1 / sizing.leverage - this.cfg.maintenance)) : Number.NaN
      const leg: Leg = { n: o.leg, time: bar.time, price, qty: o.qty, left: o.qty, target: price + o.dir * this.cfg.rules.targetR * Math.abs(price - s.stop), half: false, liq }
      s.legs.push(leg)
      fresh.push(leg)
      if (market) sure.push(leg)
      const fee = (o.qty * price * costs.fee) / 100
      s.fees += fee
      this.equity -= fee
    }
    const s = this.setup
    if (!s) return
    const worse = (a: number, b: number) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : s.dir === 1 ? Math.max(a, b) : Math.min(a, b))
    const cross = this.crossLiquidation()
    this.dip(bar)
    for (const leg of s.legs) {
      if (leg.left <= 0) continue
      const liq = worse(leg.liq, cross)
      const level = worse(s.stop, liq)
      const hitStop = s.dir === 1 ? bar.low <= level : bar.high >= level
      const hitTarget = !leg.half && (s.dir === 1 ? bar.high >= leg.target : bar.low <= leg.target)
      if (hitStop) {
        // Entry and stop, or stop and target, inside one small candle: the order is unknown, so count the loss.
        if ((fresh.includes(leg) && !sure.includes(leg)) || hitTarget) this.ambiguous++
        const gapped = !fresh.includes(leg) && (s.dir === 1 ? bar.open < level : bar.open > level)
        const liquidated = !Number.isNaN(liq) && level === liq && liq !== s.stop
        this.exit(leg, leg.left, gapped ? bar.open : level, bar.time, liquidated ? 'liquidated' : 'stop', true)
        if (liquidated) s.liquidated = true
      } else if (hitTarget) {
        this.exit(leg, leg.qty * this.cfg.rules.partial, leg.target, bar.time, 'target', false)
        leg.half = true
      }
    }
    if (s.liquidated && sizing.kind !== 'isolated') {
      // The exchange takes what is left of the margin.
      s.gross -= Math.max(0, this.equity)
      this.equity = 0
      this.bust = true
      this.orders = []
      this.settle(bar.time)
      this.mark = this.worst = 0
    }
    this.worst = Math.min(this.worst, this.equityAt(bar.close))
  }

  private exit(leg: Leg, qty: number, at: number, time: number, reason: ExitReason, slips: boolean) {
    const s = this.setup!
    const { costs, sizing } = this.cfg
    const price = slips ? at * (1 - (s.dir * costs.slip) / 100) : at
    let gross = s.dir * (price - leg.price) * qty
    // Isolated margin: a liquidated entry loses its whole margin, never more.
    if (sizing.kind === 'isolated') {
      const margin = (leg.price * qty) / sizing.leverage
      gross = reason === 'liquidated' ? -margin : Math.max(gross, -margin)
    }
    const fee = (qty * price * costs.fee) / 100
    leg.left -= qty
    s.gross += gross
    s.fees += fee
    this.equity += gross - fee
    s.exits.push({ leg: leg.n, time, price, qty, reason })
  }

  private settle(time: number) {
    const s = this.setup!
    s.closed = time
    this.closed.push(s)
    const net = netOf(s)
    if (net > 0) {
      this.losses = 0
      this.filter = this.cfg.rules.riskFilter ? { winPct: (net / this.firstNotional) * 100 } : null
    } else {
      this.losses++
      this.filter = null
    }
    this.setup = null
    if (this.equity <= 0) this.bust = true
  }

  get multiplier() {
    const { sizing } = this.cfg
    return sizing.kind === 'notional' && sizing.streak && this.losses >= sizing.streak.after ? sizing.streak.by : 1
  }

  private riskOf(o: Order) {
    const { sizing } = this.cfg
    if (sizing.kind === 'risk') return (this.equity * sizing.pct) / 100
    const from = Number.isNaN(o.price) ? (o.target + this.cfg.rules.targetR * o.stop) / (1 + this.cfg.rules.targetR) : o.price
    return Math.abs(from - o.stop) * o.qty
  }

  /** Loss per coin if this entry goes straight to its stop, costs included. */
  private lossPerCoin(price: number, stop: number) {
    const { costs } = this.cfg
    return Math.abs(price - stop) + ((price + stop) * (costs.fee + costs.slip)) / 100
  }

  private firstQty(price: number, stop: number) {
    const { sizing } = this.cfg
    if (sizing.kind === 'notional') return (sizing.usd / price) * this.multiplier
    if (sizing.kind === 'isolated') return (Math.max(0, this.equity) * (sizing.marginPct / 100) * sizing.leverage) / price
    return Math.min((this.equity * sizing.pct) / 200 / this.lossPerCoin(price, stop), (this.equity * sizing.maxLeverage) / 2 / price)
  }

  private secondQty(price: number) {
    const s = this.setup!
    const { sizing } = this.cfg
    if (sizing.kind === 'notional') return (sizing.usd / price) * s.multiplier
    if (sizing.kind === 'isolated') return s.legs[0].qty
    // Same size as the first entry, unless that would put more than the setup's whole budget at risk.
    const { costs } = this.cfg
    const open = s.legs.reduce((sum, leg) => sum + Math.max(0, s.dir * (leg.price - s.stop) + (s.stop * (costs.fee + costs.slip)) / 100) * leg.left, 0)
    const room = Math.max(0, s.risk - open + Math.min(0, netOf(s)))
    return Math.min(s.legs[0].qty, room / this.lossPerCoin(price, s.stop))
  }

  /** Everything the script does when a 4-hour candle is confirmed, in the script's own order. */
  private close(bar: Bar) {
    const { rules } = this.cfg
    this.learn(bar)
    this.against = false
    // 1. A setup skipped by the filter uses the filter up only if its order would have filled.
    if (this.skipped) {
      if (this.skipped.dir === 1 ? bar.high >= this.skipped.price : bar.low <= this.skipped.price) this.filter = null
      this.skipped = null
    }
    if (this.orders.some((o) => o.leg === 1)) this.missed++
    // 2. Finished setup: loss streak and last win.
    if (this.setup) {
      if (this.setup.legs.length) this.filter = null
      if (!this.size()) this.settle(this.setup.exits[this.setup.exits.length - 1].time)
    }
    this.orders = []
    const green = bar.close > bar.open
    const red = bar.close < bar.open
    const s = this.setup
    // 3. Shared trailing stop, only on a strong candle in the trade's direction, never backwards.
    if (s && bodyPct(bar) > rules.trailBody) {
      if (s.dir === 1 && green) s.stop = Math.max(s.stop, bar.low)
      if (s.dir === -1 && red) s.stop = Math.min(s.stop, bar.high)
    }
    this.mark = s ? this.equityAt(bar.close) : this.equity
    this.worst = Math.min(this.worst, this.mark)
    if (this.bust || this.equity <= 0) {
      this.bust = true
      return
    }
    if (!(green || red) || !qualifies(bar, rules)) return
    const time = bar.time + H4
    const order = (leg: 1 | 2, dir: 1 | -1, price: number, stop: number, qty: number): Order => ({
      leg, dir, stop, qty, placed: time, expires: time + H4,
      price: rules.entry === 'open' ? Number.NaN : price,
      target: price + dir * rules.targetR * Math.abs(price - stop),
    })
    // 4. Flat: place the breakout order for the next candle only.
    if (!s) {
      const dir = this.cfg.side ? this.cfg.side(green, this.index) : green ? 1 : -1
      if (rules.trend) {
        const average = this.average
        if (average === null || (dir === 1 ? bar.close <= average : bar.close >= average)) {
          this.against = true
          return
        }
      }
      const price = rules.entry === 'open' ? bar.close : dir === 1 ? bar.high : bar.low
      const stop = dir === 1 ? bar.low : bar.high
      if (price === stop) return
      if (this.filter && (Math.abs(price - stop) / price) * 100 >= this.filter.winPct) {
        this.skipped = { dir, price: rules.entry === 'open' ? (dir === 1 ? -Infinity : Infinity) : price }
        this.filtered++
        return
      }
      const qty = this.firstQty(price, stop)
      if (qty > 0) this.orders.push(order(1, dir, price, stop, qty))
      return
    }
    // 5. In a trade: one more entry on a later qualifying candle in the same direction.
    if (rules.scaleIn && s.legs.length < 2 && (s.dir === 1 ? green : red)) {
      const price = rules.entry === 'open' ? bar.close : s.dir === 1 ? bar.high : bar.low
      if ((price - s.stop) * s.dir <= 0) return
      const qty = this.secondQty(price)
      if (qty > 0) this.orders.push(order(2, s.dir, price, s.stop, qty))
    }
  }
}
