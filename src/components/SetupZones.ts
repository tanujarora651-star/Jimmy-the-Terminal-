import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
  UTCTimestamp,
} from 'lightweight-charts'

interface ZoneSpec {
  createdAt: number
  entry: number
  sl: number
  tp1: number
  tp2?: number
  tp3?: number
}

class ZoneRenderer implements IPrimitivePaneRenderer {
  private readonly owner: SetupZones
  constructor(owner: SetupZones) {
    this.owner = owner
  }

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const chart = this.owner.chart
    const series = this.owner.series
    if (!chart || !series) return
    const specs = [...(this.owner.spec ? [{ spec: this.owner.spec, faint: false }] : []), ...this.owner.extras.map((spec) => ({ spec, faint: true }))]
    if (!specs.length) return
    target.useBitmapCoordinateSpace((scope) => {
      for (const item of specs) {
        const spec = item.spec
        const x = chart.timeScale().timeToCoordinate(Math.floor(spec.createdAt / 1000) as UTCTimestamp)
        const entryY = series.priceToCoordinate(spec.entry)
        const slY = series.priceToCoordinate(spec.sl)
        const tpY = series.priceToCoordinate(spec.tp1)
        const tp2Y = spec.tp2 != null ? series.priceToCoordinate(spec.tp2) : null
        const tp3Y = spec.tp3 != null ? series.priceToCoordinate(spec.tp3) : null
        if (entryY == null || slY == null) continue
        const left = Math.max(0, (x ?? 0) * scope.horizontalPixelRatio)
        const right = scope.bitmapSize.width
        const ctx = scope.context
        const paint = (a: number, b: number, color: string) => {
          const top = Math.min(a, b) * scope.verticalPixelRatio
          const height = Math.max(2, Math.abs(b - a) * scope.verticalPixelRatio)
          ctx.fillStyle = color
          ctx.fillRect(left, top, Math.max(0, right - left), height)
        }
        const fade = item.faint ? 0.45 : 1
        paint(entryY, slY, `rgba(255,59,107,${0.16 * fade})`)
        if (tpY != null) paint(entryY, tpY, `rgba(0,245,160,${0.16 * fade})`)
        if (tpY != null && tp2Y != null) paint(tpY, tp2Y, `rgba(0,245,160,${0.1 * fade})`)
        if (tp2Y != null && tp3Y != null) paint(tp2Y, tp3Y, `rgba(0,245,160,${0.06 * fade})`)
      }
    })
  }
}

class ZoneView implements IPrimitivePaneView {
  private readonly owner: SetupZones
  constructor(owner: SetupZones) {
    this.owner = owner
  }
  zOrder() {
    return 'bottom' as const
  }
  renderer() {
    return new ZoneRenderer(this.owner)
  }
}

export class SetupZones implements ISeriesPrimitive<Time> {
  chart: IChartApi | null = null
  series: ISeriesApi<'Candlestick'> | null = null
  spec: ZoneSpec | null = null
  extras: ZoneSpec[] = []
  private readonly view = new ZoneView(this)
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

  setSpec(spec: ZoneSpec | null, extras: ZoneSpec[] = []): void {
    this.spec = spec
    this.extras = extras
    this.requestUpdate?.()
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view]
  }

  updateAllViews(): void {
    this.requestUpdate?.()
  }
}
