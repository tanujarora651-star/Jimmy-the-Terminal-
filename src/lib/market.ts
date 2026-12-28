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
import { fetchJson, firstOk } from './http'

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d']

const SPOT_HOSTS = [
  { host: 'data-api.binance.vision', base: 'https://data-api.binance.vision' },
  { host: 'www.binance.com', base: 'https://www.binance.com' },
  { host: 'api.binance.com', base: 'https://api.binance.com' },
  { host: 'api1.binance.com', base: 'https://api1.binance.com' },
]

const PERP_HOSTS = [
  { host: 'www.binance.com/fapi', base: 'https://www.binance.com' },
  { host: 'fapi.binance.com', base: 'https://fapi.binance.com' },
  { host: 'fapi1.binance.com', base: 'https://fapi1.binance.com' },
]

export const SYMBOLS: Record<AssetId, { spot: string; perp: string; label: string }> = {
  BTC: { spot: 'BTCUSDT', perp: 'BTCUSDT', label: 'Bitcoin' },
  GOLD: { spot: 'PAXGUSDT', perp: 'PAXGUSDT', label: 'Gold (PAXG)' },
}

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

async function spotGet<T>(path: string): Promise<{ host: string; data: T }> {
  return firstOk<T>(SPOT_HOSTS.map((h) => ({ host: h.host, url: `${h.base}${path}` })))
}

async function perpGet<T>(path: string): Promise<{ host: string; data: T }> {
  return firstOk<T>(
    PERP_HOSTS.map((h) => ({
      host: h.host,
      url: h.base.includes('binance.com') && !h.base.includes('fapi') ? `${h.base}/fapi${path}` : `${h.base}/fapi${path}`,
    })),
  )
}

export async function fetchKlines(
  symbol: string,
  interval: Timeframe,
  kind: MarketKind,
  limit = 300,
): Promise<{ host: string; candles: Candle[] }> {
  const path = `/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`
  const spotPath = `/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`
  if (kind === 'perp') {
    try {
      const res = await perpGet<unknown>(path)
      return { host: res.host, candles: parseKlines(res.data) }
    } catch {
      const res = await spotGet<unknown>(spotPath)
      return { host: `${res.host} (spot fallback)`, candles: parseKlines(res.data) }
    }
  }
  const res = await spotGet<unknown>(spotPath)
  return { host: res.host, candles: parseKlines(res.data) }
}

export async function fetchHistoricalKlines(
  symbol: string,
  interval: Timeframe,
  kind: MarketKind,
  bars = 1000,
): Promise<{ host: string; candles: Candle[] }> {
  const collected: Candle[] = []
  let endTime: number | undefined
  let host = ''
  while (collected.length < bars) {
    const limit = Math.min(1000, bars - collected.length)
    const end = endTime ? `&endTime=${endTime}` : ''
    const path =
      kind === 'perp'
        ? `/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}${end}`
        : `/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}${end}`
    try {
      const res = kind === 'perp' ? await perpGet<unknown>(path) : await spotGet<unknown>(path)
      host = res.host
      const chunk = parseKlines(res.data)
      if (!chunk.length) break
      collected.unshift(...chunk)
      endTime = chunk[0].time - 1
      if (chunk.length < limit) break
    } catch (err) {
      if (kind === 'perp') {
        const fallback = await fetchHistoricalKlines(symbol, interval, 'spot', bars)
        return fallback
      }
      throw err
    }
  }
  const uniq = new Map<number, Candle>()
  for (const c of collected) uniq.set(c.time, c)
  return { host, candles: [...uniq.values()].sort((a, b) => a.time - b.time).slice(-bars) }
}

async function fetchTicker(symbol: string, kind: MarketKind): Promise<{ host: string; ticker: Ticker24h }> {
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
  if (kind === 'perp') {
    try {
      const res = await perpGet<Record<string, string>>(`/v1/ticker/24hr?symbol=${symbol}`)
      return map(res.data, res.host)
    } catch {
      const res = await spotGet<Record<string, string>>(`/api/v3/ticker/24hr?symbol=${symbol}`)
      return map(res.data, `${res.host} (spot fallback)`)
    }
  }
  const res = await spotGet<Record<string, string>>(`/api/v3/ticker/24hr?symbol=${symbol}`)
  return map(res.data, res.host)
}

