/** Draws the charts and tables of the report from results/.  node research/prime/report.cjs   (needs Playwright) */
const fs = require('node:fs')
const { chromium } = require('playwright')
const dir = `${__dirname}/results`
const r = JSON.parse(fs.readFileSync(`${dir}/results.json`))
const lines = JSON.parse(fs.readFileSync(`${dir}/lines.json`))
const INK = '#1b1b1b', SOFT = '#666', GRID = '#e8e8e8', BLUE = '#257de0'
const text = (x, y, s, o = {}) => `<text x="${x}" y="${y}" fill="${o.fill || SOFT}" font-size="${o.size || 12}" font-weight="${o.bold ? 600 : 400}" text-anchor="${o.at || 'start'}">${s}</text>`
const sg = (n, d = 2) => (n == null ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(d)}`)
const wrap = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Inter, Helvetica, Arial, sans-serif"><rect width="${w}" height="${h}" fill="#fff"/>${body}</svg>`

function ranges() {
  const rows = [...r.rules.map((x) => [x.id, x.markets.BTC_PERP]), ...Object.entries(r.baselines.BTC_PERP)]
  const names = { 'v0-touch': 'v0, old touch entry', 'v1-box-touch': 'new box, entered on touch', 'breakout-now': 'breakout, bought at once' }
  const W = 900, L = 200, R = 790, top = 74, step = 21, lo = -0.8, hi = 0.8
  const x = (v) => L + ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (R - L)
  const H = top + rows.length * step + 46
  let s = text(20, 28, 'No rule has a 95% range that is wholly above zero', { size: 17, bold: true, fill: INK }) + text(20, 48, 'Average result per trade in R, after costs. BTC perpetual, 2023 to 2026. Arrow: the range goes on.')
  for (let v = lo; v <= hi + 0.01; v += 0.4) s += `<line x1="${x(v)}" x2="${x(v)}" y1="${top - 8}" y2="${H - 36}" stroke="${Math.abs(v) < 0.01 ? '#888' : GRID}"/>` + text(x(v), H - 18, sg(v, 1), { at: 'middle' })
  s += text(W - 20, top - 12, 'trades', { at: 'end' })
  rows.forEach(([id, m], i) => {
    const y = top + i * step + 8
    const base = names[id]
    const c = base ? '#777' : BLUE
    s += text(L - 12, y + 4, base || id, { at: 'end', fill: INK }) + text(W - 20, y + 4, m.trades.toLocaleString('en-US'), { at: 'end' })
    const b = m.range95
    if (m.trades >= 20 && b) {
      s += `<line x1="${x(b.low95)}" x2="${x(b.high95)}" y1="${y}" y2="${y}" stroke="${c}" stroke-width="2"/>`
      if (b.high95 > hi) s += `<path d="M${R} ${y}l-6 -4v8z" fill="${c}"/>`
      if (b.low95 < lo) s += `<path d="M${L} ${y}l6 -4v8z" fill="${c}"/>`
    } else s += text(x(0) + 10, y + 4, `too few trades (${sg(m.meanR)}R)`)
    if (m.trades >= 20) s += `<circle cx="${x(m.meanR)}" cy="${y}" r="5" fill="${c}" stroke="#fff" stroke-width="2"/>`
  })
  return wrap(W, H, s)
}

function curves() {
  const ids = [['v1-A-safe', 'A trend retest', '#257de0'], ['v1-B-safe', 'B breakout retest', '#f47230'], ['v1-C-safe', 'C sweep and reclaim', '#00b894'], ['v1-D-safe', 'D Black Box', '#f2a600']]
  const W = 900, H = 470, L = 60, R = 720, T = 74, B = 420
  const t0 = Date.UTC(2023, 0, 1), t1 = Date.UTC(2027, 0, 1)
  const low = Math.floor(Math.min(...ids.flatMap(([id]) => lines[id].map((p) => p[1]))) / 50) * 50
  const x = (t) => L + ((t - t0) / (t1 - t0)) * (R - L)
  const y = (v) => T + ((50 - v) / (50 - low)) * (B - T)
  let s = text(20, 28, 'The four safer v1 rules all lost over four years', { size: 17, bold: true, fill: INK }) + text(20, 48, `Added-up result in R after costs, BTC perpetual. The old touch entry lost ${Math.round(-r.baselines.BTC_PERP['v0-touch'].netR).toLocaleString('en-US')}R and does not fit here.`)
  for (let v = 50; v >= low; v -= 50) s += `<line x1="${L}" x2="${R}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 0 ? '#888' : GRID}"/>` + text(L - 8, y(v) + 4, sg(v, 0), { at: 'end' })
  for (let yr = 2023; yr < 2027; yr++) s += text(x(Date.UTC(yr, 6, 1)), B + 22, yr, { at: 'middle' })
  const ends = []
  for (const [id, name, c] of ids) {
    const p = lines[id]
    let d = `M${x(t0)} ${y(0)}`
    for (const [t, v] of p) d += `H${x(t).toFixed(1)}V${y(v).toFixed(1)}`
    s += `<path d="${d}H${R}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>`
    ends.push([y(p.at(-1)[1]), name, c, p.at(-1)[1]])
  }
  let last = -99
  for (const [at, name, c, v] of ends.sort((a, b) => a[0] - b[0])) {
    last = Math.max(at, last + 20)
    s += `<line x1="${R + 2}" x2="${R + 14}" y1="${at}" y2="${last}" stroke="${c}" stroke-width="2"/>` + text(R + 19, last + 4, `${name} ${sg(v, 0)}R`, { fill: INK })
  }
  return wrap(W, H, s)
}

