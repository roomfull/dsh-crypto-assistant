import { EMA, SMA, BollingerBands, MACD } from 'trading-signals'
import { Engine, Structure, preset, type Frame, type Funding, type Metric } from '../research/engine'
import { builtins, higherFor, needsCapital, signals as researchSignals, type ScoreModel, type Side, type SmcOptions } from '../research/rules'
import type { Bar } from '../market/analysis'
import { check } from './rules'
import type { Dict } from '../shared/model'

export type CompareOp = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'between' | 'cross_above' | 'cross_below'

export type MetricRef = {
  field: string
  offset?: number
  mul?: number
  add?: number
}

export type Operand = number | string | MetricRef

export type SmcSignalName = 'bos' | 'choch' | 'fvg' | 'ob' | 'sweep' | 'touchFvg' | 'touchOb'

export type HookSequenceStep =
  | {
      key?: string
      smc?: SmcSignalName
      field?: string
      op?: CompareOp
      value?: Operand | [number, number]
      direction?: 'long' | 'short'
      opposite?: boolean
      within?: number
      withinBars?: number
    }
  | {
      expr: HookExpr
      within?: number
      withinBars?: number
    }

export type HookExpr =
  | {
      all?: HookExpr[]
      any?: HookExpr[]
      sequence?: HookSequenceStep[]
      side?: 'long' | 'short' | 'both'
      model?: string | ScoreModel
      higher?: string
      smc?: Partial<SmcOptions>
    }
  | { not: HookExpr }
  | {
      smc: SmcSignalName
      direction?: 'long' | 'short'
      within?: number
      withinBars?: number
      opposite?: boolean
    }
  | {
      key?: string
      left?: Operand
      field?: string
      op?: CompareOp
      right?: Operand | [number, number]
      value?: Operand | [number, number]
      within?: number
      withinBars?: number
      opposite?: boolean
      direction?: 'long' | 'short'
    }

export type HookEvalInput = {
  symbol: string
  quote: {
    lastPrice: number
    markPrice: number
    bidPrice?: number
    askPrice?: number
    bookSource?: 'live_bbo' | 'rest_bbo' | 'mark_fallback'
    lastPriceSource?: 'agg_trade' | 'ticker' | 'paper_quote' | 'mark_fallback'
    lastTradeTs?: number
    markTs?: number
    change24h?: number
    fundingRate?: number
    oi?: number
    ratio?: number
    buyRatio?: number
    microprice?: number | null
    microSkewBps?: number | null
    ofiNorm1m?: number | null
    ofiNorm5m?: number | null
    takerBuyRatio1m?: number | null
    takerBuyRatio5m?: number | null
    vpin?: number | null
    vwap1h?: number | null
    vwap1hDistBps?: number | null
    drawdownFromHighBps15m?: number | null
    bounceFromLowBps15m?: number | null
  }
  closedBars: Bar[]
  higherBars?: Bar[]
  metrics?: Metric[]
  funding?: Funding[]
  prevQuotePrice?: number
  unfilledAgeSec?: number
  position?: {
    side: 'LONG' | 'SHORT'
    qty: number
    entryPrice: number
    unrealizedPnl: number
    initialRiskUsdt?: number
    mfeUsdt?: number
    maeUsdt?: number
  } | null
}

const ALLOWED_SMC = new Set<string>(['bos', 'choch', 'fvg', 'ob', 'sweep', 'touchFvg', 'touchOb'])
const BOOLEAN_RULE_KEYS = new Set<string>([
  ...ALLOWED_SMC,
  'trend',
  'higher',
  'ma',
  'macd',
  'isBullish',
  'isBearish',
  'hasPosition',
])
const DIRECTIONAL_RESEARCH_KEYS = new Set<string>([...ALLOWED_SMC, 'trend', 'higher', 'ma', 'macd', 'score'])
const ALLOWED_OPS = new Set<string>(['gt', 'gte', 'lt', 'lte', 'eq', 'between', 'cross_above', 'cross_below'])

const ALLOWED_FIELDS = new Set<string>([
  ...researchSignals,
  'lastPrice',
  'markPrice',
  'bidPrice',
  'askPrice',
  'spreadBps',
  'change24h',
  'funding',
  'fundingRate',
  'oi',
  'oiChange',
  'oiValue',
  'macdSign',
  'open',
  'high',
  'low',
  'close',
  'volume',
  'body',
  'upperWick',
  'lowerWick',
  'range',
  'isBullish',
  'isBearish',
  'ema9',
  'ema20',
  'ema50',
  'ema200',
  'sma20',
  'ma20',
  'ma50',
  'ma200',
  'rsi14',
  'atr14',
  'macd',
  'macdSignal',
  'macdHist',
  'bbUpper',
  'bbMiddle',
  'bbLower',
  'volSma20',
  'volumeRatio',
  'highestHigh20',
  'lowestLow20',
  'hasPosition',
  'positionQty',
  'positionEntry',
  'positionPnlUsdt',
  'positionPnlPct',
  'positionPnlR',
  'mfeUsdt',
  'maeUsdt',
  'mfeR',
  'maeR',
  'unfilledAgeSec',
  'microprice',
  'microSkewBps',
  'ofiNorm1m',
  'ofiNorm5m',
  'takerBuyRatio1m',
  'takerBuyRatio5m',
  'vpin',
  'vwap1h',
  'vwap1hDistBps',
  'drawdownFromHighBps15m',
  'bounceFromLowBps15m',
])

