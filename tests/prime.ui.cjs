/**
 * Browser test of the three workspaces on an iPhone-size and a desktop screen.
 *     npm run build && npm run test:ui
 * The exchange is replaced by a local stand-in, so the result does not depend on the network. By default its prices are
 * made up. With PRIME_DATA=<folder from research/prime/download.ts> it plays back real archived candles instead.
 * Open interest, funding, the order book and the liquidations are made up either way.
 * ONLY=main, gama, layout, setups or liq runs one part. SHOTS=<folder> saves screenshots. Needs Playwright with Chromium.
 */
const { chromium, devices } = require('playwright')
const http = require('node:http')
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')

const MIN = 60_000
const PORT = Number(process.env.PORT || 4179)
const NOW = process.env.PRIME_NOW ? Date.parse(process.env.PRIME_NOW) : Date.UTC(2026, 11, 31, 20, 7)
const SPAN = { '1m': 1, '3m': 3, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240, '1d': 1440 }
const SHOTS = process.env.SHOTS
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })

/** 1-minute rows: time, open, high, low, close, volume, bought volume. Made up, ETH is BTC divided by twenty. */
function minutes(sym) {
  const part = sym === 'ETH' ? 20 : 1
  if (process.env.PRIME_DATA) {
    const b = fs.readFileSync(`${process.env.PRIME_DATA}/${sym}_PERP.f64`)
    return new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
  }
  const n = 400 * 1440
  const v = new Float64Array(n * 7)
  let s = 11
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  let p = 90_000
  for (let i = 0, t = NOW - (NOW % 86_400_000) + 86_400_000 - n * MIN; i < n; i++, t += MIN) {
    const o = p
    p *= 1 + (rnd() - 0.5) * (i % 211 === 0 ? 0.012 : 0.0016)
    v.set([t, o / part, (Math.max(o, p) * (1 + rnd() * 0.0002)) / part, (Math.min(o, p) * (1 - rnd() * 0.0002)) / part, p / part, 1 + rnd() * 20, rnd() * 10], i * 7)
  }
  return v
}
const ALL = { BTCUSDT: minutes('BTC'), ETHUSDT: minutes('ETH') }
const index = (V, t) => { let lo = 0, hi = V.length / 7; while (lo < hi) { const m = (lo + hi) >> 1; if (V[m * 7] < t) lo = m + 1; else hi = m } return lo }

function klines(q, now) {
  const V = ALL[q.get('symbol')]
  const first = V[0]
  const step = SPAN[q.get('interval')] * MIN
  const limit = Math.min(1500, Number(q.get('limit') || 500))
  const end = Math.min(now, Number(q.get('endTime') || Infinity))
  const from = Math.max(first, q.get('startTime') ? Math.ceil(Number(q.get('startTime')) / step) * step : Math.floor(end / step) * step - (limit - 1) * step)
  const out = []
  for (let t = Math.ceil(from / step) * step; t <= end && out.length < limit; t += step) {
    let row = null
    for (let i = index(V, t); i * 7 < V.length && V[i * 7] < Math.min(t + step, now); i++) {
      const o = i * 7
      if (!row) row = [t, V[o + 1], V[o + 2], V[o + 3], V[o + 4], 0, t + step - 1, 0, 0, 0]
      row[2] = Math.max(row[2], V[o + 2]); row[3] = Math.min(row[3], V[o + 3]); row[4] = V[o + 4]; row[5] += V[o + 5]; row[9] += V[o + 6]
    }
    if (row) out.push(row.map((x, k) => (k === 0 || k === 6 || k === 8 ? x : String(x))))
  }
  return out
}
const last = (symbol, now) => { const V = ALL[symbol]; return V[(index(V, now) - 1) * 7 + 4] }

