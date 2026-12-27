import type {
  Candle,
  FairValueGap,
  LiquidityLevel,
  OrderBlock,
  OrderBook,
  StructureEvent,
  SwingPoint,
} from '../types'

export function findSwings(candles: Candle[], left = 3, right = 3): SwingPoint[] {
  const swings: SwingPoint[] = []
  for (let i = left; i < candles.length - right; i++) {
    const c = candles[i]
    let isHigh = true
    let isLow = true
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue
      if (candles[j].high >= c.high) isHigh = false
      if (candles[j].low <= c.low) isLow = false
    }
    if (isHigh) swings.push({ index: i, time: c.time, price: c.high, kind: 'high' })
    if (isLow) swings.push({ index: i, time: c.time, price: c.low, kind: 'low' })
  }
  return swings
}

export function detectFvgs(candles: Candle[]): FairValueGap[] {
  const gaps: FairValueGap[] = []
  for (let i = 2; i < candles.length; i++) {
    const a = candles[i - 2]
    const c = candles[i]
    if (c.low > a.high) {
      const filled = candles.slice(i + 1).some((k) => k.low <= a.high)
      gaps.push({ side: 'bull', top: c.low, bottom: a.high, time: candles[i - 1].time, filled })
    }
    if (c.high < a.low) {
      const filled = candles.slice(i + 1).some((k) => k.high >= a.low)
      gaps.push({ side: 'bear', top: a.low, bottom: c.high, time: candles[i - 1].time, filled })
    }
  }
  return gaps.slice(-12)
}

export function detectOrderBlocks(candles: Candle[]): OrderBlock[] {
  const blocks: OrderBlock[] = []
  for (let i = 3; i < candles.length - 1; i++) {
    const c = candles[i]
    const impulse = candles[i + 1]
    const body = Math.abs(c.close - c.open)
    const range = c.high - c.low || 1
    if (body / range < 0.35) continue
    const bullImpulse = impulse.close > impulse.open && impulse.close - impulse.open > body * 1.2
    const bearImpulse = impulse.close < impulse.open && impulse.open - impulse.close > body * 1.2
    if (c.close < c.open && bullImpulse) {
      const mitigated = candles.slice(i + 2).some((k) => k.low <= c.low)
      blocks.push({ side: 'bull', top: c.high, bottom: c.low, time: c.time, mitigated })
    }
    if (c.close > c.open && bearImpulse) {
      const mitigated = candles.slice(i + 2).some((k) => k.high >= c.high)
      blocks.push({ side: 'bear', top: c.high, bottom: c.low, time: c.time, mitigated })
    }
  }
  return blocks.slice(-10)
}

export function detectStructure(candles: Candle[], swings: SwingPoint[]): StructureEvent[] {
  const events: StructureEvent[] = []
  const highs = swings.filter((s) => s.kind === 'high')
  const lows = swings.filter((s) => s.kind === 'low')
  let trend: 'bull' | 'bear' | 'none' = 'none'
  for (let i = 1; i < candles.length; i++) {
    const close = candles[i].close
    const lastHigh = [...highs].reverse().find((s) => s.index < i)
    const lastLow = [...lows].reverse().find((s) => s.index < i)
    if (lastHigh && close > lastHigh.price) {
      const type = trend === 'bear' ? 'CHoCH' : 'BOS'
      events.push({ type, side: 'bull', price: lastHigh.price, time: candles[i].time })
      trend = 'bull'
    } else if (lastLow && close < lastLow.price) {
      const type = trend === 'bull' ? 'CHoCH' : 'BOS'
      events.push({ type, side: 'bear', price: lastLow.price, time: candles[i].time })
      trend = 'bear'
    }
  }
  return events.slice(-8)
}

