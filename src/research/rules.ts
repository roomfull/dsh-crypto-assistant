import { period, type Dict } from '../shared/model'

export type Side = 'long' | 'short'
export type SmcOptions = {
  left: number
  right: number
  obLookback: number
  gapBps: number
  useBody: boolean
  breakBy: 'close' | 'wick'
  expiry: number
}
export const defaultsSMC: SmcOptions = {
  left: 2,
  right: 2,
  obLookback: 12,
  gapBps: 0,
  useBody: false,
  breakBy: 'close',
  expiry: 200,
}
export const names: Record<string, string> = {
  smc: 'SMC 结构',
  trend: '趋势',
  volume: '量价',
  capital: '合约资金',
  composite: '综合',
}
export const factors: Record<string, string> = {
  bos: '结构突破',
  choch: '结构转向',
  fvg: '有效缺口',
  ob: '有效订单块',
  sweep: '流动性扫取',
  ma: '均线排列',
  macd: 'MACD',
  higher: '高周期趋势',
  relativeVolume: '相对成交量',
  buyRatio: '主动买入占比',
  change: '价格变化 %',
  oi: '持仓量变化 %',
  funding: '资金费率 %',
  ratio: '账户多空比',
}
export type ScoreModel = {
  weights: Record<string, number>
  thresholds?: Record<string, { long: number; short: number; invert?: boolean }>
  lookback?: number
  veto?: 'oppositeHigher' | 'oppositeStructure'
  interval?: string
  higher?: string
  smc?: Partial<SmcOptions>
}
export const builtins: Record<string, ScoreModel> = {
  smc: { weights: { bos: 25, choch: 20, fvg: 20, ob: 20, sweep: 15 } },
  trend: { weights: { ma: 35, macd: 25, higher: 40 } },
  volume: { weights: { relativeVolume: 30, buyRatio: 40, change: 30 } },
  capital: { weights: { oi: 40, funding: 30, ratio: 30 } },
  composite: { weights: { smc: 35, trend: 25, volume: 20, capital: 20 } },
}
export const signals = [
  'bos',
  'choch',
  'fvg',
  'ob',
  'sweep',
  'touchFvg',
  'touchOb',
  'trend',
  'higher',
  'ma',
  'macd',
  'score',
  'rsi',
  'volumeRatio',
  'close',
  'change',
  'oi',
  'funding',
  'ratio',
  'buyRatio',
]
export type Rule = {
  key: string
  op?: 'gt' | 'gte' | 'lt' | 'lte' | 'eq'
  value?: number
  within?: number
  opposite?: boolean
}
export type Strategy = {
  interval: string
  higher: string
  side: Side | 'both'
  model: string | ScoreModel
  smc?: Partial<SmcOptions>
  all: Rule[]
  any?: Rule[]
  sequence?: Rule[]
  exit?: Rule[]
  capital: number
  sizing: 'fixed' | 'percent' | 'risk'
  size: number
  stopPct: number
  stopAt?: 'swing' | 'ob' | 'percent'
  targets: { r: number; percent: number }[]
  adds?: { r: number; percent: number }[]
  breakEvenR?: number
  trailPct?: number
  feeBps: number
  slippageBps: number
  splitPct?: number
}
export const example: Strategy = {
  interval: '15m',
  higher: '4h',
  side: 'long',
  model: 'trend',
  all: [{ key: 'higher' }, { key: 'score', op: 'gte', value: 60 }],
  sequence: [{ key: 'bos', within: 16 }, { key: 'touchFvg' }],
  capital: 10000,
  sizing: 'percent',
  size: 10,
  stopPct: 1,
  stopAt: 'percent',
  targets: [
    { r: 1, percent: 50 },
    { r: 2, percent: 50 },
  ],
  adds: [],
  breakEvenR: 1,
  trailPct: 1,
  feeBps: 5,
  slippageBps: 2,
  splitPct: 70,
}

export function requireOK(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error(reason)
}

function range(n: unknown, lo: number, hi: number, k: string, int = false) {
  requireOK(
    typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi && (!int || Number.isInteger(n)),
    k + ' 超出范围 ' + lo + '…' + hi,
  )
}

function fields(v: Dict, keys: string[]) {
  requireOK(v && typeof v === 'object' && !Array.isArray(v), '需要配置对象')
  for (const k of Object.keys(v)) requireOK(keys.includes(k), '不支持的配置项 ' + k)
}

export function options(v: Partial<SmcOptions> = {}): SmcOptions {
  fields(v, Object.keys(defaultsSMC))
  const o = { ...defaultsSMC, ...v }
  for (const k of ['left', 'right', 'obLookback'] as const) range(o[k], 1, 100, k, true)
  range(o.expiry, 1, 100000, 'expiry', true)
  range(o.gapBps, 0, 10000, 'gapBps')
  requireOK(['close', 'wick'].includes(o.breakBy) && typeof o.useBody === 'boolean', '结构参数无效')
  return o
}

