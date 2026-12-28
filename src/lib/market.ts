import type {
  AssetId,
  BookLevel,
  Candle,
  FundingInfo,
  GoldSpotQuote,
  MarketKind,
  MarketSnapshot,
  OrderBook,
  SourceStatus,
  Ticker24h,
  Timeframe,
  TradeTick,
} from '../types'
import { FEED_TIMEOUT_MS, fetchJson, firstOk } from './http'

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d']

export type VenueId = 'binance-perp' | 'bybit-perp' | 'okx-perp' | 'binance-spot'

export interface Venue {
  id: VenueId
  label: string
  host: string
  symbol: string
}

const SPOT_HOSTS = [
  { host: 'data-api.binance.vision', base: 'https://data-api.binance.vision' },
  { host: 'www.binance.com', base: 'https://www.binance.com' },
  { host: 'api.binance.com', base: 'https://api.binance.com' },
]

const BINANCE_PERP_HOSTS = [
  { host: 'www.binance.com/fapi', base: 'https://www.binance.com', prefix: '/fapi' },
  { host: 'fapi.binance.com', base: 'https://fapi.binance.com', prefix: '/fapi' },
  { host: 'fapi1.binance.com', base: 'https://fapi1.binance.com', prefix: '/fapi' },
]

let preferredPerpHost = BINANCE_PERP_HOSTS[0].host
let bybitBlocked = false

export const SYMBOLS: Record<AssetId, { spot: string; perp: string; label: string }> = {
  BTC: { spot: 'BTCUSDT', perp: 'BTCUSDT', label: 'Bitcoin' },
  GOLD: { spot: 'PAXGUSDT', perp: 'PAXGUSDT', label: 'Gold (PAXG)' },
}

const venueCache = new Map<string, Venue>()

function parseKlines(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return []
  return raw.map((row) => {
    const r = row as (string | number)[]
    return {
      time: Number(r[0]),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[5]),
    }
  })
}

function parseBook(raw: { lastUpdateId?: number; bids?: string[][]; asks?: string[][] }): OrderBook {
  const map = (rows: string[][] | undefined): BookLevel[] =>
    (rows ?? []).map((r) => ({ price: Number(r[0]), qty: Number(r[1]) }))
  return {
    lastUpdateId: Number(raw.lastUpdateId ?? 0),
    bids: map(raw.bids),
    asks: map(raw.asks),
    ts: Date.now(),
  }
}

function bybitInterval(tf: Timeframe): string {
  if (tf === '1h') return '60'
  if (tf === '4h') return '240'
  if (tf === '1d') return 'D'
  return tf.replace('m', '')
}

function okxBar(tf: Timeframe): string {
  if (tf === '1h') return '1H'
  if (tf === '4h') return '4H'
  if (tf === '1d') return '1D'
  return tf
}

function goldPerpSymbols(venue: VenueId): string[] {
  if (venue === 'binance-perp') return ['PAXGUSDT', 'XAUUSDT', 'XAUTUSDT']
  if (venue === 'bybit-perp') return ['PAXGUSDT', 'XAUTUSDT', 'XAUUSDT']
  if (venue === 'okx-perp') return ['XAU-USDT-SWAP']
  return ['PAXGUSDT']
}

function venueSymbol(asset: AssetId, venue: VenueId): string {
  if (asset === 'BTC') {
    if (venue === 'okx-perp') return 'BTC-USDT-SWAP'
    return 'BTCUSDT'
  }
  return goldPerpSymbols(venue)[0]
}

async function spotGet<T>(path: string): Promise<{ host: string; data: T }> {
  return firstOk<T>(SPOT_HOSTS.map((h) => ({ host: h.host, url: `${h.base}${path}` })))
}

async function binancePerpGet<T>(path: string): Promise<{ host: string; data: T }> {
  const ordered = [...BINANCE_PERP_HOSTS].sort((a, b) => Number(b.host === preferredPerpHost) - Number(a.host === preferredPerpHost))
  const res = await firstOk<T>(
    ordered.map((h) => ({
      host: h.host,
      url: `${h.base}${h.prefix}${path}`,
    })),
  )
  preferredPerpHost = res.host
  return res
}

