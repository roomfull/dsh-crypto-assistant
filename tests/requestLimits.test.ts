import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buildSync } from 'esbuild'
import { Store } from '../src/host/store'
import { BinanceMcp } from '../src/host/mcp'
import { NativeToolCatalog } from '../src/host/catalog'
import { RiskGuard } from '../src/host/riskGuard'
import { LiveUmGateway } from '../src/host/autoGateway'
import { Feeds, spotBase } from '../src/market/feeds'
import { History, initialSettings, source } from '../src/research/history'
import { detectLimit, requestLimits, RequestLimits } from '../src/shared/requestLimits'
import { HookEngine } from '../src/host/hooks'
import { TradePlanManager } from '../src/host/tradePlan'
import { SmartCloseEngine } from '../src/host/smart'
import { Assistant } from '../src/host/assistant'

const catalog = new NativeToolCatalog(
  JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8')),
)
const fapi = 'https://fapi.binance.com/fapi/v1/'
const root = spotBase + '/api/v3/'
const now = Date.UTC(2026, 11, 17)
function home(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'offline-327-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
function db(t: TestContext) {
  const store = new Store(':memory:')
  t.after(() => store.close())
  store.failure = () => {}
  return store
}
function mockMcp(t: TestContext, store: Store, callTool: Function) {
  const client = new BinanceMcp({ get: async () => undefined, save: async () => {}, erase: async () => {} })
  Object.assign(client, {
    catalog,
    account: 'mock',
    grant: {
      access_token: 'fake',
      refresh_token: 'fake',
      client_id: 'mock',
      until: Date.now() + 3600000,
      account: 'mock',
    },
    conn: { callTool, close: async () => {} },
  })
  client.useLimits(requestLimits(store))
  t.after(() => client.stop())
  return client
}
test('429 / 418 从收到响应时开始等，较短提示不会覆盖长封禁，重启后继续限制同市场', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const path = join(home(t), 'test.sqlite')
  const store = new Store(path)
  let packets = 0
  const client = mockMcp(t, store, async () => {
    packets++
    t.mock.timers.tick(46000)
    throw Object.assign(Error('transport'), { status: 429, headers: new Headers({ 'retry-after': '120' }) })
  })
  await assert.rejects(client.read('spot.getAccount', {}))
  assert.equal(client.rateLimitedUntil, now + 166000)
  await assert.rejects(client.read('spot.getAccount', {}), /冷却/)
  assert.equal(packets, 1)
  assert.equal(client.isRateLimited(Date.now(), 'um'), false)
  const limit = requestLimits(store)
  limit.block('mcp:spot', { until: now + 50000, status: 429 })
  const until = now + 600000
  const fail = mockMcp(t, store, async () => {
    throw Object.assign(Error('IP banned until ' + until), { status: 418 })
  })
  await assert.rejects(fail.read('futures_usds.futuresAccountBalanceV3'))
  assert.equal(fail.rateLimitedUntil, until + 2000)
  store.close()
  const restored = new Store(path)
  t.after(() => restored.close())
  const other = mockMcp(t, restored, async () => {
    packets++
    return { content: [] }
  })
  await assert.rejects(other.read('spot.getAccount'), /冷却/)
  await assert.rejects(other.read('futures_usds.futuresAccountBalanceV3'), /冷却/)
  assert.equal(packets, 1)
  t.mock.timers.tick(120001)
  await other.read('spot.getAccount')
  assert.equal(packets, 2)
  assert.equal(other.isRateLimited(Date.now(), 'um'), true)
})
test('HTTP 状态、嵌套业务码、绝对时间及普通网络故障分类', () => {
  assert.equal(detectLimit({ rawError: '{"error":{"code":-1003}}' }, 45000, now)?.until, now + 45000)
  assert.equal(detectLimit({ rawError: '{"statusCode":418}' }, 45000, now)?.until, now + 300000)
  assert.equal(
    detectLimit({ status: 429, headers: { 'Retry-After': new Date(now + 70000).toUTCString() } }, 60000, now)
      ?.until,
    now + 70000,
  )
  for (const e of [Error('TLS reset'), Error('CloudFront HTTP 502'), Error('timeout')])
    assert.equal(detectLimit(e), undefined)
})
test('主站 TLS 失败可切换，镜像 429 后停止，前后台和研究共享冷却，统计不记录参数', async (t) => {
  const store = db(t),
    limits = requestLimits(store)
  let sends = 0
  t.mock.method(globalThis, 'fetch', async () => {
    if (++sends === 1) throw Error('TLS reset')
    return new Response('{"code":-1003}', { status: 429, headers: { 'retry-after': '60' } })
  })
  const feed = new Feeds(store)
  await assert.rejects(feed.get(root + 'ticker/price?symbol=HIDDEN'))
  await assert.rejects(feed.get(root + 'depth', 0, true))
  await assert.rejects(feed.get('https://api3.binance.com/api/v3/depth'))
  const h = new History(initialSettings(home(t)), [], undefined, fetch, limits)
  try {
    await assert.rejects(h.pairs('spot', 'all'))
  } finally {
    h.close()
  }
  assert.equal(sends, 2)
  const log = limits.flush()!
  assert.equal(log.market, 2)
  assert.equal(log.blocked, 3)
  assert.equal(log.http429, 1)
  assert.equal(log['binance-1003'], 1)
  assert.doesNotMatch(JSON.stringify(log), /HIDDEN/)
  assert.equal(limits.flush(), undefined)
})
test('慢请求超 TTL 合并，旧请求失败不清除新结果，缓存从成功响应开始', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const store = db(t),
    pending: Array<{ resolve: Function; reject: Function }> = []
  const feed = new Feeds(
    store,
    async () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  )
  const url = fapi + 'ticker/price'
  const a = feed.get(url, 3000)
  t.mock.timers.tick(10000)
  const b = feed.get(url, 3000)
  assert.equal(pending.length, 1)
  feed.evictCache(url)
  const c = feed.get(url, 3000)
  pending[0].reject(Error('TLS reset'))
  await Promise.all([assert.rejects(a), assert.rejects(b)])
  t.mock.timers.tick(10000)
  pending[1].resolve(42)
  assert.equal(await c, 42)
  assert.equal(await feed.get(url), 42)
  assert.equal(pending.length, 2)
  const log = requestLimits(store).flush()!
  assert.equal(log.merged, 1)
  assert.equal(log.hit, 1)
})
test('短周期 101 个交易对走小分页，合并 fundingInfo 的 500 次和长分页 100 次分别滚动限流', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const limits = new RequestLimits()
  const sent: string[] = []
  const h = new History(
    initialSettings(home(t)),
    [],
    async () => {},
    async (url) => {
      sent.push(String(url))
      return Response.json([])
    },
    limits,
  )
  try {
    for (let i = 0; i < 101; i++)
      await h.ensure(
        source({ market: 'um', kind: 'fundingRate', symbol: 'TEST' + i + 'USDC' }),
        now - 86400000,
        now,
      )
  } finally {
    h.close()
  }
  assert.equal(sent.length, 101)
  assert.ok(sent.every((url) => Number(new URL(url).searchParams.get('limit')) <= 200))
  for (let i = 0; i < 399; i++) limits.before(fapi + 'fundingInfo')
  assert.throws(() => limits.before(fapi + 'fundingRate?limit=200'))
  for (let i = 0; i < 100; i++) limits.before(fapi + 'fundingRate?limit=500')
  assert.throws(() => limits.before(fapi + 'fundingRate?limit=201'))
  t.mock.timers.tick(299999)
  assert.throws(() => limits.before(fapi + 'fundingInfo'))
  t.mock.timers.tick(1)
  limits.before(fapi + 'fundingInfo')
  limits.before(fapi + 'fundingRate?limit=500')
})
function fixture(t: TestContext, delay = 0) {
  const store = db(t),
    risk = new RiskGuard(store),
    feed = new Feeds(store, async () => [])
  store.bindUID('mock', '123456')
  risk.updateFromPanel({ mode: 'live', symbolWhitelist: ['SOLUSDC'] }, { connected: true, uid: '123456' })
  const calls: Array<[string, number]> = []
  const api: any = {
    account: 'mock',
    writable: true,
    ready: true,
    catalog,
    async read(name: string, _args: any, ms: number) {
      calls.push([name, ms])
      if (delay)
        await new Promise<void>((resolve, reject) =>
          setTimeout(() => (delay > ms ? reject(Error('timeout')) : resolve()), Math.min(ms, delay)),
        )
      if (name.endsWith('getCurrentPositionMode')) return { dualSidePosition: false }
      if (name.endsWith('getCurrentMultiAssetsMode')) return { multiAssetsMargin: false }
      if (name.endsWith('futuresAccountBalanceV3'))
        return [{ asset: 'USDC', balance: '100', availableBalance: '100' }]
      if (name.endsWith('positionInformationV3'))
        return [
          { symbol: 'SOLUSDC', positionAmt: '1', positionSide: 'BOTH', markPrice: '55', entryPrice: '55' },
        ]
      return []
    },
  }
  const live = new LiveUmGateway(api, store, feed, risk)
  return { live, api, calls, store, feed, risk }
}
for (const ms of [3000, 6500, 9000, 11900, 12500]) {
  test('普通六项读取并发且无重试，响应耗时 ' + ms + 'ms', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
    const { live, calls } = fixture(t, ms)
    const read = () => live.getAccountSnapshot(undefined, { includeDailyPnl: false })
    const p = Promise.all([read(), read()])
    assert.equal(calls.length, 6)
    assert.ok(calls.every(([, limit]) => limit === 12000))
    t.mock.timers.tick(Math.min(ms, 12000))
    if (ms > 12000) await assert.rejects(p, /timeout/)
    else assert.equal((await p)[0].positions[0].symbol, 'SOLUSDC')
    assert.equal(calls.length, 6)
  })
}
test('普通查询已在途，紧急读取只等 6 秒，普通结果仍有效，紧急订单回查不延长', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const { live, calls } = fixture(t, 11000)
  const slow = live.getAccountSnapshot(undefined, { includeDailyPnl: false })
  const urgent = live.getAccountSnapshot(undefined, { includeDailyPnl: false, urgent: true })
  const check = assert.rejects(urgent, /超时/)
  t.mock.timers.tick(6000)
  await check
  assert.equal(calls.length, 6)
  t.mock.timers.tick(5000)
  await slow
  const orders = [true, false].map((isAlgo) =>
    live.queryOrder({ symbol: 'SOLUSDC', orderId: '42', isAlgo }).catch(() => null),
  )
  t.mock.timers.tick(6000)
  await Promise.all(orders)
  assert.deepEqual(
    calls.slice(6).map((c) => c[1]),
    [6000, 6000],
  )
})
test('普通快照等待期间账户变更，过期快照不放行，展示余额不跨账户', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const { live, api, store } = fixture(t, 9000)
  const old = live.getAccountSnapshot(undefined, { includeDailyPnl: false })
  live.invalidateAccount()
  t.mock.timers.tick(9000)
  await assert.rejects(old, /账户已更新/)
  const app = Object.assign(Object.create(Assistant.prototype), { store, api })
  let finish!: (value: any) => void
  api.read = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  const oldPage = app.panel('account_orders', { market: 'spot', kind: 'balances' })
  api.account = 'other'
  api.read = async () => ({ balances: [{ asset: 'USDC', free: '1' }] })
  const fresh = () => app.panel('account_orders', { market: 'spot', kind: 'balances' })
  await fresh()
  finish({ balances: [{ asset: 'USDC', free: '99' }] })
  assert.ok((await oldPage).errors.balances)
  assert.equal((await fresh()).balances[0].free, '1')
})
test('60 次智能平仓余量检查，仓位每秒更新，模式只读一次且可失效', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const { live, api, store, calls } = fixture(t)
  const smart = new SmartCloseEngine(api, store, () => live.smartHedgeMode())
  const task = {
    venue: 'futures_usds',
    symbol: 'SOLUSDC',
    side: 'LONG',
    hedge: false,
    remaining: '1',
    done: '0',
    startQty: '1',
  }
  for (let i = 0; i < 60; i++) {
    await (smart as any).remaining(task)
    t.mock.timers.tick(1000)
  }
  const count = (suffix: string) => calls.filter(([name]) => name.endsWith(suffix)).length
  assert.equal(count('getCurrentPositionMode'), 1)
  assert.equal(count('positionInformationV3'), 60)
  assert.equal(count('currentAllOpenOrders'), 60)
  live.invalidateCaches()
  await (smart as any).remaining(task)
  assert.equal(count('getCurrentPositionMode'), 2)
})
test('同一订单四个 Hook 重叠轮询只发一次，实时价格 Hook 不读取 K 线', async (t) => {
  const { store, risk, feed, live } = fixture(t)
  feed.start = async () => {}
  const hooks = new HookEngine(store, feed, risk, {} as any, {} as any, () => live, undefined, 0)
  t.after(() => hooks.shutdown())
  let reads = 0
  live.queryOrder = async () => {
    reads++
    return null
  }
  for (let i = 0; i < 4; i++)
    await hooks.manage(
      {
        action: 'create',
        kind: 'order',
        symbol: 'SOLUSDC',
        spec: { orderId: '42', events: ['filled'] },
        prompt: 'test',
      },
      'session',
    )
  await Promise.all([hooks.pollActiveOrderHooks(), hooks.pollActiveOrderHooks()])
  assert.equal(reads, 1)
  let charts = 0
  feed.chart = async () => {
    charts++
    throw Error('unexpected chart')
  }
  await hooks.manage(
    {
      action: 'create',
      kind: 'price',
      symbol: 'SOLUSDC',
      spec: { rule: 'above', threshold: 99 },
      prompt: 'test',
    },
    'session',
  )
  await hooks.tick()
  assert.equal(charts, 0)
})