function normalizeFieldAlias(name: string): string {
  if (name === 'rsi') return 'rsi14'
  if (name === 'atr') return 'atr14'
  return name
}

function readWithin(obj: Dict, fallback: number, max = 200): number {
  const raw = obj.withinBars !== undefined ? obj.withinBars : obj.within
  if (raw === undefined) return fallback
  const n = Number(raw)
  check(Number.isInteger(n) && n >= 1 && n <= max, `within/withinBars 须为 1..${max} 的整数`)
  return n
}

function validateOperand(op: unknown, allowRange = false) {
  if (allowRange && Array.isArray(op)) {
    check(
      op.length === 2 &&
        typeof op[0] === 'number' &&
        typeof op[1] === 'number' &&
        Number.isFinite(op[0]) &&
        Number.isFinite(op[1]) &&
        op[0] <= op[1],
      'between 区间参数须为 [min, max] 且 min <= max',
    )
    return
  }
  if (typeof op === 'number') {
    check(Number.isFinite(op), '条件数值必须为有限数字')
    return
  }
  if (typeof op === 'string') {
    const f = normalizeFieldAlias(op)
    check(ALLOWED_FIELDS.has(f), `不支持的指标或字段名: ${op}`)
    return
  }
  check(op && typeof op === 'object' && !Array.isArray(op), '操作数须为数值、字段名或 { field, offset?, mul?, add? }')
  const m = op as MetricRef & { key?: string }
  const rawName = typeof m.field === 'string' ? m.field : typeof m.key === 'string' ? m.key : ''
  const f = rawName ? normalizeFieldAlias(rawName) : ''
  check(f && ALLOWED_FIELDS.has(f), `不支持的指标或字段名: ${String(rawName)}`)
  if (m.offset !== undefined) {
    check(Number.isInteger(m.offset) && m.offset >= 0 && m.offset <= 50, 'offset 回看根数须在 0..50 之间')
  }
  if (m.mul !== undefined) check(typeof m.mul === 'number' && Number.isFinite(m.mul), 'mul 系数须为有限数字')
  if (m.add !== undefined) check(typeof m.add === 'number' && Number.isFinite(m.add), 'add 偏移须为有限数字')
}

function sequenceStepToExpr(step: Dict): { expr: HookExpr; within: number } {
  // IV-1: Match research/engine.ts matches() where omitted step.within defaults to 1!
  const within = readWithin(step, 1, 200)
  if ('expr' in step && step.expr) {
    return { expr: step.expr as HookExpr, within }
  }
  const hasGroup = Array.isArray(step.all) || Array.isArray(step.any) || 'not' in step
  if (hasGroup) {
    const { within: _w, withinBars: _wb, ...rest } = step
    return { expr: rest as HookExpr, within }
  }
  const key = String(step.key || step.smc || step.field || step.left || '')
  check(key.length > 0, 'sequence 步骤需包含 expr 或 key/smc/field')
  if (ALLOWED_SMC.has(key) && step.op === undefined) {
    return {
      expr: {
        smc: key as SmcSignalName,
        ...(step.direction ? { direction: step.direction } : {}),
        ...(step.opposite !== undefined ? { opposite: Boolean(step.opposite) } : {}),
        within: 1,
      },
      within,
    }
  }
  const { within: _w, withinBars: _wb, ...leaf } = step
  return {
    expr: { ...leaf, within: 1 } as HookExpr,
    within,
  }
}

/**
 * Inspects an expression (including full v1.rule.json Strategy objects or top-level Rule[] arrays) to determine
 * whether higher-timeframe K-lines are referenced (returns requested interval e.g. '4h', or null).
 */
export function exprNeedsHigherBars(expr: unknown, baseInterval = '15m'): string | null {
  if (!expr || typeof expr !== 'object') return null
  const root = Array.isArray(expr) ? ({ all: expr } as Dict) : (expr as Dict)
  const model = resolveScoreModel(root.model)
  const rootHigher =
    typeof root.higher === 'string' ? String(root.higher) : (model.higher ?? higherFor(baseInterval) ?? '4h')
  let needed = false
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object' || needed) return
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    const d = node as Dict
    const k = String(d.key ?? d.field ?? d.left ?? '')
    if (k === 'higher' || k === 'score') {
      needed = true
      return
    }
    if (d.all) visit(d.all)
    if (d.any) visit(d.any)
    if (d.not) visit(d.not)
    if (d.sequence) visit(d.sequence)
    if (d.expr) visit(d.expr)
  }
  visit(expr)
  return needed ? rootHigher : null
}

export type CapitalDeps = {
  needsMetrics: boolean
  needsOiChange: boolean
  needsOiValue: boolean
  needsRatio: boolean
  needsFunding: boolean
}

function extractOperandField(op: unknown): string {
  if (typeof op === 'string') return op
  if (op && typeof op === 'object' && !Array.isArray(op)) {
    const m = op as MetricRef & { key?: string }
    return String(m.field ?? m.key ?? '')
  }
  return ''
}

