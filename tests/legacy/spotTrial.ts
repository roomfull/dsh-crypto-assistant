import { randomUUID } from 'node:crypto'
import { Decimal as D } from 'decimal.js'
import { hash, ExchangeError, sanitizeMessage } from '../../src/host/catalog'
import { type Gateway, marketInfo, check, number, rows, select } from '../../src/host/rules'
import type { Store } from '../../src/host/store'
import type { Dict } from '../../src/shared/model'
import { uid } from '../../src/host/trade'
import { terminal } from '../../src/shared/orders'

async function spotBounds(api: Gateway, symbol: string, f: Dict, side: string) {
  const rule = f.PERCENT_PRICE_BY_SIDE ?? f.PERCENT_PRICE
  if (!rule) return
  const ref = await api.read('spot.referencePrice', { symbol })
  if (!ref || Math.abs(Date.now() - Number(ref.timestamp ?? Date.now())) > 30000) return
  const px = number(ref.referencePrice)
  const lo = number(side === 'BUY' ? (rule.bidMultiplierDown ?? rule.multiplierDown) : (rule.askMultiplierDown ?? rule.multiplierDown))
  const hi = number(side === 'BUY' ? (rule.bidMultiplierUp ?? rule.multiplierUp) : (rule.askMultiplierUp ?? rule.multiplierUp))
  return { low: px.mul(lo), high: px.mul(hi) }
}

const symbol = 'BTCUSDC',
  task = 'SPOT-LIVE-001',
  cap = '5.50'
const place = 'spot.newOrder',
  cancel = 'spot.deleteOrder',
  lookup = 'spot.getOrder',
  open = 'spot.getOpenOrders'