async function standIn(context, start = NOW) {
  const asked = []
  const t0 = Date.now()
  const now = () => start + (Date.now() - t0)
  await context.clock.install({ time: start })
  await context.route((u) => u.hostname !== 'localhost', (route) => {
    const u = new URL(route.request().url())
    asked.push(u.href)
    const symbol = u.searchParams.get('symbol') || ''
    const json = (body) => route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } })
    if (!/binance/.test(u.hostname) || (symbol && symbol !== 'BTCUSDT' && symbol !== 'ETHUSDT')) return route.abort()
    const p = last(symbol || 'BTCUSDT', now())
    if (u.pathname.endsWith('/klines')) return json(klines(u.searchParams, now()))
    if (u.pathname.endsWith('/depth')) return json({ bids: [[p - 1, 3], [p - 40, 22], [p - 90, 7]].map((x) => x.map(String)), asks: [[p + 1, 2], [p + 35, 18], [p + 80, 9]].map((x) => x.map(String)) })
    if (u.pathname.endsWith('/ticker/24hr')) return json({ symbol, lastPrice: String(p), priceChangePercent: '0.42', quoteVolume: '10030000000' })
    if (u.pathname.endsWith('/globalLongShortAccountRatio')) return json([{ symbol, longShortRatio: '2.155', timestamp: now() }])
    if (u.pathname.endsWith('/premiumIndex')) return json({ symbol, lastFundingRate: '0.0001', markPrice: String(p) })
    if (u.pathname.endsWith('/openInterest')) return json({ symbol, openInterest: '90000', time: now() })
    if (/rades$/.test(u.pathname)) return json([])
    // Made up, also with archived candles: a slow wave, and a payment every eight hours.
    const times = (step, n = Number(u.searchParams.get('limit'))) => Array.from({ length: n }, (_, i) => Math.floor(now() / step) * step - (n - 1 - i) * step)
    if (u.pathname.endsWith('/openInterestHist')) return json(times(SPAN[u.searchParams.get('period')] * MIN).map((t) => ({ symbol, timestamp: t, sumOpenInterest: String(90000 + 800 * Math.sin(t / 2e7)) })))
    if (u.pathname.endsWith('/fundingRate')) return json(times(480 * MIN).map((t) => ({ symbol, fundingTime: t, fundingRate: String(0.0001 * Math.sin(t / 9e7)) })))
    return route.abort()
  })
  const sockets = []
  await context.routeWebSocket(/^wss:/, (ws) => {
    if (!/binance/.test(ws.url())) return
    if (/forceOrder/.test(ws.url())) {
      sockets.push(ws)
      const id = setInterval(() => ws.send(JSON.stringify({ data: { e: 'markPriceUpdate' } })), 1000)
      return ws.onClose(() => clearInterval(id))
    }
    const symbol = /ethusdt/.test(ws.url()) ? 'ETHUSDT' : 'BTCUSDT'
    const id = setInterval(() => ws.send(JSON.stringify({ data: { e: 'aggTrade', p: String(last(symbol, now())), q: '0.01', m: false, T: now() } })), 1000)
    ws.onClose(() => clearInterval(id))
  })
  /** One made-up forced order, in the form Binance sends it. */
  asked.force = (s, S, usd, away = 0) => { const p = last(s, now()) * (1 + away); for (const ws of sockets) ws.send(JSON.stringify({ stream: `${s.toLowerCase()}@forceOrder`, data: { e: 'forceOrder', o: { s, S, q: String(usd / p), p: String(p), ap: String(p), T: now() } } })) }
  return asked
}

const workspace = (page, id) => page.locator(`[data-workspace="${id}"]`)
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null)
const results = []
async function check(name, run) {
  try {
    await run()
    results.push(true)
    console.log(`ok   ${name}`)
  } catch (e) {
    results.push(false)
    console.log(`FAIL ${name}\n     ${String(e.message).split('\n').slice(0, 6).join('\n     ')}`)
  }
}
const fits = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page scrolls sideways')
const near = (a, b, by = 1.5) => Math.abs(a - b) <= by

/** A browser profile of its own, with the PRIME tab open and read. */
async function profile(browser, device, start, before) {
  const phone = device === 'iPhone'
  const context = await browser.newContext(phone ? devices['iPhone 14'] : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 })
  if (before) await context.addInitScript(before)
  const asked = await standIn(context, start)
  const errors = []
  const open = async () => {
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`http://localhost:${PORT}/`)
    return page
  }
  const ready = async (page) => {
    await workspace(page, 'prime').locator('[data-chart-pane][data-bar-count]').waitFor({ timeout: 20_000 })
    await page.waitForFunction(() => !['', 'LOADING'].includes(document.querySelector('[data-status]')?.dataset.status ?? ''), null, { timeout: 30_000 })
    await page.waitForTimeout(400)
  }
  const page = await open()
  await ready(page)
  const prime = workspace(page, 'prime')
  return { context, asked, errors, open, ready, page, prime, phone, t: (name) => `${device}: ${name}`, tf: (id) => prime.locator(`[data-tf="${id}"]`).first(), data: (k) => prime.locator('[data-chart-pane]').evaluate((e, key) => e.dataset[key] || '', k) }
}