// Only skip candles for expressions whose operands are all live quote fields.
export function hookQuoteNeeds(expr: HookExpr) {
  const needs = { bars: false, book: false, price: false }
  const visit = (d: Dict) => {
    if (d.sequence || d.smc) needs.bars = true
    if (d.all || d.any || d.not || d.sequence || d.expr) {
      for (const child of [...(d.all ?? []), ...(d.any ?? []), ...(d.sequence ?? [])]) visit(child)
      if (d.not) visit(d.not)
      if (d.expr) visit(d.expr)
      return
    }
    for (const field of [
      d.key ?? extractOperandField(d.left ?? d.field),
      extractOperandField(d.right ?? d.value),
    ]) {
      if (!field) continue
      if (['askPrice', 'bidPrice', 'spreadBps', 'microprice', 'microSkewBps'].includes(field)) needs.book = true
      else if (
        [
          'lastPrice',
          'markPrice',
          'ofiNorm1m',
          'ofiNorm5m',
          'takerBuyRatio1m',
          'takerBuyRatio5m',
          'vpin',
          'vwap1h',
          'vwap1hDistBps',
          'drawdownFromHighBps15m',
          'bounceFromLowBps15m',
        ].includes(field)
      )
        needs.price = true
      else if (!['fundingRate', 'change24h'].includes(field)) {
        needs.bars = true
        if (/^(positionPnl|mae|mfe)/.test(field)) needs.price = true
      }
    }
  }
  visit(expr)
  return needs
}

export function analyzeCapitalDeps(expr: unknown): CapitalDeps {
  const deps: CapitalDeps = {
    needsMetrics: false,
    needsOiChange: false,
    needsOiValue: false,
    needsRatio: false,
    needsFunding: false,
  }
  if (!expr || typeof expr !== 'object') return deps
  const root = Array.isArray(expr) ? ({ all: expr } as Dict) : (expr as Dict)
  const model = resolveScoreModel(root.model)
  const modelUsesCapital = needsCapital(model)
  const markField = (raw: string) => {
    if (!raw) return
    if (raw === 'oi' || raw === 'oiChange') {
      deps.needsMetrics = true
      deps.needsOiChange = true
    } else if (raw === 'oiValue') {
      deps.needsMetrics = true
      deps.needsOiValue = true
    } else if (raw === 'ratio') {
      deps.needsMetrics = true
      deps.needsRatio = true
    } else if (raw === 'funding') {
      deps.needsFunding = true
    } else if (raw === 'score' && modelUsesCapital) {
      deps.needsMetrics = true
      deps.needsOiChange = true
      deps.needsOiValue = true
      deps.needsRatio = true
      deps.needsFunding = true
    }
  }
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    const d = node as Dict
    const leftKey = String(d.key ?? extractOperandField(d.left ?? d.field) ?? '')
    markField(leftKey)
    const rightKey = extractOperandField(d.right ?? d.value)
    markField(rightKey)
    if (d.all) visit(d.all)
    if (d.any) visit(d.any)
    if (d.not) visit(d.not)
    if (d.sequence) visit(d.sequence)
    if (d.expr) visit(d.expr)
  }
  visit(expr)
  return deps
}

/**
 * Aligned A1/A2: Inspects an expression to determine whether 5m derivatives metrics (OI change + long/short ratio)
 * and settled fundingRate series must be fetched on-demand so `score` / `oi` / `ratio` / `funding` match strategy_backtest 100%.
 */
export function exprNeedsCapitalData(expr: unknown): boolean {
  const deps = analyzeCapitalDeps(expr)
  return deps.needsMetrics || deps.needsFunding
}

/**
 * Validates both native HookExpr trees, research/rules.ts Strategy / Rule objects (isomorphic with v1.rule.json),
 * AND top-level Rule[] / HookExpr[] arrays (normalized as `{ all: [...] }`).
 */
export function validateHookExpr(expr: unknown, depth = 0, counter = { count: 0 }): HookExpr {
  check(depth <= 8, '条件表达式嵌套层级不能超过 8 层')
  check(++counter.count <= 96, '条件表达式节点总数不能超过 96 个')
  if (Array.isArray(expr) && depth === 0) {
    return validateHookExpr({ all: expr }, 0, counter)
  }
  check(expr && typeof expr === 'object' && !Array.isArray(expr), '条件表达式须为 JSON 对象')
  const e = expr as Dict

  const hasAll = 'all' in e && e.all !== undefined
  const hasAny = 'any' in e && e.any !== undefined
  const hasSeq = 'sequence' in e && e.sequence !== undefined

  // Supports combined top-level Strategy / composite clauses (e.g. { all: [...], sequence: [...], side: 'both', model: 'composite' })
  if (hasAll || hasAny || hasSeq) {
    let clauses = 0
    if (hasAll) {
      check(Array.isArray(e.all) && e.all.length > 0 && e.all.length <= 32, 'all 须为非空条件数组（最多 32 项）')
      for (const child of e.all) validateHookExpr(child, depth + 1, counter)
      clauses++
    }
    if (hasAny) {
      check(Array.isArray(e.any) && e.any.length > 0 && e.any.length <= 32, 'any 须为非空条件数组（最多 32 项）')
      for (const child of e.any) validateHookExpr(child, depth + 1, counter)
      clauses++
    }
    if (hasSeq) {
      check(
        Array.isArray(e.sequence) && e.sequence.length > 0 && e.sequence.length <= 16,
        'sequence 须为 1..16 项的时序条件数组',
      )
      for (const rawStep of e.sequence) {
        check(rawStep && typeof rawStep === 'object' && !Array.isArray(rawStep), 'sequence 步骤须为对象')
        const parsed = sequenceStepToExpr(rawStep as Dict)
        validateHookExpr(parsed.expr, depth + 1, counter)
      }
      clauses++
    }
    check(clauses > 0, '组合条件至少包含 all / any / sequence 之一')
    if (e.side !== undefined) {
      check(['long', 'short', 'both'].includes(String(e.side)), 'side 须为 long / short / both')
    }
    if (e.model !== undefined) {
      if (typeof e.model === 'string') {
        check(Object.hasOwn(builtins, e.model), `未知评分模型: ${e.model}`)
      } else {
        check(e.model && typeof e.model === 'object' && e.model.weights, '自定义评分模型须包含 weights')
      }
    }
    return e as HookExpr
  }

  if ('not' in e) {
    validateHookExpr(e.not, depth + 1, counter)
    return e as HookExpr
  }

  if (typeof e.smc === 'string') {
    check(ALLOWED_SMC.has(e.smc), `不支持的 SMC 信号: ${e.smc}`)
    if (e.direction !== undefined) {
      check(e.direction === 'long' || e.direction === 'short', 'smc direction 须为 long 或 short')
    }
    readWithin(e, 3, 200)
    return e as HookExpr
  }

  const rawLeft = e.left ?? e.field ?? e.key
  check(rawLeft !== undefined, '条件节点缺少 field / key / left')
  readWithin(e, 1, 200)

  // Isomorphic support for operator-less boolean rules in research/rules.ts (e.g. { "key": "higher" }, { "key": "bos", "within": 20 })
  if (e.op === undefined || e.op === null || e.op === '') {
    check(
      typeof rawLeft === 'string' && BOOLEAN_RULE_KEYS.has(rawLeft),
      `布尔信号条件缺少比较操作符 op（仅结构/趋势布尔信号可省略 op，当前字段: ${String(rawLeft)}）`,
    )
    return e as HookExpr
  }

  const op = String(e.op)
  check(ALLOWED_OPS.has(op), `不支持的比较操作符: ${op}`)
  const right = e.right ?? e.value
  check(right !== undefined, '比较条件必须包含 right 或 value')
  validateOperand(rawLeft, false)
  validateOperand(right, op === 'between')
  if (op === 'between') check(Array.isArray(right), 'between 的右侧值须为 [min, max] 数组')
  return e as HookExpr
}