export function modelConfig(v: ScoreModel) {
  fields(v, ['weights', 'thresholds', 'lookback', 'veto', 'interval', 'higher', 'smc'])
  fields(v.weights, [...Object.keys(factors), 'smc', 'trend', 'volume', 'capital'])
  let sum = 0
  for (const [k, w] of Object.entries(v.weights)) {
    range(w, 0, 10000, k)
    sum += w
  }
  requireOK(sum > 0, '请配置正权重')
  if (v.lookback !== undefined) range(v.lookback, 1, Number.MAX_SAFE_INTEGER, 'lookback', true)
  if (v.veto !== undefined)
    requireOK(['oppositeHigher', 'oppositeStructure'].includes(v.veto), '否决条件无效')
  if (v.interval) period(v.interval)
  if (v.higher) period(v.higher)
  if (v.thresholds) {
    fields(v.thresholds, ['relativeVolume', 'buyRatio', 'change', 'oi', 'funding', 'ratio'])
    for (const [k, t] of Object.entries(v.thresholds)) {
      fields(t, ['long', 'short', 'invert'])
      range(t.long, -1e9, 1e9, k)
      range(t.short, -1e9, 1e9, k)
      if (t.invert != null) requireOK(typeof t.invert === 'boolean', 'invert 需为布尔值')
    }
  }
  options(v.smc)
  return v
}

export const isModelId = (s: unknown): s is string =>
  typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)

export function strategyConfig(v: Strategy) {
  fields(v, [...Object.keys(example), 'smc', 'any', 'exit'])
  period(v.higher)
  period(v.interval)
  requireOK(['long', 'short', 'both'].includes(v.side), '缺方向')
  if (typeof v.model === 'string')
    requireOK(
      Object.hasOwn(builtins, v.model) || isModelId(v.model),
      '请引用内置模型名称、已保存评分模型版本 ID 或嵌入模型配置',
    )
  else modelConfig(v.model)
  options(v.smc)
  for (const group of [v.all, v.any ?? [], v.sequence ?? [], v.exit ?? []]) {
    requireOK(Array.isArray(group), '条件需为数组')
    for (const c of group) {
      fields(c, ['key', 'op', 'value', 'within', 'opposite'])
      requireOK(signals.includes(c.key), '未知信号 ' + c.key)
      if (c.within !== undefined) range(c.within, 1, Number.MAX_SAFE_INTEGER, 'within', true)
      if (c.opposite !== undefined) requireOK(typeof c.opposite === 'boolean', 'opposite 无效')
      if (c.op || c.value !== undefined || signals.indexOf(c.key) >= signals.indexOf('score')) {
        requireOK(['gt', 'gte', 'lt', 'lte', 'eq'].includes(c.op ?? ''), '请填写比较符')
        range(c.value, -1e18, 1e18, c.key)
      }
    }
  }
  requireOK(v.all.length || v.any?.length || v.sequence?.length, '请提供入场条件')
  requireOK(['fixed', 'percent', 'risk'].includes(v.sizing), '仓位方式无效')
  requireOK(['swing', 'ob', 'percent'].includes(v.stopAt ?? 'percent'), '止损类型无效')
  range(v.capital, 0.00000001, 1e15, 'capital')
  range(v.size, 1e-8, v.sizing === 'fixed' ? 1e15 : 100, 'size')
  range(v.stopPct, 0.00001, 99, 'stopPct')
  range(v.trailPct ?? 0, 0, 99, 'trailPct')
  range(v.breakEvenR ?? 0, 0, 1e6, 'breakEvenR')
  range(v.feeBps, 0, 1000, 'feeBps')
  range(v.slippageBps, 0, 1000, 'slippageBps')
  range(v.splitPct ?? 70, 1, 99, 'splitPct')
  for (const levels of [v.targets, v.adds ?? []]) {
    requireOK(Array.isArray(levels), '分批参数无效')
    let prev = 0
    for (const x of levels) {
      fields(x, ['r', 'percent'])
      range(x.r, 0.000001, 1e6, 'r')
      range(x.percent, 0.000001, 100, 'percent')
      requireOK(x.r > prev, 'R 倍数应递增')
      prev = x.r
    }
  }
  requireOK(v.targets.reduce((s, t) => s + t.percent, 0) <= 100.000001, '止盈比例合计超过 100%')
  return v
}

export function maxRuleWithin(r: Strategy, m?: ScoreModel) {
  const seqSpan = (r.sequence ?? []).reduce((acc, c) => acc + (c.within ?? 1), 0)
  const ruleMax = Math.max(
    1,
    seqSpan,
    ...[...r.all, ...(r.any ?? []), ...(r.exit ?? [])].map((c) => c.within ?? 1),
  )
  return Math.max(200, ruleMax, m?.lookback ?? 12, r.smc?.expiry ?? m?.smc?.expiry ?? 200)
}

export function needsCapital(m: ScoreModel) {
  return ['capital', 'oi', 'funding', 'ratio'].some((k) => m.weights[k] > 0)
}

export function higherFor(i: string) {
  return (
    {
      '1m': '15m',
      '3m': '15m',
      '5m': '1h',
      '15m': '4h',
      '30m': '4h',
      '1h': '4h',
      '4h': '1d',
      '1d': '1w',
      '1w': '1w',
    } as Dict
  )[i] as string
}