async function run(browser, device) {
  const p = await profile(browser, device)
  const { page, prime, phone, t, errors, asked } = p
  const top = page.locator('[data-top-nav]')
  await shot(page, `${device}-1-prime`)

  await check(t('the app opens on PRIME, and the 1% strategy is gone'), async () => {
    assert.deepEqual(await top.locator('[data-place]').allInnerTexts(), ['PRIME', 'GAMA', 'Terminal'])
    assert.equal(await top.locator('[data-place="prime"]').getAttribute('aria-current'), 'page')
    assert.match(await prime.locator('[data-source]').innerText(), /Binance BTCUSDT perpetual/)
    assert.doesNotMatch(await page.locator('body').innerText(), /1% strategy|Turtle|ensemble|Trend meter|Fib/i)
    await fits(page)
  })
  await check(t('the five dots, all eight timeframes and the switch are there'), async () => {
    assert.deepEqual(await prime.locator('[data-dot]').evaluateAll((a) => a.map((e) => e.dataset.dot)), ['D', 'W', 'M', 'H4', 'H1'])
    assert.ok((await prime.locator('[data-dot]').evaluateAll((a) => a.map((e) => e.dataset.side))).every((x) => x !== ''))
    assert.deepEqual(await prime.locator('[data-tf]').evaluateAll((a) => a.map((e) => e.dataset.tf)), ['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d'])
    for (const id of ['1m', '3m', '15m', '30m', '1h', '4h', '1d', '5m']) {
      await p.tf(id).click()
      await page.waitForFunction((ms) => document.querySelector('[data-workspace="prime"] [data-chart-pane]')?.dataset.barMs === String(ms), SPAN[id] * MIN, { timeout: 10_000 })
      assert.ok(Number(await p.data('barCount')) > 100, id)
      await page.waitForTimeout(150)
      assert.match(await p.data('primeLabels'), /black box/, `${id} has no black box`)
      assert.match(await p.data('planLabels'), /(PLAN (BUY|SELL) · .+|(BUY|SELL) FROM) [\d,.]+/, `${id} shows no trade and no plan`)
      assert.match(await p.data('planLabels'), /STOP.*TARGET/, `${id} shows no stop or target`)
      assert.doesNotMatch(await prime.locator('[data-status]').innerText(), /NO SETUP/)
      // Where the dots of this chart agree, the plan goes their way.
      const dots = []
      for (const d of { '1m': ['H4', 'D'], '3m': ['H4', 'D'], '5m': ['H4', 'D'], '15m': ['D', 'W'], '30m': ['D', 'W'], '1h': ['W', 'M'], '4h': ['W', 'M'], '1d': ['M'] }[id]) dots.push(await prime.locator(`[data-dot="${d}"]`).getAttribute('data-side'))
      const planned = (await p.data('planLabels')).match(/PLAN (BUY|SELL)/)
      if (planned && dots[0] !== '0' && dots.every((d) => d === dots[0])) assert.equal(planned[1], dots[0] === '1' ? 'BUY' : 'SELL', id)
      await shot(page, `${device}-tf-${id}`)
    }
  })
  await check(t('PRIME SETUP off leaves a plain chart, on brings everything back'), async () => {
    const b = prime.locator('[data-prime-switch]')
    const look = () => prime.locator('[data-chart-pane]').screenshot()
    const was = await p.data('primeLabels')
    const before = await look()
    await b.click()
    await page.waitForTimeout(300)
    assert.equal(await p.data('primeLabels'), '')
    assert.ok(!before.equals(await look()))
    await b.click()
    await page.waitForTimeout(300)
    assert.equal(await p.data('primeLabels'), was)
  })
  await check(t('the older terminal still works, without the 1% card, and going back keeps the chart'), async () => {
    await p.tf('1h').click()
    await page.waitForTimeout(500)
    const mark = await prime.locator('[data-chart-pane]').evaluateHandle((e) => e)
    await top.locator('[data-place="old"]').click()
    const old = workspace(page, 'old')
    await old.locator('[data-chart-pane]').waitFor({ timeout: 20_000 })
    await fits(page)
    assert.doesNotMatch(await old.innerText(), /1% (strategy|test|candle)/i)
    await page.waitForTimeout(600)
    await shot(page, `${device}-7-terminal`)
    await top.locator('[data-place="prime"]').click()
    assert.equal(await p.tf('1h').getAttribute('aria-pressed'), 'true')
    assert.ok(await mark.evaluate((e) => e.isConnected))
    await p.tf('5m').click()
  })
  if (phone) for (const [id, sel] of [['setups', '[data-frames]'], ['liquidations', '[data-liq="1"]'], ['tests', '[data-tests]']]) await check(t(`the ${id} tab opens and fits`), async () => {
    await prime.locator(`[data-tab="${id}"]`).click()
    await prime.locator(sel).waitFor()
    await fits(page)
    await page.waitForTimeout(300)
    await shot(page, `${device}-5-${id}`)
  })
  else await check(t('setup, all timeframes, results and the watchlist share one screen'), async () => {
    for (const sel of ['[data-setup]', '[data-frames]', '[data-last]', '[data-tests]', '[data-market="XAU"]']) assert.ok(await prime.locator(sel).first().isVisible(), sel)
  })
  await check(t('no button sends an order'), async () => assert.equal(await prime.getByRole('button', { name: /place order|open trade|buy now|sell now/i }).count(), 0))
  await check(t('gold that cannot be loaded says so and never becomes PAXG'), async () => {
    if (phone) await prime.locator('[data-tab="chart"]').click()
    const from = asked.length
    if (phone) await prime.locator('[data-market-button]').click()
    assert.ok(await prime.locator('[data-market="XAUUSD"]').last().isDisabled())
    if (phone) await shot(page, `${device}-6-markets`)
    await prime.locator('[data-market="XAU"]').last().click()
    await prime.getByText('Another instrument is not shown in its place').first().waitFor({ timeout: 10_000 })
    assert.ok(!asked.slice(from).some((u) => u.includes('klines') && u.includes('PAXG')))
  })
  await check(t('no script errors'), async () => assert.deepEqual(errors, []))
  await p.context.close()
}

