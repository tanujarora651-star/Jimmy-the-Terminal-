import type { IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, Time } from 'lightweight-charts'
import type { PlanOverlay } from './PlanOverlay'
import type { Box, Trade, Zone } from '../core/prime/box'

/** What the PRIME chart draws on the price. A part that is switched off is simply left out. */
export interface PrimeDrawing {
  boxes: Box[]
  current: Box | null
  /** The box that is still forming. */
  next: Box | null
  /** Closed trades, from entry to exit: green towards the target, red towards the stop. */
  past: Trade[]
  lines: { color: string; points: { time: number; value: number }[] }[]
  levels: { text: string; price: number; color: string; dash: number[]; band?: number }[]
  zones: Zone[]
}
const GOLD = '#E6C84F'
/** Height of the zoom buttons and the status line over the top of the chart. */
const TOP = 78

class Renderer implements IPrimitivePaneRenderer {
  private readonly owner: PrimeLayer
  private readonly labels: boolean
  constructor(owner: PrimeLayer, labels: boolean) {
    this.owner = owner
    this.labels = labels
  }

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const { chart, series, drawing, times, step } = this.owner
    if (!chart || !series || !drawing || !times.length) return
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr, bitmapSize: { width, height } }) => {
      const scale = chart.timeScale()
      const first = scale.logicalToCoordinate(0 as never)
      const second = scale.logicalToCoordinate(1 as never)
      if (first == null || second == null) return
      const gap = second - first
      // Boxes end between candles and in the future, where the chart knows no time, so their place is counted in candles.
      const xOf = (t: number) => {
        const last = times.length - 1
        let i = (t - times[last]!) / step + last
        if (t < times[last]!) {
          let [lo, hi] = [0, last]
          while (lo < hi) { const m = (lo + hi) >> 1; if (times[m]! < t) lo = m + 1; else hi = m }
          i = lo
        }
        return (first + i * gap) * hpr
      }
      const yOf = (p: number) => (series.priceToCoordinate(p) ?? NaN) * vpr
      // A candle sits on its time, so a box starts half a candle earlier.
      const edge = (t: number) => xOf(t) - (gap / 2) * hpr
      ctx.save()
      if (!this.labels) {
        for (const z of drawing.zones) {
          const [x, top, bottom] = [xOf(z.from), yOf(z.top), yOf(z.bottom)]
          ctx.fillStyle = z.side > 0 ? 'rgba(0,245,160,0.16)' : 'rgba(255,59,107,0.16)'
          ctx.fillRect(x, top, width - x, Math.max(2 * vpr, bottom - top))
        }
        for (const t of drawing.past) {
          const [x1, x2] = [edge(t.opened), edge(t.closed! + step)]
          if (x2 < 0 || x1 > width) continue
          for (const [to, color] of [[t.target, '0,245,160'], [t.stop, '255,59,107']] as const) {
            const [a, b] = [yOf(t.entry), yOf(to)]
            ctx.fillStyle = `rgba(${color},0.13)`
            ctx.fillRect(x1, Math.min(a, b), x2 - x1, Math.abs(a - b))
            ctx.strokeStyle = `rgba(${color},0.45)`
            ctx.lineWidth = hpr
            ctx.strokeRect(x1, Math.min(a, b), x2 - x1, Math.abs(a - b))
          }
        }
        if (drawing.next) {
          const [x, top, bottom] = [edge(drawing.next.from), yOf(drawing.next.top), yOf(drawing.next.bottom)]
          ctx.strokeStyle = GOLD
          ctx.lineWidth = hpr
          ctx.setLineDash([3 * hpr, 3 * hpr])
          ctx.strokeRect(x, top, edge(drawing.next.to) - x, Math.max(2 * vpr, bottom - top))
          ctx.setLineDash([])
        }
        for (const b of drawing.boxes) {
          const now = b.from === drawing.current?.from
          const [x1, x2, top, bottom] = [edge(b.from), edge(b.to), yOf(b.top), yOf(b.bottom)]
          if (x2 < 0 || x1 > width || !Number.isFinite(top + bottom)) continue
          const tall = Math.max(2 * vpr, bottom - top)
          ctx.fillStyle = now ? 'rgba(230,200,79,0.30)' : 'rgba(189,178,110,0.20)'
          ctx.fillRect(x1, top, x2 - x1, tall)
          ctx.strokeStyle = now ? GOLD : 'rgba(230,200,79,0.45)'
          ctx.lineWidth = (now ? 1.5 : 1) * hpr
          ctx.strokeRect(x1, top, x2 - x1, tall)
          if (!now) continue
          ctx.setLineDash([5 * hpr, 4 * hpr])
          ctx.beginPath()
          ctx.moveTo(x1, yOf(b.middle))
          ctx.lineTo(x2, yOf(b.middle))
          ctx.stroke()
          ctx.setLineDash([])
        }
        for (const l of drawing.levels) {
          const y = yOf(l.price)
          if (l.band) {
            ctx.globalAlpha = 0.14
            ctx.fillStyle = l.color
            const [a, b] = [yOf(l.price + l.band), yOf(l.price - l.band)]
            ctx.fillRect(0, a, width, b - a)
            ctx.globalAlpha = 1
          }
          ctx.strokeStyle = l.color
          ctx.lineWidth = hpr
          ctx.setLineDash(l.dash.map((d) => d * hpr))
          ctx.beginPath()
          ctx.moveTo(0, y)
          ctx.lineTo(width, y)
          ctx.stroke()
          ctx.setLineDash([])
        }
        for (const l of drawing.lines) {
          ctx.strokeStyle = l.color
          ctx.lineWidth = 1.6 * hpr
          ctx.lineJoin = 'round'
          ctx.beginPath()
          l.points.forEach((p, i) => (i ? ctx.lineTo(xOf(p.time), yOf(p.value)) : ctx.moveTo(xOf(p.time), yOf(p.value))))
          ctx.stroke()
        }
        ctx.restore()
        return
      }
      ctx.font = `600 ${Math.round(10 * vpr)}px "JetBrains Mono", monospace`
      ctx.textBaseline = 'middle'
      // The plan is painted first, and its labels come first too.
      const placed = [...(this.owner.plan?.labels ?? [])]
      const said: string[] = []
      /** A label that finds no room beside its own price is left out. */
      const label = (text: string, x: number, at: number, color: string, more: number[] = []) => {
        const w = ctx.measureText(text).width + 8 * hpr
        // The chart library's mark sits in the lower left corner.
        const left = Math.max((at > height - 44 * vpr ? 44 : 4) * hpr, Math.min(x, width - w - 4 * hpr))
        const y = [0, 14, -14, ...more].map((d) => at + d * vpr).find((v) => v > TOP * vpr && v < height - 9 * vpr && placed.every((p) => Math.abs(p.y - v) >= 14 * vpr || left + w < p.x || left > p.x + p.w))
        if (y == null) return false
        placed.push({ x: left, y, w })
        said.push(text)
        ctx.fillStyle = 'rgba(5,7,13,0.78)'
        ctx.fillRect(left, y - 7 * vpr, w, 14 * vpr)
        ctx.fillStyle = color
        ctx.fillText(text, left + 4 * hpr, y)
        return true
      }
      const b = drawing.current && drawing.boxes.includes(drawing.current) ? drawing.current : null
      if (b) {
        // Above or below the box, so that the candles inside it stay readable.
        const top = yOf(b.top) - 9 * vpr
        const at = top > TOP * vpr ? top : yOf(b.bottom) + 9 * vpr
        // Left of the box when the labels of the plan take the room around it.
        if (!label('black box', edge(b.from), at, GOLD, [-28, 28])) label('black box', edge(b.from) - ctx.measureText('black box').width - 12 * hpr, at, GOLD, [-28, 28, -42, 42])
      }
      for (const l of drawing.levels) label(l.text, 4 * hpr, yOf(l.price), l.color)
      for (const z of drawing.zones) label(z.side > 0 ? 'Bullish OB' : 'Bearish OB', Math.max(4 * hpr, xOf(z.from)), (yOf(z.top) + yOf(z.bottom)) / 2, z.side > 0 ? '#00F5A0' : '#FF3B6B')
      ctx.restore()
      const pane = chart.chartElement().closest('[data-chart-pane]')
      if (pane instanceof HTMLElement) pane.dataset.primeLabels = said.join('|')
    })
  }
}