type ComputedSeries = {
  seriesByField: Map<string, (number | null)[]>
  scalars: Map<string, number | null>
  smc?: Structure
  researchFrames?: Frame[]
  scoreModel: ScoreModel
}

function resolveScoreModel(exprModel: unknown): ScoreModel {
  if (typeof exprModel === 'string' && Object.hasOwn(builtins, exprModel)) {
    return preset(exprModel, false)
  }
  if (exprModel && typeof exprModel === 'object' && (exprModel as ScoreModel).weights) {
    return exprModel as ScoreModel
  }
  return preset('composite', false)
}

const asFinite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function buildSeries(input: HookEvalInput, scoreModel: ScoreModel, smcOpts?: Partial<SmcOptions>): ComputedSeries {
  const bars = input.closedBars
  const n = bars.length
  const seriesByField = new Map<string, (number | null)[]>()
  const pushSeries = (name: string, arr: (number | null)[]) => seriesByField.set(name, arr)

  pushSeries('open', bars.map((b) => b.open))
  pushSeries('high', bars.map((b) => b.high))
  pushSeries('low', bars.map((b) => b.low))
  pushSeries('close', bars.map((b) => b.close))
  pushSeries('volume', bars.map((b) => b.volume ?? 0))
  pushSeries('body', bars.map((b) => Math.abs(b.close - b.open)))
  pushSeries('upperWick', bars.map((b) => b.high - Math.max(b.open, b.close)))
  pushSeries('lowerWick', bars.map((b) => Math.min(b.open, b.close) - b.low))
  pushSeries('range', bars.map((b) => b.high - b.low))
  pushSeries('isBullish', bars.map((b) => (b.close >= b.open ? 1 : 0)))
  pushSeries('isBearish', bars.map((b) => (b.close < b.open ? 1 : 0)))

  let researchFrames: Frame[] | undefined
  let smc: Structure | undefined

  if (n > 0) {
    const closes = bars.map((b) => b.close)
    const vols = bars.map((b) => b.volume ?? 0)
    for (const p of [9, 20, 50, 200] as const) {
      const ind = new EMA(p)
      pushSeries(
        `ema${p}`,
        closes.map((c) => {
          const v = ind.update(c, false)
          return v != null ? Number(v) : null
        }),
      )
    }
    const macd = new MACD(new EMA(12), new EMA(26), new EMA(9))
    const mLine: (number | null)[] = []
    const mSig: (number | null)[] = []
    const mHist: (number | null)[] = []
    for (const c of closes) {
      const r = macd.update(c, false)
      mLine.push(r ? Number(r.macd) : null)
      mSig.push(r ? Number(r.signal) : null)
      mHist.push(r ? Number(r.histogram) : null)
    }
    pushSeries('macd', mLine)
    pushSeries('macdSignal', mSig)
    pushSeries('macdHist', mHist)

    const bb = new BollingerBands(20, 2)
    const bbU: (number | null)[] = []
    const bbM: (number | null)[] = []
    const bbL: (number | null)[] = []
    for (const c of closes) {
      const r = bb.update(c, false)
      bbU.push(r ? Number(r.upper) : null)
      bbM.push(r ? Number(r.middle) : null)
      bbL.push(r ? Number(r.lower) : null)
    }
    pushSeries('bbUpper', bbU)
    pushSeries('bbMiddle', bbM)
    pushSeries('bbLower', bbL)

    const vSma = new SMA(20)
    const vSmaArr: (number | null)[] = []
    for (const v of vols) {
      const avg = vSma.update(v, false)
      vSmaArr.push(avg != null ? Number(avg) : null)
    }
    pushSeries('volSma20', vSmaArr)

    const hh20: (number | null)[] = []
    const ll20: (number | null)[] = []
    for (let i = 0; i < n; i++) {
      if (i < 19) {
        hh20.push(null)
        ll20.push(null)
      } else {
        let h = -Infinity
        let l = Infinity
        for (let j = i - 19; j <= i; j++) {
          if (bars[j].high > h) h = bars[j].high
          if (bars[j].low < l) l = bars[j].low
        }
        hh20.push(h)
        ll20.push(l)
      }
    }
    pushSeries('highestHigh20', hh20)
    pushSeries('lowestLow20', ll20)

    // IV-1 & Aligned A1: Run the EXACT research Engine (with real higherBars, 5m metrics, and settled funding series)
    // with ZERO synthetic quote.fundingRate / quote.ratio fabrication — 100.000% identical to strategy_backtest!
    const fundingSeries: Funding[] = input.funding && input.funding.length > 0 ? input.funding : []
    const eng = new Engine(
      {
        bars,
        higher: input.higherBars ?? [],
        metrics: input.metrics ?? [],
        funding: fundingSeries,
      },
      scoreModel,
      smcOpts,
    )
    researchFrames = []
    for (const b of bars) {
      researchFrames.push(eng.step(b))
    }
    smc = eng.s

    const ma20Arr = researchFrames.map((f) => asFinite(f.values.ma20))
    pushSeries('ma20', ma20Arr)
    pushSeries('sma20', ma20Arr)
    pushSeries('ma50', researchFrames.map((f) => asFinite(f.values.ma50)))
    pushSeries('ma200', researchFrames.map((f) => asFinite(f.values.ma200)))
    pushSeries('rsi14', researchFrames.map((f) => asFinite(f.values.rsi)))
    pushSeries('atr14', researchFrames.map((f) => asFinite(f.values.atr)))
    pushSeries('volumeRatio', researchFrames.map((f) => asFinite(f.values.volumeRatio)))
    pushSeries('macdSign', researchFrames.map((f) => asFinite(f.values.macd)))
    pushSeries('trend', researchFrames.map((f) => asFinite(f.values.trend)))
    pushSeries('higher', researchFrames.map((f) => asFinite(f.values.higher)))
    pushSeries('ma', researchFrames.map((f) => asFinite(f.values.ma)))
    pushSeries('change', researchFrames.map((f) => asFinite(f.values.change)))
    pushSeries(
      'buyRatio',
      researchFrames.map((f) => asFinite(f.values.buyRatio) ?? (input.quote.buyRatio ?? null)),
    )
    pushSeries('oiChange', researchFrames.map((f) => asFinite(f.values.oi)))
    pushSeries('oiValue', researchFrames.map((f) => asFinite(f.values.oiValue)))
    pushSeries('ratio', researchFrames.map((f) => asFinite(f.values.ratio)))
    pushSeries('funding', researchFrames.map((f) => asFinite(f.values.funding)))
  }

  const q = input.quote
  const bid = q.bidPrice ?? q.markPrice
  const ask = q.askPrice ?? q.markPrice
  const mid = (bid + ask) / 2
  const spreadBps = mid > 0 ? ((ask - bid) / mid) * 10_000 : 0
  const pos = input.position
  const initRisk = pos?.initialRiskUsdt && pos.initialRiskUsdt > 0 ? pos.initialRiskUsdt : 0
  const mfeUsdt = pos?.mfeUsdt ?? 0
  const maeUsdt = pos?.maeUsdt ?? 0

  const scalars = new Map<string, number | null>([
    ['lastPrice', q.lastPrice > 0 ? q.lastPrice : q.markPrice],
    ['markPrice', q.markPrice > 0 ? q.markPrice : q.lastPrice],
    ['bidPrice', bid > 0 ? bid : null],
    ['askPrice', ask > 0 ? ask : null],
    ['spreadBps', Number.isFinite(spreadBps) ? spreadBps : null],
    ['change24h', q.change24h ?? null],
    ['fundingRate', q.fundingRate ?? null],
    ['oi', q.oi != null && Number.isFinite(q.oi) ? q.oi : null],
    ['ratio', q.ratio != null && Number.isFinite(q.ratio) ? q.ratio : null],
    ['hasPosition', pos && pos.qty > 0 ? 1 : 0],
    ['positionQty', pos ? pos.qty : 0],
    ['positionEntry', pos ? pos.entryPrice : 0],
    ['positionPnlUsdt', pos ? pos.unrealizedPnl : 0],
    [
      'positionPnlPct',
      pos && pos.entryPrice > 0 && pos.qty > 0
        ? (pos.unrealizedPnl / (pos.entryPrice * pos.qty)) * 100
        : 0,
    ],
    ['positionPnlR', pos && initRisk > 0 ? pos.unrealizedPnl / initRisk : 0],
    ['mfeUsdt', mfeUsdt],
    ['maeUsdt', maeUsdt],
    ['mfeR', initRisk > 0 ? mfeUsdt / initRisk : 0],
    ['maeR', initRisk > 0 ? maeUsdt / initRisk : 0],
    ['unfilledAgeSec', input.unfilledAgeSec != null && Number.isFinite(input.unfilledAgeSec) ? input.unfilledAgeSec : 0],
    ['microprice', q.microprice != null && Number.isFinite(q.microprice) ? q.microprice : null],
    ['microSkewBps', q.microSkewBps != null && Number.isFinite(q.microSkewBps) ? q.microSkewBps : null],
    ['ofiNorm1m', q.ofiNorm1m != null && Number.isFinite(q.ofiNorm1m) ? q.ofiNorm1m : null],
    ['ofiNorm5m', q.ofiNorm5m != null && Number.isFinite(q.ofiNorm5m) ? q.ofiNorm5m : null],
    ['takerBuyRatio1m', q.takerBuyRatio1m != null && Number.isFinite(q.takerBuyRatio1m) ? q.takerBuyRatio1m : null],
    ['takerBuyRatio5m', q.takerBuyRatio5m != null && Number.isFinite(q.takerBuyRatio5m) ? q.takerBuyRatio5m : null],
    ['vpin', q.vpin != null && Number.isFinite(q.vpin) ? q.vpin : null],
    ['vwap1h', q.vwap1h != null && Number.isFinite(q.vwap1h) ? q.vwap1h : null],
    ['vwap1hDistBps', q.vwap1hDistBps != null && Number.isFinite(q.vwap1hDistBps) ? q.vwap1hDistBps : null],
    [
      'drawdownFromHighBps15m',
      q.drawdownFromHighBps15m != null && Number.isFinite(q.drawdownFromHighBps15m) ? q.drawdownFromHighBps15m : null,
    ],
    [
      'bounceFromLowBps15m',
      q.bounceFromLowBps15m != null && Number.isFinite(q.bounceFromLowBps15m) ? q.bounceFromLowBps15m : null,
    ],
  ])

  return { seriesByField, scalars, smc, researchFrames, scoreModel }
}

