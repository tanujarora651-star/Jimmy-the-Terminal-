/*
 * Downloads official Binance candle archives, checks every file against Binance's own SHA-256, and packs them.
 *   node --experimental-strip-types research/prime/download.ts <data folder> [MARKET ...]
 * The bucket is the one behind data.binance.vision. Nothing is filled in: a missing minute stays missing and is listed.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

const BUCKET = 'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision'
const MINUTE = 60_000
/** Every series stops here, so a later re-run reads the same candles. */
export const END = Date.UTC(2027, 0, 1)

interface Source { path: string; symbol: string; kind: string; from: string; funding: boolean }
const um = (symbol: string, from: string): Source => ({ path: 'futures/um', symbol, kind: 'USDT-margined perpetual', from, funding: true })
const spot = (symbol: string, from: string): Source => ({ path: 'spot', symbol, kind: 'spot', from, funding: false })
export const SOURCES: Record<string, Source> = {
  BTC_PERP: um('BTCUSDT', '2020-01'), BTC_SPOT: spot('BTCUSDT', '2020-01'), ETH_PERP: um('ETHUSDT', '2020-01'),
  SOL_PERP: um('SOLUSDT', '2020-10'), BNB_PERP: um('BNBUSDT', '2020-03'), XRP_PERP: um('XRPUSDT', '2020-02'),
  XAUUSDT_PERP: um('XAUUSDT', '2025-12'), XAGUSDT_PERP: um('XAGUSDT', '2026-01'), CLUSDT_PERP: um('CLUSDT', '2026-04'),
}

async function get(url: string): Promise<Buffer | null> {
  for (let n = 0; ; n++) {
    try {
      const res = await fetch(url)
      if (res.status === 404) return null
      if (!res.ok) throw new Error(`${res.status} ${url}`)
      return Buffer.from(await res.arrayBuffer())
    } catch (err) {
      if (n >= 5) throw err
      await new Promise((r) => setTimeout(r, 1000 * 2 ** n))
    }
  }
}

/** The archives hold one deflated file each. */
function unzip(b: Buffer): string {
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  const dir = b.readUInt32LE(end + 16)
  const size = b.readUInt32LE(dir + 20)
  const at = b.readUInt32LE(dir + 42)
  const data = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28)
  const raw = b.subarray(data, data + size)
  return (b.readUInt16LE(dir + 10) === 0 ? raw : inflateRawSync(raw)).toString('latin1')
}

interface FileNote { file: string; sha256: string; rows: number }

async function verified(key: string): Promise<{ text: string; sha: string } | null> {
  const [zip, sum] = await Promise.all([get(`${BUCKET}/${key}`), get(`${BUCKET}/${key}.CHECKSUM`)])
  if (!zip) return null
  const sha = createHash('sha256').update(zip).digest('hex')
  if (!sum) throw new Error(`no checksum for ${key}`)
  if (sum.toString().trim().split(/\s+/)[0] !== sha) throw new Error(`checksum does not match for ${key}`)
  return { text: unzip(zip), sha }
}

const pad = (n: number) => String(n).padStart(2, '0')
function months(from: string): string[] {
  const out: string[] = []
  let [y, m] = from.split('-').map(Number) as [number, number]
  while (Date.UTC(y, m - 1, 1) < END) {
    out.push(`${y}-${pad(m)}`)
    if (++m > 12) { m = 1; y++ }
  }
  return out
}

async function pool<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) { const i = next++; out[i] = await work(items[i]!) }
  }))
  return out
}

/** Spot files switched to microseconds in 2025. */
const ms = (t: number) => (t > 1e14 ? Math.floor(t / 1000) : t)

