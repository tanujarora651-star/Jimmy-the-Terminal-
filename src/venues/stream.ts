import type { Candle, Sym } from '../core/events'
import { SYMBOLS } from './symbols.ts'
import type { VenueSnapshot } from './fetch'
import { candleFitsSeries, TIMEFRAME_MS, type Timeframe } from './tfguard.ts'

export interface StreamHandlers {
  onTrade: (trade: { price: number; qty: number; side: 'buy' | 'sell'; time: number; venue: 'BIN' | 'BYB' }) => void
  onCandle: (candle: Candle) => void
  onBook: (bids: { price: number; qty: number }[], asks: { price: number; qty: number }[]) => void
  onLiquidation: (row: { price: number; qty: number; side: 'buy' | 'sell' }) => void
  onStatus?: (status: { live: boolean; latencyMs: number }) => void
  /** Return false when spot is a different instrument from the futures chart being shown. */
  allowSpot?: () => boolean
}

const FUTURES_HOST = 'wss://fstream.binance.com'
const SPOT_HOSTS = ['wss://data-stream.binance.vision', 'wss://stream.binance.com:9443']
/** No trade for this long means the price is no longer live. */
const STALE_MS = 20_000
/** A socket this quiet is treated as dead (phone sleep, network change) and reopened. */
const SILENT_MS = 60_000
const MAX_BACKOFF_MS = 15_000
/** Phones freeze sockets in the background. On return, anything quiet for this long is reopened at once. */
const WAKE_SILENT_MS = 4000

/**
 * Binance routes futures trades and candles through /market and the order book through /public.
 * Never add a testnet host here: its prices are not real and would drive paper stops and targets.
 */
export function futuresStreamUrls(symbol: string, tf: Timeframe): { market: string; book: string } {
  const s = symbol.toLowerCase()
  return {
    market: `${FUTURES_HOST}/market/stream?streams=${s}@aggTrade/${s}@kline_${tf}`,
    book: `${FUTURES_HOST}/public/stream?streams=${s}@depth20@100ms`,
  }
}

export interface ManagedSocket {
  close: () => void
  reopenIfSilent: (now: number) => void
  wake: () => void
}

/** Keeps one socket open, rotating through urls and backing off after each drop. */
export function keepOpen(urls: string[], onMessage: (data: unknown) => void, subscribe?: string): ManagedSocket {
  let ws: WebSocket | null = null
  let stopped = false
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastActivity = Date.now()

  const retry = () => {
    if (stopped) return
    clearTimeout(timer)
    const wait = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(failures, 4))
    failures += 1
    timer = setTimeout(open, wait)
  }
  const drop = () => {
    const old = ws
    ws = null
    if (!old) return
    old.onopen = old.onmessage = old.onerror = old.onclose = null
    try {
      old.close()
    } catch {
      /* already closed */
    }
  }
  function open() {
    if (stopped) return
    lastActivity = Date.now()
    try {
      const next = new WebSocket(urls[failures % urls.length]!)
      ws = next
      next.onopen = () => {
        if (subscribe) next.send(subscribe)
      }
      next.onmessage = (ev) => {
        lastActivity = Date.now()
        failures = 0
        try {
          onMessage(JSON.parse(String(ev.data)))
        } catch {
          /* ignore malformed frames */
        }
      }
      next.onerror = next.onclose = () => {
        drop()
        retry()
      }
    } catch {
      retry()
    }
  }
  open()

  return {
    close: () => {
      stopped = true
      clearTimeout(timer)
      drop()
    },
    reopenIfSilent: (now) => {
      if (stopped || !ws || now - lastActivity < SILENT_MS) return
      drop()
      retry()
    },
    wake: () => {
      if (stopped || (ws && Date.now() - lastActivity < WAKE_SILENT_MS)) return
      clearTimeout(timer)
      drop()
      failures = 0
      open()
    },
  }
}

