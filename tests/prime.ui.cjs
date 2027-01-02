/**
 * Browser test of the four workspaces on an iPhone-size and a desktop screen.
 *     npm run build && npm run test:ui
 * The exchange is replaced by a local stand-in, so the result does not depend on the network. By default its prices are
 * made up. With PRIME_DATA=<folder from research/prime/download.ts> it plays back real archived candles instead.
 * Open interest, funding, the order book and the ETH market are made up either way.
 * ONLY=gama runs the GAMA tab alone. ONLY=main runs the workspaces, ONLY=layout the indicators and saved layouts.
 * ONLY=trades runs the trade list and its alerts, which need the archived candles.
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
    // ETH is BTC divided by twenty. It is only here so that there is a second market to switch to.
    const part = symbol === 'ETHUSDT' ? 20 : 1
    const p = last(now()) / part
    if (u.pathname.endsWith('/klines')) return json(klines(u.searchParams, now()).map((r) => r.map((x, i) => (i >= 1 && i <= 4 ? String(x / part) : x))))
    if (u.pathname.endsWith('/depth')) return json({ bids: [[p - 1, 3], [p - 40, 22], [p - 90, 7]].map((x) => x.map(String)), asks: [[p + 1, 2], [p + 35, 18], [p + 80, 9]].map((x) => x.map(String)) })
    if (u.pathname.endsWith('/ticker/24hr')) return json({ symbol, lastPrice: String(p), priceChangePercent: '0.42' })
    if (u.pathname.endsWith('/premiumIndex')) return json({ symbol, lastFundingRate: '0.0001', markPrice: String(p) })
    if (u.pathname.endsWith('/openInterest')) return json({ symbol, openInterest: '90000', time: now() })
    if (/rades$/.test(u.pathname)) return json([])
    // Made up, also with archived candles: a slow wave, and a payment every eight hours.
    const times = (step, n = Number(u.searchParams.get('limit'))) => Array.from({ length: n }, (_, i) => Math.floor(now() / step) * step - (n - 1 - i) * step)
    if (u.pathname.endsWith('/openInterestHist')) return json(times(SPAN[u.searchParams.get('period')] * MIN).map((t) => ({ symbol, timestamp: t, sumOpenInterest: String(90000 + 800 * Math.sin(t / 2e7)) })))
    if (u.pathname.endsWith('/fundingRate')) return json(times(480 * MIN).map((t) => ({ symbol, fundingTime: t, fundingRate: String(0.0001 * Math.sin(t / 9e7)) })))
    return route.abort()
  })
  await context.routeWebSocket(/^wss:/, (ws) => {
    if (!/binance/.test(ws.url())) return
    const id = setInterval(() => ws.send(JSON.stringify({ data: { e: 'aggTrade', p: String(last(now()) / (/ethusdt/.test(ws.url()) ? 20 : 1)), q: '0.01', m: false, T: now() } })), 1000)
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
  // These checks are about PRIME's own plans, which the Bitcoin chart draws only when everything is followed.
  await context.addInitScript(() => localStorage.setItem('jimmy.prime.mode', 'every'))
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
  // Notes every time the chart is replaced, so that a failure below says what took its place.
  await page.evaluate(() => {
    const w = document.querySelector('[data-workspace="one"]')
    let was = w.querySelector('[data-chart-pane]')
    window.swaps = []
    new MutationObserver(() => {
      const e = w.querySelector('[data-chart-pane]')
      if (e !== was) window.swaps.push(e ? 'new chart' : `no chart: ${w.querySelector('[data-error-boundary]')?.textContent ?? 'loading'}`)
      was = e
    }).observe(w, { childList: true, subtree: true })
  })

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
  }

  await check(t('going back keeps the timeframe, the scroll position and the same chart'), async () => {
    await top.locator('[data-place="one"]').click()
    await page.waitForTimeout(300)
    assert.match(await one.locator('[data-tf="1h"]').first().getAttribute('class'), /ring-1/)
    assert.ok(Math.abs((await page.evaluate(() => window.scrollY)) - kept) < 3)
    assert.ok(await mark.evaluate((e) => e.isConnected && e === document.querySelector('[data-workspace="one"] [data-chart-pane]')), `replaced: ${await page.evaluate(() => window.swaps.join(', '))}`)
    assert.equal(await prime.isVisible(), false)
  })

  await check(t('PRIME keeps its own choices too'), async () => {
    await top.locator('[data-place="prime"]').click()
    await prime.locator('[data-method-pick="fib"]').click()
    await prime.locator('[data-trigger="early"]').click()
    await prime.locator('[data-tf="4h"]').first().click()
    await top.locator('[data-place="one"]').click()
    await top.locator('[data-place="prime"]').click()
    assert.equal(await prime.locator('[data-trigger="early"]').getAttribute('aria-pressed'), 'true')
    assert.equal(await prime.locator('[data-tf="4h"]').first().getAttribute('aria-pressed'), 'true')
    await prime.locator('[data-tf="15m"]').first().click()
    await prime.locator('[data-trigger="safe"]').click()
  })

  await check(t('the fib rules and the first rules each show their own plans, and the choice is kept'), async () => {
    const pick = (id) => prime.locator(`[data-method-pick="${id}"]`)
    assert.equal(await pick('fib').getAttribute('aria-pressed'), 'true')
    assert.match(await prime.locator('[data-method]').innerText(), /Not its terminal, whose logic is private/)
    const kinds = async () => (await prime.locator('[data-prime-call] > p').first().innerText())
    assert.doesNotMatch(await kinds(), /Trend retest|Breakout retest|Sweep|Black Box/)
    await pick('first').click()
    assert.doesNotMatch(await kinds(), /[Ff]ib retest/)
    assert.equal(await prime.locator('[data-prime-call]').getAttribute('data-word'), 'NO TRADE')
    await top.locator('[data-place="one"]').click()
    await top.locator('[data-place="prime"]').click()
    assert.equal(await pick('first').getAttribute('aria-pressed'), 'true')
    await pick('fib').click()
    assert.equal(await prime.locator('[data-prime-call]').getAttribute('data-word'), 'NO TRADE')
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

  // A full-page picture resizes the window for a moment, and a resize can rebuild the charts. So it waits until they have been compared.
  if (!phone && SHOTS) await page.screenshot({ path: `${SHOTS}/${device}-3-prime-full.png`, fullPage: true })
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

/** The GAMA tab: levels or an open trade, a paper account, its test results, and no way to send an order. */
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

  await check(t('the top bar has four tabs that fit on one line'), async () => {
    assert.deepEqual(await top.locator('[data-place]').allInnerTexts(), ['1% strategy', 'PRIME', 'GAMA', 'Terminal'])
    assert.ok(await top.locator('[data-place]').evaluateAll((all) => all.every((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().height >= 43)))
    await fits(page)
  })
  await check(t('GAMA shows its levels or its open trade, and its paper account'), async () => {
    await top.locator('[data-place="gama"]').click()
    await gama.locator('[data-chart-pane]').waitFor({ timeout: 20_000 })
    await gama.locator('[data-gama-word]').waitFor({ timeout: 30_000 })
    assert.match(await gama.locator('[data-gama-word]').innerText(), /^(LONG|SHORT|WAITING)$/)
    if ((await gama.locator('[data-gama-word]').innerText()) === 'WAITING') assert.match(await gama.locator('[data-gama-levels]').innerText(), /closes above [\d.]+\s+SHORT if a 5m candle closes below [\d.]+/)
    else assert.match(await gama.locator('[data-gama-card]').innerText(), /Stop, 1.5%[\s\S]*Target, 2%/)
    assert.match(await gama.locator('[data-gama-balance]').innerText(), /^\$[\d,.]+$/)
    assert.match(await gama.locator('[data-gama-warning]').innerText(), /ended under \$10/)
    assert.ok(asked.some((u) => u.includes('klines') && u.includes('interval=5m')))
    await fits(page)
  })
  await page.waitForTimeout(1200)
  await shot(page, `${device}-gama-1`)
  if (phone) {
    await page.evaluate(() => document.querySelector('[data-gama-card]').scrollIntoView({ block: 'start' }))
    await page.evaluate(() => window.scrollBy(0, -130))
    await page.waitForTimeout(200)
    await shot(page, `${device}-gama-2`)
  }
  await check(t('GAMA lists its trades and its test results, and has no order button'), async () => {
    await tab('trades')
    await gama.locator('[data-gama-trades]').waitFor()
    await fits(page)
    await shot(page, `${device}-gama-3`)
    await tab('tests')
    assert.match(await gama.locator('[data-gama-span="2026"]').innerText(), /5 of 336 reached/)
    assert.match(await gama.locator('[data-gama-span="2017 to 2025"]').innerText(), /0 of 3,258 reached/)
    await fits(page)
    await shot(page, `${device}-gama-4`)
    assert.equal(await gama.getByRole('button', { name: /open|buy|sell|place|long|short/i }).count(), 0)
    await tab('chart')
  })
  await check(t('GAMA is there again after a reload, and the other tabs still open'), async () => {
    await page.reload()
    await gama.locator('[data-gama-word]').waitFor({ timeout: 30_000 })
    for (const id of ['one', 'prime', 'old', 'gama']) {
      await top.locator(`[data-place="${id}"]`).click()
      await workspace(page, id).locator('[data-chart-pane]').waitFor({ timeout: 20_000 })
    }
    assert.equal(await workspace(page, 'one').isVisible(), false)
  })
  await check(t('no script errors in GAMA'), async () => assert.deepEqual(errors, []))
  await context.close()
}

