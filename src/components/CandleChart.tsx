import { useEffect, useRef } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { Candle, TradeSignal } from '../types'
import { overlayBundle } from '../lib/agents'

interface Props {
  candles: Candle[]
  signal: TradeSignal | null
  show: { ob: boolean; fvg: boolean; liq: boolean; eq: boolean; levels: boolean }
}

export function CandleChart({ candles, signal, show }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volRef = useRef<ISeriesApi<'Histogram'> | null>(null)

  useEffect(() => {
    if (!wrap.current) return
    const chart = createChart(wrap.current, {
      layout: { background: { type: ColorType.Solid, color: '#0e131b' }, textColor: '#8b9bb0' },
      grid: { vertLines: { color: '#1a2433' }, horzLines: { color: '#1a2433' } },
      rightPriceScale: { borderColor: '#223044' },
      timeScale: { borderColor: '#223044', timeVisible: true },
      crosshair: { mode: CrosshairMode.Normal },
      autoSize: true,
    })
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#16c784',
      downColor: '#ea3943',
      wickUpColor: '#16c784',
      wickDownColor: '#ea3943',
      borderVisible: false,
    })
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
    })
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    chartRef.current = chart
    candleRef.current = candleSeries
    volRef.current = volume
    return () => {
      chart.remove()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    const series = candleRef.current
    const volume = volRef.current
    const chart = chartRef.current
    if (!series || !volume || !chart || !candles.length) return
    series.setData(
      candles.map((c) => ({
        time: Math.floor(c.time / 1000) as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    )
    volume.setData(
      candles.map((c) => ({
        time: Math.floor(c.time / 1000) as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(22,199,132,0.35)' : 'rgba(234,57,67,0.35)',
      })),
    )

    const overlays = overlayBundle(candles)
    const lines: { price: number; color: string; title: string }[] = []
    if (show.levels && signal && signal.direction !== 'NO-TRADE') {
      lines.push({ price: signal.entry, color: '#e8eef7', title: 'ENTRY' })
      lines.push({ price: signal.stopLoss, color: '#ea3943', title: 'SL' })
      signal.takeProfits.forEach((tp, i) => lines.push({ price: tp, color: '#16c784', title: `TP${i + 1}` }))
    }
    if (show.eq) {
      for (const eq of overlays.equals.slice(-2)) lines.push({ price: eq.price, color: '#d4a017', title: eq.kind })
    }
    if (show.liq) {
      for (const p of overlays.pools.slice(-4)) lines.push({ price: p.price, color: p.kind === 'POOL_HIGH' ? '#ea3943' : '#16c784', title: p.kind === 'POOL_HIGH' ? 'BSL' : 'SSL' })
    }
    if (show.ob) {
      for (const ob of overlays.orderBlocks.filter((b) => !b.mitigated).slice(-2)) {
        lines.push({ price: (ob.top + ob.bottom) / 2, color: ob.side === 'bull' ? '#16c784' : '#ea3943', title: `OB ${ob.side}` })
      }
    }
    if (show.fvg) {
      for (const g of overlays.fvgs.filter((x) => !x.filled).slice(-2)) {
        lines.push({ price: (g.top + g.bottom) / 2, color: '#4ea1ff', title: `FVG` })
      }
    }
    const existing = series.priceLines?.() ?? []
    for (const line of existing) series.removePriceLine(line)
    for (const line of lines.slice(0, 10)) {
      series.createPriceLine({
        price: line.price,
        color: line.color,
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: Boolean(line.title),
        title: line.title,
      })
    }

    createSeriesMarkers(
      series,
      overlays.structure.slice(-3).map((ev) => ({
        time: Math.floor(ev.time / 1000) as UTCTimestamp,
        position: ev.side === 'bull' ? 'belowBar' : 'aboveBar',
        color: ev.side === 'bull' ? '#16c784' : '#ea3943',
        shape: ev.side === 'bull' ? 'arrowUp' : 'arrowDown',
        text: ev.type,
      })),
    )
    chart.timeScale().fitContent()
  }, [candles, signal, show])

  return <div ref={wrap} className="h-[320px] w-full sm:h-[420px] lg:h-[520px]" />
}
