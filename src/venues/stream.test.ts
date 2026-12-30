import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import type { Candle } from '../core/events.ts'
import { applyTrade, futuresStreamUrls, mergeCandles, startStreams, type StreamHandlers } from './stream.ts'
import { candlesAreStale } from './tfguard.ts'
import type { VenueSnapshot } from './fetch.ts'

class FakeSocket {
  static all: FakeSocket[] = []
  url: string
  closed = false
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  constructor(url: string) {
    this.url = url
    FakeSocket.all.push(this)
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.closed = true
  }
  emit(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) })
  }
}

// One big tick moves the mocked clock in a single jump, so step it like real time.
const advance = (ms: number) => {
  for (let t = 0; t < ms; t += 1000) mock.timers.tick(1000)
}
const open = (part: string) => FakeSocket.all.filter((s) => !s.closed && s.url.includes(part))
const trade = (price: number) => ({ data: { e: 'aggTrade', p: String(price), q: '1', T: Date.now(), m: false } })

function run(extra: Partial<StreamHandlers> = {}, sym: 'BTC' | 'XAU' = 'BTC') {
  const prices: number[] = []
  const status: boolean[] = []
  const stop = startStreams(sym, '15m', {
    onTrade: (t) => t.venue === 'BIN' && prices.push(t.price),
    onCandle: () => undefined,
    onBook: () => undefined,
    onLiquidation: () => undefined,
    onStatus: (s) => status.push(s.live),
    ...extra,
  })
  return { prices, status, stop }
}

beforeEach(() => {
  FakeSocket.all = []
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
  ;(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket
})
afterEach(() => mock.timers.reset())

test('futures streams use the routed production endpoints', () => {
  const urls = futuresStreamUrls('BTCUSDT', '15m')
  assert.equal(urls.market, 'wss://fstream.binance.com/market/stream?streams=btcusdt@aggTrade/btcusdt@kline_15m')
  assert.equal(urls.book, 'wss://fstream.binance.com/public/stream?streams=btcusdt@depth20@100ms')
})

test('a dead futures feed never falls back to testnet prices', () => {
  const { stop } = run()
  advance(120_000)
  assert.ok(open('data-stream.binance.vision').length + open('stream.binance.com:9443').length > 0)
  assert.deepEqual(FakeSocket.all.filter((s) => s.url.includes('binancefuture.com')), [])
  stop()
})

test('a dropped futures socket reconnects and prices resume', () => {
  const { prices, stop } = run()
  open('/market/')[0]!.emit(trade(100))
  open('/market/')[0]!.onclose?.()
  assert.equal(open('/market/').length, 0)
  advance(1000)
  open('/market/')[0]!.emit(trade(101))
  assert.deepEqual(prices, [100, 101])
  stop()
})

test('a silent feed stops claiming to be live and is reopened', () => {
  const { status, stop } = run()
  const first = open('/market/')[0]!
  first.emit(trade(100))
  advance(24_000)
  assert.equal(status.at(-1), false)
  advance(60_000)
  assert.equal(first.closed, true)
  assert.equal(open('/market/').length, 1)
  stop()
})

test('spot is dropped as soon as futures trades arrive', () => {
  const { prices, stop } = run()
  advance(4000)
  const spot = open('data-stream.binance.vision')[0]!
  spot.emit(trade(99))
  open('/market/')[0]!.emit(trade(100))
  assert.equal(spot.closed, true)
  assert.deepEqual(prices, [99, 100])
  stop()
})

test('gold futures never stream PAXG spot prices', () => {
  const { stop } = run({ allowSpot: () => false }, 'XAU')
  advance(60_000)
  assert.deepEqual(FakeSocket.all.filter((s) => s.url.includes('paxg')), [])
  stop()
})

test('stopping closes every socket and nothing reopens', () => {
  const { stop } = run()
  advance(4000)
  stop()
  const count = FakeSocket.all.length
  advance(120_000)
  assert.equal(FakeSocket.all.length, count)
  assert.ok(FakeSocket.all.every((s) => s.closed))
})

test('merging fills missed bars and keeps the streamed last bar', () => {
  const bar = (time: number, close: number): Candle => ({ time, open: 1, high: close, low: 1, close, volume: 1 })
  const merged = mergeCandles([bar(1, 10), bar(2, 20), bar(3, 30)], [bar(1, 10), bar(3, 33), bar(4, 40)])
  assert.deepEqual(merged.map((c) => [c.time, c.close]), [[1, 10], [2, 20], [3, 33], [4, 40]])
})

test('a live trade never adds a candle after a gap in saved history', () => {
  const step = 900_000
  const bar = { time: step * 100, open: 1, high: 1, low: 1, close: 1, volume: 1 }
  const snap = { tf: '15m', last: 1, candles: [bar], trades: [], cvd: 0, cvdByVenue: {} } as unknown as VenueSnapshot
  const at = (time: number) => applyTrade(snap, { price: 2, qty: 1, side: 'buy', time, venue: 'BIN' })
  assert.equal(at(step * 101).candles.length, 2)
  const gapped = at(step * 112)
  assert.equal(gapped.candles.length, 1)
  assert.equal(gapped.candles[0]!.close, 1)
  assert.equal(gapped.last, 2)
  assert.equal(candlesAreStale([bar], '15m', step * 112), true)
  assert.equal(candlesAreStale([bar], '15m', step * 101), false)
})

test('returning to the app reopens feeds that went quiet in the background', () => {
  const listeners: (() => void)[] = []
  const g = globalThis as unknown as { document?: unknown }
  g.document = { visibilityState: 'visible', addEventListener: (_: string, fn: () => void) => listeners.push(fn), removeEventListener: () => listeners.pop() }
  try {
    const { stop } = run()
    const first = open('/market/')[0]!
    first.emit(trade(100))
    listeners[0]!()
    assert.equal(first.closed, false)
    advance(10_000)
    listeners[0]!()
    assert.equal(first.closed, true)
    assert.equal(open('/market/').length, 1)
    stop()
    assert.equal(listeners.length, 0)
  } finally {
    delete g.document
  }
})
