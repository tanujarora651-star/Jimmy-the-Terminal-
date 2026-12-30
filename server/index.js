import crypto from 'node:crypto'
import express from 'express'
import cors from 'cors'

const PORT = Number(process.env.PORT || 8787)
const HOST = process.env.HOST || '127.0.0.1'
const MODE = (process.env.BINANCE_MODE || 'testnet').toLowerCase()
const KEY = process.env.BINANCE_API_KEY || ''
const SECRET = process.env.BINANCE_API_SECRET || ''
const TOKEN = process.env.BACKEND_TOKEN || ''
const MAX_DD = Number(process.env.MAX_DRAWDOWN_PCT || 20)
const BASE = MODE === 'live' ? 'https://fapi.binance.com' : 'https://testnet.binancefuture.com'
const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const app = express()
app.disable('x-powered-by')
app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, false)
      if (EXTRA_ORIGINS.includes(origin)) return cb(null, true)
      try {
        const url = new URL(origin)
        const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
        return cb(null, local)
      } catch {
        return cb(null, false)
      }
    },
  }),
)
app.use(express.json({ limit: '32kb' }))

const hits = new Map()
function rateLimit(req, res, next) {
  const ip = req.ip || 'local'
  const now = Date.now()
  const windowMs = 60_000
  const max = 40
  const row = hits.get(ip) || { start: now, count: 0 }
  if (now - row.start > windowMs) {
    row.start = now
    row.count = 0
  }
  row.count += 1
  hits.set(ip, row)
  if (row.count > max) return res.status(429).json({ error: 'Rate limit exceeded' })
  next()
}
app.use(rateLimit)

function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  if (left.length !== right.length) return false
  return crypto.timingSafeEqual(left, right)
}

function requireAuth(req, res, next) {
  if (!TOKEN) return res.status(503).json({ error: 'BACKEND_TOKEN is not configured on the server' })
  const header = String(req.headers.authorization || '')
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!token || !safeEqual(token, TOKEN)) return res.status(401).json({ error: 'Unauthorized' })
  next()
}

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

function cleanSymbol(value) {
  const symbol = String(value || '').toUpperCase()
  if (!/^[A-Z0-9]{5,20}$/.test(symbol)) return null
  return symbol
}

app.get('/health', (_req, res) => {
  res.json({ ok: true, mode: MODE, killed, authRequired: true })
})

