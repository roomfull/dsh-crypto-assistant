import type { Candle, SeriesSpec, LinePoint } from '../shared/chartSpec'
import { computeIndicators, DEFAULT_INDICATORS } from './indicators'
import { findSupportResistance, findSwingPivots, nearestPerSide } from './candidates'
import { EMA } from 'trading-signals'
export interface Bar extends Candle {
  end: number
  quote?: number
  buy?: number
  forming?: boolean
}
export function mergeBars(...sets: Bar[][]): Bar[] {
  const byTime = new Map<number, Bar>()
  for (const list of sets) for (const bar of list) if (Number.isFinite(bar.time)) byTime.set(bar.time, bar)
  return [...byTime.values()].sort((a, b) => a.time - b.time)
}

export function parseBars(raw: any[]): Bar[] {
  return mergeBars(
    raw
      .map((r) => ({
        time: Math.floor(+r[0] / 1000),
        open: +r[1],
        high: +r[2],
        low: +r[3],
        close: +r[4],
        volume: +r[5],
        end: +r[6],
        quote: +r[7],
        buy: +r[10],
      }))
      .filter((r) => [r.time, r.end, r.open, r.close, r.high, r.low].every(Number.isFinite) && r.low > 0),
  )
}
export function analysis(bars: Bar[], now = Date.now()) {
  const closed = bars.filter((b) => b.end < now && !b.forming)
  const series: SeriesSpec[] = computeIndicators(closed, {
    ...DEFAULT_INDICATORS,
    rsi: 14,
    bollinger: { period: 20, deviation: 2 },
    kdj: { kPeriod: 9, kSlowingPeriod: 3, dPeriod: 3 },
    atr: 14,
  })
  const ema = new EMA(20).updates(closed.map((x) => x.close))
  series.push({
    id: 'ema20',
    pane: 'price',
    type: 'line',
    label: 'EMA20',
    options: { color: '#9684ff', lineWidth: 1 },
    data: ema.flatMap((v, i) => (v == null ? [] : [{ time: closed[i].time, value: v }])),
  })
  const last = closed.at(-1)
  const levels = last
    ? nearestPerSide(findSupportResistance(findSwingPivots(closed), last.close, 0.003), last.close, 2)
    : []
  const values = Object.fromEntries(series.map((s) => [s.label, (s.data.at(-1) as LinePoint)?.value ?? null]))
  return { series, levels, values, last, forming: bars.length - closed.length }
}
