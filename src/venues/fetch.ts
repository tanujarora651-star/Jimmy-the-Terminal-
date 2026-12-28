import type { BookLevel, Candle, Sym, VenueCode } from '../core/events'
import { OKX_CONTRACT, SYMBOLS } from './symbols'

const TIMEOUT = 3000

async function getJson<T>(url: string): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT)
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
  last: number
  candles: Candle[]
  bids: BookLevel[]
  asks: BookLevel[]
  trades: { price: number; qty: number; side: 'buy' | 'sell'; time: number }[]
  funding: number
  oi: number
  oiHist: { time: number; value: number }[]
  fundingHist: { time: number; value: number }[]
  cvd: number
  liquidations: { price: number; qty: number; side: 'buy' | 'sell' }[]
  ts: number
}

function parseBinanceKlines(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return []
  return raw.map((row) => {
    const r = row as (string | number)[]
    return { time: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) }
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

async function loadOiHist(sym: Sym): Promise<{ time: number; value: number }[]> {
  const symbol = SYMBOLS[sym].binance
  const gate = `${sym}_USDT`
  const attempts = [
    `https://www.binance.com/futures/data/openInterestHist?symbol=${symbol}&period=15m&limit=60`,
    `https://api.bybit.com/v5/market/open-interest?category=linear&symbol=${SYMBOLS[sym].bybit}&intervalTime=15min&limit=60`,
    `https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-history?instId=${SYMBOLS[sym].okx}&period=15m`,
    `https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract=${gate}&interval=15m&limit=60`,
  ]
  for (const url of attempts) {
    try {
      const raw = await getJson<unknown>(url)
      if (Array.isArray(raw)) {
        const rows = raw.map((row) => {
          const r = row as { timestamp?: number; time?: number; sumOpenInterest?: string; open_interest?: number }
          return { time: Number(r.timestamp ?? r.time), value: Number(r.sumOpenInterest ?? r.open_interest) }
        })
        const cleaned = cleanHist(rows)
        if (cleaned.length) return cleaned
      }
      const obj = raw as { data?: string[][]; result?: { list?: { timestamp: string; openInterest: string }[] } }
      if (obj.data?.length) {
        const cleaned = cleanHist(obj.data.map((r) => ({ time: Number(r[0]), value: Number(r[2] ?? r[1]) })))
        if (cleaned.length) return cleaned
      }
      if (obj.result?.list?.length) {
        const cleaned = cleanHist(obj.result.list.map((r) => ({ time: Number(r.timestamp), value: Number(r.openInterest) })))
        if (cleaned.length) return cleaned
      }
    } catch {
      /* next venue history */
    }
  }
  return []
}

async function loadFundingHist(sym: Sym): Promise<{ time: number; value: number }[]> {
  try {
    const rows = await getJson<{ fundingTime: number; fundingRate: string }[]>(`https://www.binance.com/fapi/v1/fundingRate?symbol=${SYMBOLS[sym].binance}&limit=40`)
    if (Array.isArray(rows) && rows.length) return cleanHist(rows.map((r) => ({ time: Number(r.fundingTime), value: Number(r.fundingRate) })))
  } catch {
    /* fallback */
  }
  try {
    const raw = await getJson<{ data?: { fundingTime: string; fundingRate: string }[] }>(`https://www.okx.com/api/v5/public/funding-rate-history?instId=${SYMBOLS[sym].okx}&limit=40`)
    return cleanHist((raw.data ?? []).map((r) => ({ time: Number(r.fundingTime), value: Number(r.fundingRate) })))
  } catch {
    return []
  }
}

async function withHistory(snap: VenueSnapshot): Promise<VenueSnapshot> {
  const [oiHist, fundingHist] = await Promise.all([loadOiHist(snap.sym), loadFundingHist(snap.sym)])
  return { ...snap, oiHist, fundingHist }
}

async function binancePerp(sym: Sym): Promise<VenueSnapshot> {
  const symbol = SYMBOLS[sym].binance
  const hosts = ['https://www.binance.com/fapi', 'https://fapi.binance.com/fapi', 'https://fapi1.binance.com/fapi']
  let lastErr = 'binance perp failed'
  for (const host of hosts) {
    try {
      const [kl, depth, trades, prem, oi] = await Promise.all([
        getJson<unknown>(`${host}/v1/klines?symbol=${symbol}&interval=15m&limit=180`),
        getJson<{ bids: string[][]; asks: string[][] }>(`${host}/v1/depth?symbol=${symbol}&limit=20`),
        getJson<{ price: string; qty: string; isBuyerMaker: boolean; time: number }[]>(`${host}/v1/trades?symbol=${symbol}&limit=40`),
        getJson<{ lastFundingRate: string }>(`${host}/v1/premiumIndex?symbol=${symbol}`),
        getJson<{ openInterest: string }>(`${host}/v1/openInterest?symbol=${symbol}`),
      ])
      const candles = parseBinanceKlines(kl)
      if (!candles.length) throw new Error('empty klines')
      const mapped = trades.map((t) => ({ price: Number(t.price), qty: Number(t.qty), side: t.isBuyerMaker ? 'sell' as const : 'buy' as const, time: t.time }))
      return {
        venue: 'BIN',
        label: 'Binance Perp',
        sym,
        last: candles.at(-1)!.close,
        candles,
        bids: depth.bids.map((r) => ({ price: Number(r[0]), qty: Number(r[1]) })),
        asks: depth.asks.map((r) => ({ price: Number(r[0]), qty: Number(r[1]) })),
        trades: mapped,
        funding: Number(prem.lastFundingRate),
        oi: Number(oi.openInterest),
        oiHist: [],
        fundingHist: [],
        cvd: mapped.reduce((s, t) => s + (t.side === 'buy' ? t.qty : -t.qty), 0),
        liquidations: [],
        ts: Date.now(),
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err)
    }
  }
  throw new Error(lastErr)
}

async function okxPerp(sym: Sym): Promise<VenueSnapshot> {
  const inst = SYMBOLS[sym].okx
  const ct = OKX_CONTRACT[sym]
  const [kl, book, trades, fund, oi] = await Promise.all([
    getJson<{ data: string[][] }>(`https://www.okx.com/api/v5/market/candles?instId=${inst}&bar=15m&limit=180`),
    getJson<{ data: { bids: string[][]; asks: string[][]; seqId?: number; prevSeqId?: number }[] }>(`https://www.okx.com/api/v5/market/books?instId=${inst}&sz=20`),
    getJson<{ data: { px: string; sz: string; side: string; ts: string }[] }>(`https://www.okx.com/api/v5/market/trades?instId=${inst}&limit=40`),
    getJson<{ data: { fundingRate: string }[] }>(`https://www.okx.com/api/v5/public/funding-rate?instId=${inst}`),
    getJson<{ data: { oiCcy: string }[] }>(`https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${inst}`),
  ])
  const candles = (kl.data ?? []).map((r) => ({ time: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) * ct })).sort((a, b) => a.time - b.time)
  if (!candles.length) throw new Error('okx empty')
  const row = book.data?.[0]
  const mapped = (trades.data ?? []).map((t) => ({ price: Number(t.px), qty: Number(t.sz) * ct, side: t.side === 'buy' ? 'buy' as const : 'sell' as const, time: Number(t.ts) }))
  return {
    venue: 'OKX',
    label: 'OKX Perp',
    sym,
    last: candles.at(-1)!.close,
    candles,
    bids: (row?.bids ?? []).map((r) => ({ price: Number(r[0]), qty: Number(r[1]) * ct })),
    asks: (row?.asks ?? []).map((r) => ({ price: Number(r[0]), qty: Number(r[1]) * ct })),
    trades: mapped,
    funding: Number(fund.data?.[0]?.fundingRate ?? 0),
    oi: Number(oi.data?.[0]?.oiCcy ?? 0),
    oiHist: [],
    fundingHist: [],
    cvd: mapped.reduce((s, t) => s + (t.side === 'buy' ? t.qty : -t.qty), 0),
    liquidations: [],
    ts: Date.now(),
  }
}

async function bybitPerp(sym: Sym): Promise<VenueSnapshot> {
  const symbol = SYMBOLS[sym].bybit
  const kl = await getJson<{ retCode: number; result?: { list?: string[][] } }>(`https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=15&limit=180`)
  if (kl.retCode !== 0 || !kl.result?.list?.length) throw new Error('bybit empty')
  const candles = kl.result.list.map((r) => ({ time: Number(r[0]), open: Number(r[1]), high: Number(r[2]), low: Number(r[3]), close: Number(r[4]), volume: Number(r[5]) })).sort((a, b) => a.time - b.time)
  return {
    venue: 'BYB',
    label: 'Bybit Perp',
    sym,
    last: candles.at(-1)!.close,
    candles,
    bids: [],
    asks: [],
    trades: [],
    funding: 0,
    oi: 0,
    oiHist: [],
    fundingHist: [],
    cvd: 0,
    liquidations: [],
    ts: Date.now(),
  }
}

async function binanceSpot(sym: Sym): Promise<VenueSnapshot> {
  const symbol = SYMBOLS[sym].spot
  const kl = await getJson<unknown>(`https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=15m&limit=180`)
  const candles = parseBinanceKlines(kl)
  if (!candles.length) throw new Error('spot empty')
  return {
    venue: 'BIN',
    label: 'Binance Spot',
    sym,
    last: candles.at(-1)!.close,
    candles,
    bids: [],
    asks: [],
    trades: [],
    funding: 0,
    oi: 0,
    oiHist: [],
    fundingHist: [],
    cvd: 0,
    liquidations: [],
    ts: Date.now(),
  }
}

export async function loadVenue(sym: Sym): Promise<VenueSnapshot> {
  const tiers = [binancePerp, bybitPerp, okxPerp, binanceSpot]
  let last = 'no venue'
  for (const tier of tiers) {
    try {
      return await withHistory(await tier(sym))
    } catch (err) {
      last = err instanceof Error ? err.message : String(err)
    }
  }
  throw new Error(last)
}

export function binanceTradeSockets(sym: Sym): string[] {
  const s = SYMBOLS[sym].binance.toLowerCase()
  return [
    `wss://fstream.binance.com/market/ws/${s}@aggTrade`,
    `wss://fstream.binance.com/public/ws/${s}@aggTrade`,
    `wss://fstream.binance.com/ws/${s}@aggTrade`,
    `wss://fstream.binancefuture.com/ws/${s}@aggTrade`,
  ]
}
