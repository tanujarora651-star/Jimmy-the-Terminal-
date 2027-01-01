import type { Candle, Sym } from '../core/events'
import { DAY } from '../core/prime/bars.ts'
import type { Liquidation } from '../core/prime/liquidity'
import { PERP_COSTS, SPOT_COSTS } from '../core/prime/rules.ts'
import { getJson, loadPerp, loadVision, parseBinanceKlines, type Timeframe, type VenueSnapshot } from './fetch.ts'
import { handleBinanceFrame, keepOpen, type StreamHandlers } from './stream.ts'

/**
 * Markets of the PRIME workspace. Each one names a single instrument. A market is read from one source at a time,
 * for every timeframe together, and two instruments are never joined into one chart.
 */
export interface PrimeMarket {
  id: string
  name: string
  perp?: string
  spot?: string
  note: string
  /** Shown in the list, but there is no lawful free candle feed for it here. */
  missing?: boolean
}

export const PRIME_MARKETS: PrimeMarket[] = [
  { id: 'BTC', name: 'BTC/USDT', perp: 'BTCUSDT', spot: 'BTCUSDT', note: 'Bitcoin' },
  { id: 'XAU', name: 'XAUUSDT perp', perp: 'XAUUSDT', note: 'Binance gold perpetual. Not spot XAUUSD' },
  { id: 'XAUUSD', name: 'XAU/USD spot', note: 'Reference price only. No authorised candle feed, so no plans', missing: true },
  { id: 'PAXG', name: 'PAXG/USDT', spot: 'PAXGUSDT', note: 'A gold-backed token. Not XAUUSD' },
  { id: 'ETH', name: 'ETH/USDT', perp: 'ETHUSDT', spot: 'ETHUSDT', note: 'Ether' },
  { id: 'SOL', name: 'SOL/USDT', perp: 'SOLUSDT', spot: 'SOLUSDT', note: 'Solana' },
  { id: 'BNB', name: 'BNB/USDT', perp: 'BNBUSDT', spot: 'BNBUSDT', note: 'BNB' },
  { id: 'XRP', name: 'XRP/USDT', perp: 'XRPUSDT', spot: 'XRPUSDT', note: 'XRP' },
  { id: 'XAG', name: 'XAGUSDT perp', perp: 'XAGUSDT', note: 'Binance silver perpetual. Not spot silver' },
  { id: 'CL', name: 'CLUSDT perp', perp: 'CLUSDT', note: 'Binance crude oil perpetual. Not the NYMEX future' },
  { id: 'DXY', name: 'US dollar index', note: 'No free official feed. Not shown and not used', missing: true },
]

export type SourceKind = 'PERP' | 'SPOT'
export interface Source { kind: SourceKind; symbol: string; base: string; label: string }

const PERP_HOSTS = ['https://www.binance.com', 'https://fapi.binance.com']
const SPOT_HOST = 'https://data-api.binance.vision'

export const costsOf = (kind: SourceKind) => (kind === 'PERP' ? PERP_COSTS : SPOT_COSTS)

/** Picks the source once. Coins may fall back to their own spot market, as a whole and with a label. Gold, silver and oil never do. */
export async function findSource(m: PrimeMarket): Promise<Source> {
  if (m.perp) for (const host of PERP_HOSTS) {
    try {
      const rows = parseBinanceKlines(await getJson<unknown>(`${host}/fapi/v1/klines?symbol=${m.perp}&interval=15m&limit=2`, 4000))
      if (rows.length) return { kind: 'PERP', symbol: m.perp, base: `${host}/fapi/v1`, label: `Binance ${m.perp} perpetual` }
    } catch {
      /* next host */
    }
  }
  if (!m.spot) throw new Error(`${m.name} could not be loaded. Another instrument is not shown in its place.`)
  return { kind: 'SPOT', symbol: m.spot, base: `${SPOT_HOST}/api/v3`, label: `Binance ${m.spot} spot` }
}

/** Every candle from `from` on, asked for in parallel. The newest may still be moving. */
export async function candlesFrom(s: Source, interval: '1m' | '15m', from: number, now: number): Promise<Candle[]> {
  const step = interval === '1m' ? 60_000 : 900_000
  const starts: number[] = []
  for (let t = from; t <= now; t += 1000 * step) starts.push(t)
  const pages = await Promise.all(starts.map((t) => getJson<unknown>(`${s.base}/klines?symbol=${s.symbol}&interval=${interval}&startTime=${t}&limit=1000`, 10_000)))
  const seen = new Map<number, Candle>()
  for (const c of pages.flatMap(parseBinanceKlines)) seen.set(c.time, c)
  return [...seen.values()].sort((a, b) => a.time - b.time)
}

/** The engine always starts on the first of a month, so the same plans come out on every visit. */
export function historyStart(now: number): number {
  const d = new Date(now - 60 * DAY)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
}

export async function loadPrimeChart(m: PrimeMarket, s: Source, tf: Timeframe): Promise<VenueSnapshot> {
  const snap = s.kind === 'PERP' ? await loadPerp(s.base.replace('/fapi/v1', ''), m.id as Sym, tf, s.symbol) : await loadVision(m.id as Sym, tf, s.symbol)
  return { ...snap, label: s.label }
}

