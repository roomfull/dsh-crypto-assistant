import type { Bar } from '../market/analysis'
import type { Dict } from '../shared/model'
import { Engine, hit, matches, preset, type Frame, type Series } from './engine'
import { maxRuleWithin, requireOK, strategyConfig, type ScoreModel, type Strategy, type Side } from './rules'
import { step } from './history'

export type Leg = { time: number; reason: string; qty: number; price: number; fee: number }
export type Deal = {
  side: Side
  start: number
  end: number
  gross: number
  fees: number
  funding: number
  net: number
  legs: Leg[]
  ambiguous: number
  signal?: number
}

export function stats(deals: { net: number }[]) {
  let wins = 0,
    losses = 0,
    gain = 0,
    loss = 0,
    streak = 0,
    worst = 0
  for (const t of deals) {
    if (t.net > 1e-9) {
      wins++
      gain += t.net
      streak = 0
    } else if (t.net < -1e-9) {
      losses++
      loss -= t.net
      worst = Math.max(worst, ++streak)
    } else streak = 0
  }
  const n = deals.length
  return {
    count: n,
    wins,
    losses,
    even: n - wins - losses,
    winRate: n ? (wins / n) * 100 : null,
    profitFactor: loss ? gain / loss : null,
    payoff: wins && losses ? gain / wins / (loss / losses) : null,
    expectancy: n ? (gain - loss) / n : null,
    maxLossStreak: worst,
    net: gain - loss,
  }
}

type Position = Deal & {
  d: number
  qty: number
  avg: number
  initial: number
  baseQty: number
  totalQty: number
  risk: number
  stop: number
  best: number
  target: number
  add: number
}