app.get('/account', requireAuth, async (_req, res) => {
  try {
    const data = await signed('GET', '/fapi/v2/account')
    const equity = Number(data.totalWalletBalance || 0)
    peakEquity = Math.max(peakEquity, equity)
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0
    if (dd >= MAX_DD) killed = true
    res.json({ equity, peakEquity, drawdownPct: dd, killed })
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

app.get('/positions', requireAuth, async (_req, res) => {
  try {
    const data = await signed('GET', '/fapi/v2/positionRisk')
    const rows = data
      .filter((p) => Number(p.positionAmt) !== 0)
      .map((p) => ({
        symbol: p.symbol,
        positionAmt: p.positionAmt,
        entryPrice: p.entryPrice,
        markPrice: p.markPrice,
        unRealizedProfit: p.unRealizedProfit,
        leverage: p.leverage,
        liquidationPrice: p.liquidationPrice,
      }))
    res.json(rows)
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

app.post('/order', requireAuth, async (req, res) => {
  try {
    if (killed) return res.status(423).json({ error: 'Kill-switch active: max drawdown reached' })
    const { symbol, side, quantity, type = 'MARKET', price, stopPrice, reduceOnly } = req.body || {}
    const clean = cleanSymbol(symbol)
    if (!clean || !['BUY', 'SELL'].includes(side) || !quantity) {
      return res.status(400).json({ error: 'symbol, side, quantity required' })
    }
    const params = {
      symbol: clean,
      side,
      type: type === 'LIMIT' ? 'LIMIT' : 'MARKET',
      quantity: String(quantity),
    }
    if (price) params.price = String(price)
    if (stopPrice) params.stopPrice = String(stopPrice)
    if (reduceOnly) params.reduceOnly = 'true'
    if (params.type === 'LIMIT') params.timeInForce = 'GTC'
    const order = await signed('POST', '/fapi/v1/order', params)
    res.json({ orderId: order.orderId, symbol: order.symbol, status: order.status, side: order.side })
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

app.post('/bracket', requireAuth, async (req, res) => {
  try {
    if (killed) return res.status(423).json({ error: 'Kill-switch active: max drawdown reached' })
    const { symbol, side, quantity, stopLoss, takeProfit } = req.body || {}
    const clean = cleanSymbol(symbol)
    if (!clean || !['BUY', 'SELL'].includes(side) || !quantity || !stopLoss || !takeProfit) {
      return res.status(400).json({ error: 'symbol, side, quantity, stopLoss, takeProfit required' })
    }
    const exitSide = side === 'BUY' ? 'SELL' : 'BUY'
    const entry = await signed('POST', '/fapi/v1/order', {
      symbol: clean,
      side,
      type: 'MARKET',
      quantity: String(quantity),
    })
    // Binance only accepts conditional orders on the algo endpoint; /fapi/v1/order rejects them (-4120).
    const protect = (orderType, triggerPrice) =>
      signed('POST', '/fapi/v1/algoOrder', {
        algoType: 'CONDITIONAL',
        symbol: clean,
        side: exitSide,
        type: orderType,
        triggerPrice: String(triggerPrice),
        closePosition: 'true',
      })
    let sl
    try {
      sl = await protect('STOP_MARKET', stopLoss)
    } catch (stopErr) {
      // Never leave a position open without its stop.
      try {
        await signed('POST', '/fapi/v1/order', {
          symbol: clean,
          side: exitSide,
          type: 'MARKET',
          quantity: String(quantity),
          reduceOnly: 'true',
        })
      } catch (closeErr) {
        console.error(`UNPROTECTED POSITION on ${clean}: stop failed (${stopErr.message}), close failed (${closeErr.message})`)
        return res.status(502).json({
          error: `Stop-loss failed (${stopErr.message}) and the position could not be closed (${closeErr.message}). Close it on Binance now.`,
          positionOpen: true,
          protected: false,
        })
      }
      return res.status(502).json({
        error: `Stop-loss failed (${stopErr.message}), so the new entry was closed.`,
        positionOpen: false,
      })
    }
    let tp
    try {
      tp = await protect('TAKE_PROFIT_MARKET', takeProfit)
    } catch (tpErr) {
      return res.status(502).json({
        error: `Take-profit failed (${tpErr.message}). The position is open with its stop-loss in place.`,
        positionOpen: true,
        protected: true,
        sl: { algoId: sl.algoId, status: sl.algoStatus },
      })
    }
    res.json({
      entry: { orderId: entry.orderId, status: entry.status },
      sl: { algoId: sl.algoId, status: sl.algoStatus },
      tp: { algoId: tp.algoId, status: tp.algoStatus },
    })
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

app.post('/leverage', requireAuth, async (req, res) => {
  try {
    const symbol = cleanSymbol(req.body?.symbol)
    const leverage = Number(req.body?.leverage)
    if (!symbol || !Number.isFinite(leverage) || leverage < 1 || leverage > 50) {
      return res.status(400).json({ error: 'symbol and leverage 1-50 required' })
    }
    const data = await signed('POST', '/fapi/v1/leverage', { symbol, leverage: String(leverage) })
    res.json({ symbol: data.symbol, leverage: data.leverage })
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message })
  }
})

app.post('/kill', requireAuth, (_req, res) => {
  killed = true
  res.json({ killed: true })
})

if (!TOKEN) {
  console.error('BACKEND_TOKEN must be set before the proxy will accept account or order requests')
}

app.listen(PORT, HOST, () => {
  console.log(`Jimmy backend listening on ${HOST}:${PORT} (${MODE})`)
})
