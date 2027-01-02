import type { BookLevel, Candle, Sym, VenueCode } from '../core/events'
import { SYMBOLS } from './symbols.ts'

export type { Timeframe } from './tfguard'
export { TIMEFRAME_MS, candleStepMs, candlesMatchTimeframe } from './tfguard.ts'
import type { Timeframe } from './tfguard'

const RACE_MS = 2500

export async function getJson<T>(url: string, timeout = RACE_MS): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeout)
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' })
    if (!res.ok) throw new Error(`${res.status}`)
    const text = await res.text()
    if (!text.trim()) throw new Error('empty')
    return JSON.parse(text) as T
  } finally {
    clearTimeout(timer)
  }
}

export interface VenueSnapshot {
  venue: VenueCode
  label: string
  sym: Sym
  tf: Timeframe
  last: number
  changePct: number
  candles: Candle[]
  bids: BookLevel[]
  asks: BookLevel[]
  trades: { price: number; qty: number; side: 'buy' | 'sell'; time: number }[]
  funding: number
  oi: number
  oiHist: { time: number; value: number }[]
  fundingHist: { time: number; value: number }[]
  cvd: number
  cvdByVenue: Record<string, number>
  liquidations: { price: number; qty: number; side: 'buy' | 'sell' }[]
  latencyMs: number
  ts: number
  live?: boolean
  market: 'PERP' | 'SPOT'
}

export interface TickerQuote {
  sym: Sym
  last: number
  changePct: number
}

export function parseBinanceKlines(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return []
  return raw.map((row) => {
    const r = row as (string | number)[]
    return { time: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]), buyVolume: Number(r[9]) || 0 }
  })
}

function toMs(time: number): number {
  return time > 0 && time < 1e12 ? time * 1000 : time
}

function cleanHist(rows: { time: number; value: number }[]): { time: number; value: number }[] {
  const map = new Map<number, number>()
  for (const row of rows) {
    const time = toMs(row.time)
    if (time && Number.isFinite(row.value)) map.set(time, row.value)
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value }))
}

function mapTrades(trades: { price: string; qty: string; isBuyerMaker: boolean; time: number }[]) {
  return trades.map((t) => ({
    price: Number(t.price),
    qty: Number(t.qty),
    side: t.isBuyerMaker ? ('sell' as const) : ('buy' as const),
    time: t.time,
  }))
}

export async function loadPerp(host: string, sym: Sym, tf: Timeframe, symbol = SYMBOLS[sym].binance): Promise<VenueSnapshot> {
  const t0 = performance.now()
  const [kl, depth, trades, ticker, prem, oi] = await Promise.all([
    getJson<unknown>(`${host}/fapi/v1/klines?symbol=${symbol}&interval=${tf}&limit=180`),
    getJson<{ bids: string[][]; asks: string[][] }>(`${host}/fapi/v1/depth?symbol=${symbol}&limit=20`),
    getJson<{ price: string; qty: string; isBuyerMaker: boolean; time: number }[]>(`${host}/fapi/v1/trades?symbol=${symbol}&limit=40`),
    getJson<{ lastPrice: string; priceChangePercent: string }>(`${host}/fapi/v1/ticker/24hr?symbol=${symbol}`),
    getJson<{ lastFundingRate: string }>(`${host}/fapi/v1/premiumIndex?symbol=${symbol}`).catch(() => ({ lastFundingRate: '0' })),
    getJson<{ openInterest: string }>(`${host}/fapi/v1/openInterest?symbol=${symbol}`).catch(() => ({ openInterest: '0' })),
  ])
  const candles = parseBinanceKlines(kl)
  if (!candles.length) throw new Error('empty klines')
  const mapped = mapTrades(trades)
  const cvd = mapped.reduce((s, t) => s + (t.side === 'buy' ? t.qty : -t.qty), 0)
  return {
    venue: 'BIN',
    label: 'Binance Perp',
    sym,
    tf,
    last: Number(ticker.lastPrice) || candles.at(-1)!.close,
    changePct: Number(ticker.priceChangePercent) || 0,
    candles,
    bids: depth.bids.map((r) => ({ price: Number(r[0]), qty: Number(r[1]) })),
    asks: depth.asks.map((r) => ({ price: Number(r[0]), qty: Number(r[1]) })),
    trades: mapped,
    funding: Number(prem.lastFundingRate) || 0,
    oi: Number(oi.openInterest) || 0,
    oiHist: [],
    fundingHist: [],
    cvd,
    cvdByVenue: { BIN: cvd },
    liquidations: [],
    latencyMs: Math.round(performance.now() - t0),
    ts: Date.now(),
    market: 'PERP',
  }
}