test('实际研究 Worker 共享限流，首个 429 后不连发，恢复任务错峰执行', async (t) => {
  const dir = home(t),
    store = db(t)
  const bundle = { bundle: true, platform: 'node' as const, format: 'esm' as const, target: 'es2023' }
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
  buildSync({
    ...bundle,
    stdin: {
      contents:
        "export {Research} from './src/host/research';export {requestLimits} from './src/shared/requestLimits'",
      resolveDir: process.cwd(),
    },
    outfile: join(dir, 'host.mjs'),
  })
  // Use the production Worker message protocol, but replace fetch before the Worker starts.
  const trace = join(dir, 'packets')
  buildSync({
    ...bundle,
    entryPoints: ['src/research/worker.ts'],
    outfile: join(dir, 'research-worker.js'),
    banner: {
      js:
        "import {createRequire as mockRequire} from 'node:module';const require=mockRequire(import.meta.url);import * as mockFS from 'node:fs';globalThis.fetch=async()=>{const f=" +
        JSON.stringify(trace) +
        ";const first=!mockFS.existsSync(f);mockFS.appendFileSync(f,Date.now()+'\\n');return first?new Response('',{status:429,headers:{'Retry-After':'1'}}):Response.json([])}",
    },
  })
  const mod = await import(join(dir, 'host.mjs'))
  const host = new mod.Research(store, () => '', dir)
  const limits = mod.requestLimits(store)
  const waitFor = async (check: () => boolean) => {
    const end = Date.now() + 6000
    while (!check()) {
      for (const j of host.jobs.values()) if (j.state === 'failed') throw Error(j.error)
      assert.ok(Date.now() < end, 'Worker 未按时返回')
      await new Promise((r) => setTimeout(r, 15))
    }
  }
  const packets = () => readFileSync(trace, 'utf8').trim().split('\n').map(Number)
  try {
    const params = {
      market: 'um',
      symbol: 'SOLUSDC',
      interval: '5m',
      from: Date.now() - 3600000,
      to: Date.now(),
    }
    const first = await host.dispatch('market_history', { ...params, action: 'sync' })
    await waitFor(() => Boolean(limits.active('um')))
    const second = await host.dispatch('market_smc', params)
    await waitFor(() => Boolean(host.jobs.get(second.id).resumeAt))
    assert.equal(packets().length, 1)
    assert.throws(() => limits.before(fapi + 'ticker/price'), /受限/)
    assert.equal(host.jobs.get(first.id).state, 'queued')
    const repeated = await host.dispatch('market_history', { ...params, action: 'sync' })
    assert.equal(repeated.id, first.id)
    await waitFor(() => packets().length >= 3)
    const [a, b, c] = packets()
    assert.ok(b - a >= 990)
    assert.ok(c - b >= 700, '冷却恢复不得集中补发')
    assert.equal(limits.flush().research, packets().length)
  } finally {
    await host.close()
  }
})

