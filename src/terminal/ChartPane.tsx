import { useEffect, useRef, useState } from 'react'
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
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
import type { Block, Gap, Swing } from '../core/levels'
import { SetupZones } from '../components/SetupZones'
import { LevelBands } from '../components/LevelBands'

export interface OverlayFlags {
  poc: boolean
  fvg: boolean
  ob: boolean
  setup: boolean
  liq: boolean
}

export function ChartPane({
  chartKey,
  candles,
  setup,
  profile,
  gaps,
  blocks,
  swings,
  liqPrices,
  cvd,
  oi,
  funding,
  overlays,
  showSubPanes,
  expanded,
  onExpand,
}: {
  chartKey: string
  candles: Candle[]
  setup: SetupRecord | null
  profile: { poc: number; vah: number; val: number } | null
  gaps: Gap[]
  blocks: Block[]
  swings: Swing[]
  liqPrices: number[]
  cvd: number[]
  oi: { time: number; value: number }[]
  funding: { time: number; value: number }[]
  overlays: OverlayFlags
  showSubPanes: boolean
  expanded: boolean
  onExpand: () => void
}) {
  const setupRef = useRef(setup)
  setupRef.current = setup
  const wrap = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const cvdRef = useRef<ISeriesApi<'Line'> | null>(null)
  const oiRef = useRef<ISeriesApi<'Line'> | null>(null)
  const fundRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const zonesRef = useRef<SetupZones | null>(null)
  const bandsRef = useRef<LevelBands | null>(null)
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const loadedKeyRef = useRef('')
  const oiSigRef = useRef('')
  const [resetTick, setResetTick] = useState(0)

  useEffect(() => {
    if (!wrap.current) return
    const chart = createChart(wrap.current, {
      layout: { background: { type: ColorType.Solid, color: '#080B10' }, textColor: '#8A94A6', fontFamily: 'JetBrains Mono, monospace', fontSize: window.innerWidth < 768 ? 10 : 11 },
      grid: { vertLines: { color: 'rgba(255,255,255,0.04)' }, horzLines: { color: 'rgba(255,255,255,0.04)' } },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.07)', autoScale: true, scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: 'rgba(255,255,255,0.07)', timeVisible: true },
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
      upColor: '#00D084',
      downColor: '#FF4D6A',
      wickUpColor: '#00D084',
      wickDownColor: '#FF4D6A',
      borderVisible: false,
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
        const res = original()
        const locked = setupRef.current
        if (!res?.priceRange || !locked) return res
        const levels = [locked.entry, locked.sl, locked.tps[0]]
        return {
          priceRange: {
            minValue: Math.min(res.priceRange.minValue, ...levels),
            maxValue: Math.max(res.priceRange.maxValue, ...levels),
          },
        }
      },
    })
    const zones = new SetupZones()
    const bands = new LevelBands()
    candlesSeries.attachPrimitive(zones)
    candlesSeries.attachPrimitive(bands)
    markersRef.current = createSeriesMarkers(candlesSeries, [])
    if (showSubPanes) {
      const cvdPane = chart.addPane()
      const oiPane = chart.addPane()
      chart.panes()[0]?.setStretchFactor(0.68)
      cvdPane.setStretchFactor(0.16)
      oiPane.setStretchFactor(0.16)
      const cvdSeries = cvdPane.addSeries(LineSeries, { color: '#00D084', lineWidth: 1, priceLineVisible: false })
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
    chartRef.current = chart
    candleRef.current = candlesSeries
    zonesRef.current = zones
    bandsRef.current = bands
    loadedKeyRef.current = ''
    oiSigRef.current = ''
    return () => {
      observer.disconnect()
      chart.timeScale().unsubscribeVisibleTimeRangeChange(publishRange)
      chart.remove()
      chartRef.current = null
    }
  }, [showSubPanes])

  useEffect(() => {
    const series = candleRef.current
    const chart = chartRef.current
    if (!series || !chart || !candles.length) return
    const bars = candles.map((c) => ({ time: Math.floor(c.time / 1000) as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close }))
    const fresh = loadedKeyRef.current !== chartKey
    if (fresh) {
      series.setData(bars)
      const times = candles.map((c) => Math.floor(c.time / 1000) as UTCTimestamp)
      cvdRef.current?.setData(times.map((time, i) => ({ time, value: cvd[i] ?? 0 })))
      const oiLine = alignOi(candles, oi)
      if (oiLine.length) {
        oiRef.current?.setData(oiLine)
        oiSigRef.current = `${oi.length}:${oi[0]?.value ?? 0}:${oi.at(-1)?.value ?? 0}`
      }
      const from = candles[0]!.time
      const to = candles.at(-1)!.time + 4 * 60 * 60_000
      const fundLine = uniqueSeries(funding.filter((p) => p.time >= from && p.time <= to))
      fundRef.current?.setData(
        (fundLine.length ? fundLine : uniqueSeries([{ time: candles.at(-1)!.time, value: funding.at(-1)?.value ?? 0 }])).map((p) => ({
          ...p,
          color: p.value >= 0 ? '#00D084' : '#FF4D6A',
        })),
      )
      chart.timeScale().fitContent()
      loadedKeyRef.current = chartKey
    } else {
      const last = bars.at(-1)!
      series.update(last)
      const lastTime = last.time
      cvdRef.current?.update({ time: lastTime, value: cvd.at(-1) ?? 0 })
      const oiLine = alignOi(candles, oi)
      const oiSig = `${oi.length}:${oi[0]?.value ?? 0}:${oi.at(-1)?.value ?? 0}`
      if (oiLine.length && oiSig !== oiSigRef.current) {
        oiRef.current?.setData(oiLine)
        oiSigRef.current = oiSig
      } else if (oiLine.length) {
        const lastOi = oiLine.at(-1)!
        try {
          oiRef.current?.update(lastOi)
        } catch {
          /* keep the filled history */
        }
      }
      const lastFund = funding.at(-1)
      if (lastFund) {
        try {
          fundRef.current?.update({
            time: Math.floor((lastFund.time < 1e12 ? lastFund.time * 1000 : lastFund.time) / 1000) as UTCTimestamp,
            value: lastFund.value,
            color: lastFund.value >= 0 ? '#00D084' : '#FF4D6A',
          })
        } catch {
          /* older history point */
        }
      }
    }
  }, [chartKey, candles, cvd, oi, funding, showSubPanes])

  useEffect(() => {
    if (resetTick === 0) return
    chartRef.current?.timeScale().fitContent()
  }, [resetTick])

  useEffect(() => {
    const series = candleRef.current
    if (!series || !candles.length) return
    for (const line of series.priceLines()) series.removePriceLine(line)
    if (overlays.setup && setup) {
      zonesRef.current?.setSpec({ createdAt: setup.createdAt, entry: setup.entry, sl: setup.sl, tp1: setup.tps[0], tp2: setup.tps[1], tp3: setup.tps[2] })
      series.createPriceLine({ price: setup.entry, color: '#F3F6FA', lineWidth: 1, axisLabelVisible: true, title: 'ENTRY' })
      series.createPriceLine({ price: setup.sl, color: '#FF4D6A', lineWidth: 1, axisLabelVisible: true, title: 'SL' })
      series.createPriceLine({ price: setup.tps[0], color: '#00D084', lineWidth: 1, axisLabelVisible: true, title: 'TP1' })
      series.createPriceLine({ price: setup.tps[1], color: '#00D084', lineWidth: 1, axisLabelVisible: true, title: 'TP2' })
      series.createPriceLine({ price: setup.tps[2], color: '#00B874', lineWidth: 1, axisLabelVisible: true, title: 'TP3' })
    } else zonesRef.current?.setSpec(null)
    if (overlays.poc && profile) {
      series.createPriceLine({ price: profile.poc, color: '#F5B041', lineWidth: 1, axisLabelVisible: true, title: 'POC' })
      series.createPriceLine({ price: profile.vah, color: '#8B949E', lineWidth: 1, axisLabelVisible: false, title: '' })
      series.createPriceLine({ price: profile.val, color: '#8B949E', lineWidth: 1, axisLabelVisible: false, title: '' })
    }
    if (overlays.liq) {
      for (const px of liqPrices) series.createPriceLine({ price: px, color: '#F5B041', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' })
    }
    bandsRef.current?.setBands([
      ...(overlays.fvg ? gaps.filter((g) => !g.expired).slice(-4).map((g) => ({ top: g.top, bottom: g.bottom, color: g.side === 'bull' ? 'rgba(46,230,166,0.10)' : 'rgba(255,90,95,0.10)' })) : []),
      ...(overlays.ob ? blocks.filter((b) => !b.expired).slice(-4).map((b) => ({ top: b.top, bottom: b.bottom, color: b.side === 'bull' ? 'rgba(46,230,166,0.14)' : 'rgba(255,90,95,0.14)' })) : []),
    ])
    markersRef.current?.setMarkers(
      overlays.liq
        ? swings.slice(-6).map((s) => ({
            time: Math.floor(s.time / 1000) as UTCTimestamp,
            position: s.kind === 'high' ? 'aboveBar' : 'belowBar',
            color: '#F5B041',
            shape: s.kind === 'high' ? 'arrowDown' : 'arrowUp',
            text: s.kind === 'high' ? 'LH' : 'LL',
          }))
        : [],
    )
  }, [candles.length, setup, profile, gaps, blocks, swings, liqPrices, overlays])

  return (
    <div className="relative h-full w-full min-w-0 max-w-full overflow-hidden" style={{ touchAction: 'none' }}>
      <div ref={wrap} data-chart-pane="1" className="h-full w-full min-w-0 max-w-full overflow-hidden" style={{ touchAction: 'none' }} />
      <div className="absolute left-2 top-2 z-10 flex gap-1" data-chart-toolbar="1">
        <button className="h-8 w-8 rounded-full border border-white/10 bg-[#111620]/80 text-[14px] text-[#F3F6FA] backdrop-blur" onClick={() => zoomChart(chartRef.current, 1.25)} aria-label="Zoom out">−</button>
        <button className="h-8 w-8 rounded-full border border-white/10 bg-[#111620]/80 text-[14px] text-[#F3F6FA] backdrop-blur" onClick={() => zoomChart(chartRef.current, 0.75)} aria-label="Zoom in">+</button>
        <button className="h-8 rounded-full border border-white/10 bg-[#111620]/80 px-3 text-[11px] text-[#8A94A6] backdrop-blur" onClick={() => setResetTick((n) => n + 1)}>Reset</button>
        <button className="h-8 rounded-full border border-white/10 bg-[#111620]/80 px-3 text-[11px] text-[#8A94A6] backdrop-blur lg:hidden" onClick={onExpand}>{expanded ? 'Close' : 'Expand'}</button>
      </div>
    </div>
  )
}

function zoomChart(chart: IChartApi | null, factor: number) {
  const range = chart?.timeScale().getVisibleLogicalRange()
  if (!chart || !range) return
  const span = (range.to - range.from) * factor
  chart.timeScale().setVisibleLogicalRange({ from: range.to - span, to: range.to })
  const next = chart.timeScale().getVisibleLogicalRange()
  const wrap = document.querySelector('[data-chart-pane]')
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
