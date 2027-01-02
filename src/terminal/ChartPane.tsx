import { useEffect, useRef, useState } from 'react'
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  PriceScaleMode,
  TickMarkType,
  createTextWatermark,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { Candle } from '../core/events'
import type { SetupRecord } from '../core/setup'
import { SetupZones } from '../components/SetupZones'
import { PlanOverlay, type PlanSpec } from '../components/PlanOverlay'
import { ChartOverlays } from '../components/ChartOverlays'
import { PrimeLayer, type PrimeDrawing } from '../components/PrimeLayer'
import { buildOverlayModel } from '../core/overlays'
import { PANES, type PaneId } from '../core/prime/indicators'
import { rangeOf, viewOf, type View } from '../core/layout'
import { sanitizeCandles } from '../venues/bars'
import { formatPrice, priceDigits } from '../venues/tfguard'

const PLAN_LINE = 'plan'

export interface TradeMark {
  time: number
  kind: 'BUY' | 'SELL' | 'EXIT'
  /** An exit is drawn on the side away from the entry arrow. */
  above: boolean
  text: string
  color: string
}

export interface OverlayFlags {
  blackbox: boolean
  zones: boolean
  fvg: boolean
  levels: boolean
  trendlines: boolean
  patterns: boolean
  liquidity: boolean
  volProfile: boolean
  ema: boolean
  setup: boolean
  plan: boolean
}

/**
 * A chart whose parts are all switched on their own, and which remembers how it was left. Only PRIME passes this.
 * Without it the chart works exactly as the older terminal knows it.
 */
export interface OwnLayout {
  /** Drawn on the price in place of the older terminal's levels. */
  draw: PrimeDrawing
  /** One entry for each panel to show below the price. */
  panes: Partial<Record<PaneId, { time: number; value: number; color?: string }[]>>
  titles: Record<PaneId, string>
  sizes: Partial<Record<PaneId, number>>
  onSizes: (sizes: Partial<Record<PaneId, number>>) => void
  grid: boolean
  log: boolean
  /** Which saved view this chart is, and the view itself if there is one. */
  where: string
  view: View | null
  onView: (where: string, view: View | null) => void
  /** Goes up when a view was chosen elsewhere and the chart has to move to it. */
  moved: number
}
export const PANE_SHARE = 0.22