async function fetchDepth(symbol: string, kind: MarketKind): Promise<{ host: string; book: OrderBook }> {
  if (kind === 'perp') {
    try {
      const res = await perpGet<{ lastUpdateId: number; bids: string[][]; asks: string[][] }>(
        `/v1/depth?symbol=${symbol}&limit=100`,
      )
      return { host: res.host, book: parseBook(res.data) }
    } catch {
      const res = await spotGet<{ lastUpdateId: number; bids: string[][]; asks: string[][] }>(
        `/api/v3/depth?symbol=${symbol}&limit=100`,
      )
      return { host: `${res.host} (spot fallback)`, book: parseBook(res.data) }
    }
  }
  const res = await spotGet<{ lastUpdateId: number; bids: string[][]; asks: string[][] }>(
    `/api/v3/depth?symbol=${symbol}&limit=100`,
  )
  return { host: res.host, book: parseBook(res.data) }
}

async function fetchTrades(symbol: string, kind: MarketKind): Promise<TradeTick[]> {
  const map = (rows: Record<string, string | number | boolean>[]): TradeTick[] =>
    rows.map((t) => ({
      id: Number(t.id),
      price: Number(t.price),
      qty: Number(t.qty),
      time: Number(t.time),
      isBuyerMaker: Boolean(t.isBuyerMaker),
    }))
  try {
    if (kind === 'perp') {
      const res = await perpGet<Record<string, string | number | boolean>[]>(`/v1/trades?symbol=${symbol}&limit=40`)
      return map(res.data)
    }
    const res = await spotGet<Record<string, string | number | boolean>[]>(`/api/v3/trades?symbol=${symbol}&limit=40`)
    return map(res.data)
  } catch {
    return []
  }
}

async function fetchFunding(symbol: string): Promise<FundingInfo | null> {
  try {
    const res = await perpGet<Record<string, string>>(`/v1/premiumIndex?symbol=${symbol}`)
    return {
      markPrice: Number(res.data.markPrice),
      indexPrice: Number(res.data.indexPrice),
      lastFundingRate: Number(res.data.lastFundingRate),
      nextFundingTime: Number(res.data.nextFundingTime),
    }
  } catch {
    return null
  }
}

async function fetchOpenInterest(symbol: string): Promise<{ oi: number | null; hist: { time: number; oi: number }[] }> {
  try {
    const now = await perpGet<{ openInterest: string }>(`/v1/openInterest?symbol=${symbol}`)
    // openInterestHist is available on www.binance.com/futures/data but does not send CORS headers,
    // so the browser uses the live open-interest snapshot only.
    return { oi: Number(now.data.openInterest), hist: [] }
  } catch {
    return { oi: null, hist: [] }
  }
}

