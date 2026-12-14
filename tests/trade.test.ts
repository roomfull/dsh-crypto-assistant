import { readFileSync } from 'node:fs'
import type { Tool } from '../src/host/catalog'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Trades } from '../src/host/trade'
import { NativeToolCatalog, ExchangeError } from '../src/host/catalog'
import { SmartCloseEngine } from '../src/host/smart'
import { Store } from '../src/host/store'
import { PositionSizer, smartDefaults, exitParams } from '../src/shared/orders'
import { positions, snapshot } from '../src/host/rules'
import type { Dict } from '../src/shared/model'
const tools: Tool[] = JSON.parse(readFileSync(new URL('./native-tools.json', import.meta.url), 'utf8'))

const order = {
  symbol: 'BTCUSDC',
  side: 'BUY',
  type: 'LIMIT',
  timeInForce: 'GTC',
  price: 26050,
  quantity: 0.00025,
}
function fixture(t: TestContext) {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const state: Dict = { free: 10, qty: 1, price: 48000, hedge: false, ask: 48001, bookTime: 0 }
  const written: Dict[] = [],
    byId = new Map<string, Dict>()
  const catalog = new NativeToolCatalog(tools)
  const api = {
    catalog,
    account: 'test-only',
    writable: true,
    async read(name: string, args: Dict = {}): Promise<any> {
      catalog.prepare(name, args)
      const [v, method] = name.split('.'),
        symbol = args.symbol || 'BTCUSDT'
      const filters = [
        { filterType: 'LOT_SIZE', stepSize: '0.00001', minQty: '0.00001', maxQty: '1000' },
        { filterType: 'PRICE_FILTER', tickSize: '0.01', minPrice: 1, maxPrice: 999999 },
        { filterType: 'NOTIONAL', minNotional: 5 },
        { filterType: 'PERCENT_PRICE_BY_SIDE', bidMultiplierDown: '0.5', bidMultiplierUp: '1.2' },
      ]
      switch (method) {
        case 'exchangeInfo':
        case 'exchangeInformation':
          return {
            symbols: ['BTCUSDC', 'BTCUSDT', 'BTCUSD_PERP'].map((symbol) => ({
              symbol,
              status: 'TRADING',
              quoteAsset: 'USDC',
              baseAsset: 'BTC',
              contractSize: 100,
              filters,
            })),
          }
        case 'getAccount':
          return { canTrade: true, balances: [{ asset: 'USDC', free: String(state.free) }] }
        case 'getCurrentPositionMode':
          return { dualSidePosition: state.hedge }
        case 'positionInformationV3':
        case 'positionInformation':
          return [
            {
              symbol: v === 'futures_coin' ? 'BTCUSD_PERP' : 'BTCUSDT',
              positionSide: state.hedge ? (state.qty > 0 ? 'LONG' : 'SHORT') : 'BOTH',
              positionAmt: String(state.qty),
              entryPrice: '47000',
            },
          ]
        case 'currentAllOpenOrders':
          return [...byId.values()].filter((o) => ['NEW', 'PARTIALLY_FILLED'].includes(o.status))
        case 'tickerPrice':
        case 'symbolPriceTicker':
          return { symbol, price: state.price }
        case 'referencePrice':
          return { symbol, referencePrice: state.price, timestamp: Date.now() }
        case 'symbolOrderBookTicker':
        case 'tickerBookTicker':
          return { symbol, askPrice: state.ask, bidPrice: state.ask - 1, time: Date.now() - state.bookTime }
        case 'queryOrder':
        case 'getOrder': {
          if (state.failQuery) throw Error('回查超时')
          const r =
            byId.get(args.origClientOrderId) ?? [...byId.values()].find((x) => x.orderId === args.orderId)
          if (!r) throw Error('未查到委托')
          state.onQuery?.(r)
          return { ...r }
        }
        default:
          throw Error('不应调用 ' + name)
      }
    },
    async invoke(name: string, a: Dict): Promise<any> {
      catalog.prepare(name, a)
      written.push({ name, ...a })
      if (name === 'spot.deleteOpenOrders') return []
      if (name.endsWith('.newOrder')) {
        if (state.rejected) {
          state.rejected = false
          throw new ExchangeError('-5022', 'Post Only', true)
        }
        if (state.lost) throw Error('响应丢失')
        const r = {
          ...a,
          origQty: String(a.quantity),
          executedQty: '0',
          orderId: written.length,
          clientOrderId: a.newClientOrderId,
          status: 'NEW',
        }
        byId.set(r.clientOrderId, r)
        state.onPlace?.(r)
        return { ...r }
      }
      if (name.endsWith('.deleteOrder') || name.endsWith('.cancelOrder')) {
        const r = byId.get(a.origClientOrderId) ?? [...byId.values()].find((x) => x.orderId === a.orderId)
        assert.ok(r)
        if (!state.cancelLost) r.status = 'CANCELED'
        state.onCancel?.(r)
        return { ...r }
      }
      throw Error('非预期操作')
    },
  }
  const trades = new Trades(api, db)
  const smart = new SmartCloseEngine(api, db)
  trades.startTask = (d) => smart.start(d)
  trades.locked = (d) => smart.locked(d)
  async function launch(config: Dict = {}, cm = false) {
    const d = await trades.closeDraft({
      venue: cm ? 'futures_coin' : 'futures_usds',
      symbol: cm ? 'BTCUSD_PERP' : 'BTCUSDT',
      side: state.qty > 0 ? 'LONG' : 'SHORT',
      quantity: String(Math.abs(state.qty)),
      options: { ...smartDefaults, wait: 1, ...config },
    })
    const review = await trades.start(d.id)
    assert.ok(review.review)
    assert.equal(written.length, 0)
    await trades.start(d.id, review.review.nonce)
    return d.task!
  }
  return { api, db, state, trades, smart, written, byId, launch }
}
test('原生目录保留原名，按工具名称识别下单、撤单与批量写入，定义变更不阻塞拟单', (t) => {
  const { trades, api } = fixture(t)
  const sample = tools.find((x) => x.name === 'spot.newOrder')!
  for (const extra of [
    {},
    { properties: { ...sample.inputSchema.properties, extra: { type: 'string' } } },
    { properties: { ...sample.inputSchema.properties, quantity: { type: 'string' } } },
  ]) {
    api.catalog = new NativeToolCatalog([{ ...sample, inputSchema: { ...sample.inputSchema, ...extra } }])
    assert.equal(trades.draft('spot.newOrder', order).kind, 'order')
  }
})
test('拟单无写入，复核无时间限制，拒绝重放、并发及错误账户', async (t) => {
  const { trades, written, api } = fixture(t)
  const d = trades.draft('spot.newOrder', order)
  const a = await trades.start(d.id)
  assert.equal(written.length, 0)
  assert.ok(a.review)
  assert.equal('until' in a.review, false)
  const job = trades.start(d.id, a.review.nonce)
  await assert.rejects(trades.start(d.id), /正在提交/)
  assert.equal((await job).draft.status, 'NEW')
  assert.equal(written.length, 1)
  await assert.rejects(trades.start(d.id))
  const next = trades.draft('spot.newOrder', order)
  api.account = 'another'
  await assert.rejects(trades.start(next.id))
  assert.equal(written.length, 1)
})
test('直通下单不前置拉取交易所规则或余额快照，确认后单请求直发币安', async (t) => {
  const { trades, written, api } = fixture(t)
  let reads = 0
  const origRead = api.read
  api.read = async (n, a) => {
    reads++
    return origRead(n, a)
  }
  const d = trades.draft('spot.newOrder', { ...order, price: 19999, quantity: 0.000123 })
  const a = await trades.start(d.id)
  assert.ok(a.review)
  assert.equal(reads, 0)
  const result = await trades.start(d.id, a.review.nonce)
  assert.equal(result.draft.status, 'NEW')
  assert.equal(reads, 0)
  assert.equal(written.length, 1)
  assert.equal(written[0].quantity, 0.000123)
})
test('下单开关不改变批量操作确认，单笔撤单一次点击', async (t) => {
  const { trades, written } = fixture(t)
  trades.setExtra(false)
  const d = trades.draft('spot.newOrder', order)
  await trades.start(d.id)
  assert.equal(d.status, 'NEW')
  const bulk = trades.draft('spot.deleteOpenOrders', { symbol: order.symbol })
  assert.ok((await trades.start(bulk.id)).review)
  const single = trades.draft('spot.deleteOrder', { symbol: order.symbol, orderId: 1 })
  await trades.start(single.id)
  assert.equal(single.status, 'CANCELED')
  assert.deepEqual(
    written.map((x) => x.name),
    ['spot.newOrder', 'spot.deleteOrder'],
  )
})
test('未知结果仍保留客户端单号，不重发不锁其他操作，后续回查可恢复状态', async (t) => {
  const { trades, state, written, db, byId } = fixture(t)
  trades.setExtra(false)
  state.lost = true
  state.failQuery = true
  const d = trades.draft('spot.newOrder', order)
  await trades.start(d.id)
  assert.equal(d.status, '结果未确认')
  assert.ok(db.records()[0].detail.args.newClientOrderId)
  assert.equal(written.length, 1)
  state.lost = false
  await trades.start(trades.draft('spot.newOrder', order).id)
  byId.set(d.args.newClientOrderId, {
    ...d.args,
    orderId: 99,
    clientOrderId: d.args.newClientOrderId,
    origQty: String(d.args.quantity),
    executedQty: '0',
    status: 'NEW',
  })
  state.failQuery = false
  assert.equal((await trades.refresh(d.id)).status, 'NEW')
  assert.equal(db.get('pending:spot:BTCUSDC', null), null)
  assert.equal(written.length, 2)
})
test('参数不可跨工具重放，草稿编辑使旧卡片失效', async (t) => {
  const { trades, written, api } = fixture(t)
  const old = trades.draft('spot.newOrder', order)
  const d = trades.draft('spot.newOrder', { ...order, price: 25000 }, old.id)
  await assert.rejects(trades.start(old.id))
  trades.discard(d.id)
  await assert.rejects(trades.start(d.id))
  assert.throws(() => trades.draft('tool_execute', { toolName: 'spot.newOrder' }))
  api.catalog = new NativeToolCatalog([
    ...tools,
    { name: 'spot.startUserDataStream', inputSchema: { type: 'object', properties: {} } },
  ])
  assert.throws(() => trades.draft('spot.startUserDataStream', {}))
  assert.equal(written.length, 0)
})
test('比例只取可靠基数，保持十进制精度并向下取整', async (t) => {
  const { api } = fixture(t)
  const spot = await snapshot(api, 'spot', 'BTCUSDC')
  const size = PositionSizer.size(PositionSizer.basis(spot, order, false), 75)
  assert.equal(size.quantity, '0.00028')
  const um = await snapshot(api, 'futures_usds', 'BTCUSDT')
  assert.equal(PositionSizer.basis(um, { side: 'BUY' }, false), undefined)
  assert.equal(PositionSizer.size(PositionSizer.basis(um, { side: 'SELL' }, true), 25).quantity, '0.25')
  assert.deepEqual(exitParams('SHORT', true), { side: 'BUY', positionSide: 'SHORT' })
})
test('智能平仓部分成交与撤单竞态，重挂只用剩余量', async (t) => {
  const { smart, launch, state, written } = fixture(t)
  state.onPlace = (r: Dict) => {
    if (written.length === 1) {
      r.status = 'PARTIALLY_FILLED'
      r.executedQty = '0.2'
      state.qty = 0.8
      state.ask = 48010
    } else {
      r.status = 'FILLED'
      r.executedQty = r.origQty
      state.qty = 0
    }
  }
  state.onCancel = (r: Dict) => {
    state.qty = 0.6
    r.executedQty = '0.4'
  }
  await launch()
  await smart.drain()
  assert.deepEqual(
    written.map((x) => x.name),
    ['futures_usds.newOrder', 'futures_usds.cancelOrder', 'futures_usds.newOrder'],
  )
  assert.equal(written[2].quantity, 0.6)
  assert.equal(written[2].timeInForce, 'GTX')
  assert.equal(written[2].price, 48010)
  assert.equal(written[2].reduceOnly, 'true')
  assert.equal(smart.list()[0].done, '1')
})
test('币本位双向空仓按买一挂单，不传 reduceOnly，停止仅撤本任务', async (t) => {
  const { smart, launch, state, written } = fixture(t)
  state.qty = -2
  state.hedge = true
  const id = await launch({ marketFinish: true }, true)
  await new Promise((r) => setImmediate(r))
  await smart.stop(id)
  assert.equal(written.length, 2)
  assert.equal(written[0].positionSide, 'SHORT')
  assert.equal(written[0].price, 48000)
  assert.equal(written[0].reduceOnly, undefined)
  assert.equal(written[1].origClientOrderId, written[0].newClientOrderId)
})
test('未确认撤单禁止重挂和市价兜底，重启只回查', async (t) => {
  const { smart, launch, state, written, api, db } = fixture(t)
  state.cancelLost = true
  const id = await launch({ chases: 0, marketFinish: true })
  await smart.drain()
  assert.equal(written.length, 2)
  const restarted = new SmartCloseEngine(api, db)
  assert.ok(restarted.list()[0].live)
  const manual = new Trades(api, db).draft('futures_usds.newOrder', {
    symbol: 'BTCUSDT',
    side: 'SELL',
    type: 'MARKET',
    quantity: 1,
  })
  assert.equal(restarted.locked(manual), false)
  await restarted.reconcile(id)
  assert.equal(written.length, 2)
})
test('启用市价兜底后只对剩余执行一次', async (t) => {
  const { smart, launch, state, written } = fixture(t)
  state.onPlace = (r: Dict) => {
    if (r.type === 'MARKET') {
      r.status = 'FILLED'
      r.executedQty = '1'
    }
  }
  await launch({ chases: 0, marketFinish: true })
  await smart.drain()
  assert.deepEqual(
    written.map((r) => r.type),
    ['LIMIT', undefined, 'MARKET'],
  )
  assert.equal(smart.list()[0].status, '已完成')
})
test('GTX 拒绝后计入追价，盘口超过5秒仍可继续，仅当盘口报价无效时停止', async (t) => {
  const { smart, launch, state, written } = fixture(t)
  state.rejected = true
  state.bookTime = 20000
  await launch({ chases: 1 })
  await new Promise((r) => setImmediate(r))
  state.ask = 0
  await smart.drain()
  assert.equal(written.length, 1)
  assert.match(smart.list()[0].error!, /盘口/)
})

