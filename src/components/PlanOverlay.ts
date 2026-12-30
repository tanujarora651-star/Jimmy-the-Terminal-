import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts'

export interface PlanSpec {
  side: 'LONG' | 'SHORT'
  zone: [number, number]
  stop: number
  target: number
  targetName: string
  /** A nearer mark on the way. */
  first: number | null
  price: number
  /** Solid when the trade is open for use, dashed while it is only a plan. */
  active: boolean
}

class PlanRenderer implements IPrimitivePaneRenderer {
  private readonly owner: PlanOverlay
  constructor(owner: PlanOverlay) {
    this.owner = owner
  }

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const { chart, series, spec, lastIndex } = this.owner
    if (!chart || !series || !spec) return
    target.useBitmapCoordinateSpace((scope) => {
      const ctx = scope.context
      const hpr = scope.horizontalPixelRatio
      const vpr = scope.verticalPixelRatio
      const width = scope.bitmapSize.width
      const height = scope.bitmapSize.height
      // Levels beyond the visible prices are kept at the edge, with an arrow in the label.
      const edge = (at: number) => Math.min(height - 12 * vpr, Math.max(104 * vpr, at))
      const far = (at: number) => (at < 0 ? ' ↑' : at > height ? ' ↓' : '')
      const y = (price: number) => (series.priceToCoordinate(price) ?? 0) * vpr
      const lastX = chart.timeScale().logicalToCoordinate(lastIndex as never)
      if (lastX == null) return
      // The plan belongs to the future, so it is drawn to the right of the last candle.
      const left = lastX * hpr + 6 * hpr
      const room = width - left
      if (room < 60 * hpr) return
      const long = spec.side === 'LONG'
      const near = long ? spec.zone[1] : spec.zone[0]
      const top = y(spec.zone[1])
      const bottom = y(spec.zone[0])
      const stop = y(spec.stop)
      const goal = y(spec.target)
      const shown = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : n >= 20 ? 2 : n >= 1 ? 3 : 5 })
      const band = (a: number, b: number, fill: string) => {
        ctx.fillStyle = fill
        ctx.fillRect(left, Math.min(a, b), room, Math.max(2 * vpr, Math.abs(a - b)))
      }
      ctx.save()
      band(long ? bottom : top, stop, 'rgba(255,59,107,0.20)')
      band(y(near), goal, 'rgba(0,245,160,0.10)')
      const dash = spec.active ? [] : [5 * hpr, 4 * hpr]
      ctx.setLineDash(dash)
      ctx.lineWidth = 1.5 * hpr
      ctx.fillStyle = 'rgba(243,246,250,0.16)'
      ctx.strokeStyle = '#F3F6FA'
      const h = Math.max(10 * vpr, bottom - top)
      const zoneTop = (top + bottom) / 2 - h / 2
      ctx.fillRect(left, zoneTop, room, h)
      ctx.strokeRect(left, zoneTop, room - hpr, h)
      const line = (at: number, color: string) => {
        ctx.strokeStyle = color
        ctx.beginPath()
        ctx.moveTo(left, at)
        ctx.lineTo(width, at)
        ctx.stroke()
      }
      line(stop, '#FF3B6B')
      line(goal, '#00F5A0')
      const part = spec.first == null ? null : y(spec.first)
      if (part != null) line(part, '#00F5A0')

      // The path: from price now, into the entry area, then to the target.
      const mid = zoneTop + h / 2
      const points: [number, number][] = [
        [left, y(spec.price)],
        [left + room * 0.35, edge(mid)],
        [left + room * 0.9, edge(part ?? goal)],
      ]
      ctx.strokeStyle = '#00D9FF'
      ctx.lineWidth = 2 * hpr
      ctx.beginPath()
      points.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)))
      ctx.stroke()
      ctx.setLineDash([])
      const [ax, ay] = points.at(-1)!
      const [bx, by] = points.at(-2)!
      const angle = Math.atan2(ay - by, ax - bx)
      ctx.fillStyle = '#00D9FF'
      ctx.beginPath()
      ctx.moveTo(ax, ay)
      ctx.lineTo(ax - 9 * hpr * Math.cos(angle - 0.45), ay - 9 * hpr * Math.sin(angle - 0.45))
      ctx.lineTo(ax - 9 * hpr * Math.cos(angle + 0.45), ay - 9 * hpr * Math.sin(angle + 0.45))
      ctx.closePath()
      ctx.fill()

      ctx.font = `600 ${Math.round(10 * vpr)}px Inter, sans-serif`
      ctx.textBaseline = 'middle'
      const used: number[] = []
      const label = (text: string, at: number, color: string) => {
        const gap = 14 * vpr
        const spot = [0, gap, -gap, 2 * gap, -2 * gap]
          .map((d) => at + d)
          .filter((v) => v >= 100 * vpr && v <= height - 8 * vpr)
          .find((v) => used.every((u) => Math.abs(u - v) >= gap))
        if (spot == null) return
        used.push(spot)
        const w = ctx.measureText(text).width + 8 * hpr
        // On a zoomed chart the plan can be narrower than its labels, so they slide left instead of being cut off.
        const x = Math.max(0, Math.min(left + 3 * hpr, width - w - 2 * hpr))
        ctx.fillStyle = 'rgba(5,7,13,0.88)'
        ctx.fillRect(x, spot - 7 * vpr, w, 14 * vpr)
        ctx.fillStyle = color
        ctx.fillText(text, x + 4 * hpr, spot)
      }
      const word = long ? 'BUY' : 'SELL'
      label(`${word} ZONE ${shown((spec.zone[0] + spec.zone[1]) / 2)}${far(mid)}`, edge(mid), '#F3F6FA')
      label(`STOP ${shown(spec.stop)}${far(stop)}`, edge(stop), '#FF3B6B')
      if (part != null) label(`TARGET 1 ${shown(spec.first!)}${far(part)}`, edge(part), '#00F5A0')
      label(`${spec.targetName} ${shown(spec.target)}${far(goal)}`, edge(goal), '#00F5A0')
      ctx.restore()
    })
  }
}

class PlanView implements IPrimitivePaneView {
  private readonly owner: PlanOverlay
  constructor(owner: PlanOverlay) {
    this.owner = owner
  }
  zOrder() {
    return 'top' as const
  }
  renderer() {
    return new PlanRenderer(this.owner)
  }
}

export class PlanOverlay implements ISeriesPrimitive<Time> {
  chart: IChartApi | null = null
  series: ISeriesApi<'Candlestick'> | null = null
  spec: PlanSpec | null = null
  lastIndex = 0
  private readonly view = new PlanView(this)
  private requestUpdate: (() => void) | null = null

  attached(param: SeriesAttachedParameter<Time, 'Candlestick'>): void {
    this.chart = param.chart
    this.series = param.series
    this.requestUpdate = param.requestUpdate
  }

  detached(): void {
    this.chart = null
    this.series = null
    this.requestUpdate = null
  }

  setPlan(spec: PlanSpec | null, lastIndex: number): void {
    this.spec = spec
    this.lastIndex = lastIndex
    this.requestUpdate?.()
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view]
  }

  updateAllViews(): void {}
}
