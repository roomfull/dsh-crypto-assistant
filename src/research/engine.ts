import type { Bar } from '../market/analysis'
import { MACD, EMA, SMA, RSI, ATR } from 'trading-signals'
import {
  options,
  builtins,
  factors,
  names,
  type Rule,
  type Strategy,
  type SmcOptions,
  type Side,
  type ScoreModel,
} from './rules'
import type { Dict } from '../shared/model'

type Direction = 1 | -1 | 0
export type Event = {
  kind: string
  time: number
  confirmed: number
  price: number
  direction: Direction
  origin?: number
  index: number
}
export type Zone = {
  kind: 'fvg' | 'ob'
  direction: Direction
  time: number
  confirmed: number
  index: number
  low: number
  high: number
  status: 'fresh' | 'partial' | 'filled' | 'invalid' | 'expired'
  until?: number
}
export class Structure {
  readonly cfg: SmcOptions
  readonly events: Event[] = []
  readonly zones: Zone[] = []
  active: Zone[] = []
  direction: Direction = 0
  private window: Bar[] = []
  private last: Record<string, Event> = {}
  high?: Event
  low?: Event
  private used = new Set<number>()
  index = -1
  constructor(config: Partial<SmcOptions> = {}) {
    this.cfg = options(config)
  }
  step(b: Bar) {
    const { left, right, expiry, obLookback, breakBy, gapBps, useBody } = this.cfg
    const index = ++this.index
    const add = (kind: string, direction: Direction, price: number, from?: number) => {
      const event = { kind, price, direction, time: b.time, confirmed: b.end + 1, origin: from, index }
      this.events.push(event)
      this.last[kind + direction] = event
      return event
    }
    this.active = this.active.filter((z) => {
      const up = z.direction === 1
      if (index - z.index > expiry) z.status = 'expired'
      else if (up ? b.close < z.low : b.close > z.high) z.status = 'invalid'
      else if (b.low <= z.high && b.high >= z.low) {
        if (z.status === 'fresh')
          add(z.kind === 'fvg' ? 'touchFvg' : 'touchOb', z.direction, up ? z.high : z.low, z.time)
        z.status = (up ? b.low <= z.low : b.high >= z.high) ? 'filled' : 'partial'
      }
      if (z.status === 'fresh' || z.status === 'partial') return true
      z.until = b.time
      return false
    })
    const zone = (kind: Zone['kind'], d: Direction, low: number, high: number, t: number) => {
      if (high <= low) return
      const z: Zone = { kind, direction: d, time: t, index, confirmed: b.end + 1, low, high, status: 'fresh' }
      this.zones.push(z)
      this.active.push(z)
      add(kind, d, low, t)
    }
    const w = this.window
    const a = w.at(-2)
    if (a && b.low > a.high * (1 + gapBps / 10000)) zone('fvg', 1, a.high, b.low, a.time)
    if (a && b.high < a.low * (1 - gapBps / 10000)) zone('fvg', -1, b.high, a.low, a.time)
    const check = (d: 1 | -1, p?: Event) => {
      if (!p || this.used.has(p.index)) return
      const extreme = d > 0 ? b.high : b.low
      if ((extreme - p.price) * d <= 0) return
      if (breakBy === 'close' && (b.close - p.price) * d <= 0) {
        if ((b.close - p.price) * d < 0) add('sweep', d > 0 ? -1 : 1, p.price, p.origin)
        return
      }
      this.used.add(p.index)
      add(!this.direction ? 'break' : this.direction === d ? 'bos' : 'choch', d, p.price, p.origin)
      this.direction = d
      const source = w
        .slice(-obLookback)
        .reverse()
        .find((x) => (x.close - x.open) * d < 0)
      if (source)
        zone(
          'ob',
          d,
          useBody ? Math.min(source.open, source.close) : source.low,
          useBody ? Math.max(source.open, source.close) : source.high,
          source.time,
        )
    }
    // If both wicks break, only the close-side determines direction.
    if (breakBy === 'wick' && this.high && this.low && b.high > this.high.price && b.low < this.low.price) {
      if (b.close > b.open) check(1, this.high)
      else if (b.close < b.open) check(-1, this.low)
    } else {
      check(1, this.high)
      check(-1, this.low)
    }
    w.push(b)
    if (w.length >= left + right + 1) {
      const section = w.slice(-left - right - 1),
        p = section[left]
      if (section.every((x) => x === p || x.high < p.high)) {
        const k = this.high
          ? p.high > this.high.price
            ? 'HH'
            : p.high < this.high.price
              ? 'LH'
              : 'EQH'
          : 'H'
        if (this.high) this.used.delete(this.high.index)
        this.high = add(k, 1, p.high, p.time)
      } else if (section.every((x) => x === p || x.low > p.low)) {
        const k = this.low ? (p.low > this.low.price ? 'HL' : p.low < this.low.price ? 'LL' : 'EQL') : 'L'
        if (this.low) this.used.delete(this.low.index)
        this.low = add(k, -1, p.low, p.time)
      }
      if (!this.direction && this.high && this.low) {
        if (this.high.kind === 'HH' && this.low.kind === 'HL') this.direction = 1
        if (this.high.kind === 'LH' && this.low.kind === 'LL') this.direction = -1
      }
    }
    if (w.length > Math.max(obLookback, left + right + 1)) w.shift()
    if (this.events.length > 5000) this.events.splice(0, 1000)
    if (this.zones.length > 5000) this.zones.splice(0, 1000)
  }
  recent(key: string, d: number, within: number) {
    return (this.last[key + d]?.index ?? -Infinity) > this.index - within
  }
  view() {
    return {
      direction: this.direction,
      high: this.high,
      low: this.low,
      events: this.events.slice(-150),
      zones: this.zones.slice(-100),
      rules: this.cfg,
    }
  }
}
export function structure(bars: Bar[], config?: Partial<SmcOptions>, now = Date.now()) {
  const smc = new Structure(config)
  for (const b of bars) if (b.end < now) smc.step(b)
  return smc.view()
}
export type Metric = { ts: number; oi?: number | null; ratio?: number | null }
export type Funding = { ts: number; rate: number; mark?: number; proxy?: number; hours?: number }
export function fundingExpiry(f: Funding) {
  // Allow up to one second of early settlement jitter only when calculating expiry.
  const minute = Math.ceil(f.ts / 60000) * 60000
  return (minute - f.ts <= 1000 ? minute : f.ts) + (f.hours ?? 8) * 3600000
}
export type Series = { bars: Bar[]; higher: Bar[]; metrics: Metric[]; funding: Funding[] }
export type Frame = {
  bar: Bar
  values: Dict
  signals: Record<string, number>
  scores: Record<Side, number | null>
  stop: Record<Side, { swing?: number; ob?: number }>
}
const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
class Technical {
  private ma = [20, 50, 200].map((n) => new SMA(n))
  private macd = new MACD(new EMA(12), new EMA(26), new EMA(9))
  private rsi = new RSI(14)
  private atr = new ATR(14)
  private vol: number[] = []
  private previous?: number
  update(b: Bar) {
    const [ma20, ma50, ma200] = this.ma.map((m) => m.add(b.close))
    const hist = this.macd.add(b.close)?.histogram
    const ma =
      valid(ma200) && valid(ma20) && valid(ma50)
        ? ma20 > ma50 && ma50 > ma200
          ? 1
          : ma20 < ma50 && ma50 < ma200
            ? -1
            : 0
        : null
    const change = this.previous ? (b.close / this.previous - 1) * 100 : null
    this.previous = b.close
    const avg = this.vol.length === 20 ? this.vol.reduce((x, y) => x + y) / 20 : 0
    const volumeRatio = avg > 0 && valid(b.volume) ? b.volume / avg : null
    this.vol.push(b.volume ?? NaN)
    if (this.vol.length > 20) this.vol.shift()
    return {
      ma20,
      ma50,
      ma200,
      ma,
      macd: valid(hist) ? Math.sign(hist) : null,
      hist,
      rsi: this.rsi.add(b.close),
      atr: this.atr.add(b),
      change,
      volumeRatio,
      buyRatio: b.quote && valid(b.buy) ? b.buy / b.quote : null,
      close: b.close,
    }
  }
}
function round(n: number) {
  return Math.round(n * 100) / 100
}
export function score(m: ScoreModel, v: Dict, s: Structure, side: Side, detail = true) {
  const d = side === 'long' ? 1 : -1
  const parts: Dict[] = []
  const within = m.lookback ?? 12
  let vetoed = false
  const raw: Dict = { ...v, relativeVolume: v.volumeRatio }
  function factor(k: string): number | null {
    if (
      ['bos', 'choch', 'fvg', 'ob', 'sweep'].includes(k) &&
      s.index + 1 < Math.max(s.cfg.left + s.cfg.right + 1, within)
    )
      return null
    if (['bos', 'choch', 'sweep'].includes(k)) return +s.recent(k, d, within)
    if (k === 'fvg' || k === 'ob') return +s.active.some((z) => z.kind === k && z.direction === d)
    const n = raw[k]
    if (!valid(n)) return null
    const t = m.thresholds?.[k]
    if (t) return +((n - t[side]) * d * (t.invert ? -1 : 1) >= 0)
    switch (k) {
      case 'ma':
      case 'macd':
      case 'higher':
        return +(n === d)
      case 'relativeVolume':
        return valid(v.change) ? +(v.change * d > 0) * Math.min(1, n / 2) : null
      case 'buyRatio':
        return Math.max(0, Math.min(1, 0.5 + d * (n - 0.5) * 5))
      case 'change':
        return Math.min(1, Math.max(0, n * d))
      case 'oi':
        return valid(v.change) ? +(n > 0 && v.change * d > 0) : null
      case 'funding':
        return n === 0 ? 0.5 : +(n * d < 0)
      case 'ratio':
        return n === 1 ? 0.5 : +((n - 1) * d < 0)
      default:
        return null
    }
  }
  const sum = Object.values(m.weights).reduce((a, b) => a + b, 0)
  let available = 0,
    total = 0
  function collect(weights: Record<string, number>, scale: number) {
    for (const [k, w] of Object.entries(weights)) {
      if (!w) continue
      const weight = w * scale
      if (Object.hasOwn(builtins, k)) {
        collect(builtins[k].weights, weight / 100)
        continue
      }
      const hit = factor(k)
      if (hit != null) {
        available += weight
        total += hit * weight
      }
      if (detail)
        parts.push({
          key: k,
          label: factors[k],
          value: raw[k] ?? hit,
          weight: round(weight),
          points: hit == null ? null : round(hit * weight),
        })
    }
  }
  collect(m.weights, 100 / sum)
  if (m.veto === 'oppositeHigher' && !valid(v.higher))
    return { score: null, coverage: round(available), parts, missing: '缺少高周期', vetoed: false }
  vetoed =
    (m.veto === 'oppositeHigher' && v.higher === -d) || (m.veto === 'oppositeStructure' && s.direction === -d)
  return {
    score: available < 99.999999 ? null : vetoed ? 0 : round(total),
    coverage: round(available),
    parts,
    vetoed,
  }
}
export function preset(key: string, spot: boolean): ScoreModel {
  if (key === 'composite' && spot) return { weights: { smc: 35, trend: 25, volume: 20 } }
  if (!Object.hasOwn(builtins, key)) throw Error('评分模型不存在')
  return builtins[key]
}
export class Engine {
  s: Structure
  private tech = new Technical()
  private higher = new Technical()
  private hi = 0
  private oi = 0
  private fi = 0
  private h: Dict = {}
  constructor(
    readonly data: Series,
    readonly model: ScoreModel,
    config?: Partial<SmcOptions>,
  ) {
    this.s = new Structure(config ?? model.smc)
  }
  step(b: Bar): Frame {
    const { higher, metrics, funding } = this.data
    while (this.hi < higher.length && higher[this.hi].end <= b.end)
      this.h = this.higher.update(higher[this.hi++])
    // Metric buckets without publication timestamps are used after the entire five-minute bucket.
    while (this.oi < metrics.length && metrics[this.oi].ts + 300000 <= b.end + 1) this.oi++
    while (this.fi < funding.length && funding[this.fi].ts <= b.end) this.fi++
    const o = metrics[this.oi - 1],
      before = metrics[this.oi - 2],
      f = funding[this.fi - 1]
    const fresh = o && b.end - o.ts < 600000
    this.s.step(b)
    const hasOi = Boolean(fresh && valid(o?.oi) && o!.oi >= 0)
    const hasPrevOi = Boolean(valid(before?.oi) && before!.oi > 0)
    const values: Dict = {
      ...this.tech.update(b),
      trend: this.s.direction,
      higher: this.h.ma ?? null,
      higherEnd: higher[this.hi - 1]?.end,
      oi: hasOi && hasPrevOi && o.ts - before!.ts === 300000 ? (o.oi! / before!.oi! - 1) * 100 : null,
      oiValue: hasOi ? o.oi! : null,
      ratio: fresh && valid(o?.ratio) ? o.ratio! : null,
      metricsTime: o?.ts,
      funding: f && b.end <= fundingExpiry(f) ? f.rate * 100 : null,
      fundingTime: f?.ts,
    }
    const signals: Record<string, number> = {}
    for (const e of this.s.events.slice(-24)) {
      if (e.index === this.s.index) signals[e.kind + e.direction] = 1
    }
    const stop = (d: number) => {
      const z = this.s.active.findLast((z) => z.kind === 'ob' && z.direction === d)
      return { swing: d === 1 ? this.s.low?.price : this.s.high?.price, ob: d === 1 ? z?.low : z?.high }
    }
    return {
      bar: b,
      values,
      signals,
      scores: {
        long: score(this.model, values, this.s, 'long', false).score,
        short: score(this.model, values, this.s, 'short', false).score,
      },
      stop: { long: stop(1), short: stop(-1) },
    }
  }
}
export function analyze(data: Series, m: ScoreModel, spot: boolean, config?: Partial<SmcOptions>) {
  const eng = new Engine(data, m, config)
  let frame: Frame | undefined
  const frames: Frame[] = []
  for (const b of data.bars) {
    frame = eng.step(b)
    frames.push(frame)
  }
  if (!frame) throw Error('没有已收盘数据')
  const both = (model: ScoreModel) => ({
    long: score(model, frame!.values, eng.s, 'long'),
    short: score(model, frame!.values, eng.s, 'short'),
  })
  const models = Object.fromEntries(
    Object.keys(names)
      .filter((k) => !spot || k !== 'capital')
      .map((k) => [k, both(preset(k, spot))]),
  )
  return { frame, frames, models, selected: both(m), smc: eng.s.view() }
}
export function ruleSide(c: Rule, side: Side): Side {
  return c.opposite ? (side === 'long' ? 'short' : 'long') : side
}
export function hit(frames: Frame[], i: number, c: Rule, side: Side) {
  const direction = ruleSide(c, side)
  const d = direction === 'long' ? 1 : -1
  for (let j = i; j >= 0 && j > i - (c.within ?? 1); j--) {
    const f = frames[j]
    const x = c.key === 'score' ? f.scores[direction] : (f.values[c.key] ?? f.signals[c.key + d])
    if (!valid(x)) continue
    if (!c.op) {
      if (['trend', 'higher', 'ma', 'macd'].includes(c.key) ? x === d : x === 1) return true
      continue
    }
    const n = c.value!
    if (
      c.op === 'gt'
        ? x > n
        : c.op === 'gte'
          ? x >= n
          : c.op === 'lt'
            ? x < n
            : c.op === 'lte'
              ? x <= n
              : x === n
    )
      return true
  }
  return false
}
export function matches(frames: Frame[], i: number, r: Strategy, side: Side) {
  if (i < 0 || (r.side !== 'both' && r.side !== side)) return false
  if (
    !r.all.every((x) => hit(frames, i, x, side)) ||
    (r.any?.length && !r.any.some((x) => hit(frames, i, x, side)))
  )
    return false
  let at = i
  const seq = r.sequence ?? []
  for (let j = seq.length - 1; j >= 0; j--) {
    const c = seq[j],
      limit = Math.max(0, at - (c.within ?? 1) + 1)
    while (at >= limit && !hit(frames, at, { ...c, within: 1 }, side)) at--
    if (at < limit) return false
    at--
  }
  return true
}