const near = (a, b, by = 1.5) => Math.abs(a - b) <= by

/** Separate switches and the saved layout, in a browser profile of its own. */
async function runLayout(browser, device) {
  const phone = device === 'iPhone'
  const context = await browser.newContext(phone ? devices['iPhone 14'] : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 })
  // These checks are about PRIME's own plans, which the Bitcoin chart draws only when everything is followed.
  await context.addInitScript(() => localStorage.setItem('jimmy.prime.mode', 'every'))
  await standIn(context)
  let page
  let prime
  const errors = []
  const ready = async () => {
    prime = workspace(page, 'prime')
    await prime.locator('[data-chart-pane][data-bar-count]').waitFor({ timeout: 20_000 })
    await page.waitForFunction(() => { const e = document.querySelector('[data-prime-call]'); return e && !e.textContent.includes('LOADING') }, null, { timeout: 30_000 })
    await page.waitForTimeout(500)
  }
  const start = async () => {
    page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`http://localhost:${PORT}/`)
  }
  await start()
  // What the first PRIME version had saved on this device.
  await page.evaluate(() => {
    localStorage.setItem('jimmy.prime.overlays', JSON.stringify({ ema: true, fvg: true, blackbox: false }))
    localStorage.setItem('jimmy.prime.view', JSON.stringify({ market: 'BTC', tf: '1h', trigger: 'early' }))
  })
  await page.reload()
  const t = (name) => `${device}: ${name}`
  const place = (id) => page.locator(`[data-top-nav] [data-place="${id}"]`).click()
  const open = async (id) => { const b = prime.locator(`button[data-sheet="${id}"]`); if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click() }
  const close = async () => { for (const b of await prime.locator('button[data-sheet][aria-expanded="true"]').all()) await b.click() }
  const sheet = () => prime.locator('[data-indicator-sheet]')
  const button = (id) => sheet().locator(`[data-indicator="${id}"]`)
  const states = () => sheet().locator('[data-indicator]').evaluateAll((all) => Object.fromEntries(all.map((e) => [e.dataset.indicator, e.getAttribute('aria-pressed') === 'true'])))
  const pane = () => prime.locator('[data-chart-pane]')
  const data = (k) => pane().evaluate((e, key) => e.dataset[key] || '', k)
  const range = async () => { const [from, to] = (await data('logicalRange')).split(':').map(Number); return { bars: to - from, right: to - Number(await data('barCount')) + 1 } }
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('jimmy.layout.prime')))
  const decision = () => prime.locator('[data-prime-call]').evaluate((e) => [e.dataset.word, e.dataset.paper].join())
  const tf = (id) => prime.locator(`[data-tf="${id}"]`).first()
  const layout = () => prime.locator('[data-layout-sheet]')

  await check(t('settings of the first PRIME version are taken over, switch by switch'), async () => {
    await place('prime')
    await ready()
    assert.equal(await tf('1h').getAttribute('aria-pressed'), 'true')
    await prime.locator('[data-method-pick="fib"]').click()
    assert.equal(await prime.locator('[data-trigger="early"]').getAttribute('aria-pressed'), 'true')
    await open('indicators')
    const on = await states()
    assert.deepEqual([on.ema9, on.ema20, on.vwap, on.fvg, on.blackbox], [true, true, true, true, false])
    await prime.locator('[data-trigger="safe"]').click()
  })

  await check(t('each of the 21 indicators switches alone, and the decision never changes'), async () => {
    const before = await decision()
    await sheet().locator('[data-clean]').click()
    const ids = Object.keys(await states())
    assert.equal(ids.length, 21)
    const expected = Object.fromEntries(ids.map((id) => [id, false]))
    assert.deepEqual(await states(), expected)
    for (const id of ids) {
      await button(id).click()
      expected[id] = true
      assert.deepEqual(await states(), expected, `after ${id}`)
      assert.equal(await decision(), before)
    }
    await page.waitForFunction(() => document.querySelector('[data-workspace="prime"] [data-chart-pane]').dataset.panes.split(',').length === 5)
    const panes = await data('panes')
    assert.match(panes, /^volume:180,rsi:1\d\d,cvd:180,oi:1\d\d,funding:\d+$/)
    await page.waitForTimeout(400)
    await pane().scrollIntoViewIfNeeded()
    await shot(page, `${device}-8-all-on`)
    for (const id of ids) {
      await button(id).click()
      expected[id] = false
      assert.deepEqual(await states(), expected, `after ${id} off`)
      if (['volume', 'rsi', 'cvd', 'oi', 'funding'].includes(id)) assert.ok(!(await data('panes')).includes(`${id}:`))
    }
    assert.equal(await data('panes'), '')
    assert.equal(await decision(), before)
    await fits(page)
  })

  await check(t('the plan, the trade marks and the lines each change the picture, and it returns when they go'), async () => {
    const look = () => pane().evaluate((e) => [...e.querySelectorAll('canvas')].map((c) => c.toDataURL()).join())
    // The price label follows the market, so a picture is given a moment to become the expected one.
    const until = async (what, good) => { for (let i = 0; i < 12; i++) { await page.waitForTimeout(150); if (good(await look())) return } assert.fail(what) }
    // These candles end with a plan of the first rules, and without one of the fib rules.
    await prime.locator('[data-method-pick="first"]').click()
    assert.notEqual(await prime.locator('[data-prime-call]').getAttribute('data-paper'), 'NO TRADE')
    // A phone makes room on the right once, when a plan first appears.
    for (let i = 0; i < 2; i++) { await button('plan').click(); await page.waitForTimeout(300) }
    await page.mouse.move(2, 400)
    await page.waitForTimeout(400)
    for (const id of ['plan', 'trades', 'ema9', 'ema20', 'vwap']) {
      const clean = await look()
      await button(id).click()
      await until(`${id} changes nothing`, (x) => x !== clean)
      await button(id).click()
      await until(`${id} leaves something behind`, (x) => x === clean)
    }
    await prime.locator('[data-method-pick="fib"]').click()
  })

  await check(t('an indicator that has no data says why and keeps the choice'), async () => {
    await button('oi').click()
    await button('vwap').click()
    await tf('1m').click()
    await page.waitForFunction(() => document.querySelector('[data-indicator-sheet] [data-indicator="oi"]').disabled)
    assert.match(await sheet().locator('[data-reason="oi"]').innerText(), /starts at 5-minute candles/)
    assert.equal(await button('oi').getAttribute('aria-pressed'), 'false')
    await tf('1d').click()
    assert.match(await sheet().locator('[data-reason="vwap"]').innerText(), /shorter than a day/)
    await tf('15m').click()
    await page.waitForFunction(() => document.querySelector('[data-indicator-sheet] [data-indicator="oi"]').getAttribute('aria-pressed') === 'true')
    await button('oi').click()
  })

  // A layout of one's own: RSI and volume, no EMA 9, another zoom.
  for (const id of ['plan', 'ema20', 'rsi', 'volume']) await button(id).click()
  await close()
  const zoom = async (name, n) => { for (let i = 0; i < n; i++) { await prime.getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(60) } await page.waitForTimeout(450) }
  await ready()
  const usual = await range()
  await zoom('Zoom in', 2)
  const live = await range()
  let chosen
  await check(t('zoom, scroll, indicators, panels and timeframe are there again after a reload'), async () => {
    assert.ok(live.bars < usual.bars * 0.7, `${live.bars} of ${usual.bars}`)
    if (!phone) {
      const b = await pane().boundingBox()
      await page.mouse.move(b.x + 300, b.y + 150)
      await page.mouse.down()
      await page.mouse.move(b.x + 520, b.y + 150, { steps: 6 })
      await page.mouse.up()
      await page.waitForTimeout(500)
      assert.ok((await range()).right < live.right - 3)
    }
    chosen = await range()
    await open('layout')
    await layout().locator('[data-option="grid"]').click()
    await layout().locator('[data-panel-size="Large"]').click()
    await page.reload()
    await ready()
    assert.equal(await page.locator('[data-top-nav] [data-place="prime"]').getAttribute('aria-current'), 'page')
    const now = await range()
    assert.ok(near(now.bars, chosen.bars) && near(now.right, chosen.right), JSON.stringify([now, chosen]))
    assert.match(await data('panes'), /^volume:180,rsi:/)
    await open('indicators')
    assert.deepEqual(Object.entries(await states()).filter(([, v]) => v).map(([k]) => k).sort(), ['ema20', 'plan', 'rsi', 'volume', 'vwap'])
    await shot(page, `${device}-9-indicators`)
    await open('layout')
    assert.equal(await layout().locator('[data-option="grid"]').getAttribute('aria-pressed'), 'false')
    assert.equal(await layout().locator('[data-panel-size="Large"]').getAttribute('aria-pressed'), 'true')
    await close()
  })

  await check(t('what is saved holds no price, no time and no replay moment'), async () => {
    const text = JSON.stringify(await stored())
    assert.ok(!/\d{9,}|"(price|time|until|last|plan_id)"/.test(text), text)
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('jimmy.prime.overlays')).fvg), true)
  })

  await check(t('a panel border can be dragged, and the new size is kept'), async () => {
    const before = (await stored()).charts.BTC.sizes.volume
    await pane().evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 200))
    const row = await pane().evaluate((e) => { const r = [...e.querySelectorAll('tr')].filter((x) => x.getBoundingClientRect().height < 6)[0].getBoundingClientRect(); return { x: r.x + 120, y: r.y } })
    if (phone) {
      const cdp = await context.newCDPSession(page)
      const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: row.x, y }] })
      await touch('touchStart', row.y)
      for (let i = 1; i <= 6; i++) await touch('touchMove', row.y + i * 7)
      await touch('touchEnd')
    } else {
      await page.mouse.move(row.x, row.y)
      await page.mouse.down()
      await page.mouse.move(row.x, row.y + 40, { steps: 5 })
      await page.mouse.up()
    }
    await page.waitForTimeout(200)
    const after = (await stored()).charts.BTC.sizes.volume
    assert.ok(after < before - 0.03, `${before} then ${after}`)
  })

  await check(t('every timeframe and workspace switch comes back to the same view'), async () => {
    await tf('4h').click()
    await page.waitForFunction(() => document.querySelector('[data-workspace="prime"] [data-chart-pane]')?.dataset.barMs === '14400000')
    await page.waitForTimeout(400)
    assert.ok(!near((await range()).bars, chosen.bars, 3))
    await place('one')
    await place('old')
    await place('prime')
    await tf('15m').click()
    await page.waitForFunction(() => document.querySelector('[data-workspace="prime"] [data-chart-pane]')?.dataset.barMs === '900000')
    await page.waitForTimeout(400)
    const now = await range()
    assert.ok(near(now.bars, chosen.bars) && near(now.right, chosen.right), JSON.stringify([now, chosen]))
  })

  await check(t('a market keeps its own layout when another one is opened'), async () => {
    const pick = async (id) => { if (phone) await prime.locator('[data-market-button]').click(); await prime.locator(`[data-market="${id}"]`).last().click() }
    await pick('ETH')
    await prime.locator('[data-chart-pane][data-chart-sym="ETH"][data-bar-count]').waitFor({ timeout: 20_000 })
    await tf('1h').click()
    await open('indicators')
    await button('rsi').click()
    await close()
    await pick('BTC')
    await ready()
    assert.equal(await tf('15m').getAttribute('aria-pressed'), 'true')
    assert.match(await data('panes'), /rsi:/)
    const now = await range()
    assert.ok(near(now.bars, chosen.bars) && near(now.right, chosen.right), JSON.stringify([now, chosen]))
    const s = await stored()
    assert.deepEqual([s.charts.ETH.tf, s.charts.ETH.on.rsi, s.charts.BTC.on.rsi], ['1h', false, true])
  })

  await check(t('a replay has its own zoom, and a reload is live again'), async () => {
    for (let i = 0; i < 2; i++) await prime.locator('[data-replay-step="-900000"]').click()
    await page.waitForTimeout(600)
    await zoom('Zoom out', 3)
    const replay = await range()
    assert.ok(replay.bars > chosen.bars * 1.5)
    await prime.locator('[data-replay-live]').click()
    await page.waitForTimeout(600)
    assert.ok(near((await range()).bars, chosen.bars))
    await prime.locator('[data-replay-step="-900000"]').click()
    await page.waitForTimeout(600)
    assert.ok(near((await range()).bars, replay.bars, 2.5))
    await page.reload()
    await ready()
    assert.ok(!(await prime.locator('header').innerText()).includes('REPLAY'))
    assert.ok(near((await range()).bars, chosen.bars))
  })

  await check(t('a layout can be saved, changed, loaded, renamed and deleted after a question'), async () => {
    await open('layout')
    await layout().locator('[data-layout-name]').fill('My swing')
    await layout().getByRole('button', { name: 'Save', exact: true }).click()
    const row = (name) => layout().locator(`[data-preset="${name}"]`)
    await row('My swing').waitFor()
    await page.evaluate(() => document.activeElement.blur())
    await shot(page, `${device}-10-layout`)
    await layout().locator('[data-layout-name]').fill('my SWING')
    await layout().getByRole('button', { name: 'Save', exact: true }).click()
    assert.match(await layout().locator('[data-layout-note]').innerText(), /already used/)
    await layout().locator('[data-layout-name]').fill('')
    await tf('1h').click()
    await open('indicators')
    await button('rsi').click()
    await button('fvg').click()
    await open('layout')
    assert.equal(await row('My swing').locator('[data-load]').getAttribute('aria-pressed'), 'false')
    const rule = await prime.locator('[data-trigger="safe"]').getAttribute('aria-pressed')
    await row('My swing').locator('[data-load]').click()
    await ready()
    assert.equal(await row('My swing').locator('[data-load]').getAttribute('aria-pressed'), 'true')
    assert.equal(await tf('15m').getAttribute('aria-pressed'), 'true')
    assert.equal(await prime.locator('[data-trigger="safe"]').getAttribute('aria-pressed'), rule)
    const now = await range()
    assert.ok(near(now.bars, chosen.bars) && near(now.right, chosen.right), JSON.stringify([now, chosen]))
    // The same timeframe, only the zoom differs.
    await zoom('Zoom out', 3)
    await row('My swing').locator('[data-load]').click()
    await page.waitForTimeout(300)
    assert.ok(near((await range()).bars, chosen.bars))
    await layout().locator('[data-option="log"]').click()
    await row('My swing').getByRole('button', { name: /^Update/ }).click()
    assert.equal((await stored()).presets[0].chart.log, true)
    await layout().locator('[data-option="log"]').click()
    await row('My swing').getByRole('button', { name: /^Rename/ }).click()
    await layout().getByLabel('New name').fill('Day plan')
    await layout().getByRole('button', { name: 'Save name' }).click()
    await row('Day plan').waitFor()
    const [file] = await Promise.all([page.waitForEvent('download'), layout().locator('[data-export]').click()])
    const text = fs.readFileSync(await file.path(), 'utf8')
    await row('Day plan').getByRole('button', { name: /^Delete/ }).click()
    await layout().getByRole('button', { name: 'Keep' }).click()
    assert.equal((await stored()).presets.length, 1)
    await row('Day plan').getByRole('button', { name: /^Delete/ }).click()
    await layout().locator('[data-confirm-delete]').click()
    assert.equal((await stored()).presets.length, 0)
    const put = (body) => layout().locator('[data-import]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(body) })
    await put('{"app":"other"}')
    await layout().getByText('This is not a layout file').waitFor()
    await put(text)
    await row('Day plan').waitFor()
    await fits(page)
  })

  await check(t('closing the app and opening it again finds the same tab, chart and layouts'), async () => {
    await close()
    if (phone) await prime.locator('[data-tab="journal"]').click()
    await page.close()
    await start()
    prime = workspace(page, 'prime')
    if (phone) {
      await prime.locator('[data-prime-journal]').waitFor({ timeout: 20_000 })
      assert.equal(await prime.locator('[data-tab="journal"]').getAttribute('aria-pressed'), 'true')
      await prime.locator('[data-tab="chart"]').click()
    }
    await ready()
    const now = await range()
    assert.ok(near(now.bars, chosen.bars) && near(now.right, chosen.right), JSON.stringify([now, chosen]))
    await shot(page, `${device}-11-restored`)
    await open('layout')
    await layout().locator('[data-preset="Day plan"]').waitFor()
  })

  await check(t('reset asks first, then brings back the standard look and keeps the saved layouts'), async () => {
    await layout().locator('[data-reset-layout]').click()
    await layout().getByRole('button', { name: 'Keep' }).click()
    assert.equal((await stored()).charts.BTC.on.rsi, true)
    await layout().locator('[data-reset-layout]').click()
    await layout().locator('[data-confirm-reset]').click()
    await page.waitForTimeout(500)
    const s = await stored()
    assert.deepEqual([s.charts.BTC.views, s.charts.BTC.sizes, s.charts.BTC.on.rsi, s.charts.BTC.on.ema9, s.presets.length, s.charts.ETH.tf], [{}, {}, false, true, 1, '1h'])
    assert.equal(await data('panes'), '')
    assert.ok(near((await range()).bars, usual.bars, 3), JSON.stringify([await range(), usual]))
    assert.equal((await decision()).split(',')[0], 'NO TRADE')
  })
  await check(t('no script errors while changing layouts'), async () => assert.deepEqual(errors, []))
  await context.close()
}