/** Open interest and funding as Binance reports them for this very contract. Empty when it does not answer. */
export async function loadPrimeHistory(s: Source, tf: Timeframe): Promise<{ oi: { time: number; value: number }[]; funding: { time: number; value: number }[] }> {
  if (s.kind !== 'PERP') return { oi: [], funding: [] }
  const host = s.base.replace('/fapi/v1', '')
  const [oi, funding] = await Promise.all([
    tf === '1m' ? [] : getJson<{ timestamp: number; sumOpenInterest: string }[]>(`${host}/futures/data/openInterestHist?symbol=${s.symbol}&period=${tf}&limit=200`, 6000).catch(() => []),
    getJson<{ fundingTime: number; fundingRate: string }[]>(`${s.base}/fundingRate?symbol=${s.symbol}&limit=600`, 6000).catch(() => []),
  ])
  const clean = (rows: { time: number; value: number }[], low: number) => rows.filter((p) => p.time > 0 && Number.isFinite(p.value) && p.value > low)
  return {
    oi: clean((Array.isArray(oi) ? oi : []).map((r) => ({ time: Number(r.timestamp), value: Number(r.sumOpenInterest) })), 0),
    funding: clean((Array.isArray(funding) ? funding : []).map((r) => ({ time: Number(r.fundingTime), value: r.fundingRate === '' ? NaN : Number(r.fundingRate) })), -Infinity),
  }
}

/** Live prices from the same instrument as the candles, and nothing else. */
export function primeStream(s: Source, tf: Timeframe, handlers: StreamHandlers, onForced: (row: Liquidation) => void): () => void {
  const x = s.symbol.toLowerCase()
  let live = true
  let last = 0
  const mark = (time: number) => {
    last = Date.now()
    handlers.onStatus?.({ live: true, latencyMs: Math.max(0, Date.now() - time) })
  }
  const read = (raw: unknown) => {
    const data = ((raw as { data?: unknown }).data ?? raw) as { e?: string; o?: { S: string; q: string; ap?: string; p: string; T: number } }
    if (data.e === 'forceOrder' && data.o) {
      if (live) onForced({ price: Number(data.o.ap) || Number(data.o.p), qty: Number(data.o.q), side: data.o.S === 'SELL' ? 'sell' : 'buy', time: Number(data.o.T) })
      return
    }
    handleBinanceFrame(raw, tf, () => live, handlers, mark)
  }
  const urls = s.kind === 'PERP'
    ? [`wss://fstream.binance.com/market/stream?streams=${x}@aggTrade/${x}@kline_${tf}/${x}@forceOrder`, `wss://fstream.binance.com/public/stream?streams=${x}@depth20@100ms`].map((u) => [u])
    : [['wss://data-stream.binance.vision', 'wss://stream.binance.com:9443'].map((h) => `${h}/stream?streams=${x}@aggTrade/${x}@kline_${tf}/${x}@depth20@100ms`)]
  const sockets = urls.map((u) => keepOpen(u, read))
  const watch = setInterval(() => {
    const now = Date.now()
    if (now - last > 20_000) handlers.onStatus?.({ live: false, latencyMs: 0 })
    for (const k of sockets) k.reopenIfSilent(now)
  }, 2000)
  const wake = () => {
    if (document.visibilityState === 'visible') for (const k of sockets) k.wake()
  }
  document.addEventListener('visibilitychange', wake)
  return () => {
    live = false
    clearInterval(watch)
    document.removeEventListener('visibilitychange', wake)
    for (const k of sockets) k.close()
  }
}

export interface PrimeQuote { id: string; price: number; change: number | null; kind: SourceKind | 'QUOTE' }

/** Prices for the list. Each says which kind of market it came from. */
export async function loadPrimeQuotes(): Promise<PrimeQuote[]> {
  const read = async (m: PrimeMarket): Promise<PrimeQuote | null> => {
    const tries: [string, SourceKind][] = [
      ...(m.perp ? [[`${PERP_HOSTS[0]}/fapi/v1/ticker/24hr?symbol=${m.perp}`, 'PERP'] as [string, SourceKind]] : []),
      ...(m.spot ? [[`${SPOT_HOST}/api/v3/ticker/24hr?symbol=${m.spot}`, 'SPOT'] as [string, SourceKind]] : []),
    ]
    for (const [url, kind] of tries) {
      try {
        const row = await getJson<{ lastPrice: string; priceChangePercent: string }>(url, 4000)
        if (Number(row.lastPrice) > 0) return { id: m.id, price: Number(row.lastPrice), change: Number(row.priceChangePercent), kind }
      } catch {
        /* next one */
      }
    }
    if (m.id !== 'XAUUSD') return null
    try {
      const gold = await getJson<{ price: number }>('https://api.gold-api.com/price/XAU', 4000)
      return gold.price > 0 ? { id: m.id, price: gold.price, change: null, kind: 'QUOTE' } : null
    } catch {
      return null
    }
  }
  return (await Promise.all(PRIME_MARKETS.map(read))).filter((q) => q != null)
}
