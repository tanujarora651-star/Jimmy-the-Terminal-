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
  entry: number
  stop: number
  target: number
  /** A second target, when half is sold at the first. */
  target2?: number
  price: number
  /** ENTER: open to enter now. HOLD: already running. PLAN: nothing has happened yet, so it is drawn faint and grey. */
  mode: 'ENTER' | 'HOLD' | 'PLAN'
  /** For a plan, what has to happen first, in a few words. */
  note: string
  /** Draw it over the candles when there is no free space beside the last one. Without this it is left out there. */
  always?: boolean
  /** Half was sold at the first target, so `target` is the second one. */
  half?: boolean
  /** For a plan: faint green and red in place of grey. */
  tint?: boolean
  /** Decimals of its prices. Without it, as many as the size of the price asks for. */
  digits?: number
}

class PlanRenderer implements IPrimitivePaneRenderer {
  private readonly owner: PlanOverlay
  constructor(owner: PlanOverlay) {
    this.owner = owner
  }

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const { chart, series, spec, lastIndex } = this.owner
    this.owner.labels = []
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
      const free = width - lastX * hpr - 6 * hpr
      const over = free < 60 * hpr
      if (over && !spec.always) return
      const room = over ? Math.min(width, 150 * hpr) : free
      const left = width - room
      const long = spec.side === 'LONG'
      const entering = spec.mode === 'ENTER'
      const planned = spec.mode === 'PLAN'
      const [red, green, white] = planned && !spec.tint ? ['#8A94A6', '#8A94A6', '#F3F6FA'] : ['#FF3B6B', '#00F5A0', '#F3F6FA']
      const near = long ? spec.zone[1] : spec.zone[0]
      const top = y(spec.zone[1])
      const bottom = y(spec.zone[0])
      const stop = y(spec.stop)
      const goal = y(spec.target)
      const shown = (n: number) => n.toLocaleString('en-US', spec.digits != null ? { minimumFractionDigits: spec.digits, maximumFractionDigits: spec.digits } : { maximumFractionDigits: n >= 1000 ? 0 : n >= 20 ? 2 : n >= 1 ? 3 : 5 })
      const band = (a: number, b: number, fill: string) => {
        if (over) return
        ctx.fillStyle = fill
        ctx.fillRect(left, Math.min(a, b), room, Math.max(2 * vpr, Math.abs(a - b)))
      }
      ctx.save()
      band(long ? bottom : top, stop, planned ? (spec.tint ? 'rgba(255,59,107,0.10)' : 'rgba(138,148,166,0.07)') : 'rgba(255,59,107,0.20)')
      band(y(near), goal, planned ? (spec.tint ? 'rgba(0,245,160,0.05)' : 'rgba(138,148,166,0.04)') : 'rgba(0,245,160,0.10)')
      const dash = entering ? [] : [5 * hpr, 4 * hpr]
      ctx.setLineDash(dash)
      ctx.lineWidth = 1.5 * hpr
      ctx.fillStyle = 'rgba(243,246,250,0.16)'
      ctx.strokeStyle = '#F3F6FA'
      const h = Math.max(10 * vpr, bottom - top)
      const zoneTop = (top + bottom) / 2 - h / 2
      if (entering) {
        ctx.fillRect(left, zoneTop, room, h)
        ctx.strokeRect(left, zoneTop, room - hpr, h)
      }
      const line = (at: number, color: string) => {
        ctx.strokeStyle = color
        ctx.beginPath()
        ctx.moveTo(left, at)
        ctx.lineTo(width, at)
        ctx.stroke()
      }
      line(stop, red)
      line(goal, green)
      if (spec.target2) line(y(spec.target2), green)
      if (!entering) line(y(spec.entry), white)

      ctx.setLineDash([])
      ctx.font = `600 ${Math.round(10 * vpr)}px Inter, sans-serif`
      ctx.textBaseline = 'middle'
      const used: number[] = []
      const said: string[] = []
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
        said.push(text)
        this.owner.labels.push({ x, y: spot, w })
      }
      const word = long ? 'BUY' : 'SELL'
      const at = entering ? zoneTop + h / 2 : y(spec.entry)
      const start = entering ? `${word} ZONE ${shown(spec.zone[0])}–${shown(spec.zone[1])}${far(at)}` : planned ? `PLAN ${word} · ${spec.note} ${shown(spec.entry)}${far(at)}` : `${word} FROM ${shown(spec.entry)}${far(at)}`
      label(start, edge(at), white)
      label(`${planned ? 'PLANNED ' : ''}STOP ${shown(spec.stop)}${spec.mode === 'HOLD' && spec.half && spec.stop === spec.entry ? ' = ENTRY' : ''}${far(stop)}`, edge(stop), red)
      label(`${planned ? 'PLANNED ' : ''}TARGET${spec.target2 ? ' 1' : spec.half ? ' 2' : ''} ${shown(spec.target)}${far(goal)}`, edge(goal), green)
      if (spec.target2) label(`${planned ? 'PLANNED ' : ''}TARGET 2 ${shown(spec.target2)}${far(y(spec.target2))}`, edge(y(spec.target2)), green)
      ctx.restore()
      const pane = chart.chartElement().closest('[data-chart-pane]')
      if (pane instanceof HTMLElement) pane.dataset.planLabels = said.join('|')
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
  /** Where its labels were painted last, so that others can keep clear of them. */
  labels: { x: number; y: number; w: number }[] = []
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