export async function fetchGoldSpot(): Promise<GoldSpotQuote | null> {
  const attempts: { source: string; run: () => Promise<GoldSpotQuote> }[] = [
    {
      source: 'gold-api.com',
      run: async () => {
        const d = await fetchJson<{ price: number; symbol: string; updatedAt: string }>('https://api.gold-api.com/price/XAU')
        return { source: 'gold-api.com', symbol: 'XAU/USD', price: Number(d.price), ts: Date.parse(d.updatedAt) || Date.now() }
      },
    },
    {
      source: 'Swissquote',
      run: async () => {
        const d = await fetchJson<
          { spreadProfilePrices: { bid: number; ask: number }[]; ts: number }[]
        >('https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD')
        const row = d[0]?.spreadProfilePrices?.[0]
        if (!row) throw new Error('empty swissquote')
        const price = (row.bid + row.ask) / 2
        return { source: 'Swissquote', symbol: 'XAU/USD', price, bid: row.bid, ask: row.ask, ts: d[0].ts || Date.now() }
      },
    },
    {
      source: 'CoinGecko',
      run: async () => {
        const d = await fetchJson<Record<string, { usd: number }>>(
          'https://api.coingecko.com/api/v3/simple/price?ids=pax-gold,tether-gold&vs_currencies=usd',
        )
        const price = d['pax-gold']?.usd ?? d['tether-gold']?.usd
        if (!price) throw new Error('no gold quote')
        return { source: 'CoinGecko', symbol: d['pax-gold'] ? 'PAXG/USD' : 'XAUT/USD', price, ts: Date.now() }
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

export function spotWsUrl(symbol: string): string[] {
  const s = symbol.toLowerCase()
  return [
    `wss://data-stream.binance.vision/ws/${s}@trade`,
    `wss://stream.binance.com:9443/ws/${s}@trade`,
  ]
}

export function perpWsUrl(symbol: string): string[] {
  const s = symbol.toLowerCase()
  return [
    `wss://fstream.binancefuture.com/ws/${s}@aggTrade`,
    `wss://fstream.binance.com/ws/${s}@aggTrade`,
  ]
}

export async function loadChartBootstrap(asset: AssetId, kind: MarketKind = 'perp', timeframe: Timeframe = '15m'): Promise<MarketSnapshot> {
  const symbol = kind === 'perp' ? SYMBOLS[asset].perp : SYMBOLS[asset].spot
  const candles = {} as Record<Timeframe, Candle[]>
  for (const tf of TIMEFRAMES) candles[tf] = []
  const [tickerR, klineR] = await Promise.allSettled([
    fetchTicker(symbol, kind),
    fetchKlines(symbol, timeframe, kind, timeframe === '1m' ? 240 : 300),
  ])
  const ticker = tickerR.status === 'fulfilled' ? tickerR.value.ticker : null
  if (klineR.status === 'fulfilled') candles[timeframe] = klineR.value.candles
  const lastPrice = ticker?.lastPrice || candles[timeframe].at(-1)?.close || 0
  return {
    asset,
    symbol,
    kind,
    source: 'Binance bootstrap',
    sourceHost: tickerR.status === 'fulfilled' ? tickerR.value.host : klineR.status === 'fulfilled' ? klineR.value.host : 'unresolved',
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
  const symbol = kind === 'perp' ? SYMBOLS[asset].perp : SYMBOLS[asset].spot
  const sources: SourceStatus[] = []
  const errors: string[] = []
  const candles = {} as Record<Timeframe, Candle[]>

  const tickerP = fetchTicker(symbol, kind)
  const depthP = fetchDepth(symbol, kind)
  const tradesP = fetchTrades(symbol, kind)
  const fundingP = kind === 'perp' ? fetchFunding(symbol) : Promise.resolve(null)
  const oiP = kind === 'perp' ? fetchOpenInterest(symbol) : Promise.resolve({ oi: null, hist: [] })
  const goldP = asset === 'GOLD' ? fetchGoldSpot() : Promise.resolve(null)
  const klinePs = TIMEFRAMES.map(async (tf) => {
    const limit = tf === '1m' ? 240 : tf === '1d' ? 200 : 300
    const res = await fetchKlines(symbol, tf, kind, limit)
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
  let sourceHost = ''
  if (tickerR.status === 'fulfilled') {
    ticker = tickerR.value.ticker
    lastPrice = ticker.lastPrice
    sourceHost = tickerR.value.host
    sources.push({ id: 'ticker', label: '24h ticker', ok: true, detail: tickerR.value.host, ts: Date.now() })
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
  for (const tf of TIMEFRAMES) {
    if (!candles[tf]) candles[tf] = []
  }

  const tradeRows = trades.status === 'fulfilled' ? trades.value : []
  const fundingInfo = funding.status === 'fulfilled' ? funding.value : null
  const oiInfo = oi.status === 'fulfilled' ? oi.value : { oi: null, hist: [] }
  const gold = goldSpot.status === 'fulfilled' ? goldSpot.value : null

  sources.push({
    id: 'funding',
    label: 'Funding / mark',
    ok: Boolean(fundingInfo),
    detail: fundingInfo ? `rate ${(fundingInfo.lastFundingRate * 100).toFixed(4)}%` : 'unavailable (spot fallback in use or geo-block)',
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
    symbol,
    kind: fundingInfo ? kind : 'spot',
    source: fundingInfo ? 'Binance USD-M perpetual + public spot fallbacks' : 'Binance spot public API',
    sourceHost: sourceHost || 'unresolved',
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