function resolveValue(
  op: Operand,
  ctx: ComputedSeries,
  input: HookEvalInput,
  barBackFromTail = 0,
  extraBackOffset = 0,
  evalSide?: Side,
): number | null {
  if (typeof op === 'number') return op
  const rawObj = typeof op === 'string' ? { field: op } : (op as MetricRef & { key?: string })
  const rawField = rawObj.field || rawObj.key || ''
  const normField = normalizeFieldAlias(rawField)
  const totalOffset = barBackFromTail + (rawObj.offset ?? 0) + extraBackOffset

  let raw: number | null = null
  if (normField === 'score' && ctx.researchFrames?.length) {
    const idx = ctx.researchFrames.length - 1 - totalOffset
    const f = idx >= 0 && idx < ctx.researchFrames.length ? ctx.researchFrames[idx] : null
    if (f) {
      if (evalSide) {
        raw = f.scores[evalSide]
      } else {
        const l = f.scores.long
        const s = f.scores.short
        raw = l != null && s != null ? Math.max(l, s) : (l ?? s ?? null)
      }
    }
  } else if (ctx.seriesByField.has(normField)) {
    const arr = ctx.seriesByField.get(normField)!
    const idx = arr.length - 1 - totalOffset
    raw = idx >= 0 && idx < arr.length ? arr[idx] : null
  } else if (ctx.scalars.has(normField)) {
    if (totalOffset === 1 && (normField === 'lastPrice' || normField === 'markPrice') && input.prevQuotePrice != null) {
      raw = input.prevQuotePrice
    } else if (totalOffset === 0 || normField === 'oi' || normField === 'fundingRate') {
      raw = ctx.scalars.get(normField) ?? null
    }
  }
  if (raw == null || !Number.isFinite(raw)) return null
  const mul = rawObj.mul ?? 1
  const add = rawObj.add ?? 0
  return raw * mul + add
}

