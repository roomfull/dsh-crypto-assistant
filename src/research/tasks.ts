import type { PublicAccess } from '../shared/requestLimits'
import { market, period, type Dict } from '../shared/model'
import type { Bar } from '../market/analysis'
import { Ledger } from './ledger'
import {
  History,
  researchSymbol,
  source,
  key,
  keepSince,
  day,
  step,
  floor,
  moveStore,
  validateSettings,
  type Settings,
  type Source,
} from './history'
import { analyze, matches, hit, preset, structure, type Series, type Funding, type Metric } from './engine'
import {
  requireOK,
  modelConfig,
  needsCapital,
  strategyConfig,
  isModelId,
  maxRuleWithin,
  options,
  higherFor,
  names,
  builtins,
  example,
  type ScoreModel,
  type Strategy,
} from './rules'
import { simulate } from './backtest'
export type Work = {
  id: string
  op: string
  v: Dict
  home: string
  cfg: Settings
  watch: string[]
  account: string
}
export type Progress = (label: string, done?: number, total?: number) => void
export function ref(op: string, v: Dict) {
  const interval = v.interval ?? v.model?.interval ?? '15m'
  return JSON.stringify([
    op,
    v.market ?? 'um',
    v.scope ?? 'single',
    v.scope === 'market' || v.scope === 'watch' ? '' : researchSymbol(v.symbol),
    interval,
    v.higher ?? v.model?.higher ?? higherFor(interval),
    v.model ?? 'composite',
    v.quote ?? 'USDT',
    v.version ?? '',
    v.direction ?? 'long',
    v.smc ?? null,
  ])
}
function dates(v: Dict) {
  const to = Number(v.to ?? Date.now()),
    from = Number(v.from ?? to - 90 * day)
  requireOK(
    Number.isSafeInteger(to) &&
      Number.isSafeInteger(from) &&
      to <= Date.now() + day &&
      from >= Date.UTC(2017, 0) &&
      from < to,
    '起止时间无效，使用 UTC 毫秒时间戳',
  )
  return { from, to: Math.min(to, Date.now()) }
}
function gapsReason(s: Source, gaps: { from: number; to: number }[]) {
  return (
    s.symbol +
    ' ' +
    s.kind +
    ' ' +
    s.interval +
    ' 缺失 ' +
    new Date(gaps[0].from).toISOString() +
    ' 至 ' +
    new Date(gaps[0].to).toISOString() +
    '，共 ' +
    gaps.length +
    ' 段'
  )
}
export async function loadSeries(
  h: History,
  v: Dict,
  from: number,
  to: number,
  capital: boolean,
  _strict = false,
  needHigher = true,
  latestOnly = false,
  warmupBars = 260,
) {
  const m = market(v.market),
    pair = researchSymbol(v.symbol),
    i = period(v.interval),
    higher = period(v.higher ?? higherFor(i))
  const warnings: string[] = []
  const get = async (s: Source, a: number, b: number) => {
    try {
      const gaps = await h.ensure(s, a, b)
      if (gaps.length) warnings.push(gapsReason(s, gaps))
    } catch (e: any) {
      if ([429, 418, 451].includes(e.status)) throw e
      warnings.push(e.message)
    }
    return h.read(s, a, b)
  }
  const end = floor(to, i),
    start = floor(from, i)
  const base = (await get(
    source({ market: m, symbol: pair, interval: i }),
    start - warmupBars * step(i),
    end,
  )) as Bar[]
  requireOK(base.length, '没有可用的已收盘 K 线')
  const high = needHigher
    ? i === higher
      ? base
      : ((await get(
          source({ market: m, symbol: pair, interval: higher }),
          floor(start, higher) - warmupBars * step(higher),
          floor(to, higher),
        )) as Bar[])
    : []
  const metrics =
    m === 'um' && capital
      ? ((await get(
          source({ market: m, symbol: pair, kind: 'metrics' }),
          floor(latestOnly ? end : start, '5m') - 900000,
          end,
        )) as Metric[])
      : []
  const funding =
    m === 'um' && (_strict || capital)
      ? ((await get(
          source({ market: m, symbol: pair, kind: 'fundingRate' }),
          Math.floor(((latestOnly ? end : start) - day) / (8 * 3600000)) * 8 * 3600000,
          end,
        )) as Funding[])
      : []
  return { data: { bars: base, higher: high, metrics, funding }, warnings }
}
function resolveStrategyModel(db: Ledger, model: Strategy['model'], spot: boolean): ScoreModel {
  if (typeof model === 'object') return modelConfig(model)
  if (Object.hasOwn(builtins, model)) return preset(model, spot)
  const version = db.versions().find((r) => r.kind === 'model' && r.id === model)
  requireOK(version, '评分模型版本不存在')
  return modelConfig(version.config)
}
function resolveModel(db: Ledger, v: Dict) {
  if (typeof v.model === 'object') return modelConfig(v.model)
  const key = v.model ?? 'composite'
  if (Object.hasOwn(builtins, key)) return preset(key, v.market === 'spot')
  const version = db.versions().find((r) => r.kind === 'model' && r.id === key)
  requireOK(version, '评分模型版本不存在')
  return modelConfig(version.config)
}
function scoreRequest(db: Ledger, v: Dict) {
  const model = resolveModel(db, v)
  const interval = period(v.interval ?? model.interval ?? '15m')
  const higher = period(v.higher ?? model.higher ?? higherFor(interval))
  return { model, interval, higher, key: ref('score', { ...v, interval, higher }) }
}
function lastScore(db: Ledger, v: Dict) {
  const { model, interval, higher, key } = scoreRequest(db, v)
  const refs = new Set([key])
  // Before period resolution was shared, either or both model defaults could be omitted from the key.
  if (model.interval || model.higher) {
    for (const i of [interval, '15m']) {
      for (const h of [higher, higherFor(i)]) refs.add(ref('score', { ...v, interval: i, higher: h }))
    }
  }
  return db.lastScore([...refs], interval, higher)
}
export function reportSlice(r: Dict | null, v: Dict) {
  if (!r) return null
  const offset = Math.max(0, Number(v.offset) || 0)
  const field = r.trades ? 'trades' : r.rows ? 'rows' : null
  if (!field) return r
  const count = r[field].length
  const limit = field === 'trades' ? 40 : 50
  const out: Dict = {
    ...r,
    offset,
    count,
    [field]: r[field].slice(offset, offset + limit),
    nextOffset: count > offset + limit ? offset + limit : null,
  }
  if (field === 'rows' && r.scope !== 'single' && !v.detail)
    out.rows = out.rows.map(({ symbol, long, short, bar, error, coverage }: Dict) => ({
      symbol,
      long,
      short,
      bar,
      error,
      coverage,
    }))
  if (v.symbolDetail && field === 'rows')
    out.selectedRow = r.rows.find((x: Dict) => x.symbol === v.symbolDetail)
  return out
}
export async function runWork(w: Work, progress: Progress = () => {}, access?: PublicAccess): Promise<any> {
  const { home, cfg, watch, op, account, v, id } = w
  const ledger = new Ledger(home)
  let history: History | undefined
  try {
    switch (op) {
      case 'library': {
        requireOK(['list', 'validate', 'save'].includes(v.action ?? 'list'), '策略库操作无效')
        if (v.action === 'save' || v.action === 'validate') {
          requireOK(['strategy', 'model'].includes(v.kind), '请选择配置类型')
          const config = v.kind === 'strategy' ? strategyConfig(v.config) : modelConfig(v.config)
          if (v.kind === 'strategy' && isModelId((config as Strategy).model))
            resolveStrategyModel(ledger, (config as Strategy).model, false)
          if (v.action === 'validate') return config
          const name = String(v.name ?? '').trim()
          requireOK(name.length > 0 && name.length <= 64, '请填写名称，最多 64 字')
          return ledger.save(v.kind, name, config)
        }
        return {
          versions: ledger.versions(),
          builtins,
          names,
          example,
          smc: options(),
          reports: ledger.db
            .prepare("SELECT id,kind,ts,ref FROM reports WHERE kind='backtest' ORDER BY ts DESC LIMIT 100")
            .all(),
        }
      }
      case 'report':
        return reportSlice(v.lookup === 'score' ? lastScore(ledger, v.params) : ledger.report(v.id, v.ref), v)
      case 'performance':
        return ledger.performance(account, v)
      case 'assign':
        ledger.assign(account, v.key, v.version)
        return true
      case 'snapshot':
        return ledger.snapshot(account, v.id)
      case 'ingest':
        ledger.ingest(account, v.fills, v.charges, v.anchor)
        return ledger.pending(account).length
      case 'settings': {
        const next = validateSettings(v.cfg)
        if (next.dir !== cfg.dir) moveStore(cfg.dir, next.dir)
        return next
      }
    }
    let done = 0,
      total = 1
    const h = (history = new History(cfg, watch, (label) => progress(label, done, total), fetch, access))
    if (op === 'inventory') return h.inventory()
    if (op === 'purge') {
      const s = source(v)
      requireOK(Number.isSafeInteger(v.before) && v.before > 0, '请指定清理截止日期')
      return { deleted: h.purge(s, v.before) }
    }
    if (op === 'gaps') {
      const s = source(v),
        { from, to } = dates(v)
      return h.gaps(
        s,
        s.kind === 'fundingRate' ? from : floor(from, s.interval),
        s.kind === 'fundingRate' ? to : floor(to, s.interval),
      )
    }
    if (op === 'sync' || op === 'preview') {
      const plans: Source[] = (v.plans ?? cfg.plans).map(source)
      requireOK(plans.length > 0, '请选择数据集')
      const now = v.to ?? Date.now()
      const requests = [...new Map(plans.map((s) => [key(s), s])).values()].map((s) => {
        const { from, to } = dates({ from: v.from ?? keepSince(s, cfg, watch, now), to: now })
        const width = s.kind === 'fundingRate' ? 28800000 : step(s.interval)
        const rows = Math.ceil((to - from) / width)
        return { s, from, to, rows, estimatedBytes: rows * (s.kind === 'metrics' ? 95 : 200) }
      })
      if (op === 'preview')
        return {
          requests,
          bytes: requests.reduce((n, x) => n + x.estimatedBytes, 0),
          download: requests.reduce((n, x) => n + Math.ceil(x.estimatedBytes * 0.24), 0),
        }
      h.prune()
      total = requests.length
      const results: Dict[] = []
      for (const q of requests) {
        const { s, from, to } = q
        progress(key(s), done, total)
        try {
          const gaps = await h.ensure(s, from, to, !!v.recheck)
          results.push({ key: key(s), gaps: gaps.length, examples: gaps })
        } catch (e: any) {
          if ([429, 418, 451].includes(e.status)) throw e
          results.push({ key: key(s), error: e.message })
        }
        done++
      }
      return { results, at: Date.now(), incomplete: results.filter((x) => x.error || x.gaps).length }
    }
    if (op === 'capture') {
      const pending = ledger.pending(account)
      total = pending.length
      const failed = new Set<string>()
      const errors: string[] = []
      for (const f of pending) {
        const versions = ledger
          .versions(f.time)
          .filter((x, i, a) => a.findIndex((y) => y.kind === x.kind && y.name === x.name) === i)
        const cutoffs = versions
          .flatMap((x) => [x.config.interval || '15m', x.config.higher || '4h'])
          .concat('15m', '4h', '5m')
          .map((i) => floor(f.time, i))
        const hash = ledger.snapshotKey(f, [cutoffs, versions.map((x) => x.id)])
        if (ledger.snapshot(account, hash)) {
          ledger.attach(account, f, hash)
          continue
        }
        if (failed.has(hash)) continue
        try {
          const base: Dict = { market: 'um', symbol: f.symbol, interval: '15m', higher: '4h' }
          const cache = new Map<string, Series>()
          const evaluate = async (model: ScoreModel, params: Dict, warmupBars = 260) => {
            const interval = params.interval || '15m',
              higher = params.higher || higherFor(interval)
            const k = [interval, higher, params === base ? 'now' : 'sequence', warmupBars].join(':')
            if (!cache.has(k)) {
              const loaded = await loadSeries(
                h,
                { ...base, interval, higher },
                floor(f.time, interval) - 220 * step(interval),
                f.time,
                true,
                false,
                true,
                params === base,
                warmupBars,
              )
              cache.set(k, loaded.data)
            }
            return analyze(cache.get(k)!, model, false, params.smc)
          }
          const a = await evaluate(builtins.composite, base)
          const candidates = [],
            models: Dict = {},
            errorsByVersion: Dict = {}
          const side = f.side === 'BUY' ? 'long' : 'short'
          for (const version of versions) {
            const { config: r } = version
            try {
              const resolved =
                version.kind === 'model' ? r : resolveStrategyModel(ledger, r.model, false)
              const warmupBars =
                version.kind === 'strategy'
                  ? Math.max(260, maxRuleWithin(r, resolved) + 60)
                  : Math.max(260, (resolved.lookback ?? 12) + 60)
              const res = await evaluate(resolved, r, warmupBars)
              models[version.id] = res.selected
              if (version.kind !== 'strategy' || (r.side !== 'both' && r.side !== side)) continue
              const tests = [...r.all, ...(r.any ?? []), ...(r.sequence ?? [])]
              const passed = tests
                .filter((c) => hit(res.frames, res.frames.length - 1, c, side))
                .map((c) => c.key)
              const match = matches(res.frames, res.frames.length - 1, r, side)
              candidates.push({
                version: version.id,
                name: version.name,
                matched: match,
                passed,
                total: tests.length,
                similarity: match ? 100 : Math.min(99, Math.round((passed.length / tests.length) * 100)),
              })
            } catch (e: any) {
              if ([429, 418, 451].includes(e.status)) throw e
              errorsByVersion[version.id] = e.message
            }
          }
          const snap = {
            asOf: a.frame.bar.end + 1,
            computed: Date.now(),
            rebuilt: Date.now() - f.time > 60000,
            bar: a.frame.bar,
            values: a.frame.values,
            smc: a.smc,
            scores: a.models,
            custom: models,
            versions: versions.map((x) => x.id),
            errors: errorsByVersion,
            candidates: candidates.sort((a, b) => b.similarity - a.similarity),
          }
          ledger.attach(account, f, hash, snap)
        } catch (e: any) {
          if ([429, 418, 451].includes(e.status)) throw e
          failed.add(hash)
          errors.push(f.symbol + ' ' + e.message)
        }
        progress(f.symbol, ++done, total)
      }
      return { failed: failed.size, errors, pending: ledger.pending(account).length }
    }
    const m = market(v.market)
    const now = Number(v.to ?? Date.now())
    requireOK(
      Number.isSafeInteger(now) && now >= Date.UTC(2017, 0) && now <= Date.now() + 1000,
      '截止时间无效',
    )
    if (op === 'smc') {
      const i = period(v.interval ?? '15m'),
        s = source({ ...v, kind: 'klines', interval: i })
      const end = floor(now, i),
        start = end - step(i) * 500
      const gaps = await h.ensure(s, start, end)
      const bars = h.read(s, start, end) as Bar[]
      requireOK(bars.length > 0, '没有可分析数据')
      const warnings = gaps.some((g) => g.to > bars[0].time * 1000) ? [gapsReason(s, gaps)] : []
      const result = {
        market: m,
        symbol: s.symbol,
        interval: i,
        asOf: end,
        bars,
        warnings,
        ...structure(bars, options(v.smc), now),
      }
      ledger.saveReport(id, op, ref(op, v), result)
      return result
    }
    if (op === 'score') {
      const { model, interval, higher, key } = scoreRequest(ledger, v)
      const scope = v.scope ?? 'single'
      requireOK(m !== 'spot' || !needsCapital(model), '现货不适用合约资金因子，请修改模型')
      requireOK(['long', 'short'].includes(v.direction ?? 'long'), '评分方向无效')
      requireOK(['USDT', 'USDC', 'all'].includes(v.quote ?? 'USDT'), '计价范围无效')
      requireOK(['single', 'watch', 'market'].includes(scope), '评分范围无效')
      const pairs =
        scope === 'single'
          ? [researchSymbol(v.symbol)]
          : scope === 'market'
            ? await h.pairs(m, v.quote)
            : watch.filter((k) => k.startsWith(m + ':')).map((k) => k.split(':')[1])
      total = pairs.length
      requireOK(total, '未找到交易对')
      const rows: Dict[] = []
      for (const pair of pairs) {
        progress('评分 ' + pair, done, total)
        try {
          const full = scope === 'single'
          const { data, warnings } = await loadSeries(
            h,
            { market: m, symbol: pair, interval, higher },
            floor(now, interval) - 220 * step(interval),
            now,
            full || needsCapital(model),
            false,
            full || !!(model.weights.higher || model.weights.trend || model.veto === 'oppositeHigher'),
            true,
          )
          const a = analyze(data, model, m === 'spot', v.smc)
          const { long, short } = a.selected
          rows.push({
            symbol: pair,
            long: long.score,
            short: short.score,
            coverage: Math.min(long.coverage, short.coverage),
            bar: a.frame.bar,
            values: a.frame.values,
            detail: a.selected,
            models: full ? a.models : undefined,
            warnings,
            error: long.score == null ? '所需因子不完整' : undefined,
          })
        } catch (e: any) {
          if ([429, 418, 451].includes(e.status)) throw e
          rows.push({ symbol: pair, error: e.message })
        }
        done++
        if (scope !== 'single') await new Promise((resolve) => setTimeout(resolve, 150))
      }
      const direction = v.direction === 'short' ? 'short' : 'long'
      rows.sort((a, b) => (b[direction] ?? -1) - (a[direction] ?? -1))
      const result = {
        asOf: floor(now, interval),
        market: m,
        symbol: scope === 'single' ? pairs[0] : undefined,
        modelId: typeof v.model === 'string' ? v.model : undefined,
        quote: v.quote ?? 'USDT',
        interval,
        higher,
        scope,
        direction,
        model,
        rows,
        total,
        covered: rows.filter((r) => !r.error).length,
      }
      if (result.covered) ledger.saveReport(id, op, key, result)
      return result
    }
    if (op === 'backtest') {
      const r = strategyConfig(
        v.version
          ? ledger.versions().find((x) => x.id === v.version && x.kind === 'strategy')?.config
          : v.config,
      )
      const { from, to } = dates(v),
        pair = researchSymbol(v.symbol)
      const rules = [...r.all, ...(r.any ?? []), ...(r.exit ?? []), ...(r.sequence ?? [])]
      const model = resolveStrategyModel(ledger, r.model, m === 'spot')
      const warmupBars = Math.max(260, maxRuleWithin(r, model) + 60)
      const useScore = rules.some((x) => x.key === 'score')
      const capital =
        rules.some((x) => ['funding', 'oi', 'ratio'].includes(x.key)) || (useScore && needsCapital(model))
      requireOK(m !== 'spot' || !capital, '现货不适用合约资金因子')
      requireOK(m !== 'spot' || r.side === 'long', '现货只支持多头策略')
      const needHigh =
        rules.some((x) => x.key === 'higher') ||
        (useScore && !!(model.weights.higher || model.weights.trend || model.veto === 'oppositeHigher'))
      const { data, warnings } = await loadSeries(
        h,
        { market: m, symbol: pair, interval: r.interval, higher: r.higher },
        from,
        to,
        capital,
        true,
        needHigh,
        false,
        warmupBars,
      )
      requireOK(
        data.bars.some((x) => x.time * 1000 >= from && x.end < to),
        '区间内没有完整 K 线',
      )
      if (m === 'um') await h.fundingMarks(pair, data.funding, from, to)
      const sub = new Map<number, Bar[]>()
      const run = () =>
        simulate(data, r, from, to, m === 'spot', sub, (n, t) => progress('逐根回放', n, t), model)
      let result = run()
      if (result.ambiguousTimes.length && r.interval !== '1m') {
        const s = source({ market: m, symbol: pair, interval: '1m' })
        for (const t of result.ambiguousTimes) {
          const end = t + step(r.interval)
          try {
            if (!(await h.ensure(s, t, end)).length) sub.set(t, h.read(s, t, end) as Bar[])
          } catch (e: any) {
            if (e.status === 429 || e.status === 418) throw e
          }
        }
        if (sub.size) result = run()
      }
      const out = { ...result, warnings, market: m, symbol: pair, version: v.version, refined: sub.size }
      ledger.saveReport(id, op, ref(op, v), out)
      return out
    }
    if (op === 'replay') {
      const r = ledger.report(v.id)
      requireOK(r?.trades, '报告不存在')
      const trade = r.trades[v.index]
      requireOK(trade, '交易不存在')
      const interval = r.rule.interval,
        s = source({ market: r.market, symbol: r.symbol, interval })
      const from = trade.start - 20 * step(interval),
        to = Math.min(r.to, trade.end + 10 * step(interval))
      await h.ensure(s, from, to)
      return { trade, bars: h.read(s, from, to) }
    }
    throw Error('未知研究任务')
  } finally {
    history?.close()
    ledger.close()
  }
}
