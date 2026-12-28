import { useEffect, useRef } from 'react'
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { Candle } from '../core/events'
import type { SetupRecord } from '../core/setup'
import { SetupZones } from '../components/SetupZones'

export function ChartPane({
  candles,
  setup,
  profile,
  cvd,
  oi,
  funding,
}: {
  candles: Candle[]
  setup: SetupRecord | null
  profile: { poc: number; vah: number; val: number } | null
  cvd: number[]
  oi: { time: number; value: number }[]
  funding: { time: number; value: number }[]
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const cvdRef = useRef<ISeriesApi<'Line'> | null>(null)
  const oiRef = useRef<ISeriesApi<'Line'> | null>(null)
  const fundRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const zonesRef = useRef<SetupZones | null>(null)

  useEffect(() => {
    if (!wrap.current) return
    const chart = createChart(wrap.current, {
      layout: { background: { type: ColorType.Solid, color: '#121416' }, textColor: '#C5CDD4', fontFamily: 'IBM Plex Mono, monospace', fontSize: window.innerWidth < 768 ? 10 : 11 },
      grid: { vertLines: { color: '#2A2E32' }, horzLines: { color: '#2A2E32' } },
      rightPriceScale: { borderColor: '#2A2E32' },
      timeScale: { borderColor: '#2A2E32', timeVisible: true },
      autoSize: true,
    })
    const candlesSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#3FB5A3',
      downColor: '#E2603F',
      wickUpColor: '#3FB5A3',
      wickDownColor: '#E2603F',
      borderVisible: false,
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
        const res = original()
        const levels = [setup?.entry, setup?.sl].filter((v): v is number => typeof v === 'number')
        if (!res?.priceRange || !levels.length) return res
        return {
          priceRange: {
            minValue: Math.min(res.priceRange.minValue, ...levels),
            maxValue: Math.max(res.priceRange.maxValue, ...levels),
          },
        }
      },
    })
    const zones = new SetupZones()
    candlesSeries.attachPrimitive(zones)
    const cvdPane = chart.addPane()
    const oiPane = chart.addPane()
    chart.panes()[0]?.setStretchFactor(0.7)
    cvdPane.setStretchFactor(0.15)
    oiPane.setStretchFactor(0.15)
    const cvdSeries = cvdPane.addSeries(LineSeries, { color: '#3FB5A3', lineWidth: 1, priceLineVisible: false })
    const oiSeries = oiPane.addSeries(LineSeries, { color: '#8B949E', lineWidth: 2, priceLineVisible: false, lastValueVisible: false })
    const fundSeries = oiPane.addSeries(HistogramSeries, { priceLineVisible: false, priceScaleId: 'fund', base: 0 })
    oiPane.priceScale('fund').applyOptions({ scaleMargins: { top: 0.2, bottom: 0.1 } })
    chartRef.current = chart
    candleRef.current = candlesSeries
    cvdRef.current = cvdSeries
    oiRef.current = oiSeries
    fundRef.current = fundSeries
    zonesRef.current = zones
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
    const to = candles.at(-1)!.time + 15 * 60_000
    const oiLine = uniqueSeries(oi.filter((p) => p.time >= from && p.time <= to))
    oiRef.current?.setData(oiLine.length ? oiLine : uniqueSeries(candles.map((c) => ({ time: c.time, value: 0 }))))
    const fundLine = uniqueSeries(funding.filter((p) => p.time >= from && p.time <= to))
    fundRef.current?.setData(
      (fundLine.length ? fundLine : uniqueSeries([{ time: candles.at(-1)!.time, value: funding.at(-1)?.value ?? 0 }])).map((p) => ({
        ...p,
        color: p.value >= 0 ? '#3FB5A3' : '#E2603F',
      })),
    )
    if (setup) {
      zonesRef.current?.setSpec({ createdAt: setup.createdAt, entry: setup.entry, sl: setup.sl, tp1: setup.tps[0] })
      series.createPriceLine({ price: setup.entry, color: '#C5CDD4', lineWidth: 1, axisLabelVisible: true, title: window.innerWidth < 768 ? 'EN' : 'ENTRY' })
      series.createPriceLine({ price: setup.sl, color: '#E2603F', lineWidth: 1, axisLabelVisible: true, title: 'SL' })
    } else zonesRef.current?.setSpec(null)
    if (profile) {
      series.createPriceLine({ price: profile.poc, color: '#E0A526', lineWidth: 1, axisLabelVisible: true, title: 'POC' })
      series.createPriceLine({ price: profile.vah, color: '#8B949E', lineWidth: 1, axisLabelVisible: false, title: '' })
      series.createPriceLine({ price: profile.val, color: '#8B949E', lineWidth: 1, axisLabelVisible: false, title: '' })
    }
    chartRef.current?.timeScale().fitContent()
  }, [candles, setup, profile, cvd, oi, funding])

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