test('慢快照返回后拒绝已满 10 秒的旧行情，普通查询与保护模式各自保留等待上限', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const { live, store, risk, calls } = fixture(t, 11000)
  const plans = new TradePlanManager(store, risk, {} as any, () => live)
  live.getMarketQuote = async () => ({ quoteTs: now, markPrice: 55 }) as any
  const ctx = (plans as any).computeOtherSymbolExposureUsdt(
    live,
    live.accountKey(),
    'SOLUSDC',
    'LONG',
    55,
    live.getAccountSnapshot(undefined, { includeDailyPnl: false }),
  )
  t.mock.timers.tick(11000)
  assert.equal((await ctx).freshDataOk, false)
  live.invalidateCaches()
  calls.length = 0
  const read = live.getAccountSnapshot(undefined, { urgent: true, includeDailyPnl: false })
  assert.deepEqual(
    calls.map(([, ms]) => ms),
    [6000, 5000, 6000, 6000, 6000, 6000],
  )
  t.mock.timers.tick(6000)
  await assert.rejects(read, /timeout/)
})
test('MCP 统计区分实际慢成功、超时和本地拦截，日志故障不影响请求', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const store = db(t)
  store.failure = () => {
    throw Error('log unavailable')
  }
  const limits = requestLimits(store)
  let sends = 0
  const client = mockMcp(t, store, async () => {
    sends++
    if (sends === 2) throw Error('Request timed out')
    if (sends === 3) throw Object.assign(Error('HTTP 418'), { status: 418 })
    t.mock.timers.tick(7500)
    return { structuredContent: { balances: [] } }
  })
  const read = () => client.read('futures_usds.futuresAccountBalanceV3', {}, 12000)
  await read()
  await assert.rejects(read)
  await assert.rejects(read)
  await assert.rejects(read, /冷却/)
  const stats = limits.flush()!
  assert.equal(stats.slowAccount, 1)
  assert.equal(stats.timeout, 1)
  assert.equal(stats.blocked, 1)
  assert.equal(stats.http418, 1)
  assert.equal(stats.futures_usds, sends)
  assert.equal(sends, 3)
})