test('复核期间余额和参考价变化不重复弹框', async (t) => {
  const { trades, state, written } = fixture(t)
  const d = trades.draft('spot.newOrder', order)
  const a = await trades.start(d.id)
  state.free = 100
  state.price *= 1.02
  const b = await trades.start(d.id, a.review!.nonce)
  assert.equal(b.review, undefined)
  assert.equal(written.length, 1)
})
test('OCO、OTOCO 与两类合约保护单均直通复核，不作本地强拦截', async (t) => {
  const { trades, written } = fixture(t)
  const a = {
    symbol: order.symbol,
    side: 'BUY',
    quantity: 0.0002,
    aboveType: 'STOP_LOSS',
    aboveStopPrice: 49000,
    belowType: 'TAKE_PROFIT',
    belowStopPrice: 42000,
  }
  assert.ok((await trades.start(trades.draft('spot.orderListOco', a).id)).review)
  const b = {
    symbol: order.symbol,
    workingSide: 'BUY',
    workingType: 'LIMIT',
    workingPrice: 45000,
    workingQuantity: 0.0002,
    workingTimeInForce: 'GTC',
    pendingSide: 'SELL',
    pendingQuantity: 0.0002,
    pendingAboveType: 'LIMIT_MAKER',
    pendingAbovePrice: 51000,
    pendingBelowType: 'STOP_LOSS',
    pendingBelowStopPrice: 41000,
  }
  assert.ok((await trades.start(trades.draft('spot.orderListOtoco', b).id)).review)
  const um = trades.draft('futures_usds.newAlgoOrder', {
    symbol: 'BTCUSDT',
    side: 'SELL',
    positionSide: 'BOTH',
    type: 'STOP_MARKET',
    algoType: 'CONDITIONAL',
    triggerPrice: 40000,
    closePosition: 'true',
  })
  assert.ok((await trades.start(um.id)).review)
  const cm = trades.draft('futures_coin.newOrder', {
    symbol: 'BTCUSD_PERP',
    side: 'SELL',
    positionSide: 'LONG',
    type: 'TAKE_PROFIT_MARKET',
    stopPrice: 50000,
    closePosition: true,
  })
  assert.equal(cm.args.closePosition, 'true')
  assert.ok((await trades.start(cm.id)).review)
  assert.equal(written.length, 0)
})
test('仅内部数据流标记为 internal，其他原生工具正常开放', () => {
  const t = tools.find((t) => t.name === 'spot.getAccount')!
  const c = new NativeToolCatalog([
    t,
    { ...t, name: 'spot.startUserDataStream' },
    { ...t, name: 'margin.createSpecialKey' },
  ])
  assert.equal(c.get(t.name).internal, false)
  assert.equal(c.get('spot.startUserDataStream').internal, true)
  assert.equal(c.get('margin.createSpecialKey').internal, false)
})
test('外部反向加仓时安全停止，外部手动部分平仓时缩减剩余目标继续，异常残留可清除提示', async (t) => {
  const { launch, smart, state, written, api, db } = fixture(t)
  state.onPlace = () => {
    state.qty = 2
    state.ask += 1
  }
  const firstId = await launch({ marketFinish: true })
  await smart.drain()
  assert.equal(smart.list().find((x) => x.id === firstId)?.status, '异常停止')
  assert.deepEqual(
    written.map((w) => w.name),
    ['futures_usds.newOrder', 'futures_usds.cancelOrder'],
  )
  // Test external partial reduction tolerance
  written.length = 0
  state.qty = 1
  state.onPlace = (r: Dict) => {
    if (written.length === 1) {
      state.qty = 0.4
      state.ask += 1
    } else {
      r.status = 'FILLED'
      r.executedQty = r.origQty
      state.qty = 0
    }
  }
  const secondId = await launch({ chases: 2 })
  await smart.drain()
  assert.equal(smart.list().find((x) => x.id === secondId)?.status, '已完成')
  assert.equal(written[2].quantity, 0.4)
  // Test dismiss on interrupted live notice
  written.length = 0
  state.qty = 1
  state.onPlace = undefined
  state.cancelLost = true
  const interruptedId = await launch({ chases: 0 })
  await smart.drain()
  const restarted = new SmartCloseEngine(api, db)
  assert.ok(restarted.list().find((x) => x.id === interruptedId)?.live)
  restarted.dismiss(interruptedId)
  assert.equal(restarted.list().find((x) => x.id === interruptedId)?.live, undefined)
})
test('市价全平不因渲染后持仓量变化锁死，按实时最新可平量生成并提交', async (t) => {
  const { trades, state, written } = fixture(t)
  const v = {
    symbol: 'BTCUSDT',
    venue: 'futures_usds',
    side: 'LONG',
  }
  trades.setExtra(false)
  state.qty = 2
  const draft = await trades.closeDraft(v)
  assert.equal(draft.args.quantity, 2)
  await trades.start(draft.id)
  assert.equal(written.length, 1)
  assert.equal(written[0].quantity, 2)
})

