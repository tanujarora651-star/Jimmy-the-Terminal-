import type { Candle, Sym } from '../core/events'
import type { Forced } from '../core/prime/liquidations'
import { getJson, loadPerp, loadVision, parseBinanceKlines, TIMEFRAME_MS, type Timeframe, type VenueSnapshot } from './fetch.ts'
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
  { id: 'XAUUSD', name: 'XAU/USD spot', note: 'Reference price only. No authorised candle feed, so no setups', missing: true },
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

/** The last thousand candles, or only those from `from` on. The newest may still be moving. */
export async function loadCandles(s: Source, tf: Timeframe, from?: number): Promise<Candle[]> {
  const page = (start?: number) => getJson<unknown>(`${s.base}/klines?symbol=${s.symbol}&interval=${tf}&limit=1000${start == null ? '' : `&startTime=${start}`}`, 10_000).then(parseBinanceKlines)
  const rows = await page(from)
  // After a long sleep more than a page can be missing. A gap must not be joined over, so everything is asked for again.
  return from != null && rows.length === 1000 && Date.now() - rows.at(-1)!.time > 2 * TIMEFRAME_MS[tf] ? page() : rows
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
    tf === '1m' || tf === '3m' ? [] : getJson<{ timestamp: number; sumOpenInterest: string }[]>(`${host}/futures/data/openInterestHist?symbol=${s.symbol}&period=${tf}&limit=200`, 6000).catch(() => []),
    getJson<{ fundingTime: number; fundingRate: string }[]>(`${s.base}/fundingRate?symbol=${s.symbol}&limit=600`, 6000).catch(() => []),
  ])
  const clean = (rows: { time: number; value: number }[], low: number) => rows.filter((p) => p.time > 0 && Number.isFinite(p.value) && p.value > low)
  return {
    oi: clean((Array.isArray(oi) ? oi : []).map((r) => ({ time: Number(r.timestamp), value: Number(r.sumOpenInterest) })), 0),
    funding: clean((Array.isArray(funding) ? funding : []).map((r) => ({ time: Number(r.fundingTime), value: r.fundingRate === '' ? NaN : Number(r.fundingRate) })), -Infinity),
  }
}

/** Live prices from the same instrument as the candles, and nothing else. */
export function primeStream(s: Source, tf: Timeframe, handlers: StreamHandlers): () => void {
  const x = s.symbol.toLowerCase()
  let live = true
  let last = 0
  const mark = (time: number) => {
    last = Date.now()
    handlers.onStatus?.({ live: true, latencyMs: Math.max(0, Date.now() - time) })
  }
  const read = (raw: unknown) => {
    handleBinanceFrame(raw, tf, () => live, handlers, mark)
  }
  const urls = s.kind === 'PERP'
    ? [`wss://fstream.binance.com/market/stream?streams=${x}@aggTrade/${x}@kline_${tf}`, `wss://fstream.binance.com/public/stream?streams=${x}@depth20@100ms`].map((u) => [u])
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

/**
 * Forced orders of every perpetual in the list. Binance sends at most one a second for each contract, the largest or
 * newest of that second, so the real number is higher. The mark price rides along to show that the line is alive.
 */
export function forcedStream(onRow: (symbol: string, row: Forced) => void, onLive: () => void): () => void {
  const names = PRIME_MARKETS.flatMap((m) => (m.perp ? [`${m.perp.toLowerCase()}@forceOrder`] : []))
  const socket = keepOpen([`wss://fstream.binance.com/market/stream?streams=${[...names, 'btcusdt@markPrice'].join('/')}`], (raw) => {
    const data = ((raw as { data?: unknown }).data ?? raw) as { e?: string; o?: { s: string; S: string; q: string; ap?: string; p: string; T: number } }
    onLive()
    if (data.e !== 'forceOrder' || !data.o) return
    const price = Number(data.o.ap) || Number(data.o.p)
    const usd = price * Number(data.o.q)
    if (usd > 0 && data.o.T > 0) onRow(data.o.s, { time: Number(data.o.T), price, usd, side: data.o.S === 'SELL' ? 'long' : 'short' })
  })
  const watch = setInterval(() => socket.reopenIfSilent(Date.now()), 5000)
  const wake = () => { if (document.visibilityState === 'visible') socket.wake() }
  document.addEventListener('visibilitychange', wake)
  return () => {
    clearInterval(watch)
    document.removeEventListener('visibilitychange', wake)
    socket.close()
  }
}

export interface Positions {
  oi: { time: number; value: number }[]
  steps: Candle[]
  /** Long accounts for each short account. */
  ratio: number | null
  funding: number | null
  volume: number | null
  change: number | null
  /** The largest resting orders in the book, measured at this moment. */
  walls: { price: number; usd: number; side: 'bid' | 'ask' }[]
}

/** What Binance reports about the positions in one contract. Parts that do not answer stay empty. */
export async function loadPositions(s: Source, hours: number): Promise<Positions> {
  const host = s.base.replace('/fapi/v1', '')
  const step = hours > 48 ? '1h' : '15m'
  const limit = (hours * 60) / (step === '1h' ? 60 : 15) + 1
  const num = (x: unknown) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x))
  const [oi, steps, ratio, prem, day, book] = await Promise.all([
    getJson<{ timestamp: number; sumOpenInterest: string }[]>(`${host}/futures/data/openInterestHist?symbol=${s.symbol}&period=${step}&limit=${limit}`, 8000).catch(() => []),
    getJson<unknown>(`${s.base}/klines?symbol=${s.symbol}&interval=${step}&limit=${limit}`, 8000).then(parseBinanceKlines),
    getJson<{ longShortRatio: string }[]>(`${host}/futures/data/globalLongShortAccountRatio?symbol=${s.symbol}&period=15m&limit=1`, 6000).catch(() => []),
    getJson<{ lastFundingRate: string }>(`${s.base}/premiumIndex?symbol=${s.symbol}`, 6000).catch(() => null),
    getJson<{ quoteVolume: string; priceChangePercent: string }>(`${s.base}/ticker/24hr?symbol=${s.symbol}`, 6000).catch(() => null),
    getJson<{ bids: string[][]; asks: string[][] }>(`${s.base}/depth?symbol=${s.symbol}&limit=1000`, 6000).catch(() => null),
  ])
  const walls = (['bid', 'ask'] as const).flatMap((side) => ((side === 'bid' ? book?.bids : book?.asks) ?? []).map((r) => ({ price: Number(r[0]), usd: Number(r[0]) * Number(r[1]), side })).filter((r) => r.usd > 0).sort((a, b) => b.usd - a.usd).slice(0, 5))
  return {
    steps, walls,
    oi: (Array.isArray(oi) ? oi : []).map((r) => ({ time: Number(r.timestamp), value: Number(r.sumOpenInterest) })).filter((p) => p.time > 0 && p.value > 0),
    ratio: num(Array.isArray(ratio) ? ratio[0]?.longShortRatio : null), funding: num(prem?.lastFundingRate), volume: num(day?.quoteVolume), change: num(day?.priceChangePercent),
  }
}
