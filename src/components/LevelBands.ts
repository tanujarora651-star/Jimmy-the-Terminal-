import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts'

export interface Band {
  top: number
  bottom: number
  color: string
}

class BandRenderer implements IPrimitivePaneRenderer {
  private readonly owner: LevelBands
  constructor(owner: LevelBands) {
    this.owner = owner
  }
  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const series = this.owner.series
    if (!series || !this.owner.bands.length) return
    target.useBitmapCoordinateSpace((scope) => {
      const ctx = scope.context
      for (const band of this.owner.bands) {
        const y1 = series.priceToCoordinate(band.top)
        const y2 = series.priceToCoordinate(band.bottom)
        if (y1 == null || y2 == null) continue
        const top = Math.min(y1, y2) * scope.verticalPixelRatio
        const height = Math.max(2, Math.abs(y2 - y1) * scope.verticalPixelRatio)
        ctx.fillStyle = band.color
        ctx.fillRect(0, top, scope.bitmapSize.width, height)
      }
    })
  }
}

class BandView implements IPrimitivePaneView {
  private readonly owner: LevelBands
  constructor(owner: LevelBands) {
    this.owner = owner
  }
  zOrder() {
    return 'bottom' as const
  }
  renderer() {
    return new BandRenderer(this.owner)
  }
}

export class LevelBands implements ISeriesPrimitive<Time> {
  chart: IChartApi | null = null
  series: ISeriesApi<'Candlestick'> | null = null
  bands: Band[] = []
  private readonly view = new BandView(this)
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

  setBands(bands: Band[]): void {
    this.bands = bands
    this.requestUpdate?.()
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.view]
  }

  updateAllViews(): void {
    this.requestUpdate?.()
  }
}
