import { useEffect, useRef } from 'react'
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
}: {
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
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const cvdRef = useRef<ISeriesApi<'Line'> | null>(null)
  const oiRef = useRef<ISeriesApi<'Line'> | null>(null)
  const fundRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const zonesRef = useRef<SetupZones | null>(null)
  const bandsRef = useRef<LevelBands | null>(null)
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)

  useEffect(() => {
    if (!wrap.current) return
    const chart = createChart(wrap.current, {
      layout: { background: { type: ColorType.Solid, color: '#0D1014' }, textColor: '#C5CDD4', fontFamily: 'IBM Plex Mono, monospace', fontSize: window.innerWidth < 768 ? 10 : 11 },
      grid: { vertLines: { color: '#232A33' }, horzLines: { color: '#232A33' } },
      rightPriceScale: { borderColor: '#232A33' },
      timeScale: { borderColor: '#232A33', timeVisible: true },
      autoSize: true,
    })
    const candlesSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#2EE6A6',
      downColor: '#FF5A5F',
      wickUpColor: '#2EE6A6',
      wickDownColor: '#FF5A5F',
      borderVisible: false,
    })
    const zones = new SetupZones()
    const bands = new LevelBands()
    candlesSeries.attachPrimitive(zones)
    candlesSeries.attachPrimitive(bands)
    markersRef.current = createSeriesMarkers(candlesSeries, [])
    const cvdPane = chart.addPane()
    const oiPane = chart.addPane()
    chart.panes()[0]?.setStretchFactor(0.68)
    cvdPane.setStretchFactor(0.16)
    oiPane.setStretchFactor(0.16)
    const cvdSeries = cvdPane.addSeries(LineSeries, { color: '#2EE6A6', lineWidth: 1, priceLineVisible: false })
    cvdSeries.createPriceLine({ price: 0, color: '#8B949E', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' })
    const oiSeries = oiPane.addSeries(LineSeries, { color: '#8B949E', lineWidth: 2, priceLineVisible: false, lastValueVisible: false })
    const fundSeries = oiPane.addSeries(HistogramSeries, { priceLineVisible: false, priceScaleId: 'fund', base: 0 })
    oiPane.priceScale('fund').applyOptions({ scaleMargins: { top: 0.2, bottom: 0.1 } })
    chartRef.current = chart
    candleRef.current = candlesSeries
    cvdRef.current = cvdSeries
    oiRef.current = oiSeries
    fundRef.current = fundSeries
    zonesRef.current = zones
    bandsRef.current = bands
    return () => {
      chart.remove()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    const series = candleRef.current
    if (!series || !candles.length) return
    for (const line of series.priceLines()) series.removePriceLine(line)
    series.setData(candles.map((c) => ({ time: Math.floor(c.time / 1000) as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })))
    const times = candles.map((c) => Math.floor(c.time / 1000) as UTCTimestamp)
    cvdRef.current?.setData(times.map((time, i) => ({ time, value: cvd[i] ?? 0 })))
    const from = candles[0]!.time
    const to = candles.at(-1)!.time + 4 * 60 * 60_000
    const oiLine = uniqueSeries(oi.filter((p) => p.time >= from && p.time <= to))
    oiRef.current?.setData(oiLine.length ? oiLine : uniqueSeries(candles.map((c) => ({ time: c.time, value: 0 }))))
    const fundLine = uniqueSeries(funding.filter((p) => p.time >= from && p.time <= to))
    fundRef.current?.setData(
      (fundLine.length ? fundLine : uniqueSeries([{ time: candles.at(-1)!.time, value: funding.at(-1)?.value ?? 0 }])).map((p) => ({
        ...p,
        color: p.value >= 0 ? '#2EE6A6' : '#FF5A5F',
      })),
    )
    if (overlays.setup && setup) {
      zonesRef.current?.setSpec({ createdAt: setup.createdAt, entry: setup.entry, sl: setup.sl, tp1: setup.tps[0], tp2: setup.tps[1], tp3: setup.tps[2] })
      series.createPriceLine({ price: setup.entry, color: '#C5CDD4', lineWidth: 1, axisLabelVisible: true, title: 'ENTRY' })
      series.createPriceLine({ price: setup.sl, color: '#FF5A5F', lineWidth: 1, axisLabelVisible: true, title: 'SL' })
      series.createPriceLine({ price: setup.tps[0], color: '#2EE6A6', lineWidth: 1, axisLabelVisible: false, title: 'TP1' })
    } else zonesRef.current?.setSpec(null)
    if (overlays.poc && profile) {
      series.createPriceLine({ price: profile.poc, color: '#F5B041', lineWidth: 1, axisLabelVisible: true, title: 'POC' })
      series.createPriceLine({ price: profile.vah, color: '#8B949E', lineWidth: 1, axisLabelVisible: false, title: '' })
      series.createPriceLine({ price: profile.val, color: '#8B949E', lineWidth: 1, axisLabelVisible: false, title: '' })
    }
    if (overlays.liq) {
      for (const px of liqPrices) series.createPriceLine({ price: px, color: '#F5B041', lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: '' })
    }
    const bands = [
      ...(overlays.fvg ? gaps.filter((g) => !g.expired).slice(-4).map((g) => ({ top: g.top, bottom: g.bottom, color: g.side === 'bull' ? 'rgba(46,230,166,0.10)' : 'rgba(255,90,95,0.10)' })) : []),
      ...(overlays.ob ? blocks.filter((b) => !b.expired).slice(-4).map((b) => ({ top: b.top, bottom: b.bottom, color: b.side === 'bull' ? 'rgba(46,230,166,0.14)' : 'rgba(255,90,95,0.14)' })) : []),
    ]
    bandsRef.current?.setBands(bands)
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
    chartRef.current?.timeScale().fitContent()
  }, [candles, setup, profile, gaps, blocks, swings, liqPrices, cvd, oi, funding, overlays])

  return <div ref={wrap} className="h-full w-full" />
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
