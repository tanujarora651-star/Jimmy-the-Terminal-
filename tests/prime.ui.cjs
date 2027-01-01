/**
 * Browser test of the three workspaces on an iPhone-size and a desktop screen.
 *     npm run build && npm run test:ui
 * The exchange is replaced by a local stand-in, so the result does not depend on the network. By default its prices are
 * made up. With PRIME_DATA=<folder from research/prime/download.ts> it plays back real archived candles instead.
 * SHOTS=<folder> saves screenshots. Needs Playwright with Chromium.
 */
const { chromium, devices } = require('playwright')
const http = require('node:http')
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')

const MIN = 60_000
const PORT = Number(process.env.PORT || 4179)
const NOW = process.env.PRIME_NOW ? Date.parse(process.env.PRIME_NOW) : Date.UTC(2026, 11, 31, 20, 7)
const SPAN = { '1m': 1, '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440 }
const SHOTS = process.env.SHOTS
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })

/** 1-minute rows: time, open, high, low, close, volume, bought volume. */
function minutes() {
  if (process.env.PRIME_DATA) {
    const b = fs.readFileSync(`${process.env.PRIME_DATA}/BTC_PERP.f64`)
    return new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
  }
  const n = 210 * 1440
  const v = new Float64Array(n * 7)
  let s = 11
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  let p = 90_000
  for (let i = 0, t = NOW - (NOW % 86_400_000) + 86_400_000 - n * MIN; i < n; i++, t += MIN) {
    const o = p
    p *= 1 + (rnd() - 0.5) * (i % 211 === 0 ? 0.012 : 0.0016)
    v.set([t, o, Math.max(o, p) * (1 + rnd() * 0.0002), Math.min(o, p) * (1 - rnd() * 0.0002), p, 1 + rnd() * 20, rnd() * 10], i * 7)
  }
  return v
}
const V = minutes()
const first = V[0]
const index = (t) => { let lo = 0, hi = V.length / 7; while (lo < hi) { const m = (lo + hi) >> 1; if (V[m * 7] < t) lo = m + 1; else hi = m } return lo }

function klines(q, now) {
  const step = SPAN[q.get('interval')] * MIN
  const limit = Math.min(1500, Number(q.get('limit') || 500))
  const end = Math.min(now, Number(q.get('endTime') || Infinity))
  const from = Math.max(first, q.get('startTime') ? Math.ceil(Number(q.get('startTime')) / step) * step : Math.floor(end / step) * step - (limit - 1) * step)
  const out = []
  for (let t = Math.ceil(from / step) * step; t <= end && out.length < limit; t += step) {
    let row = null
    for (let i = index(t); i * 7 < V.length && V[i * 7] < Math.min(t + step, now); i++) {
      const o = i * 7
      if (!row) row = [t, V[o + 1], V[o + 2], V[o + 3], V[o + 4], 0, t + step - 1, 0, 0, 0]
      row[2] = Math.max(row[2], V[o + 2]); row[3] = Math.min(row[3], V[o + 3]); row[4] = V[o + 4]; row[5] += V[o + 5]; row[9] += V[o + 6]
    }
    if (row) out.push(row.map((x, k) => (k === 0 || k === 6 || k === 8 ? x : String(x))))
  }
  return out
}
const last = (now) => V[(index(now) - 1) * 7 + 4]

async function standIn(context) {
  const asked = []
  const t0 = Date.now()
  const now = () => NOW + (Date.now() - t0)
  await context.clock.install({ time: NOW })
  await context.route((u) => u.hostname !== 'localhost', (route) => {
    const u = new URL(route.request().url())
    asked.push(u.href)
    const symbol = u.searchParams.get('symbol') || ''
    const json = (body) => route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } })
    if (!/binance/.test(u.hostname) || (symbol && symbol !== 'BTCUSDT')) return route.abort()
    const p = last(now())
    if (u.pathname.endsWith('/klines')) return json(klines(u.searchParams, now()))
    if (u.pathname.endsWith('/depth')) return json({ bids: [[p - 1, 3], [p - 40, 22], [p - 90, 7]].map((x) => x.map(String)), asks: [[p + 1, 2], [p + 35, 18], [p + 80, 9]].map((x) => x.map(String)) })
    if (u.pathname.endsWith('/ticker/24hr')) return json({ symbol, lastPrice: String(p), priceChangePercent: '0.42' })
    if (u.pathname.endsWith('/premiumIndex')) return json({ symbol, lastFundingRate: '0.0001', markPrice: String(p) })
    if (u.pathname.endsWith('/openInterest')) return json({ symbol, openInterest: '90000', time: now() })
    if (/rades$/.test(u.pathname)) return json([])
    return route.abort()
  })
  await context.routeWebSocket(/^wss:/, (ws) => {
    if (!/binance/.test(ws.url())) return
    const id = setInterval(() => ws.send(JSON.stringify({ data: { e: 'aggTrade', p: String(last(now())), q: '0.01', m: false, T: now() } })), 1000)
    ws.onClose(() => clearInterval(id))
  })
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
const style = (loc) => loc.evaluate((e) => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return { bg: s.backgroundColor, color: s.color, font: s.fontFamily, size: s.fontSize, radius: s.borderRadius, height: Math.round(r.height) } })

