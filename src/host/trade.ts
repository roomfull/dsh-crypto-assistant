import { testTools } from '../shared/orders'
import { randomUUID } from 'node:crypto'
import { Decimal } from 'decimal.js'
import type { Dict } from '../shared/model'
import {
  marketFor,
  smartOptions,
  smartDuration,
  terminal,
  exitParams,
  isOrderTool,
  isSingleCancel,
  truthy,
  type SmartOptions,
  type Venue,
} from '../shared/orders'
import { hash, sanitizeMessage, ExchangeError } from './catalog'
import { PositionSizer, isExit, type SizeRequest } from '../shared/orders'
import { snapshot, contractConfig, check, positions, type Gateway } from './rules'
import type { Store } from './store'

export const uid = () => 'dsh' + randomUUID().replaceAll('-', '')
export type Draft = {
  id: string
  account: string
  name: string
  args: Dict
  created: number
  kind: 'order' | 'cancel' | 'write'
  status: string
  sizing?: SizeRequest
  smart?: SmartOptions
  details?: Dict
  result?: any
  error?: string
  updated?: number
  recheck?: boolean
  replacement?: string
  task?: string
}

type Approval = { nonce: string; digest: string }
const pending = '结果未确认'
const isLeverage = (name: string) =>
  name === 'futures_usds.changeInitialLeverage' || name === 'futures_coin.changeInitialLeverage'

const marginLists: Record<string, string> = {
  'margin.marginAccountNewOco': 'OCO',
  'margin.marginAccountNewOto': 'OTO',
  'margin.marginAccountNewOtoco': 'OTOCO',
}

function classifyDraft(name: string): 'order' | 'cancel' | 'write' {
  if (isSingleCancel(name)) return 'cancel'
  if (isOrderTool(name)) return 'order'
  return 'write'
}

export function orderLookup(name: string, a: Dict, ack?: Dict) {
  const [v, method] = name.split('.')
  const args: Dict = { symbol: a.symbol }
  if (v === 'convert' && ['placeLimitOrder', 'cancelLimitOrder'].includes(method)) {
    const id = ack?.orderId ?? a.orderId
    if (id == null) return
    return { name: 'convert.orderStatus', args: { orderId: String(id) } }
  }
  if (['newAlgoOrder', 'cancelAlgoOrder'].includes(method)) {
    const algoId = ack?.algoId ?? a.algoId
    const clientAlgoId = ack?.clientAlgoId ?? a.clientAlgoId
    if (algoId == null && clientAlgoId == null) return
    return {
      name: v + '.queryAlgoOrder',
      args: algoId != null ? { algoId } : { clientAlgoId },
    }
  }
  if (marginLists[name] || name === 'margin.marginAccountCancelOco') {
    const id = ack?.orderListId ?? a.orderListId
    const clientListId = a.listClientOrderId
    if (id == null && clientListId == null) return
    return {
      name: 'margin.queryMarginAccountsOco',
      args: {
        ...(a.isIsolated ? { isIsolated: a.isIsolated } : {}),
        ...(String(a.isIsolated).toUpperCase() === 'TRUE' ? { symbol: a.symbol } : {}),
        ...(id != null ? { orderListId: id } : { origClientOrderId: clientListId }),
      },
    }
  }
  if (v === 'spot' && (/^order(List|Oco)/.test(method) || method === 'deleteOrderList')) {
    const orderListId = ack?.orderListId ?? a.orderListId
    const clientListId = a.listClientOrderId
    if (orderListId == null && clientListId == null) return
    return {
      name: 'spot.getOrderList',
      args: orderListId != null ? { orderListId } : { origClientOrderId: clientListId },
    }
  }
  if (
    ![
      'newOrder',
      'sorOrder',
      'marginAccountNewOrder',
      'deleteOrder',
      'cancelOrder',
      'marginAccountCancelOrder',
    ].includes(method)
  )
    return
  const orderId = ack?.orderId ?? a.orderId
  const origClient = a.origClientOrderId ?? a.newClientOrderId
  if (!a.symbol || (orderId == null && origClient == null)) return
  if (orderId != null) args.orderId = orderId
  else args.origClientOrderId = origClient
  if (a.isIsolated) args.isIsolated = a.isIsolated
  return {
    name:
      v === 'spot' ? 'spot.getOrder' : v === 'margin' ? 'margin.queryMarginAccountsOrder' : v + '.queryOrder',
    args,
  }
}