export function simulate(
  data: Series,
  r: Strategy,
  from: number,
  to: number,
  spot: boolean,
  detail = new Map<number, Bar[]>(),
  progress?: (n: number, total: number) => void,
  resolvedModel?: ScoreModel,
) {
  strategyConfig(r)
  if (spot) requireOK(r.side === 'long', '现货只支持多头策略')
  const model = resolvedModel ?? (typeof r.model === 'string' ? preset(r.model, spot) : r.model)
  const keepFrames = Math.max(6800, maxRuleWithin(r, model) + 500)
  const trimBatch = Math.min(500, Math.max(100, Math.floor(keepFrames * 0.05)))
  const engine = new Engine(data, model, r.smc),
    frames: Frame[] = []
  const trades: Deal[] = [],
    curve: { time: number; equity: number }[] = [],
    monthly: Dict = {},
    ambiguousTimes = new Set<number>()
  const split = from + ((to - from) * (r.splitPct ?? 70)) / 100
  let p: Position | undefined,
    cash = r.capital,
    peak = cash,
    drawdown = 0,
    skips = 0,
    fi = 0,
    approxFunding = 0,
    ambiguous = 0,
    previousEquity = cash
  const fee = r.feeBps / 10000,
    slip = r.slippageBps / 10000
  let taken = 0
  const remainingShare = r.targets.map((level) => Math.max(0, 100 - (taken += level.percent)) / 100)
  const price = (px: number, d: number) => px * (1 + d * slip)
  function enter(b: Bar, side: Side, f: Frame): Position | undefined {
    const d = side === 'long' ? 1 : -1,
      x = price(b.open, d)
    const stop = r.stopAt && r.stopAt !== 'percent' ? f.stop[side][r.stopAt] : x * (1 - (d * r.stopPct) / 100)
    if (!stop || (x - stop) * d <= 0 || cash <= 0) {
      skips++
      return
    }
    const risk = Math.abs(stop - x)
    const qty = Math.min(
      cash / (x * (1 + fee)),
      r.sizing === 'risk'
        ? (cash * r.size) / 100 / risk
        : (r.sizing === 'fixed' ? r.size : (cash * r.size) / 100) / x,
    )
    const cost = qty * x * fee
    cash -= cost
    return {
      side,
      d,
      qty,
      baseQty: qty,
      totalQty: qty,
      avg: x,
      initial: x,
      best: x,
      risk,
      stop,
      start: b.time * 1000,
      end: 0,
      fees: cost,
      funding: 0,
      gross: 0,
      net: 0,
      target: 0,
      add: 0,
      ambiguous: 0,
      signal: f.bar.end + 1,
      legs: [{ time: b.time * 1000, qty, price: x, fee: cost, reason: '开仓' }],
    }
  }
  function close(pos: Position, quote: number, time: number, qty: number, reason: string) {
    qty = Math.min(pos.qty, qty)
    const px = price(quote, -pos.d),
      cost = px * qty * fee,
      pnl = (px - pos.avg) * qty * pos.d
    cash += pnl - cost
    pos.qty -= qty
    pos.fees += cost
    pos.gross += pnl
    pos.legs.push({ time, price: px, qty, fee: cost, reason })
    if (pos.qty <= pos.baseQty * 1e-10) {
      pos.end = time
      pos.net = pos.gross - pos.fees + pos.funding
      trades.push(pos)
      p = undefined
    }
  }
  function fund(b: Bar) {
    while (fi < data.funding.length && data.funding[fi].ts <= b.end) {
      const f = data.funding[fi++]
      if (!p || f.ts <= p.start) continue
      if (!f.mark) approxFunding++
      const paid = -p.d * (f.mark || f.proxy || b.open) * p.qty * f.rate
      cash += paid
      p.funding += paid
    }
  }
  function track(pos: Position, b: Bar, base: number, allowDetail: boolean) {
    const d = pos.d,
      t = b.time * 1000
    const favorable = d === 1 ? b.high : b.low,
      bad = d === 1 ? b.low : b.high
    const stop = (bad - pos.stop) * d <= 0
    const reaches = (v: number) => (favorable - pos.initial) * d >= v * pos.risk - 1e-12
    const target = r.targets[pos.target],
      add = r.adds?.[pos.add]
    const conflict = stop && ((target && reaches(target.r)) || (add && reaches(add.r)))
    if (conflict && allowDetail) {
      const sub = detail.get(base)
      if (
        sub?.length &&
        sub[0].time === b.time &&
        sub.at(-1)!.end === b.end &&
        sub.every((v, i) => !i || v.time * 1000 === sub[i - 1].end + 1)
      ) {
        for (const x of sub) {
          if (!p) break
          track(p, x, base, false)
        }
        return
      }
    }
    if (conflict) {
      ambiguousTimes.add(base)
      ambiguous++
      pos.ambiguous++
    }
    if (stop) {
      close(pos, (b.open - pos.stop) * d <= 0 ? b.open : pos.stop, t, pos.qty, '止损')
      return
    }
    while (p) {
      const a = r.adds?.[pos.add],
        z = r.targets[pos.target]
      if (a && (!z || a.r < z.r) && reaches(a.r)) {
        pos.add++
        const x = price(pos.initial + d * pos.risk * a.r, d)
        if (x <= 0) break
        const qty = Math.min((pos.baseQty * a.percent) / 100, Math.max(0, cash / (x * (1 + fee)) - pos.qty))
        if (qty <= 0) {
          skips++
          continue
        }
        const cost = x * qty * fee
        pos.avg = (pos.avg * pos.qty + qty * x) / (pos.qty + qty)
        pos.qty += qty
        pos.totalQty += qty
        pos.fees += cost
        cash -= cost
        pos.legs.push({ time: t, reason: '加仓', qty, price: x, fee: cost })
      } else if (z && reaches(z.r)) {
        const remaining = pos.totalQty * remainingShare[pos.target++]
        close(pos, pos.initial + d * pos.risk * z.r, t, pos.qty - remaining, '分批止盈')
      } else break
    }
    pos.best = d === 1 ? Math.max(pos.best, favorable) : Math.min(pos.best, favorable)
  }
  const tighten = (x: Position, n: number) => {
    if ((n - x.stop) * x.d > 0) x.stop = n
  }
  const stride = Math.max(1, Math.ceil(data.bars.length / 1500))
  const sides: Side[] = r.side === 'both' ? ['long', 'short'] : [r.side]
  for (let idx = 0; idx < data.bars.length; idx++) {
    const b = data.bars[idx],
      t = b.time * 1000
    if (idx % 1024 === 0) progress?.(idx, data.bars.length)
    if (b.end >= to) break
    const last = frames.at(-1)
    if (t >= from && last) {
      if (!spot) fund({ ...b, end: t + 999 })
      if (p) {
        const side = p.side
        if (r.exit?.some((c) => hit(frames, frames.length - 1, c, side)))
          close(p, b.open, t, p.qty, '条件退出')
      } else {
        for (const side of sides) {
          if (matches(frames, frames.length - 1, r, side)) {
            p = enter(b, side, last)
            break
          }
        }
      }
      if (!spot) fund(b)
      if (p) track(p, b, t, true)
      if (p) {
        if (r.breakEvenR && (p.best - p.initial) * p.d >= p.risk * r.breakEvenR) tighten(p, p.avg)
        if (r.trailPct) tighten(p, p.best * (1 - (p.d * r.trailPct) / 100))
      }
      const equity = cash + (p ? (b.close - p.avg) * p.qty * p.d : 0)
      peak = Math.max(peak, equity)
      drawdown = Math.max(drawdown, ((peak - equity) / peak) * 100)
      const month = new Date(t).toISOString().slice(0, 7)
      monthly[month] = (monthly[month] || 0) + equity - previousEquity
      previousEquity = equity
      const next = data.bars[idx + 1]
      if (idx % stride === 0 || !next || next.end >= to) curve.push({ time: t, equity })
    }
    const f = engine.step(b)
    frames.push(f)
    if (frames.length > keepFrames) frames.splice(0, trimBatch)
  }
  return {
    from,
    to,
    rule: r,
    split,
    summary: {
      ...stats(trades),
      drawdown,
      equity: previousEquity,
      returnPct: (previousEquity / r.capital - 1) * 100,
      fees: trades.reduce((x, y) => x + y.fees, 0) + (p?.fees ?? 0),
      funding: trades.reduce((x, y) => x + y.funding, 0) + (p?.funding ?? 0),
      approxFunding,
      skips,
      ambiguous,
    },
    inSample: stats(trades.filter((x) => x.end < split)),
    outOfSample: stats(trades.filter((x) => x.start >= split)),
    crossSplit: trades.filter((x) => x.start < split && x.end >= split).length,
    monthly,
    curve,
    trades,
    open: p,
    ambiguousTimes: [...ambiguousTimes],
    resolution: step(r.interval),
  }
}