function tables() {
  const out = ['# Result tables', '', 'Made by `report.cjs` from `results.json`. R is the amount at risk. All numbers are after fees, slippage and funding unless stated. Everything else, such as how trades ended and the settings chosen for each year, is in `results.json`.', '', '## Every rule, BTC perpetual, 2023 to 2026', '', '| Rule | Trades | Won | Average R | 95% range | Profit factor | Largest fall, R | Largest fall, account at 0.5% a trade | Average without costs | Costs x1.5 | Fill 5 min late | Beats coin flips | p, corrected |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|']
  const row = (id, m, x) => `| ${id} | ${m.trades} | ${m.winPct.toFixed(0)}% | ${sg(m.meanR, 3)} | ${m.range95 ? `${sg(m.range95.low95)} to ${sg(m.range95.high95)}` : '—'} | ${m.profitFactor == null ? '—' : m.profitFactor.toFixed(2)} | ${m.maxFallR.toFixed(0)} | ${m.maxFallPct.toFixed(0)}% | ${x ? `${sg(x.freeR, 3)} | ${sg(x.dearR, 3)} | ${sg(x.lateR, 3)} | ${x.coins ? `${x.coins.asGoodPct.toFixed(0)}%` : '—'} | ${x.holm.toFixed(2)}` : '| | | |'} |`
  for (const x of r.rules) out.push(row(x.id, x.markets.BTC_PERP, x))
  for (const [id, m] of Object.entries(r.baselines.BTC_PERP)) out.push(row(id, m))
  out.push('', '“Beats coin flips” is the share of random-direction runs at the same moments that did worse or equal. 95% was needed.', '')
  const ms = Object.keys(r.data)
  out.push('## Average R by market', '', 'Spot is buys only. XAUUSDT, XAGUSDT and CLUSDT have a year or less of history and cannot pass or fail anything.', '', `| Rule | ${ms.join(' | ')} | Five coins together, 95% range |`, `|${'---|'.repeat(ms.length + 2)}`)
  for (const x of r.rules) out.push(`| ${x.id} | ${ms.map((m) => { const q = x.markets[m]; return q?.trades ? `${sg(q.meanR)} (${q.trades})` : '—' }).join(' | ')} | ${sg(x.pooled.meanR)} (${x.pooled.range95 ? `${sg(x.pooled.range95.low95)} to ${sg(x.pooled.range95.high95)}` : '—'}) |`)
  for (const [key, title, cols] of [['years', 'by year', ['2023', '2024', '2025', '2026']], ['sessions', 'by session', ['Asia', 'London', 'New York', 'Off hours']], ['sides', 'by side', ['long', 'short']]]) {
    out.push('', `## Average R ${title}, BTC perpetual`, '', `| Rule | ${cols.join(' | ')} |`, `|${'---|'.repeat(cols.length + 1)}`)
    for (const x of r.rules) out.push(`| ${x.id} | ${cols.map((c) => { const q = x.markets.BTC_PERP[key]?.[c]; return q?.trades ? `${sg(q.meanR)} (${q.trades})` : '—' }).join(' | ')} |`)
  }
  const F = r.funnel.BTC_PERP
  const why = [...new Set(Object.values(F).flatMap((f) => Object.keys(f.discarded || {})))]
  out.push('', '## Why plans did not become trades, BTC perpetual', '', 'All years from 2020 with the default settings, so the trade counts differ from the tables above.', '', `| Rule | Ideas | ${why.join(' | ')} | Already in a trade | Price ran away | Trades |`, `|${'---|'.repeat(why.length + 5)}`)
  for (const [id, f] of Object.entries(F)) out.push(`| ${id} | ${f.ideas} | ${why.map((w) => f.discarded?.[w] ?? 0).join(' | ')} | ${f.signalsWhileInTrade ?? 0} | ${f.missedFills?.PRICE_RAN ?? 0} | ${f.trades} |`)
  out.push('', '## Did a confirmation tell held zones from broken ones? BTC perpetual', '', 'A zone “held” if price then moved away from it before breaking it. Part of that move has already happened when a plan is confirmed, so these numbers flatter the confirmation. They are not a profit.', '', '| Rule | Touches | Held anyway | Held when confirmed | Held zones that were confirmed |', '|---|---|---|---|---|')
  for (const [id, t] of Object.entries(r.touches.BTC_PERP).sort()) out.push(`| ${id} | ${t.taps} | ${t.basePct.toFixed(1)}% | ${t.precisionPct.toFixed(1)}% | ${t.recallPct.toFixed(1)}% |`)
  return `${out.join('\n')}\n`
}

;(async () => {
  fs.writeFileSync(`${dir}/TABLES.md`, tables())
  const browser = await chromium.launch()
  const page = await browser.newPage({ deviceScaleFactor: 2 })
  for (const [name, svg] of [['ranges', ranges()], ['curves', curves()]]) {
    await page.setContent(`<body style="margin:0">${svg}</body>`)
    await page.locator('svg').screenshot({ path: `${dir}/${name}.png` })
  }
  await browser.close()
})()