export async function loadVision(sym: Sym, tf: Timeframe, symbol = SYMBOLS[sym].spot): Promise<VenueSnapshot> {
  const host = 'https://data-api.binance.vision'
  const t0 = performance.now()
  const [kl, depth, trades, ticker] = await Promise.all([
    getJson<unknown>(`${host}/api/v3/klines?symbol=${symbol}&interval=${tf}&limit=180`),
    getJson<{ bids: string[][]; asks: string[][] }>(`${host}/api/v3/depth?symbol=${symbol}&limit=20`),
    getJson<{ price: string; qty: string; isBuyerMaker: boolean; time: number }[]>(`${host}/api/v3/trades?symbol=${symbol}&limit=40`),
    getJson<{ lastPrice: string; priceChangePercent: string }>(`${host}/api/v3/ticker/24hr?symbol=${symbol}`),
  ])
  const candles = parseBinanceKlines(kl)
  if (!candles.length) throw new Error('empty vision klines')
  const mapped = mapTrades(trades)
  const cvd = mapped.reduce((s, t) => s + (t.side === 'buy' ? t.qty : -t.qty), 0)
  return {
    venue: 'BIN',
    label: sym === 'XAU' ? 'PAXG Spot' : 'Binance Spot',
    sym,
    tf,
    last: Number(ticker.lastPrice) || candles.at(-1)!.close,
    changePct: Number(ticker.priceChangePercent) || 0,
    candles,
    bids: depth.bids.map((r) => ({ price: Number(r[0]), qty: Number(r[1]) })),
    asks: depth.asks.map((r) => ({ price: Number(r[0]), qty: Number(r[1]) })),
    trades: mapped,
    funding: 0,
    oi: 0,
    oiHist: [],
    fundingHist: [],
    cvd,
    cvdByVenue: { BIN: cvd },
    liquidations: [],
    latencyMs: Math.round(performance.now() - t0),
    ts: Date.now(),
    market: 'SPOT',
  }
}

export async function loadOiHist(sym: Sym): Promise<{ time: number; value: number }[]> {
  try {
    const rows = await getJson<{ time: number; open_interest: number }[]>(
      `https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract=${sym}_USDT&interval=15m&limit=60`,
      4000,
    )
    return cleanHist(rows.map((r) => ({ time: Number(r.time), value: Number(r.open_interest) })))
  } catch {
    return []
  }
}

export async function loadFundingHist(sym: Sym, host = 'https://www.binance.com'): Promise<{ time: number; value: number }[]> {
  try {
    const rows = await getJson<{ fundingTime: number; fundingRate: string }[]>(
      `${host}/fapi/v1/fundingRate?symbol=${SYMBOLS[sym].binance}&limit=40`,
      4000,
    )
    return cleanHist(rows.map((r) => ({ time: Number(r.fundingTime), value: Number(r.fundingRate) })))
  } catch {
    return []
  }
}

export async function enrichHistory(snap: VenueSnapshot): Promise<VenueSnapshot> {
  const [oiHist, fundingHist] = await Promise.all([loadOiHist(snap.sym), loadFundingHist(snap.sym)])
  return {
    ...snap,
    oiHist,
    fundingHist,
    funding: snap.funding || fundingHist.at(-1)?.value || 0,
    oi: snap.oi || oiHist.at(-1)?.value || 0,
  }
}