test('紧急读取已等待 5.8 秒，随后普通读取独立等待且同类合并', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const { live, calls } = fixture(t, 9000)
  const urgent = assert.rejects(
    live.getAccountSnapshot(undefined, { urgent: true, includeDailyPnl: false }),
    /timeout/,
  )
  t.mock.timers.tick(5800)
  const ordinary = () => live.getAccountSnapshot(undefined, { includeDailyPnl: false })
  const result = Promise.allSettled([ordinary(), ordinary()])
  t.mock.timers.tick(200)
  await urgent
  t.mock.timers.tick(8800)
  assert.deepEqual(
    (await result).map((r) => r.status),
    ['fulfilled', 'fulfilled'],
  )
  assert.equal(calls.filter(([, ms]) => ms === 12000).length, 6)
  assert.equal(calls.length, 12)
})

test('遗留委托核验失效或离线禁止退出实盘，紧急暂停立即有效', async (t) => {
  const { api, live, risk, store } = fixture(t)
  const plans = new TradePlanManager(store, risk, {} as any, () => live)
  const app = Object.assign(Object.create(Assistant.prototype), {
    api,
    store,
    plans,
    liveUm: live,
    risk,
    hooks: { pauseInactiveEnvOutbox() {} },
  })
  const read = api.read
  let race = true
  api.read = async (name: string, ...args: any[]) => {
    if (!name.endsWith('currentAllOpenOrders')) return read(name, ...args)
    if (race) live.invalidateIncomeCache()
    return [{ symbol: 'SOLUSDC', clientOrderId: 'dsh_orphan', orderId: 1, status: 'NEW' }]
  }
  const change = () => app.panel('quantConfig', { mode: 'manual', paused: true })
  const first = change()
  assert.equal(risk.config.paused, true)
  await assert.rejects(first, /核实/)
  race = false
  assert.equal((await change()).counts.total, 1)
  api.ready = false
  await assert.rejects(change(), /核实/)
  assert.equal(risk.config.mode, 'live')
})

