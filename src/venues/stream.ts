import type { Candle, Sym } from '../core/events'
import { SYMBOLS } from './symbols'
import type { VenueSnapshot } from './fetch'
import { candleFitsSeries, TIMEFRAME_MS, type Timeframe } from './tfguard'

export interface StreamHandlers {
  onTrade: (trade: { price: number; qty: number; side: 'buy' | 'sell'; time: number; venue: 'BIN' | 'BYB' }) => void
  onCandle: (candle: Candle) => void
  onBook: (bids: { price: number; qty: number }[], asks: { price: number; qty: number }[]) => void
  onLiquidation: (row: { price: number; qty: number; side: 'buy' | 'sell' }) => void
  onStatus?: (status: { live: boolean; latencyMs: number }) => void
}

function openSocket(url: string, onMessage: (data: unknown) => void): WebSocket | null {
  try {
    const ws = new WebSocket(url)
    ws.onmessage = (ev) => {
      try {
        onMessage(JSON.parse(String(ev.data)))
      } catch {
        /* ignore malformed frames */
      }
    }
    ws.onerror = () => {
      try {
        ws.close()
      } catch {
        /* already closed */
      }
    }
    return ws
  } catch {
    return null
  }
}

function handleBinanceFrame(raw: unknown, tf: Timeframe, live: () => boolean, handlers: StreamHandlers, markLive: (eventTime: number) => void) {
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
    const k = data.k as { t: number; o: string; h: string; l: string; c: string; v: string; i?: string }
    if (k.i && k.i !== tf) return
    handlers.onCandle({ time: k.t, open: Number(k.o), high: Number(k.h), low: Number(k.l), close: Number(k.c), volume: Number(k.v) })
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
  const sockets: WebSocket[] = []
  let live = true
  let futLive = false
  const perp = SYMBOLS[sym].binance.toLowerCase()
  const spot = SYMBOLS[sym].spot.toLowerCase()
  const markLive = (eventTime: number) => {
    handlers.onStatus?.({ live: true, latencyMs: Math.max(0, Date.now() - eventTime) })
  }
  const futHosts = ['wss://fstream.binance.com', 'wss://fstream.binancefuture.com']
  const openFutures = (index: number) => {
    if (!live || futLive || index >= futHosts.length) return
    const fut = openSocket(`${futHosts[index]}/stream?streams=${perp}@aggTrade/${perp}@kline_${tf}/${perp}@depth20@100ms`, (raw) => {
      handleBinanceFrame(raw, tf, () => live, handlers, (eventTime) => {
        futLive = true
        markLive(eventTime)
      })
    })
    if (fut) sockets.push(fut)
    window.setTimeout(() => {
      if (!futLive) openFutures(index + 1)
    }, 1600)
  }
  openFutures(0)

  const openSpot = () => {
    if (!live || futLive) return
    const hosts = ['wss://data-stream.binance.vision', 'wss://stream.binance.com:9443']
    for (const host of hosts) {
      const spotWs = openSocket(`${host}/stream?streams=${spot}@aggTrade/${spot}@kline_${tf}/${spot}@depth20@100ms`, (raw) => {
        handleBinanceFrame(raw, tf, () => live && !futLive, handlers, markLive)
      })
      if (spotWs) sockets.push(spotWs)
    }
  }

  const bybit = openSocket('wss://stream.bybit.com/v5/public/linear', (raw) => {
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
  })
  if (bybit) {
    bybit.addEventListener('open', () => {
      bybit.send(JSON.stringify({ op: 'subscribe', args: [`publicTrade.${SYMBOLS[sym].bybit}`, `allLiquidation.${SYMBOLS[sym].bybit}`] }))
    })
    sockets.push(bybit)
  }

  const fallback = window.setTimeout(() => {
    if (!futLive) openSpot()
  }, 3400)

  return () => {
    live = false
    window.clearTimeout(fallback)
    for (const ws of sockets) {
      try {
        ws.close()
      } catch {
        /* ignore */
      }
    }
  }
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
    if (last && bucket > last.time) {
      candles.push({ time: bucket, open: trade.price, high: trade.price, low: trade.price, close: trade.price, volume: trade.qty })
    } else if (last) {
      candles[candles.length - 1] = {
        ...last,
        close: trade.price,
        high: Math.max(last.high, trade.price),
        low: Math.min(last.low, trade.price),
        volume: last.volume + trade.qty,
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
