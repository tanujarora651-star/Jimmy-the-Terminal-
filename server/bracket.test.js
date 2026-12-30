import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

// Replaces fetch inside the proxy so no request ever reaches Binance.
const stub = `
globalThis.fetch = async (url, init) => {
  const u = new URL(url)
  const type = u.searchParams.get('type')
  const reduceOnly = u.searchParams.get('reduceOnly') === 'true'
  console.log('CALL ' + JSON.stringify({ path: u.pathname, ...Object.fromEntries(u.searchParams) }))
  const fail = (process.env.FAIL || '').split(',')
  const conditional = type !== 'MARKET'
  const bad = fail.includes(type) || (reduceOnly && fail.includes('CLOSE')) || (conditional && u.pathname === '/fapi/v1/order')
  if (bad) return new Response(JSON.stringify({ code: -4120, msg: 'rejected' }), { status: 400 })
  return Response.json(conditional ? { algoId: 7, algoStatus: 'NEW' } : { orderId: 1, status: 'NEW' })
}`

async function bracket(port, fail) {
  const child = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(stub)}`, 'index.js'], {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', BINANCE_MODE: 'testnet', BINANCE_API_KEY: 'k', BINANCE_API_SECRET: 's', BACKEND_TOKEN: 't', FAIL: fail },
  })
  let out = ''
  child.stdout.on('data', (d) => (out += d))
  try {
    await new Promise((resolve, reject) => {
      child.stdout.on('data', () => out.includes('listening') && resolve())
      child.on('exit', () => reject(new Error('proxy exited')))
    })
    const res = await fetch(`http://127.0.0.1:${port}/bracket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' },
      body: JSON.stringify({ symbol: 'BTCUSDT', side: 'BUY', quantity: 0.01, stopLoss: 90, takeProfit: 120 }),
    })
    const body = await res.json()
    await new Promise((r) => setTimeout(r, 50))
    const calls = out.split('\n').filter((l) => l.startsWith('CALL ')).map((l) => JSON.parse(l.slice(5)))
    return { status: res.status, body, calls }
  } finally {
    child.removeAllListeners('exit')
    child.kill()
  }
}

test('stop and target go to the algo endpoint', async () => {
  const { status, body, calls } = await bracket(18871, '')
  assert.equal(status, 200)
  assert.equal(body.sl.algoId, 7)
  assert.deepEqual(calls.map((c) => [c.path, c.type, c.triggerPrice]), [
    ['/fapi/v1/order', 'MARKET', undefined],
    ['/fapi/v1/algoOrder', 'STOP_MARKET', '90'],
    ['/fapi/v1/algoOrder', 'TAKE_PROFIT_MARKET', '120'],
  ])
  assert.ok(calls.slice(1).every((c) => c.algoType === 'CONDITIONAL' && c.closePosition === 'true' && c.side === 'SELL'))
})

test('a rejected stop closes the new entry', async () => {
  const { status, body, calls } = await bracket(18872, 'STOP_MARKET')
  assert.equal(status, 502)
  assert.equal(body.positionOpen, false)
  const last = calls.at(-1)
  assert.deepEqual([last.type, last.side, last.quantity, last.reduceOnly], ['MARKET', 'SELL', '0.01', 'true'])
})

test('a position that cannot be protected or closed is reported loudly', async () => {
  const { status, body } = await bracket(18873, 'STOP_MARKET,CLOSE')
  assert.equal(status, 502)
  assert.equal(body.positionOpen, true)
  assert.equal(body.protected, false)
})

test('a rejected target keeps the stop in place', async () => {
  const { status, body } = await bracket(18874, 'TAKE_PROFIT_MARKET')
  assert.equal(status, 502)
  assert.equal(body.protected, true)
  assert.equal(body.sl.algoId, 7)
})