async function probeBinancePerp(asset: AssetId): Promise<Venue> {
  const symbols = asset === 'GOLD' ? goldPerpSymbols('binance-perp') : ['BTCUSDT']
  let lastError = 'binance perp unavailable'
  for (const symbol of symbols) {
    try {
      const res = await binancePerpGet<unknown>(`/v1/klines?symbol=${symbol}&interval=15m&limit=2`)
      if (parseKlines(res.data).length) return { id: 'binance-perp', label: 'Binance Perp', host: res.host, symbol }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }
  throw new Error(lastError)
}

async function probeBybit(asset: AssetId): Promise<Venue> {
  if (bybitBlocked) throw new Error('bybit unavailable')
  const symbols = asset === 'GOLD' ? goldPerpSymbols('bybit-perp') : ['BTCUSDT']
  let lastError = 'bybit unavailable'
  for (const symbol of symbols) {
    try {
      const data = await fetchJson<{ retCode: number; result?: { list?: string[][] } }>(
        `https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=15&limit=2`,
      )
      if (data.retCode === 0 && data.result?.list?.length) {
        return { id: 'bybit-perp', label: 'Bybit Perp', host: 'api.bybit.com', symbol }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }
  bybitBlocked = true
  throw new Error(lastError)
}

async function probeOkx(asset: AssetId): Promise<Venue> {
  const symbol = venueSymbol(asset, 'okx-perp')
  const data = await fetchJson<{ code: string; data?: string[][] }>(
    `https://www.okx.com/api/v5/market/candles?instId=${symbol}&bar=15m&limit=2`,
  )
  if (data.code === '0' && data.data?.length) return { id: 'okx-perp', label: 'OKX Perp', host: 'www.okx.com', symbol }
  throw new Error('okx perp unavailable')
}

async function probeSpot(asset: AssetId): Promise<Venue> {
  const symbol = SYMBOLS[asset].spot
  const res = await spotGet<unknown>(`/api/v3/klines?symbol=${symbol}&interval=15m&limit=2`)
  if (!parseKlines(res.data).length) throw new Error('spot klines empty')
  return { id: 'binance-spot', label: 'Binance Spot', host: res.host, symbol }
}

export async function resolveVenue(asset: AssetId, kind: MarketKind): Promise<Venue> {
  const key = `${asset}|${kind}`
  const cached = venueCache.get(key)
  if (cached) return cached
  if (kind === 'spot') {
    const venue = await probeSpot(asset)
    venueCache.set(key, venue)
    return venue
  }
  const tiers = [probeBinancePerp, probeBybit, probeOkx, probeSpot]
  let lastError = 'no market venue'
  for (const tier of tiers) {
    try {
      const venue = await tier(asset)
      venueCache.set(key, venue)
      return venue
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }
  throw new Error(lastError)
}

export function clearVenueCache(): void {
  venueCache.clear()
  bybitBlocked = false
  preferredPerpHost = BINANCE_PERP_HOSTS[0].host
}

function parseBybitKlines(list: string[][] | undefined): Candle[] {
  return (list ?? [])
    .map((r) => ({
      time: Number(r[0]),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[5]),
    }))
    .sort((a, b) => a.time - b.time)
}

function parseOkxKlines(list: string[][] | undefined): Candle[] {
  return (list ?? [])
    .map((r) => ({
      time: Number(r[0]),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[5]),
    }))
    .sort((a, b) => a.time - b.time)
}

export async function fetchKlines(
  symbol: string,
  interval: Timeframe,
  kind: MarketKind,
  limit = 300,
  asset?: AssetId,
): Promise<{ host: string; candles: Candle[]; venue: Venue }> {
  const resolvedAsset: AssetId = asset ?? (symbol.includes('PAXG') || symbol.includes('XAU') ? 'GOLD' : 'BTC')
  const venue = await resolveVenue(resolvedAsset, kind)
  if (venue.id === 'binance-perp') {
    const res = await binancePerpGet<unknown>(`/v1/klines?symbol=${venue.symbol}&interval=${interval}&limit=${limit}`)
    return { host: res.host, candles: parseKlines(res.data), venue }
  }
  if (venue.id === 'bybit-perp') {
    const data = await fetchJson<{ result?: { list?: string[][] } }>(
      `https://api.bybit.com/v5/market/kline?category=linear&symbol=${venue.symbol}&interval=${bybitInterval(interval)}&limit=${limit}`,
    )
    return { host: venue.host, candles: parseBybitKlines(data.result?.list), venue }
  }
  if (venue.id === 'okx-perp') {
    const data = await fetchJson<{ data?: string[][] }>(
      `https://www.okx.com/api/v5/market/candles?instId=${venue.symbol}&bar=${okxBar(interval)}&limit=${Math.min(limit, 300)}`,
    )
    return { host: venue.host, candles: parseOkxKlines(data.data), venue }
  }
  const res = await spotGet<unknown>(`/api/v3/klines?symbol=${venue.symbol}&interval=${interval}&limit=${limit}`)
  return { host: res.host, candles: parseKlines(res.data), venue }
}

export async function fetchHistoricalKlines(
  symbol: string,
  interval: Timeframe,
  kind: MarketKind,
  bars = 1000,
  asset?: AssetId,
): Promise<{ host: string; candles: Candle[] }> {
  const resolvedAsset: AssetId = asset ?? (symbol.includes('PAXG') || symbol.includes('XAU') ? 'GOLD' : 'BTC')
  const venue = await resolveVenue(resolvedAsset, kind)
  const collected: Candle[] = []
  let cursor: number | undefined
  let host = venue.host
  while (collected.length < bars) {
    const limit = Math.min(venue.id === 'okx-perp' ? 300 : 1000, bars - collected.length)
    let chunk: Candle[] = []
    if (venue.id === 'binance-perp' || venue.id === 'binance-spot') {
      const end = cursor ? `&endTime=${cursor}` : ''
      if (venue.id === 'binance-perp') {
        const res = await binancePerpGet<unknown>(`/v1/klines?symbol=${venue.symbol}&interval=${interval}&limit=${limit}${end}`)
        host = res.host
        chunk = parseKlines(res.data)
      } else {
        const res = await spotGet<unknown>(`/api/v3/klines?symbol=${venue.symbol}&interval=${interval}&limit=${limit}${end}`)
        host = res.host
        chunk = parseKlines(res.data)
      }
    } else if (venue.id === 'bybit-perp') {
      const end = cursor ? `&end=${cursor}` : ''
      const data = await fetchJson<{ result?: { list?: string[][] } }>(
        `https://api.bybit.com/v5/market/kline?category=linear&symbol=${venue.symbol}&interval=${bybitInterval(interval)}&limit=${limit}${end}`,
      )
      chunk = parseBybitKlines(data.result?.list)
    } else {
      const after = cursor ? `&after=${cursor}` : ''
      const data = await fetchJson<{ data?: string[][] }>(
        `https://www.okx.com/api/v5/market/history-candles?instId=${venue.symbol}&bar=${okxBar(interval)}&limit=${limit}${after}`,
      )
      chunk = parseOkxKlines(data.data)
    }
    if (!chunk.length) break
    collected.unshift(...chunk)
    cursor = chunk[0].time - 1
    if (chunk.length < limit) break
  }
  const uniq = new Map<number, Candle>()
  for (const c of collected) uniq.set(c.time, c)
  return { host, candles: [...uniq.values()].sort((a, b) => a.time - b.time).slice(-bars) }
}

async function fetchTicker(venue: Venue): Promise<{ host: string; ticker: Ticker24h }> {
  if (venue.id === 'binance-perp' || venue.id === 'binance-spot') {
    const map = (d: Record<string, string>, host: string) => ({
      host,
      ticker: {
        lastPrice: Number(d.lastPrice),
        priceChangePercent: Number(d.priceChangePercent),
        highPrice: Number(d.highPrice),
        lowPrice: Number(d.lowPrice),
        volume: Number(d.volume),
        quoteVolume: Number(d.quoteVolume),
        openPrice: Number(d.openPrice),
      } satisfies Ticker24h,
    })
    if (venue.id === 'binance-perp') {
      const res = await binancePerpGet<Record<string, string>>(`/v1/ticker/24hr?symbol=${venue.symbol}`)
      return map(res.data, res.host)
    }
    const res = await spotGet<Record<string, string>>(`/api/v3/ticker/24hr?symbol=${venue.symbol}`)
    return map(res.data, res.host)
  }
  if (venue.id === 'bybit-perp') {
    const data = await fetchJson<{ result?: { list?: Record<string, string>[] } }>(
      `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${venue.symbol}`,
    )
    const d = data.result?.list?.[0]
    if (!d) throw new Error('bybit ticker empty')
    const last = Number(d.lastPrice)
    const prev = Number(d.prevPrice24h)
    return {
      host: venue.host,
      ticker: {
        lastPrice: last,
        priceChangePercent: Number(d.price24hPcnt) * 100,
        highPrice: Number(d.highPrice24h),
        lowPrice: Number(d.lowPrice24h),
        volume: Number(d.volume24h),
        quoteVolume: Number(d.turnover24h),
        openPrice: prev,
      },
    }
  }
  const data = await fetchJson<{ data?: Record<string, string>[] }>(
    `https://www.okx.com/api/v5/market/ticker?instId=${venue.symbol}`,
  )
  const d = data.data?.[0]
  if (!d) throw new Error('okx ticker empty')
  const last = Number(d.last)
  const open = Number(d.open24h)
  return {
    host: venue.host,
    ticker: {
      lastPrice: last,
      priceChangePercent: open ? ((last - open) / open) * 100 : 0,
      highPrice: Number(d.high24h),
      lowPrice: Number(d.low24h),
      volume: Number(d.vol24h),
      quoteVolume: Number(d.volCcy24h),
      openPrice: open,
    },
  }
}

async function fetchDepth(venue: Venue): Promise<{ host: string; book: OrderBook }> {
  if (venue.id === 'binance-perp') {
    const res = await binancePerpGet<{ lastUpdateId: number; bids: string[][]; asks: string[][] }>(
      `/v1/depth?symbol=${venue.symbol}&limit=100`,
    )
    return { host: res.host, book: parseBook(res.data) }
  }
  if (venue.id === 'binance-spot') {
    const res = await spotGet<{ lastUpdateId: number; bids: string[][]; asks: string[][] }>(
      `/api/v3/depth?symbol=${venue.symbol}&limit=100`,
    )
    return { host: res.host, book: parseBook(res.data) }
  }
  if (venue.id === 'bybit-perp') {
    const data = await fetchJson<{ result?: { b?: string[][]; a?: string[][]; u?: number } }>(
      `https://api.bybit.com/v5/market/orderbook?category=linear&symbol=${venue.symbol}&limit=50`,
    )
    return { host: venue.host, book: parseBook({ lastUpdateId: data.result?.u, bids: data.result?.b, asks: data.result?.a }) }
  }
  const data = await fetchJson<{ data?: { bids?: string[][]; asks?: string[][]; ts?: string }[] }>(
    `https://www.okx.com/api/v5/market/books?instId=${venue.symbol}&sz=50`,
  )
  const row = data.data?.[0]
  return { host: venue.host, book: parseBook({ bids: row?.bids, asks: row?.asks, lastUpdateId: Number(row?.ts ?? 0) }) }
}

async function fetchTrades(venue: Venue): Promise<TradeTick[]> {
  try {
    if (venue.id === 'binance-perp' || venue.id === 'binance-spot') {
      const rows =
        venue.id === 'binance-perp'
          ? (await binancePerpGet<Record<string, string | number | boolean>[]>(`/v1/trades?symbol=${venue.symbol}&limit=40`)).data
          : (await spotGet<Record<string, string | number | boolean>[]>(`/api/v3/trades?symbol=${venue.symbol}&limit=40`)).data
      return rows.map((t) => ({
        id: Number(t.id),
        price: Number(t.price),
        qty: Number(t.qty),
        time: Number(t.time),
        isBuyerMaker: Boolean(t.isBuyerMaker),
      }))
    }
    if (venue.id === 'bybit-perp') {
      const data = await fetchJson<{ result?: { list?: Record<string, string>[] } }>(
        `https://api.bybit.com/v5/market/recent-trade?category=linear&symbol=${venue.symbol}&limit=40`,
      )
      return (data.result?.list ?? []).map((t, i) => ({
        id: i,
        price: Number(t.price),
        qty: Number(t.size),
        time: Number(t.time),
        isBuyerMaker: t.side === 'Sell',
      }))
    }
    const data = await fetchJson<{ data?: Record<string, string>[] }>(
      `https://www.okx.com/api/v5/market/trades?instId=${venue.symbol}&limit=40`,
    )
    return (data.data ?? []).map((t, i) => ({
      id: Number(t.tradeId ?? i),
      price: Number(t.px),
      qty: Number(t.sz),
      time: Number(t.ts),
      isBuyerMaker: t.side === 'sell',
    }))
  } catch {
    return []
  }
}

async function fetchFunding(venue: Venue): Promise<FundingInfo | null> {
  try {
    if (venue.id === 'binance-perp') {
      const res = await binancePerpGet<Record<string, string>>(`/v1/premiumIndex?symbol=${venue.symbol}`)
      return {
        markPrice: Number(res.data.markPrice),
        indexPrice: Number(res.data.indexPrice),
        lastFundingRate: Number(res.data.lastFundingRate),
        nextFundingTime: Number(res.data.nextFundingTime),
      }
    }
    if (venue.id === 'bybit-perp') {
      const data = await fetchJson<{ result?: { list?: Record<string, string>[] } }>(
        `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${venue.symbol}`,
      )
      const d = data.result?.list?.[0]
      if (!d) return null
      return {
        markPrice: Number(d.markPrice),
        indexPrice: Number(d.indexPrice),
        lastFundingRate: Number(d.fundingRate),
        nextFundingTime: Number(d.nextFundingTime),
      }
    }
    if (venue.id === 'okx-perp') {
      const data = await fetchJson<{ data?: Record<string, string>[] }>(
        `https://www.okx.com/api/v5/public/funding-rate?instId=${venue.symbol}`,
      )
      const d = data.data?.[0]
      if (!d) return null
      const mark = await fetchJson<{ data?: Record<string, string>[] }>(
        `https://www.okx.com/api/v5/public/mark-price?instId=${venue.symbol}`,
      )
      return {
        markPrice: Number(mark.data?.[0]?.markPx ?? d.markPx ?? 0),
        indexPrice: Number(d.indexPx ?? 0),
        lastFundingRate: Number(d.fundingRate),
        nextFundingTime: Number(d.fundingTime),
      }
    }
    return null
  } catch {
    return null
  }
}

async function fetchOpenInterest(venue: Venue): Promise<{ oi: number | null; hist: { time: number; oi: number }[] }> {
  try {
    if (venue.id === 'binance-perp') {
      const now = await binancePerpGet<{ openInterest: string }>(`/v1/openInterest?symbol=${venue.symbol}`)
      return { oi: Number(now.data.openInterest), hist: [] }
    }
    if (venue.id === 'bybit-perp') {
      const data = await fetchJson<{ result?: { list?: Record<string, string>[] } }>(
        `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${venue.symbol}`,
      )
      const oi = Number(data.result?.list?.[0]?.openInterest)
      return { oi: Number.isFinite(oi) ? oi : null, hist: [] }
    }
    if (venue.id === 'okx-perp') {
      const data = await fetchJson<{ data?: Record<string, string>[] }>(
        `https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${venue.symbol}`,
      )
      const oi = Number(data.data?.[0]?.oiCcy ?? data.data?.[0]?.oi)
      return { oi: Number.isFinite(oi) ? oi : null, hist: [] }
    }
    return { oi: null, hist: [] }
  } catch {
    return { oi: null, hist: [] }
  }
}

export async function fetchGoldSpot(): Promise<GoldSpotQuote | null> {
  const attempts: { source: string; run: () => Promise<GoldSpotQuote> }[] = [
    {
      source: 'gold-api.com',
      run: async () => {
        const d = await fetchJson<{ price: number; symbol: string; updatedAt: string }>('https://api.gold-api.com/price/XAU', 4000)
        return { source: 'gold-api.com', symbol: 'XAU/USD', price: Number(d.price), ts: Date.parse(d.updatedAt) || Date.now() }
      },
    },
    {
      source: 'Swissquote',
      run: async () => {
        const d = await fetchJson<{ spreadProfilePrices: { bid: number; ask: number }[]; ts: number }[]>(
          'https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD',
          4000,
        )
        const row = d[0]?.spreadProfilePrices?.[0]
        if (!row) throw new Error('empty swissquote')
        const price = (row.bid + row.ask) / 2
        return { source: 'Swissquote', symbol: 'XAU/USD', price, bid: row.bid, ask: row.ask, ts: d[0].ts || Date.now() }
      },
    },
  ]
  for (const attempt of attempts) {
    try {
      return await attempt.run()
    } catch {
      /* try next public feed */
    }
  }
  return null
}

export interface LiveFeed {
  url: string
  subscribe?: string
  parse: (raw: string) => number | null
}

export function liveFeeds(venue: Venue): LiveFeed[] {
  if (venue.id === 'binance-perp') {
    const s = venue.symbol.toLowerCase()
    const parse = (raw: string) => {
      const msg = JSON.parse(raw) as { p?: string }
      const price = Number(msg.p)
      return Number.isFinite(price) ? price : null
    }
    return [
      { url: `wss://fstream.binance.com/ws/${s}@aggTrade`, parse },
      { url: `wss://fstream.binance.com/market/ws/${s}@aggTrade`, parse },
      { url: `wss://fstream.binance.com/public/ws/${s}@aggTrade`, parse },
      { url: `wss://fstream.binancefuture.com/ws/${s}@aggTrade`, parse },
    ]
  }
  if (venue.id === 'bybit-perp') {
    return [
      {
        url: 'wss://stream.bybit.com/v5/public/linear',
        subscribe: JSON.stringify({ op: 'subscribe', args: [`tickers.${venue.symbol}`] }),
        parse: (raw) => {
          const msg = JSON.parse(raw) as { data?: { lastPrice?: string } }
          const price = Number(msg.data?.lastPrice)
          return Number.isFinite(price) ? price : null
        },
      },
    ]
  }
  if (venue.id === 'okx-perp') {
    return [
      {
        url: 'wss://ws.okx.com:8443/ws/v5/public',
        subscribe: JSON.stringify({ op: 'subscribe', args: [{ channel: 'tickers', instId: venue.symbol }] }),
        parse: (raw) => {
          const msg = JSON.parse(raw) as { data?: { last?: string }[] }
          const price = Number(msg.data?.[0]?.last)
          return Number.isFinite(price) ? price : null
        },
      },
    ]
  }
  const s = venue.symbol.toLowerCase()
  const parse = (raw: string) => {
    const msg = JSON.parse(raw) as { p?: string }
    const price = Number(msg.p)
    return Number.isFinite(price) ? price : null
  }
  return [
    { url: `wss://data-stream.binance.vision/ws/${s}@trade`, parse },
    { url: `wss://stream.binance.com:9443/ws/${s}@trade`, parse },
  ]
}

export function spotWsUrl(symbol: string): string[] {
  return liveFeeds({ id: 'binance-spot', label: 'Binance Spot', host: 'data-api.binance.vision', symbol }).map((f) => f.url)
}

export function perpWsUrl(symbol: string): string[] {
  return liveFeeds({ id: 'binance-perp', label: 'Binance Perp', host: 'fapi', symbol }).map((f) => f.url)
}

function emptyCandles(): Record<Timeframe, Candle[]> {
  const candles = {} as Record<Timeframe, Candle[]>
  for (const tf of TIMEFRAMES) candles[tf] = []
  return candles
}

export async function loadChartBootstrap(asset: AssetId, kind: MarketKind = 'perp', timeframe: Timeframe = '15m'): Promise<MarketSnapshot> {
  const venue = await resolveVenue(asset, kind)
  const candles = emptyCandles()
  const [tickerR, klineR] = await Promise.allSettled([
    fetchTicker(venue),
    fetchKlines(venue.symbol, timeframe, kind, timeframe === '1m' ? 240 : 300, asset),
  ])
  const ticker = tickerR.status === 'fulfilled' ? tickerR.value.ticker : null
  if (klineR.status === 'fulfilled') candles[timeframe] = klineR.value.candles
  const lastPrice = ticker?.lastPrice || candles[timeframe].at(-1)?.close || 0
  return {
    asset,
    symbol: venue.symbol,
    kind: venue.id === 'binance-spot' ? 'spot' : 'perp',
    source: venue.label,
    sourceHost: tickerR.status === 'fulfilled' ? tickerR.value.host : venue.host,
    sourceLabel: venue.label,
    ts: Date.now(),
    lastPrice,
    ticker,
    candles,
    book: null,
    trades: [],
    funding: null,
    openInterest: null,
    openInterestHist: [],
    goldSpot: null,
    sources: [],
    errors: [],
  }
}

export async function loadMarketSnapshot(asset: AssetId, kind: MarketKind = 'perp'): Promise<MarketSnapshot> {
  const venue = await resolveVenue(asset, kind)
  const sources: SourceStatus[] = []
  const errors: string[] = []
  const candles = emptyCandles()

  const tickerP = fetchTicker(venue)
  const depthP = fetchDepth(venue)
  const tradesP = fetchTrades(venue)
  const fundingP = venue.id === 'binance-spot' ? Promise.resolve(null) : fetchFunding(venue)
  const oiP = venue.id === 'binance-spot' ? Promise.resolve({ oi: null, hist: [] }) : fetchOpenInterest(venue)
  const goldP = asset === 'GOLD' ? fetchGoldSpot() : Promise.resolve(null)
  const klinePs = TIMEFRAMES.map(async (tf) => {
    const limit = tf === '1m' ? 240 : tf === '1d' ? 200 : 300
    const res = await fetchKlines(venue.symbol, tf, kind, limit, asset)
    return { tf, ...res }
  })

  const [tickerR, depthR, trades, funding, oi, goldSpot, ...klineR] = await Promise.allSettled([
    tickerP,
    depthP,
    tradesP,
    fundingP,
    oiP,
    goldP,
    ...klinePs,
  ])

  let lastPrice = 0
  let ticker: Ticker24h | null = null
  let sourceHost = venue.host
  if (tickerR.status === 'fulfilled') {
    ticker = tickerR.value.ticker
    lastPrice = ticker.lastPrice
    sourceHost = tickerR.value.host
    sources.push({ id: 'ticker', label: '24h ticker', ok: true, detail: `${venue.label} · ${tickerR.value.host}`, ts: Date.now() })
  } else {
    errors.push(`ticker: ${tickerR.reason}`)
    sources.push({ id: 'ticker', label: '24h ticker', ok: false, detail: String(tickerR.reason), ts: Date.now() })
  }

  let book: OrderBook | null = null
  if (depthR.status === 'fulfilled') {
    book = depthR.value.book
    sourceHost = sourceHost || depthR.value.host
    sources.push({ id: 'depth', label: 'Order book', ok: true, detail: depthR.value.host, ts: Date.now() })
  } else {
    errors.push(`depth: ${depthR.reason}`)
    sources.push({ id: 'depth', label: 'Order book', ok: false, detail: String(depthR.reason), ts: Date.now() })
  }

  for (const row of klineR) {
    if (row.status === 'fulfilled') {
      candles[row.value.tf] = row.value.candles
      sourceHost = sourceHost || row.value.host
      if (!lastPrice && row.value.candles.length) lastPrice = row.value.candles[row.value.candles.length - 1].close
      sources.push({
        id: `kline-${row.value.tf}`,
        label: `Klines ${row.value.tf}`,
        ok: true,
        detail: row.value.host,
        ts: Date.now(),
      })
    } else {
      errors.push(`klines: ${row.reason}`)
    }
  }

  const tradeRows = trades.status === 'fulfilled' ? trades.value : []
  const fundingInfo = funding.status === 'fulfilled' ? funding.value : null
  const oiInfo = oi.status === 'fulfilled' ? oi.value : { oi: null, hist: [] }
  const gold = goldSpot.status === 'fulfilled' ? goldSpot.value : null

  sources.push({
    id: 'funding',
    label: 'Funding / mark',
    ok: Boolean(fundingInfo),
    detail: fundingInfo ? `rate ${(fundingInfo.lastFundingRate * 100).toFixed(4)}%` : 'unavailable on this venue',
    ts: Date.now(),
  })
  sources.push({
    id: 'oi',
    label: 'Open interest',
    ok: oiInfo.oi != null,
    detail: oiInfo.oi != null ? String(oiInfo.oi) : 'unavailable',
    ts: Date.now(),
  })
  if (asset === 'GOLD') {
    sources.push({
      id: 'xau',
      label: 'XAU spot overlay',
      ok: Boolean(gold),
      detail: gold ? `${gold.source} ${gold.symbol}` : 'no CORS-accessible XAU feed',
      ts: gold?.ts ?? Date.now(),
    })
  }

  return {
    asset,
    symbol: venue.symbol,
    kind: venue.id === 'binance-spot' ? 'spot' : kind === 'spot' ? 'spot' : 'perp',
    source: venue.label,
    sourceHost,
    sourceLabel: venue.label,
    ts: Date.now(),
    lastPrice,
    ticker,
    candles,
    book,
    trades: tradeRows,
    funding: fundingInfo,
    openInterest: oiInfo.oi,
    openInterestHist: oiInfo.hist,
    goldSpot: gold,
    sources,
    errors,
  }
}

export { FEED_TIMEOUT_MS }
