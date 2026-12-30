import type { Candle } from './events'
import { buildLevels } from './levels.ts'
import { ema, lastFinite, atr } from './math.ts'

export interface NewsHeadline {
  id: string
  title: string
  url: string
  source: string
  publishedAt: number
  tag: 'BTC' | 'GOLD' | 'MACRO'
  sentiment: 'Bullish' | 'Bearish' | 'Neutral'
  highImpact: boolean
}

export interface MacroEvent {
  name: string
  when: string
  btc: string
  gold: string
}

export interface BotReport {
  id: 'Scalping' | 'Intraday' | 'Swing'
  horizon: string
  thesis: string
  stage: 'Paper' | 'Live' | 'Quarantined'
  winRate: number
  profitFactor: number
  expectancy: number
  trades: number
  signal: 'LONG' | 'SHORT' | 'FLAT'
}

const BULL = ['etf inflow', 'rate cut', 'dovish', 'approval', 'adoption', 'rally', 'stimulus', 'inflows', 'record high']
const BEAR = ['hack', 'lawsuit', 'rate hike', 'hawkish', 'ban', 'outflow', 'selloff', 'recession', 'liquidation', 'war']
const HIGH = ['fomc', 'fed', 'cpi', 'nfp', 'payroll', 'powell', 'inflation', 'gdp', 'war', 'etf']

function tagOf(text: string): NewsHeadline['tag'] {
  const t = text.toLowerCase()
  if (t.includes('gold') || t.includes('xau')) return 'GOLD'
  if (t.includes('fed') || t.includes('cpi') || t.includes('inflation') || t.includes('payroll') || t.includes('macro')) return 'MACRO'
  return 'BTC'
}

function sentimentOf(text: string): NewsHeadline['sentiment'] {
  const t = text.toLowerCase()
  const bull = BULL.some((w) => t.includes(w))
  const bear = BEAR.some((w) => t.includes(w))
  if (bull && !bear) return 'Bullish'
  if (bear && !bull) return 'Bearish'
  return 'Neutral'
}

async function getJson<T>(url: string): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 4000)
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' })
    if (!res.ok) throw new Error(String(res.status))
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

export async function loadHeadlines(): Promise<NewsHeadline[]> {
  const out: NewsHeadline[] = []
  try {
    const data = await getJson<{ articles?: { title: string; link: string; source?: string; pubDate?: string; description?: string }[] }>(
      'https://cryptocurrency.cv/api/news?limit=24',
    )
    for (const [i, a] of (data.articles ?? []).entries()) {
      const text = `${a.title} ${a.description ?? ''}`
      out.push({
        id: `cv-${i}`,
        title: a.title,
        url: a.link,
        source: a.source || 'cryptocurrency.cv',
        publishedAt: Date.parse(a.pubDate || '') || Date.now(),
        tag: tagOf(text),
        sentiment: sentimentOf(text),
        highImpact: HIGH.some((w) => text.toLowerCase().includes(w)),
      })
    }
  } catch {
    /* fallback below */
  }
  if (out.length) return out
  try {
    const data = await getJson<{ items?: { no?: number; time?: string; source?: string; en?: string; url?: string }[] }>(
      'https://api.eqn.news/public/v1/news?limit=20',
    )
    return (data.items ?? []).map((a, i) => {
      const title = a.en || 'Untitled'
      return {
        id: `eqn-${a.no ?? i}`,
        title,
        url: a.url || 'https://eqn.news',
        source: a.source || 'Equation News',
        publishedAt: Date.parse(a.time || '') || Date.now(),
        tag: tagOf(title),
        sentiment: sentimentOf(title),
        highImpact: HIGH.some((w) => title.toLowerCase().includes(w)),
      }
    })
  } catch {
    return []
  }
}

function nextWeekday(from: Date, weekday: number): Date {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()))
  const delta = (weekday - d.getUTCDay() + 7) % 7 || 7
  d.setUTCDate(d.getUTCDate() + delta)
  return d
}

function firstFriday(from: Date): Date {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1))
  while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() + 1)
  if (d.getTime() < from.getTime()) {
    d.setUTCMonth(d.getUTCMonth() + 1, 1)
    while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() + 1)
  }
  return d
}

export function macroRadar(now = new Date()): MacroEvent[] {
  const nfp = firstFriday(now)
  const cpi = nextWeekday(now, 3)
  const fomc = nextWeekday(now, 3)
  fomc.setUTCDate(fomc.getUTCDate() + 14)
  const gdp = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
  const fmt = (d: Date) => d.toISOString().slice(0, 10)
  return [
    { name: 'NFP payrolls', when: fmt(nfp), btc: 'High sensitivity to a hot or cold print', gold: 'Often bid on a weak labor print' },
    { name: 'CPI window', when: fmt(cpi), btc: 'Hawkish surprise usually pressures risk', gold: 'Inflation surprise can lift gold' },
    { name: 'FOMC watch', when: fmt(fomc), btc: 'Rate path drives dollar liquidity', gold: 'Real-yield shifts dominate gold' },
    { name: 'GDP window', when: fmt(gdp), btc: 'Growth scare can hit high beta', gold: 'Slowdown hedge bid is possible' },
  ]
}