export function detectEqualLevels(swings: SwingPoint[], tolerancePct = 0.08): LiquidityLevel[] {
  const levels: LiquidityLevel[] = []
  const highs = swings.filter((s) => s.kind === 'high')
  const lows = swings.filter((s) => s.kind === 'low')
  const scan = (pts: SwingPoint[], kind: 'EQH' | 'EQL') => {
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i].price
        const b = pts[j].price
        const mid = (a + b) / 2
        if ((Math.abs(a - b) / mid) * 100 <= tolerancePct) {
          levels.push({
            kind,
            price: mid,
            strength: 1 - Math.abs(a - b) / mid,
            note: `${kind} near ${mid.toFixed(2)}`,
          })
        }
      }
    }
  }
  scan(highs.slice(-8), 'EQH')
  scan(lows.slice(-8), 'EQL')
  return levels.slice(-8)
}

export function detectSweeps(candles: Candle[], levels: LiquidityLevel[]): LiquidityLevel[] {
  if (candles.length < 3) return []
  const last = candles[candles.length - 1]
  const prev = candles[candles.length - 2]
  const sweeps: LiquidityLevel[] = []
  for (const lvl of levels) {
    if (lvl.kind === 'EQH' && last.high > lvl.price && last.close < lvl.price) {
      sweeps.push({ kind: 'SWEEP', price: lvl.price, strength: 0.8, note: 'Buy-side sweep / stop hunt above EQH' })
    }
    if (lvl.kind === 'EQL' && last.low < lvl.price && last.close > lvl.price) {
      sweeps.push({ kind: 'SWEEP', price: lvl.price, strength: 0.8, note: 'Sell-side sweep / stop hunt below EQL' })
    }
    if (lvl.kind === 'EQH' && prev.high > lvl.price && last.close < lvl.price) {
      sweeps.push({ kind: 'SWEEP', price: lvl.price, strength: 0.6, note: 'Recent EQH raid rejected' })
    }
  }
  return sweeps
}

export function bookLiquidity(book: OrderBook | null, lastPrice: number): {
  imbalance: number
  bidWalls: LiquidityLevel[]
  askWalls: LiquidityLevel[]
  bidVol: number
  askVol: number
} {
  if (!book) return { imbalance: 0, bidWalls: [], askWalls: [], bidVol: 0, askVol: 0 }
  const bidVol = book.bids.reduce((s, l) => s + l.qty, 0)
  const askVol = book.asks.reduce((s, l) => s + l.qty, 0)
  const imbalance = bidVol + askVol === 0 ? 0 : (bidVol - askVol) / (bidVol + askVol)
  const median = (levels: typeof book.bids) => {
    const qtys = levels.map((l) => l.qty).sort((a, b) => a - b)
    return qtys[Math.floor(qtys.length / 2)] || 0
  }
  const bidMed = median(book.bids)
  const askMed = median(book.asks)
  const bidWalls = book.bids
    .filter((l) => l.qty > bidMed * 3.2)
    .slice(0, 6)
    .map((l) => ({
      kind: 'WALL_BID' as const,
      price: l.price,
      strength: l.qty,
      note: `Bid wall ${l.qty.toFixed(3)} @ ${l.price} (${(((lastPrice - l.price) / lastPrice) * 100).toFixed(3)}% away)`,
    }))
  const askWalls = book.asks
    .filter((l) => l.qty > askMed * 3.2)
    .slice(0, 6)
    .map((l) => ({
      kind: 'WALL_ASK' as const,
      price: l.price,
      strength: l.qty,
      note: `Ask wall ${l.qty.toFixed(3)} @ ${l.price} (${(((l.price - lastPrice) / lastPrice) * 100).toFixed(3)}% away)`,
    }))
  return { imbalance, bidWalls, askWalls, bidVol, askVol }
}

export function liquidityPools(swings: SwingPoint[]): LiquidityLevel[] {
  const highs = swings.filter((s) => s.kind === 'high').slice(-3)
  const lows = swings.filter((s) => s.kind === 'low').slice(-3)
  return [
    ...highs.map((s) => ({
      kind: 'POOL_HIGH' as const,
      price: s.price,
      strength: 0.7,
      note: 'Buy-side liquidity above swing high',
    })),
    ...lows.map((s) => ({
      kind: 'POOL_LOW' as const,
      price: s.price,
      strength: 0.7,
      note: 'Sell-side liquidity below swing low',
    })),
  ]
}
