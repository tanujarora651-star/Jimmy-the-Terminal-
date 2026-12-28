import type { Candle, Sym } from '../core/events'
import { SYMBOLS } from './symbols'
import type { Timeframe, VenueSnapshot } from './fetch'

export interface StreamHandlers {
  onTrade: (trade: { price: number; qty: number; side: 'buy' | 'sell'; time: number; venue: 'BIN' | 'BYB' }) => void
  onCandle: (candle: Candle) => void
  onBook: (bids: { price: number; qty: number }[], asks: { price: number; qty: number }[]) => void
  onLiquidation: (row: { price: number; qty: number; side: 'buy' | 'sell' }) => void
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

export function startStreams(sym: Sym, tf: Timeframe, handlers: StreamHandlers): () => void {
  const sockets: WebSocket[] = []
  const perp = SYMBOLS[sym].binance.toLowerCase()
  const spot = SYMBOLS[sym].spot.toLowerCase()
  const fut = openSocket(`wss://fstream.binance.com/stream?streams=${perp}@aggTrade/${perp}@kline_${tf}/${perp}@depth20@100ms`, (raw) => {
    const msg = raw as { stream?: string; data?: Record<string, unknown> } & Record<string, unknown>
    const data = (msg.data ?? msg) as Record<string, unknown>
    if (data.e === 'aggTrade') {
      handlers.onTrade({
        price: Number(data.p),
        qty: Number(data.q),
        side: data.m ? 'sell' : 'buy',
        time: Number(data.T),
        venue: 'BIN',
      })
    }
    if (data.e === 'kline') {
      const k = data.k as { t: number; o: string; h: string; l: string; c: string; v: string }
      handlers.onCandle({ time: k.t, open: Number(k.o), high: Number(k.h), low: Number(k.l), close: Number(k.c), volume: Number(k.v) })
    }
    if (Array.isArray(data.b) && Array.isArray(data.a)) {
      handlers.onBook(
        (data.b as string[][]).map((r) => ({ price: Number(r[0]), qty: Number(r[1]) })),
        (data.a as string[][]).map((r) => ({ price: Number(r[0]), qty: Number(r[1]) })),
      )
    }
  })
  if (fut) sockets.push(fut)
  else {
    const spotWs = openSocket(`wss://stream.binance.com:9443/stream?streams=${spot}@aggTrade/${spot}@kline_${tf}/${spot}@depth20@100ms`, (raw) => {
      const msg = raw as { data?: Record<string, unknown> } & Record<string, unknown>
      const data = (msg.data ?? msg) as Record<string, unknown>
      if (data.e === 'aggTrade') {
        handlers.onTrade({ price: Number(data.p), qty: Number(data.q), side: data.m ? 'sell' : 'buy', time: Number(data.T), venue: 'BIN' })
      }
      if (data.e === 'kline') {
        const k = data.k as { t: number; o: string; h: string; l: string; c: string; v: string }
        handlers.onCandle({ time: k.t, open: Number(k.o), high: Number(k.h), low: Number(k.l), close: Number(k.c), volume: Number(k.v) })
      }
    })
    if (spotWs) sockets.push(spotWs)
  }

  const bybit = openSocket('wss://stream.bybit.com/v5/public/linear', (raw) => {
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
    if (fut && fut.readyState !== WebSocket.OPEN) {
      const spotWs = openSocket(`wss://stream.binance.com:9443/ws/${spot}@aggTrade`, (raw) => {
        const data = raw as Record<string, unknown>
        if (data.e === 'aggTrade') {
          handlers.onTrade({ price: Number(data.p), qty: Number(data.q), side: data.m ? 'sell' : 'buy', time: Number(data.T), venue: 'BIN' })
        }
      })
      if (spotWs) sockets.push(spotWs)
    }
  }, 2500)

  return () => {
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
  if (last) {
    candles[candles.length - 1] = {
      ...last,
      close: trade.price,
      high: Math.max(last.high, trade.price),
      low: Math.min(last.low, trade.price),
    }
  }
  return { ...snap, last: trade.price, trades, candles, cvd: snap.cvd + signed, cvdByVenue, ts: Date.now() }
}

export function applyCandle(snap: VenueSnapshot, candle: Candle): VenueSnapshot {
  const candles = snap.candles.slice()
  const last = candles.at(-1)
  if (last && last.time === candle.time) candles[candles.length - 1] = candle
  else if (!last || candle.time > last.time) candles.push(candle)
  return { ...snap, candles: candles.slice(-180), last: candle.close, ts: Date.now() }
}