test('账户杠杆暂缺时允许按传入倍数兜底换算快捷拟单', async (t) => {
  const { trades, written } = fixture(t)
  const d = await trades.sized(
    'futures_usds.newOrder',
    { symbol: 'BTCUSDT', type: 'LIMIT', price: 50000, side: 'BUY', timeInForce: 'GTC' },
    { unit: 'margin', value: '10', leverage: 5 },
  )
  assert.equal(d.args.quantity, 0.001)
  assert.deepEqual(written, [])
})
test('两类合约设置原生草稿一次复核即提交，回查确认后更新状态', async (t) => {
  const catalog = new NativeToolCatalog(
    JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8')),
  )
  const store = new Store(':memory:')
  t.after(() => store.close())
  for (const [venue, symbol] of [
    ['futures_usds', 'BTCUSDT'],
    ['futures_coin', 'BTCUSD_PERP'],
  ]) {
    let current = 5
    const writes: Dict[] = []
    const trades = new Trades(
      {
        catalog,
        account: 'fixture',
        writable: true,
        async read(name: string, args: Dict = {}) {
          catalog.prepare(name, args)
          const method = name.split('.')[1]
          if (method === 'getCurrentPositionMode') return { dualSidePosition: false }
          if (method === 'currentAllOpenOrders') return []
          if (method === 'symbolConfiguration' || method.startsWith('positionInformation'))
            return [
              { symbol, positionSide: 'BOTH', positionAmt: '0', leverage: current, marginType: 'cross' },
            ]
          if (method.startsWith('notional')) return [{ symbol, brackets: [{ initialLeverage: 75 }] }]
          throw Error(name)
        },
        async invoke(name: string, args: Dict) {
          assert.equal(name, venue + '.changeInitialLeverage')
          writes.push(args)
          current = args.leverage
          return { symbol, leverage: current }
        },
      },
      store,
    )
    trades.setExtra(false)
    const draft = trades.draft(venue + '.changeInitialLeverage', { symbol, leverage: 12 })
    draft.details = { change: { key: 'leverage', from: 5, to: 12, positions: {} } }
    const first = await trades.start(draft.id)
    assert.ok(first.review)
    assert.equal(writes.length, 0)
    current = 8
    const result = await trades.start(draft.id, first.review.nonce)
    assert.equal(result.draft.status, '设置已核实')
    assert.equal(writes.length, 1)
    assert.equal(current, 12)
  }
})

