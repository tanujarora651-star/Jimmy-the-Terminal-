import { useEffect, useRef, useState } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { Candle, TradeSignal } from '../types'
import { overlayBundle } from '../lib/agents'
import { fmtPrice } from '../lib/format'

interface Props {
  candles: Candle[]
  signal: TradeSignal | null
  show: { ob: boolean; fvg: boolean; liq: boolean; eq: boolean; levels: boolean }
}

interface Band {
  top: number
  height: number
  color: string
  label: string
}

export function CandleChart({ candles, signal, show }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const fitted = useRef(0)
  const levelRef = useRef<number[]>([])
  const [bands, setBands] = useState<Band[]>([])

  useEffect(() => {
    if (!wrap.current) return
    const chart = createChart(wrap.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#0c1118' },
        textColor: '#8ea0b8',
        fontFamily: 'IBM Plex Sans, sans-serif',
      },
      grid: { vertLines: { color: '#182232' }, horzLines: { color: '#182232' } },
      rightPriceScale: { borderColor: '#243044' },
      timeScale: { borderColor: '#243044', timeVisible: true },
      crosshair: { mode: CrosshairMode.Normal },
      autoSize: true,
    })
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#16c784',
      downColor: '#ea3943',
      wickUpColor: '#16c784',
      wickDownColor: '#ea3943',
      borderVisible: false,
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const res = original()
        if (!res?.priceRange || !levelRef.current.length) return res
        const min = Math.min(res.priceRange.minValue, ...levelRef.current)
        const max = Math.max(res.priceRange.maxValue, ...levelRef.current)
        const pad = Math.max((max - min) * 0.08, max * 0.001)
        return { ...res, priceRange: { minValue: min - pad, maxValue: max + pad } }
      },
    })
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
    })
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } })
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
        color: c.close >= c.open ? 'rgba(22,199,132,0.28)' : 'rgba(234,57,67,0.28)',
      })),
    )

    const overlays = overlayBundle(candles)
    const lines: { price: number; color: string; title: string; width?: 1 | 2 }[] = []
    levelRef.current =
      show.levels && signal && signal.direction !== 'NO-TRADE'
        ? [signal.entry, signal.stopLoss, ...signal.takeProfits]
        : []
    if (show.levels && signal && signal.direction !== 'NO-TRADE') {
      lines.push({ price: signal.entry, color: '#f4f7fb', title: `ENTRY ${fmtPrice(signal.entry)}`, width: 2 })
      lines.push({ price: signal.stopLoss, color: '#ea3943', title: `SL ${fmtPrice(signal.stopLoss)}`, width: 2 })
      signal.takeProfits.forEach((tp, i) => lines.push({ price: tp, color: '#16c784', title: `TP${i + 1} ${fmtPrice(tp)}`, width: 2 }))
    }
    if (show.eq) {
      for (const eq of overlays.equals.slice(-2)) lines.push({ price: eq.price, color: '#d4a017', title: eq.kind })
    }
    if (show.liq) {
      for (const p of overlays.pools.slice(-3)) {
        lines.push({ price: p.price, color: p.kind === 'POOL_HIGH' ? '#ea3943' : '#16c784', title: p.kind === 'POOL_HIGH' ? 'BSL' : 'SSL' })
      }
    }
    if (show.ob) {
      for (const ob of overlays.orderBlocks.filter((b) => !b.mitigated).slice(-2)) {
        lines.push({ price: (ob.top + ob.bottom) / 2, color: ob.side === 'bull' ? '#16c784' : '#ea3943', title: `OB ${ob.side}` })
      }
    }
    if (show.fvg) {
      for (const g of overlays.fvgs.filter((x) => !x.filled).slice(-2)) {
        lines.push({ price: (g.top + g.bottom) / 2, color: '#4ea1ff', title: 'FVG' })
      }
    }
    const existing = series.priceLines?.() ?? []
    for (const line of existing) series.removePriceLine(line)
    for (const line of lines.slice(0, 12)) {
      series.createPriceLine({
        price: line.price,
        color: line.color,
        lineWidth: line.width ?? 1,
        lineStyle: line.width === 2 ? LineStyle.Solid : LineStyle.Dashed,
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
    if (fitted.current !== candles[0]?.time) {
      chart.timeScale().fitContent()
      fitted.current = candles[0]?.time ?? 0
    }

    const paint = () => {
      if (!show.levels || !signal || signal.direction === 'NO-TRADE') {
        setBands([])
        return
      }
      const y = (price: number) => series.priceToCoordinate(price)
      const entryY = y(signal.entry)
      const slY = y(signal.stopLoss)
      const tpYs = signal.takeProfits.map((tp) => y(tp))
      if (entryY == null || slY == null || tpYs.some((v) => v == null)) {
        setBands([])
        return
      }
      const next: Band[] = [
        {
          top: Math.min(entryY, slY),
          height: Math.max(2, Math.abs(slY - entryY)),
          color: 'rgba(234,57,67,0.16)',
          label: 'RISK',
        },
      ]
      const rewardEdge = tpYs[2] ?? tpYs[0]
      if (rewardEdge != null) {
        next.push({
          top: Math.min(entryY, rewardEdge),
          height: Math.max(2, Math.abs(rewardEdge - entryY)),
          color: 'rgba(22,199,132,0.12)',
          label: 'REWARD',
        })
      }
      setBands(next)
    }
    paint()
    const raf = window.requestAnimationFrame(() => window.requestAnimationFrame(paint))
    const onRange = () => paint()
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange)
    const ro = new ResizeObserver(() => paint())
    if (wrap.current) ro.observe(wrap.current)
    return () => {
      window.cancelAnimationFrame(raf)
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange)
      ro.disconnect()
    }
  }, [candles, signal, show])

  return (
    <div className="relative h-[340px] w-full overflow-hidden sm:h-[440px] lg:h-[540px]">
      <div ref={wrap} className="absolute inset-0" />
      <div className="pointer-events-none absolute inset-0 z-10">
        {bands.map((band) => (
          <div
            key={band.label}
            className="absolute right-14 left-0"
            style={{ top: band.top, height: band.height, background: band.color }}
          >
            <span className="absolute top-1 left-2 text-[10px] font-semibold tracking-[0.16em] text-slate-200/80">{band.label}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
