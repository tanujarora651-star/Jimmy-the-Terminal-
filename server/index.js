import crypto from 'node:crypto'
import express from 'express'
import cors from 'cors'

const PORT = Number(process.env.PORT || 8787)
const MODE = (process.env.BINANCE_MODE || 'testnet').toLowerCase()
const KEY = process.env.BINANCE_API_KEY || ''
const SECRET = process.env.BINANCE_API_SECRET || ''
const MAX_DD = Number(process.env.MAX_DRAWDOWN_PCT || 20)
const BASE = MODE === 'live' ? 'https://fapi.binance.com' : 'https://testnet.binancefuture.com'

const app = express()
app.use(cors())
app.use(express.json())

let peakEquity = 0
let killed = false

function sign(query) {
  return crypto.createHmac('sha256', SECRET).update(query).digest('hex')
}

async function signed(method, path, params = {}) {
  if (!KEY || !SECRET) {
    const err = new Error('BINANCE_API_KEY and BINANCE_API_SECRET must be set on the server')
    err.status = 500
    throw err
  }
  const body = new URLSearchParams({ ...params, timestamp: String(Date.now()), recvWindow: '5000' })
  const signature = sign(body.toString())
  const url = `${BASE}${path}?${body.toString()}&signature=${signature}`
  const res = await fetch(url, { method, headers: { 'X-MBX-APIKEY': KEY } })
  const data = await res.json()
  if (!res.ok) {
    const err = new Error(data.msg || `Binance ${res.status}`)
    err.status = res.status
    throw err
  }
  return data
}

app.get('/health', (_req, res) => {
  res.json({ ok: true, mode: MODE, killed, hasKeys: Boolean(KEY && SECRET) })
})

app.get('/account', async (_req, res) => {
  try {
    const data = await signed('GET', '/fapi/v2/account')
    const equity = Number(data.totalWalletBalance || 0)
    peakEquity = Math.max(peakEquity, equity)
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0
    if (dd >= MAX_DD) killed = true
    res.json({ equity, peakEquity, drawdownPct: dd, killed, raw: data })
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

app.get('/positions', async (_req, res) => {
  try {
    const data = await signed('GET', '/fapi/v2/positionRisk')
    res.json(data.filter((p) => Number(p.positionAmt) !== 0))
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

app.post('/order', async (req, res) => {
  try {
    if (killed) return res.status(423).json({ error: 'Kill-switch active: max drawdown reached' })
    const { symbol, side, quantity, type = 'MARKET', price, stopPrice, reduceOnly } = req.body || {}
    if (!symbol || !side || !quantity) return res.status(400).json({ error: 'symbol, side, quantity required' })
    const params = {
      symbol,
      side,
      type,
      quantity: String(quantity),
    }
    if (price) params.price = String(price)
    if (stopPrice) params.stopPrice = String(stopPrice)
    if (reduceOnly) params.reduceOnly = 'true'
    if (type === 'LIMIT') params.timeInForce = 'GTC'
    const order = await signed('POST', '/fapi/v1/order', params)
    res.json(order)
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

app.post('/bracket', async (req, res) => {
  try {
    if (killed) return res.status(423).json({ error: 'Kill-switch active: max drawdown reached' })
    const { symbol, side, quantity, stopLoss, takeProfit } = req.body || {}
    const entrySide = side
    const exitSide = side === 'BUY' ? 'SELL' : 'BUY'
    const entry = await signed('POST', '/fapi/v1/order', {
      symbol,
      side: entrySide,
      type: 'MARKET',
      quantity: String(quantity),
    })
    const sl = await signed('POST', '/fapi/v1/order', {
      symbol,
      side: exitSide,
      type: 'STOP_MARKET',
      stopPrice: String(stopLoss),
      closePosition: 'true',
    })
    const tp = await signed('POST', '/fapi/v1/order', {
      symbol,
      side: exitSide,
      type: 'TAKE_PROFIT_MARKET',
      stopPrice: String(takeProfit),
      closePosition: 'true',
    })
    res.json({ entry, sl, tp })
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

app.post('/leverage', async (req, res) => {
  try {
    const { symbol, leverage } = req.body || {}
    const data = await signed('POST', '/fapi/v1/leverage', { symbol, leverage: String(leverage) })
    res.json(data)
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

app.post('/kill', (_req, res) => {
  killed = true
  res.json({ killed: true })
})

app.listen(PORT, () => {
  console.log(`Jimmy backend listening on :${PORT} (${MODE})`)
})