export function handleBinanceFrame(raw: unknown, tf: Timeframe, live: () => boolean, handlers: StreamHandlers, markLive: (eventTime: number) => void) {
  if (!live()) return
  const msg = raw as { data?: Record<string, unknown> } & Record<string, unknown>
  const data = (msg.data ?? msg) as Record<string, unknown>
  if (data.e === 'aggTrade') {
    const eventTime = Number(data.T) || Date.now()
    markLive(eventTime)
    handlers.onTrade({
      price: Number(data.p),
      qty: Number(data.q),
      side: data.m ? 'sell' : 'buy',
      time: eventTime,
      venue: 'BIN',
    })
  }
  if (data.e === 'kline') {
    const k = data.k as { t: number; o: string; h: string; l: string; c: string; v: string; V?: string; i?: string }
    if (k.i && k.i !== tf) return
    handlers.onCandle({ time: k.t, open: Number(k.o), high: Number(k.h), low: Number(k.l), close: Number(k.c), volume: Number(k.v), buyVolume: Number(k.V) || 0 })
  }
  const bidRows = (Array.isArray(data.b) ? data.b : Array.isArray(data.bids) ? data.bids : null) as string[][] | null
  const askRows = (Array.isArray(data.a) ? data.a : Array.isArray(data.asks) ? data.asks : null) as string[][] | null
  if (bidRows && askRows) {
    handlers.onBook(
      bidRows.map((r) => ({ price: Number(r[0]), qty: Number(r[1]) })),
      askRows.map((r) => ({ price: Number(r[0]), qty: Number(r[1]) })),
    )
  }
}

export function startStreams(sym: Sym, tf: Timeframe, handlers: StreamHandlers): () => void {
  let live = true
  let futLive = false
  let lastTrade = 0
  let announcedLive = false
  let spotSocket: ManagedSocket | null = null
  const startedAt = Date.now()
  const spot = SYMBOLS[sym].spot.toLowerCase()
  const urls = futuresStreamUrls(SYMBOLS[sym].binance, tf)

  const markLive = (eventTime: number) => {
    lastTrade = Date.now()
    announcedLive = true
    handlers.onStatus?.({ live: true, latencyMs: Math.max(0, Date.now() - eventTime) })
  }
  const markStale = () => {
    futLive = false
    if (!announcedLive) return
    announcedLive = false
    handlers.onStatus?.({ live: false, latencyMs: 0 })
  }
  const closeSpot = () => {
    spotSocket?.close()
    spotSocket = null
  }
  const openSpot = () => {
    if (!live || futLive || spotSocket || handlers.allowSpot?.() === false) return
    spotSocket = keepOpen(
      SPOT_HOSTS.map((host) => `${host}/stream?streams=${spot}@aggTrade/${spot}@kline_${tf}/${spot}@depth20@100ms`),
      (raw) => handleBinanceFrame(raw, tf, () => live && !futLive, handlers, markLive),
    )
  }

  const market = keepOpen([urls.market], (raw) => {
    handleBinanceFrame(raw, tf, () => live, handlers, (eventTime) => {
      futLive = true
      closeSpot()
      markLive(eventTime)
    })
  })
  const book = keepOpen([urls.book], (raw) => {
    handleBinanceFrame(raw, tf, () => live && !spotSocket, handlers, markLive)
  })
  const bybit = keepOpen(
    ['wss://stream.bybit.com/v5/public/linear'],
    (raw) => {
      if (!live) return
      const msg = raw as { topic?: string; data?: { p?: string; v?: string; S?: string; T?: number; price?: string; size?: string; side?: string }[] }
      if (msg.topic?.startsWith('publicTrade') && Array.isArray(msg.data)) {
        for (const t of msg.data) {
          handlers.onTrade({
            price: Number(t.p),
            qty: Number(t.v),
            side: t.S === 'Sell' ? 'sell' : 'buy',
            time: Number(t.T),
            venue: 'BYB',
          })
        }
      }
      if (msg.topic?.startsWith('allLiquidation') && Array.isArray(msg.data)) {
        for (const t of msg.data) {
          handlers.onLiquidation({ price: Number(t.price), qty: Number(t.size), side: t.side === 'Sell' ? 'sell' : 'buy' })
        }
      }
    },
    JSON.stringify({ op: 'subscribe', args: [`publicTrade.${SYMBOLS[sym].bybit}`, `allLiquidation.${SYMBOLS[sym].bybit}`] }),
  )

  const watchdog = setInterval(() => {
    const now = Date.now()
    if (now - lastTrade > STALE_MS) markStale()
    if (spotSocket && handlers.allowSpot?.() === false) {
      closeSpot()
      markStale()
    }
    if (!futLive && now - startedAt > 3400) openSpot()
    for (const socket of [market, book, bybit, spotSocket]) socket?.reopenIfSilent(now)
  }, 2000)

  const onVisible = () => {
    if (document.visibilityState !== 'visible') return
    if (Date.now() - lastTrade > STALE_MS) markStale()
    for (const socket of [market, book, bybit, spotSocket]) socket?.wake()
  }
  const page = typeof document === 'undefined' ? null : document
  page?.addEventListener('visibilitychange', onVisible)

  return () => {
    live = false
    clearInterval(watchdog)
    page?.removeEventListener('visibilitychange', onVisible)
    market.close()
    book.close()
    bybit.close()
    closeSpot()
  }
}