function orderStatus(v: Dict) {
  return v?.status ?? v?.algoStatus ?? v?.listOrderStatus ?? v?.orderStatus
}

function sameOrder(d: Draft, r: Dict) {
  const previous = d.result
  const a = d.args
  if (marginLists[d.name]) {
    check(
      r?.symbol === a.symbol &&
        /^\d+$/.test(String(r.orderListId)) &&
        ['EXECUTING', 'ALL_DONE', 'REJECT'].includes(r.listOrderStatus) &&
        (!r.contingencyType || r.contingencyType === marginLists[d.name]) &&
        (r.isIsolated == null || String(r.isIsolated).toUpperCase() === String(a.isIsolated ?? 'FALSE').toUpperCase()),
      '组合单回查结果不符',
    )
  }
  for (const k of ['symbol', 'orderId', 'algoId', 'orderListId']) {
    const expected = a[k] ?? previous?.[k]
    if (expected != null && !(k === 'symbol' && r.orderListId >= 0 && r.orderId == null))
      check(String(r[k]) === String(expected), '订单回查标识不符')
  }
  const clientId = d.kind === 'cancel' ? a.origClientOrderId : a.newClientOrderId
  if (clientId && r.clientOrderId !== clientId)
    check(d.kind === 'cancel' && previous?.orderId === r.orderId, '回查委托标识不符')
  if (a.listClientOrderId) check(r.listClientOrderId === a.listClientOrderId, '组合单编号不符')
  if (a.clientAlgoId) check(r.clientAlgoId === a.clientAlgoId, '回查条件单不符')
  check(r.orderId != null || r.algoId != null || r.orderListId != null, '没有委托编号')
  const s = marginLists[d.name] ? r.listOrderStatus : orderStatus(r)
  check(typeof s === 'string' && s.length > 0, '没有订单状态')
  if (d.kind === 'cancel') check(terminal(s), '撤单尚未确认')
  return s
}

export class ExecutionJournal {
  constructor(readonly db: Store) {}
  persist(d: Draft, phase: string) {
    d.updated = Date.now()
    this.db.log('操作', marketFor(d.name.split('.')[0]), d.args.symbol || d.name, { ...d, phase }, d.id)
  }
  begin(d: Draft) {
    const prior = d.status
    d.status = pending
    try {
      this.persist(d, '发送前')
    } catch (error) {
      d.status = prior
      throw error
    }
  }
  finish(d: Draft, phase: string) {
    this.persist(d, phase)
  }
  stored(id: string): Draft | undefined {
    const row = this.db.db.prepare("SELECT detail FROM journal WHERE kind='操作' AND id=?").get(id)
    return row ? JSON.parse(String(row.detail)) : undefined
  }
}

