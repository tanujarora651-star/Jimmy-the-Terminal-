import { px } from '../core/math.ts'
import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  LogicalRange,
  SeriesAttachedParameter,
  Time,
  UTCTimestamp,
} from 'lightweight-charts'
import type { Candle } from '../core/events'
import { nearest, type OverlayModel } from '../core/overlays.ts'

export interface OverlayDrawFlags {
  /** A trade plan is drawn to the right of the last candle, so boxes stop there. */
  plan: boolean
  blackbox: boolean
  zones: boolean
  fvg: boolean
  levels: boolean
  trendlines: boolean
  patterns: boolean
  liquidity: boolean
  volProfile: boolean
  ema: boolean
  /** Separate switches. With them every layer is drawn on its own, and none takes the place of another. */
  each?: { ema9: boolean; ema20: boolean; vwap: boolean; dayprofile: boolean; fib: boolean; channel: boolean; plans: boolean }
}

const EMPTY_FLAGS: OverlayDrawFlags = {
  plan: false,
  blackbox: false,
  zones: false,
  fvg: false,
  levels: false,
  trendlines: false,
  patterns: false,
  liquidity: false,
  volProfile: false,
  ema: false,
}

function sec(ms: number): UTCTimestamp {
  return Math.floor(ms / 1000) as UTCTimestamp
}

/** Height of the zoom buttons that sit over the top of the chart. */
const TOOLBAR_PX = 92

interface OverlayLabel {
  text: string
  x: number
  y: number
  color: string
}

class LabelRenderer implements IPrimitivePaneRenderer {
  private readonly owner: ChartOverlays
  constructor(owner: ChartOverlays) {
    this.owner = owner
  }

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    target.useBitmapCoordinateSpace((scope) => {
      const ctx = scope.context
      const hpr = scope.horizontalPixelRatio
      const vpr = scope.verticalPixelRatio
      ctx.save()
      ctx.font = `${Math.round(10 * vpr)}px "JetBrains Mono", monospace`
      ctx.textBaseline = 'middle'
      for (const label of this.owner.labels) {
        const w = ctx.measureText(label.text).width + 10 * hpr
        const h = 16 * vpr
        const left = Math.min(scope.bitmapSize.width - w - 4 * hpr, Math.max(4 * hpr, label.x))
        ctx.fillStyle = 'rgba(5,7,13,0.5)'
        roundRect(ctx, left, label.y - h / 2, w, h, 4 * vpr)
        ctx.fill()
        ctx.fillStyle = label.color
        ctx.fillText(label.text, left + 5 * hpr, label.y)
      }
      ctx.restore()
    })
  }
}

class LabelView implements IPrimitivePaneView {
  private readonly owner: ChartOverlays
  constructor(owner: ChartOverlays) {
    this.owner = owner
  }
  zOrder() {
    return 'top' as const
  }
  renderer() {
    return new LabelRenderer(this.owner)
  }
}