/** The GAMA tab: five strategies, each with a switch and a setup, their trades and test results, and no way to send an order. */
async function runGama(browser, device) {
  const phone = device === 'iPhone'
  const context = await browser.newContext(phone ? devices['iPhone 14'] : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 })
  const asked = await standIn(context)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`http://localhost:${PORT}/`)
  const gama = workspace(page, 'gama')
  const top = page.locator('[data-top-nav]')
  const t = (name) => `${device}: ${name}`
  const tab = async (id) => { if (phone) await gama.locator(`[data-tab="${id}"]`).click() }

  await check(t('the top bar has three tabs that fit on one line'), async () => {
    assert.deepEqual(await top.locator('[data-place]').allInnerTexts(), ['PRIME', 'GAMA', 'Terminal'])
    assert.ok(await top.locator('[data-place]').evaluateAll((all) => all.every((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().height >= 43)))
    await fits(page)
  })
  const IDS = ['keltner', 'rsi2', 'halving', 'scalp', 'dca']
  const SHORT = { keltner: 'KELTNER', rsi2: 'RSI(2)', halving: 'HALVING', scalp: 'SCALP', dca: 'DCA' }
  const pane = gama.locator('[data-chart-pane]')
  const word = (id) => gama.locator(`[data-gama-card="${id}"] [data-gama-word]`)
  const cards = () => gama.locator('[data-gama-card]').evaluateAll((all) => all.map((e) => e.dataset.gamaCard))
  const labels = async () => { await page.waitForTimeout(900); return pane.evaluate((e) => e.dataset.planLabels || '') }
  const loaded = () => page.waitForFunction(() => { const all = [...document.querySelectorAll('[data-gama-word]')].map((e) => e.dataset.gamaWord); return all.length > 0 && !all.includes('…') && !all.includes('NO DATA') }, null, { timeout: 30_000 })
  /** Which strategies have something to draw. */
  const drawn = async (ids) => { const out = []; for (const id of ids) if (/PLAN|RUNNING/.test(await word(id).innerText())) out.push(id); return out }
  await check(t('GAMA shows the setups of all five strategies, and draws each of them on the chart'), async () => {
    await top.locator('[data-place="gama"]').click()
    await pane.waitFor({ timeout: 20_000 })
    await loaded()
    assert.deepEqual(await cards(), IDS)
    for (const id of IDS) {
      assert.match(await word(id).innerText(), /^(PLAN (BUY|SELL)|(BUY|SELL) (DEAL )?RUNNING|WAITING)$/)
      assert.match(await gama.locator(`[data-gama-card="${id}"] [data-gama-size]`).innerText(), /leverage|practice/)
    }
    const said = await labels()
    const want = await drawn(IDS)
    assert.ok(want.length >= 3, want.join())
    for (const id of want) assert.ok(said.includes(`${SHORT[id]}: `), `${id} is missing in ${said}`)
    for (const tf of ['5m', '1h', '1d']) assert.ok(asked.some((u) => u.includes('klines') && u.includes(`interval=${tf}`)), tf)
    await fits(page)
  })
  await page.waitForTimeout(1200)
  await shot(page, `${device}-gama-1`)
  if (phone) {
    await page.evaluate(() => document.querySelector('[data-gama-setups]').scrollIntoView({ block: 'start' }))
    await page.evaluate(() => window.scrollBy(0, -130))
    await page.waitForTimeout(200)
    await shot(page, `${device}-gama-2`)
  }
  await check(t('all eight timeframes draw all setups'), async () => {
    await page.evaluate(() => window.scrollTo(0, 0))
    assert.deepEqual(await gama.locator('[data-tf]').allInnerTexts(), ['1m', '3m', '5m', '15m', '30m', '1H', '4H', '1D'])
    for (const tf of ['1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d']) {
      await gama.locator(`[data-tf="${tf}"]`).click()
      assert.equal(await gama.locator('[data-tf][aria-pressed="true"]').getAttribute('data-tf'), tf)
      await pane.waitFor({ timeout: 20_000 })
      const said = await labels()
      for (const id of await drawn(IDS)) assert.ok(said.includes(`${SHORT[id]}: `), `${tf}: ${id} is missing in ${said}`)
      if (phone) await shot(page, `${device}-gama-tf-${tf}`)
    }
  })
  await check(t('a strategy can be shown in full, and every one has a switch that is remembered'), async () => {
    for (const id of await drawn(IDS)) {
      await gama.locator(`[data-gama-show="${id}"]`).click()
      assert.equal(await gama.locator(`[data-gama-show="${id}"]`).getAttribute('aria-pressed'), 'true')
      await pane.waitFor({ timeout: 20_000 })
      const said = await labels()
      assert.ok(said.startsWith(`${SHORT[id]}: `), said)
      if (id === 'scalp') assert.match(said, /STOP[\s\S]*TARGET/)
      if (phone) await shot(page, `${device}-gama-full-${id}`)
    }
    const all = gama.locator('[data-gama-switch]')
    assert.equal(await all.count(), 5)
    for (const id of ['scalp', 'dca']) await gama.locator(`[data-gama-switch="${id}"]`).click()
    assert.deepEqual(await cards(), ['keltner', 'rsi2', 'halving'])
    assert.doesNotMatch(await labels(), /SCALP|DCA/)
    await shot(page, `${device}-gama-three`)
    await page.reload()
    await loaded()
    assert.deepEqual(await cards(), ['keltner', 'rsi2', 'halving'])
    for (const id of ['keltner', 'rsi2', 'halving']) await gama.locator(`[data-gama-switch="${id}"]`).click()
    assert.deepEqual(await cards(), [])
    assert.match(await gama.locator('[data-gama-setups]').innerText(), /All strategies are off/)
    await fits(page)
    for (const id of IDS) await gama.locator(`[data-gama-switch="${id}"]`).click()
    assert.deepEqual(await cards(), IDS)
  })
  await check(t('GAMA lists its trades and its test results, and has no order button'), async () => {
    await tab('trades')
    await gama.locator('[data-gama-trades]').waitFor()
    await fits(page)
    await shot(page, `${device}-gama-3`)
    await tab('tests')
    assert.match(await gama.locator('[data-gama-result="scalp"]').innerText(), /LOSES MONEY[\s\S]*80% won[\s\S]*Lost money in all 7 years/)
    assert.match(await gama.locator('[data-gama-result="dca"]').innerText(), /fell 74%/)
    await fits(page)
    await shot(page, `${device}-gama-4`)
    assert.equal(await gama.getByRole('button', { name: /^(open|buy|sell|place|long|short)/i }).count(), 0)
    await tab('chart')
  })
  await check(t('GAMA is there again after a reload, and the other tabs still open'), async () => {
    await page.reload()
    await loaded()
    for (const id of ['prime', 'old', 'gama']) {
      await top.locator(`[data-place="${id}"]`).click()
      await workspace(page, id).locator('[data-chart-pane]').waitFor({ timeout: 20_000 })
    }
    assert.equal(await workspace(page, 'prime').isVisible(), false)
  })
  await check(t('no script errors in GAMA'), async () => assert.deepEqual(errors, []))
  await context.close()
}