function treeUsesDirectionalSignals(expr: unknown): boolean {
  if (!expr || typeof expr !== 'object') return false
  if (Array.isArray(expr)) return expr.some(treeUsesDirectionalSignals)
  const d = expr as Dict
  if (d.side === 'long' || d.side === 'short' || d.side === 'both') return true
  const k = String(d.key ?? d.smc ?? d.field ?? d.left ?? '')
  if (DIRECTIONAL_RESEARCH_KEYS.has(k) && d.direction === undefined && (k === 'score' || d.op === undefined)) return true
  return Boolean(
    treeUsesDirectionalSignals(d.all) ||
      treeUsesDirectionalSignals(d.any) ||
      treeUsesDirectionalSignals(d.not) ||
      treeUsesDirectionalSignals(d.sequence) ||
      treeUsesDirectionalSignals(d.expr),
  )
}

export function evaluateHookExpr(
  expr: HookExpr | HookExpr[],
  input: HookEvalInput,
): { hit: boolean; details: string[]; pendingCapitalData?: boolean } {
  const validated = validateHookExpr(expr)
  const rootDict = validated as Dict
  const smcOpts =
    rootDict.smc && typeof rootDict.smc === 'object' ? (rootDict.smc as Partial<SmcOptions>) : undefined
  const scoreModel = resolveScoreModel(rootDict.model)
  const ctx = buildSeries(input, scoreModel, smcOpts)
  const details: string[] = []

  const ensureSmc = (): Structure => {
    if (!ctx.smc) {
      const s = new Structure(smcOpts)
      for (const b of input.closedBars) s.step(b)
      ctx.smc = s
    }
    return ctx.smc
  }

  type TriBool = boolean | null
  const triAnd = (a: TriBool, b: TriBool): TriBool => {
    if (a === false || b === false) return false
    if (a === null || b === null) return null
    return true
  }

  const evalSingleLeafAt = (e: Dict, barBackFromTail: number, evalSide: Side | undefined, recordTrace: boolean): TriBool => {
    const rawKey = String(e.key ?? e.field ?? e.left ?? '')
    const effectiveSide: Side | undefined =
      e.direction === 'long' || e.direction === 'short'
        ? e.direction
        : evalSide
          ? e.opposite
            ? evalSide === 'long'
              ? 'short'
              : 'long'
            : evalSide
          : undefined
    const dirNum = effectiveSide === 'short' ? -1 : effectiveSide === 'long' ? 1 : 0

    // Operator-less boolean rule (isomorphic with research/engine.ts hit())
    if (e.op === undefined || e.op === null || e.op === '') {
      if (ALLOWED_SMC.has(rawKey)) {
        const n = input.closedBars.length
        const targetIdx = n - 1 - barBackFromTail
        if (targetIdx < 0) return null
        const smc = ensureSmc()
        const matched = smc.events.some(
          (ev) => ev.kind === rawKey && ev.index === targetIdx && (dirNum === 0 || ev.direction === dirNum),
        )
        if (recordTrace) details.push(`smc(${rawKey}, dir=${effectiveSide || 'any'}) -> ${matched}`)
        return matched
      }
      if (['trend', 'higher', 'ma', 'macd'].includes(rawKey)) {
        const f = ctx.researchFrames?.[ctx.researchFrames.length - 1 - barBackFromTail]
        const rawSign =
          rawKey === 'macd'
            ? typeof f?.values?.macd === 'number'
              ? f.values.macd
              : null
            : typeof f?.values?.[rawKey] === 'number'
              ? (f.values[rawKey] as number)
              : null
        if (rawSign == null || !Number.isFinite(rawSign)) {
          if (recordTrace) details.push(`${rawKey}=null -> null`)
          return null
        }
        const ok = dirNum !== 0 ? rawSign === dirNum : rawSign !== 0
        if (recordTrace) details.push(`${rawKey}(${rawSign}) dir=${effectiveSide || 'nonZero'} -> ${ok}`)
        return ok
      }
      const val = resolveValue(rawKey, ctx, input, barBackFromTail, 0, effectiveSide)
      if (val == null) {
        if (recordTrace) details.push(`${rawKey}=null -> null`)
        return null
      }
      const ok = val > 0
      if (recordTrace) details.push(`${rawKey}=${val} -> ${ok}`)
      return ok
    }

    const isResearchRuleStyle = 'key' in e && e.key !== undefined && e.left === undefined && e.field === undefined
    let leftOp = (e.left ?? e.field ?? e.key) as Operand
    if (isResearchRuleStyle && leftOp === 'oi') leftOp = 'oiChange'
    if (isResearchRuleStyle && leftOp === 'macd') leftOp = 'macdSign'
    const rightOp = (e.right ?? e.value)!
    const leftVal = resolveValue(leftOp, ctx, input, barBackFromTail, 0, effectiveSide)
    if (leftVal == null) {
      if (recordTrace) details.push(`${JSON.stringify(leftOp)}=null -> null`)
      return null
    }

    if (e.op === 'between') {
      const [lo, hi] = rightOp as [number, number]
      const ok = leftVal >= lo && leftVal <= hi
      if (recordTrace) details.push(`${leftVal.toFixed(4)} between [${lo}, ${hi}] -> ${ok}`)
      return ok
    }

    const rightVal = resolveValue(rightOp as Operand, ctx, input, barBackFromTail, 0, effectiveSide)
    if (rightVal == null) {
      if (recordTrace) details.push(`right(${JSON.stringify(rightOp)})=null -> null`)
      return null
    }

    if (e.op === 'cross_above' || e.op === 'cross_below') {
      const prevLeft = resolveValue(leftOp, ctx, input, barBackFromTail, 1, effectiveSide)
      const prevRight = resolveValue(rightOp as Operand, ctx, input, barBackFromTail, 1, effectiveSide)
      if (prevLeft == null || prevRight == null) {
        if (recordTrace) details.push(`${e.op}: 缺少前一采样基准 -> null`)
        return null
      }
      const ok =
        e.op === 'cross_above'
          ? prevLeft < prevRight && leftVal >= rightVal
          : prevLeft > prevRight && leftVal <= rightVal
      if (recordTrace) details.push(`(${prevLeft.toFixed(4)} -> ${leftVal.toFixed(4)}) ${e.op} ${rightVal.toFixed(4)} -> ${ok}`)
      return ok
    }

    const ok =
      e.op === 'gt'
        ? leftVal > rightVal
        : e.op === 'gte'
          ? leftVal >= rightVal
          : e.op === 'lt'
            ? leftVal < rightVal
            : e.op === 'lte'
              ? leftVal <= rightVal
              : Math.abs(leftVal - rightVal) <= 1e-9
    if (recordTrace) details.push(`${leftVal.toFixed(4)} ${e.op} ${rightVal.toFixed(4)} -> ${ok}`)
    return ok
  }

  const evalNodeAt = (node: HookExpr, barBackFromTail = 0, evalSide: Side | undefined = undefined, recordTrace = true): TriBool => {
    const nd = node as Dict
    const hasAll = Array.isArray(nd.all)
    const hasAny = Array.isArray(nd.any)
    const hasSeq = Array.isArray(nd.sequence)

    if (hasAll || hasAny || hasSeq) {
      let combined: TriBool = true
      if (hasAll) {
        let allRes: TriBool = true
        for (const c of nd.all as HookExpr[]) {
          const r = evalNodeAt(c, barBackFromTail, evalSide, recordTrace)
          if (r === false) {
            allRes = false
            break
          }
          if (r === null) allRes = null
        }
        if (allRes === false) return false
        combined = triAnd(combined, allRes)
      }
      if (hasAny) {
        let anyRes: TriBool = false
        for (const c of nd.any as HookExpr[]) {
          const r = evalNodeAt(c, barBackFromTail, evalSide, recordTrace)
          if (r === true) {
            anyRes = true
            break
          }
          if (r === null) anyRes = null
        }
        if (anyRes === false) return false
        combined = triAnd(combined, anyRes)
      }
      if (hasSeq) {
        const n = input.closedBars.length
        if (n === 0) {
          if (recordTrace) details.push('sequence: 无收盘K线 -> null')
          return null
        }
        let at = n - 1 - barBackFromTail
        const steps = (nd.sequence as Dict[]).map((s) => sequenceStepToExpr(s))
        for (let j = steps.length - 1; j >= 0; j--) {
          const { expr: stepExpr, within } = steps[j]
          const minBarIdx = Math.max(0, at - within + 1)
          let matchedIdx = -1
          let sawUnknown = false
          for (let cursor = at; cursor >= minBarIdx; cursor--) {
            const backOffset = n - 1 - cursor
            const r = evalNodeAt(stepExpr, backOffset, evalSide, false)
            if (r === true) {
              matchedIdx = cursor
              break
            }
            if (r === null) sawUnknown = true
          }
          if (matchedIdx < 0) {
            if (recordTrace) {
              details.push(`sequence[step=${j + 1}/${steps.length}] 未在 ${within} 根内命中 -> ${sawUnknown ? 'null' : 'false'}`)
            }
            return sawUnknown ? null : false
          }
          at = matchedIdx - 1
        }
        if (recordTrace) details.push(`sequence(${steps.length} steps) 严格时序命中 -> true`)
      }
      return combined
    }

    if ('not' in nd && nd.not) {
      const inner = evalNodeAt(nd.not as HookExpr, barBackFromTail, evalSide, recordTrace)
      return inner === null ? null : !inner
    }

    if (typeof nd.smc === 'string') {
      const n = input.closedBars.length
      if (n === 0) {
        if (recordTrace) details.push(`smc(${nd.smc}): 无收盘K线 -> null`)
        return null
      }
      const targetIdx = n - 1 - barBackFromTail
      if (targetIdx < 0) return null
      const smc = ensureSmc()
      const within = readWithin(nd, 3, 200)
      const minIdx = Math.max(0, targetIdx - within + 1)
      const effSide: Side | undefined =
        nd.direction === 'long' || nd.direction === 'short'
          ? nd.direction
          : evalSide
            ? nd.opposite
              ? evalSide === 'long'
                ? 'short'
                : 'long'
              : evalSide
            : undefined
      const dirNum = effSide === 'short' ? -1 : effSide === 'long' ? 1 : 0
      const matched = smc.events.some(
        (ev) =>
          ev.kind === nd.smc &&
          ev.index >= minIdx &&
          ev.index <= targetIdx &&
          (dirNum === 0 || ev.direction === dirNum),
      )
      if (recordTrace) details.push(`smc(${nd.smc}, dir=${effSide || 'any'}, within=${within}) -> ${matched}`)
      return matched
    }

    const within = readWithin(nd, 1, 200)
    if (within <= 1) {
      return evalSingleLeafAt(nd, barBackFromTail, evalSide, recordTrace)
    }
    let sawUnknown = false
    for (let w = 0; w < within; w++) {
      const r = evalSingleLeafAt(nd, barBackFromTail + w, evalSide, w === 0 && recordTrace)
      if (r === true) return true
      if (r === null) sawUnknown = true
    }
    return sawUnknown ? null : false
  }

  const lastFrame = ctx.researchFrames?.at(-1)
  const lastClosedBar = input.closedBars.at(-1)
  const capDeps = analyzeCapitalDeps(validated)
  let pendingCapitalData = false
  if (lastFrame && lastClosedBar && (capDeps.needsMetrics || capDeps.needsFunding)) {
    const expectedMetricTs = Math.floor((lastClosedBar.end + 1) / 300_000) * 300_000 - 300_000
    const metricTs = typeof lastFrame.values.metricsTime === 'number' ? lastFrame.values.metricsTime : -Infinity
    const missingMetrics =
      capDeps.needsMetrics &&
      (metricTs < expectedMetricTs ||
        (capDeps.needsOiChange && lastFrame.values.oi == null) ||
        (capDeps.needsOiValue && lastFrame.values.oiValue == null) ||
        (capDeps.needsRatio && lastFrame.values.ratio == null))
    const missingFunding = capDeps.needsFunding && lastFrame.values.funding == null
    pendingCapitalData = Boolean(missingMetrics || missingFunding)
  }

  const requestedSide = rootDict.side as 'long' | 'short' | 'both' | undefined
  if (requestedSide === 'long' || requestedSide === 'short') {
    const hit = evalNodeAt(validated, 0, requestedSide, true) === true
    return { hit, details, pendingCapitalData }
  }
  if (requestedSide === 'both' || treeUsesDirectionalSignals(validated)) {
    const longHit = evalNodeAt(validated, 0, 'long', true) === true
    if (longHit) {
      details.push('directional(long) -> true')
      return { hit: true, details, pendingCapitalData }
    }
    const shortHit = evalNodeAt(validated, 0, 'short', true) === true
    if (shortHit) details.push('directional(short) -> true')
    return { hit: shortHit, details, pendingCapitalData }
  }

  const hit = evalNodeAt(validated, 0, undefined, true) === true
  return { hit, details, pendingCapitalData }
}
