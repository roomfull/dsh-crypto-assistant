import { Assistant } from '../src/host/assistant.ts'
import { Feeds } from '../src/market/feeds.ts'
import { Store } from '../src/host/store.ts'
import { LiveUmGateway } from '../src/host/autoGateway.ts'
import { RiskGuard } from '../src/host/riskGuard.ts'
import { TradePlanManager } from '../src/host/tradePlan.ts'
import { NativeToolCatalog } from '../src/host/catalog.ts'
import fs from 'node:fs'
const savedFetch = globalThis.fetch,
  savedNow = Date.now
globalThis.fetch = async () => {
  throw Error('Network disabled')
}
function fixture() {
  const catalog = new NativeToolCatalog(JSON.parse(fs.readFileSync('tests/catalog-2.1.json', 'utf8')))
  const store = new Store(':memory:')
  const risk = new RiskGuard(store)
  store.bindUID('mock', '123456')
  risk.updateFromPanel(
    { mode: 'live', symbolWhitelist: ['SOLUSDC', 'BTCUSDT'], maxDailyLossUsdt: 15, maxLeverage: 5 },
    { connected: true, uid: '123456' },
  )
  const info = {
    symbols: ['SOLUSDC', 'BTCUSDC'].map((symbol) => ({
      symbol,
      baseAsset: symbol.slice(0, 3),
      quoteAsset: 'USDC',
      status: 'TRADING',
      contractType: 'PERPETUAL',
      filters: [
        { filterType: 'LOT_SIZE', stepSize: '0.01', minQty: '0.01' },
        { filterType: 'PRICE_FILTER', tickSize: '0.01' },
      ],
    })),
  }
  const calls = []
  const feed = new Feeds(store, async (url) =>
    url.includes('exchangeInfo') ? info : { symbol: 'SOLUSDC', bidPrice: '55', askPrice: '55.01' },
  )
  feed.start = async () => {}
  const api = {
    account: 'mock',
    catalog,
    writable: true,
    ready: true,
    read: async (name, args = {}) => {
      calls.push([name, args])
      switch (name) {
        case 'spot.getAccount':
          return { balances: [{ asset: 'USDC', free: '55', locked: '0' }] }
        case 'spot.exchangeInfo':
        case 'futures_usds.exchangeInformation':
          return info
        case 'spot.tickerBookTicker':
        case 'futures_usds.symbolOrderBookTicker':
          return { symbol: 'SOLUSDC', bidPrice: '55', askPrice: '55.01', time: Date.now() }
        case 'futures_usds.markPrice':
          return { symbol: 'SOLUSDC', markPrice: '55', time: Date.now() }
        case 'futures_usds.getCurrentPositionMode':
          return { dualSidePosition: false }
        case 'futures_usds.getCurrentMultiAssetsMode':
          return { multiAssetsMargin: false }
        case 'futures_usds.futuresAccountBalanceV3':
          return [{ asset: 'USDC', balance: '55', availableBalance: '55' }]
        default:
          return []
      }
    },
    invoke: async () => {
      throw Error('Writes disabled')
    },
  }
  const app = Object.assign(Object.create(Assistant.prototype), {
    feed,
    store,
    api,
    risk,
    spotAccountCache: null,
    stopped: false,
  })
  const live = new LiveUmGateway(api, store, feed, risk)
  const plans = new TradePlanManager(store, risk, {}, () => live)
  app.plans = plans
  app.liveUm = live
  app.resolveUmPort = () => live
  const counts = () =>
    Object.fromEntries(
      Array.from(new Set(calls.map((c) => c[0]))).map((k) => [k, calls.filter((c) => c[0] === k).length]),
    )
  const spot = { symbol: 'SOLUSDC', market: 'spot', venue: 'spot' }
  const runPage = async (v) =>
    Promise.all([
      app.panel('snapshot', v),
      app.panel('account_orders', { ...v, kind: 'balances' }),
      app.panel('account_orders', { ...v, kind: 'open' }),
    ])
  return { store, feed, api, app, plans, live, risk, info, calls, runPage, spot, counts }
}