/** REST history with the streamed last bar on top, so bars missed while disconnected are filled in. */
export function mergeCandles(history: Candle[], streamed: Candle[]): Candle[] {
  const last = history.at(-1)
  if (!last) return streamed
  const newer = streamed.filter((c) => c.time > last.time)
  const same = streamed.find((c) => c.time === last.time)
  const tail = same
    ? { ...last, close: same.close, high: Math.max(last.high, same.high), low: Math.min(last.low, same.low), volume: Math.max(last.volume, same.volume) }
    : last
  return [...history.slice(0, -1), tail, ...newer].slice(-180)
}

export function applyTrade(snap: VenueSnapshot, trade: { price: number; qty: number; side: 'buy' | 'sell'; time: number; venue: 'BIN' | 'BYB' }): VenueSnapshot {
  const trades = [{ price: trade.price, qty: trade.qty, side: trade.side, time: trade.time }, ...snap.trades].slice(0, 40)
  const signed = trade.side === 'buy' ? trade.qty : -trade.qty
  const cvdByVenue = { ...snap.cvdByVenue, [trade.venue]: (snap.cvdByVenue[trade.venue] ?? 0) + signed }
  const candles = snap.candles.slice()
  const last = candles.at(-1)
  const step = TIMEFRAME_MS[snap.tf]
  const bucket = Math.floor(trade.time / step) * step
  if (trade.venue === 'BIN') {
    if (last && bucket > last.time + step) {
      // Bars are missing in between. Keep the price live and let the REST refresh fill the history first.
    } else if (last && bucket > last.time) {
      candles.push({ time: bucket, open: trade.price, high: trade.price, low: trade.price, close: trade.price, volume: trade.qty, buyVolume: trade.side === 'buy' ? trade.qty : 0 })
    } else if (last) {
      candles[candles.length - 1] = {
        ...last,
        close: trade.price,
        high: Math.max(last.high, trade.price),
        low: Math.min(last.low, trade.price),
        volume: last.volume + trade.qty,
        buyVolume: (last.buyVolume ?? 0) + (trade.side === 'buy' ? trade.qty : 0),
      }
    }
  }
  return {
    ...snap,
    last: trade.venue === 'BIN' ? trade.price : snap.last,
    trades,
    candles: candles.slice(-180),
    cvd: snap.cvd + signed,
    cvdByVenue,
    live: trade.venue === 'BIN' && trade.qty > 0 ? true : snap.live,
    latencyMs: trade.venue === 'BIN' ? Math.max(0, Date.now() - trade.time) : snap.latencyMs,
    ts: Date.now(),
  }
}

export function applyCandle(snap: VenueSnapshot, candle: Candle, tf: Timeframe = snap.tf): VenueSnapshot {
  if (snap.tf !== tf) return snap
  const candles = snap.candles.slice()
  const last = candles.at(-1)
  if (!candleFitsSeries(last?.time, candle.time, tf)) return snap
  if (last && candle.time > last.time + TIMEFRAME_MS[tf]) return snap
  if (last && last.time === candle.time) {
    const close = snap.live ? snap.last : candle.close
    candles[candles.length - 1] = {
      ...candle,
      close,
      high: Math.max(candle.high, close),
      low: Math.min(candle.low, close),
    }
  } else if (!last || candle.time > last.time) candles.push(candle)
  const close = candles.at(-1)?.close ?? candle.close
  return { ...snap, candles: candles.slice(-180), last: snap.live ? snap.last : close, ts: Date.now() }
}