test('币本位未触发的保护单不占用，普通单、转限价和部分成交仍扣减', async (t) => {
  const { api, state, trades } = fixture(t)
  const symbol = 'BTCUSD_PERP',
    venue = 'futures_coin'
  state.qty = 10
  const o = { symbol, positionSide: 'BOTH', side: 'SELL', executedQty: '0', status: 'NEW' }
  const orders: Dict[] = [
    { ...o, type: 'STOP_MARKET', origQty: '0', closePosition: 'true' },
    { ...o, type: 'TAKE_PROFIT_MARKET', origQty: '0', closePosition: true },
    ...['STOP', 'TAKE_PROFIT', 'TRAILING_STOP_MARKET'].map((type) => ({ ...o, type, origQty: '10' })),
  ]
  const read = api.read
  api.read = async (n, a) => (n.endsWith('.currentAllOpenOrders') ? orders : read(n, a))
  assert.equal((await snapshot(api, venue, symbol)).closable.LONG, '10')
  const full = await trades.closeDraft({ venue, symbol, side: 'LONG' })
  assert.equal(full.args.quantity, 10)
  assert.ok((await trades.start(full.id)).review)
  orders.push(
    { ...o, type: 'LIMIT', origType: 'STOP', origQty: '3', clientOrderId: 'child' },
    { ...o, type: 'STOP', status: 'PARTIALLY_FILLED', origQty: '4', executedQty: '2' },
    { ...o, type: 'LIMIT', origQty: '2', executedQty: '1' },
  )
  assert.equal((await positions(api, venue, symbol)).closable.LONG, '4')
  assert.equal((await positions(api, venue, symbol, 'child')).closable.LONG, '7')
  const partial = await trades.closeDraft({ venue, symbol, side: 'LONG' })
  assert.equal(partial.args.quantity, 4)
  assert.ok((await trades.start(partial.id)).draft.details?.partialClose)
  orders.push({ ...o, type: 'LIMIT', origQty: '0' })
  assert.equal((await positions(api, venue, symbol)).closable.LONG, '4')
  state.hedge = true
  state.qty = -10
  orders.push({
    ...o,
    side: 'BUY',
    positionSide: 'SHORT',
    type: 'STOP_MARKET',
    closePosition: true,
    origQty: '0',
  })
  assert.equal((await positions(api, venue, symbol)).closable.SHORT, '10')
})