async function market(dir: string, name: string) {
  const s = SOURCES[name]!
  const base = (span: string, kind: string, tail: string) => `data/${s.path}/${span}/${kind}/${s.symbol}/${tail}`
  const files: FileNote[] = []
  const missing: string[] = []
  const parts = await pool(months(s.from), 6, async (month) => {
    const key = base('monthly', 'klines', `1m/${s.symbol}-1m-${month}.zip`)
    const whole = await verified(key)
    const found = whole ? [{ key, ...whole }] : []
    if (!whole) {
      const [y, m] = month.split('-').map(Number) as [number, number]
      for (let d = 1; d <= new Date(Date.UTC(y, m, 0)).getUTCDate(); d++) {
        const day = base('daily', 'klines', `1m/${s.symbol}-1m-${month}-${pad(d)}.zip`)
        const one = await verified(day)
        if (one) found.push({ key: day, ...one })
        else missing.push(day)
      }
    }
    return found.map(({ key, text, sha }) => {
      const rows: number[] = []
      for (const line of text.split('\n')) {
        const c = line.split(',')
        if (c.length < 10 || !(Number(c[0]) > 0)) continue
        rows.push(ms(Number(c[0])), Number(c[1]), Number(c[2]), Number(c[3]), Number(c[4]), Number(c[5]), Number(c[9]))
      }
      files.push({ file: key, sha256: sha, rows: rows.length / 7 })
      return Float64Array.from(rows)
    })
  })
  const list = parts.flat().filter((p) => p.length).sort((a, b) => a[0]! - b[0]!)
  const all = new Float64Array(list.reduce((n, p) => n + p.length, 0))
  let w = 0
  let last = 0
  let duplicates = 0
  let bad = 0
  let silent = 0
  let missingMinutes = 0
  const gaps: { after: string; next: string; minutes: number }[] = []
  for (const p of list) for (let i = 0; i < p.length; i += 7) {
    const [t, o, h, l, c, v] = p.subarray(i, i + 6) as unknown as [number, number, number, number, number, number]
    if (t >= END) continue
    if (t <= last) { duplicates++; continue }
    if (!(l > 0 && h >= Math.max(o, c) && l <= Math.min(o, c)) || t % MINUTE) { bad++; continue }
    if (last && t - last !== MINUTE) {
      const minutes = (t - last) / MINUTE - 1
      missingMinutes += minutes
      gaps.push({ after: new Date(last).toISOString(), next: new Date(t).toISOString(), minutes })
    }
    if (!v) silent++
    all.set(p.subarray(i, i + 7), w)
    w += 7
    last = t
  }
  const packed = all.subarray(0, w)
  const bytes = Buffer.from(packed.buffer, 0, w * 8)
  writeFileSync(`${dir}/${name}.f64`, bytes)
  let funding: unknown = 'not applicable to spot'
  if (s.funding) {
    const rows: number[] = []
    const used: string[] = []
    const none: string[] = []
    for (const r of await pool(months(s.from), 6, async (month) => {
      const key = base('monthly', 'fundingRate', `${s.symbol}-fundingRate-${month}.zip`)
      return { key, month, got: await verified(key) }
    })) {
      if (!r.got) { none.push(r.month); continue }
      used.push(r.got.sha)
      for (const line of r.got.text.split('\n')) {
        const c = line.trim().split(',')
        if (Number(c[0]) > 0 && c.length >= 3) rows.push(Math.round(Number(c[0]) / MINUTE) * MINUTE, Number(c[2]))
      }
    }
    const f = Float64Array.from(rows)
    writeFileSync(`${dir}/${name}.funding.f64`, Buffer.from(f.buffer))
    funding = { payments: rows.length / 2, first: rows.length ? new Date(rows[0]!).toISOString() : null, last: rows.length ? new Date(rows.at(-2)!).toISOString() : null, missingMonths: none, filesVerified: used.length }
  }
  const note = {
    venue: 'Binance', instrument: s.symbol, kind: s.kind, interval: '1m', rows: w / 7,
    first: new Date(packed[0]!).toISOString(), last: new Date(last).toISOString(),
    missingMinutes, gaps, duplicates, rejectedRows: bad, minutesWithoutTrades: silent,
    missingFiles: missing, packedSha256: createHash('sha256').update(bytes).digest('hex'), funding,
    files: files.sort((a, b) => a.file.localeCompare(b.file)),
  }
  writeFileSync(`${dir}/${name}.json`, JSON.stringify(note, null, 1))
  console.log(name, note.rows, note.first, note.last, 'missing minutes', missingMinutes, 'bad', bad, 'dup', duplicates, 'files', files.length, JSON.stringify(funding))
}

if (process.argv[1]?.endsWith('download.ts')) {
  const [dir, ...only] = process.argv.slice(2)
  if (!dir) throw new Error('usage: download.ts <data folder> [MARKET ...]')
  mkdirSync(dir, { recursive: true })
  for (const name of only.length ? only : Object.keys(SOURCES)) {
    if (existsSync(`${dir}/${name}.json`)) { console.log(name, 'already there', JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8')).packedSha256); continue }
    await market(dir, name)
  }
}
