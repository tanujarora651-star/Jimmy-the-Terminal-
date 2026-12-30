import crypto from 'node:crypto'
import { govern, KILL_SWITCH_STEPS } from '../../src/core/governor.ts'

const KEY = process.env.BINANCE_API_KEY || ''
const SECRET = process.env.BINANCE_API_SECRET || ''

export function sign(query) {
  return crypto.createHmac('sha256', SECRET).update(query).digest('hex')
}

export function protectiveStop({ symbol, side, stopPrice, quantity }) {
  const decision = govern({
    equity: Number(process.env.ACCOUNT_EQUITY || 10000),
    entry: Number(stopPrice),
    stop: Number(stopPrice) * (side === 'LONG' ? 0.99 : 1.01),
    side,
    requestedLeverage: 5,
    regime: 'Trend',
    openRiskPct: 0,
    correlatedSameDirection: false,
    dayPnlPct: Number(process.env.DAY_PNL_PCT || 0),
    weekPnlPct: 0,
    peakDrawdownPct: 0,
    lossStreak: 0,
    paperOnly: false,
  })
  if (decision.action === 'VETO') return { blocked: true, decision }
  const query = `symbol=${symbol}&side=${side === 'LONG' ? 'SELL' : 'BUY'}&algoType=CONDITIONAL&type=STOP_MARKET&triggerPrice=${stopPrice}&quantity=${quantity}&workingType=MARK_PRICE&timestamp=${Date.now()}`
  return {
    blocked: false,
    path: '/fapi/v1/algoOrder',
    query,
    signature: SECRET ? sign(query) : '',
    keyPresent: Boolean(KEY),
    decision,
  }
}

export function killSwitchPlan() {
  return KILL_SWITCH_STEPS
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(JSON.stringify({ stop: protectiveStop({ symbol: 'BTCUSDT', side: 'LONG', stopPrice: 100, quantity: 0.001 }), kill: killSwitchPlan() }, null, 2))
}