test('带交易对成交推送合并唤醒日亏检查，途中更新不吞掉下一轮', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const { live, api, store, risk, calls } = fixture(t)
  risk.updateFromPanel({ maxDailyLossUsdt: 15 }, { connected: true, uid: '123456' })
  const plans = new TradePlanManager(store, risk, {} as any, () => live)
  const wake: string[] = []
  plans.onWakeNotice = (n) => wake.push(n.detail.event)
  const push = () => {
    live.invalidateIncomeCache()
    plans.notifyLiveStreamActivity({ accountKey: live.accountKey(), symbols: ['SOLUSDC'], reason: 'ORDER' })
  }
  const read = api.read
  let race = true
  api.read = async (name: string, ...args: any[]) => {
    const r = await read(name, ...args)
    if (name.endsWith('positionInformationV3')) return []
    if (Date.now() === now || !name.endsWith('getIncomeHistory')) return r
    if (race) {
      race = false
      push()
    }
    return [{ tranId: 1, incomeType: 'REALIZED_PNL', income: '-22', asset: 'USDC', time: Date.now() - 1 }]
  }
  await plans.tick()
  for (let i = 0; i < 20; i++) push()
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(2500)
    await plans.tick()
  }
  assert.deepEqual(wake, ['DAILY_LOSS_REVIEW_REQUIRED'])
  assert.equal(calls.filter(([n]) => n.endsWith('getIncomeHistory')).length, 3)
})