class View implements IPrimitivePaneView {
  private readonly owner: PrimeLayer
  private readonly labels: boolean
  constructor(owner: PrimeLayer, labels: boolean) {
    this.owner = owner
    this.labels = labels
  }
  zOrder() {
    return this.labels ? 'top' as const : 'bottom' as const
  }
  renderer() {
    return new Renderer(this.owner, this.labels)
  }
}

export class PrimeLayer implements ISeriesPrimitive<Time> {
  chart: IChartApi | null = null
  series: ISeriesApi<'Candlestick'> | null = null
  drawing: PrimeDrawing | null = null
  times: number[] = []
  step = 0
  plan: PlanOverlay | null = null
  private readonly views = [new View(this, false), new View(this, true)]
  private requestUpdate: (() => void) | null = null

  attached(param: SeriesAttachedParameter<Time, 'Candlestick'>): void {
    this.chart = param.chart
    this.series = param.series
    this.requestUpdate = param.requestUpdate
  }
  detached(): void {
    this.chart = this.series = this.requestUpdate = null
  }
  set(drawing: PrimeDrawing | null, times: number[], step: number): void {
    Object.assign(this, { drawing, times, step })
    this.requestUpdate?.()
  }
  paneViews(): readonly IPrimitivePaneView[] {
    return this.views
  }
  updateAllViews(): void {}
}