const required: Dict = {
  [place]: 'order',
  [cancel]: 'cancel',
  [lookup]: 'read',
  [open]: 'read',
  'spot.exchangeInfo': 'read',
  'spot.tickerBookTicker': 'read',
  'spot.getAccount': 'read',
  'spot.referencePrice': 'read',
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
type Proposal = {
  id: string
  account: string
  until: number
  versions: Record<string, string>
  estimate: Dict
}
type Receipt = {
  id: string
  cid: string
  orderId?: number
  submitted: number
  cancelAt?: number
  finished?: number
  state: string
  price: string
  quantity: string
  amount: string
  status?: string
  executed?: string
  remaining?: boolean
  warning?: string
  errors?: string[]
  accepted?: boolean
}

export function minimum(f: Dict, low: D, high: D) {
  const priceRule = f.PRICE_FILTER,
    lot = f.LOT_SIZE
  const tick = number(priceRule.tickSize),
    step = number(lot.stepSize)
  const price = D.max(number(priceRule.minPrice, true), low).div(tick).ceil().mul(tick)
  const min = D.max(
    number(f.NOTIONAL?.minNotional ?? f.MIN_NOTIONAL?.minNotional),
    f.MIN_NOTIONAL ? number(f.MIN_NOTIONAL.minNotional) : 0,
  )
  const qty = D.max(min.div(price), number(lot.minQty)).div(step).ceil().mul(step)
  const amount = qty.mul(price)
  check(
    price.lte(high) && (+priceRule.maxPrice === 0 || price.lte(number(priceRule.maxPrice))),
    '报价超出有效区间',
  )
  check(qty.lte(number(lot.maxQty)) && amount.gte(min), '无有效最小数量')
  check(
    amount.lte(cap) &&
      (f.NOTIONAL?.maxNotional == null ||
        number(f.NOTIONAL.maxNotional, true).isZero() ||
        amount.lte(number(f.NOTIONAL.maxNotional))),
    '名义金额超过上限',
  )
  return { price: price.toFixed(), quantity: qty.toFixed(), amount: amount.toFixed() }
}

// Model access stops at proposal and status. Only an owner panel action can consume a proposal.
export class SpotTrial {
  private proposal?: Proposal
  private ownerTicket?: { id: string; nonce: string }
  private flight?: Promise<Receipt>
  private preparing = false
  private closing = false
  constructor(
    private api: Gateway,
    private db: Store,
    private blocked: () => boolean,
  ) {}
  get busy() {
    return !!this.flight
  }
  private key() {
    return 'spotTrial:' + hash([task, this.api.account])
  }
  private receipt() {
    return this.api.account ? this.db.get<Receipt | null>(this.key(), null) : null
  }
  private save(r: Receipt) {
    this.db.set(this.key(), r)
    this.db.log('挂撤验收', 'spot', symbol, { ...r, account: this.api.account }, r.id)
  }
  private versions() {
    return Object.fromEntries(
      Object.keys(required).map((name) => {
        const t = this.api.catalog.get(name)
        check(!t.internal, '挂撤验收工具未获审核 · ' + name)
        return [name, name]
      }),
    )
  }
  private ready() {
    check(!this.closing && !this.blocked(), '请先结束只读验收、智能平仓或其他提交')
    check(this.api.account && this.api.writable, '请先连接有效授权')
    check(!this.db.get('pending:spot:' + symbol, null), '该交易对有操作待核实')
    check(!this.receipt(), '本授权已执行过该用例，禁止重发')
  }
  view(panel = false) {
    const p = this.proposal
    const pending =
      p && p.until > Date.now() && p.account === this.api.account && !this.receipt() ? p : undefined
    const r = this.receipt()
    return {
      task,
      symbol,
      side: 'BUY',
      type: 'LIMIT_MAKER',
      cap,
      busy: this.busy,
      pending: pending && { id: pending.id, until: pending.until, ...pending.estimate },
      receipt: r && (panel ? r : { ...r, orderId: undefined, cid: undefined }),
    }
  }
  async preview() {
    check(!this.busy && !this.preparing, '任务处理中')
    this.ready()
    if (this.view().pending) return this.view()
    this.preparing = true
    try {
      const account = this.api.account,
        versions = this.versions()
      const estimate = await this.quote()
      this.ready()
      check(account === this.api.account && hash(versions) === hash(this.versions()), '授权或目录已变化')
      this.proposal = { id: randomUUID(), account, versions, until: Date.now() + 120000, estimate }
      return this.view()
    } finally {
      this.preparing = false
    }
  }
  private async quote() {
    const started = Date.now()
    const [{ s, f }, account, orders] = await Promise.all([
      marketInfo(this.api, 'spot', symbol),
      this.api.read('spot.getAccount', { omitZeroBalances: true }),
      this.api.read(open, { symbol }),
    ])
    check(
      s.baseAsset === 'BTC' && s.quoteAsset === 'USDC' && s.orderTypes?.includes('LIMIT_MAKER'),
      '不支持此只挂单类型',
    )
    check(!rows(orders, ['orders']).length, 'BTCUSDC 已有挂单，停止验收')
    check(account?.canTrade === true, '现货账户不可交易')
    const [bounds, raw] = await Promise.all([
      spotBounds(this.api, symbol, f, 'BUY'),
      this.api.read('spot.tickerBookTicker', { symbol }),
    ])
    const book = select(raw, symbol)
    check(
      bounds && Date.now() - started < 15000 && (!book.time || Math.abs(Date.now() - book.time) < 10000),
      '价格区间或账户快照过期',
    )
    check(!(f.PERCENT_PRICE && f.PERCENT_PRICE_BY_SIDE), '存在两套价格限制，停止验收')
    const q = minimum(f, bounds.low, bounds.high)
    check(
      number(q.price).lt(number(book.bidPrice)) && number(book.bidPrice).lt(number(book.askPrice)),
      '报价或盘口异常',
    )
    const funds = rows(account, ['balances']).find((r) => r.asset === 'USDC')
    check(funds && number(funds.free, true).gte(q.amount), 'USDC 可用余额不足')
    return q
  }
  review(id: string) {
    this.ready()
    check(!this.busy && id && this.view().pending?.id === id, '预览已过期或已使用')
    this.ownerTicket = { id, nonce: randomUUID() }
    return { ...this.view(true), nonce: this.ownerTicket.nonce }
  }
  discard(id: string) {
    check(!this.busy && this.proposal?.id === id, '任务已变化')
    this.proposal = this.ownerTicket = undefined
    return true
  }
  approve(id: string, nonce: string) {
    const p = this.proposal
    check(
      !this.busy &&
        p &&
        p.id === id &&
        nonce &&
        this.ownerTicket?.nonce === nonce &&
        this.ownerTicket.id === id,
      '批准凭据已失效',
    )
    this.proposal = this.ownerTicket = undefined
    this.flight = this.execute(p).finally(() => {
      this.flight = undefined
    })
    return this.flight
  }
  private async execute(p: Proposal) {
    this.ready()
    check(p.until > Date.now() && p.account === this.api.account, '批准已过期或授权已变动')
    await this.api.ensureAuthorization?.(90000)
    const q = await this.quote()
    this.ready()
    check(
      this.api.canCover?.(90000) &&
        p.until > Date.now() &&
        p.account === this.api.account &&
        hash(p.versions) === hash(this.versions()),
      '授权、工具或有效期发生变化',
    )
    const r: Receipt = { ...q, id: p.id, cid: uid(), submitted: Date.now(), state: '待核实' }
    const args = this.api.catalog.prepare(place, {
      symbol,
      side: 'BUY',
      type: 'LIMIT_MAKER',
      price: q.price,
      quantity: q.quantity,
      newClientOrderId: r.cid,
      newOrderRespType: 'RESULT',
    })
    this.api.catalog.prepare(cancel, { symbol, origClientOrderId: r.cid })
    this.api.catalog.prepare(lookup, { symbol, origClientOrderId: r.cid })
    this.api.catalog.prepare(open, { symbol })
    // Persist the one-shot lock before sending, including across process restarts.
    this.db.db.exec('BEGIN IMMEDIATE')
    try {
      this.ready()
      this.save(r)
      this.db.db.exec('COMMIT')
    } catch (e) {
      this.db.db.exec('ROLLBACK')
      throw e
    }
    const bound = () => ({ account: p.account, timeoutMs: 9000 })
    try {
      let ack
      try {
        ack = await this.api.invoke(place, args, {
          ...bound(),
          submitBy: Math.min(p.until, r.submitted + 2500),
        })
      } catch (e) {
        ;(r.errors ??= []).push(sanitizeMessage(String(e)))
        if (e instanceof ExchangeError && e.definite) {
          r.state = '下单已拒绝'
          r.warning = '交易所拒绝 · ' + (/^-?\d+$/.test(e.code) ? e.code : '请检查交易规则')
          return r
        }
        r.warning = '提交回执不明，未重发'
      }
      check(this.api.account === p.account, '原授权不可用')
      if (
        ack?.symbol === symbol &&
        ack.clientOrderId === r.cid &&
        Number.isSafeInteger(ack.orderId) &&
        ack.orderId > 0
      ) {
        r.orderId = ack.orderId
        r.accepted = true
      }
      // Cancel by the locally generated id even if the response was lost. Never use a foreign id.
      if (!(r.accepted && terminal(ack.status))) {
        try {
          check(!this.api.catalog.get(cancel).internal, '撤单工具已变化')
          r.cancelAt = Date.now()
          const cancelling = this.api.invoke(
            cancel,
            { symbol, origClientOrderId: r.cid, ...(r.orderId ? { orderId: r.orderId } : {}) },
            bound(),
          )
          try {
            if (this.api.account === p.account) this.save(r)
          } catch {}
          const c = await cancelling
          if (
            c?.symbol === symbol &&
            c.origClientOrderId === r.cid &&
            Number.isSafeInteger(c.orderId) &&
            c.orderId > 0 &&
            (!r.orderId || r.orderId === c.orderId)
          ) {
            r.orderId = c.orderId
            r.accepted = true
          } else r.warning = '撤单回执标识不符'
        } catch (e) {
          ;(r.errors ??= []).push(sanitizeMessage(String(e)))
          r.warning = '撤单未确认，正在回查'
        }
      }
      check(this.api.account === p.account, '原授权不可用')
      this.save(r)
      for (const delay of [0, 500, 1500]) {
        if (delay) await pause(delay)
        await this.verify(r, p.account)
        if (r.state !== '待核实') break
      }
    } catch (e) {
      ;(r.errors ??= []).push(sanitizeMessage(String(e)))
      r.warning = '提交或回查未确认，请核对委托'
    } finally {
      r.finished = Date.now()
      if (this.api.account === p.account) this.save(r)
    }
    return r
  }
  private async verify(r: Receipt, account: string) {
    try {
      check(account === this.api.account, '原授权不可用')
      const o = await this.api.read(
        lookup,
        { symbol, ...(r.orderId ? { orderId: r.orderId } : { origClientOrderId: r.cid }) },
        8000,
      )
      check(
        o?.symbol === symbol &&
          Number.isSafeInteger(o.orderId) &&
          o.orderId > 0 &&
          (r.orderId ? o.orderId === r.orderId : o.clientOrderId === r.cid) &&
          o.type === 'LIMIT_MAKER' &&
          o.side === 'BUY' &&
          number(o.price).eq(r.price) &&
          number(o.origQty).eq(r.quantity),
        '查单标识不符',
      )
      check(typeof o.status === 'string' && /^[A-Z_]{1,30}$/.test(o.status), '缺少订单状态')
      r.accepted = true
      r.orderId = o.orderId
      r.status = o.status
      r.executed = number(o.executedQty, true).toFixed()
      check(number(r.executed, true).lte(r.quantity), '成交数量超出委托数量')
      check(account === this.api.account, '原授权不可用')
      const orders = rows(await this.api.read(open, { symbol }, 8000), ['orders'])
      check(account === this.api.account, '授权已变化')
      check(
        orders.every((x) => x?.symbol === symbol && Number.isSafeInteger(x.orderId) && x.orderId > 0),
        '挂单回查不完整',
      )
      r.remaining = orders.some((x) => x.orderId === r.orderId || x.clientOrderId === r.cid)
      if (!r.remaining && terminal(o.status)) {
        r.warning = undefined
        r.state =
          o.status === 'CANCELED' && r.executed === '0' && r.cancelAt
            ? '通过'
            : r.executed !== '0'
              ? '存在成交'
              : '未通过'
      }
    } catch (e) {
      ;(r.errors ??= []).push(sanitizeMessage(String(e)))
      r.warning = '未取得可核实的订单和挂单回查结果'
    }
  }
  async recheck() {
    const r = this.receipt(),
      account = this.api.account
    check(r && !this.busy && r.state === '待核实', '没有待核实的任务')
    await this.verify(r, account)
    check(this.api.account === account, '授权已变化')
    this.save(r)
    return r
  }
  async close() {
    this.closing = true
    await this.flight?.catch(() => {})
  }
}