export function ChartPane({
  chartKey,
  chartSym,
  candles,
  setup,
  extraSetups = [],
  liqPrices,
  cvd,
  oi,
  funding,
  overlays,
  showSubPanes,
  expanded,
  onExpand,
  boxStatus,
  plan,
  planStatus,
  trades,
  own,
}: {
  own?: OwnLayout
  /** Past entries and exits, marked on their candles. */
  trades?: TradeMark[]
  plan: PlanSpec | null
  planStatus: string
  boxStatus: string
  chartKey: string
  chartSym: string
  candles: Candle[]
  setup: SetupRecord | null
  extraSetups?: SetupRecord[]
  liqPrices: number[]
  cvd: number[]
  oi: { time: number; value: number }[]
  funding: { time: number; value: number }[]
  overlays: OverlayFlags
  showSubPanes: boolean
  expanded: boolean
  onExpand: () => void
}) {
  const planShown = overlays.plan ? plan : null
  const planSpecRef = useRef(planShown)
  planSpecRef.current = planShown
  const planRef = useRef<PlanOverlay | null>(null)
  const setupRef = useRef(setup)
  setupRef.current = setup
  const setupLinesRef = useRef(overlays.setup)
  setupLinesRef.current = overlays.setup
  const wrap = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const cvdRef = useRef<ISeriesApi<'Line'> | null>(null)
  const oiRef = useRef<ISeriesApi<'Line'> | null>(null)
  const fundRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const zonesRef = useRef<SetupZones | null>(null)
  const overlayRef = useRef<ChartOverlays | null>(null)
  const primeRef = useRef<PrimeLayer | null>(null)
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const tradesRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const loadedKeyRef = useRef('')
  const lastRenderedTimeRef = useRef(0)
  const renderedTimesRef = useRef<Set<number>>(new Set())
  const oiSigRef = useRef('')
  const [resetTick, setResetTick] = useState(0)
  const [picked, setPicked] = useState('')
  const ownRef = useRef(own)
  ownRef.current = own
  const panesRef = useRef(new Map<PaneId, ISeriesApi<'Line'> | ISeriesApi<'Histogram'>>())
  // Only a hand on the chart makes a view worth keeping. New candles and a new size also move it, but nobody asked for that.
  const handRef = useRef(0)
  const pendingRef = useRef<{ where: string; view: View; timer: number } | null>(null)
  const keepView = () => {
    const p = pendingRef.current
    if (!p) return
    window.clearTimeout(p.timer)
    pendingRef.current = null
    ownRef.current?.onView(p.where, p.view)
  }
  const noteView = () => {
    const range = chartRef.current?.timeScale().getVisibleLogicalRange()
    const now = ownRef.current
    if (!range || !now || Date.now() > handRef.current || !renderedTimesRef.current.size) return
    if (pendingRef.current) window.clearTimeout(pendingRef.current.timer)
    pendingRef.current = { where: now.where, view: viewOf(range, renderedTimesRef.current.size), timer: window.setTimeout(keepView, 250) }
  }
  const showLatest = (chart: IChartApi, count: number) => {
    handRef.current = 0
    const view = ownRef.current?.view
    if (view) {
      chart.timeScale().setVisibleLogicalRange(rangeOf(view, count))
      chart.priceScale('right').applyOptions({ autoScale: true })
      return
    }
    if (ownRef.current && window.innerWidth >= 1024) chart.timeScale().setVisibleLogicalRange({ from: count - 130, to: count + 26 })
    // 180 bars on a phone are about 1.5px wide each, so open on the most recent ones.
    else if (window.innerWidth < 1024 && count > 70) chart.timeScale().setVisibleLogicalRange(planSpecRef.current ? { from: count - 46, to: count + 24 } : { from: count - 64, to: count + 5 })
    else chart.timeScale().fitContent()
    chart.priceScale('right').applyOptions({ autoScale: true })
  }

  useEffect(() => {
    if (!wrap.current) return
    const chart = createChart(wrap.current, {
      layout: { background: { type: ColorType.Solid, color: '#05070D' }, textColor: '#8A94A6', fontFamily: 'JetBrains Mono, monospace', fontSize: window.innerWidth < 768 ? 10 : 11 },
      grid: { vertLines: { color: 'rgba(148,163,184,0.06)' }, horzLines: { color: 'rgba(148,163,184,0.06)' } },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.07)', autoScale: true, scaleMargins: { top: trades ? 0.22 : 0.08, bottom: 0.08 } },
      localization: { timeFormatter: (time: Time) => localTime(time, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) },
      timeScale: { borderColor: 'rgba(255,255,255,0.07)', timeVisible: true, tickMarkFormatter: formatTick },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true } },
      autoSize: false,
      width: Math.max(1, wrap.current.clientWidth),
      height: Math.max(1, wrap.current.clientHeight),
    })
    const observer = new ResizeObserver(() => {
      if (!wrap.current || !chartRef.current) return
      const width = Math.max(1, Math.min(wrap.current.clientWidth, window.innerWidth))
      const height = Math.max(1, wrap.current.clientHeight)
      chartRef.current.applyOptions({ width, height })
    })
    observer.observe(wrap.current)
    const candlesSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#00F5A0',
      downColor: '#FF3B6B',
      wickUpColor: '#00F5A0',
      wickDownColor: '#FF3B6B',
      borderVisible: false,
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
        const res = original()
        // A setup whose lines are switched off must not stretch the scale either.
        const locked = setupLinesRef.current ? setupRef.current : null
        const next = planSpecRef.current
        if (!res?.priceRange || (!locked && !next)) return res
        const mid = (res.priceRange.minValue + res.priceRange.maxValue) / 2
        const levels = (locked ? [locked.entry, locked.sl, locked.tps[0]] : []).filter((price) => mid > 0 && Math.abs(price - mid) / mid <= 0.2)
        // The candles come first: a plan level stretches the scale only while they keep most of the height.
        if (next) {
          const { minValue, maxValue } = res.priceRange
          const room = (maxValue - minValue) * 1.7
          let [low, high] = [minValue, maxValue]
          for (const price of [next.entry, ...(next.mode === 'ENTER' ? next.zone : []), next.stop, ...(next.fit ? [next.target] : [])]) {
            const [l, h] = [Math.min(low, price), Math.max(high, price)]
            if (h - l > room) continue
            ;[low, high] = [l, h]
            levels.push(price)
          }
        }
        if (!levels.length) return res
        return {
          priceRange: {
            minValue: Math.min(res.priceRange.minValue, ...levels),
            maxValue: Math.max(res.priceRange.maxValue, ...levels),
          },
        }
      },
    })
    const zones = new SetupZones()
    const overlaysPrim = new ChartOverlays()
    candlesSeries.attachPrimitive(zones)
    candlesSeries.attachPrimitive(overlaysPrim)
    const planPrim = new PlanOverlay()
    candlesSeries.attachPrimitive(planPrim)
    planRef.current = planPrim
    if (ownRef.current) {
      primeRef.current = new PrimeLayer()
      primeRef.current.plan = planPrim
      candlesSeries.attachPrimitive(primeRef.current)
    }
    markersRef.current = createSeriesMarkers(candlesSeries, [])
    tradesRef.current = createSeriesMarkers(candlesSeries, [])
    if (showSubPanes) {
      const cvdPane = chart.addPane()
      const oiPane = chart.addPane()
      chart.panes()[0]?.setStretchFactor(0.68)
      cvdPane.setStretchFactor(0.16)
      oiPane.setStretchFactor(0.16)
      const cvdSeries = cvdPane.addSeries(LineSeries, { color: '#00F5A0', lineWidth: 1, priceLineVisible: false })
      cvdSeries.createPriceLine({ price: 0, color: '#8B949E', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' })
      const oiSeries = oiPane.addSeries(LineSeries, { color: '#8B949E', lineWidth: 2, priceLineVisible: false, lastValueVisible: false })
      const fundSeries = oiPane.addSeries(HistogramSeries, { priceLineVisible: false, priceScaleId: 'fund', base: 0 })
      oiPane.priceScale('fund').applyOptions({ scaleMargins: { top: 0.2, bottom: 0.1 } })
      cvdRef.current = cvdSeries
      oiRef.current = oiSeries
      fundRef.current = fundSeries
    } else {
      cvdRef.current = null
      oiRef.current = null
      fundRef.current = null
    }
    const publishRange = () => {
      const range = chart.timeScale().getVisibleRange()
      if (range && wrap.current) wrap.current.dataset.visibleRange = `${String(range.from)}:${String(range.to)}`
      const logical = chart.timeScale().getVisibleLogicalRange()
      if (logical && wrap.current) wrap.current.dataset.logicalRange = `${logical.from.toFixed(2)}:${logical.to.toFixed(2)}`
    }
    chart.timeScale().subscribeVisibleTimeRangeChange(publishRange)
    chart.timeScale().subscribeVisibleLogicalRangeChange(noteView)
    chartRef.current = chart
    candleRef.current = candlesSeries
    zonesRef.current = zones
    overlayRef.current = overlaysPrim
    chart.subscribeClick((ev) => {
      if (!ev.point) return
      const id = overlaysPrim.boxAt(ev.point.x, ev.point.y)
      setPicked((now) => (id && id !== now ? id : ''))
    })
    loadedKeyRef.current = ''
    oiSigRef.current = ''
    return () => {
      observer.disconnect()
      keepView()
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(noteView)
      panesRef.current.clear()
      chart.timeScale().unsubscribeVisibleTimeRangeChange(publishRange)
      chart.remove()
      chartRef.current = null
    }
  }, [showSubPanes])

  useEffect(() => {
    const series = candleRef.current
    const chart = chartRef.current
    const clean = sanitizeCandles(candles)
    if (!series || !chart || !clean.length) return
    const bars = clean.map((c) => ({ time: Math.floor(c.time / 1000) as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close }))
    const step = clean.length > 1 ? clean[1]!.time - clean[0]!.time : 0
    const loadKey = `${chartKey}:${step}`
    const fresh = loadedKeyRef.current !== loadKey
    const paintAll = () => {
      series.setData(bars)
      renderedTimesRef.current = new Set(bars.map((bar) => Number(bar.time)))
      lastRenderedTimeRef.current = Number(bars[bars.length - 1]?.time ?? 0)
    }
    if (fresh) {
      handRef.current = 0
      try {
        paintAll()
      } catch {
        try {
          series.setData([])
          paintAll()
        } catch {
          return
        }
      }
      const times = clean.map((c) => Math.floor(c.time / 1000) as UTCTimestamp)
      try {
        cvdRef.current?.setData(times.map((time, i) => ({ time, value: cvd[i] ?? 0 })))
      } catch {
        /* cvd pane optional */
      }
      const oiLine = alignOi(clean, oi)
      if (oiLine.length) {
        oiRef.current?.setData(oiLine)
        oiSigRef.current = `${oi.length}:${oi[0]?.value ?? 0}:${oi[oi.length - 1]?.value ?? 0}`
      }
      const from = clean[0]!.time
      const to = clean[clean.length - 1]!.time + 4 * 60 * 60_000
      const fundLine = uniqueSeries(funding.filter((p) => p.time >= from && p.time <= to))
      try {
        fundRef.current?.setData(
          (fundLine.length ? fundLine : uniqueSeries([{ time: clean[clean.length - 1]!.time, value: funding[funding.length - 1]?.value ?? 0 }])).map((p) => ({
            ...p,
            color: p.value >= 0 ? '#00F5A0' : '#FF3B6B',
          })),
        )
      } catch {
        /* funding pane optional */
      }
      showLatest(chart, bars.length)
      loadedKeyRef.current = loadKey
      if (wrap.current) {
        wrap.current.dataset.barMs = String(step)
        wrap.current.dataset.chartKey = chartKey
        wrap.current.dataset.barCount = String(clean.length)
        wrap.current.dataset.lastClose = String(clean[clean.length - 1]?.close ?? '')
      }
    } else {
      if (wrap.current) {
        wrap.current.dataset.barMs = String(step)
        wrap.current.dataset.chartKey = chartKey
        wrap.current.dataset.barCount = String(clean.length)
        wrap.current.dataset.lastClose = String(clean[clean.length - 1]?.close ?? '')
      }
      const last = bars[bars.length - 1]!
      const lastTime = Number(last.time)
      const rendered = renderedTimesRef.current
      const oldest = Math.min(...rendered)
      const hasGap = bars.slice(0, -1).some((bar) => Number(bar.time) > oldest && !rendered.has(Number(bar.time)))
      try {
        if (hasGap) cvdRef.current?.setData(clean.map((c, i) => ({ time: Math.floor(c.time / 1000) as UTCTimestamp, value: cvd[i] ?? 0 })))
        if (!hasGap && lastTime >= lastRenderedTimeRef.current) {
          series.update(last)
          rendered.add(lastTime)
          lastRenderedTimeRef.current = lastTime
        } else {
          paintAll()
        }
      } catch {
        try {
          paintAll()
        } catch {
          /* chart will recover on the next full load */
        }
      }
      try {
        cvdRef.current?.update({ time: lastTime as UTCTimestamp, value: cvd[cvd.length - 1] ?? 0 })
      } catch {
        /* older cvd point */
      }
      const oiLine = alignOi(clean, oi)
      const oiSig = `${oi.length}:${oi[0]?.value ?? 0}:${oi[oi.length - 1]?.value ?? 0}`
      if (oiLine.length && oiSig !== oiSigRef.current) {
        oiRef.current?.setData(oiLine)
        oiSigRef.current = oiSig
      } else if (oiLine.length) {
        const lastOi = oiLine[oiLine.length - 1]!
        try {
          oiRef.current?.update(lastOi)
        } catch {
          /* keep the filled history */
        }
      }
      const lastFund = funding[funding.length - 1]
      if (lastFund) {
        try {
          fundRef.current?.update({
            time: Math.floor((lastFund.time < 1e12 ? lastFund.time * 1000 : lastFund.time) / 1000) as UTCTimestamp,
            value: lastFund.value,
            color: lastFund.value >= 0 ? '#00F5A0' : '#FF3B6B',
          })
        } catch {
          /* older history point */
        }
      }
    }
  }, [chartKey, candles, cvd, oi, funding, showSubPanes])

  // Panels below the price. Each has its own series, and the candles are not touched when one comes or goes.
  const paneIds = own ? PANES.filter((id) => own.panes[id]) : []
  const paneKey = paneIds.join()
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !own) return
    for (const series of panesRef.current.values()) chart.removeSeries(series)
    panesRef.current.clear()
    for (const id of paneIds) {
      const at = panesRef.current.size + 1
      const line = { lineWidth: 1, priceLineVisible: false } as const
      const bars = { priceLineVisible: false, base: 0 }
      const series = id === 'volume' ? chart.addSeries(HistogramSeries, { ...bars, priceFormat: { type: 'volume' } }, at)
        : id === 'funding' ? chart.addSeries(HistogramSeries, { ...bars, priceFormat: { type: 'custom', minMove: 0.000001, formatter: (x: number) => `${(x * 100).toFixed(4)}%` } }, at)
          : chart.addSeries(LineSeries, id === 'rsi'
            ? { ...line, color: '#8B5CF6', priceFormat: { type: 'price', precision: 1, minMove: 0.1 }, autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) }
            : { ...line, color: id === 'cvd' ? '#00F5A0' : '#8B949E', priceFormat: { type: 'volume' } }, at)
      for (const price of id === 'rsi' ? [30, 70] : id === 'cvd' ? [0] : []) series.createPriceLine({ price, color: '#8B949E', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' })
      panesRef.current.set(id, series)
      if (id === 'rsi') series.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.08 } })
      const pane = chart.panes()[at]!
      createTextWatermark(pane, { horzAlign: 'left', vertAlign: 'top', lines: [{ text: own.titles[id], color: '#8A94A6', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }] })
    }
  }, [paneKey, own === undefined])
  useEffect(() => {
    if (!own) return
    for (const [id, series] of panesRef.current) series.setData((own.panes[id] ?? []).map((p) => ({ time: Math.floor(p.time / 1000) as UTCTimestamp, value: p.value, ...(p.color ? { color: p.color } : {}) })))
    if (wrap.current) wrap.current.dataset.panes = paneIds.map((id) => `${id}:${own.panes[id]!.length}`).join()
  }, [paneKey, own?.panes])
  const sizeKey = JSON.stringify(own?.sizes ?? {})
  useEffect(() => {
    const panes = chartRef.current?.panes() ?? []
    if (!own) return
    panes[0]?.setStretchFactor(1)
    paneIds.forEach((id, i) => panes[i + 1]?.setStretchFactor(own.sizes[id] ?? PANE_SHARE))
  }, [paneKey, sizeKey])
  useEffect(() => {
    if (!own) return
    chartRef.current?.applyOptions({ layout: { panes: { separatorColor: 'rgba(148,163,184,0.25)', separatorHoverColor: 'rgba(0,217,255,0.2)', enableResize: true } }, grid: { vertLines: { visible: own.grid }, horzLines: { visible: own.grid } } })
    chartRef.current?.priceScale('right').applyOptions({ mode: own.log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal })
  }, [own?.grid, own?.log])
  useEffect(() => {
    if (!own?.moved || !chartRef.current || !renderedTimesRef.current.size) return
    showLatest(chartRef.current, renderedTimesRef.current.size)
  }, [own?.moved])
  useEffect(() => {
    const el = wrap.current
    if (!el || !own) return
    const down = () => { handRef.current = Infinity }
    // A flick keeps rolling for a moment after the finger has left.
    const up = () => {
      if (handRef.current !== Infinity) return
      handRef.current = Date.now() + 1500
      const now = ownRef.current
      const panes = chartRef.current?.panes() ?? []
      const price = panes[0]?.getStretchFactor() ?? 0
      if (!now || !(price > 0)) return
      const shares = [...panesRef.current.keys()].map((id, i) => [id, Math.round((panes[i + 1]!.getStretchFactor() / price) * 1000) / 1000] as const)
      if (shares.some(([id, share]) => Math.abs(share - (now.sizes[id] ?? PANE_SHARE)) > 0.002)) now.onSizes({ ...now.sizes, ...Object.fromEntries(shares) })
    }
    const wheel = () => { handRef.current = Date.now() + 500 }
    const hide = () => keepView()
    el.addEventListener('mousedown', down, true)
    el.addEventListener('touchstart', down, { capture: true, passive: true })
    window.addEventListener('mouseup', up)
    window.addEventListener('touchend', up)
    window.addEventListener('touchcancel', up)
    el.addEventListener('wheel', wheel, { capture: true, passive: true })
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', hide)
    return () => {
      el.removeEventListener('mousedown', down, true)
      el.removeEventListener('touchstart', down, { capture: true })
      window.removeEventListener('mouseup', up)
      window.removeEventListener('touchend', up)
      window.removeEventListener('touchcancel', up)
      el.removeEventListener('wheel', wheel, { capture: true })
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [own === undefined])

  // Tapping a black box shows its plan on the chart. Tapping again, or elsewhere, hides it.
  const pickedBox = picked ? (overlayRef.current?.model?.boxes.find((box) => box.id === picked) ?? null) : null
  useEffect(() => setPicked(''), [chartKey, showSubPanes])
  useEffect(() => {
    const series = candleRef.current
    overlayRef.current?.pick(picked)
    if (!series || !pickedBox) return
    const line = (price: number, color: string, title: string) => series.createPriceLine({ price, color, lineWidth: 2, axisLabelVisible: true, title })
    const lines = [line(pickedBox.entry, '#F3F6FA', 'BOX'), line(pickedBox.stop, '#FF3B6B', 'BOX SL'), line(pickedBox.target, '#00F5A0', 'BOX TP')]
    return () => {
      if (candleRef.current !== series || !chartRef.current) return
      for (const row of lines) series.removePriceLine(row)
    }
  }, [picked, showSubPanes])

  // Cheap coins need more decimals on the price axis.
  useEffect(() => {
    const precision = Math.max(2, priceDigits(chartSym))
    candleRef.current?.applyOptions({ priceFormat: { type: 'price', precision, minMove: Number((10 ** -precision).toFixed(precision)) } })
  }, [chartSym, showSubPanes])

  // The plan sits to the right of the last candle and moves only when the plan or the last candle does.
  const planKey = planShown ? [planShown.side, ...planShown.zone, planShown.stop, planShown.target, planShown.target2 ?? '', planShown.mode, planShown.note, planShown.name ?? '', ...(planShown.more ?? []).map((m) => `${m.text}${m.entry}`)].join('|') : ''
  useEffect(() => {
    planRef.current?.setPlan(planShown, sanitizeCandles(candles).length - 1)
  }, [planKey, planShown?.price, candles.length, candles.at(-1)?.time, chartKey, showSubPanes])
  useEffect(() => {
    const series = candleRef.current
    const spec = planSpecRef.current
    if (!series || !spec) return
    const lines = ([[spec.stop, spec.mode === 'PLAN' ? '#5B6473' : '#FF3B6B'], [spec.entry, '#F3F6FA'], [spec.target, spec.mode === 'PLAN' ? '#5B6473' : '#00F5A0']] as const).filter((_, i) => !(i === 0 && spec.noStop) && !(i === 2 && spec.runs)).map(([price, color]) =>
      series.createPriceLine({ price, color, lineVisible: false, lineWidth: 1, axisLabelVisible: true, title: '', id: PLAN_LINE }),
    )
    return () => {
      for (const row of lines) {
        if (candleRef.current === series && chartRef.current) series.removePriceLine(row)
      }
    }
  }, [planKey, chartKey, showSubPanes])
  const tradeKey = (trades ?? []).map((m) => `${m.time}${m.kind}${m.text}`).join()
  useEffect(() => {
    const times = new Set(sanitizeCandles(candles).map((c) => c.time))
    tradesRef.current?.setMarkers((trades ?? []).filter((m) => times.has(m.time)).sort((a, b) => a.time - b.time).map((m) => ({
      time: Math.floor(m.time / 1000) as UTCTimestamp,
      position: m.above ? 'aboveBar' as const : 'belowBar' as const,
      color: m.color,
      shape: m.kind === 'BUY' ? 'arrowUp' as const : m.kind === 'SELL' ? 'arrowDown' as const : 'circle' as const,
      text: m.text,
    })))
  }, [tradeKey, candles.length, candles.at(-1)?.time, chartKey, showSubPanes])
  // Make room for the plan when it first appears on this chart.
  const hasPlan = Boolean(planShown)
  useEffect(() => {
    if (own?.view || pendingRef.current) return
    if (hasPlan && chartRef.current && candles.length) showLatest(chartRef.current, sanitizeCandles(candles).length)
  }, [hasPlan, chartKey])

  useEffect(() => {
    if (resetTick === 0) return
    if (own) {
      if (pendingRef.current) window.clearTimeout(pendingRef.current.timer)
      pendingRef.current = null
      own.onView(own.where, null)
      ownRef.current = { ...own, view: null }
    }
    if (chartRef.current) showLatest(chartRef.current, sanitizeCandles(candles).length)
  }, [resetTick])

  // Inside the page a vertical swipe scrolls the page. Once the price scale has been stretched, or in
  // full screen, the chart takes it instead so the candles can be moved up and down.
  const [stretched, setStretched] = useState(false)
  const pagePan = !expanded && !stretched && window.innerWidth < 1024
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const check = () => window.setTimeout(() => {
      if (chartRef.current) setStretched(!chartRef.current.priceScale('right').options().autoScale)
    }, 0)
    // iOS Safari would otherwise zoom the whole page on a pinch.
    const stop = (ev: Event) => ev.preventDefault()
    el.addEventListener('touchend', check)
    el.addEventListener('mouseup', check)
    el.addEventListener('dblclick', check)
    el.addEventListener('gesturestart', stop)
    check()
    return () => {
      el.removeEventListener('touchend', check)
      el.removeEventListener('mouseup', check)
      el.removeEventListener('dblclick', check)
      el.removeEventListener('gesturestart', stop)
    }
  }, [showSubPanes, chartKey, resetTick])
  // The library uses vertTouchDrag for both the candles and the price scale, so turning it off to let the
  // page scroll would also stop the scale from stretching. Choose per touch, by where the finger lands.
  const pagePanRef = useRef(pagePan)
  pagePanRef.current = pagePan
  const vertRef = useRef<boolean | null>(null)
  useEffect(() => {
    vertRef.current = null
    const el = wrap.current
    if (!el) return
    const onTouch = (ev: TouchEvent) => {
      const chart = chartRef.current
      if (!chart || !(ev.target instanceof Element)) return
      const cell = ev.target.closest('td')
      const onScale = Boolean(cell && !cell.nextElementSibling)
      const own = onScale || !pagePanRef.current || ev.touches.length > 1
      if (vertRef.current === own) return
      vertRef.current = own
      chart.applyOptions({ handleScroll: { vertTouchDrag: own } })
    }
    el.addEventListener('touchstart', onTouch, { capture: true, passive: true })
    return () => el.removeEventListener('touchstart', onTouch, { capture: true })
  }, [showSubPanes])

  // Everything below is drawn from closed candles, so it changes once per bar instead of on every trade.
  const closed = candles.slice(0, -1)
  const drawKey = [
    chartKey,
    candles.length,
    candles[0]?.time,
    candles.at(-1)?.time,
    closed.at(-1)?.close,
    setup?.id,
    setup?.entry,
    setup?.sl,
    extraSetups.map((row) => row.id).join(),
    overlays.liquidity ? liqPrices.map((px) => px.toFixed(0)).join() : '',
  ].join('|')

  useEffect(() => {
    const series = candleRef.current
    const clean = sanitizeCandles(candles)
    if (!series || !clean.length) return
    for (const line of series.priceLines()) if (!line.options().title.startsWith('BOX') && line.options().id !== PLAN_LINE) series.removePriceLine(line)
    const lastClose = clean[clean.length - 1]?.close ?? 0
    const fits = (row: SetupRecord) => lastClose > 0 && row.sym === chartSym && [row.entry, row.sl, row.tps[0]].every((price) => Math.abs(price - lastClose) / lastClose <= 0.2)
    if (overlays.setup && setup && fits(setup)) {
      zonesRef.current?.setSpec(
        { createdAt: setup.createdAt, entry: setup.entry, sl: setup.sl, tp1: setup.tps[0], tp2: setup.tps[1], tp3: setup.tps[2] },
        extraSetups.filter((row) => row.id !== setup.id && fits(row)).map((row) => ({ createdAt: row.createdAt, entry: row.entry, sl: row.sl, tp1: row.tps[0], tp2: row.tps[1], tp3: row.tps[2] })),
      )
      series.createPriceLine({ price: setup.entry, color: '#F3F6FA', lineWidth: 1, axisLabelVisible: true, title: 'ENTRY' })
      series.createPriceLine({ price: setup.sl, color: '#FF3B6B', lineWidth: 1, axisLabelVisible: true, title: 'SL' })
      series.createPriceLine({ price: setup.tps[0], color: '#00F5A0', lineWidth: 1, axisLabelVisible: true, title: 'TP1' })
      series.createPriceLine({ price: setup.tps[1], color: '#00F5A0', lineWidth: 1, axisLabelVisible: true, title: 'TP2' })
      series.createPriceLine({ price: setup.tps[2], color: '#00C984', lineWidth: 1, axisLabelVisible: true, title: 'TP3' })
    } else zonesRef.current?.setSpec(null)
    if (wrap.current) {
      const drawn = series.priceLines().map((line) => line.options().price).filter((price) => Number.isFinite(price))
      wrap.current.dataset.priceLines = drawn.join(',')
    }
    if (overlays.liquidity) {
      for (const px of liqPrices) series.createPriceLine({ price: px, color: '#FFB800', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' })
    }
    if (ownRef.current) return
    const overlayTimer = window.setTimeout(() => {
    try {
      const settled = clean.length > 1 ? clean.slice(0, -1) : clean
      const model = buildOverlayModel(settled)
      overlayRef.current?.setModel(model, { ...overlays, plan: Boolean(planSpecRef.current) }, settled)
      const times = new Set(clean.map((c) => Math.floor(c.time / 1000)))
      const breaks = overlays.patterns
        ? model.structure.slice(-2).map((s) => ({
            time: Math.floor(s.time / 1000) as UTCTimestamp,
            position: (s.side === 'bull' ? 'belowBar' : 'aboveBar') as 'belowBar' | 'aboveBar',
            color: s.side === 'bull' ? '#00F5A0' : '#FF3B6B',
            shape: (s.side === 'bull' ? 'arrowUp' : 'arrowDown') as 'arrowUp' | 'arrowDown',
            text: s.kind,
          }))
        : []
      const sweeps = overlays.liquidity && !overlays.patterns
          ? model.liquidity.filter((m) => m.kind === 'SWEEP').slice(-3).map((m) => ({
              time: Math.floor(m.time / 1000) as UTCTimestamp,
              position: 'aboveBar' as const,
              color: '#FFB800',
              shape: 'circle' as const,
              text: 'SWEEP',
            }))
          : []
      markersRef.current?.setMarkers([...breaks, ...sweeps].filter((m) => times.has(Number(m.time))).sort((a, b) => Number(a.time) - Number(b.time)))
    } catch {
      overlayRef.current?.setModel(null, overlays, clean)
    }
    }, 0)
    return () => window.clearTimeout(overlayTimer)
  }, [drawKey, overlays, chartSym, showSubPanes, hasPlan])
  useEffect(() => {
    const times = sanitizeCandles(candles).map((c) => c.time)
    if (own) primeRef.current?.set(own.draw, times, times.length > 1 ? times[1]! - times[0]! : 1)
  }, [own?.draw, candles.length, candles.at(-1)?.time, chartKey, showSubPanes])

  const zoom = (factor: number) => {
    handRef.current = Date.now() + 500
    zoomChart(chartRef.current, factor)
    noteView()
  }

  return (
    <div className="relative h-full w-full min-w-0 max-w-full overflow-hidden">
      <div ref={wrap} data-chart-pane="1" data-chart-sym={chartSym} data-page-pan={pagePan ? '1' : '0'} className="h-full w-full min-w-0 max-w-full overflow-hidden" />
      {((own || overlays.plan) && planStatus) || (boxStatus && overlays.blackbox) ? (
        <div data-box-status="1" className={`pointer-events-none absolute left-2 z-10 rounded-md bg-black/75 px-2 py-1 text-[11px] font-semibold leading-tight text-[#F3F6FA] ${expanded ? 'top-[calc(3rem+env(safe-area-inset-top))]' : 'top-12'}`}>
          {(own || overlays.plan) && planStatus ? <div data-plan-status="1">{planStatus}</div> : null}
          {boxStatus && overlays.blackbox ? <div className="mt-0.5 font-normal text-[#8A94A6]">{planShown ? 'Box: ' : ''}{boxStatus}</div> : null}
        </div>
      ) : null}
      {pickedBox ? (
        <div data-box-popup="1" className="pointer-events-none absolute inset-x-2 bottom-9 z-20 rounded-xl border border-white/20 bg-black/90 px-3 py-2 text-xs">
          <div className="flex justify-between font-semibold">
            <span className={pickedBox.state === 'BUY' ? 'text-[#00F5A0]' : 'text-[#FF3B6B]'}>{pickedBox.state} on tap</span>
            <span className="text-[#8A94A6]">{pickedBox.tapTime ? 'Tapped' : 'Not active, waiting for tap'}</span>
          </div>
            <div className="num mt-1 flex justify-between text-[11px]">
              <span>Entry {formatPrice(chartSym, pickedBox.entry)}</span>
              <span>SL {formatPrice(chartSym, pickedBox.stop)}</span>
              <span>TP {formatPrice(chartSym, pickedBox.target)}</span>
            </div>
        </div>
      ) : null}
      <div className={`absolute left-2 z-10 flex gap-1 ${expanded ? 'top-[calc(0.5rem+env(safe-area-inset-top))]' : 'top-2'}`} data-chart-toolbar="1">
        <button className="glass h-8 w-8 rounded-full text-[14px] text-[#F3F6FA]" onClick={() => zoom(1.25)} aria-label="Zoom out">−</button>
        <button className="glass h-8 w-8 rounded-full text-[14px] text-[#F3F6FA]" onClick={() => zoom(0.75)} aria-label="Zoom in">+</button>
        <button className="glass h-8 rounded-full px-3 text-[11px] text-[#8A94A6]" onClick={() => setResetTick((n) => n + 1)}>Reset</button>
        <button className="glass h-8 rounded-full px-3 text-[11px] text-[#8A94A6] lg:hidden" onClick={onExpand}>{expanded ? 'Close' : 'Expand'}</button>
      </div>
    </div>
  )
}

function localTime(time: Time, options: Intl.DateTimeFormatOptions): string {
  return new Date(Number(time) * 1000).toLocaleString(undefined, options)
}

/** Axis labels in the viewer's own time zone. The library defaults to UTC. */
function formatTick(time: Time, type: TickMarkType): string {
  if (type === TickMarkType.Time || type === TickMarkType.TimeWithSeconds) return localTime(time, { hour: '2-digit', minute: '2-digit', hour12: false })
  if (type === TickMarkType.DayOfMonth) return localTime(time, { day: 'numeric', month: 'short' })
  if (type === TickMarkType.Month) return localTime(time, { month: 'short' })
  return localTime(time, { year: 'numeric' })
}

function zoomChart(chart: IChartApi | null, factor: number) {
  const range = chart?.timeScale().getVisibleLogicalRange()
  if (!chart || !range) return
  const span = (range.to - range.from) * factor
  chart.timeScale().setVisibleLogicalRange({ from: range.to - span, to: range.to })
  const next = chart.timeScale().getVisibleLogicalRange()
  const wrap = chart.chartElement().closest('[data-chart-pane]')
  if (next && wrap instanceof HTMLElement) wrap.dataset.logicalRange = `${next.from.toFixed(2)}:${next.to.toFixed(2)}`
}

function alignOi(candles: Candle[], oi: { time: number; value: number }[]) {
  const points = oi
    .map((p) => ({ time: p.time > 0 && p.time < 1e12 ? p.time * 1000 : p.time, value: p.value }))
    .filter((p) => p.time && Number.isFinite(p.value) && p.value > 0)
    .sort((a, b) => a.time - b.time)
  if (!points.length || !candles.length) return []
  let idx = 0
  let last = points[0]!.value
  return candles.map((candle) => {
    while (idx < points.length && points[idx]!.time <= candle.time) {
      last = points[idx]!.value
      idx += 1
    }
    return { time: Math.floor(candle.time / 1000) as UTCTimestamp, value: last }
  })
}

function uniqueSeries(rows: { time: number; value: number }[]) {
  const map = new Map<number, number>()
  for (const row of rows) {
    const ms = row.time > 0 && row.time < 1e12 ? row.time * 1000 : row.time
    const time = Math.floor(ms / 1000)
    if (time && Number.isFinite(row.value)) map.set(time, row.value)
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time: time as UTCTimestamp, value }))
}