/** Separate switches and the saved layout. */
async function runLayout(browser, device) {
  const p = await profile(browser, device, NOW, () => { localStorage.setItem('jimmy.prime.v1', '{"old":"journal"}'); localStorage.setItem('jimmy.layout.prime', '{"version":1,"market":"ETH"}') })
  const { prime, phone, t, errors, context } = p
  let page = p.page
  const at = (id) => workspace(page, 'prime').locator(id)
  const open = async (id) => { const b = at(`button[data-sheet="${id}"]`); if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click() }
  const close = async () => { for (const b of await at('button[data-sheet][aria-expanded="true"]').all()) await b.click() }
  const button = (id) => at(`[data-indicator-sheet] [data-indicator="${id}"]`)
  const states = () => at('[data-indicator-sheet] [data-indicator]').evaluateAll((all) => Object.fromEntries(all.map((e) => [e.dataset.indicator, e.getAttribute('aria-pressed') === 'true'])))
  const data = (k) => at('[data-chart-pane]').evaluate((e, key) => e.dataset[key] || '', k)
  const range = async () => { const [from, to] = (await data('logicalRange')).split(':').map(Number); return { bars: to - from, right: to - Number(await data('barCount')) + 1 } }
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('jimmy.layout.box')))

  await check(t('what older versions saved on the device is left untouched'), async () => {
    assert.deepEqual(await page.evaluate(() => [localStorage.getItem('jimmy.prime.v1'), localStorage.getItem('jimmy.layout.prime')]), ['{"old":"journal"}', '{"version":1,"market":"ETH"}'])
    assert.equal((await stored()).market, 'BTC')
  })
  await check(t('each of the 14 indicators switches alone, and the setup never changes'), async () => {
    await open('indicators')
    const first = await states()
    assert.equal(Object.keys(first).length, 14)
    const stage = await at('[data-setup]').getAttribute('data-setup')
    for (const id of Object.keys(first)) {
      await button(id).click()
      assert.deepEqual(await states(), { ...first, [id]: !first[id] }, id)
      assert.equal(await at('[data-setup]').getAttribute('data-setup'), stage)
      await button(id).click()
    }
    assert.deepEqual(await states(), first)
  })
  await check(t('the averages, the boxes and the day levels each change the picture'), async () => {
    await open('indicators')
    for (const id of ['ema9', 'ema21', 'box', 'past', 'pdh', 'core']) {
      const look = async () => { await page.waitForTimeout(200); return at('[data-chart-pane]').screenshot() }
      const before = await look()
      await button(id).click()
      const after = await look()
      await button(id).click()
      assert.ok(!before.equals(after), `${id} changes nothing`)
    }
  })
  await check(t('panels, zoom, timeframe and switches are there again after a reload'), async () => {
    await p.tf('15m').click()
    await page.waitForTimeout(700)
    await open('indicators')
    for (const id of ['rsi', 'volume', 'pdh']) await button(id).click()
    await close()
    await at('[aria-label="Zoom in"]').click()
    await at('[aria-label="Zoom in"]').click()
    await page.waitForTimeout(600)
    const was = await range()
    await page.reload()
    await p.ready(page)
    assert.equal(await at('[data-tf="15m"]').getAttribute('aria-pressed'), 'true')
    const now = await range()
    assert.ok(near(was.bars, now.bars) && near(was.right, now.right), JSON.stringify([was, now]))
    assert.match(await data('panes'), /volume:\d+,rsi:\d+/)
    assert.doesNotMatch(await data('primeLabels'), /PDH/)
    await shot(page, `${device}-8-panels`)
    assert.ok(!/"(time|price|last|entry)"/.test(JSON.stringify(await stored())))
  })
  await check(t('a market keeps its own layout when another one is opened'), async () => {
    const pick = async (id) => { if (phone) await at('[data-market-button]').click(); await at(`[data-market="${id}"]`).last().click(); await p.ready(page) }
    await pick('ETH')
    await at('[data-tf="1h"]').click()
    await page.waitForTimeout(600)
    assert.match(await at('[data-source]').innerText(), /ETHUSDT perpetual/)
    await pick('BTC')
    assert.equal(await at('[data-tf="15m"]').getAttribute('aria-pressed'), 'true')
  })
  await check(t('a layout can be saved, loaded and deleted after a question'), async () => {
    await open('layout')
    await at('[data-layout-name]').fill('Mine')
    await at('[data-layout-sheet] button:text-is("Save")').click()
    await at('[data-tf="4h"]').click()
    await at('[data-preset="Mine"] [data-load]').click()
    await page.waitForTimeout(500)
    assert.equal(await at('[data-tf="15m"]').getAttribute('aria-pressed'), 'true')
    await fits(page)
    await at('[aria-label="Delete Mine"]').click()
    await at('[data-confirm-delete]').click()
    assert.equal(await at('[data-preset]').count(), 0)
  })
  await check(t('no script errors while changing layouts'), async () => assert.deepEqual(errors, []))
  await context.close()
}