test('止损核验只忽略无关交易对变化，账户、模式、同交易对变化均拒绝旧仓位', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const { live, api, calls } = fixture(t, 100)
  const positions = () => live.getProtectionPositions('SOLUSDC')
  const joint = Promise.all([positions(), positions()])
  live.invalidateIncomeCache(['BTCUSDC'], false)
  t.mock.timers.tick(100)
  const [first, second] = await joint
  assert.equal(first, second)
  assert.equal(calls.length, 1)
  assert.equal(first.current(), true)
  live.invalidateAccount(['SOLUSDC'])
  assert.equal(first.current(), false)
  for (const invalidate of [
    () => live.invalidateAccount(['SOLUSDC']),
    () => live.invalidateCaches(),
    () => live.invalidateIncomeCache([]),
    () => {
      api.account = 'other'
    },
  ]) {
    const invalid = assert.rejects(positions(), /仓位已更新/)
    invalidate()
    t.mock.timers.tick(100)
    await invalid
  }
})

test('被动巡检保留外部挂单，订单变更、重连和原始 TTL 到期都强制核验', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const { live, api, calls, risk, store } = fixture(t)
  const plans = new TradePlanManager(store, risk, {} as any, () => live)
  plans.setStreamConnected(true)
  const read = api.read
  let external = true
  api.read = async (name: string, ...args: any[]) => {
    const r = await read(name, ...args)
    return name.endsWith('currentAllOpenOrders') && external
      ? [
          {
            symbol: 'BTCUSDC',
            orderId: 1,
            clientOrderId: 'external',
            status: 'NEW',
            origQty: '2',
            price: '55',
          },
        ]
      : r
  }
  const patrol = () => (plans as any).patrolSnapshot(live).task
  const count = () => calls.filter(([n]) => n.includes('currentAll')).length
  assert.equal((await patrol()).openOrders.length, 1)
  for (let i = 1; i <= 12; i++) {
    t.mock.timers.tick(2500)
    live.invalidateIncomeCache(['SOLUSDC'], false)
    assert.equal((await patrol()).openOrders.length, 1)
    assert.equal(count(), i === 12 ? 4 : 2)
  }
  external = false
  live.invalidateAccount(['BTCUSDC'])
  assert.equal((await patrol()).openOrders.length, 0)
  assert.equal(count(), 6)
  plans.setStreamConnected(false)
  plans.setStreamConnected(true)
  await patrol()
  assert.equal(count(), 8)
  await live.getAccountSnapshot(undefined, { urgent: true })
  assert.equal(count(), 10, '独立交易前复核不能复用巡检缓存')
})

test('首笔已实现亏损超限，多条同轮成交在 2.5 秒时只触发一次日亏告警', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const { live, api, store, risk, calls } = fixture(t)
  risk.updateFromPanel({ maxDailyLossUsdt: 15 }, { connected: true, uid: '123456' })
  const plans = new TradePlanManager(store, risk, {} as any, () => live)
  const alerts: number[] = []
  plans.onWakeNotice = (n) => {
    if (n.detail.event === 'DAILY_LOSS_REVIEW_REQUIRED') alerts.push(Date.now() - now)
  }
  const read = api.read
  api.read = async (name: string, ...args: any[]) => {
    const r = await read(name, ...args)
    if (name.endsWith('positionInformationV3')) return []
    return Date.now() > now && name.endsWith('getIncomeHistory')
      ? [{ tranId: 999, incomeType: 'REALIZED_PNL', income: '-22', asset: 'USDC', time: Date.now() - 1 }]
      : r
  }
  await plans.tick()
  for (let i = 0; i < 50; i++) {
    live.invalidateIncomeCache(['BTCUSDC'])
    plans.notifyLiveStreamActivity({
      accountKey: live.accountKey(),
      symbols: ['BTCUSDC'],
      reason: 'TRADE',
      orderEvent: true,
    })
  }
  t.mock.timers.tick(2500)
  await plans.tick()
  assert.deepEqual(alerts, [2500])
  assert.equal(calls.filter(([n]) => n.endsWith('getIncomeHistory')).length, 2)
})
