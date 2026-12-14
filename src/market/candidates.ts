import { Decimal } from 'decimal.js'
import type { ChartCandidates, MaAlignment, PriceLevel, SwingPivot } from '../shared/analysis'
import type { Candle } from '../shared/chartSpec'

export interface PivotOptions {
  /** 比较左/右各多少根。 */
  left: number
  right: number
}

export const DEFAULT_PIVOT_OPTIONS: PivotOptions = { left: 2, right: 2 }

/** 分形 swing 枢轴：高（低）点严格高于（低于）左右各 left/right 根。 */
export function findSwingPivots(
  candles: Candle[],
  options: PivotOptions = DEFAULT_PIVOT_OPTIONS,
): SwingPivot[] {
  const { left, right } = options
  const pivots: SwingPivot[] = []
  for (let i = left; i < candles.length - right; i += 1) {
    const candle = candles[i]!
    let isHigh = true
    let isLow = true
    for (let j = i - left; j <= i + right; j += 1) {
      if (j === i) continue
      const other = candles[j]!
      if (candle.high <= other.high) isHigh = false
      if (candle.low >= other.low) isLow = false
    }
    if (isHigh) pivots.push({ time: candle.time, price: candle.high, kind: 'high' })
    else if (isLow) pivots.push({ time: candle.time, price: candle.low, kind: 'low' })
  }
  return pivots
}

export function findSupportResistance(
  pivots: SwingPivot[],
  lastClose: number,
  tolerance = 0.01,
): PriceLevel[] {
  const sorted = [...pivots].sort((a, b) => a.price - b.price)
  const clusters: SwingPivot[][] = []
  for (const pivot of sorted) {
    const current = clusters[clusters.length - 1]
    const anchor = current?.[0]?.price
    if (
      current !== undefined &&
      anchor !== undefined &&
      Math.abs(pivot.price - anchor) / anchor <= tolerance
    ) {
      current.push(pivot)
      continue
    }
    clusters.push([pivot])
  }
  return clusters.map((cluster) => {
    const price = cluster.reduce((sum, pivot) => sum + pivot.price, 0) / cluster.length
    const kind = price < lastClose ? 'support' : 'resistance'
    return {
      kind,
      price,
      label: kind === 'support' ? 'S' : 'R',
      touches: cluster.length,
      distancePct: lastClose === 0 ? 0 : ((price - lastClose) / lastClose) * 100,
      pivotTimes: cluster.map((pivot) => pivot.time).sort((a, b) => a - b),
    } as PriceLevel
  })
}

export function nearestPerSide(levels: readonly PriceLevel[], _lastClose: number, n: number): PriceLevel[] {
  const byDistance = (
    kind: 'support' | 'resistance',
    compare: (a: number, b: number) => number,
  ): PriceLevel[] =>
    levels
      .filter((level) => level.kind === kind)
      .sort((a, b) => compare(a.price, b.price))
      .slice(0, n)
  return [...byDistance('support', (a, b) => b - a), ...byDistance('resistance', (a, b) => a - b)]
}

/**
 * 由区间低/高点给出斐波那契回撤位（根据价格实际有效小数位动态保留精度，兼容低价币）。
 */
export function fibonacciLevels(low: number, high: number, lastClose?: number): PriceLevel[] {
  const digits = (n: number) => (Number.isFinite(n) && n > 0 ? new Decimal(n).decimalPlaces() : 2)
  const precision = Math.min(14, Math.max(6, digits(low) + 2, digits(high) + 2))
  const lo = new Decimal(Number.isFinite(low) ? low : 0)
  const hi = new Decimal(Number.isFinite(high) ? high : 0)
  const range = hi.minus(lo)
  return [0.236, 0.382, 0.5, 0.618, 0.786].map((ratio) => {
    const price = hi.minus(range.times(ratio)).toDecimalPlaces(precision).toNumber()
    return {
      kind: 'fib' as const,
      price,
      label: `Fib ${(ratio * 100).toFixed(1)}%`,
      touches: 0,
      distancePct: lastClose === undefined || lastClose === 0 ? 0 : ((price - lastClose) / lastClose) * 100,
      pivotTimes: [] as number[],
    }
  })
}

/** 均线排列：短>中>长为多头，短<中<长为空头，其余为混合；少于两条返回 undefined。 */
export function movingAverageAlignment(
  values: Array<{ period: number; value: number }>,
): MaAlignment | undefined {
  if (values.length < 2) return undefined
  const ordered = [...values].sort((a, b) => a.period - b.period)
  let increasing = true
  let decreasing = true
  for (let i = 1; i < ordered.length; i += 1) {
    if (ordered[i]!.value <= ordered[i - 1]!.value) increasing = false
    if (ordered[i]!.value >= ordered[i - 1]!.value) decreasing = false
  }
  const order = decreasing ? 'bullish' : increasing ? 'bearish' : 'mixed'
  const chain = ordered.map((entry) => `MA${entry.period}`).join(order === 'bearish' ? '<' : '>')
  const label =
    order === 'bullish'
      ? `多头排列 ${chain}`
      : order === 'bearish'
        ? `空头排列 ${chain}`
        : `均线交织 ${ordered.map((entry) => `MA${entry.period}`).join('/')}`
  return { order, values: ordered, label }
}

/** 汇总机械候选：枢轴、支撑阻力、斐波那契位、均线排列。 */
export function computeCandidates(
  candles: Candle[],
  maValues: Array<{ period: number; value: number }> = [],
): ChartCandidates {
  if (candles.length === 0) return { pivots: [], levels: [], lastPrice: 0 }
  const pivots = findSwingPivots(candles)
  const lastClose = candles[candles.length - 1]!.close
  const supportResistance = findSupportResistance(pivots, lastClose)
  const low = Math.min(...candles.map((candle) => candle.low))
  const high = Math.max(...candles.map((candle) => candle.high))
  const levels = [...supportResistance, ...fibonacciLevels(low, high, lastClose)]
  const maAlignment = movingAverageAlignment(maValues)
  return maAlignment === undefined
    ? { pivots, levels, lastPrice: lastClose }
    : { pivots, levels, maAlignment, lastPrice: lastClose }
}