class OverlayRenderer implements IPrimitivePaneRenderer {
  private readonly owner: ChartOverlays
  constructor(owner: ChartOverlays) {
    this.owner = owner
  }

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const chart = this.owner.chart
    const series = this.owner.series
    const model = this.owner.model
    const flags = this.owner.flags
    const candles = this.owner.candles
    if (!chart || !series || !model || !candles.length) return
    const last = candles[candles.length - 1]
    if (!last) return
    const price = last.close
    try {
    target.useBitmapCoordinateSpace((scope) => {
      const ctx = scope.context
      const hpr = scope.horizontalPixelRatio
      const vpr = scope.verticalPixelRatio
      const width = scope.bitmapSize.width
      const height = scope.bitmapSize.height
      const usedY: number[] = []
      const labels: OverlayLabel[] = []
      this.owner.labels = labels
      const xOf = (time: number) => {
        const x = chart.timeScale().timeToCoordinate(sec(time))
        return x == null ? null : x * hpr
      }
      const yOf = (px: number) => {
        const y = series.priceToCoordinate(px)
        return y == null ? null : y * vpr
      }
      // Labels are placed here and painted by LabelRenderer above the candles. One that cannot sit
      // next to its own price is dropped, because a label beside the wrong price is worse than none.
      const placedAt: { y: number; from: number; to: number }[] = []
      const pill = (text: string, x: number, y: number, color: string) => {
        const gap = 19 * vpr
        const top = TOOLBAR_PX * vpr
        const floor = height - 40 * vpr
        if (y < top || y > floor) return
        if (flags.each) {
          // Beside the other label rather than in place of it, and always at its own price.
          ctx.font = `${Math.round(10 * vpr)}px "JetBrains Mono", monospace`
          const w = ctx.measureText(text).width + 14 * hpr
          let from = Math.max(4 * hpr, x)
          for (let hit; (hit = placedAt.find((p) => Math.abs(p.y - y) < 17 * vpr && from < p.to && from + w > p.from));) from = hit.to
          if (from + w > width && from > x) return
          placedAt.push({ y, from, to: from + w })
          labels.push({ text, x: from, y, color })
          return
        }
        const placed = [0, gap * 0.6, -gap * 0.6, gap, -gap].map((d) => y + d).find((at) => at >= top && at <= floor && usedY.every((u) => Math.abs(u - at) >= gap))
        if (placed == null) return
        usedY.push(placed)
        labels.push({ text, x, y: placed, color })
      }
      const band = (topPx: number, botPx: number, fromTime: number, fill: string, stroke: string, label: string) => {
        const y1 = yOf(topPx)
        const y2 = yOf(botPx)
        if (y1 == null || y2 == null) return
        const left = Math.max(0, xOf(fromTime) ?? 0)
        const top = Math.min(y1, y2)
        const h = Math.max(2 * vpr, Math.abs(y2 - y1))
        ctx.fillStyle = fill
        ctx.fillRect(left, top, Math.max(0, width - left), h)
        ctx.strokeStyle = stroke
        ctx.lineWidth = Math.max(1, hpr)
        ctx.strokeRect(left, top, Math.max(0, width - left), h)
        pill(label, 8 * hpr, top + h / 2, stroke)
      }
      const ray = (px: number, color: string, label: string, dash: number[]) => {
        const y = yOf(px)
        if (y == null) return
        ctx.save()
        ctx.strokeStyle = color
        ctx.lineWidth = Math.max(1, hpr)
        ctx.setLineDash(dash.map((d) => d * hpr))
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(width, y)
        ctx.stroke()
        ctx.restore()
        pill(label, 8 * hpr, y, color)
      }
      const line = (t1: number, p1: number, t2: number, p2: number, color: string) => {
        const x1 = xOf(t1)
        const y1 = yOf(p1)
        const x2 = xOf(t2)
        const y2 = yOf(p2)
        if (x1 == null || y1 == null || x2 == null || y2 == null) return
        const dt = t2 - t1 || 1
        const slope = (p2 - p1) / dt
        const endT = last.time
        const endP = p2 + slope * (endT - t2)
        const x3 = xOf(endT) ?? width
        const y3 = yOf(endP) ?? y2
        ctx.strokeStyle = color
        ctx.lineWidth = 1.4 * hpr
        ctx.beginPath()
        ctx.moveTo(x1, y1)
        ctx.lineTo(x3, y3)
        ctx.stroke()
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(x1, y1, 3 * hpr, 0, Math.PI * 2)
        ctx.arc(x2, y2, 3 * hpr, 0, Math.PI * 2)
        ctx.fill()
      }

      // PRIME's boxes get their label first and are painted last, so that no other zone covers them.
      const late: (() => void)[] = []
      if (flags.blackbox) {
        this.owner.hits = []
        const edgeX = flags.plan ? Math.min(width, (xOf(last.time) ?? width) + 14 * hpr) : width
        // The two zones first, then the dark box where they overlap, as one would draw it by hand.
        for (const box of [...model.boxes].reverse()) {
          const y1 = yOf(box.top)
          const y2 = yOf(box.bottom)
          if (y1 == null || y2 == null) continue
          const color = box.state === 'BUY' ? '#00F5A0' : '#FF3B6B'
          const picked = this.owner.pickedBox === box.id
          if (box.status) {
            const from = Math.max(0, xOf(box.from) ?? 0)
            const tall = Math.max(8 * vpr, y2 - y1)
            const [low, high] = [(TOOLBAR_PX + 12) * vpr, height - 52 * vpr]
            const middle = y1 + tall / 2
            const number = (n: number) => n.toLocaleString('en-US', n >= 1000 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 5 })
            // Out of sight, or too close to the edge for any label, it is pointed at with its prices.
            let labelY = Math.min(high, Math.max(low, middle))
            // Two boxes close together: the second label goes below the first instead of being dropped.
            while (placedAt.some((p) => Math.abs(p.y - labelY) < 17 * vpr) && labelY + 18 * vpr <= high) labelY += 18 * vpr
            const off = y1 + tall < low ? '↑' : y1 > high ? '↓' : ''
            pill(off ? `BLACK BOX ${box.state} ${number(box.bottom)}–${number(box.top)} ${off}` : `BLACK BOX ${box.state} · ${box.status.split(',')[0]}`, 8 * hpr, labelY, '#FFFFFF')
            this.owner.hits.push({ id: box.id, left: from / hpr, right: width / hpr, top: y1 / vpr, bottom: (y1 + tall) / vpr })
            late.push(() => {
              // See-through enough that the candles reacting inside it can be read.
              ctx.fillStyle = 'rgba(0,0,0,0.62)'
              ctx.fillRect(from, y1, width - from, tall)
              ctx.strokeStyle = '#FFFFFF'
              ctx.lineWidth = (picked ? 3.5 : 2) * hpr
              ctx.strokeRect(from, y1, width - from, tall)
              // The edge that price reaches first carries the side's colour.
              ctx.fillStyle = color
              ctx.fillRect(from, (box.state === 'BUY' ? y1 : y1 + tall) - 2 * vpr, width - from, 4 * vpr)
              const tapX = box.tapTime == null ? null : xOf(box.tapTime)
              if (tapX == null) return
              ctx.beginPath()
              ctx.arc(tapX, box.state === 'BUY' ? y1 : y1 + tall, 6 * hpr, 0, Math.PI * 2)
              ctx.fill()
              ctx.strokeStyle = '#FFFFFF'
              ctx.stroke()
            })
            continue
          }
          for (const zone of box.zones) {
            const zt = yOf(zone.top)
            const zb = yOf(zone.bottom)
            if (zt == null || zb == null) continue
            const zx = Math.max(0, xOf(zone.from) ?? 0)
            ctx.fillStyle = box.state === 'BUY' ? 'rgba(0,245,160,0.13)' : 'rgba(255,59,107,0.13)'
            ctx.fillRect(zx, zt, edgeX - zx, Math.max(2 * vpr, zb - zt))
            ctx.strokeStyle = box.state === 'BUY' ? 'rgba(0,245,160,0.45)' : 'rgba(255,59,107,0.45)'
            ctx.lineWidth = hpr
            ctx.strokeRect(zx, zt, edgeX - zx, Math.max(2 * vpr, zb - zt))
          }
          const left = Math.max(0, xOf(box.from) ?? 0)
          const h = Math.max(6 * vpr, y2 - y1)
          ctx.fillStyle = 'rgba(0,0,0,0.88)'
          ctx.fillRect(left, y1, edgeX - left, h)
          ctx.strokeStyle = '#FFFFFF'
          ctx.lineWidth = (picked ? 3 : 1.5) * hpr
          ctx.strokeRect(left, y1, edgeX - left, h)
          this.owner.hits.push({ id: box.id, left: left / hpr, right: edgeX / hpr, top: y1 / vpr, bottom: (y1 + h) / vpr })
          const tapX = box.tapTime == null ? null : xOf(box.tapTime)
          const edge = yOf(box.entry)
          if (tapX != null && edge != null) {
            ctx.fillStyle = color
            ctx.strokeStyle = '#05070D'
            ctx.lineWidth = 2 * hpr
            ctx.beginPath()
            ctx.arc(tapX, edge, 5 * hpr, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
          }
          pill('BOX', left + 4 * hpr, y1 + h / 2, tapX != null ? color : '#FFFFFF')
        }
      }
      // A zone that is nearly the same as a waiting plan is not painted over it again.
      const planned = (top: number, bottom: number) => Boolean(flags.each?.plans && model.plans?.some((p) => !p.open && Math.min(top, p.top) - Math.max(bottom, p.bottom) > 0.7 * (top - bottom)))
      if (flags.each?.plans) {
        for (const p of model.plans ?? []) {
          const [fill, stroke] = p.side === 'bull' ? ['rgba(0,245,160,0.04)', '#00F5A0'] : ['rgba(255,59,107,0.04)', '#FF3B6B']
          // The black box already stands for its own plan.
          if (!p.open && flags.blackbox && model.boxes.some((b) => b.status && (b.state === 'BUY') === (p.side === 'bull') && b.top === p.top && b.bottom === p.bottom)) continue
          if (p.open) ray(p.top, stroke, p.label, [8, 4])
          else band(p.top, p.bottom, p.time, fill, stroke, p.label)
        }
      }
      if (flags.each?.fib) {
        for (const f of model.fibs ?? []) if (!planned(f.top, f.bottom)) band(f.top, f.bottom, f.time, f.side === 'bull' ? 'rgba(0,245,160,0.10)' : 'rgba(255,59,107,0.10)', f.side === 'bull' ? '#00F5A0' : '#FF3B6B', f.label)
      }
      if (flags.each?.channel && model.channel) {
        const { t1, p1, t2, p2, offset } = model.channel
        for (const d of [0, offset]) line(t1, p1 + d, t2, p2 + d, '#F3F6FA')
      }
      if (flags.zones) {
        for (const z of nearest(model.zones, (row) => (row.top + row.bottom) / 2, price, 2)) {
          if (planned(z.top, z.bottom)) continue
          const buy = z.kind === 'buy'
          band(z.top, z.bottom, z.time, buy ? 'rgba(0,245,160,0.12)' : 'rgba(255,59,107,0.12)', buy ? '#00F5A0' : '#FF3B6B', z.label)
        }
      }
      if (flags.fvg) {
        for (const g of nearest(model.gaps, (row) => (row.top + row.bottom) / 2, price, 2)) {
          const bull = g.side === 'bull'
          band(
            g.top,
            g.bottom,
            g.time,
            bull ? 'rgba(0,217,255,0.12)' : 'rgba(139,92,246,0.14)',
            bull ? '#00D9FF' : '#8B5CF6',
            `${bull ? 'Bull' : 'Bear'} FVG · ${g.fill}`,
          )
        }
      }
      for (const paint of late) paint()
      if (flags.each) {
        const own = (volume: boolean, limit: number) => nearest(model.levels.filter((row) => Boolean(row.volume) === volume), (row) => row.price, price, limit)
        for (const lvl of [...(flags.levels ? own(false, 4) : []), ...(flags.each.dayprofile ? own(true, 3) : [])]) ray(lvl.price, '#FFB800', `${lvl.label} ${px(lvl.price, 1)}`, [5, 4])
      } else if (flags.levels) {
        for (const lvl of nearest(model.levels, (row) => row.price, price, 2)) {
          ray(lvl.price, '#FFB800', `${lvl.label} ${px(lvl.price, 1)} · ${lvl.strength}`, [5, 4])
        }
      }
      if (flags.trendlines) {
        for (const t of model.trends) {
          line(t.t1, t.p1, t.t2, t.p2, t.kind === 'support' ? '#00F5A0' : t.kind === 'resistance' ? '#FF3B6B' : '#00D9FF')
        }
      }
      if (flags.patterns && model.pattern) {
        const p = model.pattern
        line(p.t1, p.upper1, p.t2, p.upper2, '#8B5CF6')
        line(p.t1, p.lower1, p.t2, p.lower2, '#8B5CF6')
        const x1 = xOf(p.t1)
        const x2 = xOf(p.t2) ?? width
        const yu1 = yOf(p.upper1)
        const yu2 = yOf(p.upper2)
        const yl1 = yOf(p.lower1)
        const yl2 = yOf(p.lower2)
        if (x1 != null && yu1 != null && yu2 != null && yl1 != null && yl2 != null) {
          ctx.fillStyle = 'rgba(139,92,246,0.10)'
          ctx.beginPath()
          ctx.moveTo(x1, yu1)
          ctx.lineTo(x2, yu2)
          ctx.lineTo(x2, yl2)
          ctx.lineTo(x1, yl1)
          ctx.closePath()
          ctx.fill()
        }
        ray(p.target, '#8B5CF6', `${p.name} tgt ${px(p.target, 1)}`, [3, 3])
        const badgeY = yOf((p.upper2 + p.lower2) / 2)
        if (badgeY != null) pill(p.name, 8 * hpr, badgeY - 20 * vpr, '#8B5CF6')
      }
      if (flags.patterns) {
        for (const s of model.structure.slice(-2)) {
          ray(s.price, s.side === 'bull' ? '#00F5A0' : '#FF3B6B', `${s.kind} ${s.side === 'bull' ? '↑' : '↓'}`, [2, 3])
        }
      }
      if (flags.liquidity) {
        for (const m of nearest(model.liquidity, (row) => row.price, price, 3)) {
          ray(m.price, '#FFB800', m.label, [1, 3])
          const x = xOf(m.time)
          const y = yOf(m.price)
          if (m.kind === 'SWEEP' && x != null && y != null) pill('SWEEP', x, y, '#FFB800')
        }
      }
      if (flags.each) {
        const curve = (values: number[], color: string, dash: number[]) => {
          ctx.save()
          ctx.strokeStyle = color
          ctx.lineWidth = 1.2 * hpr
          ctx.setLineDash(dash.map((d) => d * hpr))
          ctx.beginPath()
          let started = false
          candles.forEach((c, i) => {
            const value = values[i]
            const x = xOf(c.time)
            const y = value != null && Number.isFinite(value) ? yOf(value) : null
            if (x == null || y == null) started = false
            else if (started) ctx.lineTo(x, y)
            else {
              ctx.moveTo(x, y)
              started = true
            }
          })
          ctx.stroke()
          ctx.restore()
        }
        for (const row of model.ema) if (row.period === 9 ? flags.each.ema9 : row.period === 20 && flags.each.ema20) curve(row.values, row.period === 9 ? '#00D9FF' : '#00F5A0', [])
        if (flags.each.vwap) curve(model.vwap, '#00D9FF', [4, 3])
      } else if (flags.ema) {
        const colors = ['#00D9FF', '#00F5A0', '#FFB800', '#8B5CF6']
        model.ema.forEach((row, idx) => {
          ctx.strokeStyle = colors[idx] ?? '#00D9FF'
          ctx.lineWidth = 1.2 * hpr
          ctx.beginPath()
          let started = false
          candles.forEach((c, i) => {
            const x = xOf(c.time)
            const y = yOf(row.values[i] ?? c.close)
            if (x == null || y == null) return
            if (!started) {
              ctx.moveTo(x, y)
              started = true
            } else ctx.lineTo(x, y)
          })
          ctx.stroke()
        })
        ctx.strokeStyle = '#00D9FF'
        ctx.setLineDash([4 * hpr, 3 * hpr])
        ctx.beginPath()
        let started = false
        candles.forEach((c, i) => {
          const x = xOf(c.time)
          const y = yOf(model.vwap[i] ?? c.close)
          if (x == null || y == null) return
          if (!started) {
            ctx.moveTo(x, y)
            started = true
          } else ctx.lineTo(x, y)
        })
        ctx.stroke()
        ctx.setLineDash([])
      }
      if (flags.volProfile && model.profile.length) {
        const maxVol = Math.max(...model.profile.map((b) => b.volume), 1)
        const maxW = width * 0.16
        for (const bin of model.profile) {
          const y = yOf(bin.price)
          if (y == null) continue
          const w = (bin.volume / maxVol) * maxW
          const poc = Math.abs(bin.price - model.poc) < (model.profile[1]?.price ?? 0) - (model.profile[0]?.price ?? 0)
          ctx.fillStyle = poc ? 'rgba(255,184,0,0.45)' : 'rgba(0,217,255,0.22)'
          ctx.fillRect(width - w, y - 3 * vpr, w, 6 * vpr)
        }
      }
    })
    } catch {
      /* overlay draw must never tear down the chart */
    }
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

class OverlayView implements IPrimitivePaneView {
  private readonly owner: ChartOverlays
  constructor(owner: ChartOverlays) {
    this.owner = owner
  }
  zOrder() {
    return 'bottom' as const
  }
  renderer() {
    return new OverlayRenderer(this.owner)
  }
}

export class ChartOverlays implements ISeriesPrimitive<Time> {
  chart: IChartApi | null = null
  series: ISeriesApi<'Candlestick'> | null = null
  model: OverlayModel | null = null
  flags: OverlayDrawFlags = EMPTY_FLAGS
  candles: Candle[] = []
  labels: OverlayLabel[] = []
  /** Where each black box was last drawn, in CSS pixels, so a finger tap can find it. */
  hits: { id: string; left: number; right: number; top: number; bottom: number }[] = []
  pickedBox = ''
  private readonly view = new OverlayView(this)
  private readonly labelView = new LabelView(this)
  private requestUpdate: (() => void) | null = null
  private readonly onRange = (_range: LogicalRange | null) => {
    this.requestUpdate?.()
  }

  attached(param: SeriesAttachedParameter<Time, 'Candlestick'>): void {
    this.chart = param.chart
    this.series = param.series
    this.requestUpdate = param.requestUpdate
    param.chart.timeScale().subscribeVisibleLogicalRangeChange(this.onRange)
  }

  detached(): void {
    this.chart?.timeScale().unsubscribeVisibleLogicalRangeChange(this.onRange)
    this.chart = null
    this.series = null
    this.requestUpdate = null
  }

  setModel(model: OverlayModel | null, flags: OverlayDrawFlags, candles: Candle[]): void {
    this.model = model
    this.flags = flags
    this.candles = candles
    if (!model) this.labels = []
    this.requestUpdate?.()
  }

  boxAt(x: number, y: number): string {
    if (!this.flags.blackbox) return ''
    return [...this.hits].reverse().find((h) => x >= h.left - 10 && x <= h.right + 10 && y >= h.top - 18 && y <= h.bottom + 18)?.id ?? ''
  }

  pick(id: string): void {
    this.pickedBox = id
    this.requestUpdate?.()
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view, this.labelView]
  }

  updateAllViews(): void {
    this.requestUpdate?.()
  }
}
