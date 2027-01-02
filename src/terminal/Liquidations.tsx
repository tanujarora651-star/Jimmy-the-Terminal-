import { useEffect, useMemo, useRef, useState } from 'react'
import type { Candle } from '../core/events'
import { FRAME_MS, type Frame } from '../core/prime/box'
import { BIG, TIERS, heatMap, sumForced, type Cluster, type Forced, type HeatMap, type Tier } from '../core/prime/liquidations'
import { when } from '../core/steps'
import { loadPositions, type Positions, type PrimeMarket, type Source } from '../venues/prime'
import { formatPrice } from '../venues/tfguard'

const shell = 'rounded-2xl border border-white/10 bg-[#0B1220] p-3'
const CANDLES = [['15m', '15m'], ['30m', '30m'], ['1h', '1H'], ['4h', '4H']] as const
const RANGES = [[12, '12H'], [24, '24H'], [48, '48H'], [168, '7D']] as const
const money = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(0)}`)
const signed = (n: number, d = 2) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(d)}%`
const pill = (on: boolean) => `h-9 rounded-lg px-3 text-xs font-semibold ${on ? 'bg-[#E6C84F]/16 text-[#E6C84F] ring-1 ring-[#E6C84F]/50' : 'bg-[#101826] text-[#8A94A6]'}`

function Tile({ name, value, note, color = '' }: { name: string; value: string; note?: string; color?: string }) {
  return <div data-tile={name} className="rounded-xl bg-[#101826] p-2.5"><div className={`num text-base font-semibold ${color}`}>{value}</div><div className="text-[11px] text-[#C5CCD8]">{name}</div>{note ? <div className="text-[10px] text-[#8A94A6]">{note}</div> : null}</div>
}

/** From violet over blue and green to yellow for the strongest. */
function heat(x: number): string {
  const stops = [[68, 30, 110], [49, 84, 160], [32, 145, 140], [94, 201, 98], [253, 224, 50]]
  const at = Math.min(0.999, Math.max(0, x)) * 4
  const [a, b] = [stops[Math.floor(at)]!, stops[Math.floor(at) + 1]!]
  return `rgba(${a.map((v, i) => Math.round(v + (b[i]! - v) * (at % 1))).join()},${(0.25 + 0.65 * x).toFixed(2)})`
}