async function run(browser, device) {
  const phone = device === 'iPhone'
  const context = await browser.newContext(phone ? devices['iPhone 14'] : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 })
  const asked = await standIn(context)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`http://localhost:${PORT}/`)
  const one = workspace(page, 'one')
  const prime = workspace(page, 'prime')
  const top = page.locator('[data-top-nav]')
  const t = (name) => `${device}: ${name}`

  await check(t('the app opens on the 1% strategy with a PRIME tab at the top'), async () => {
    await one.locator('[data-chart-pane]').waitFor({ timeout: 20_000 })
    const tab = top.locator('[data-place="prime"]')
    assert.equal((await tab.innerText()).trim(), 'PRIME')
    const box = await tab.boundingBox()
    assert.ok(box.y < 60 && box.height >= 44)
    assert.equal(await top.locator('[data-place="one"]').getAttribute('aria-current'), 'page')
    assert.equal(await prime.count(), 0)
    await fits(page)
  })
  await page.waitForTimeout(1500)
  await shot(page, `${device}-1-home`)

  // Something to lose: another timeframe, and a scrolled page.
  await one.locator('[data-tf="1h"]').first().click()
  await page.evaluate(() => window.scrollTo(0, 220))
  await page.waitForTimeout(300)
  const kept = await page.evaluate(() => window.scrollY)
  const mark = await one.locator('[data-chart-pane]').evaluateHandle((e) => e)

  await check(t('PRIME opens its own workspace and shows a decision'), async () => {
    await top.locator('[data-place="prime"]').click()
    await prime.locator('[data-chart-pane]').waitFor({ timeout: 20_000 })
    await page.waitForFunction(() => { const e = document.querySelector('[data-prime-call]'); return e && !e.textContent.includes('LOADING') }, null, { timeout: 30_000 })
    assert.equal(await prime.locator('[data-prime-call]').getAttribute('data-word'), 'NO TRADE')
    assert.match(await prime.locator('[data-source]').innerText(), /Binance BTCUSDT perpetual/)
    assert.equal(await one.isVisible(), false)
    await fits(page)
  })
  await page.waitForTimeout(1200)
  await shot(page, `${device}-2-prime`)
  if (phone) {
    await prime.locator('[data-prime-call]').scrollIntoViewIfNeeded()
    await page.evaluate(() => document.querySelector('[data-prime-call]').scrollIntoView({ block: 'center' }))
    await shot(page, `${device}-3-prime-plan`)
  } else if (SHOTS) await page.screenshot({ path: `${SHOTS}/${device}-3-prime-full.png`, fullPage: true })

  await check(t('going back keeps the timeframe, the scroll position and the same chart'), async () => {
    await top.locator('[data-place="one"]').click()
    await page.waitForTimeout(300)
    assert.match(await one.locator('[data-tf="1h"]').first().getAttribute('class'), /ring-1/)
    assert.ok(Math.abs((await page.evaluate(() => window.scrollY)) - kept) < 3)
    assert.ok(await mark.evaluate((e) => e.isConnected && e === document.querySelector('[data-workspace="one"] [data-chart-pane]')))
    assert.equal(await prime.isVisible(), false)
  })

  await check(t('PRIME keeps its own choices too'), async () => {
    await top.locator('[data-place="prime"]').click()
    await prime.locator('[data-trigger="early"]').click()
    await prime.locator('[data-tf="4h"]').first().click()
    await top.locator('[data-place="one"]').click()
    await top.locator('[data-place="prime"]').click()
    assert.equal(await prime.locator('[data-trigger="early"]').getAttribute('aria-pressed'), 'true')
    assert.equal(await prime.locator('[data-tf="4h"]').first().getAttribute('aria-pressed'), 'true')
    await prime.locator('[data-tf="15m"]').first().click()
    await prime.locator('[data-trigger="safe"]').click()
  })

  await check(t('a replay stops the clock, is labelled, and writes nothing'), async () => {
    const saved = () => page.evaluate(() => localStorage.getItem('jimmy.prime.v1'))
    const before = await saved()
    const back = prime.locator('[data-replay-step="-900000"]')
    for (let i = 0; i < 3; i++) await back.click()
    await page.waitForFunction(() => document.querySelector('[data-workspace="prime"] header')?.textContent.includes('REPLAY'))
    await page.waitForTimeout(800)
    assert.equal(await saved(), before)
    await shot(page, `${device}-4-replay`)
    await prime.locator('[data-replay-live]').click()
    assert.ok(!(await prime.locator('header').innerText()).includes('REPLAY'))
  })

  if (phone) {
    await check(t('PRIME has the same bars and buttons as the 1% strategy'), async () => {
      const pair = async (sel) => {
        await top.locator('[data-place="one"]').click()
        const a = await style(one.locator(sel).first())
        await top.locator('[data-place="prime"]').click()
        return [a, await style(prime.locator(sel).first())]
      }
      for (const sel of ['[data-bottom-nav]', '[data-tab]', 'header']) {
        const [a, b] = await pair(sel)
        assert.deepEqual({ ...b, height: 0 }, { ...a, height: 0 }, sel)
        assert.ok(Math.abs(a.height - b.height) <= 4, `${sel} is ${a.height} and ${b.height} high`)
      }
    })
    for (const [id, sel] of [['plans', '[data-plans]'], ['risk', '[data-prime-risk]'], ['journal', '[data-prime-journal]'], ['tests', '[data-prime-results]']]) await check(t(`the ${id} tab opens and fits`), async () => {
      await prime.locator(`[data-tab="${id}"]`).click()
      await prime.locator(sel).waitFor()
      await fits(page)
      await page.waitForTimeout(150)
      await shot(page, `${device}-5-${id}`)
    })
    await check(t('no button sends an order, and the checklist says No for an unproven rule'), async () => {
      await prime.locator('[data-tab="risk"]').click()
      assert.match(await prime.locator('[data-checklist]').innerText(), /No\s+The rule passed its tests/)
      assert.equal(await prime.getByRole('button', { name: /open|buy|sell|place/i }).count(), 0)
    })
    await prime.locator('[data-tab="chart"]').click()
  } else await check(t('chart, plans, risk, journal and results are all on one screen'), async () => {
    for (const sel of ['[data-plans]', '[data-prime-risk]', '[data-checklist]', '[data-prime-journal]', '[data-prime-results]', '[data-liquidity]']) assert.ok(await prime.locator(sel).isVisible(), sel)
  })

  await check(t('gold that cannot be loaded says so and never becomes PAXG'), async () => {
    const from = asked.length
    if (phone) await prime.locator('[data-market-button]').click()
    assert.ok(await prime.locator('[data-market="XAUUSD"]').last().isDisabled())
    if (phone) await shot(page, `${device}-6-markets`)
    await prime.locator('[data-market="XAU"]').last().click()
    await prime.getByText('Another instrument is not shown in its place').waitFor({ timeout: 10_000 })
    assert.ok(!asked.slice(from).some((u) => u.includes('klines') && u.includes('PAXG')))
    assert.equal(await prime.locator('[data-prime-call]').getAttribute('data-paper'), 'NO TRADE')
  })

  await check(t('the older terminal still works'), async () => {
    await top.locator('[data-place="old"]').click()
    await workspace(page, 'old').locator('[data-chart-pane]').waitFor({ timeout: 20_000 })
    await fits(page)
    await page.waitForTimeout(600)
    await shot(page, `${device}-7-terminal`)
  })
  await check(t('no script errors'), async () => assert.deepEqual(errors, []))
  await context.close()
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
    await Promise.all(['iPhone', 'Desktop'].map((d) => run(browser, d)))
  } finally {
    await browser.close()
    server.close()
  }
  console.log(`${results.filter(Boolean).length} of ${results.length} passed`)
  process.exitCode = results.every(Boolean) ? 0 : 1
})()