test('旧现货 OCO 买单直通复核，无前置余额拦截', async (t) => {
  const { api, trades, written } = fixture(t)
  const catalog = new NativeToolCatalog(
    JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8')),
  )
  api.catalog = catalog
  const args = { symbol: 'BTCUSDC', side: 'BUY', quantity: 1, price: 90, stopPrice: 110 }
  for (const extra of [{}, { stopLimitPrice: 112, stopLimitTimeInForce: 'GTC' }]) {
    const d = trades.draft('spot.orderOco', { ...args, ...extra })
    assert.ok((await trades.start(d.id)).review)
  }
  assert.equal(written.length, 0)
})

for (const method of ['Oco', 'Oto', 'Otoco'])
  test('杠杆 ' + method + ' 回查校验整组身份，主单状态不能解除待核实', async (t) => {
    const { api, trades, db } = fixture(t)
    api.catalog = new NativeToolCatalog(
      JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8')),
    )
    const name = 'margin.marginAccountNew' + method
    const schema = api.catalog.get(name).inputSchema
    const args = Object.fromEntries(schema.required.map((k: string) => [k, schema.properties[k].example]))
    args.isIsolated = method === 'Oto' ? 'TRUE' : 'FALSE'
    const d = trades.draft(name, args)
    let match = false,
      writes = 0
    const queries: Dict[] = []
    api.invoke = async () => {
      writes++
      throw Error('超时')
    }
    api.read = async (n, a = {}) => {
      api.catalog.prepare(n, a)
      queries.push({ n, a })
      if (n === 'margin.queryMarginAccountsOrder')
        return {
          orderId: 1,
          clientOrderId: d.args.workingClientOrderId,
          symbol: args.symbol,
          status: 'FILLED',
        }
      return {
        orderListId: 9,
        symbol: args.symbol,
        listClientOrderId: match ? d.args.listClientOrderId : 'wrong',
        listOrderStatus: 'EXECUTING',
        contingencyType: method.toUpperCase(),
      }
    }
    trades.setExtra(false)
    await trades.start(d.id)
    assert.equal(d.status, '结果未确认')
    assert.equal(trades.journal.stored(d.id)?.status, '结果未确认')
    assert.equal(queries[0].n, 'margin.queryMarginAccountsOco')
    assert.equal(queries[0].a.origClientOrderId, d.args.listClientOrderId)
    assert.equal(queries[0].a.symbol, args.isIsolated === 'TRUE' ? args.symbol : undefined)
    if (method !== 'Oco') {
      assert.ok(d.args.workingClientOrderId)
      assert.notEqual(d.args.workingClientOrderId, d.args.listClientOrderId)
      assert.equal(d.details?.workingStatus, 'FILLED')
    }
    match = true
    await trades.refresh(d.id)
    assert.equal(d.status, 'EXECUTING')
    assert.notEqual(trades.journal.stored(d.id)?.status, '结果未确认')
    await trades.refresh(d.id)
    assert.equal(queries.at(-1)!.a.orderListId, 9)
    assert.equal(writes, 1)
  })

