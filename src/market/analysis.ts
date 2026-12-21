import type { Candle, SeriesSpec, LinePoint } from '../shared/chartSpec'
import { computeIndicators, DEFAULT_INDICATORS } from './indicators'
import { findSupportResistance, findSwingPivots, nearestPerSide } from './candidates'
import { ADX, CHOP, EMA, NATR } from 'trading-signals'
export interface Bar extends Candle {
  end: number
  quote?: number
  buy?: number
  forming?: boolean
}
export const REGIME_HYSTERESIS = {
  adxTrendOn: 25,
  adxRangeOff: 19,
  chopTrendOn: 46,
  chopRangeOff: 53,
} as const

export interface ChartRegimeSummary {
  trend: {
    adx: number | null
    pdi: number | null
    mdi: number | null
    chop: number | null
    state: 'trending' | 'ranging' | 'transition'
    direction: 'up' | 'down' | 'flat'
  }
  volatility: {
    atr: number | null
    atrPct: number | null
    /** 0.4 × ATR(14) 动态结构外缓冲参考值（非固定硬门槛） */
    stopBufferHint: number | null
    /** 1.0 × ATR(14) 周期单根波动标尺参考值 */
    minSwingStopHint: number | null
  }
  /** 基于前 24 根已收盘 K 线（不含当根突破 K 线）计算的固定基准箱体与当前收盘分位 */
  box24: {
    high: number | null
    low: number | null
    widthPct: number | null
    posPct: number | null
    nearEdge: 'breakout_above' | 'breakdown_below' | 'bottom_20pct' | 'top_20pct' | 'middle' | null
  }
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
  const values: Record<string, number | null> = Object.fromEntries(
    series.map((s) => [s.label, (s.data.at(-1) as LinePoint)?.value ?? null]),
  )

  const hlc = closed.map((c) => ({ high: c.high, low: c.low, close: c.close }))
  const chopSeries = hlc.length ? new CHOP(14).updates(hlc) : []
  const adxInd = new ADX(14)
  let adxVal: number | null = null
  let trendState: ChartRegimeSummary['trend']['state'] = 'transition'
  for (let idx = 0; idx < hlc.length; idx += 1) {
    adxVal = adxInd.update(hlc[idx]!, false)
    const adxAt = adxVal !== null && Number.isFinite(adxVal) ? adxVal : null
    const rawChopAt = chopSeries[idx]
    const chopAt = rawChopAt !== null && rawChopAt !== undefined && Number.isFinite(rawChopAt) ? rawChopAt : null
    if (
      adxAt !== null &&
      adxAt >= REGIME_HYSTERESIS.adxTrendOn &&
      (chopAt === null || chopAt <= REGIME_HYSTERESIS.chopTrendOn)
    ) {
      trendState = 'trending'
    } else if (
      (adxAt !== null && adxAt <= REGIME_HYSTERESIS.adxRangeOff) ||
      (chopAt !== null && chopAt >= REGIME_HYSTERESIS.chopRangeOff)
    ) {
      trendState = 'ranging'
    }
    // Inside deadband (19 < ADX < 25 & 46 < CHOP < 53), trendState retains its prior historical memory!
  }
  const pdiVal =
    adxVal !== null && typeof adxInd.pdi === 'number' && Number.isFinite(adxInd.pdi) ? adxInd.pdi * 100 : null
  const mdiVal =
    adxVal !== null && typeof adxInd.mdi === 'number' && Number.isFinite(adxInd.mdi) ? adxInd.mdi * 100 : null
  const chopRaw = chopSeries.at(-1) ?? null
  const chopVal = chopRaw !== null && Number.isFinite(chopRaw) ? chopRaw : null
  const natrRaw = hlc.length ? (new NATR(14).updates(hlc).at(-1) ?? null) : null
  const atrVal = typeof values['ATR(14)'] === 'number' && Number.isFinite(values['ATR(14)']) ? values['ATR(14)'] : null
  const atrPctVal =
    natrRaw !== null && Number.isFinite(natrRaw)
      ? natrRaw
      : atrVal !== null && last && last.close > 0
        ? (atrVal / last.close) * 100
        : null

  values['NATR%(14)'] = atrPctVal
  values['ADX(14)'] = adxVal !== null && Number.isFinite(adxVal) ? adxVal : null
  values['+DI(14)'] = pdiVal
  values['-DI(14)'] = mdiVal
  values['CHOP(14)'] = chopVal

  const cleanAdx = values['ADX(14)']
  let trendDir: ChartRegimeSummary['trend']['direction'] = 'flat'
  if (pdiVal !== null && mdiVal !== null && Math.abs(pdiVal - mdiVal) >= 3) {
    trendDir = pdiVal > mdiVal ? 'up' : 'down'
  }

  // Fixed prior 24-bar reference window (excluding the current bar `last`) so breakouts are not swallowed by self-expansion!
  const priorRef24 = closed.length >= 2 ? closed.slice(-25, -1) : closed
  let boxHigh: number | null = null
  let boxLow: number | null = null
  let boxWidthPct: number | null = null
  let boxPosPct: number | null = null
  let nearEdge: ChartRegimeSummary['box24']['nearEdge'] = null
  if (priorRef24.length > 0 && last) {
    boxHigh = Math.max(...priorRef24.map((b) => b.high))
    boxLow = Math.min(...priorRef24.map((b) => b.low))
    if (boxLow > 0) {
      boxWidthPct = Number((((boxHigh - boxLow) / boxLow) * 100).toFixed(4))
    }
    boxPosPct =
      boxHigh > boxLow ? Number((((last.close - boxLow) / (boxHigh - boxLow)) * 100).toFixed(2)) : 50
    nearEdge =
      boxPosPct > 100
        ? 'breakout_above'
        : boxPosPct < 0
          ? 'breakdown_below'
          : boxPosPct <= 20
            ? 'bottom_20pct'
            : boxPosPct >= 80
              ? 'top_20pct'
              : 'middle'
  }

  const regime: ChartRegimeSummary = {
    trend: {
      adx: cleanAdx,
      pdi: pdiVal,
      mdi: mdiVal,
      chop: chopVal,
      state: trendState,
      direction: trendDir,
    },
    volatility: {
      atr: atrVal,
      atrPct: atrPctVal,
      stopBufferHint: atrVal !== null ? Number((atrVal * 0.4).toPrecision(6)) : null,
      minSwingStopHint: atrVal !== null ? Number((atrVal * 1.0).toPrecision(6)) : null,
    },
    box24: {
      high: boxHigh,
      low: boxLow,
      widthPct: boxWidthPct,
      posPct: boxPosPct,
      nearEdge,
    },
  }

  return { series, levels, values, regime, last, forming: bars.length - closed.length }
}