export async function loadVenue(sym: Sym, tf: Timeframe = '15m'): Promise<VenueSnapshot> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await loadPerp('https://www.binance.com', sym, tf)
    } catch {
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)))
    }
  }
  return loadVision(sym, tf)
}

/** Older candles in pages, for measuring a rule on more history than the chart shows. */
export async function loadHistory(sym: Sym, tf: Timeframe, pages = 4): Promise<Candle[]> {
  const read = async (base: string, symbol: string) => {
    const seen = new Map<number, Candle>()
    let end = ''
    for (let page = 0; page < pages; page++) {
      const rows = parseBinanceKlines(await getJson<unknown>(`${base}/klines?symbol=${symbol}&interval=${tf}&limit=1000${end}`, 8000))
      if (!rows.length) break
      for (const row of rows) seen.set(row.time, row)
      end = `&endTime=${rows[0]!.time - 1}`
      if (rows.length < 1000) break
    }
    // The newest candle is still moving, so it is left out.
    return [...seen.values()].sort((a, b) => a.time - b.time).slice(0, -1)
  }
  try {
    return await read('https://www.binance.com/fapi/v1', SYMBOLS[sym].binance)
  } catch {
    return read('https://data-api.binance.vision/api/v3', SYMBOLS[sym].spot)
  }
}

/** Every candle since `since`, the moving one included, and which market the prices came from. */
export async function loadCandlesSince(sym: Sym, tf: Timeframe, since: number): Promise<{ candles: Candle[]; market: 'PERP' | 'SPOT' }> {
  const read = async (base: string, symbol: string) => {
    const seen = new Map<number, Candle>()
    let end = ''
    for (let page = 0; page < 12; page++) {
      const rows = parseBinanceKlines(await getJson<unknown>(`${base}/klines?symbol=${symbol}&interval=${tf}&limit=1000${end}`, 8000))
      for (const row of rows) if (row.time >= since) seen.set(row.time, row)
      if (rows.length < 1000 || rows[0]!.time <= since) break
      end = `&endTime=${rows[0]!.time - 1}`
    }
    if (!seen.size) throw new Error('empty')
    return [...seen.values()].sort((a, b) => a.time - b.time)
  }
  try {
    return { candles: await read('https://www.binance.com/fapi/v1', SYMBOLS[sym].binance), market: 'PERP' }
  } catch {
    return { candles: await read('https://data-api.binance.vision/api/v3', SYMBOLS[sym].spot), market: 'SPOT' }
  }
}

export async function loadTickerStrip(): Promise<TickerQuote[]> {
  const pairs = (Object.keys(SYMBOLS) as Sym[]).map((sym) => ({ sym, spot: SYMBOLS[sym].spot, perp: SYMBOLS[sym].binance }))
  const out: TickerQuote[] = []
  await Promise.all(
    pairs.map(async (p) => {
      try {
        const row = await getJson<{ lastPrice: string; priceChangePercent: string }>(
          `https://www.binance.com/fapi/v1/ticker/24hr?symbol=${p.perp}`,
        )
        out.push({ sym: p.sym, last: Number(row.lastPrice), changePct: Number(row.priceChangePercent) })
      } catch {
        try {
          const row = await getJson<{ lastPrice: string; priceChangePercent: string }>(
            `https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${p.spot}`,
          )
          out.push({ sym: p.sym, last: Number(row.lastPrice), changePct: Number(row.priceChangePercent) })
        } catch {
          /* quote unavailable */
        }
      }
    }),
  )
  return out
}

export function binanceTradeSockets(sym: Sym): string[] {
  const s = SYMBOLS[sym].binance.toLowerCase()
  return [`wss://fstream.binance.com/market/ws/${s}@aggTrade`, `wss://stream.binance.com:9443/ws/${SYMBOLS[sym].spot.toLowerCase()}@aggTrade`]
}