function scoreTrades(pnls: number[]): Pick<BotReport, 'winRate' | 'profitFactor' | 'expectancy' | 'trades' | 'stage'> {
  const trades = pnls.length
  const wins = pnls.filter((p) => p > 0)
  const losses = pnls.filter((p) => p <= 0)
  const grossWin = wins.reduce((s, p) => s + p, 0)
  const grossLoss = Math.abs(losses.reduce((s, p) => s + p, 0))
  const expectancy = trades ? pnls.reduce((s, p) => s + p, 0) / trades : 0
  return {
    trades,
    winRate: trades ? wins.length / trades : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0,
    expectancy,
    stage: trades >= 8 && expectancy < 0 ? 'Quarantined' : 'Paper',
  }
}

export function runBots(candles: Candle[], funding: number): BotReport[] {
  const levels = buildLevels(candles)
  const last = candles.at(-1)
  const a = lastFinite(atr(candles, 14)) || 1
  const closes = candles.map((c) => c.close)
  const fast = ema(closes, 8)
  const slow = ema(closes, 21)

  const scalp: number[] = []
  for (let i = 20; i < candles.length - 2; i += 2) {
    const c = candles[i]!
    const sweep = c.low < candles[i - 1]!.low && c.close > candles[i - 1]!.low
    const side = sweep ? 1 : c.high > candles[i - 1]!.high && c.close < candles[i - 1]!.high ? -1 : 0
    if (!side) continue
    scalp.push((side * (candles[i + 2]!.close - c.close)) / a)
  }
  const scalpSignal: BotReport['signal'] =
    last && last.low < (candles.at(-2)?.low ?? last.low) && last.close > (candles.at(-2)?.close ?? last.close) ? 'LONG' : last && last.high > (candles.at(-2)?.high ?? last.high) && last.close < (candles.at(-2)?.close ?? last.close) ? 'SHORT' : 'FLAT'

  const intra: number[] = []
  for (let i = 30; i < candles.length - 3; i += 3) {
    const c = candles[i]!
    const side = c.close >= levels.profile.poc ? 1 : -1
    intra.push((side * (candles[i + 3]!.close - c.close)) / a)
  }
  const intraSignal: BotReport['signal'] = last && last.close >= levels.profile.poc ? 'LONG' : 'SHORT'

  const swing: number[] = []
  for (let i = 40; i < candles.length - 4; i += 4) {
    const side = (fast[i] ?? 0) >= (slow[i] ?? 0) ? 1 : -1
    const fade = funding > 0.0003 ? -1 : funding < -0.0003 ? 1 : side
    swing.push((fade * (candles[i + 4]!.close - candles[i]!.close)) / a)
  }
  const swingSignal: BotReport['signal'] = funding > 0.0003 ? 'SHORT' : funding < -0.0003 ? 'LONG' : (fast.at(-1) ?? 0) >= (slow.at(-1) ?? 0) ? 'LONG' : 'SHORT'

  return [
    { id: 'Scalping', horizon: '1m–5m', thesis: 'Micro-liquidity sweeps with a reclaim close.', signal: scalpSignal, ...scoreTrades(scalp) },
    { id: 'Intraday', horizon: '15m–1H', thesis: 'Continuation from value, using order blocks and gaps only as context.', signal: intraSignal, ...scoreTrades(intra) },
    { id: 'Swing', horizon: '4H', thesis: 'Higher-timeframe trend, faded when funding is crowded.', signal: swingSignal, ...scoreTrades(swing) },
  ]
}

export function requiredDailyReturn(start: number, target: number, days: number): number {
  return (Math.pow(target / start, 1 / days) - 1) * 100
}

export function compoundPlan(opts: { start: number; target: number; days: number; riskPct: number; leverage: number; winRate: number; payoff: number }) {
  const required = requiredDailyReturn(opts.start, opts.target, opts.days)
  const curve: number[] = [opts.start]
  let equity = opts.start
  for (let i = 0; i < opts.days; i++) {
    equity *= 1 + opts.riskPct / 100
    curve.push(equity)
  }
  let survived = 0
  let reached = 0
  const paths = 200
  for (let p = 0; p < paths; p++) {
    let eq = opts.start
    let peak = eq
    let dead = false
    for (let d = 0; d < opts.days && !dead; d++) {
      for (let t = 0; t < 2; t++) {
        const win = ((p * 17 + d * 13 + t * 7) % 100) / 100 < opts.winRate
        const risk = eq * (opts.riskPct / 100)
        eq += win ? risk * opts.payoff : -risk
        peak = Math.max(peak, eq)
        if (peak >= opts.target) break
        if (eq <= opts.start * 0.5 || (opts.leverage >= 25 && eq < peak * 0.7)) dead = true
      }
    }
    if (peak >= opts.target) reached += 1
    if (!dead && eq > opts.start * 0.5) survived += 1
  }
  return {
    required,
    curve,
    survival: survived / paths,
    reached: reached / paths,
    warnings: [
      `$${opts.start} to $${opts.target} in ${opts.days} days needs about ${required.toFixed(1)}% compounded per day. That is a required rate, not a forecast.`,
      'Survival uses the current backtest win rate and payoff. It is not a promise of returns.',
      opts.leverage > 10 ? 'Leverage above 10x raises liquidation risk even when the stop is defined.' : 'Keep size inside the governor cap.',
    ],
  }
}
