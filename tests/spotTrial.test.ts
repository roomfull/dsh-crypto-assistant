import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Store } from '../src/host/store'
import { NativeToolCatalog, ExchangeError } from '../src/host/catalog'
import { SpotTrial } from './legacy/spotTrial'
import type { Gateway } from '../src/host/rules'
import type { Dict } from '../src/shared/model'
const tools = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))
const symbol = 'BTCUSDC'
function fixture(t: TestContext, opts: Dict = {}) {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const writes: Dict[] = []
  let order: Dict = {}
  const api: Gateway = {
    account: 'fixture',
    writable: true,
    canCover: () => !opts.expired,
    catalog: new NativeToolCatalog(tools),
    async read(n, a = {}) {
      switch (n) {
        case 'spot.exchangeInfo':
          return {
            symbols: [
              {
                symbol,
                baseAsset: 'BTC',
                quoteAsset: 'USDC',
                status: 'TRADING',
                orderTypes: ['LIMIT_MAKER'],
                filters: [
                  { filterType: 'LOT_SIZE', minQty: '0.00001', maxQty: '100', stepSize: '0.00001' },
                  { filterType: 'PRICE_FILTER', tickSize: '0.01', minPrice: '0.01', maxPrice: '1000000' },
                  { filterType: 'NOTIONAL', minNotional: opts.min ?? '5' },
                  {
                    filterType: 'PERCENT_PRICE_BY_SIDE',
                    bidMultiplierDown: '0.5',
                    bidMultiplierUp: '1.2',
                    avgPriceMins: 5,
                  },
                ],
              },
            ],
          }
        case 'spot.referencePrice':
          return {
            symbol,
            referencePrice: opts.ref ?? '48003.5466246',
            timestamp: Date.now() - (opts.age || 0),
          }
        case 'spot.tickerBookTicker':
          return { symbol, bidPrice: '48000', askPrice: '48001' }
        case 'spot.getAccount':
          return { canTrade: true, balances: [{ asset: 'USDC', free: opts.free ?? '10' }] }
        case 'spot.getOpenOrders':
          return opts.open || (writes.length ? (opts.after ?? []) : [])
        case 'spot.getOrder':
          assert.equal(a.orderId, 42)
          return {
            ...order,
            orderId: opts.wrong ? 99 : 42,
            status: opts.status ?? 'CANCELED',
            executedQty: opts.executed ?? '0',
          }
        default:
          throw Error(n)
      }
    },
    async invoke(n, a, b) {
      assert.equal(b?.account, 'fixture')
      api.catalog.prepare(n, a)
      writes.push({ n, ...a })
      if (n === 'spot.newOrder') {
        order = {
          ...a,
          orderId: 42,
          clientOrderId: a.newClientOrderId,
          origQty: a.quantity,
          status: opts.terminal ?? 'NEW',
        }
        if (opts.reject) throw new ExchangeError('-1013', '拒绝', true)
        if (opts.lost) throw Error('lost')
        return order
      }
      assert.equal(n, 'spot.deleteOrder')
      assert.equal(a.origClientOrderId, order.clientOrderId)
      if (opts.cancelLost) throw Error('lost')
      return { symbol, orderId: 42, origClientOrderId: a.origClientOrderId }
    },
  }
  const create = () => new SpotTrial(api, db, () => !!opts.blocked)
  const trial = create()
  async function review() {
    const id = (await trial.preview()).pending!.id
    return { id, nonce: trial.review(id).nonce }
  }
  async function run() {
    const { id, nonce } = await review()
    return trial.approve(id, nonce)
  }
  return { api, create, writes, trial, run, review, opts }
}
test('固定挂撤仅本人一次批准。按最新买价向上取整，撤单紧随委托，重启不补发', async (t) => {
  const { create, trial, writes, review, opts } = fixture(t, { ref: '48000' })
  const { id, nonce } = await review()
  assert.equal(writes.length, 0)
  assert.throws(() => trial.approve(id, 'fake'))
  opts.ref = '48003.5466246'
  const done = trial.approve(id, nonce)
  assert.throws(() => trial.approve(id, nonce))
  const r = await done
  assert.equal(r.state, '通过')
  assert.deepEqual([r.price, r.quantity, r.amount], ['24001.78', '0.00021', '5.0403738'])
  assert.deepEqual(
    writes.map((w) => w.n),
    ['spot.newOrder', 'spot.deleteOrder'],
  )
  assert.equal(writes[0].symbol, symbol)
  assert.equal(writes[0].type, 'LIMIT_MAKER')
  assert.equal(writes[0].side, 'BUY')
  assert.equal(writes[1].origClientOrderId, writes[0].newClientOrderId)
  assert.equal(writes[1].orderId, 42)
  assert.equal(trial.view().receipt?.cid, undefined)
  assert.equal(create().view(true).receipt?.cid, r.cid)
  await assert.rejects(create().preview(), /禁止重发/)
})
test('放弃、改授权、规则变化、余额不足、已有挂单、过期、并发验收均不发送', async (t) => {
  const { trial, writes, review, api, opts } = fixture(t)
  const { id, nonce } = await review()
  trial.discard(id)
  assert.throws(() => trial.approve(id, nonce))
  for (const pair of [
    { open: [{}] },
    { free: '4' },
    { age: 60000 },
    { expired: true },
    { blocked: true },
    { ref: '99000' },
  ]) {
    const next = await review()
    Object.assign(opts, pair)
    await assert.rejects(trial.approve(next.id, next.nonce))
    for (const k of Object.keys(pair)) delete opts[k]
  }
  const a = await review()
  api.account = 'other'
  await assert.rejects(trial.approve(a.id, a.nonce))
  api.account = 'fixture'
  const b = await review()
  api.catalog.get('spot.deleteOrder').internal = true
  await assert.rejects(trial.approve(b.id, b.nonce))
  assert.equal(writes.length, 0)
})
test('委托回执丢失，仅按自生成编号撤单。撤单回执丢失时须查到终态', async (t) => {
  for (const opts of [{ lost: true }, { cancelLost: true }]) {
    const { run, writes } = fixture(t, opts)
    const r = await run()
    assert.equal(r.state, '通过')
    assert.equal(r.warning, undefined)
    assert.equal(writes.length, 2)
    if (opts.lost) assert.equal(writes[1].orderId, undefined)
  }
})
test('明确拒绝、成交、部分成交不算通过，不自动卖出', async (t) => {
  for (const [opts, state, count] of [
    [{ reject: true }, '下单已拒绝', 1],
    [{ terminal: 'FILLED', status: 'FILLED', executed: '0.00021' }, '存在成交', 1],
    [{ executed: '0.00001' }, '存在成交', 2],
  ] as const) {
    const { run, writes } = fixture(t, opts)
    assert.equal((await run()).state, state)
    assert.equal(writes.length, count)
  }
})
test('回查编号不符、残单、明细损坏都待核实。恢复回查不写入', async (t) => {
  const { run, trial, opts, writes } = fixture(t, { wrong: true })
  assert.equal((await run()).state, '待核实')
  opts.wrong = false
  for (const after of [[{ symbol, orderId: 42 }], [{}]]) {
    opts.after = after
    assert.equal((await trial.recheck()).state, '待核实')
  }
  opts.after = []
  assert.equal((await trial.recheck()).state, '通过')
  assert.equal(writes.length, 2)
})