import assert from 'node:assert/strict'
import { runWork } from '../src/research/tasks.ts'
import { initialSettings } from '../src/research/history.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const baseline = process.argv.includes('--baseline')
// Exercise the version's actual ACCOUNT_UPDATE listener against an isolated store.
const sandbox = fs.mkdtempSync(join(tmpdir(), 'dsh-rate-offline-'))
const previousHome = process.env.DSH_HOME
process.env.DSH_HOME = sandbox
const listener = new Assistant()
clearInterval(listener.interval)
try {
  const guards = baseline ? [] : ['stop', 'stop-race', 'stop-ws', 'exposure', 'slow-income', 'unfreeze']
  for (const scenario of ['risk', ...guards, 'hooks', 'panel']) {
    const { store, feed, api, app, plans, live, risk, info, calls, runPage, spot, counts } = fixture()
    try {
      if (scenario === 'risk' || guards.includes(scenario)) {
        listener.plans = plans
        listener.liveUm = live
        listener.risk = risk
        const orig = api.read
        plans.mirror = {
          computeStrategyHash: () => 'demo',
          computeMemoryHash: () => 'demo',
          appendJsonl() {},
        }
        let now = Date.now()
        Date.now = () => now
        const syms = ['SOLUSDC', 'BTCUSDC', 'ETHUSDC', 'BNBUSDC']
        info.symbols = syms.map((symbol) => ({ ...info.symbols[0], symbol, baseAsset: symbol.slice(0, 3) }))
        let mark = 55
        const orders = [],
          slOrders = []
        const match = (x, args) => !args.symbol || x.symbol === args.symbol
        api.read = async (n, args = {}) => {
          const x = await orig(n, args)
          if (n.endsWith('symbolConfiguration'))
            return [{ symbol: args.symbol, leverage: 3, marginType: 'CROSSED' }]
          if (n.endsWith('positionInformationV3'))
            return orders
              .filter((x) => match(x, args))
              .map((x) => ({
                symbol: x.symbol,
                positionSide: 'BOTH',
                positionAmt: '0.2',
                entryPrice: '55.01',
                markPrice: String(mark),
                unRealizedProfit: String(0.2 * (mark - 55.01)),
                leverage: 3,
              }))
          if (n.endsWith('markPrice')) return { ...x, symbol: args.symbol, markPrice: String(mark) }
          if (n.endsWith('symbolOrderBookTicker'))
            return { ...x, symbol: args.symbol, bidPrice: String(mark), askPrice: String(mark + 0.01) }
          if (n.endsWith('queryOrder'))
            return orders.find(
              (x) => x.orderId === args.orderId || x.clientOrderId === args.origClientOrderId,
            )
          if (n.endsWith('queryAlgoOrder'))
            return slOrders.find((x) => x.algoId === args.algoId || x.clientAlgoId === args.clientAlgoId)
          if (n.endsWith('currentAllAlgoOpenOrders')) return slOrders.filter((x) => match(x, args))
          return x
        }
        api.invoke = async (n, a) => {
          if (n.endsWith('newOrder') && !a.reduceOnly) {
            orders.push({
              ...a,
              orderId: 10 + orders.length,
              clientOrderId: a.newClientOrderId,
              status: 'FILLED',
              avgPrice: '55.01',
              origQty: '0.2',
              executedQty: '0.2',
              updateTime: Date.now(),
            })
            return orders.at(-1)
          }
          if (n.endsWith('newAlgoOrder')) {
            slOrders.push({
              ...a,
              algoId: 30 + slOrders.length,
              clientAlgoId: a.clientAlgoId,
              algoStatus: 'NEW',
              quantity: '0.2',
              updateTime: Date.now(),
            })
            return slOrders.at(-1)
          }
          throw Error('no other mock writes')
        }
        risk.updateFromPanel(
          { symbolWhitelist: syms, maxSymbolExposureUsdt: 12, maxTotalExposureUsdt: 400 },
          { connected: true, uid: '123456' },
        )
        const open = async (symbol) => {
          const p = await plans.openPlan({
            symbol,
            side: 'LONG',
            entryType: 'MARKET',
            quantity: '0.2',
            stopLossPrice: 54,
            strategyId: 'demo',
            thesis: 'mock passive',
          })
          if (p.status !== 'PROTECTED') throw Error(p.status)
        }
        const push = (symbols) =>
          listener.recorder.onAccountUpdate({
            accountKey: live.accountKey(),
            symbols,
            reason: 'ORDER',
            eventTime: now,
          })
        plans.setStreamConnected?.(true)
        if (scenario === 'unfreeze') {
          await open('SOLUSDC')
          now += 20000
          mark = 65
          await plans.tick(now)
          const breached = () => Boolean(plans.listPlans({ env: 'live' })[0].riskBreachReason)
          assert.equal(breached(), true)
          mark = 55
          now += 2500
          push(['SOLUSDC'])
          await plans.tick(now)
          assert.equal(breached(), true, '借用上轮挂单数据不能解除风险冻结')
          now += 2500
          await plans.tick(now)
          assert.equal(breached(), false, '独立新快照确认风险恢复')
          console.log('unfreeze only after fresh verification')
          continue
        }
        if (scenario.startsWith('stop')) {
          await open('SOLUSDC')
          now += 20000
          const start = now
          slOrders[0].algoStatus = 'CANCELED'
          const notices = []
          plans.onWakeNotice = (e) => notices.push(e.detail.event)
          const read = api.read
          const race = scenario === 'stop-race'
          let checks = 0
          api.read = async (n, a = {}) => {
            const result = await read(n, a)
            if (n.endsWith('positionInformationV3') && a.symbol === 'SOLUSDC') {
              checks++
              push([race && checks <= 2 ? 'SOLUSDC' : 'BTCUSDC'])
            }
            return n.endsWith('currentAllAlgoOpenOrders')
              ? result.filter((o) => o.algoStatus === 'NEW')
              : result
          }
          const plan = () => plans.listPlans({ env: 'live' })[0]
          if (scenario === 'stop-ws') {
            const original = api.read
            let offline = true
            api.read = async (n, a = {}) => {
              if (n.endsWith('positionInformationV3') && a.symbol === 'SOLUSDC' && offline)
                throw Error('timeout')
              return original(n, a)
            }
            const prev = plan()
            await plans.handleOrderEvent({
              accountKey: live.accountKey(),
              env: 'live',
              symbol: prev.symbol,
              status: 'CANCELED',
              orderId: prev.slOrderId,
              clientOrderId: prev.slClientId,
              isAlgo: true,
              executedQty: '0',
              eventTime: now,
              side: 'SELL',
              positionSide: 'BOTH',
              reduceOnly: true,
            })
            assert.equal(plan().status, 'PROTECTING')
            assert.equal(plan().slClientId, prev.slClientId)
            assert.equal(slOrders.length, 1)
            await plans.reconcileActiveEnv()
            assert.equal(plans.lastLivePlanPatrolAt.has(prev.planId), false)
            assert.equal(notices.filter((x) => x === 'PLAN_PROTECTION_UNVERIFIED').length, 1)
            assert.equal(slOrders.length, 1)
            offline = false
            now += 2500
            slOrders[0].algoStatus = 'NEW' // lagging read of the cancelled stop
            await plans.tick(now)
            assert.equal(plan().status, 'PROTECTING')
            assert.equal(slOrders.length, 1)
            slOrders[0].algoStatus = 'CANCELED'
            now += 2500
          }
          for (let i = 0; i <= 36; i++) {
            await plans.tick(now)
            if (race && i < 2) {
              assert.equal(slOrders.length, 1, '未确认仓位前禁止补挂')
              assert.equal(plan().status, 'PROTECTING')
              assert.equal(notices.filter((x) => x === 'PLAN_PROTECTION_UNVERIFIED').length, 1)
              await assert.rejects(plans.addPlan({ planId: plan().planId, quantity: '0.01' }), /待核实/)
            } else {
              assert.equal(slOrders.length, 2, '首轮有效仓位必须及时补挂且只补一次')
              assert.equal(plan().status, 'PROTECTED')
            }
            now += 2500
          }
          console.log(scenario, { reattachMs: slOrders[1].updateTime - start, checks, notices })
          continue
        }
        if (scenario === 'exposure' || scenario === 'slow-income') {
          let release
          const slow = new Promise((resolve) => {
            release = resolve
          })
          let btc = false
          const read = api.read
          api.read = async (n, a = {}) => {
            const result = await read(n, a)
            if (n.endsWith('getIncomeHistory') && btc && scenario === 'slow-income') await slow
            if (n.endsWith('positionInformationV3'))
              return btc && (!a.symbol || a.symbol === 'BTCUSDC')
                ? [
                    {
                      symbol: 'BTCUSDC',
                      positionAmt: '0.2',
                      positionSide: 'BOTH',
                      entryPrice: '55',
                      markPrice: '55',
                    },
                  ]
                : []
            if (n.endsWith('currentAllOpenOrders'))
              return orders.filter((o) => o.status === 'NEW' && match(o, a))
            return result
          }
          const invoke = api.invoke
          api.invoke = async (n, a) => {
            if (n.endsWith('cancelOrder'))
              return Object.assign(orders[0], { status: 'CANCELED', updateTime: now })
            return Object.assign(await invoke(n, a), { status: 'NEW', avgPrice: '0', executedQty: '0' })
          }
          risk.updateFromPanel({ maxTotalExposureUsdt: 20 }, { connected: true, uid: '123456' })
          const p = await plans.openPlan({
            symbol: 'SOLUSDC',
            side: 'LONG',
            entryType: 'LIMIT',
            entryPrice: 54.9,
            quantity: '0.2',
            stopLossPrice: 54,
            strategyId: 'demo',
            thesis: 'mock',
          })
          await plans.tick(now)
          assert.equal(plans.getPlan(p.planId).status, 'ENTRY_WORKING')
          btc = true
          push(['BTCUSDC'])
          now += 2500
          const tick = plans.tick(now)
          await new Promise((resolve) => setImmediate(resolve))
          try {
            assert.equal(plans.getPlan(p.planId).status, 'CANCELED')
          } finally {
            release()
            await tick
          }
          console.log(scenario, 'cross exposure cancellation 2500ms')
          continue
        }
        let offline
        const report = (label) => {
          const full = calls.filter(([n, a]) => /currentAll/.test(n) && !a.symbol).length
          const income = calls.filter(([n]) => /getIncomeHistory/.test(n)).length
          const all = plans.listPlans({ env: 'live', activeOnly: true })
          if (!baseline) assert.ok(full <= (offline ? 8 : 4), '重查全账户挂单 ' + full)
          if (!baseline && label.endsWith('WS 2.5s')) {
            assert.ok(calls.length <= 300)
            assert.equal(income, 24)
            assert.equal(calls.filter(([n]) => n.endsWith('markPrice')).length, 96)
            assert.equal(
              calls.filter(([n, a]) => n.endsWith('positionInformationV3') && !a.symbol).length,
              24,
            )
          }
          console.log({
            n: all.length,
            alerts: all.filter((p) => p.riskBreachReason).length,
            label,
            reads: calls.length,
            full,
            income,
            partWeight: full * 40 + income * 30,
          })
        }
        const bench = async (params = {}) => {
          const { label = '', price = 55, disconnected = false, evt = 0 } = params
          calls.length = 0
          mark = price
          offline = disconnected
          for (let i = 0; i < 24; i++) {
            const proms = []
            if (evt && i % evt === 0) {
              push(params.all ? syms : ['SOLUSDC'])
              proms.push(...plans.envReconcilePromises.values())
            }
            plans.setStreamConnected?.(!disconnected)
            proms.push(plans.tick(now))
            if (disconnected && i % 6 === 0) proms.push(plans.reconcileActiveEnv())
            await Promise.all(proms)
            now += 2500
          }
          report(label)
        }
        for (const sym of syms) {
          await open(sym)
          if (orders.length === 3) continue
          await bench({ label: 'normal' })
          await bench({ label: 'breach start', price: 65 })
          await bench({ label: 'breach steady', price: 65 })
          assert.equal(
            plans.listPlans({ env: 'live', activeOnly: true }).filter((p) => p.riskBreachReason).length,
            orders.length,
          )
          await bench({ label: 'back' })
          await bench({ label: 'account WS 5s', evt: 2, acct: true })
          if (orders.length === 4) {
            await bench({ label: 'one WS 2.5s', evt: 1 })
            await bench({ label: 'all WS 2.5s', evt: 1, all: true })
          }
          await bench({ label: 'offline', disconnected: true })
        }
      } else if (scenario === 'hooks') {
        const { HookEngine } = await import('../src/host/hooks.ts')
        let now = Math.floor(Date.now() / 60000) * 60000
        Date.now = () => now
        const mirror = { appendJsonl() {} }
        let requests = {}
        feed.done = true
        feed.getData = async (raw) => {
          const u = new URL(raw)
          const k = u.pathname.split('/').at(-1)
          requests[k] = (requests[k] || 0) + 1
          if (k === 'klines') {
            const s = Math.floor(now / 60000) * 60000
            return Array.from({ length: 30 }, (_, i) => {
              let ts = s - (30 - i) * 60000
              return [ts, '54', '56', '53', '55', '120', ts + 59999, '6600', 80, '70', '1100', '0']
            })
          }
          return { symbol: u.searchParams.get('symbol'), bidPrice: 55, askPrice: 55.01, time: now }
        }
        const hooks = new HookEngine(store, feed, risk, plans, mirror, () => live, undefined, 0)
        try {
          for (let x = 0; x < 24; x++) {
            const symbol = 'TEST' + x + 'USDC'
            await hooks.manage(
              {
                action: 'create',
                kind: 'dsl',
                symbol,
                interval: '1m',
                onBarClose: true,
                once: false,
                prompt: 'mock',
                spec: { left: 'close', op: 'gt', right: 10000 },
              },
              's1',
            )
          }
          now += 60_000 // Each measured minute includes one scheduled close.
          for (const healthy of [true, false]) {
            feed.cache.clear()
            for (let i = 0; i < 24; i++)
              feed.details.set('um:TEST' + i + 'USDC:1m:false', {
                socket: {
                  get last() {
                    return healthy ? now : 0
                  },
                  close() {},
                },
                events: new Map(),
                at: now,
              })
            requests = {}
            for (let i = 0; i < 24; i++) {
              await hooks.tick(now)
              now += 2500
            }
            if (!baseline) {
              assert.equal(requests.bookTicker ?? 0, 0)
              assert.equal(requests.klines, 24)
            }
            console.log({
              hooks: hooks.listHooks({ status: 'active' }).length,
              healthy,
              requests,
              mcp: calls.length,
            })
          }
        } finally {
          hooks.shutdown()
        }
      } else {
        const pairs = Array.from({ length: 20 }, (_, i) => ({
          ...info.symbols[0],
          baseAsset: 'TEST' + i,
          symbol: 'TEST' + i + 'USDC',
        }))
        info.symbols.push(...pairs)
        for (const pair of pairs) await runPage({ ...spot, symbol: pair.symbol })
        console.log('spot', counts())
        if (!baseline) assert.equal(counts()['spot.getAccount'], 1)
        calls.length = 0
        await Promise.all([
          app.panel('snapshot', { symbol: 'SOLUSDC', venue: 'futures_usds' }),
          ...['positions', 'open', 'algoOpen'].map((kind) =>
            app.panel('account_orders', { kind, symbol: 'SOLUSDC', market: 'um' }),
          ),
        ])
        console.log('um', counts())
        if (!baseline) assert.equal(counts()['futures_usds.positionInformationV3'], 1)
      }
    } finally {
      feed.stop()
      store.close()
      Date.now = savedNow
    }
  }
  const home = fs.mkdtempSync(join(tmpdir(), 'dsh-read-audit-'))
  try {
    const w = { home, cfg: initialSettings(home), account: 'simulation', id: 'x', watch: [], v: {} }
    const fills = Array.from({ length: 250 }, (_, i) => ({
      symbol: 'SOLUSDC',
      id: i + 1,
      orderId: String(i + 100),
      side: 'BUY',
      positionSide: 'BOTH',
      price: 55,
      qty: 1,
      time: Date.now() - i * 60000,
      commission: 0,
      asset: 'USDC',
      realized: 0,
    }))
    console.log('fixture', await runWork({ ...w, op: 'ingest', v: { fills, charges: [] } }))
    for (const status of [429, 418]) {
      const query = []
      globalThis.fetch = async (url) => {
        query.push(new URL(url).pathname)
        return new Response('', { status, headers: { 'Retry-After': '120' } })
      }
      const res = await runWork({ ...w, op: 'capture' }).catch((e) => ({ errors: [e.message] }))
      const pending = await runWork({ ...w, op: 'ingest', v: { fills: [], charges: [] } })
      assert.equal(pending, 250)
      if (!baseline) assert.equal(query.length, 1)
      console.log({
        status,
        requests: query.length,
        paths: [...new Set(query)],
        pending,
        first: res.errors[0],
      })
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
} finally {
  Date.now = savedNow
  await listener.close()
  if (previousHome == null) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  fs.rmSync(sandbox, { recursive: true, force: true })
  globalThis.fetch = savedFetch
}