function Heat({ map, candles, step, forced, sym, last, levels }: { map: HeatMap; candles: Candle[]; step: number; forced: Forced[]; sym: string; last: number; levels: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const [spot, setSpot] = useState<{ x: number; y: number; text: string } | null>(null)
  const H = 380
  const SIDE = 62
  const first = map.columns[0]!.time
  const size = map.columns[1]!.time - first
  const end = map.columns.at(-1)!.time + size
  const plot = Math.max(1, width - SIDE)
  const xOf = (t: number) => ((t - first) / ((end - first) * 1.06)) * plot
  const yOf = (p: number) => 8 + ((map.high - p) / (map.high - map.low)) * (H - 30)
  useEffect(() => {
    const el = ref.current?.parentElement
    if (!el) return
    const o = new ResizeObserver(() => setWidth(el.clientWidth))
    o.observe(el)
    return () => o.disconnect()
  }, [])
  useEffect(() => {
    const el = ref.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx || width < 2) return
    const r = window.devicePixelRatio || 1
    el.width = width * r
    el.height = H * r
    ctx.setTransform(r, 0, 0, r, 0, 0)
    ctx.clearRect(0, 0, width, H)
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, plot, H - 20)
    ctx.clip()
    const tall = (H - 30) / map.bins
    for (const c of map.columns) c.cells.forEach((v, b) => {
      if (v <= 0) return
      ctx.fillStyle = heat(v)
      const x = xOf(c.time)
      ctx.fillRect(x, 8 + (map.bins - 1 - b) * tall, xOf(c.time + size) - x + 0.5, tall + 0.3)
    })
    const wide = Math.max(1, (xOf(first + step) - xOf(first)) * 0.65)
    for (const c of candles) {
      const x = xOf(c.time + step / 2)
      ctx.fillStyle = ctx.strokeStyle = c.close >= c.open ? '#00F5A0' : '#FF3B6B'
      ctx.beginPath()
      ctx.moveTo(x, yOf(c.high))
      ctx.lineTo(x, yOf(c.low))
      ctx.stroke()
      ctx.fillRect(x - wide / 2, yOf(Math.max(c.open, c.close)), wide, Math.max(1, Math.abs(yOf(c.open) - yOf(c.close))))
    }
    for (const f of forced) if (f.time >= first) {
      ctx.beginPath()
      ctx.arc(xOf(f.time), yOf(f.price), Math.min(9, 1.5 + Math.sqrt(f.usd / 15_000)), 0, 7)
      ctx.fillStyle = f.side === 'long' ? 'rgba(255,59,107,0.55)' : 'rgba(0,245,160,0.55)'
      ctx.fill()
      ctx.strokeStyle = '#F3F6FA'
      ctx.lineWidth = 0.7
      ctx.stroke()
    }
    ctx.restore()
    ctx.font = '10px "JetBrains Mono", monospace'
    ctx.textBaseline = 'middle'
    const line = (p: number, color: string) => {
      const y = yOf(p)
      ctx.strokeStyle = ctx.fillStyle = color
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(plot, y)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillRect(plot, y - 7, SIDE, 14)
      ctx.fillStyle = '#05070D'
      ctx.fillText(formatPrice(sym, p), plot + 3, y)
      return y
    }
    const taken = [line(last, '#F3F6FA'), ...(levels ? [map.above[0], map.below[0]].flatMap((c) => (c ? [line(c.price, '#E6C84F')] : [])) : [])]
    ctx.fillStyle = '#8A94A6'
    for (let i = 0; i <= 6; i++) {
      const p = map.low + ((map.high - map.low) * i) / 6
      if (taken.every((y) => Math.abs(y - yOf(p)) > 13)) ctx.fillText(formatPrice(sym, p), plot + 3, yOf(p))
    }
    for (let i = 0; i < 4; i++) {
      const t = first + ((end - first) * i) / 4
      ctx.fillText(new Date(t).toLocaleString(undefined, end - first > 2 * 86_400_000 ? { day: 'numeric', month: 'short' } : { hour: '2-digit', minute: '2-digit', hour12: false }), xOf(t) + 2, H - 9)
    }
  }, [map, candles, forced, width, last, levels, sym, step])
  return (
    <div className="relative" onPointerLeave={() => setSpot(null)} onPointerMove={(e) => {
      const box = e.currentTarget.getBoundingClientRect()
      const [x, y] = [e.clientX - box.left, e.clientY - box.top]
      const column = map.columns[Math.floor(((x / plot) * (end - first) * 1.06) / size)]
      const bin = Math.floor((1 - (y - 8) / (H - 30)) * map.bins)
      const v = column?.cells[bin]
      setSpot(column && v != null && x < plot ? { x, y, text: `${when(column.time)} · ${formatPrice(sym, map.low + ((bin + 0.5) * (map.high - map.low)) / map.bins)} · strength ${Math.round(v * 100)} of 100` } : null)
    }}>
      <canvas ref={ref} data-heatmap={map.columns.length} role="img" aria-label={`Estimated liquidation levels of ${sym}. The strongest ones are listed below.`} style={{ width: '100%', height: H }} />
      {spot ? <div className="num pointer-events-none absolute z-10 w-max max-w-[220px] rounded-lg bg-[#F3F6FA] px-2 py-1 text-[11px] text-[#05070D]" style={{ left: Math.min(spot.x + 8, Math.max(0, width - 225)), top: Math.max(0, spot.y - 38) }}>{spot.text}</div> : null}
    </div>
  )
}

function Clusters({ sym, title, rows, color }: { sym: string; title: string; rows: Cluster[]; color: string }) {
  return (
    <div data-clusters={rows.length} className="min-w-0">
      <h4 className={`text-xs font-semibold ${color}`}>{title}</h4>
      {rows.length ? rows.slice(0, 6).map((c) => (
        <div key={c.price} className="num mt-1 rounded-lg bg-[#101826] px-2 py-1.5 text-[11px]">
          <div className="flex justify-between gap-2"><span>{formatPrice(sym, c.price)}</span><span className="text-[#8A94A6]">{signed(c.away)}</span></div>
          <div className="mt-1 h-1 rounded-full bg-[#1D2636]"><div className="h-1 rounded-full bg-[#E6C84F]" style={{ width: `${c.strength}%` }} /></div>
        </div>
      )) : <p className="mt-1 text-[11px] text-[#8A94A6]">No level on this side.</p>}
    </div>
  )
}

