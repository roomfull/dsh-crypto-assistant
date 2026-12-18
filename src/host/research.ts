import { requestLimits } from '../shared/requestLimits'
import { Worker } from 'node:worker_threads'
import { randomUUID } from 'node:crypto'
import { dataDir, type Store } from './store'
import { safeTree, sanitizeMessage } from './catalog'
import { initialSettings, source, validateSettings, type Settings } from '../research/history'
import { ref, reportSlice, runWork, type Work } from '../research/tasks'
import { requireOK } from '../research/rules'
import { watchDefaults, type Dict } from '../shared/model'
export const researchTools: Record<string, [string, string]> = {
  market_smc: [
    '启动已收盘结构分析（BOS/CHoCH/FVG/OB/流动性扫取）。smc 参数含 left/right、obLookback、gapBps、breakBy、useBody、expiry；传 waitMs（如 8000，上限 15000）可在指定毫秒内同步等待并直返完整结构结果，省略或超时则返回任务 id。',
    'market symbol interval smc to waitMs',
  ],
  market_score: [
    '按需计算多空评分。scope 为 single/watch/market，model 为 smc、trend、volume、capital、composite、版本 id 或配置；传 waitMs（如 8000，上限 15000）可同步等待直返结果，action=last 仅查上次结果。',
    'market symbol interval higher scope model direction quote to action smc waitMs',
  ],
  strategy_library: [
    '查询或保存策略及评分模型。action=list/validate/save，kind=strategy/model。先通过 list 查看 example 与内置模型。',
    'action kind name config',
  ],
  strategy_backtest: [
    '运行单币回测，传 version 或 config，from/to 为起止时间戳毫秒，默认 90 天。返回任务 id。',
    'market symbol version config from to',
  ],
  strategy_performance: [
    '不传 id 时查询当前授权 U 本位实盘统计（按币安 realizedPnl 直接汇总全部已平仓交易），可按 symbol、version 筛选。传 id 则读取指定回测报告。',
    'symbol version id offset from to',
  ],
  market_history: [
    'action=inventory 查询覆盖，preview 预估，sync 启动增量补齐，gaps 查询缺口。kind=klines/metrics/fundingRate/markPriceKlines。',
    'market symbol interval kind action from to recheck',
  ],
  research_job: [
    '按 id 查询、取消、暂停或继续任务。action=get/cancel/pause/resume，offset 读取下一组结果。symbolDetail 查看榜单指定币详情。',
    'id action offset symbolDetail',
  ],
}
export function researchSchema(key: string, params: string) {
  const properties: Dict = {}
  for (const k of params.split(' ')) {
    properties[k] =
      k === 'model'
        ? { anyOf: [{ type: 'string' }, { type: 'object' }] }
        : {
            type: ['from', 'to', 'offset', 'waitMs'].includes(k)
              ? 'integer'
              : ['config', 'smc'].includes(k)
                ? 'object'
                : k === 'recheck'
                  ? 'boolean'
                  : 'string',
          }
  }
  if (properties.market) properties.market.enum = ['um', 'spot']
  if (properties.quote) properties.quote.enum = ['USDT', 'USDC', 'all']
  const required =
    key === 'research_job' ? ['id'] : ['market_smc', 'strategy_backtest'].includes(key) ? ['symbol'] : []
  return { type: 'object', properties, required, additionalProperties: false }
}
type Task = {
  work: Work
  state: string
  created: number
  updated: number
  progress?: Dict
  result?: any
  error?: string
  resumeAt?: number
  worker?: Worker
  resolve?: (value: any) => void
  reject?: (err: Error) => void
  waiters?: Set<() => void>
  private: boolean
  short: boolean
}
export function researchNav(op: string, args: Dict, report?: Dict) {
  const market = report?.market || args.market
  const pair = report?.symbol || (report?.scope === 'single' && report.rows?.[0]?.symbol) || args.symbol
  const interval = report?.interval || report?.rule?.interval || args.interval || args.config?.interval
  return {
    tab: op === 'sync' ? 'history' : op,
    ...(market && { market }),
    ...(pair && { symbol: String(pair).trim().toUpperCase() }),
    ...(interval && { interval }),
    ...(op === 'score' && {
      scope: report?.scope || args.scope || 'single',
      model: report?.modelId || (typeof args.model === 'string' ? args.model : 'composite'),
      higher: report?.higher || args.higher || '',
      direction: report?.direction || args.direction || 'long',
      quote: report?.quote || args.quote || 'USDT',
    }),
  }
}
function slimReportForAi(op: string, result: any, args: Dict = {}) {
  if (!result || typeof result !== 'object') return result
  if ((op === 'smc' || result.op === 'smc') && Array.isArray(result.bars)) {
    const { bars, ...rest } = result
    return {
      ...rest,
      barCount: bars.length,
      ...(bars.length > 0 ? { lastBar: bars.at(-1) } : {}),
    }
  }
  return reportSlice(result, args)
}
const hidden = ['ingest', 'capture', 'performance', 'snapshot', 'assign']
const quick = [
  'ingest',
  'performance',
  'snapshot',
  'assign',
  'report',
  'library',
  'inventory',
  'settings',
  'purge',
  'preview',
  'gaps',
  'replay',
]
export class Research {
  private jobs = new Map<string, Task>()
  private queue: Task[] = []
  private running = new Set<Task>()
  private stopped = false
  private wake?: NodeJS.Timeout
  private nextResume = 0
  private timer: NodeJS.Timeout
  private directoryBusy = false
  private inFlightQuick = 0
  private lastDailyAttempt = 0
  private shutdowns = new Set<Promise<number>>()
  constructor(
    private store: Store,
    private current: () => string,
    private home = dataDir(),
  ) {
    this.timer = setInterval(() => this.daily(), 60_000)
    this.timer.unref()
  }
  get config() {
    return this.store.get<Settings>('researchConfig', initialSettings(this.home))
  }
  private daily() {
    if (this.stopped || this.directoryBusy) return
    const cfg = this.config,
      today = new Date().toISOString().slice(0, 10)
    if (
      !cfg.enabled ||
      !cfg.plans.length ||
      this.store.get('researchDay', '') === today ||
      this.active('sync') ||
      Date.now() - this.lastDailyAttempt < 15 * 60_000
    )
      return
    if ([...this.jobs.values()].some((t) => t.work.op === 'sync' && t.state === 'paused')) return
    this.lastDailyAttempt = Date.now()
    this.schedule('sync', { plans: cfg.plans, daily: true })
  }
  private active(op: string) {
    return [...this.running, ...this.queue].some((x) => x.work.op === op)
  }
  private schedule(op: string, v: Dict, resolve?: Task['resolve'], reject?: Task['reject']) {
    requireOK(!this.stopped, '研究任务已关闭')
    requireOK(
      !this.directoryBusy || op === 'settings' || (hidden.includes(op) && op !== 'capture'),
      '行情目录切换中',
    )
    const account = hidden.includes(op) ? this.current() : ''
    if (hidden.includes(op)) requireOK(account, '请先连接 Agentic 授权')
    // Repeated clicks during a cooldown keep the original job and its time range.
    const waiting = this.queue.find((task) => {
      if (!task.resumeAt || task.work.op !== op || task.work.account !== account) return false
      const args = { ...task.work.v }
      if (v.to == null && ['score', 'smc', 'backtest'].includes(op)) delete args.to
      return JSON.stringify(args) === JSON.stringify(v)
    })
    if (waiting) return waiting
    if (['score', 'smc', 'backtest'].includes(op)) v = { ...v, to: v.to ?? Date.now() }
    const work = {
      id: randomUUID(),
      op,
      v,
      home: this.home,
      cfg: this.config,
      watch: this.store.get('watch', watchDefaults) ?? watchDefaults,
      account,
    }
    const t: Task = {
      work,
      state: 'queued',
      created: Date.now(),
      updated: Date.now(),
      resolve,
      reject,
      private: hidden.includes(op),
      short: quick.includes(op),
    }
    if (!t.short) this.jobs.set(work.id, t)
    this.queue.push(t)
    this.pump()
    return t
  }
  async quick(op: string, v: Dict = {}): Promise<any> {
    requireOK(!this.stopped, '研究任务已关闭')
    requireOK(
      !this.directoryBusy || op === 'settings' || (hidden.includes(op) && op !== 'capture'),
      '行情目录切换中',
    )
    const account = hidden.includes(op) ? this.current() : ''
    if (hidden.includes(op)) requireOK(account, '请先连接 Agentic 授权')
    const work: Work = {
      id: randomUUID(),
      op,
      v,
      home: this.home,
      cfg: this.config,
      watch: this.store.get('watch', watchDefaults) ?? watchDefaults,
      account,
    }
    this.inFlightQuick++
    try {
      const limits = requestLimits(this.store)
      const result = await runWork(work, undefined, {
        before: (url) => limits.before(url, 'research'),
        limited: (url, limit) => limits.limited(url, limit),
      })
      if (this.stopped || (hidden.includes(op) && this.current() !== account))
        throw Error('任务已停止或授权已切换')
      if (op === 'ingest' && result && !this.directoryBusy && !this.active('capture'))
        this.schedule('capture', {})
      return result
    } catch (e: any) {
      throw Error(sanitizeMessage(String(e?.message || e)))
    } finally {
      this.inFlightQuick--
    }
  }
  private pump() {
    if (this.stopped) return
    clearTimeout(this.wake)
    let wakeAt = Infinity
    const priority = (t: Task) => (t.short ? 3 : t.work.op === 'capture' ? 0 : 1)
    for (const t of [...this.queue].sort((a, b) => priority(b) - priority(a))) {
      const op = t.work.op
      const active = [...this.running]
      if (
        t.short
          ? active.filter((x) => x.short).length >= 2
          : active.filter((x) => !x.short).length >= 2 || active.some((x) => x.work.op === op)
      )
        continue
      if (t.resumeAt) {
        const due = Math.max(t.resumeAt, this.nextResume)
        if (due > Date.now()) {
          wakeAt = Math.min(wakeAt, due)
          continue
        }
        this.nextResume = Date.now() + 1000
        t.resumeAt = undefined
      }
      this.queue.splice(this.queue.indexOf(t), 1)
      if (t.private && this.current() !== t.work.account) {
        t.reject?.(Error('授权已切换'))
        this.jobs.delete(t.work.id)
        continue
      }
      t.state = 'running'
      this.running.add(t)
      try {
        const worker = (t.worker = new Worker(new URL('./research-worker.js', import.meta.url), {
          workerData: t.work,
        }))
        worker.on('message', (m) => {
          if (!this.running.has(t) || t.worker !== worker) return
          const limits = requestLimits(this.store)
          if (m.permit) {
            try {
              limits.before(m.permit, 'research')
              worker.postMessage({})
            } catch (e: any) {
              worker.postMessage({ blocked: { status: e.status, until: e.until } })
            }
            return
          }
          if (m.limit) {
            limits.limited(m.url, m.limit)
            return
          }
          if (m.until && !t.short && !this.stopped) {
            this.running.delete(t)
            t.worker = undefined
            t.state = 'queued'
            t.updated = Date.now()
            t.resumeAt = m.until
            t.progress = { label: m.error }
            this.queue.push(t)
            this.notifyWaiters(t)
            this.pump()
            return
          }
          if (m.progress) {
            t.progress = m.progress
            t.updated = Date.now()
            return
          }
          this.finish(t, m.error, m.result)
        })
        worker.on('error', (err) => {
          if (t.worker === worker) this.finish(t, String(err))
        })
        worker.on('exit', () => {
          if (t.worker === worker && this.running.has(t)) this.finish(t, '工作线程意外退出')
        })
      } catch (e) {
        this.finish(t, String(e))
      }
    }
    if (Number.isFinite(wakeAt))
      this.wake = setTimeout(
        () => this.pump(),
        Math.min(2_147_483_647, Math.max(1, wakeAt - Date.now())),
      ).unref()
  }
  private finish(t: Task, error?: string, result?: any) {
    if (!this.running.delete(t)) return
    t.worker = undefined
    t.updated = Date.now()
    if (this.stopped || (t.private && this.current() !== t.work.account)) error = '任务已停止或授权已切换'
    if (error) {
      t.state = 'failed'
      t.error = sanitizeMessage(error)
      this.notifyWaiters(t)
      t.reject?.(Error(t.error))
    } else {
      t.state = 'done'
      t.result = result
      if (
        t.work.op === 'sync' &&
        (t.work.v.daily || t.work.v.plans?.length === this.config.plans.length) &&
        (!result?.results?.length || result.incomplete < result.results.length)
      )
        this.store.set('researchDay', new Date().toISOString().slice(0, 10))
      this.notifyWaiters(t)
      t.resolve?.(result)
      if (t.work.op === 'ingest' && result && !this.directoryBusy && !this.active('capture'))
        this.schedule('capture', {})
      if (t.work.op === 'capture' && result.pending && !result.failed && !this.directoryBusy)
        this.schedule('capture', {})
    }
    for (const [id, j] of this.jobs)
      if (
        !['paused', 'running', 'queued'].includes(j.state) &&
        (Date.now() - j.updated > 3600000 || this.jobs.size > 30)
      )
        this.jobs.delete(id)
    this.pump()
  }
  private stop(t: Task, pause = false) {
    this.queue = this.queue.filter((j) => j !== t)
    this.running.delete(t)
    t.state = pause ? 'paused' : 'cancelled'
    t.updated = Date.now()
    if (t.worker) {
      const w = t.worker
      t.worker = undefined
      w.removeAllListeners('message')
      w.removeAllListeners('exit')
      w.removeAllListeners('error')
      w.on('error', () => {})
      const p = w.terminate()
      this.shutdowns.add(p)
      void p.finally(() => this.shutdowns.delete(p))
    }
    this.notifyWaiters(t)
    t.reject?.(Error('任务已停止'))
  }
  private notifyWaiters(t: Task) {
    if (!t.waiters?.size) return
    const list = [...t.waiters]
    t.waiters.clear()
    for (const fn of list) fn()
  }
  private waitForTask(t: Task, ms: number): Promise<void> {
    if (!['queued', 'running'].includes(t.state) || t.resumeAt) return Promise.resolve()
    return new Promise<void>((resolve) => {
      let settled = false
      const wake = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        t.waiters?.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, ms)
      timer.unref?.()
      ;(t.waiters ??= new Set()).add(wake)
    })
  }
  private view(t: Task, full = false, panel = false, sliceArgs: Dict = {}) {
    const { state, created, updated, progress, error, work } = t
    return {
      id: work.id,
      op: work.op,
      state,
      created,
      updated,
      progress,
      error,
      ...(!t.private && { nav: researchNav(work.op, work.v, t.result) }),
      ...(full
        ? { result: panel ? t.result : slimReportForAi(work.op, t.result, sliceArgs) }
        : {}),
    }
  }
  private async job(v: Dict, panel: boolean) {
    const t = this.jobs.get(v.id)
    if (!t) {
      const r = await this.quick('report', v)
      requireOK(r, '任务不存在或已过期')
      return {
        id: v.id,
        op: r.op,
        state: 'done',
        nav: researchNav(r.op, {}, r),
        result: panel ? r : slimReportForAi(r.op, r, v),
      }
    }
    requireOK(!t.private || (panel && t.work.account === this.current()), '无法访问任务')
    const action = v.action ?? 'get'
    if (action === 'pause') requireOK(t.work.op === 'sync', '该计算任务仅支持取消，不支持暂停')
    if (action === 'cancel' || action === 'pause') {
      if (['running', 'queued', 'paused'].includes(t.state)) {
        this.stop(t, action === 'pause')
        this.pump()
      }
    } else if (action === 'resume') {
      requireOK(t.state === 'paused' || t.state === 'failed', '任务不可继续')
      requireOK(!this.directoryBusy, '行情目录切换中')
      t.work.cfg = this.config
      t.state = 'queued'
      t.error = undefined
      this.queue.push(t)
      this.pump()
    } else requireOK(action === 'get', '任务操作无效')
    if (panel && t.state === 'done' && (v.offset || v.symbolDetail || v.detail))
      return { ...this.view(t, false, true), result: await this.quick('report', v) }
    return this.view(t, true, panel, v)
  }
  captureAgain() {
    if (!this.active('capture')) this.schedule('capture', {})
  }
  async dispatch(op: string, v: Dict, panel = false): Promise<any> {
    safeTree(v)
    if (panel) {
      if (op === 'researchTasks')
        return [...this.jobs.values()]
          .filter((t) => !t.private || t.work.account === this.current())
          .reverse()
          .map((t) => this.view(t))
      if (op === 'researchSettings') {
        requireOK(!this.directoryBusy, '行情目录切换中')
        const moving = v.cfg?.dir !== this.config.dir
        const blocks = (t: Task) => !hidden.includes(t.work.op) || (moving && t.work.op === 'capture')
        requireOK(
          (!moving || !this.inFlightQuick) &&
            !this.queue.some((t) => moving || blocks(t)) &&
            ![...this.running].some(blocks),
          '请先暂停当前数据和研究任务',
        )
        // A capture keeps its own settings. Plan edits need no directory lock or worker.
        if (!moving) {
          const cfg = validateSettings(v.cfg)
          this.store.set('researchConfig', cfg)
          return cfg
        }
        this.directoryBusy = true
        try {
          const cfg = await this.quick('settings', v)
          this.store.set('researchConfig', cfg)
          return cfg
        } finally {
          this.directoryBusy = false
        }
      }
      if (op === 'researchPurge') {
        requireOK(!this.inFlightQuick && !this.running.size && !this.queue.length, '请等待任务结束')
        return this.quick('purge', v)
      }
      if (op === 'researchAssign') return this.quick('assign', v)
      if (op === 'researchSnapshot') return this.quick('snapshot', v)
      if (op === 'researchReplay') return this.quick('replay', v)
      if (op === 'researchCapture') {
        this.captureAgain()
        return true
      }
      if (op === 'researchLast') {
        if (v.id) return this.quick('report', v)
        if (v.op === 'score') return this.quick('report', { ...v, lookup: 'score', params: v })
        return this.quick('report', { ...v, ref: ref(v.op, v) })
      }
    }
    if (op === 'research_job') return this.job(v, panel)
    if (op === 'strategy_library') return this.quick('library', v)
    if (op === 'strategy_performance') return this.quick(v.id ? 'report' : 'performance', v)
    if (op === 'market_history') {
      const action = v.action ?? 'inventory'
      if (action === 'inventory') {
        const info = await this.quick('inventory')
        if (!panel) delete info.cfg
        return info
      }
      requireOK(['gaps', 'preview', 'sync'].includes(action), '数据操作无效')
      if (action === 'gaps') return this.quick('gaps', v)
      const params = { ...v, plans: panel && v.plans ? v.plans : [source(v)] }
      if (action === 'preview') return this.quick('preview', params)
      return this.view(this.schedule('sync', params))
    }
    if (op === 'market_score' && v.action === 'last')
      return this.quick('report', { lookup: 'score', params: v, offset: v.offset })
    if (op === 'market_score') requireOK(!v.action || v.action === 'run', '评分操作无效')
    requireOK(['market_score', 'market_smc', 'strategy_backtest'].includes(op), '研究操作无效')
    const { waitMs: rawWaitMs, ...workArgs } = v
    const task = this.schedule(
      op === 'market_score' ? 'score' : op === 'market_smc' ? 'smc' : 'backtest',
      workArgs,
    )
    const waitNum = !panel && rawWaitMs != null ? Number(rawWaitMs) : 0
    const effWaitMs =
      Number.isFinite(waitNum) && waitNum > 0 ? Math.min(15_000, Math.trunc(waitNum)) : 0
    if (effWaitMs > 0 && (op === 'market_smc' || op === 'market_score')) {
      await this.waitForTask(task, effWaitMs)
    }
    return this.view(task, task.state === 'done', panel, workArgs)
  }
  switchAccount() {
    for (const t of [...this.running, ...this.queue]) if (t.private) this.stop(t)
    for (const [id, t] of this.jobs) if (t.private) this.jobs.delete(id)
    this.pump()
  }
  async close() {
    this.stopped = true
    clearInterval(this.timer)
    clearTimeout(this.wake)
    for (const t of [...this.running, ...this.queue]) this.stop(t)
    await Promise.allSettled(this.shutdowns)
  }
}