export class Trades {
  drafts = new Map<string, Draft>()
  private approvals = new Map<string, Approval>()
  private busy = new Set<string>()
  private settingRequests = new Set<string>()
  private async applySetting(d: Draft) {
    const request = hash([d.account, d.name, d.args])
    check(!this.settingRequests.has(request), '相同设置正在提交')
    this.settingRequests.add(request)
    try {
      return (await this.submit(d.id, undefined, false, true)).draft
    } finally {
      this.settingRequests.delete(request)
    }
  }
  readonly journal: ExecutionJournal
  startTask?: (d: Draft) => string
  locked?: (d: Draft) => boolean
  constructor(
    readonly api: Gateway,
    readonly db: Store,
  ) {
    this.journal = new ExecutionJournal(db)
  }
  get submitting() {
    return this.busy.size > 0
  }
  get extra() {
    return this.db.get('extraConfirmation', true)
  }
  setExtra(v: boolean) {
    check(typeof v === 'boolean', '无效开关')
    this.approvals.clear()
    this.db.set('extraConfirmation', v)
  }
  clear() {
    this.approvals.clear()
    this.drafts.clear()
  }
  get(id: string) {
    const d = this.drafts.get(id) ?? this.journal.stored(id)
    check(
      d?.id === id &&
        (d.account === this.api.account ||
          (d.status !== '待本人确认' && this.db.sameOwner(d.account, this.api.account))),
      '草稿不存在、已失效或授权不同',
    )
    return d
  }
  draft(name: string, params: Dict, replace?: string, smart?: Dict): Draft {
    const t = this.api.catalog.get(name)
    check(this.api.writable && !t.internal, '工具未开放写入，请检查授权状态')
    const args = this.api.catalog.prepare(name, params)
    const kind = classifyDraft(name)
    if (kind === 'order') {
      const p = t.inputSchema?.properties
      const k = ['listClientOrderId', 'clientAlgoId', 'newClientOrderId'].find((k) => p?.[k])
      if (k && args[k] == null) args[k] = uid()
      if (marginLists[name] && p?.workingClientOrderId && args.workingClientOrderId == null)
        args.workingClientOrderId = uid()
    }
    if (smart)
      check(
        ['futures_coin.newOrder', 'futures_usds.newOrder'].includes(name) &&
          args.type === 'LIMIT' &&
          args.timeInForce === 'GTX',
        '智能平仓参数错误',
      )
    const d: Draft = {
      id: randomUUID(),
      created: Date.now(),
      name,
      args: this.api.catalog.prepare(name, args),
      account: this.api.account,
      kind,
      status: '待本人确认',
      ...(smart ? { smart: smartOptions(smart) } : {}),
    }
    if (replace) {
      const old = this.get(replace)
      this.assertEditable(old)
      check(old.name === name, '不能将原有卡片替换为另一工具')
      old.status = '已修改'
      old.replacement = d.id
      this.approvals.delete(old.id)
    }
    this.drafts.set(d.id, d)
    return d
  }
  async sized(name: string, args: Dict, input: SizeRequest, replace?: string) {
    const venue = name.split('.')[0] as Venue
    check(
      ['spot.newOrder', 'futures_usds.newOrder', 'futures_coin.newOrder', ...testTools].includes(name) &&
        ['LIMIT', 'MARKET'].includes(args.type),
      '此工具不支持快捷换算',
    )
    check(
      args.quantity == null &&
        args.quoteOrderQty == null &&
        !truthy(args.closePosition) &&
        ['BUY', 'SELL'].includes(args.side),
      '金额和数量只能选一种',
    )
    const before = this.api.account
    const snap = await snapshot(this.api, venue, args.symbol)
    check(this.api.account === before, '账户发生变化')
    const effectiveSnap =
      snap.leverage == null && input.leverage != null ? { ...snap, leverage: input.leverage } : snap
    const size = PositionSizer.convert(effectiveSnap, args, input)
    const d = this.draft(name, { ...args, ...size.params }, replace)
    d.sizing = {
      unit: input.unit,
      value: String(input.value),
      leverage: snap.leverage ?? input.leverage,
      marginType: snap.marginType ?? input.marginType,
      expectedQty: size.quantity,
    }
    d.details = {
      ...size,
      quote: snap.quote,
      asset: snap.marginAsset,
      leverage: snap.leverage ?? input.leverage,
      marginType: snap.marginType ?? input.marginType,
    }
    return d
  }
  private assertEditable(d: Draft) {
    check(d.status === '待本人确认' && !this.busy.has(d.id) && this.drafts.has(d.id), '操作已处理或正在提交')
  }
  discard(id: string) {
    const d = this.get(id)
    this.assertEditable(d)
    this.approvals.delete(id)
    d.status = '已放弃'
    return d
  }
  private assertBound(d: Draft) {
    const t = this.api.catalog.get(d.name)
    check(
      this.api.writable && d.account === this.api.account && !t.internal,
      '授权或连接已变化，请重新拟单',
    )
    check(!this.locked?.(d), '该合约有智能平仓任务运行中，请先停止任务')
    d.args = this.api.catalog.prepare(d.name, d.args)
  }
  async adjustMargin(venue: Venue, symbol: string, v: Dict) {
    check(venue === 'futures_usds' || venue === 'futures_coin', '请选择合约')
    check(this.api.account && v.account === this.api.account, '授权已变化')
    check(['CROSSED', 'ISOLATED'].includes(v.marginType), '请核对保证金模式')
    const d = this.draft(venue + '.changeMarginType', { symbol, marginType: v.marginType })
    d.details = { change: { key: 'marginType', from: v.preview?.from, to: v.marginType, positions: v.preview?.held ?? {} } }
    return this.applySetting(d)
  }
  async adjustLeverage(venue: Venue, symbol: string, v: Dict) {
    check(venue === 'futures_usds' || venue === 'futures_coin', '请选择合约')
    check(this.api.account && v.account === this.api.account, '授权已变化')
    check(Number.isSafeInteger(v.leverage) && v.leverage > 0, '请核对杠杆倍数')
    const d = this.draft(venue + '.changeInitialLeverage', { symbol, leverage: v.leverage })
    d.details = { change: { key: 'leverage', from: v.preview?.from, to: v.leverage, positions: v.preview?.held ?? {} } }
    return this.applySetting(d)
  }
  start(id: string, nonce?: string, expectReview = this.extra) {
    return this.submit(id, nonce, expectReview)
  }
  private async submit(id: string, nonce: string | undefined, expectReview: boolean, direct = false) {
    const d = this.get(id)
    this.assertEditable(d)
    this.busy.add(id)
    const ticket = this.approvals.get(id)
    this.approvals.delete(id)
    try {
      await this.api.ensureAuthorization?.()
      this.assertBound(d)
      check(this.drafts.get(id) === d, '草稿已失效')
      const details: Dict = { ...d.details }
      if (testTools.includes(d.name)) details.test = true
      if (d.sizing) {
        const venue = d.name.split('.')[0] as Venue
        const snap = await snapshot(this.api, venue, d.args.symbol)
        const effectiveSnap =
          snap.leverage == null && d.sizing.leverage != null ? { ...snap, leverage: d.sizing.leverage } : snap
        const size = PositionSizer.convert(effectiveSnap, d.args, d.sizing)
        const { quantity, quoteOrderQty, ...rest } = d.args
        d.args = this.api.catalog.prepare(d.name, { ...rest, ...size.params })
        d.sizing.expectedQty = size.quantity
        Object.assign(details, {
          ...size,
          quote: snap.quote,
          asset: snap.marginAsset,
          leverage: snap.leverage ?? d.sizing.leverage,
          marginType: snap.marginType ?? d.sizing.marginType,
        })
        const settingChanged =
          !isExit(d.args) &&
          ((d.sizing.leverage != null && snap.leverage != null && snap.leverage !== d.sizing.leverage) ||
            (d.sizing.marginType != null && snap.marginType != null && snap.marginType !== d.sizing.marginType))
        if (settingChanged) {
          details.previousConfig = { leverage: d.sizing.leverage, marginType: d.sizing.marginType }
          d.recheck = true
        }
        if (snap.leverage != null) d.sizing.leverage = snap.leverage
        if (snap.marginType != null) d.sizing.marginType = snap.marginType
      }
      if (d.smart) {
        const venue = d.name.split('.')[0] as Venue
        const pos = await positions(this.api, venue, d.args.symbol)
        const dir = d.args.side === 'SELL' ? 'LONG' : 'SHORT'
        check(pos.held[dir] && +d.args.quantity > 0, '无可平仓位')
        check(
          (d.args.positionSide === 'BOTH' && truthy(d.args.reduceOnly)) ||
            (d.args.positionSide === 'SHORT' && d.args.side === 'BUY') ||
            (d.args.positionSide === 'LONG' && d.args.side === 'SELL'),
          '智能平仓必须只减仓',
        )
        details.position = pos.held[dir]
        details.hedge = pos.hedge
        details.available = pos.closable[dir]
      }
      d.details = Object.keys(details).length ? details : undefined
      d.error = undefined
      const needs =
        !direct &&
        d.kind !== 'cancel' &&
        (d.recheck || d.kind === 'write' || (d.kind === 'order' && (this.extra || expectReview || !!nonce)))
      const digestArgs = { ...d.args }
      if (d.sizing && d.sizing.unit !== 'quantity') {
        delete digestArgs.quantity
        delete digestArgs.quoteOrderQty
      }
      const digest = hash([
        digestArgs,
        d.smart ?? null,
        d.account,
        details.leverage ?? null,
        details.marginType ?? null,
        d.sizing?.unit ?? null,
        d.sizing?.value ?? null,
      ])
      if (needs && (!ticket || !nonce || ticket.nonce !== nonce || ticket.digest !== digest)) {
        const approval = { nonce: randomUUID(), digest }
        this.approvals.set(id, approval)
        return { draft: d, review: approval, refreshed: !!nonce }
      }
      d.recheck = false
      if (d.smart) {
        check(this.startTask, '未启用智能平仓')
        if (this.api.ensureAuthorization) {
          await this.api.ensureAuthorization(smartDuration(d.smart))
          this.assertBound(d)
          check(this.drafts.get(id) === d, '草稿已失效，请重新核对')
        }
        d.task = this.startTask(d)
        d.status = '任务已启动'
        this.journal.persist(d, '本人授权智能平仓')
        return { draft: d }
      }
      return { draft: await this.dispatch(d) }
    } catch (e) {
      d.error = sanitizeMessage(String(e), [], true)
      if (d.status === '待本人确认') this.journal.persist({ ...d, status: '未发送' }, '提交前校验失败')
      throw e
    } finally {
      this.busy.delete(id)
    }
  }
  async dispatch(d: Draft) {
    this.journal.begin(d)
    try {
      const ack = await this.api.invoke(d.name, d.args, { account: d.account })
      d.result = ack
      this.journal.persist(d, '已收回执')
    } catch (e) {
      d.error = sanitizeMessage(String(e), [], true)
      if (d.details?.change) d.details.submitError = d.error
      if (testTools.includes(d.name)) {
        d.status = '测试未通过'
        this.journal.finish(d, '测试接口未确认')
        return d
      }
      if (e instanceof ExchangeError && e.definite) {
        d.status = '已拒绝'
        this.journal.finish(d, '交易所拒绝')
        return d
      }
      this.journal.persist(d, '回执异常')
    }
    if (d.details?.change) return this.verifyConfig(d)
    if (d.kind === 'cancel' && terminal(orderStatus(d.result))) {
      try {
        d.status = sameOrder(d, d.result)
        this.journal.finish(d, '撤单回执')
        return d
      } catch {
        /* Fall back to a read when the receipt does not identify the order. */
      }
    }
    if (d.result != null && orderStatus(d.result)) {
      d.status = String(orderStatus(d.result))
      this.journal.finish(d, '工具回执')
      return d
    }
    if (orderLookup(d.name, d.args, d.result)) return this.refreshOrder(d)
    if (d.result != null) {
      d.status = orderStatus(d.result) || '已返回'
      this.journal.finish(d, '工具回执')
    }
    return d
  }
  private async verifyConfig(d: Draft) {
    const details = d.details!
    const change = details.change as { key: 'leverage' | 'marginType'; to: unknown }
    const leverage = isLeverage(d.name)
    try {
      check(this.db.sameOwner(this.api.account, d.account), '账户已切换')
      const current = await contractConfig(this.api, d.name.split('.')[0] as Venue, d.args.symbol)
      check(this.db.sameOwner(this.api.account, d.account), '账户已切换')
      details.observed = current[change.key]
      if (details.observed == null && !details.submitError && d.result != null) {
        d.status = '设置已核实'
        d.error = undefined
        delete details.verifyError
      } else {
        check(details.observed != null, '未读取到账户设置')
        check(
          details.observed === change.to,
          leverage ? '回查为 ' + details.observed + '×' : '保证金模式尚未变更',
        )
        d.status = '设置已核实'
        d.error = undefined
        delete details.verifyError
      }
    } catch (e) {
      details.verifyError = sanitizeMessage(String(e), [], true)
      d.error = [details.submitError, details.verifyError].filter(Boolean).join(' · ')
      d.status = '修改失败（未确认）'
    }
    this.journal.finish(d, '配置回查')
    return d
  }
  async refresh(id: string) {
    const d = this.get(id)
    check(!this.busy.has(id), '正在提交或回查')
    check(
      !['待本人确认', '未发送', '已修改', '已放弃', '任务已启动'].includes(d.status),
      '请核对授权与订单状态',
    )
    this.busy.add(id)
    try {
      if (d.details?.change) return await this.verifyConfig(d)
      return await this.refreshOrder(d)
    } finally {
      this.busy.delete(id)
    }
  }
  private async refreshOrder(d: Draft) {
    check(this.db.sameOwner(this.api.account, d.account), '授权已切换')
    const l = orderLookup(d.name, d.args, d.result)
    if (!l) throw Error('此操作没有可用的回查工具，请在币安核对')
    try {
      check(
        Object.values(l.args).every((x) => x != null),
        '没有可用于查单的编号',
      )
      const r = await this.api.read(l.name, l.args)
      check(this.db.sameOwner(this.api.account, d.account), '授权已切换')
      const s = sameOrder(d, r)
      d.status = s
      if (d.details) delete d.details.workingStatus
      d.result = r
      d.error = undefined
      this.journal.finish(d, '订单回查')
    } catch (e) {
      d.error = [d.error, sanitizeMessage(String(e), [], true)].filter(Boolean).join(' · ')
      if (marginLists[d.name] && d.status === pending) {
        const a = d.args
        if (a.workingClientOrderId && d.account === this.api.account) {
          if (d.details) delete d.details.workingStatus
          try {
            const row = await this.api.read('margin.queryMarginAccountsOrder', {
              symbol: a.symbol,
              origClientOrderId: a.workingClientOrderId,
              ...(a.isIsolated ? { isIsolated: a.isIsolated } : {}),
            })
            check(
              this.api.account === d.account &&
                row.symbol === a.symbol &&
                row.clientOrderId === a.workingClientOrderId &&
                row.orderId != null &&
                row.status &&
                (d.result?.orderListId == null || String(row.orderListId) === String(d.result.orderListId)),
              '主单身份不符',
            )
            d.details = { ...d.details, workingStatus: row.status }
          } catch (error) {
            d.error += ' · 主单回查失败 ' + sanitizeMessage(String(error))
          }
        }
        d.error += ' · 无法核实整组委托，请在币安核对，勿重发'
      }
      this.journal.persist(d, '回查失败')
    }
    return d
  }
  async closeDraft(v: Dict) {
    const { venue, symbol, side, options } = v
    check(
      ['futures_usds', 'futures_coin'].includes(venue) && ['LONG', 'SHORT'].includes(side),
      '请选择合约及方向',
    )
    const account = this.api.account
    const pos = await positions(this.api, venue, symbol)
    const held = pos.held[side]
    check(held, '当前方向无可平仓位')
    const closable = new Decimal(pos.closable[side] ?? 0)
    const heldQty = new Decimal(held.qty)
    const qty = options ? new Decimal(v.quantity) : closable
    check(qty.gt(0) && (!options || qty.lte(closable)), '没有足够的可平仓位')
    const a: Dict = { symbol, quantity: qty.toFixed(), ...exitParams(side, pos.hedge), type: 'MARKET' }
    if (options) {
      const getBook = async () => {
        const raw = await this.api.read(venue + '.symbolOrderBookTicker', { symbol })
        return Array.isArray(raw) ? raw.find((x) => x.symbol === symbol) : raw
      }
      const valid = (b?: Dict): b is Dict =>
        !!b && b.symbol === symbol && +b.bidPrice > 0 && +b.askPrice > +b.bidPrice
      let book = await getBook().catch(() => undefined)
      if (!valid(book)) {
        check(account === this.api.account, '账户已切换')
        book = await getBook()
      }
      check(valid(book), '盘口不可用')
      Object.assign(a, {
        type: 'LIMIT',
        timeInForce: 'GTX',
        price: side === 'LONG' ? book!.askPrice : book!.bidPrice,
      })
    }
    check(account === this.api.account, '账户已切换')
    const d = this.draft(venue + '.newOrder', a, undefined, options)
    d.details = {
      position: held,
      available: pos.closable[side],
      hedge: pos.hedge,
      ...(!options && closable.lt(heldQty) ? { partialClose: true } : {}),
    }
    return d
  }
}