/** Follows the setups through real archived candles: planned, tapped, active, closed. */
async function runSetups(browser, device) {
  const signals = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'research', 'blackbox', 'fixture.json'), 'utf8')).signals
  const begin = `localStorage.setItem('jimmy.layout.box', JSON.stringify({ version: 1, market: 'ETH', tab: 'chart', prime: true, charts: {}, presets: [] })); localStorage.setItem('jimmy.prime.alerts', '1'); window.sent = []; window.Notification = class { static permission = 'granted'; constructor(t, o) { window.sent.push([t, o.body]) } }; if (navigator.serviceWorker) navigator.serviceWorker.getRegistration = async () => undefined`
  const day = (h, m) => Date.UTC(2026, 11, 13, h, m)
  await check(`${device}: 13 December 08:04, the boxes, averages and dots are those of the livestream picture`, async () => {
    const p = await profile(browser, device, day(8, 4) + 30_000, begin)
    await shot(p.page, `${device}-9-livestream`)
    assert.match(await p.prime.locator('[data-box-line]').innerText(), /1489\.26 to 1491\.29/)
    assert.deepEqual(await p.prime.locator('[data-dot]').evaluateAll((a) => a.map((e) => e.dataset.side)), ['1', '1', '-1', '1', '1'])
    assert.deepEqual(p.errors, [])
    await p.context.close()
  })
  const [time, side, entry, stop] = signals.at(-1)
  await check(`${device}: a setup is announced within seconds of its candle, with the prices of the test`, async () => {
    const p = await profile(browser, device, time - 8000, begin)
    assert.notEqual(await p.prime.locator('[data-status]').getAttribute('data-status'), 'ACTIVE')
    assert.equal(await p.prime.locator('[data-enter="5m"]').count(), 0)
    await shot(p.page, `${device}-10-planned`)
    await p.page.waitForFunction(() => document.querySelector('[data-status]').dataset.status === 'ACTIVE', null, { timeout: 30_000 })
    await p.page.waitForTimeout(500)
    await shot(p.page, `${device}-11-active`)
    const level = async (x) => Number((await p.prime.locator(`[data-level="${x}"]`).innerText()).split('\n').at(-1))
    assert.deepEqual([await level('Entry'), await level('Stop'), await level('Target')], [entry, stop, entry + 2 * (entry - stop)].map((x) => Number(x.toFixed(2))))
    assert.match(await p.data('planLabels'), side > 0 ? /BUY FROM/ : /SELL FROM/)
    const sent = await p.page.evaluate(() => window.sent)
    assert.equal(sent.filter(([x]) => x === `ETH 5m ${side > 0 ? 'BUY' : 'SELL'} active now, can enter (paper)`).length, 1, JSON.stringify(sent))
    const banner = p.prime.locator('[data-enter="5m"]')
    assert.match(await banner.innerText(), new RegExp(`ACTIVE NOW · CAN ENTER[\\s\\S]*${side > 0 ? 'BUY' : 'SELL'} ETH 5m at ${entry}`))
    assert.ok(await banner.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom < 260 && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 14)) }), 'the banner is not in sight')
    await fits(p.page)
    // It stays over the other pages of PRIME, and tapping it opens the chart.
    if (p.phone) {
      await p.prime.locator('[data-tab="setups"]').click()
      assert.match(await p.prime.locator('[data-frame="5m"]').innerText(), /ACTIVE · CAN ENTER/)
      await banner.locator('button').first().click()
      assert.ok(await p.prime.locator('[data-chart-pane]').isVisible())
      await p.prime.getByText('Expand', { exact: true }).click()
      assert.match(await p.prime.locator('[data-plan-status]').innerText(), /ACTIVE NOW · CAN ENTER/)
      await p.page.waitForTimeout(400)
      await shot(p.page, `${device}-14-expanded`)
    }
    assert.deepEqual(p.errors, [])
    await p.context.close()
  })
}