/** Moments in the archived candles around two real signals of the fib rules: a BTC short, early at 01:00 and safer at 02:15. */
async function runTrades(browser, device) {
  const phone = device === 'iPhone'
  const t = (name) => `${device}: ${name}`
  const start = async (time, rules = 'fib') => {
    const context = await browser.newContext({ ...(phone ? devices['iPhone 14'] : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 }), serviceWorkers: 'block' })
    await standIn(context, Date.parse(time))
    await context.addInitScript(() => {
      localStorage.setItem('jimmy.place', 'prime')
      localStorage.setItem('jimmy.prime.mode', 'every')
      window.sent = []
      window.Notification = class { static permission = 'default'; static async requestPermission() { return (window.Notification.permission = 'granted') } constructor(title, o) { window.sent.push([title, o.body]) } }
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`http://localhost:${PORT}/`)
    if (rules !== 'all') await page.locator(`[data-method-pick="${rules}"]`).click()
    await page.locator('[data-trades][data-read="2"]').waitFor({ timeout: 40_000 })
    return { context, page, errors, card: page.locator('[data-trades]'), call: page.locator('[data-prime-call]') }
  }
  await Promise.all([
    check(t('open trades of every market and both triggers are listed, and say LONG or SHORT'), async () => {
      const { context, page, errors, card, call } = await start('2026-12-29T03:07:00Z')
      const rows = (await card.locator('[data-trade="open"]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' '))
      assert.equal(rows.filter((x) => /^BTC SHORT (Early|Safer) .*Entry .*Stop .*Targets .*Activated/.test(x)).length, 2, rows.join(' | '))
      await page.waitForFunction(() => document.querySelector('[data-prime-call]').dataset.paper === 'SHORT', null, { timeout: 12_000 })
      assert.equal(await call.locator('h2').innerText(), 'SHORT')
      // Shown as a trade of the paper test, while the gate for proven rules stays shut.
      assert.equal(await call.getAttribute('data-word'), 'NO TRADE')
      assert.match(await call.innerText(), /Practice only.*not a call to use real money/)
      assert.match(await card.innerText(), /Not watched: .*XAU/)
      await fits(page)
      await card.scrollIntoViewIfNeeded()
      await shot(page, `${device}-10-trades`)
      await card.locator('[data-past-trades]').click()
      assert.ok((await card.locator('[data-trade="closed"]').count()) > 3)
      await fits(page)
      if (await card.locator('[data-trade-market="ETH"]').count()) {
        await card.locator('[data-trade-market="ETH"]').first().click()
        await page.waitForFunction(() => /ETHUSDT/.test(document.querySelector('p[data-source]').textContent), null, { timeout: 10_000 })
      }
      assert.deepEqual(errors, [])
      await context.close()
    }),
    check(t('with all rules, which is the usual setting, every timeframe draws the waiting plans'), async () => {
      const { context, page, errors, card, call } = await start('2026-12-31T20:07:00Z', 'all')
      assert.equal(await page.locator('[data-method-pick="all"]').getAttribute('aria-pressed'), 'true')
      assert.match(await call.locator('h2').innerText(), /^(LONG|SHORT|WAITING TO (BUY|SELL))$/)
      const n = await card.locator('[data-trade-market="BTC"]').count()
      assert.ok(n > 0)
      await page.locator('[data-sheet="indicators"]').click()
      const plan = page.locator('[data-indicator-sheet] [data-indicator="plan"]')
      const look = () => page.locator('[data-workspace="prime"] [data-chart-pane]').evaluate((e) => [...e.querySelectorAll('canvas')].map((c) => c.toDataURL()).join())
      const labels = () => page.locator('[data-workspace="prime"] [data-chart-pane]').evaluate((e) => e.dataset.planLabels ?? '')
      for (const id of ['1m', '5m', '15m', '1h', '4h', '1d']) {
        await page.locator(`[data-workspace="prime"] [data-tf="${id}"]`).first().click()
        await page.locator('[data-workspace="prime"] [data-chart-pane]').waitFor()
        await page.waitForTimeout(700)
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.locator('[data-workspace="prime"] [data-chart-pane]').scrollIntoViewIfNeeded()
        await shot(page, `${device}-12-plans-${id}`)
        // From 4H on the open daily trade has the box, and the 15-minute plan is a line beside it.
        const daily = id === '4h' || id === '1d'
        const text = await labels()
        assert.match(text, daily ? /^BUY FROM .*EXIT if a day closes below .*15m SCALP (BUY|SELL) (OPEN from|at) [\d,]+/ : /^(PLAN )?(BUY|SELL).*STOP.*TARGET/, `levels on ${id}: ${text}`)
        const shown = await look()
        await plan.click()
        await page.waitForTimeout(400)
        assert.notEqual(await look(), shown, `no plan on ${id}`)
        await plan.click()
        await page.waitForTimeout(200)
      }
      // Zoomed out until no space is left beside the last candle, the levels are still there.
      await page.evaluate(() => {
        const s = JSON.parse(localStorage.getItem('jimmy.layout.prime'))
        Object.assign(s.charts.BTC, { tf: '5m', views: { '5m': { bars: 180, right: 0 } } })
        window.addEventListener('pagehide', () => localStorage.setItem('jimmy.layout.prime', JSON.stringify(s)))
      })
      await page.reload()
      await page.locator('[data-trades][data-read="2"]').waitFor({ timeout: 40_000 })
      await page.waitForFunction(() => /(BUY|SELL).*STOP.*TARGET/.test(document.querySelector('[data-workspace="prime"] [data-chart-pane]')?.dataset.planLabels ?? ''), null, { timeout: 8000 })
      const [from, to] = (await page.locator('[data-workspace="prime"] [data-chart-pane]').getAttribute('data-logical-range')).split(':').map(Number)
      assert.ok(to - from > 170 && to < 182, `${from} ${to}`)
      await shot(page, `${device}-13-zoomed-out`)
      // The black box has a strip of its own, and its switch takes both the strip and the drawing away.
      const strip = page.locator('[data-black-boxes]')
      assert.match(await strip.innerText(), /Black box[\s\S]*(BUY|SELL) [\d,.]+ to [\d,.]+[\s\S]*(wait for tap|15m close|confirmed|trade open|target 1)/)
      const drawn = await look()
      if (!(await page.locator('[data-indicator-sheet]').count())) await page.locator('[data-sheet="indicators"]').click()
      await page.locator('[data-indicator-sheet] [data-indicator="blackbox"]').click()
      await page.waitForTimeout(500)
      assert.equal(await strip.count(), 0)
      assert.notEqual(await look(), drawn)
      await page.locator('[data-indicator-sheet] [data-indicator="blackbox"]').click()
      // Another plan can be put on the chart.
      const other = card.locator('[data-trade-market="BTC"]').last()
      const words = (await other.innerText()).split('\n').at(-1).trim()
      await other.click()
      await page.waitForFunction((w) => document.querySelector('[data-prime-call] > p').textContent.includes(w), words, { timeout: 5000 })
      await fits(page)
      assert.deepEqual(errors, [])
      await context.close()
    }),
    check(t('a trade that activates sends one alert with its levels'), async () => {
      const { context, page, errors, card } = await start('2026-12-29T00:59:25Z')
      assert.equal(await card.locator('[data-trade="open"][data-trade-market="BTC"]').count(), 0)
      await card.locator('[data-alerts="off"]').click()
      await card.locator('[data-alerts="on"]').waitFor()
      await page.waitForFunction(() => window.sent.some(([x]) => x.startsWith('BTC SHORT activated')), null, { timeout: 75_000 })
      assert.match(await page.locator('[data-toast]').innerText(), /activated\. Entry about \d/)
      await shot(page, `${device}-11-alert`)
      await card.locator('[data-trade="open"][data-trade-market="BTC"]').first().waitFor()
      const sent = (await page.evaluate(() => window.sent)).filter(([x]) => x.startsWith('BTC SHORT activated'))
      assert.match(sent[0][1], /Entry .* stop .* targets .* not proven/)
      // Long enough for the fill, which must not be announced a second time.
      await page.waitForFunction(() => /Activated Dec 29/.test(document.querySelector('[data-trade="open"][data-trade-market="BTC"]')?.textContent ?? ''), null, { timeout: 140_000, polling: 1000 })
      assert.equal(await page.locator('[data-prime-call]').isVisible(), true)
      assert.equal(await page.evaluate(() => window.sent.filter(([x]) => x.startsWith('BTC SHORT activated')).length), 1)
      assert.deepEqual(errors, [])
      await context.close()
    }),
  ])
}

const SETUP_TIMES = [
  ['2026-09-21T08:10:00Z', 'close', /GETTING CLOSE\s+Confirms if BTC rises above 82,283 · [01]\.\d% away/],
  ['2026-09-21T12:07:00Z', 'confirmed', /CONFIRMED · LONG ACTIVE\s+From 82,283 · exit [\d,]+ · bank half [\d,]+/],
  ['2026-10-08T23:40:00Z', 'ended', /NO TRADE ACTIVE\s+LONG closed today, \+\d\.\d\dR/],
  ['2026-12-31T20:07:00Z', 'waiting', /WAITING · NO TRADE ACTIVE\s+Confirms if BTC falls below [\d,]+ · \d+\.\d% away/],
]

/** The published trend strategies on Bitcoin. They need years of daily candles, so this runs on the archived ones only. */
async function runLegends(browser, device) {
  const phone = device === 'iPhone'
  const t = (name) => `${device}: ${name}`
  const start = async (time, follow = 'one') => {
    const context = await browser.newContext({ ...(phone ? devices['iPhone 12'] : { viewport: { width: 1440, height: 900 } }), serviceWorkers: 'block' })
    await standIn(context, Date.parse(time))
    if (follow) await context.addInitScript((v) => localStorage.setItem('jimmy.prime.mode', v), follow)
    await context.addInitScript(() => {
      localStorage.setItem('jimmy.place', 'prime')
      localStorage.setItem('jimmy.prime.alerts', '1')
      window.sent = []
      window.Notification = class { static permission = 'granted'; constructor(title, o) { window.sent.push([title, o.body]) } }
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`http://localhost:${PORT}/`)
    const card = page.locator('[data-legends="ready"]')
    await card.waitFor({ timeout: 40_000 })
    return { context, page, errors, card }
  }
  await Promise.all([
    check(t('the top trader strategies show their trade or their waiting orders, and draw them on the chart'), async () => {
      const { context, page, errors, card } = await start('2026-12-15T20:07:00Z')
      const rows = card.locator('[data-legend-row]')
      // With one setup the Bitcoin chart speaks of that setup alone. A PRIME plan is drawn after a tap on it, and the button at the top goes back.
      const says = page.locator('[data-workspace="prime"] [data-plan-status]')
      assert.match(await says.innerText(), /^BTC SETUP: (CONFIRMED · )?SHORT ACTIVE · PAPER$/)
      // The short is far in profit: its exit keeps some of it.
      await page.waitForFunction(() => /^SELL FROM [\d,]+.*\|EXIT [\d,]+ · PROFIT KEPT.*\|PROFIT SIDE/.test(document.querySelector('[data-workspace="prime"] [data-chart-pane]').dataset.planLabels ?? ''), null, { timeout: 15_000 })
      const box = page.locator('[data-black-boxes]')
      await box.waitFor({ timeout: 40_000 })
      assert.match(await box.innerText(), /To look at only, failed its test/)
      assert.doesNotMatch(await box.innerText(), /trade open|confirmed|target/)
      await page.locator('[data-trades][data-read="2"] [data-trade-market="BTC"]').first().click({ timeout: 40_000 })
      await page.waitForFunction(() => document.querySelector('[data-workspace="prime"] [data-plan-status]').textContent.startsWith('PRIME PLAN: '), null, { timeout: 5000 })
      await page.locator('[data-setup-bar] button').click()
      await page.waitForFunction(() => document.querySelector('[data-workspace="prime"] [data-plan-status]').textContent.startsWith('BTC SETUP: '), null, { timeout: 5000 })
      await page.waitForTimeout(1200)
      await page.evaluate(() => window.scrollTo(0, 0))
      await shot(page, `${device}-13-calm`)
      // One setup is the usual setting, and the others are one tap away.
      assert.equal(await rows.count(), 1)
      const best = await rows.innerText()
      assert.match(best, /Best setup[\s\S]*SHORT[\s\S]*Entry [\d,]+[\s\S]*Exit if price reaches [\d,]+[\s\S]*Half was banked at \+1R[\s\S]*position is \d+\.\d% of your capital/)
      assert.match(await card.innerText(), /about 9 trades a year, 53% won/)
      await card.scrollIntoViewIfNeeded()
      await shot(page, `${device}-14-best-setup`)
      // The trend meter: count, list and word agree, and it is only a picture.
      const trend = page.locator('[data-trend]')
      const on = Number(await trend.getAttribute('data-trend-on'))
      assert.equal(await trend.getAttribute('data-trend'), on >= 20 ? 'UP' : on <= 10 ? 'DOWN' : 'MIXED')
      assert.match(await trend.innerText(), new RegExp(`BTC trend meter\\s+(UP|MIXED|DOWN)\\s+${on} of 30[\\s\\S]*not a signal to trade`))
      await trend.locator('[data-trend-list]').click()
      const lists = trend.locator('ul')
      assert.deepEqual([await lists.nth(0).locator('li').count() === Math.max(on, 1), await lists.nth(1).locator('li').count() === Math.max(30 - on, 1)], [true, true])
      await trend.scrollIntoViewIfNeeded()
      await shot(page, `${device}-19-trend`)
      await trend.locator('[data-trend-list]').click()
      await fits(page)
      await card.locator('[data-follow="four"]').click()
      assert.equal(await rows.count(), 4)
      // With all four, the bar and the chart speak of all four, and no PRIME plan comes back.
      assert.match(await page.locator('[data-setup-bar]').innerText(), /ACTIVE · \d of 4[\s\S]*All four, paper/)
      assert.match(await says.innerText(), /^ALL FOUR: .*ACTIVE · \d of 4 · PAPER$/)
      for (const text of await rows.allInnerTexts()) assert.match(text, /(LONG|SHORT)[\s\S]*ntry [\d,]+[\s\S]*Exit|WAITING[\s\S]*(BUY above [\d,]+[\s\S]*SELL below [\d,]+|Buys when|tomorrow)/)
      assert.match(await card.innerText(), /PAPER ONLY[\s\S]*Three of them lose more often than they win/)
      // Both Turtle systems were short since October and November.
      assert.equal(await card.locator('[data-legend-row^="turtle"][data-state="SHORT"]').count(), 2)
      await page.waitForFunction(() => { const e = document.querySelector('[data-prime-call]'); return e && !e.textContent.includes('LOADING') }, null, { timeout: 40_000 })
      await page.locator('[data-workspace="prime"] [data-tf="1d"]').first().click()
      await page.waitForTimeout(1500)
      const look = () => page.locator('[data-workspace="prime"] [data-chart-pane]').evaluate((e) => [...e.querySelectorAll('canvas')].map((c) => c.toDataURL()).join())
      const shown = await look()
      await shot(page, `${device}-14-legends-chart`)
      await card.locator('[data-legend-draw]').click()
      await page.waitForTimeout(500)
      assert.notEqual(await look(), shown)
      await card.locator('[data-legend-draw="off"]').click()
      await card.locator('[data-legend-past]').click()
      assert.match(await card.innerText(), /LONG [\d,]+ to [\d,]+/)
      await card.scrollIntoViewIfNeeded()
      await shot(page, `${device}-15-legends`)
      await fits(page)
      if (phone) await page.locator('[data-workspace="prime"] [data-tab="tests"]').click()
      const table = page.locator('[data-legend-results]')
      assert.equal((await table.innerText()).match(/(Passed|Failed)$/gm)?.length ?? 0, 11)
      await table.scrollIntoViewIfNeeded()
      await shot(page, `${device}-16-legend-results`)
      await fits(page)
      if (phone) { await page.locator('[data-workspace="prime"] [data-tab="chart"]').click(); await page.locator('[data-workspace="prime"] [data-market-button]').click(); await page.locator('[data-workspace="prime"] [data-market-list] [data-market="ETH"]').click() } else await page.locator('[data-workspace="prime"] header [data-market="ETH"]').click()
      await page.waitForFunction(() => !document.querySelector('[data-legends]') && !document.querySelector('[data-trend]'), null, { timeout: 5000 })
      assert.deepEqual(errors, [])
      await context.close()
    }),
    check(t('the bar at the top says when the setup waits, comes close, is confirmed and is active, on every tab and market'), async () => {
      const bar = (page) => page.locator('[data-workspace="prime"] [data-pinned] [data-setup-bar]')
      const { context, page, errors, card } = await start('2026-12-15T20:07:00Z')
      await page.waitForFunction(() => document.querySelector('[data-setup-bar]').dataset.setupBar === 'active')
      assert.match(await bar(page).innerText(), /SHORT ACTIVE since Nov 13\s+From [\d,]+ · exit [\d,]+ · half banked · \+\d\.\d\dR/)
      await fits(page)
      await shot(page, `${device}-17-active`)
      const seen = () => bar(page).evaluate((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom < innerHeight / 3 })
      await page.evaluate(() => window.scrollTo(0, 900))
      await page.waitForTimeout(300)
      assert.ok(await seen())
      if (phone) { await page.locator('[data-workspace="prime"] [data-tab="risk"]').click(); assert.ok(await seen()); await page.locator('[data-workspace="prime"] [data-tab="chart"]').click() }
      if (phone) { await page.locator('[data-workspace="prime"] [data-market-button]').click(); await page.locator('[data-workspace="prime"] [data-market-list] [data-market="ETH"]').click() } else await page.locator('[data-workspace="prime"] header [data-market="ETH"]').click()
      await page.waitForFunction(() => /ETHUSDT/.test(document.querySelector('p[data-source]').textContent), null, { timeout: 10_000 })
      await page.waitForFunction(() => document.querySelector('[data-setup-bar]').dataset.setupBar === 'active', null, { timeout: 10_000 })
      await bar(page).locator('[data-setup-details]').click()
      await card.waitFor({ timeout: 15_000 })
      assert.deepEqual(errors, [])
      await context.close()
      // The night the best setup waited while the ensemble had just bought.
      {
        const x = await start('2026-12-31T20:07:00Z', 'four')
        await x.page.waitForFunction(() => /of 4/.test(document.querySelector('[data-setup-bar]').textContent), null, { timeout: 15_000 })
        assert.match(await bar(x.page).innerText(), /LONG ACTIVE · 1 of 4\s+Ensemble LONG from [\d,]+, (first )?exit if a day closes below [\d,]+, [+−]\d+\.\d\dR/)
        assert.equal(await x.page.locator('[data-follow="four"]').getAttribute('aria-pressed'), 'true')
        // Its trade is the green and red box, without a target that the strategy does not have.
        await x.page.waitForFunction(() => /^BUY FROM [\d,]+.*\|(FIRST )?EXIT if a day closes below [\d,]+.*?(\|PROFIT SIDE · no fixed target)?(\|NEXT (BUY above|SELL below) [\d,]+.*)?$/.test(document.querySelector('[data-workspace="prime"] [data-chart-pane]').dataset.planLabels ?? ''), null, { timeout: 15_000 }).catch(async () => assert.fail(await x.page.evaluate(() => document.querySelector('[data-workspace="prime"] [data-chart-pane]').dataset.planLabels ?? 'no box')))
        await fits(x.page)
        await shot(x.page, `${device}-17-four`)
        await x.context.close()
      }
      // Without a choice the short-term trades are followed too. The next ones are written on the chart, and the card tells how they did.
      {
        const x = await start('2026-12-31T20:07:00Z', '')
        assert.equal(await x.page.locator('[data-follow="every"]').getAttribute('aria-pressed'), 'true')
        const scalps = x.page.locator('[data-scalp="LONG"], [data-scalp="WAIT"]')
        await scalps.waitFor({ timeout: 15_000 })
        assert.match(await scalps.innerText(), /PAPER ONLY[\s\S]*1-hour breakout[\s\S]*Failed its test: it lost in 2022, 2025 and 2026[\s\S]*none of these is for real money/)
        const open = (await scalps.getAttribute('data-scalp')) === 'LONG'
        assert.match(await x.page.locator('[data-scalp-line]').innerText(), open ? /^Scalp LONG [\d,]+, exit 1H close < [\d,]+, [+−]/ : /^Next scalp: BUY, 1H close > [\d,]+, (\d+\.\d% away|there now)$/)
        await x.page.waitForFunction((o) => (o ? /EXIT if 1H closes below|STOP/ : /SCALP BUY if 1H closes above|scalp if 1H closes above/).test(document.querySelector('[data-workspace="prime"] [data-chart-pane]').dataset.planLabels ?? ''), open, { timeout: 15_000 }).catch(async () => assert.fail(await x.page.evaluate(() => document.querySelector('[data-workspace="prime"] [data-chart-pane]').dataset.planLabels ?? 'no box')))
        await fits(x.page)
        await shot(x.page, `${device}-17-scalps`)
        assert.deepEqual(x.errors, [])
        await x.context.close()
      }
      // The days around two real entries, and a quiet one.
      for (const [time, state, words] of SETUP_TIMES) {
        const x = await start(time)
        await x.page.waitForFunction((s) => document.querySelector('[data-setup-bar]').dataset.setupBar === s, state, { timeout: 15_000 }).catch(async () => assert.fail(`${time}: ${await bar(x.page).innerText()}`))
        assert.match(await bar(x.page).innerText(), words)
        // A setup that waits is on the chart as a plan.
        if (state === 'waiting' || state === 'close') await x.page.waitForFunction(() => /PLAN (BUY|SELL) · if BTC (rises above|falls below) [\d,]+/.test(document.querySelector('[data-workspace="prime"] [data-chart-pane]').dataset.planLabels ?? ''), null, { timeout: 15_000 })
        await shot(x.page, `${device}-17-${state}`)
        assert.deepEqual(x.errors, [])
        await x.context.close()
      }
    }),
    check(t('the moment the setup is confirmed, the bar changes and one alert is sent'), async () => {
      const { context, page, errors } = await start('2026-09-21T08:31:20Z')
      const state = () => page.evaluate(() => document.querySelector('[data-setup-bar]').dataset.setupBar)
      assert.equal(await state(), 'close')
      await page.waitForFunction(() => document.querySelector('[data-setup-bar]').dataset.setupBar === 'confirmed', null, { timeout: 110_000, polling: 250 })
      await page.waitForFunction(() => window.sent.length > 0, null, { timeout: 5000 })
      assert.match(await page.locator('[data-toast]').innerText(), /BTC setup confirmed: LONG active/)
      await shot(page, `${device}-18-confirmed-now`)
      await page.waitForTimeout(3000)
      const sent = await page.evaluate(() => window.sent)
      assert.equal(sent.length, 1, JSON.stringify(sent))
      assert.match(sent[0].join(' '), /^BTC setup confirmed: LONG active \(paper\) .*entry 82,283, exit now at [\d,]+/)
      assert.deepEqual(errors, [])
      await context.close()
    }),
    check(t('with the best setup only, PRIME plans and the other strategies send no alert'), async () => {
      const { context, page, errors } = await start('2026-12-30T23:59:30Z')
      await page.locator('[data-trades][data-read="2"]').waitFor({ timeout: 40_000 })
      await page.waitForTimeout(95_000)
      assert.deepEqual(await page.evaluate(() => window.sent), [])
      assert.deepEqual(errors, [])
      await context.close()
    }),
    check(t('a top trader trade that opens while the app is open sends one alert'), async () => {
      const { context, page, errors } = await start('2026-12-30T23:59:30Z', 'every')
      assert.equal(await page.evaluate(() => window.sent.filter(([x]) => x.startsWith('Top trader')).length), 0)
      await page.waitForFunction(() => window.sent.some(([x]) => x.startsWith('Top trader BTC LONG')), null, { timeout: 110_000, polling: 500 })
      const sent = (await page.evaluate(() => window.sent)).filter(([x]) => x === 'Top trader BTC LONG (paper)')
      assert.equal(sent.length, 1)
      assert.match(sent[0][1], /Trend ensemble: entry [\d,]+, exit now at [\d,]+\. Paper only/)
      assert.deepEqual(errors, [])
      await context.close()
    }),
  ])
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
    const want = (part) => !only || only === part
    if (only === 'trades' && !process.env.PRIME_DATA) throw new Error('ONLY=trades needs PRIME_DATA')
    await Promise.all(['iPhone', 'Desktop'].flatMap((d) => [...(want('main') ? [run(browser, d)] : []), ...(want('gama') ? [runGama(browser, d)] : []), ...(want('layout') ? [runLayout(browser, d)] : []), ...(want('trades') && process.env.PRIME_DATA ? [runTrades(browser, d)] : []), ...(want('legends') && process.env.PRIME_DATA ? [runLegends(browser, d)] : [])]))
  } finally {
    await browser.close()
    server.close()
  }
  console.log(`${results.filter(Boolean).length} of ${results.length} passed`)
  process.exitCode = results.every(Boolean) ? 0 : 1
})()
