import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Trades } from '../src/host/trade'
import { NativeToolCatalog, ExchangeError } from '../src/host/catalog'
import { Store } from '../src/host/store'
import type { Dict } from '../src/shared/model'
import type { Gateway } from '../src/host/rules'

const tools = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))
function setup(t: TestContext, coin = false) {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const symbol = coin ? 'BTCUSD_PERP' : 'BTCUSDT'
  const venue: 'futures_coin' | 'futures_usds' = coin ? 'futures_coin' : 'futures_usds'
  const name = venue + '.changeInitialLeverage'
  const catalog = new NativeToolCatalog(tools)
  const state: Dict = { current: 5, writes: 0, qty: 0 }
  const api: Gateway = {
    account: 'local',
    writable: true,
    catalog,
    async read(n, a = {}, timeout) {
      catalog.prepare(n, a)
      const m = n.split('.')[1]
      if (m === 'getCurrentPositionMode') return { dualSidePosition: false }
      if (m === 'currentAllOpenOrders') return []
      if (m.startsWith('notional'))
        return [{ symbol, brackets: [{ initialLeverage: 50, notionalCap: 10000 }] }]
      if (m.startsWith('positionInformation') || m === 'symbolConfiguration') {
        if (state.broken) throw Error('配置查询失败')
        return [
          {
            symbol,
            positionSide: 'BOTH',
            positionAmt: String(state.qty),
            entryPrice: '123',
            markPrice: '125',
            leverage: state.current,
            marginType: 'cross',
          },
        ]
      }
      throw Error('非预期查询 ' + n)
    },
    async invoke(n, a, binding) {
      state.last = { n, a, binding }
      state.writes++
      if (state.reject) throw new ExchangeError('-1102', '无效参数', true)
      if (state.take) state.current = a.leverage
      if (state.unknown) {
        state.broken = state.unknown === 'offline'
        throw Error('回执丢失 access_token=REDACTME')
      }
      return { symbol, leverage: a.leverage }
    },
  }
  const trades = new Trades(api, db)
  const input = {
    account: 'local',
    leverage: 10,
    preview: { from: 5, hedge: false, held: {} },
  }
  const adjust = (overrides: Dict = {}) => trades.adjustLeverage(venue, symbol, { ...input, ...overrides })
  return { api, db, trades, state, symbol, name, venue, adjust }
}
for (const coin of [false, true]) {
  test((coin ? '币' : 'U') + '本位选择器一次确认，未确认不锁定，回执迟到按查询值处理', async (t) => {
    const { trades, state, adjust, name, symbol, db } = setup(t, coin)
    const d = await adjust()
    assert.equal(d.status, '修改失败（未确认）')
    assert.equal(d.details?.observed, 5)
    assert.equal(state.writes, 1)
    assert.equal(state.last.n, name)
    assert.deepEqual(state.last.a, { symbol, leverage: 10 })
    assert.equal(state.last.binding.timeoutMs, undefined)
    assert.equal(db.get('pending:' + (coin ? 'cm' : 'um') + ':' + symbol, null), null)
    state.take = true
    state.unknown = 'late'
    const ok = await adjust()
    assert.equal(ok.status, '设置已核实')
    assert.match(ok.details?.submitError, /回执丢失/)
    assert.equal(state.writes, 2)
  })
}
test('读写同时失败时保留两次脱敏错误，无需解锁即可再次主动调整', async (t) => {
  const { adjust, trades, state } = setup(t)
  state.unknown = 'offline'
  const d = await adjust()
  assert.match(d.error!, /回执丢失.*配置查询失败/)
  assert.doesNotMatch(JSON.stringify(trades.journal.stored(d.id)), /REDACTME/)
  assert.equal(state.writes, 1)
  state.broken = false
  state.reject = true
  assert.equal((await adjust()).status, '已拒绝')
  assert.equal(state.writes, 2)
})
test('直通调整仅校验授权、整数倍数与并发去重，不前置拦截档位或持仓变动，原生草稿仍走复核', async (t) => {
  const { trades, adjust, state, venue, symbol, name } = setup(t)
  await assert.rejects(adjust({ account: 'changed' }), /授权/)
  await assert.rejects(adjust({ leverage: 0 }), /杠杆倍数/)
  state.take = true
  const high = await adjust({ leverage: 51 })
  assert.equal(high.status, '设置已核实')
  assert.equal(state.writes, 1)
  state.take = false
  assert.ok((await trades.start(trades.draft(name, { symbol, leverage: 10 }).id)).review)
  assert.ok(
    (await trades.start(trades.draft(venue + '.changeMarginType', { symbol, marginType: 'ISOLATED' }).id))
      .review,
  )
  assert.equal(state.writes, 1)
  const first = adjust()
  await assert.rejects(adjust(), /正在提交/)
  await first
  assert.equal(state.writes, 2)
})
test('历史锁在重启和切换授权后不拦新操作，原记录保留', async (t) => {
  const { trades, api, state, name, symbol, db, venue } = setup(t)
  const old = trades.draft(name, { symbol, leverage: 10 })
  old.status = '待核实'
  trades.journal.persist(old, '回执异常')
  db.set('pending:um:' + symbol, old.id)
  const next = new Trades(api, db)
  for (const account of ['B', 'local']) {
    api.account = account
    const item = await next.adjustLeverage(venue, symbol, {
      account,
      leverage: 10,
      preview: { from: 5, hedge: false, held: {} },
    })
    assert.equal(item.status, '修改失败（未确认）')
  }
  assert.equal(next.journal.stored(old.id)?.status, '待核实')
  assert.equal(state.writes, 2)
})
test('保证金模式一次确认，不确定时不重发，允许后续回查', async (t) => {
  const { trades, api, state, venue, symbol } = setup(t)
  const d = await trades.adjustMargin(venue, symbol, {
    account: api.account,
    marginType: 'ISOLATED',
    preview: { from: 'CROSSED', hedge: false, held: {} },
  })
  assert.equal(d.status, '修改失败（未确认）')
  api.read = async () => [{ symbol, marginType: 'isolated', leverage: 5 }]
  assert.equal((await trades.refresh(d.id)).status, '设置已核实')
  assert.equal(state.writes, 1)
})