for (const lag of [6000, 15000, 15001])
  test('智能平仓在追价截止后 ' + lag + ' 毫秒核实撤单', async (t) => {
    const { smart, state, written, launch } = fixture(t)
    let now = Date.now()
    t.mock.method(Date, 'now', () => now)
    state.onPlace = (row: Dict) => {
      if (row.type === 'LIMIT') now += 1000
      else {
        row.status = 'FILLED'
        row.executedQty = row.origQty
      }
    }
    state.onCancel = (row: Dict) => {
      now += lag
      row.executedQty = '0.4'
      state.qty = 0.6
    }
    await launch({ timeout: 1, marketFinish: true })
    await smart.drain()
    assert.equal(written[1].name, 'futures_usds.cancelOrder')
    assert.equal(written.length, lag > 15000 ? 2 : 3)
    if (lag <= 15000) {
      assert.equal(written[2].type, 'MARKET')
      assert.equal(written[2].quantity, 0.6)
    } else assert.match(smart.list()[0].error!, /未转为市价/)
  })

test('智能平仓会校验授权能覆盖本次任务和兜底', async (t) => {
  const { api, launch, written, smart } = fixture(t)
  const durations: number[] = []
  Object.assign(api, {
    ensureAuthorization: async (n = 0) => {
      durations.push(n)
    },
    canCover: () => false,
  })
  await assert.rejects(launch({ marketFinish: true, timeout: 40 }), /授权剩余/)
  assert.ok(durations.includes(55000))
  assert.equal(smart.list().length, 0)
  assert.equal(written.length, 0)
})