async function runLiq(browser, device) {
  const p = await profile(browser, device)
  const { page, prime, t, asked, errors } = p
  const openTab = () => prime.locator(p.phone ? '[data-tab="liquidations"]' : '[data-desk-tab="liquidations"]').click()
  await openTab()
  await check(t('the heatmap, the levels and the reported figures are drawn'), async () => {
    await prime.locator('canvas[data-heatmap]').waitFor({ timeout: 15_000 })
    assert.ok(Number(await prime.locator('canvas[data-heatmap]').getAttribute('data-heatmap')) >= 96)
    const text = await prime.locator('[data-liq]').innerText()
    assert.match(text, /2\.16|2\.15/)
    assert.match(text, /\$10\.03B/)
    assert.match(text, /Jimmy’s own model/)
    await fits(page)
    for (const id of ['12', '48', '168']) { await prime.locator(`[data-liq-range="${id}"]`).click(); await page.waitForTimeout(900); await prime.locator('canvas[data-heatmap]').waitFor() }
    const look = () => prime.locator('canvas[data-heatmap]').screenshot()
    const before = await look()
    await prime.locator('[data-liq-tier="10"]').click()
    await page.waitForTimeout(300)
    assert.ok(!before.equals(await look()))
    await prime.locator('[data-liq-tier="all"]').click()
    await prime.locator('[data-liq-range="24"]').click()
  })
  await check(t('a real forced order appears once, a cascade is announced, and ETH is kept apart'), async () => {
    assert.equal(await prime.locator('[data-forced]').getAttribute('data-forced'), '0')
    asked.force('BTCUSDT', 'SELL', 650_000, -0.001)
    asked.force('BTCUSDT', 'SELL', 224_000)
    asked.force('BTCUSDT', 'BUY', 12_000)
    asked.force('ETHUSDT', 'SELL', 900_000)
    await page.waitForFunction(() => document.querySelector('[data-forced]').dataset.forced === '3', null, { timeout: 5000 })
    assert.equal(await prime.locator('[data-cascade]').count(), 0)
    assert.equal(await prime.locator('[data-forced-row="long"]').count(), 2)
    asked.force('BTCUSDT', 'SELL', 140_000)
    await prime.locator('[data-cascade="3"]').waitFor({ timeout: 5000 })
    assert.match(await prime.locator('[data-cascade]').innerText(), /3 big BTC liquidations in the last 15 minutes, \$1\.01M/)
    await page.waitForTimeout(1200)
    await shot(page, `${device}-12-liquidations`)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${device}-13-liquidations-full.png`, fullPage: true })
  })
  await check(t('seen liquidations are still there after a reload'), async () => {
    await page.reload()
    await prime.locator('[data-forced="4"]').waitFor({ timeout: 15_000 })
  })
  await check(t('no script errors on the liquidations page'), async () => assert.deepEqual(errors, []))
  await p.context.close()
}

;(async () => {
  const dist = path.join(__dirname, '..', 'dist')
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }
  const server = http.createServer((req, res) => {
    const file = path.join(dist, path.normalize(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'))
    if (!file.startsWith(dist) || !fs.existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' })
    fs.createReadStream(file).pipe(res)
  })
  await new Promise((ok, no) => server.once('error', no).listen(PORT, 'localhost', ok))
  const browser = await chromium.launch()
  try {
    const only = process.env.ONLY
    if (only === 'setups' && !process.env.PRIME_DATA) throw new Error('ONLY=setups needs PRIME_DATA')
    const parts = { main: run, gama: runGama, layout: runLayout, liq: runLiq, ...(process.env.PRIME_DATA ? { setups: runSetups } : {}) }
    await Promise.all(['iPhone', 'Desktop'].flatMap((d) => Object.entries(parts).filter(([k]) => !only || only === k).map(([, fn]) => fn(browser, d))))
  } finally {
    await browser.close()
    server.close()
  }
  console.log(`${results.filter(Boolean).length} of ${results.length} passed`)
  process.exitCode = results.every(Boolean) ? 0 : 1
})()
