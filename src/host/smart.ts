import { Decimal as D } from 'decimal.js'
import type { Dict } from '../shared/model'
import { finishWindowMs, smartDuration, marketFor, terminal, exitParams, truthy, type Venue } from '../shared/orders'
import { SubmissionExpired, positions, marketInfo, number, select, check, type Gateway } from './rules'
import { uid, type Draft } from './trade'
import { ExchangeError, sanitizeMessage } from './catalog'
import type { Store } from './store'

type Task = {
  id: string
  account: string
  venue: Venue
  symbol: string
  side: 'LONG' | 'SHORT'
  hedge: boolean
  options: NonNullable<Draft['smart']>
  target: string
  startQty: string
  entry: string
  initialPrice: number
  created: number
  deadline: number
  active: boolean
  stop: boolean
  status: string
  done: string
  remaining: string
  chases: number
  live?: {
    clientId: string
    cancelSent?: boolean
    id?: string
    price?: string
    filled: string
    type: string
    qty: string
  }
  error?: string
  lastUpdate?: number
}

type Job = { run: Promise<void>; wake?: () => void }

export class SmartCloseEngine {
  private jobs = new Map<string, Job>()
  private state = new Map<string, Task>()
  private shutting = false
  private checking = new Map<string, Promise<Task>>()
  constructor(
    private api: Gateway,
    private db: Store,
    private umMode?: () => Promise<boolean>,
  ) {
    for (const task of db.get<Task[]>('smartTasks', [])) {
      if (task.active) {
        task.active = false
        task.status = '运行中断，请核查剩余委托'
        task.stop = true
      }
      this.state.set(task.id, task)
    }
  }
  list() {
    return [...this.state.values()].filter((t) => t.account === this.api.account).reverse()
  }
  private save(t: Task, status: string) {
    t.status = status
    t.lastUpdate = Date.now()
    const all = [...this.state.values()]
    this.db.set('smartTasks', [
      ...all.filter((x) => !x.active && !x.live).slice(-24),
      ...all.filter((x) => x.active || x.live),
    ])
    this.db.log('智能平仓', marketFor(t.venue), t.symbol, t, t.id)
    if (t.live)
      this.db.log(
        '平仓子单',
        marketFor(t.venue),
        t.symbol,
        { task: t.id, account: t.account, side: t.side, status, ...t.live },
        t.live.clientId,
      )
  }
  locked(d: Draft) {
    if (d.kind === 'cancel') {
      if (!d.name.endsWith('.cancelOrder')) return false
      const order = d.details?.order ?? d.args
      return this.list().some((t) => {
        if (!t.active || !t.live || d.name !== t.venue + '.cancelOrder' || order.symbol !== t.symbol)
          return false
        const clientId = order.clientOrderId ?? order.origClientOrderId
        if (clientId === t.live.clientId || (t.live.id && String(order.orderId) === t.live.id)) return true
        return false
      })
    }
    if (!d.args?.symbol) return false
    const dir = d.args.side === 'SELL' ? 'LONG' : 'SHORT'
    return this.list().some(
      (t) =>
        t.active &&
        d.name.startsWith(t.venue + '.') &&
        d.args.symbol === t.symbol &&
        (!d.smart || d.args.positionSide === 'BOTH' || t.side === dir),
    )
  }
  start(d: Draft) {
    check(!this.shutting && d.smart && d.details?.position && !this.locked(d), '已有平仓任务或持仓无效')
    check(
      this.api.canCover?.(smartDuration(d.smart)) !== false,
      '授权剩余时间不足以覆盖智能平仓与收尾，请恢复授权',
    )
    const a = d.args,
      venue = d.name.split('.')[0] as Venue
    for (const suffix of ['newOrder', 'cancelOrder', 'queryOrder']) {
      check(!this.api.catalog.get(venue + '.' + suffix).internal, '缺少智能平仓所需工具')
    }
    const id = uid(),
      now = Date.now()
    const t: Task = {
      id,
      account: d.account,
      venue,
      symbol: a.symbol,
      side: a.side === 'SELL' ? 'LONG' : 'SHORT',
      hedge: d.details.hedge,
      options: d.smart,
      target: String(a.quantity),
      startQty: d.details.position.qty,
      entry: d.details.position.entry,
      initialPrice: a.price,
      created: now,
      deadline: now + d.smart.timeout * 1000,
      active: true,
      stop: false,
      status: '启动中',
      done: '0',
      remaining: String(a.quantity),
      chases: 0,
    }
    this.state.set(id, t)
    this.save(t, '已授权')
    const run = this.run(t).finally(() => this.jobs.delete(id))
    this.jobs.set(id, { run })
    return id
  }
  async stop(id: string) {
    const t = this.state.get(id)
    check(t?.account === this.api.account, '没有对应任务')
    t.stop = true
    const job = this.jobs.get(id)
    job?.wake?.()
    await job?.run
    return t
  }
  dismiss(id: string) {
    const t = this.state.get(id)
    check(t && t.account === this.api.account && !t.active, '运行中任务不可直接清除')
    t.live = undefined
    this.save(t, '已清除残留提示')
    return t
  }
  async shutdown() {
    this.shutting = true
    for (const [id, j] of this.jobs) {
      this.state.get(id)!.stop = true
      j.wake?.()
    }
    await Promise.allSettled(
      [...this.jobs.values()]
        .map((j) => j.run)
        .concat([...this.checking.values()].map((p) => p.then(() => {}))),
    )
  }
  async drain() {
    await Promise.all([...this.jobs.values()].map((j) => j.run))
  }
  private valid(t: Task, cleanup = false) {
    check(
      t.account === this.api.account && (this.api.writable || (cleanup && this.api.cleanup)),
      '授权失效或目录不可用',
    )
  }
  private wait(t: Task) {
    return new Promise<void>((resolve) => {
      const job = this.jobs.get(t.id)
      if (!job || t.stop) return resolve()
      const timer = setTimeout(resolve, Math.max(0, Math.min(t.options.wait * 1000, t.deadline - Date.now())))
      job.wake = () => {
        clearTimeout(timer)
        resolve()
      }
    })
  }
  private apply(t: Task, r: Dict) {
    const live = t.live!
    check(
      r.symbol === t.symbol &&
        r.clientOrderId === live.clientId &&
        r.orderId != null &&
        (!live.id || String(r.orderId) === live.id) &&
        r.side === (t.side === 'LONG' ? 'SELL' : 'BUY') &&
        r.type === live.type &&
        new D(r.origQty).eq(live.qty) &&
        r.positionSide === (t.hedge ? t.side : 'BOTH') &&
        (t.hedge || truthy(r.reduceOnly)),
      '子单身份不符',
    )
    check(
      (typeof r.status === 'string' && ['NEW', 'PARTIALLY_FILLED'].includes(r.status)) || terminal(r.status),
      '未知委托状态',
    )
    live.id = String(r.orderId)
    const fills = number(r.executedQty, true)
    check(fills.gte(live.filled) && fills.lte(live.qty), '成交回报异常')
    t.done = new D(t.done).plus(fills.minus(live.filled)).toFixed()
    t.remaining = D.max(0, new D(t.target).minus(t.done)).toFixed()
    live.filled = fills.toFixed()
    this.save(t, '子单 ' + r.status)
    if (terminal(r.status)) {
      t.live = undefined
      this.save(t, '已核实 ' + r.status)
    }
    return r.status as string
  }
  private async query(t: Task, cleanup = false) {
    check(t.account === this.api.account, '账户已切换')
    const name = t.venue + '.queryOrder'
    const args = { symbol: t.symbol, origClientOrderId: t.live!.clientId }
    const r =
      cleanup && this.api.cleanup
        ? await this.api.cleanup(name, args, { account: t.account })
        : await this.api.read(name, args)
    check(t.account === this.api.account, '账户已切换')
    return this.apply(t, r)
  }
  async checkInterrupted() {
    await Promise.allSettled(
      this.list()
        .filter((t) => !t.active && t.live)
        .map((t) => this.reconcile(t.id)),
    )
  }
  async reconcile(id: string) {
    if (this.checking.has(id)) return this.checking.get(id)!
    const checking = this.inspect(id).finally(() => this.checking.delete(id))
    this.checking.set(id, checking)
    return checking
  }
  private async inspect(id: string) {
    const t = this.state.get(id)
    check(t?.account === this.api.account && !t.active && t.live, '任务无需核实')
    try {
      await this.query(t)
    } catch (e) {
      if (e instanceof ExchangeError && (e.code === '-2013' || /does not exist|未找到|不存在/i.test(e.message))) {
        t.live = undefined
        this.save(t, '未查到活动子单，已解除提示')
        return t
      }
      throw e
    }
    this.save(t, t.live ? '仍有活动单，请本人处理' : '已核对，未恢复任务')
    return t
  }
  private async cancel(t: Task) {
    if (!t.live || t.live.type !== 'LIMIT' || t.live.cancelSent) return
    this.valid(t, true)
    if (!t.live.id) await this.query(t, true)
    if (!t.live) return
    this.valid(t, true)
    t.live.cancelSent = true
    this.save(t, '正在撤销本任务委托')
    try {
      const send = this.api.cleanup ?? this.api.invoke
      await send.call(
        this.api,
        t.venue + '.cancelOrder',
        { symbol: t.symbol, origClientOrderId: t.live.clientId },
        { account: t.account },
      )
    } catch {
      /* The execution report can race with cancellation. Always read the final state. */
    }
    const state = await this.query(t, true)
    check(
      !t.live && ['FILLED', 'CANCELED', 'EXPIRED', 'EXPIRED_IN_MATCH'].includes(state),
      '撤单未确认，停止追价',
    )
  }
  private async remaining(t: Task) {
    const p = await positions(this.api, t.venue, t.symbol, t.live?.clientId, undefined, this.umMode)
    check(p.hedge === t.hedge, '持仓模式变化')
    const row = p.held[t.side]
    if (!row || number(row.qty, true).isZero()) {
      t.remaining = '0'
      return new D(0)
    }
    const heldQty = number(row.qty, true)
    const maxExpected = D.max(0, new D(t.startQty).minus(t.done))
    check(heldQty.lte(maxExpected), '持仓在平仓期间外部增加，停止自动追价')
    const actualLeft = D.min(t.remaining, heldQty)
    t.remaining = actualLeft.toFixed()
    return D.min(actualLeft, new D(p.closable[t.side] ?? 0))
  }
  private async price(t: Task) {
    const book = select(
      await this.api.read(t.venue + '.symbolOrderBookTicker', { symbol: t.symbol }),
      t.symbol,
    )
    check(+book.bidPrice > 0 && +book.askPrice > +book.bidPrice, '盘口不可用或不完整')
    return number(t.side === 'LONG' ? book.askPrice : book.bidPrice).toFixed()
  }
  private checkFinish(t: Task) {
    check(
      t.options.marketFinish && Date.now() <= t.deadline + finishWindowMs,
      `超过追价时限 ${finishWindowMs / 1000} 秒，未转为市价`,
    )
  }
  private async place(t: Task, market = false) {
    if (market) this.checkFinish(t)
    const [{ f }, available] = await Promise.all([marketInfo(this.api, t.venue, t.symbol), this.remaining(t)])
    if (!+t.remaining) return
    const lot = market && +f.MARKET_LOT_SIZE?.stepSize > 0 ? f.MARKET_LOT_SIZE : f.LOT_SIZE
    const stepSize = +lot?.stepSize > 0 ? lot.stepSize : '0.00000001'
    const qty = available.div(stepSize).floor().mul(stepSize)
    check(
      qty.gt(0) && (!+lot?.minQty || qty.gte(lot.minQty)) && (!+lot?.maxQty || qty.lte(lot.maxQty)),
      '剩余数量不可交易',
    )
    const price = market ? undefined : await this.price(t)
    this.valid(t)
    check(!t.live, '上一笔仍在核实')
    if (t.stop || (!market && Date.now() >= t.deadline)) return
    if (market) this.checkFinish(t)
    const clientId = uid(),
      type = market ? 'MARKET' : 'LIMIT'
    const args = {
      symbol: t.symbol,
      ...exitParams(t.side, t.hedge),
      type,
      quantity: qty.toFixed(),
      newClientOrderId: clientId,
      ...(market ? {} : { timeInForce: 'GTX', price }),
    }
    const prepared = this.api.catalog.prepare(t.venue + '.newOrder', args)
    t.live = { clientId, qty: qty.toFixed(), type, price, filled: '0' }
    this.save(t, market ? '剩余转市价' : '提交只挂单委托')
    let ack
    try {
      ack = await this.api.invoke(t.venue + '.newOrder', prepared, {
        account: t.account,
        submitBy: t.deadline + (market ? finishWindowMs : -1),
      })
    } catch (e) {
      if (e instanceof SubmissionExpired) {
        this.save(t, '超过时限，未发送')
        t.live = undefined
        if (!market) return
        throw e
      }
      if (e instanceof ExchangeError && e.definite) {
        this.save(t, e.code === '-5022' ? 'Post Only 未挂出' : '委托被拒绝')
        t.live = undefined
        if (!market && e.code === '-5022') {
          this.save(t, 'Post Only 未挂出')
          return
        }
        throw e
      }
      // Retain the client id on transport failures. No second submit.
      throw Error('子单回报待核实 · ' + sanitizeMessage(String(e)))
    }
    if (ack?.orderId != null) {
      t.live!.id = String(ack.orderId)
      this.save(t, '收到子单编号')
    }
    const state = await this.query(t)
    if (state === 'REJECTED' || state === 'CANCELED') throw Error('委托已被拒绝或外部撤销')
  }
  private async run(t: Task) {
    let final = '已停止'
    try {
      await this.place(t)
      while (!t.stop && +t.remaining > 0 && Date.now() < t.deadline) {
        await this.wait(t)
        if (t.stop || Date.now() >= t.deadline) break
        if (t.live) {
          const state = await this.query(t)
          if (state === 'CANCELED' || state === 'REJECTED') throw Error('委托被外部撤销或拒绝')
        }
        if (!+t.remaining || Date.now() >= t.deadline || t.chases >= t.options.chases) break
        if (t.live) {
          const left = await this.remaining(t)
          if (!+t.remaining) {
            await this.cancel(t)
            break
          }
          check(left.gt(0), '仓位已无可平数量')
          if (new D(t.live.price!).eq(await this.price(t)) && left.eq(t.remaining)) continue
          await this.cancel(t)
        }
        if (!+t.remaining || t.stop || Date.now() >= t.deadline) break
        t.chases++
        await this.place(t)
      }
      await this.cancel(t)
      if (!t.stop && !t.live && +t.remaining > 0 && t.options.marketFinish) await this.place(t, true)
      final = !+t.remaining ? '已完成' : t.stop ? '本人停止' : '已达上限，仍有剩余'
    } catch (e) {
      t.error = sanitizeMessage(String(e))
      final = '异常停止'
      if (t.live && !t.live.cancelSent)
        try {
          await this.cancel(t)
        } catch (e) {
          t.error += ' · ' + sanitizeMessage(String(e))
        }
    } finally {
      t.active = false
      this.save(t, t.live ? '待核实，请检查交易所委托' : final)
    }
  }
}