test('任务只锁自身子单，可撤其他条件单和同合约其他委托', async (t) => {
  const { api, smart, launch, trades } = fixture(t)
  api.catalog = new NativeToolCatalog(
    JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8')),
  )
  const id = await launch({ wait: 15 })
  await new Promise((r) => setImmediate(r))
  const live = smart.list()[0].live!
  const cancel = 'futures_usds.cancelOrder'
  const symbol = 'BTCUSDT'
  const manual = trades.draft('futures_usds.newOrder', { symbol, side: 'SELL', type: 'MARKET', quantity: 1 })
  assert.equal(smart.locked(manual), true)
  assert.equal(smart.locked({ ...manual, name: 'futures_usds.changeInitialLeverage', kind: 'write' }), true)
  assert.equal(smart.locked({ ...manual, args: { symbol: undefined } }), false)
  assert.equal(smart.locked({ ...manual, args: { ...manual.args, symbol: 'ETHUSDT' } }), false)
  for (const key of [{ orderId: Number(live.id) }, { origClientOrderId: live.clientId }]) {
    const d = trades.draft(cancel, { symbol, ...key })
    await assert.rejects(trades.start(d.id), /智能平仓/)
  }
  const original = api.read,
    invoke = api.invoke
  let calls = 0
  api.read = async (n, a = {}) =>
    n.endsWith('queryAlgoOrder')
      ? { ...a, symbol: 'ETHUSDT', algoStatus: calls ? 'CANCELED' : 'NEW' }
      : original(n, a)
  api.invoke = async (n, a) => {
    if (n.endsWith('cancelAlgoOrder')) {
      calls++
      return { ...a, algoStatus: 'CANCELED' }
    }
    return invoke(n, a)
  }
  const d = trades.draft('futures_usds.cancelAlgoOrder', { algoId: 1 })
  await trades.start(d.id)
  assert.equal(calls, 1)
  assert.equal(d.status, 'CANCELED')
  assert.equal(smart.locked(trades.draft(cancel, { symbol, orderId: 999 })), false)
  await smart.stop(id)
})
test('智能平仓进入提前失效窗口只尝试撤单和查终态，不再转市价', async (t) => {
  const { api, launch, smart, written, state } = fixture(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  state.onPlace = () => {
    now += 1000
    api.writable = false
  }
  const cleanup: string[] = []
  Object.assign(api, {
    cleanup: (name: string, args: Dict) => {
      cleanup.push(name)
      return name.endsWith('cancelOrder') ? api.invoke(name, args) : api.read(name, args)
    },
  })
  await launch({ timeout: 1, marketFinish: true })
  await smart.drain()
  assert.deepEqual(cleanup, ['futures_usds.cancelOrder', 'futures_usds.queryOrder'])
  assert.equal(written.length, 2)
  assert.ok(!smart.list()[0].live)
})
test('撤单后刷新规则耗时跨过 15 秒边界，提交前再次检查', async (t) => {
  const { api, launch, smart, written, state } = fixture(t)
  let now = Date.now(),
    canceled = false
  t.mock.method(Date, 'now', () => now)
  state.onPlace = () => {
    now += 1000
  }
  state.onCancel = () => {
    canceled = true
  }
  const original = api.read
  api.read = async (name, args) => {
    if (canceled && name.endsWith('.positionInformationV3')) now += 15001
    return original(name, args)
  }
  await launch({ timeout: 1, marketFinish: true })
  await smart.drain()
  assert.equal(written.length, 2)
  assert.match(smart.list()[0].error!, /未转为市价/)
})

test('金额订单按实时价重算，百分比按最新余额，均不二次弹出复核', async (t) => {
  const { trades, state, written } = fixture(t)
  const a = { symbol: 'BTCUSDC', type: 'MARKET', side: 'BUY' }
  const percent = await trades.sized('spot.newOrder', a, { unit: 'percent', value: '50' })
  const review = await trades.start(percent.id)
  state.free = 40
  state.ask = 50000
  const done = await trades.start(percent.id, review.review!.nonce)
  assert.equal(done.review, undefined)
  assert.equal(Number(written[0].quoteOrderQty), 20)
  const sell = await trades.sized('spot.newOrder', { ...a, side: 'SELL' }, { unit: 'quote', value: '100' })
  const r = await trades.start(sell.id)
  state.ask = 40001
  await trades.start(sell.id, r.review!.nonce)
  assert.equal(Number(written[1].quantity), 0.0025)
})
test('预览后实际倍数或模式变化在原草稿上只复核一次，保留金额并显示重算量', async (t) => {
  const { api, trades, state, written } = fixture(t)
  const read = api.read
  state.lev = 5
  state.mode = 'CROSSED'
  api.read = async (name, a) =>
    name.endsWith('.symbolConfiguration')
      ? [{ symbol: 'BTCUSDT', leverage: state.lev, marginType: state.mode }]
      : read(name, a)
  const args = { symbol: 'BTCUSDT', side: 'BUY', type: 'MARKET', positionSide: 'BOTH' }
  const d = await trades.sized('futures_usds.newOrder', args, {
    unit: 'margin',
    value: '10',
    leverage: 5,
    marginType: state.mode,
  })
  const before = await trades.start(d.id)
  const qty = d.args.quantity
  state.lev = 10
  state.mode = 'ISOLATED'
  const again = await trades.start(d.id, before.review!.nonce)
  assert.ok(again.review)
  assert.deepEqual(d.details?.previousConfig, { leverage: 5, marginType: 'CROSSED' })
  assert.ok(+d.args.quantity > +qty)
  assert.equal(d.sizing?.value, '10')
  assert.equal(written.length, 0)
  state.ask = 50000
  const done = await trades.start(d.id, again.review.nonce)
  assert.equal(done.draft.status, 'NEW')
  assert.equal(+written[0].quantity, 0.002)
  trades.setExtra(false)
  const manual = trades.draft('futures_usds.newOrder', { ...args, quantity: 0.001 })
  await trades.start(manual.id)
  assert.equal(written.length, 2)
})
test('缺步长、缺参考价、手填越界都原值直发，旧草稿保留并可丢弃', async (t) => {
  const { trades, written } = fixture(t)
  const d = trades.draft('spot.newOrder', { ...order, price: 48500.123, quantity: 0.000001 })
  d.created -= 48 * 3600000
  const old = trades.draft('spot.newOrder', order)
  old.created = d.created
  const review = await trades.start(d.id)
  await trades.start(d.id, review.review!.nonce)
  assert.equal(written[0].price, 48500.123)
  assert.equal(written[0].quantity, 0.000001)
  assert.equal(trades.discard(old.id).status, '已放弃')
})
test('只减仓超量不改量，快捷全平只平剩余，现有挂单保留', async (t) => {
  const { api, trades, written } = fixture(t)
  const read = api.read
  api.read = async (name, a) =>
    name.endsWith('.currentAllOpenOrders')
      ? [{ symbol: 'BTCUSDT', side: 'SELL', origQty: '0.4', executedQty: '0' }]
      : read(name, a)
  const q = await trades.closeDraft({ venue: 'futures_usds', symbol: 'BTCUSDT', side: 'LONG' })
  const review = await trades.start(q.id)
  assert.equal(q.details?.partialClose, true)
  await trades.start(q.id, review.review!.nonce)
  const d = trades.draft('futures_usds.newOrder', {
    symbol: 'BTCUSDT',
    type: 'MARKET',
    quantity: 1.5,
    ...exitParams('LONG', false),
  })
  const a = await trades.start(d.id)
  await trades.start(d.id, a.review!.nonce)
  assert.deepEqual(
    written.map((x) => [+x.quantity, x.reduceOnly]),
    [
      [0.6, 'true'],
      [1.5, 'true'],
    ],
  )
})
test('单笔撤单不前置查单，回执明确直接展示', async (t) => {
  const { api, trades, written } = fixture(t)
  trades.setExtra(false)
  const d = trades.draft('spot.newOrder', order)
  await trades.start(d.id)
  let count = 0
  api.read = async () => {
    count++
    throw Error('无需查单')
  }
  const c = trades.draft('spot.deleteOrder', { symbol: order.symbol, orderId: 1 })
  assert.equal((await trades.start(c.id)).draft.status, 'CANCELED')
  assert.equal(count, 0)
  assert.equal(written.length, 2)
})
test('启动智能平仓遇到无效盘口，刷新一次再生成', async (t) => {
  const { api, trades } = fixture(t)
  const read = api.read
  let count = 0
  api.read = async (name, a) => {
    if (name.endsWith('.symbolOrderBookTicker') && ++count === 1)
      return { symbol: 'BTCUSDT', askPrice: 0, bidPrice: 0 }
    return read(name, a)
  }
  await trades.closeDraft({
    venue: 'futures_usds',
    symbol: 'BTCUSDT',
    side: 'LONG',
    quantity: '1',
    options: smartDefaults,
  })
  assert.equal(count, 2)
})

test('手填原量直通提交，不因持仓变化二次弹框复核', async (t) => {
  const { trades, state, written } = fixture(t)
  const d = trades.draft('futures_usds.newOrder', {
    symbol: 'BTCUSDT',
    side: 'SELL',
    quantity: 1.123456,
    positionSide: 'BOTH',
    type: 'MARKET',
  })
  const r = await trades.start(d.id)
  assert.ok(r.review)
  state.qty += 1
  const result = await trades.start(d.id, r.review!.nonce)
  assert.equal(result.draft.status, 'NEW')
  assert.equal(written.at(-1)?.quantity, 1.123456)
})

test('目录定义或说明更新后仍保留草稿参数正常提交', async (t) => {
  const { trades, api, written } = fixture(t)
  const name = 'spot.newOrder'
  const d = trades.draft(name, order)
  const next = tools.map((t) =>
    t.name === name
      ? {
          ...t,
          inputSchema: {
            ...t.inputSchema,
            properties: { ...t.inputSchema.properties, tag: { type: 'string' } },
          },
        }
      : t,
  )
  api.catalog = new NativeToolCatalog(next)
  const r = await trades.start(d.id)
  assert.ok(r.review)
  assert.equal(written.length, 0)
  assert.equal(d.args.price, order.price)
  api.catalog = new NativeToolCatalog(next.map((t) => ({ ...t, description: '说明更新' })))
  await trades.start(d.id, r.review.nonce)
  assert.equal(written.length, 1)
})

test('未知工具按写入逐次确认，未确认结果不重发、不阻塞其他草稿', async (t) => {
  const { api, trades } = fixture(t)
  const name = 'demo.update'
  api.catalog = new NativeToolCatalog([{ name, inputSchema: { type: 'object' } }])
  let sent = 0
  api.invoke = async () => {
    sent++
    throw Error('请求超时')
  }
  for (let i = 1; i <= 2; i++) {
    const d = trades.draft(name, { value: 3 })
    const r = await trades.start(d.id)
    assert.ok(r.review)
    const result = await trades.start(d.id, r.review.nonce)
    assert.equal(result.draft.status, '结果未确认')
    assert.equal(sent, i)
  }
})