export function Liquidations({ market, source, last, candles, forced, live }: { market: PrimeMarket; source: Source | null; last: number | undefined; candles: Partial<Record<Frame, Candle[]>> | undefined; forced: Forced[]; live: boolean }) {
  const [frame, setFrame] = useState<(typeof CANDLES)[number][0]>('15m')
  const [hours, setHours] = useState<number>(24)
  const [tier, setTier] = useState<Tier | 'all'>('all')
  const [levels, setLevels] = useState(true)
  const [got, setGot] = useState<{ data: Positions; source: Source; hours: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const sym = market.id
  const perp = source?.kind === 'PERP'
  useEffect(() => {
    if (!source || source.kind !== 'PERP') return
    let dead = false
    const load = () => {
      if (document.hidden) return
      loadPositions(source, hours).then((data) => { if (!dead) { setGot({ data, source, hours }); setFailed(false) } }, () => { if (!dead) setFailed(true) })
    }
    load()
    const id = window.setInterval(load, 20_000)
    return () => { dead = true; window.clearInterval(id) }
  }, [source, hours])
  const data = got && got.source === source && got.hours === hours ? got.data : null
  const map = useMemo(() => (data && last ? heatMap(data.steps, data.oi, tier, last) : null), [data, tier])
  const step = FRAME_MS[frame]
  const rows = useMemo(() => (map ? (candles?.[frame] ?? []).filter((c) => c.time >= map.columns[0]!.time) : []), [map, candles, frame])
  const sum = sumForced(forced, Date.now())
  const oi = data?.oi.at(-1)
  // A day ago, only when the chosen range reaches that far.
  const before = oi ? data!.oi.find((p) => Math.abs(p.time - (oi.time - 86_400_000)) < 3_600_000) : undefined
  const near = map ? [map.above, map.below].flatMap((s) => s.filter((c) => c.strength >= 50)).sort((a, b) => Math.abs(a.away) - Math.abs(b.away))[0] : undefined
  if (source && !perp) return <section data-liq="none" className={`${shell} text-sm text-[#C5CCD8]`}>{market.perp ? 'The perpetual could not be reached, and' : `${market.name} is a spot market, and`} spot has no liquidations. Nothing is shown in its place.</section>
  return (
    <div data-liq="1" className="space-y-3">
      <section className={`${shell} space-y-2`}>
        <div className="flex items-center justify-between gap-2"><h2 className="text-base font-bold">{sym} liquidations</h2><span className="text-[11px] text-[#8A94A6]">{live ? 'Events live' : 'Events: connecting…'}</span></div>
        {([['Candles', CANDLES.map(([id, label]) => <button key={id} data-liq-tf={id} aria-pressed={frame === id} className={pill(frame === id)} onClick={() => setFrame(id)}>{label}</button>)],
          ['Range', RANGES.map(([id, label]) => <button key={id} data-liq-range={id} aria-pressed={hours === id} className={pill(hours === id)} onClick={() => setHours(id)}>{label}</button>)],
          ['Leverage', (['all', ...TIERS] as const).map((id) => <button key={id} data-liq-tier={id} aria-pressed={tier === id} className={pill(tier === id)} onClick={() => setTier(id)}>{id === 'all' ? 'All' : `${id}x`}</button>)]] as const).map(([name, buttons]) => (
          <div key={name} role="group" aria-label={name} className="flex items-center gap-1.5"><span className="w-14 shrink-0 text-[11px] text-[#8A94A6]">{name}</span><div className="flex flex-wrap gap-1">{buttons}</div></div>
        ))}
        <button data-liq-levels="1" aria-pressed={levels} className={pill(levels)} onClick={() => setLevels((v) => !v)}>Strongest levels {levels ? 'on' : 'off'}</button>
      </section>
      {sum.recent >= 3 ? <section data-cascade={sum.recent} role="alert" className="rounded-2xl border border-[#FF3B6B]/50 bg-[#FF3B6B]/10 p-3 text-sm"><b className="text-[#FF3B6B]">Liquidation cascade.</b> {sum.recent} big {sym} liquidations in the last 15 minutes, {money(sum.recentUsd)} together. Price can move fast.</section> : null}
      <section className="grid grid-cols-2 gap-1.5 lg:grid-cols-4">
        <Tile name="Live price" value={last ? formatPrice(sym, last) : '—'} note={data?.change == null ? undefined : `${signed(data.change)} in 24h`} />
        <Tile name="Funding rate" value={data?.funding == null ? '—' : signed(data.funding * 100, 4)} />
        <Tile name="Open interest" value={oi && last ? money(oi.value * last) : '—'} note={before && oi ? `${signed((oi.value / before.value - 1) * 100)} in 24h` : 'As reported by Binance'} />
        <Tile name="Long / short accounts" value={data?.ratio == null ? '—' : data.ratio.toFixed(2)} note={data?.ratio == null ? undefined : `${((100 * data.ratio) / (1 + data.ratio)).toFixed(1)}% of accounts are long`} />
        <Tile name="24h volume" value={data?.volume == null ? '—' : money(data.volume)} />
        <Tile name="Magnet score" value={map?.magnet == null ? '—' : `${map.magnet > 0 ? '+' : ''}${map.magnet}`} note={map?.magnet == null ? 'Estimate' : `${map.magnet > 0 ? 'More stacked above' : map.magnet < 0 ? 'More stacked below' : 'Even'} · estimate`} color={map?.magnet == null ? '' : map.magnet >= 0 ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'} />
        <Tile name="Nearest big level" value={near ? signed(near.away) : '—'} note={near ? `${formatPrice(sym, near.price)} · estimate` : 'Estimate'} />
        <Tile name="Big ones in 15 min" value={String(sum.recent)} note={`${money(BIG)} or more, real events`} />
      </section>
      <section className={shell}>
        <h3 className="mb-2 text-sm font-semibold">Liquidation heatmap, estimated</h3>
        {map && last ? <Heat map={map} candles={rows} step={step} forced={forced} sym={sym} last={last} levels={levels} /> : <p data-heatmap="none" className="py-10 text-center text-sm text-[#8A94A6]">{failed ? 'Binance did not answer. Trying again…' : data ? 'Binance sent no open interest history for this range, so nothing is drawn.' : 'Loading…'}</p>}
        <p className="mt-2 text-[11px] text-[#8A94A6]">Yellow is strongest. Dots are real liquidations: red a long, green a short. The bands are Jimmy’s own model: growth in reported open interest, split evenly over 10x, 25x, 50x and 100x. Real leverage is not public, so strength is relative and has no dollar value.</p>
      </section>
      {map ? <section className={shell}><h3 className="mb-2 text-sm font-semibold">Top levels, estimated</h3><div className="grid grid-cols-2 gap-3"><Clusters sym={sym} title="Above: shorts" rows={map.above} color="text-[#00F5A0]" /><Clusters sym={sym} title="Below: longs" rows={map.below} color="text-[#FF3B6B]" /></div></section> : null}
      <section className={shell}>
        <h3 className="text-sm font-semibold">Largest resting orders, measured</h3>
        {data?.walls.length ? <div className="num mt-2 grid grid-cols-2 gap-3 text-[11px]">{(['ask', 'bid'] as const).map((side) => <div key={side} data-walls={side}><h4 className={`text-xs font-semibold ${side === 'ask' ? 'text-[#FF3B6B]' : 'text-[#00F5A0]'}`}>{side === 'ask' ? 'Sell orders' : 'Buy orders'}</h4>{data.walls.filter((w) => w.side === side).map((w) => <div key={w.price} className="mt-1 flex justify-between rounded-lg bg-[#101826] px-2 py-1.5"><span>{formatPrice(sym, w.price)}</span><span className="text-[#8A94A6]">{money(w.usd)}</span></div>)}</div>)}</div> : <p className="mt-1 text-xs text-[#8A94A6]">No order book yet.</p>}
        <p className="mt-2 text-[11px] text-[#8A94A6]">Only the 1,000 price steps nearest to the market. Orders can be pulled at any time.</p>
      </section>
      <section data-forced={forced.length} className={shell}>
        <h3 className="text-sm font-semibold">Real liquidations</h3>
        <div className="mt-2 grid grid-cols-3 gap-1.5">
          <Tile name="Longs" value={money(sum.long)} color="text-[#FF3B6B]" /><Tile name="Shorts" value={money(sum.short)} color="text-[#00F5A0]" /><Tile name="Biggest" value={sum.biggest ? money(sum.biggest.usd) : '—'} note={sum.biggest ? `${sum.biggest.side} at ${formatPrice(sym, sum.biggest.price)}` : undefined} />
        </div>
        <p className="mt-2 text-[11px] text-[#8A94A6]">{sum.count} seen on this device in the last 24 hours, only while Jimmy was open. Binance has no public list of earlier ones and sends at most one a second, so the true total is higher.</p>
        <div className="mt-2 max-h-96 space-y-1 overflow-y-auto">
          {forced.slice(0, 100).map((f, i) => (
            <div key={`${f.time}${i}`} data-forced-row={f.side} className={`num flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[11px] ${f.usd >= BIG ? 'bg-[#E6C84F]/10 font-semibold' : 'bg-[#101826]'}`}>
              <span className="text-[#8A94A6]">{new Date(f.time).toLocaleTimeString(undefined, { hour12: false })}</span>
              <span className={f.side === 'long' ? 'text-[#FF3B6B]' : 'text-[#00F5A0]'}>{f.side === 'long' ? 'LONG' : 'SHORT'}{f.usd >= 500_000 ? ' · MAJOR' : ''}</span>
              <span>{formatPrice(sym, f.price)}</span><span>{money(f.usd)}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
