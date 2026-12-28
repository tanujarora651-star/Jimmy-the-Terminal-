import { useEffect, useState } from 'react'
import { fmtPrice, fmtUsd } from '../lib/format'
import { latestPrice, subscribeTicks } from '../lib/liveBus'
import type { AssetId } from '../types'

export function LiveLast({ asset, fallback, className = '' }: { asset: AssetId; fallback?: number; className?: string }) {
  const [price, setPrice] = useState(latestPrice(asset) ?? fallback)
  const [flash, setFlash] = useState('')

  useEffect(() => {
    setPrice(latestPrice(asset) ?? fallback)
    return subscribeTicks((id, next) => {
      if (id !== asset) return
      setPrice((cur) => {
        if (cur != null && next !== cur) {
          setFlash(next > cur ? 'tick-up' : 'tick-down')
          window.setTimeout(() => setFlash(''), 700)
        }
        return next
      })
    })
  }, [asset, fallback])

  return <span className={`num ${flash} ${className}`}>{fmtPrice(price)}</span>
}

export function LivePnl({
  asset,
  entry,
  qty,
  direction,
  fallback,
}: {
  asset: AssetId
  entry: number
  qty: number
  direction: 'LONG' | 'SHORT'
  fallback?: number
}) {
  const [mark, setMark] = useState(latestPrice(asset) ?? fallback ?? entry)
  useEffect(() => {
    setMark(latestPrice(asset) ?? fallback ?? entry)
    return subscribeTicks((id, next) => {
      if (id === asset) setMark(next)
    })
  }, [asset, entry, fallback])
  const pnl = direction === 'LONG' ? (mark - entry) * qty : (entry - mark) * qty
  const pct = entry ? ((direction === 'LONG' ? mark - entry : entry - mark) / entry) * 100 : 0
  return (
    <span className={pnl >= 0 ? 'text-long' : 'text-short'}>
      {fmtUsd(pnl)} · {pct.toFixed(2)}%
    </span>
  )
}

export function LiveMark({ asset, fallback }: { asset: AssetId; fallback?: number }) {
  const [mark, setMark] = useState(latestPrice(asset) ?? fallback)
  useEffect(() => {
    setMark(latestPrice(asset) ?? fallback)
    return subscribeTicks((id, next) => {
      if (id === asset) setMark(next)
    })
  }, [asset, fallback])
  return <span className="num">{fmtPrice(mark)}</span>
}
