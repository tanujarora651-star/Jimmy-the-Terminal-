import { memo, useEffect, useRef, useState } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { AssetId, Candle, TradeSignal } from '../types'
import { overlayBundle } from '../lib/agents'
import { closes, ema } from '../lib/indicators'
import { subscribeTicks } from '../lib/liveBus'

interface Props {
  candles: Candle[]
  signal: TradeSignal | null
  show: { ob: boolean; fvg: boolean; liq: boolean; eq: boolean; levels: boolean }
  asset: AssetId
}

interface Band {
  top: number
  height: number
  color: string
}

interface OverlayMark {
  top: number
  label: string
  color: string
}

export const CandleChart = memo(function CandleChart({ candles, signal, show, asset }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const ema20Ref = useRef<ISeriesApi<'Line'> | null>(null)
  const ema50Ref = useRef<ISeriesApi<'Line'> | null>(null)
  const framed = useRef('')
  const dataKey = useRef('')
  const levelRef = useRef<number[]>([])
  const [bands, setBands] = useState<Band[]>([])
  const [marks, setMarks] = useState<OverlayMark[]>([])
  const [tpChips, setTpChips] = useState<{ label: string; edge: 'top' | 'bottom' }[]>([])

  useEffect(() => {
    if (!wrap.current) return
    const chart = createChart(wrap.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#04060a' },
        textColor: '#93a4bb',
        fontFamily: 'JetBrains Mono, sans-serif',
        fontSize: 11,
      },
      grid: { vertLines: { color: 'rgba(255,255,255,0.04)' }, horzLines: { color: 'rgba(255,255,255,0.04)' } },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.08)', scaleMargins: { top: 0.08, bottom: 0.16 } },
      timeScale: { borderColor: 'rgba(255,255,255,0.08)', timeVisible: true, rightOffset: 8 },
      crosshair: { mode: CrosshairMode.Normal },
      autoSize: true,
    })
    const candleSeries = chart.addSeries(CandlestickSeries, {
      borderVisible: false,
      lastValueVisible: false,
      priceLineVisible: false,
      upColor: '#2EBD85',
      downColor: '#F0525F',
      wickUpColor: '#2EBD85',
      wickDownColor: '#F0525F',
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const res = original()
        if (!res?.priceRange || !levelRef.current.length) return res
        const min = Math.min(res.priceRange.minValue, ...levelRef.current)
        const max = Math.max(res.priceRange.maxValue, ...levelRef.current)
        const pad = Math.max((max - min) * 0.06, max * 0.0008)
        return { ...res, priceRange: { minValue: min - pad, maxValue: max + pad } }
      },
    })
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
    })
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } })
    const ema20 = chart.addSeries(LineSeries, { color: '#7C8DA3', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
    const ema50 = chart.addSeries(LineSeries, { color: '#4C7DFF', lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
    chartRef.current = chart
    candleRef.current = candleSeries
    volRef.current = volume
    ema20Ref.current = ema20
    ema50Ref.current = ema50
    return () => {
      chart.remove()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    const series = candleRef.current
    const volume = volRef.current
    const chart = chartRef.current
    const ema20 = ema20Ref.current
    const ema50 = ema50Ref.current
    if (!series || !volume || !chart || !ema20 || !ema50 || !candles.length) return
    const nextKey = `${candles[0]?.time}:${candles.length}:${candles.at(-1)?.time}:${candles.at(-1)?.close}:${signal?.id ?? ''}:${show.levels}:${show.ob}:${show.fvg}:${show.liq}:${show.eq}`
    if (dataKey.current === nextKey) return
    dataKey.current = nextKey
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
        color: c.close >= c.open ? 'rgba(46,189,133,0.25)' : 'rgba(240,82,95,0.25)',
      })),
    )

    const c = closes(candles)
    const e20 = ema(c, 20)
    const e50 = ema(c, 50)
    ema20.setData(candles.map((bar, i) => ({ time: Math.floor(bar.time / 1000) as UTCTimestamp, value: e20[i] })))
    ema50.setData(candles.map((bar, i) => ({ time: Math.floor(bar.time / 1000) as UTCTimestamp, value: e50[i] })))

    const overlays = overlayBundle(candles)
    const lines: { price: number; color: string; title: string; style: LineStyle; width: 1 | 2; axis: boolean }[] = []
    const hasPlan = Boolean(signal && signal.stopLoss !== signal.entry)
    levelRef.current = show.levels && signal && hasPlan ? [signal.entry, signal.stopLoss] : []
    if (show.levels && signal && hasPlan) {
      lines.push({ price: signal.entry, color: '#e0f2fe', title: 'ENTRY', style: LineStyle.Solid, width: 2, axis: true })
      lines.push({ price: signal.stopLoss, color: '#fb7185', title: 'SL', style: LineStyle.Solid, width: 2, axis: true })
      signal.takeProfits.forEach((tp, i) =>
        lines.push({ price: tp, color: '#34d399', title: `TP${i + 1}`, style: LineStyle.Dashed, width: 1, axis: true }),
      )
    }
    const lastPx = candles.at(-1)?.close ?? 0
    const atrPad = Math.max(lastPx * 0.0015, 1)
    const extras: { price: number; color: string; title: string }[] = []
    if (show.eq) for (const eq of overlays.equals) extras.push({ price: eq.price, color: '#E5A83B', title: eq.kind })
    if (show.liq) for (const p of overlays.pools) extras.push({ price: p.price, color: p.kind === 'POOL_HIGH' ? '#F0525F' : '#2EBD85', title: p.kind === 'POOL_HIGH' ? 'BSL' : 'SSL' })
    if (show.ob) for (const ob of overlays.orderBlocks.filter((b) => !b.mitigated)) extras.push({ price: (ob.top + ob.bottom) / 2, color: '#8593A3', title: 'OB' })
    if (show.fvg) for (const g of overlays.fvgs.filter((x) => !x.filled)) extras.push({ price: (g.top + g.bottom) / 2, color: '#5CE1E6', title: 'FVG' })
    extras.sort((a, b) => Math.abs(a.price - lastPx) - Math.abs(b.price - lastPx))
    const kept: typeof extras = []
    for (const row of extras) {
      if (kept.some((k) => Math.abs(k.price - row.price) <= atrPad * 0.15 * 8)) continue
      kept.push(row)
      if (kept.length >= 3) break
    }
    for (const row of kept) lines.push({ ...row, style: LineStyle.Dotted, width: 1, axis: false })
    const existing = series.priceLines?.() ?? []
    for (const line of existing) series.removePriceLine(line)
    for (const line of lines.slice(0, 12)) {
      series.createPriceLine({
        price: line.price,
        color: line.color,
        lineWidth: line.width,
        lineStyle: line.style,
        axisLabelVisible: line.axis,
        title: line.axis ? line.title : '',
      })
    }

    createSeriesMarkers(
      series,
      overlays.structure.slice(-2).map((ev) => ({
        time: Math.floor(ev.time / 1000) as UTCTimestamp,
        position: ev.side === 'bull' ? 'belowBar' : 'aboveBar',
        color: ev.side === 'bull' ? '#10b981' : '#f43f5e',
        shape: ev.side === 'bull' ? 'arrowUp' : 'arrowDown',
        text: ev.type,
      })),
    )

    const frameKey = `${candles[0]?.time}-${candles.length}-${signal?.id ?? ''}-${show.levels}`
    if (framed.current !== frameKey) {
      const last = candles.length - 1
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, last - 74), to: last + 8 })
      framed.current = frameKey
    }

    const paint = () => {
      setMarks(
        lines
          .filter((line) => !line.axis)
          .flatMap((line) => {
            const top = series.priceToCoordinate(line.price)
            return top == null ? [] : [{ top: Number(top), label: line.title, color: line.color }]
          }),
      )
      if (!show.levels || !signal || signal.stopLoss === signal.entry) {
        setBands([])
        return
      }
      const y = (price: number) => series.priceToCoordinate(price)
      const entryY = y(signal.entry)
      const slY = y(signal.stopLoss)
      const tpY = y(signal.takeProfits[0])
      if (entryY == null || slY == null) {
        setBands([])
        return
      }
      setBands([
        { top: Math.min(entryY, slY), height: Math.max(2, Math.abs(slY - entryY)), color: 'rgba(240, 82, 95, 0.10)' },
        ...(tpY == null ? [] : [{ top: Math.min(entryY, tpY), height: Math.max(2, Math.abs(tpY - entryY)), color: 'rgba(46, 189, 133, 0.10)' }]),
      ])
      const chips: { label: string; edge: 'top' | 'bottom' }[] = []
      signal.takeProfits.forEach((tp, i) => {
        const yTp = series.priceToCoordinate(tp)
        if (yTp == null) chips.push({ label: `TP${i + 1} ${tp.toFixed(0)}`, edge: tp > signal.entry ? 'top' : 'bottom' })
      })
      setTpChips(chips)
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

  useEffect(() => {
    let frame = 0
    let pending: number | null = null
    const unsub = subscribeTicks((id, price) => {
      if (id !== asset) return
      pending = price
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        const series = candleRef.current
        const last = candles.at(-1)
        if (!series || !last || pending == null) return
        series.update({
          time: Math.floor(last.time / 1000) as UTCTimestamp,
          open: last.open,
          high: Math.max(last.high, pending),
          low: Math.min(last.low, pending),
          close: pending,
        })
      })
    })
    return () => {
      unsub()
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [candles, asset])

  return (
    <div className="relative h-full min-h-[320px] w-full overflow-hidden lg:min-h-0">
      <div ref={wrap} className="absolute inset-0" />
      <div className="pointer-events-none absolute top-2 left-2 z-20 flex max-w-[calc(100%-84px)] gap-2 overflow-hidden text-[10px] tracking-[0.12em] md:max-w-[calc(100%-96px)]">
        <span className="shrink-0 border border-[#1B232D] bg-[#0C1015] px-2 py-1 text-[#7C8DA3]">EMA 20</span>
        <span className="shrink-0 border border-[#1B232D] bg-[#0C1015] px-2 py-1 text-[#4C7DFF]">EMA 50</span>
        {signal && signal.stopLoss !== signal.entry ? (
          <span className="min-w-0 truncate border border-white/10 bg-black/40 px-2 py-1 text-white">
            <span className="md:hidden">{signal.strategyName}</span>
            <span className="hidden md:inline">
              {signal.strategyName} · E {signal.entry.toFixed(1)} SL {signal.stopLoss.toFixed(1)} TP {signal.takeProfits.map((tp) => tp.toFixed(1)).join('/')}
            </span>
          </span>
        ) : null}
      </div>
      <div className="pointer-events-none absolute inset-0 z-10">
        {bands.map((band, i) => (
          <div key={i} className="absolute right-16 left-0" style={{ top: band.top, height: band.height, background: band.color }} />
        ))}
        {tpChips.map((chip) => (
          <span key={chip.label} className={`absolute right-20 border border-[#1B232D] bg-[#0C1015] px-1 py-0.5 text-[10px] text-[#2EBD85] ${chip.edge === 'top' ? 'top-8' : 'bottom-8'}`}>
            {chip.label} {chip.edge === 'top' ? '↑' : '↓'}
          </span>
        ))}
        {marks.map((mark, i) => (
          <span
            key={`${mark.label}-${i}`}
            className="absolute left-2 -translate-y-1/2 border border-white/10 bg-black/50 px-1 py-0.5 text-[9px] tracking-[0.08em]"
            style={{ top: mark.top, color: mark.color }}
          >
            {mark.label}
          </span>
        ))}
      </div>
    </div>
  )
}, (prev, next) =>
  prev.candles === next.candles &&
  prev.asset === next.asset &&
  prev.show === next.show &&
  prev.signal?.entry === next.signal?.entry &&
  prev.signal?.stopLoss === next.signal?.stopLoss &&
  prev.signal?.takeProfits.join() === next.signal?.takeProfits.join() &&
  prev.signal?.strategyName === next.signal?.strategyName,
)
