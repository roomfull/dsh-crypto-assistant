import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { RiskGuard } from '../src/host/riskGuard'
import { PaperUmGateway } from '../src/host/paperUm'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { HookEngine } from '../src/host/hooks'
import { hookLifetime, hookSummary } from '../src/client/hookSummary'

test('Hook 面板隔离账户和环境，历史上限不挤掉旧监控，按结束时间选最近 30 条', (t) => {
  const store = new Store(':memory:')
  const feeds = new Feeds(store, async () => [])
  const risk = new RiskGuard(store)
  const mirror = new WorkspaceMirror(store, () => '')
  const paper = new PaperUmGateway(store, feeds)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const engine = new HookEngine(store, feeds, risk, plans, mirror, () => paper)
  t.after(() => {
    engine.shutdown()
    feeds.stop()
    store.close()
  })
  const insert = store.db.prepare(`INSERT INTO quant_hooks
    (id,env,account_key,session_id,symbol,interval,kind,priority,on_bar_close,once,cooldown_sec,prompt,spec,status,created_at,updated_at)
    VALUES (?,?,?,'mock','ETHUSDT','1m','dsl','SIGNAL',1,1,60,'test','{}',?,?,?)`)
  const list = () => engine.panelHooks('paper', 'A')
  assert.deepEqual(list(), { hooks: [], hookHistoryCount: 0 })
  insert.run('running', 'paper', 'A', 'active', 1, 1)
  insert.run('paused', 'paper', 'A', 'paused', 2, 2)
  insert.run('removed', 'paper', 'A', 'removed', 3, 99)
  insert.run('recent', 'paper', 'A', 'triggered', 1, 1000)
  for (let i = 1; i <= 50; i++) {
    insert.run('h' + i, 'paper', 'A', i % 2 ? 'triggered' : 'expired', i + 5, i + 5)
  }
  for (const [env, account] of [
    ['live', 'A'],
    ['paper', 'B'],
  ]) {
    for (const status of ['active', 'paused', 'triggered', 'expired'])
      insert.run(env + status, env, account, status, 1001, 1001)
  }
  const view = list()
  assert.equal(view.hookHistoryCount, 51)
  assert.equal(view.hooks.length, 32)
  assert.deepEqual(
    view.hooks.slice(0, 4).map((h) => h.id),
    ['paused', 'running', 'recent', 'h50'],
  )
  assert.equal(view.hooks.at(-1)?.id, 'h22')
  assert.equal(engine.panelHooks('live', 'A').hookHistoryCount, 2)
  assert.equal(engine.listHooks({ env: 'paper', accountKey: 'A' }).length, 53)
  store.db.exec("UPDATE quant_hooks SET status='expired', updated_at=2000 WHERE id='running'")
  assert.equal(list().hookHistoryCount, 52)
  assert.equal(list().hooks[1].id, 'running')
  assert.ok(!list().hooks.some((h) => h.status === 'active'))
})

test('用实际价格类型、比较符和周期翻译监控条件', () => {
  const price = (spec: Record<string, unknown>) =>
    hookSummary({ kind: 'price', spec, interval: '1m', onBarClose: false })
  assert.equal(
    price({ rule: 'leave_zone', min: 1394.2, max: 1402.73 }).detail,
    '标记价低于 1,394.2 或高于 1,402.73',
  )
  assert.equal(price({ rule: 'cross_above', price: 44780, useLastPrice: true }).detail, '最新价向上突破 44,780')
  assert.equal(price({ rule: 'below', threshold: 0.00000125 }).detail, '标记价不高于 0.00000125')
  assert.equal(price({ rule: 'unknown' }).title, '自定义组合条件')
  const order = hookSummary({
    kind: 'order',
    spec: { events: ['filled', 'partially_filled'] },
    interval: '5m',
    onBarClose: false,
  })
  assert.equal(order.detail, '全部成交、部分成交')
})

test('只把精确匹配的收盘时钟和动能翻向显示为快捷条件', () => {
  const dsl = (spec: Record<string, unknown>, onBarClose = true) =>
    hookSummary({ kind: 'dsl', spec, interval: '5m', onBarClose })
  const clock = { left: 'close', op: 'gt', right: 0 }
  assert.equal(dsl(clock).detail, '每 5 分钟收盘检查')
  assert.notEqual(dsl(clock, false).title, '全局行情复查')
  assert.equal(dsl({ expr: { field: 'close', op: 'lt', value: 44780 } }).detail, '5 分钟收盘价低于 44,780')
  const flip = {
    side: 'both',
    all: [{ key: 'macd' }],
    sequence: [
      { key: 'macd', opposite: true, within: 1 },
      { key: 'macd', within: 1 },
    ],
  }
  assert.equal(dsl(flip).title, 'MACD 动能翻向')
  for (const rule of [
    { key: 'macd' },
    { ...flip, all: [{ key: 'macd' }, { key: 'ma' }] },
    { ...flip, sequence: flip.sequence.slice(1) },
    { ...clock, within: 4 },
    { any: [clock] },
    { ...clock, left: { field: 'close', offset: 1 } },
  ])
    assert.equal(dsl(rule).title, '自定义组合条件')
})

test('按面板刷新时间计算有效期，终态不再倒计时', () => {
  assert.equal(hookLifetime({ expiresAt: 1001, status: 'active' }, 1000), '剩余 1 秒')
  assert.equal(hookLifetime({ expiresAt: 1000, status: 'active' }, 1000), '有效期已过')
  assert.equal(hookLifetime({ expiresAt: 481000, status: 'active' }, 1000), '剩余 8 分钟')
  assert.equal(hookLifetime({ expiresAt: null, status: 'paused' }, 1000), '长期有效')
  for (const status of ['expired', 'triggered'] as const)
    assert.equal(hookLifetime({ expiresAt: 20000, status }, 1000), '')
})
