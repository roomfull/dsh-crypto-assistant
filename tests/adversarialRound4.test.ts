import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { Assistant, hookManageSchema, tradePlanSchema } from '../src/host/assistant'
import { RiskGuard } from '../src/host/riskGuard'
import { LiveUmGateway, type UmAccountSnapshot, type UmExecutionPort, type UmOrder } from '../src/host/autoGateway'
import { PaperUmGateway } from '../src/host/paperUm'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { evaluateHookExpr } from '../src/host/hookDsl'
import { HookEngine } from '../src/host/hooks'
import { Engine, preset } from '../src/research/engine'
import { ExchangeError, NativeToolCatalog, type Tool } from '../src/host/catalog'
import type { Gateway } from '../src/host/rules'
import type { Bar } from '../src/market/analysis'

const allCatalogTools: Tool[] = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))

function seedWorkspaceStrategies(dir: string, ids: string[]) {
  for (const sid of ids) {
    mkdirSync(join(dir, 'strategies', sid), { recursive: true })
    writeFileSync(join(dir, 'strategies', sid, 'v1.md'), `# ${sid} v1\n`)
  }
  writeFileSync(join(dir, 'MEMORY.md'), '# memory\n')
}

test('[R4-P0-1] closePlan 平仓被交易所拒绝且撤入场单刚发现部分成交时，绝不自锁死锁且立即挂妥止损保护', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r4-p01-'))
  seedWorkspaceStrategies(dir, ['r4-p0-1'])
  const store = new Store(join(dir, 'p01.sqlite'))
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      cooldownMs: 0,
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 25,
      maxSymbolExposureUsdt: 5000,
      maxTotalExposureUsdt: 5000,
      workspacePath: dir,
    },
    { connected: true, uid: '888888' },
  )
  const mirror = new WorkspaceMirror(store, () => dir)

  let seq = 1
  const orders = new Map<string, UmOrder>()
  let positions: UmAccountSnapshot['positions'] = []

  const port: UmExecutionPort = {
    env: 'live',
    accountKey: () => 'live:uid:888888',
    async getMarketQuote(symbol) {
      return {
        symbol,
        markPrice: 95000,
        bidPrice: 94999,
        askPrice: 95001,
        lastPrice: 95000,
        quoteTs: Date.now(),
        stepSize: '0.001',
        tickSize: '0.1',
        minQty: '0.001',
        minNotional: 5,
      }
    },
    async getAccountSnapshot(symbol?: string) {
      return {
        env: 'live',
        accountKey: 'live:uid:888888',
        equityUsdt: 10000,
        availableUsdt: 9500,
        unrealizedPnlUsdt: 0,
        realizedTodayUsdt: 0,
        dailyNetPnlUsdt: 0,
        hedgeMode: false,
        defaultLeverage: 3,
        positions: symbol ? positions.filter((p) => p.symbol === symbol) : positions,
        openOrders: [...orders.values()].filter((o) => !o.isAlgo && ['NEW', 'PARTIALLY_FILLED'].includes(o.status)),
        openAlgoOrders: [...orders.values()].filter((o) => o.isAlgo && o.status === 'NEW'),
      }
    },
    async getSymbolLeverage() {
      return 3
    },
    async ensureLeverage(_s, lev) {
      return lev
    },
    async placeEntryOrder(req) {
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: 'NEW',
        origQty: req.quantity,
        executedQty: '0',
        avgPrice: '0',
        price: req.price || '94800',
        stopPrice: '0',
        reduceOnly: false,
        updateTime: Date.now(),
      }
      orders.set(ord.clientOrderId, ord)
      return ord
    },
    async placeProtectionOrder(req) {
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: 'algo_' + seq++,
        clientOrderId: req.clientAlgoId,
        isAlgo: true,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: 'NEW',
        origQty: req.quantity,
        executedQty: '0',
        avgPrice: '0',
        price: '0',
        stopPrice: req.triggerPrice,
        reduceOnly: true,
        updateTime: Date.now(),
      }
      orders.set(ord.clientOrderId, ord)
      return ord
    },
    async placeReduceOrder() {
      throw new ExchangeError('-2022', 'ReduceOnly Order is rejected.', true)
    },
    async queryOrder(req) {
      return (req.clientOrderId && orders.get(req.clientOrderId)) || null
    },
    async cancelOrder(req) {
      const ord = req.clientOrderId ? orders.get(req.clientOrderId) : null
      assert.ok(ord)
      if (!ord.isAlgo && ord.clientOrderId.startsWith('dshE')) {
        // Simulate 0.004 BTC filled right before cancel succeeded!
        ord.status = 'CANCELED'
        ord.executedQty = '0.004'
        ord.avgPrice = '94800'
        positions = [
          {
            symbol: 'BTCUSDT',
            side: 'LONG',
            qty: '0.004',
            entryPrice: 94800,
            markPrice: 95000,
            unrealizedPnl: 0.8,
            leverage: 3,
          },
        ]
      } else {
        ord.status = 'CANCELED'
      }
      return { ...ord }
    },
  }

  const plans = new TradePlanManager(store, risk, mirror, () => port)
  const opened = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94800,
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r4-p0-1',
    thesis: 'Deadlock test',
  })
  assert.equal(opened.status, 'ENTRY_WORKING')

  // Must finish within 500ms without self-locking planLock!
  const closeWithTimeout = Promise.race([
    plans.closePlan({ planId: opened.planId }).then(
      () => 'ok',
      (err: Error) => err.message,
    ),
    new Promise<string>((_, reject) => setTimeout(() => reject(new Error('DEADLOCK_TIMEOUT')), 800)),
  ])
  const errMsg = await closeWithTimeout
  assert.match(errMsg, /ReduceOnly Order is rejected/)

  const afterFail = plans.getPlan(opened.planId)!
  assert.equal(afterFail.filledQty, '0.004')
  assert.equal(afterFail.status, 'PROTECTED')
  assert.equal(afterFail.slCoveredQty, '0.004')
  assert.ok(afterFail.slOrderId)

  // Subsequent reconcile & tick must NOT hang!
  await Promise.race([
    Promise.all([plans.reconcileActiveEnv(), plans.tick()]),
    new Promise((_, reject) => setTimeout(() => reject(new Error('SUBSEQUENT_RECONCILE_HUNG')), 800)),
  ])
})

test('[R4-P0-2] 多会话并发切换模式与开仓互斥锁串行化，且切换 Paper 后严禁 AI 跨环境修改/平掉存量复活的 Live 计划', async (t) => {
  const prevHome = process.env.HOME
  const prevDshHome = process.env.DSH_HOME
  const fakeHome = mkdtempSync(join(tmpdir(), 'dsh-r4-p02-home-'))
  const wsDir = mkdtempSync(join(tmpdir(), 'dsh-r4-p02-ws-'))
  seedWorkspaceStrategies(wsDir, ['r4-p0-2'])
  process.env.HOME = fakeHome
  process.env.DSH_HOME = join(fakeHome, '.dsh')
  const app = new Assistant()

  t.after(() => {
    app.close()
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevDshHome
    rmSync(fakeHome, { recursive: true, force: true })
    rmSync(wsDir, { recursive: true, force: true })
  })

  ;(app.api as any).account = 'acc-live'
  Object.defineProperty(app.api, 'ready', { get: () => true, configurable: true })
  ;(app.store as any).uid = () => '888888'

  let seq = 1
  const liveOrders = new Map<string, UmOrder>()
  let livePositions: UmAccountSnapshot['positions'] = []
  let snapStartedResolve: (() => void) | null = null
  const snapStarted = new Promise<void>((r) => {
    snapStartedResolve = r
  })
  let releaseSnap: (() => void) | null = null
  let delayFirstModeCheckSnap = true
  let failEntryTimeout = false

  const mockLivePort: UmExecutionPort = {
    env: 'live',
    accountKey: () => 'live:uid:888888',
    async getMarketQuote(symbol) {
      return {
        symbol,
        markPrice: 95000,
        bidPrice: 94999,
        askPrice: 95001,
        lastPrice: 95000,
        quoteTs: Date.now(),
        stepSize: '0.001',
        tickSize: '0.1',
        minQty: '0.001',
        minNotional: 5,
      }
    },
    async getAccountSnapshot(symbol?: string) {
      if (delayFirstModeCheckSnap) {
        delayFirstModeCheckSnap = false
        snapStartedResolve?.()
        await new Promise<void>((r) => {
          releaseSnap = r
        })
      }
      return {
        env: 'live',
        accountKey: 'live:uid:888888',
        equityUsdt: 10000,
        availableUsdt: 9500,
        unrealizedPnlUsdt: 0,
        realizedTodayUsdt: 0,
        dailyNetPnlUsdt: 0,
        hedgeMode: false,
        defaultLeverage: 3,
        positions: symbol ? livePositions.filter((p) => p.symbol === symbol) : livePositions,
        openOrders: [...liveOrders.values()].filter((o) => !o.isAlgo && ['NEW', 'PARTIALLY_FILLED'].includes(o.status)),
        openAlgoOrders: [...liveOrders.values()].filter((o) => o.isAlgo && o.status === 'NEW'),
      }
    },
    async getSymbolLeverage() {
      return 3
    },
    async ensureLeverage(_s, lev) {
      return lev
    },
    async placeEntryOrder(req) {
      if (failEntryTimeout) {
        throw new Error('upstream request timed out')
      }
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: 'MARKET',
        status: 'FILLED',
        origQty: req.quantity,
        executedQty: req.quantity,
        avgPrice: '95000',
        price: '0',
        stopPrice: '0',
        reduceOnly: false,
        updateTime: Date.now(),
      }
      liveOrders.set(ord.clientOrderId, ord)
      livePositions = [
        {
          symbol: req.symbol,
          side: 'LONG',
          qty: req.quantity,
          entryPrice: 95000,
          markPrice: 95000,
          unrealizedPnl: 0,
          leverage: 3,
        },
      ]
      return ord
    },
    async placeProtectionOrder(req) {
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: 'algo_' + seq++,
        clientOrderId: req.clientAlgoId,
        isAlgo: true,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: 'NEW',
        origQty: req.quantity,
        executedQty: '0',
        avgPrice: '0',
        price: '0',
        stopPrice: req.triggerPrice,
        reduceOnly: true,
        updateTime: Date.now(),
      }
      liveOrders.set(ord.clientOrderId, ord)
      return ord
    },
    async placeReduceOrder(req) {
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: 'FILLED',
        origQty: req.quantity,
        executedQty: req.quantity,
        avgPrice: '95000',
        price: '0',
        stopPrice: '0',
        reduceOnly: true,
        updateTime: Date.now(),
      }
      livePositions = []
      return ord
    },
    async queryOrder(req) {
      return (req.clientOrderId && liveOrders.get(req.clientOrderId)) || null
    },
    async cancelOrder(req) {
      const ord = req.clientOrderId ? liveOrders.get(req.clientOrderId) : null
      if (!ord) throw new ExchangeError('-2011', 'Unknown order sent.', true)
      ord.status = 'CANCELED'
      return { ...ord }
    },
  }
  ;(app as any).liveUm = mockLivePort
  ;(app.plans as any).resolvePort = (explicitEnv?: 'paper' | 'live') => {
    const env = explicitEnv ?? (app.risk.config.mode === 'live' ? 'live' : 'paper')
    return env === 'live' ? mockLivePort : app.paperUm
  }

  await app.panel('quantConfig', { mode: 'live', cooldownMs: 0, workspacePath: wsDir })
  assert.equal(app.risk.config.mode, 'live')

  // 1) Concurrent mode switch Live -> Paper WHILE another session opens a Live trade!
  const switchPromise = app.panel('quantConfig', { mode: 'paper' })
  await snapStarted
  const openPromise = app.query('trade_plan', {
    action: 'open',
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.005',
    stopLossPrice: 93800,
    strategyId: 'r4-p0-2',
    thesis: 'Concurrent open during mode switch',
  })
  releaseSnap!()
  const [switchRes, openRes] = await Promise.allSettled([switchPromise, openPromise])
  assert.equal(switchRes.status, 'fulfilled')
  // Because quantConfig holds risk.mutex, switch finishes to Paper BEFORE openPlan acquires mutex -> openPlan is rejected or runs in Paper, NEVER leaving an active Live plan in Paper mode!
  assert.equal(app.risk.config.mode, 'paper')
  const strandedLive = app.plans.listPlans({ env: 'live', activeOnly: true })
  assert.equal(strandedLive.length, 0, 'Must have zero active Live plans after switching to Paper')
  if (openRes.status === 'fulfilled') {
    await app.plans.closePlan({ planId: (openRes.value as any).planId })
  }

  // 2) Cross-env active mutation block: Live timeout -> REJECTED -> switch to Paper -> late Live WS fill revives plan with SL -> Paper session MUST NOT be allowed to modify/close the Live plan!
  await app.panel('quantConfig', { mode: 'live', cooldownMs: 0, workspacePath: wsDir })
  failEntryTimeout = true
  const timedOutPlan = await app.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.005',
    stopLossPrice: 93800,
    strategyId: 'r4-p0-2',
    thesis: 'Timeout then late fill',
  })
  // Simulate 2 misses + >15s grace so it becomes REJECTED before mode switch
  app.store.db.prepare('UPDATE quant_plans SET created_at=? WHERE plan_id=?').run(Date.now() - 20_000, timedOutPlan.planId)
  await app.plans.reconcileActiveEnv()
  await app.plans.reconcileActiveEnv()
  assert.equal(app.plans.getPlan(timedOutPlan.planId)?.status, 'REJECTED')

  // Now switch cleanly to Paper
  await app.panel('quantConfig', { mode: 'paper' })
  assert.equal(app.risk.config.mode, 'paper')

  // Late Live WS fill arrives -> background safety machine MUST revive & attach SL,
  // WHILE Paper AI calls to modifyProtection / closePlan / addPlan MUST be blocked!
  livePositions = [
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      qty: '0.005',
      entryPrice: 95000,
      markPrice: 95000,
      unrealizedPnl: 0,
      leverage: 3,
    },
  ]
  await app.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: 'late_live_1',
    clientOrderId: timedOutPlan.entryClientId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'MARKET',
    status: 'FILLED',
    origQty: '0.005',
    executedQty: '0.005',
    avgPrice: '95000',
    price: '0',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0.19',
    eventTime: Date.now(),
  })
  const revived = app.plans.getPlan(timedOutPlan.planId)!
  assert.equal(revived.status, 'PROTECTED')
  assert.equal(revived.slCoveredQty, '0.005')

  await assert.rejects(
    () => app.plans.modifyProtection({ planId: revived.planId, stopLossPrice: 94200 }),
    /禁止跨环境操作存量计划/,
  )
  await assert.rejects(
    () => app.plans.closePlan({ planId: revived.planId }),
    /禁止跨环境操作存量计划/,
  )
})

test('[R4-P0-3 & P0-4] 撤单失败回查发现部分成交立即持久化并挂止损；止损成交但撤遗留 96000 限价平仓单失败时转入 EMERGENCY_CLOSING 阻断新开仓直至撤净', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r4-p034-'))
  seedWorkspaceStrategies(dir, ['r4-p0-3', 'r4-p0-4'])
  const store = new Store(join(dir, 'p034.sqlite'))
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      cooldownMs: 0,
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 40,
      maxSymbolExposureUsdt: 5000,
      maxTotalExposureUsdt: 5000,
      workspacePath: dir,
    },
    { connected: true, uid: '888888' },
  )
  const mirror = new WorkspaceMirror(store, () => dir)

  let seq = 1
  const orders = new Map<string, UmOrder>()
  let positions: UmAccountSnapshot['positions'] = []
  let failEntryCancelCount = 0
  let failCloseCancelCount = 0

  const port: UmExecutionPort = {
    env: 'live',
    accountKey: () => 'live:uid:888888',
    async getMarketQuote(symbol) {
      return {
        symbol,
        markPrice: 95000,
        bidPrice: 94999,
        askPrice: 95001,
        lastPrice: 95000,
        quoteTs: Date.now(),
        stepSize: '0.001',
        tickSize: '0.1',
        minQty: '0.001',
        minNotional: 5,
      }
    },
    async getAccountSnapshot(symbol?: string) {
      return {
        env: 'live',
        accountKey: 'live:uid:888888',
        equityUsdt: 10000,
        availableUsdt: 9500,
        unrealizedPnlUsdt: 0,
        realizedTodayUsdt: 0,
        dailyNetPnlUsdt: 0,
        hedgeMode: false,
        defaultLeverage: 3,
        positions: symbol ? positions.filter((p) => p.symbol === symbol) : positions,
        openOrders: [...orders.values()].filter((o) => !o.isAlgo && ['NEW', 'PARTIALLY_FILLED'].includes(o.status)),
        openAlgoOrders: [...orders.values()].filter((o) => o.isAlgo && o.status === 'NEW'),
      }
    },
    async getSymbolLeverage() {
      return 3
    },
    async ensureLeverage(_s, lev) {
      return lev
    },
    async placeEntryOrder(req) {
      const isMkt = req.type === 'MARKET'
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: isMkt ? 'FILLED' : 'NEW',
        origQty: req.quantity,
        executedQty: isMkt ? req.quantity : '0',
        avgPrice: isMkt ? '95000' : '0',
        price: req.price || '0',
        stopPrice: '0',
        reduceOnly: false,
        updateTime: Date.now(),
      }
      orders.set(ord.clientOrderId, ord)
      if (isMkt) {
        positions = [
          {
            symbol: req.symbol,
            side: 'LONG',
            qty: req.quantity,
            entryPrice: 95000,
            markPrice: 95000,
            unrealizedPnl: 0,
            leverage: 3,
          },
        ]
      }
      return ord
    },
    async placeProtectionOrder(req) {
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: 'algo_' + seq++,
        clientOrderId: req.clientAlgoId,
        isAlgo: true,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: 'NEW',
        origQty: req.quantity,
        executedQty: '0',
        avgPrice: '0',
        price: '0',
        stopPrice: req.triggerPrice,
        reduceOnly: true,
        updateTime: Date.now(),
      }
      orders.set(ord.clientOrderId, ord)
      return ord
    },
    async placeReduceOrder(req) {
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: req.type === 'LIMIT' ? 'NEW' : 'FILLED',
        origQty: req.quantity,
        executedQty: req.type === 'LIMIT' ? '0' : req.quantity,
        avgPrice: req.type === 'LIMIT' ? '0' : '95000',
        price: req.price || '0',
        stopPrice: '0',
        reduceOnly: true,
        updateTime: Date.now(),
      }
      orders.set(ord.clientOrderId, ord)
      if (req.type === 'MARKET') positions = []
      return ord
    },
    async queryOrder(req) {
      return (req.clientOrderId && orders.get(req.clientOrderId)) || null
    },
    async cancelOrder(req) {
      const ord = req.clientOrderId ? orders.get(req.clientOrderId) : null
      assert.ok(ord)
      if (ord.clientOrderId.startsWith('dshE') && failEntryCancelCount > 0) {
        failEntryCancelCount--
        // Exchange actually partially filled 0.004 BTC and order is STILL PARTIALLY_FILLED when cancel RPC errored!
        ord.status = 'PARTIALLY_FILLED'
        ord.executedQty = '0.004'
        ord.avgPrice = '94800'
        positions = [
          {
            symbol: 'BTCUSDT',
            side: 'LONG',
            qty: '0.004',
            entryPrice: 94800,
            markPrice: 95000,
            unrealizedPnl: 0.8,
            leverage: 3,
          },
        ]
        throw new Error('network error during entry cancel')
      }
      if (ord.clientOrderId.startsWith('dshCLS') && failCloseCancelCount > 0) {
        failCloseCancelCount--
        throw new Error('network error canceling 96000 limit close order')
      }
      ord.status = 'CANCELED'
      return { ...ord }
    },
  }

  const plans = new TradePlanManager(store, risk, mirror, () => port)

  // Part A (P0-3): cancelPlan() fails, queryOrder returns PARTIALLY_FILLED 0.004 BTC -> saves 0.004 AND attaches SL immediately!
  const p3 = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94800,
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r4-p0-3',
    thesis: 'Cancel fail partial fill',
  })
  failEntryCancelCount = 1
  await assert.rejects(() => plans.cancelPlan({ planId: p3.planId }), /撤销入场挂单未获确认/)
  const p3After = plans.getPlan(p3.planId)!
  assert.equal(p3After.filledQty, '0.004', 'Must persist 0.004 partial fill even when cancel threw')
  assert.equal(p3After.slCoveredQty, '0.004', 'Must attach STOP_MARKET covering 0.004 immediately')
  assert.equal(p3After.status, 'PROTECTED')

  // Cleanly close p3 so we can test Part B on BTCUSDT
  await plans.closePlan({ planId: p3.planId })
  assert.equal(plans.getPlan(p3.planId)?.status, 'CLOSED')

  // Part B (P0-4): Open 0.010 BTC, place 96000 LIMIT close, 94000 SL fills while canceling 96000 LIMIT close fails!
  const p4 = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 94000,
    strategyId: 'r4-p0-4',
    thesis: 'Orphan limit close test',
  })
  const withLimitClose = await plans.closePlan({
    planId: p4.planId,
    type: 'LIMIT',
    price: 96000,
  })
  const staleCloseCid = withLimitClose.closeClientId
  assert.ok(staleCloseCid)

  // Simulate 94000 SL fill while canceling 96000 LIMIT close fails across initial + immediate retry (network outage!)
  failCloseCancelCount = 2
  positions = []
  orders.get(withLimitClose.slClientId)!.status = 'FILLED'
  await plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: withLimitClose.slOrderId,
    clientOrderId: withLimitClose.slClientId,
    isAlgo: true,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'STOP_MARKET',
    status: 'FILLED',
    origQty: '0.010',
    executedQty: '0.010',
    avgPrice: '94000',
    price: '0',
    stopPrice: '94000',
    reduceOnly: true,
    realizedPnl: '-10',
    feeUsdt: '0.38',
    eventTime: Date.now(),
  })

  // Plan MUST enter EMERGENCY_CLOSING (NOT CLOSED!) and BLOCK any new BTCUSDT openPlan!
  const midP4 = plans.getPlan(p4.planId)!
  assert.equal(midP4.status, 'EMERGENCY_CLOSING')
  await assert.rejects(
    () =>
      plans.openPlan({
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryType: 'MARKET',
        quantity: '0.010',
        stopLossPrice: 93800,
        strategyId: 'r4-p0-4',
        thesis: 'Should be blocked while 96000 close order is still live',
      }),
    /未结清交易计划|未清理完毕的 dsh/,
  )

  // Next tick() retries canceling 96000 LIMIT close -> succeeds -> transitions to CLOSED!
  await plans.tick()
  assert.equal(orders.get(staleCloseCid)?.status, 'CANCELED')
  assert.equal(plans.getPlan(p4.planId)?.status, 'CLOSED')
})

test('[R4-P0-5] FINISHED 与 EMERGENCY_CLOSING 均遵守 15s 持仓传播保护期；getIncomeHistory 故障阻断新开仓但不阻断存量仓位对账补挂止损', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r4-p05-'))
  seedWorkspaceStrategies(dir, ['r4-p0-5'])
  const store = new Store(join(dir, 'p05.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const catalog = new NativeToolCatalog(allCatalogTools)
  let incomeBroken = false
  let tempEmptyPositions = true
  let algoSlStatus = 'NEW'
  let algoSeq = 100

  const fakeApi: Gateway = {
    account: 'acc-1',
    writable: true,
    catalog,
    async read(name: string) {
      if (name === 'futures_usds.futuresAccountBalanceV3') {
        return [{ asset: 'USDT', balance: '10000', availableBalance: '9500', crossUnPnl: '0' }]
      }
      if (name === 'futures_usds.positionInformationV3') {
        return tempEmptyPositions
          ? []
          : [
              {
                symbol: 'BTCUSDT',
                positionSide: 'BOTH',
                positionAmt: '0.004',
                entryPrice: '95000',
                markPrice: '95000',
                unRealizedProfit: '0',
                leverage: '3',
              },
            ]
      }
      if (name === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: false }
      if (name === 'futures_usds.currentAllOpenOrders') return []
      if (name === 'futures_usds.currentAllAlgoOpenOrders') return []
      if (name === 'futures_usds.symbolOrderBookTicker') {
        return { symbol: 'BTCUSDT', bidPrice: '94999', askPrice: '95001', time: Date.now() }
      }
      if (name === 'futures_usds.markPrice') {
        return { symbol: 'BTCUSDT', markPrice: '95000', lastFundingRate: '0.0001', time: Date.now() }
      }
      if (name === 'futures_usds.exchangeInformation') {
        return {
          symbols: [
            {
              symbol: 'BTCUSDT',
              filters: [
                { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
                { filterType: 'PRICE_FILTER', tickSize: '0.1' },
                { filterType: 'MIN_NOTIONAL', notional: '5' },
              ],
            },
            {
              symbol: 'ETHUSDT',
              filters: [
                { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
                { filterType: 'PRICE_FILTER', tickSize: '0.01' },
                { filterType: 'MIN_NOTIONAL', notional: '5' },
              ],
            },
          ],
        }
      }
      if (name === 'futures_usds.symbolConfiguration') {
        return [{ symbol: 'BTCUSDT', leverage: 3 }]
      }
      if (name === 'futures_usds.getIncomeHistory') {
        if (incomeBroken) throw new Error('getIncomeHistory upstream 503')
        return []
      }
      if (name === 'futures_usds.queryOrder') {
        return {
          symbol: 'BTCUSDT',
          orderId: 1,
          clientOrderId: 'entry1',
          side: 'BUY',
          positionSide: 'BOTH',
          type: 'MARKET',
          status: 'FILLED',
          origQty: '0.004',
          executedQty: '0.004',
          avgPrice: '95000',
          updateTime: Date.now(),
        }
      }
      if (name === 'futures_usds.queryAlgoOrder') {
        return {
          symbol: 'BTCUSDT',
          algoId: 99,
          clientAlgoId: 'sl1',
          side: 'SELL',
          positionSide: 'BOTH',
          type: 'STOP_MARKET',
          algoStatus: algoSlStatus,
          quantity: '0.004',
          actualQty: '0',
          triggerPrice: '93800',
          updateTime: Date.now(),
        }
      }
      return {}
    },
    async invoke(name: string, args: Record<string, any> = {}) {
      if (name === 'futures_usds.newOrder') {
        tempEmptyPositions = false
        return {
          symbol: 'BTCUSDT',
          orderId: 1,
          clientOrderId: args.newClientOrderId || 'entry1',
          side: args.side,
          positionSide: 'BOTH',
          type: args.type,
          status: 'FILLED',
          origQty: args.quantity,
          executedQty: args.quantity,
          avgPrice: '95000',
          updateTime: Date.now(),
        }
      }
      if (name === 'futures_usds.newAlgoOrder') {
        algoSlStatus = 'NEW'
        return {
          symbol: 'BTCUSDT',
          algoId: ++algoSeq,
          clientAlgoId: args.clientAlgoId,
          side: args.side,
          positionSide: 'BOTH',
          type: args.type,
          algoStatus: 'NEW',
          quantity: args.quantity,
          triggerPrice: args.triggerPrice,
          updateTime: Date.now(),
        }
      }
      return { status: 'CANCELED' }
    },
  }

  store.bindUID('acc-1', '888888')
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      cooldownMs: 0,
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 25,
      maxSymbolExposureUsdt: 5000,
      maxTotalExposureUsdt: 5000,
      workspacePath: dir,
    },
    { connected: true, uid: '888888' },
  )
  const live = new LiveUmGateway({ ...fakeApi, ready: true }, store, feeds, risk)
  const mirror = new WorkspaceMirror(store, () => dir)
  const plans = new TradePlanManager(store, risk, mirror, () => live)

  const plan = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.004',
    stopLossPrice: 93800,
    strategyId: 'r4-p0-5',
    thesis: '15s FINISHED grace + income outage resilience',
  })
  const firstSlOrderId = plan.slOrderId
  assert.equal(plan.status, 'PROTECTED')

  // 1) Within 15s of lastProtectedAt, SL reports FINISHED (actualQty = 0) AND positions temporarily empty -> MUST NOT mark CLOSED!
  algoSlStatus = 'FINISHED'
  tempEmptyPositions = true
  await plans.reconcileActiveEnv()
  assert.notEqual(plans.getPlan(plan.planId)?.status, 'CLOSED', 'Must respect 15s grace when FINISHED has actualQty=0 and empty pos')

  // 2) Position recovers WHILE getIncomeHistory is DOWN (503):
  //    - New openPlan on ETHUSDT fails closed (because daily loss cannot be verified)
  //    - Existing BTCUSDT reconcileActiveEnv SUCCEEDS ({ includeDailyPnl: false }) and re-attaches fresh STOP_MARKET!
  tempEmptyPositions = false
  incomeBroken = true
  mkdirSync(join(dir, 'strategies', 'eth-strat'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'eth-strat', 'v1.md'), '# eth\n')
  await assert.rejects(
    () =>
      plans.openPlan({
        symbol: 'ETHUSDT',
        side: 'LONG',
        entryType: 'MARKET',
        quantity: '0.01',
        stopLossPrice: 2900,
        strategyId: 'eth-strat',
        thesis: 'Blocked while income endpoint down',
      }),
    /getIncomeHistory|流水失败/,
  )

  await plans.reconcileActiveEnv()
  const recovered = plans.getPlan(plan.planId)!
  assert.equal(recovered.status, 'PROTECTED')
  assert.notEqual(recovered.slOrderId, firstSlOrderId, 'Must attach a brand-new STOP_MARKET despite getIncomeHistory 503')
})

test('[R4-P0-6 & Aligned A2] 同一 (symbol, side) 强制单计划 + 计划内顺势加仓 (add) + 分批减仓 (closePct) + 撤在途限价减仓单 (cancel_close) 全生命周期', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r4-a2-'))
  seedWorkspaceStrategies(dir, ['trend-scale'])
  const store = new Store(join(dir, 'a2.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  let px = 95000
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
    symbol,
    markPrice: px,
    bidPrice: px - 1,
    askPrice: px + 1,
    lastPrice: px,
    quoteTs: Date.now(),
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'paper',
      cooldownMs: 0,
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 25,
      maxSymbolExposureUsdt: 5000,
      maxTotalExposureUsdt: 5000,
      workspacePath: dir,
    },
    { connected: false },
  )
  const mirror = new WorkspaceMirror(store, () => dir)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  paper.onOrderEvent = (ev) => {
    void plans.handleOrderEvent(ev)
  }

  // 1) Initial entry: 0.010 BTC @ ~95000, SL = 93800 (risk ~13.1 USDT <= 25 USDT)
  const p1 = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 93800,
    takeProfitPrice: 99000,
    strategyId: 'trend-scale',
    thesis: 'Base trend position',
  })
  assert.equal(p1.status, 'PROTECTED')
  assert.equal(p1.filledQty, '0.01')
  assert.equal(p1.slCoveredQty, '0.01')

  // 2) Attempting a 2nd concurrent openPlan on BTCUSDT is strictly blocked -> must use action="add"!
  await assert.rejects(
    () =>
      plans.openPlan({
        symbol: 'BTCUSDT',
        side: 'LONG',
        entryType: 'MARKET',
        quantity: '0.005',
        stopLossPrice: 93800,
        strategyId: 'trend-scale',
        thesis: 'Duplicate open must fail',
      }),
    /未结清交易计划.*action="add"/,
  )

  // 3) Price rises to 96000; an oversized add WITHOUT tightening SL that would push combined SL loss > 25 USDT is blocked by RiskGuard!
  px = 96000
  await assert.rejects(
    () =>
      plans.addPlan({
        planId: p1.planId,
        entryType: 'MARKET',
        quantity: '0.010', // 0.01*(95020-93800) + 0.01*(96020-93800) + fees > 36 USDT > 25 USDT!
        thesis: 'Oversized add without SL tighten',
      }),
    /加仓后计划合并净止损亏损.*超过单笔风险上限/,
  )

  // 4) Valid scale-in add: tighten SL to 95100 (locking base risk!) + add 0.006 BTC @ ~96000 -> combined risk ~6.6 USDT <= 25 USDT!
  const afterAdd = await plans.addPlan({
    planId: p1.planId,
    entryType: 'MARKET',
    quantity: '0.006',
    stopLossPrice: 95100,
    thesis: 'Breakout pyramid + move SL above base entry',
  })
  assert.equal(afterAdd.status, 'PROTECTED')
  assert.equal(afterAdd.filledQty, '0.016')
  assert.equal(afterAdd.stopLossPrice, 95100)
  assert.equal(afterAdd.slCoveredQty, '0.016', 'STOP_MARKET must automatically expand to 0.016 BTC')
  assert.equal(afterAdd.tpCoveredQty, '0.016', 'TAKE_PROFIT_MARKET must automatically expand to 0.016 BTC')
  assert.ok(afterAdd.avgEntryPrice > 95350 && afterAdd.avgEntryPrice < 95450, 'Weighted avgEntryPrice across legs')

  // 5) Working LIMIT partial close (50% = 0.008 BTC @ 98000), then cancel_close before it fills!
  const withWorkingReduce = await plans.closePlan({
    planId: p1.planId,
    type: 'LIMIT',
    price: 98000,
    closePct: 50,
    reason: 'Stage 1 target order',
  })
  assert.ok(withWorkingReduce.closeClientId)
  assert.equal(withWorkingReduce.status, 'PROTECTED')
  assert.equal(withWorkingReduce.slCoveredQty, '0.016')

  const afterCancelClose = await plans.cancelCloseOrder({ planId: p1.planId })
  assert.equal(afterCancelClose.closeClientId, '')
  assert.equal(afterCancelClose.status, 'PROTECTED')
  assert.equal(afterCancelClose.slCoveredQty, '0.016', 'STOP_MARKET remains intact after cancel_close')

  // 6) Market partial scale-out (closePct: 50 -> 0.008 BTC @ ~96500) -> downsizes SL/TP to remaining 0.008 BTC!
  px = 96500
  const afterPartialClose = await plans.closePlan({
    planId: p1.planId,
    type: 'MARKET',
    closePct: 50,
    reason: 'Lock 50% profit at 96500',
  })
  assert.equal(afterPartialClose.status, 'PROTECTED')
  assert.equal(afterPartialClose.closedQty, '0.008')
  assert.equal(afterPartialClose.slCoveredQty, '0.008', 'STOP_MARKET must automatically downsize to remaining 0.008 BTC')
  assert.equal(afterPartialClose.tpCoveredQty, '0.008')

  // 7) Final full close of remaining 0.008 BTC @ ~97000 -> settles full 0.016 BTC and cancels protection orders!
  px = 97000
  const finalClosed = await plans.closePlan({
    planId: p1.planId,
    type: 'MARKET',
    reason: 'Exit remainder at 97000',
  })
  assert.equal(finalClosed.status, 'CLOSED')
  assert.equal(finalClosed.closedQty, '0.016')
  assert.ok(finalClosed.realizedPnl > 20)
  const snapEnd = await paper.getAccountSnapshot()
  assert.equal(snapEnd.positions.length, 0)
  assert.equal(snapEnd.openAlgoOrders.length, 0)
})

test('[R4-P0-7] 调杠杆期间收紧风控或行情超 10s 拦截、部分成交余单敞口预占、撤单 -32042 冻结与 queryOrder 权限错误不误触发平仓', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r4-p07-'))
  seedWorkspaceStrategies(dir, ['r4-p0-7', 'r4-eth'])
  const store = new Store(join(dir, 'p07.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      cooldownMs: 0,
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 25,
      maxSymbolExposureUsdt: 1200,
      maxTotalExposureUsdt: 1200,
      workspacePath: dir,
    },
    { connected: true, uid: '888888' },
  )
  const mirror = new WorkspaceMirror(store, () => dir)

  let quoteAgeOverrideMs = 0
  let onEnsureLeverage: (() => void) | null = null
  let throwMcp32042OnCancel = false
  let seq = 1
  const orders = new Map<string, UmOrder>()

  const port: UmExecutionPort = {
    env: 'live',
    accountKey: () => 'live:uid:888888',
    async getMarketQuote(symbol) {
      const px = symbol === 'ETHUSDT' ? 3000 : 95000
      return {
        symbol,
        markPrice: px,
        bidPrice: px - 1,
        askPrice: px + 1,
        lastPrice: px,
        quoteTs: Date.now() - quoteAgeOverrideMs,
        stepSize: '0.001',
        tickSize: '0.1',
        minQty: '0.001',
        minNotional: 5,
      }
    },
    async getAccountSnapshot() {
      return {
        env: 'live',
        accountKey: 'live:uid:888888',
        equityUsdt: 10000,
        availableUsdt: 9500,
        unrealizedPnlUsdt: 0,
        realizedTodayUsdt: 0,
        dailyNetPnlUsdt: 0,
        hedgeMode: false,
        defaultLeverage: 5,
        positions: [],
        // Intentionally omit partially-filled working order from REST openOrders to test local exposure reservation!
        openOrders: [],
        openAlgoOrders: [],
      }
    },
    async getSymbolLeverage() {
      return 5
    },
    async ensureLeverage(_s, lev) {
      onEnsureLeverage?.()
      return lev
    },
    async placeEntryOrder(req) {
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: req.type === 'LIMIT' ? 'PARTIALLY_FILLED' : 'FILLED',
        origQty: req.quantity,
        executedQty: req.type === 'LIMIT' ? '0.004' : req.quantity,
        avgPrice: String(req.symbol === 'ETHUSDT' ? 3000 : 95000),
        price: req.price || '0',
        stopPrice: '0',
        reduceOnly: false,
        updateTime: Date.now(),
      }
      orders.set(ord.clientOrderId, ord)
      return ord
    },
    async placeProtectionOrder(req) {
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: 'algo_' + seq++,
        clientOrderId: req.clientAlgoId,
        isAlgo: true,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: 'NEW',
        origQty: req.quantity,
        executedQty: '0',
        avgPrice: '0',
        price: '0',
        stopPrice: req.triggerPrice,
        reduceOnly: true,
        updateTime: Date.now(),
      }
      orders.set(ord.clientOrderId, ord)
      return ord
    },
    async placeReduceOrder(req) {
      return {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: 'FILLED',
        origQty: req.quantity,
        executedQty: req.quantity,
        avgPrice: '95000',
        price: '0',
        stopPrice: '0',
        reduceOnly: true,
        updateTime: Date.now(),
      }
    },
    async queryOrder(req) {
      return (req.clientOrderId && orders.get(req.clientOrderId)) || null
    },
    async cancelOrder(req) {
      if (throwMcp32042OnCancel) {
        const err: any = new Error('MCP error -32042: Additional verification required')
        err.code = -32042
        throw err
      }
      const ord = req.clientOrderId ? orders.get(req.clientOrderId) : null
      if (!ord) throw new ExchangeError('-2011', 'Unknown order', true)
      ord.status = 'CANCELED'
      return { ...ord }
    },
  }

  const notices: any[] = []
  const plans = new TradePlanManager(store, risk, mirror, () => port)
  plans.onWakeNotice = (n) => notices.push(n)

  // 1) Tightening maxRiskPerTradeUsdt from 25 -> 1 during ensureLeverage MUST abort openPlan!
  onEnsureLeverage = () => {
    risk.updateFromPanel({ maxRiskPerTradeUsdt: 1 }, { connected: true, uid: '888888' })
  }
  await assert.rejects(
    () =>
      plans.openPlan({
        symbol: 'BTCUSDT',
        side: 'LONG',
        leverage: 3, // triggers ensureLeverage (actual is 5)
        entryType: 'MARKET',
        quantity: '0.008',
        stopLossPrice: 93800,
        strategyId: 'r4-p0-7',
        thesis: 'Risk tightened mid-leverage',
      }),
    /超过上限 1 USDT/,
  )
  risk.updateFromPanel({ maxRiskPerTradeUsdt: 25 }, { connected: true, uid: '888888' })

  // 2) Quote aging > 10s during slow ensureLeverage MUST abort openPlan!
  onEnsureLeverage = () => {
    quoteAgeOverrideMs = 11_500
  }
  await assert.rejects(
    () =>
      plans.openPlan({
        symbol: 'BTCUSDT',
        side: 'LONG',
        leverage: 3,
        entryType: 'MARKET',
        quantity: '0.005',
        stopLossPrice: 93800,
        strategyId: 'r4-p0-7',
        thesis: 'Quote expired mid-leverage',
      }),
    /超过 10 秒/,
  )
  onEnsureLeverage = null
  quoteAgeOverrideMs = 0

  // 3) Partial limit fill (0.004 filled + 0.006 unfilled = 950 USDT total reserved, even when REST openOrders is empty!)
  //    Opening ETHUSDT for 535 USDT (950 + 535 = 1485 > 1200 cap) MUST be blocked!
  const partialBtc = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 95000,
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r4-p0-7',
    thesis: 'Partial fill remainder reservation',
  })
  assert.equal(partialBtc.status, 'PROTECTED')
  assert.equal(partialBtc.filledQty, '0.004')
  assert.equal(partialBtc.targetQty, '0.010')

  await assert.rejects(
    () =>
      plans.openPlan({
        symbol: 'ETHUSDT',
        side: 'LONG',
        entryType: 'MARKET',
        quoteUsdt: 535,
        stopLossPrice: 2900,
        strategyId: 'r4-eth',
        thesis: 'Would push total exposure to ~1485 > 1200',
      }),
    /总名义敞口.*超过总上限 1200/,
  )

  // 4) -32042 on cancelPlan MUST freeze autonomous trading (paused = true) + emit CRITICAL notice!
  throwMcp32042OnCancel = true
  await assert.rejects(() => plans.cancelPlan({ planId: partialBtc.planId }), /撤销入场挂单未获确认|-32042/)
  assert.equal(risk.config.paused, true)
  assert.ok(notices.some((n) => n.priority === 'CRITICAL' && n.detail?.code === -32042))

  // 5) LiveUmGateway.queryOrder rethrows permission error (-2015) instead of returning null!
  store.bindUID('acc-1', '888888')
  const catalog = new NativeToolCatalog(allCatalogTools)
  const errGateway = new LiveUmGateway(
    {
      account: 'acc-1',
      ready: true,
      writable: true,
      catalog,
      async read() {
        throw new Error('APIError(code=-2015): Invalid API-key, IP, or permissions for action.')
      },
      async invoke() {
        return {}
      },
    },
    store,
    feeds,
    risk,
  )
  await assert.rejects(
    () => errGateway.queryOrder({ symbol: 'BTCUSDT', clientOrderId: 'sl_1', isAlgo: true }),
    /-2015/,
  )
})

test('[R4-IV & Aligned A1] k.x 严格收盘确认（拒绝延迟修正前抢跑）、零合成历史资金费率替代、以及 5m 衍生指标 90s 延迟重试窗口', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r4-a1-'))
  const store = new Store(join(dir, 'a1.sqlite'))

  // Build 220 deterministic closed 15m bars + 4h higherBars
  const nowBase = Math.floor(Date.now() / 900_000) * 900_000
  const buildRawKlines = (count: number, stepSec: number, lastClose: number, endOffsetBars = 1) =>
    Array.from({ length: count }, (_, idx) => {
      const openMs = nowBase - (count - 1 - idx + endOffsetBars) * stepSec * 1000
      const closeMs = openMs + stepSec * 1000 - 1
      const c = idx === count - 1 ? lastClose : 90000 + idx * 30
      return [openMs, String(c - 10), String(c + 25), String(c - 20), String(c), '120', closeMs, '11000000', 100, '75', '7000000', '0']
    })

  let derivPublished = false
  let rest15mRaw = buildRawKlines(220, 900, 96800, 1) // bars[219].end = nowBase - 1
  const rest4hRaw = buildRawKlines(220, 14400, 96500, 1)

  const feeds = new Feeds(store, async (url: string) => {
    if (url.includes('interval=4h')) return rest4hRaw
    if (url.includes('/klines')) return rest15mRaw
    if (url.includes('openInterestHist')) {
      if (!derivPublished) return []
      return Array.from({ length: 60 }, (_, idx) => ({
        timestamp: nowBase - (60 - idx) * 300_000,
        sumOpenInterest: String(10000 + idx * 80),
      }))
    }
    if (url.includes('globalLongShortAccountRatio')) {
      if (!derivPublished) return []
      return Array.from({ length: 60 }, (_, idx) => ({
        timestamp: nowBase - (60 - idx) * 300_000,
        longShortRatio: '0.82',
      }))
    }
    if (url.includes('/fapi/v1/fundingRate')) {
      if (!derivPublished) return []
      return [{ fundingTime: nowBase - 3600_000, fundingRate: '-0.0002', markPrice: '96500' }]
    }
    return []
  })

  // Stub detail() socket so no real outbound WS opens
  const detailEvents = new Map<string, any>()
  ;(feeds as any).detail = function (m: string, s: string, i: string, mark = false) {
    const key = [m, s, i, mark].join(':')
    if (!this.details.has(key)) {
      this.details.set(key, {
        at: Date.now(),
        events: detailEvents,
        socket: { close() {}, last: Date.now() },
      })
    }
    return this.details.get(key)
  }

  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'paper', workspacePath: dir }, { connected: false })
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
    symbol,
    markPrice: 96800,
    bidPrice: 96799,
    askPrice: 96801,
    lastPrice: 96800,
    quoteTs: Date.now(),
    fundingRate: -0.0002, // Real-time quote fundingRate present, while historical funding series is empty!
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 0)

  t.after(() => {
    hooks.shutdown()
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  // 1) IV-4: Missing historical funding series MUST return score = null (matching Engine 100%, NEVER fabricating from quote.fundingRate!)
  const chart0 = await feeds.chart({ market: 'um', symbol: 'BTCUSDT', interval: '15m', stream: false })
  const hChart0 = await feeds.chart({ market: 'um', symbol: 'BTCUSDT', interval: '4h', stream: false })
  const oiMetrics = Array.from({ length: 60 }, (_, idx) => ({
    ts: nowBase - (60 - idx) * 300_000,
    oi: 10000 + idx * 80,
    ratio: 0.82,
  }))
  const engNoFunding = new Engine({ bars: chart0.bars, higher: hChart0.bars, metrics: oiMetrics, funding: [] }, preset('composite', false))
  let lastFrameNoFunding: any
  for (const b of chart0.bars) lastFrameNoFunding = engNoFunding.step(b)
  assert.equal(lastFrameNoFunding.scores.long, null)

  const hookNoFunding = evaluateHookExpr(
    { side: 'long', all: [{ key: 'score', op: 'gte', value: 58 }] },
    {
      symbol: 'BTCUSDT',
      closedBars: chart0.bars,
      higherBars: hChart0.bars,
      metrics: oiMetrics,
      funding: [],
      quote: { lastPrice: 96800, markPrice: 96800, fundingRate: -0.0002 },
    },
  )
  assert.equal(hookNoFunding.hit, false, 'Must NOT fabricate historical funding from quote.fundingRate')
  assert.equal(hookNoFunding.pendingCapitalData, true)

  // 2) IV-3: k.x === false (`forming === true`) MUST block premature bar-close trigger even after Date.now() > bar.end!
  const wickHook = await hooks.manage(
    {
      action: 'create',
      kind: 'dsl',
      symbol: 'BTCUSDT',
      interval: '15m',
      once: true,
      onBarClose: true,
      prompt: 'Wait for k.x=true confirmed close',
      spec: [{ key: 'close', op: 'gt', value: 97000 }], // Top-level Rule[] array directly in manage()!
    },
    'sess-r4',
  )
  // Advance to a new bar [nowBase .. nowBase + 899_999] where unsealed WS k (k.x=false) temporarily spikes to 97500,
  // then final exchange close (k.x=true) settles at 96700 (< 97000)!
  const newBarOpenMs = nowBase
  const newBarCloseMs = nowBase + 900_000 - 1
  rest15mRaw = [...rest15mRaw, [newBarOpenMs, '96800', '97600', '96600', '97500', '150', newBarCloseMs, '14000000', 120, '80', '8000000', '0']]
  feeds.evictCache('/klines')
  detailEvents.set('kTime', Date.now())
  detailEvents.set('k', {
    time: Math.floor(newBarOpenMs / 1000),
    end: newBarCloseMs,
    open: 96800,
    high: 97600,
    low: 96600,
    close: 97500,
    volume: 150,
    forming: true, // k.x === false!
  } satisfies Bar)

  await hooks.tick(newBarCloseMs + 500) // Local clock is 500ms past bar.end, while k.x is still false!
  assert.equal(hooks.getHook(wickHook.hook.id)?.status, 'active', 'Must NOT fire while k.x === false (forming=true)')
  assert.equal(hooks.listOutbox().length, 0)

  // Exchange now emits final k.x = true revised close at 96700 (< 97000)!
  detailEvents.set('kTime', Date.now())
  detailEvents.set('k', {
    time: Math.floor(newBarOpenMs / 1000),
    end: newBarCloseMs,
    open: 96800,
    high: 97600,
    low: 96600,
    close: 96700,
    volume: 160,
    forming: false, // k.x === true!
  } satisfies Bar)
  await hooks.tick(newBarCloseMs + 1200)
  assert.equal(hooks.getHook(wickHook.hook.id)?.status, 'active', 'Revised close 96700 < 97000 must not trigger')
  assert.equal(hooks.listOutbox().length, 0)
  await hooks.manage({ action: 'remove', id: wickHook.hook.id })

  // 3) IV-2: 5m derivatives delayed at bar close -> do NOT advance lastBarTime within 90s -> fire as soon as derivatives publish!
  rest15mRaw = buildRawKlines(220, 900, 96800, 1)
  detailEvents.clear()
  feeds.evictCache('')
  derivPublished = false

  const scoreHook = await hooks.manage(
    {
      action: 'create',
      kind: 'dsl',
      symbol: 'BTCUSDT',
      interval: '15m',
      once: true,
      onBarClose: true,
      prompt: 'Score >= 58 with delayed 5m derivatives',
      spec: { side: 'long', all: [{ key: 'score', op: 'gte', value: 58 }] },
    },
    'sess-score',
  )
  const initialLastBar = scoreHook.hook.lastBarTime

  // New bar [nowBase .. nowBase + 899_999] seals with k.x = true, while derivatives are NOT YET published at T + 3s!
  const scoreBarRaw = [newBarOpenMs, '96800', '97300', '96750', '97250', '260', newBarCloseMs, '25000000', 200, '180', '18000000', '0']
  rest15mRaw = [...rest15mRaw, scoreBarRaw]
  feeds.evictCache('')
  detailEvents.set('kTime', Date.now())
  detailEvents.set('k', {
    time: Math.floor(newBarOpenMs / 1000),
    end: newBarCloseMs,
    open: 96800,
    high: 97300,
    low: 96750,
    close: 97250,
    volume: 260,
    quote: 25000000,
    buy: 18000000,
    forming: false,
  } satisfies Bar)

  await hooks.tick(newBarCloseMs + 3_000)
  const afterFirstTick = hooks.getHook(scoreHook.hook.id)!
  assert.equal(afterFirstTick.status, 'active')
  assert.equal(afterFirstTick.lastBarTime, initialLastBar, 'Must NOT lock out bar while derivatives are still pending (<90s)')
  assert.match(afterFirstTick.lastEvalDetail, /pending_derivatives/)

  // 18s later (T + 21s < 90s), 5m OI + LongShortRatio + Funding publish!
  derivPublished = true
  // Also advance OI metrics to cover newBarCloseMs
  const origGetData = (feeds as any).getData
  ;(feeds as any).getData = async (url: string) => {
    if (url.includes('openInterestHist')) {
      return Array.from({ length: 60 }, (_, idx) => ({
        timestamp: newBarCloseMs + 1 - (60 - idx) * 300_000,
        sumOpenInterest: String(10000 + idx * 120),
      }))
    }
    if (url.includes('globalLongShortAccountRatio')) {
      return Array.from({ length: 60 }, (_, idx) => ({
        timestamp: newBarCloseMs + 1 - (60 - idx) * 300_000,
        longShortRatio: '0.78',
      }))
    }
    return origGetData(url)
  }

  await hooks.tick(newBarCloseMs + 21_000)
  const afterSecondTick = hooks.getHook(scoreHook.hook.id)!
  assert.equal(afterSecondTick.status, 'triggered', 'Must trigger once delayed 5m derivatives arrive within 90s window')
  assert.equal(hooks.listOutbox().length, 1)
})

test('[R4-V-Misc] 平仓多笔分拆手续费+回执前抢先手续费+trades.jsonl 同步+不同价格均价 96600、断流部分成交后撤平仓单对账、开仓中重置模拟盘、巡检中删除 Hook 不复活、外部撤止损 CRITICAL 告警与公开 Schema 校验', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r4-misc-'))
  seedWorkspaceStrategies(dir, ['r4-fee'])
  const store = new Store(join(dir, 'misc.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      cooldownMs: 0,
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 25,
      maxSymbolExposureUsdt: 5000,
      maxTotalExposureUsdt: 5000,
      workspacePath: dir,
    },
    { connected: true, uid: '888888' },
  )
  const mirror = new WorkspaceMirror(store, () => dir)

  let seq = 1
  const orders = new Map<string, UmOrder>()
  let positions: UmAccountSnapshot['positions'] = []
  let onBeforeReduceReturn: ((clientOrderId: string) => Promise<void>) | null = null
  let reduceReturnStatus: 'FILLED' | 'NEW' = 'FILLED'

  const port: UmExecutionPort = {
    env: 'live',
    accountKey: () => 'live:uid:888888',
    async getMarketQuote(symbol) {
      return {
        symbol,
        markPrice: 95000,
        bidPrice: 94999,
        askPrice: 95001,
        lastPrice: 95000,
        quoteTs: Date.now(),
        stepSize: '0.001',
        tickSize: '0.1',
        minQty: '0.001',
        minNotional: 5,
      }
    },
    async getAccountSnapshot(symbol?: string) {
      return {
        env: 'live',
        accountKey: 'live:uid:888888',
        equityUsdt: 10000,
        availableUsdt: 9500,
        unrealizedPnlUsdt: 0,
        realizedTodayUsdt: 0,
        dailyNetPnlUsdt: 0,
        hedgeMode: false,
        defaultLeverage: 3,
        positions: symbol ? positions.filter((p) => p.symbol === symbol) : positions,
        openOrders: [...orders.values()].filter((o) => !o.isAlgo && ['NEW', 'PARTIALLY_FILLED'].includes(o.status)),
        openAlgoOrders: [...orders.values()].filter((o) => o.isAlgo && o.status === 'NEW'),
      }
    },
    async getSymbolLeverage() {
      return 3
    },
    async ensureLeverage(_s, lev) {
      return lev
    },
    async placeEntryOrder(req) {
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: 'MARKET',
        status: 'FILLED',
        origQty: req.quantity,
        executedQty: req.quantity,
        avgPrice: '95000',
        price: '0',
        stopPrice: '0',
        reduceOnly: false,
        updateTime: Date.now(),
      }
      orders.set(ord.clientOrderId, ord)
      positions = [
        {
          symbol: req.symbol,
          side: 'LONG',
          qty: req.quantity,
          entryPrice: 95000,
          markPrice: 95000,
          unrealizedPnl: 0,
          leverage: 3,
        },
      ]
      return ord
    },
    async placeProtectionOrder(req) {
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: 'algo_' + seq++,
        clientOrderId: req.clientAlgoId,
        isAlgo: true,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: 'NEW',
        origQty: req.quantity,
        executedQty: '0',
        avgPrice: '0',
        price: '0',
        stopPrice: req.triggerPrice,
        reduceOnly: true,
        updateTime: Date.now(),
      }
      orders.set(ord.clientOrderId, ord)
      return ord
    },
    async placeReduceOrder(req) {
      if (onBeforeReduceReturn) {
        await onBeforeReduceReturn(req.clientOrderId)
      }
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: 'cls_' + seq++,
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: reduceReturnStatus,
        origQty: req.quantity,
        executedQty: reduceReturnStatus === 'FILLED' ? req.quantity : '0',
        avgPrice: reduceReturnStatus === 'FILLED' ? '96600' : '0',
        price: req.price || '0',
        stopPrice: '0',
        reduceOnly: true,
        updateTime: Date.now(),
      }
      orders.set(ord.clientOrderId, ord)
      if (reduceReturnStatus === 'FILLED') positions = []
      return ord
    },
    async queryOrder(req) {
      return (req.clientOrderId && orders.get(req.clientOrderId)) || null
    },
    async cancelOrder(req) {
      const ord = req.clientOrderId ? orders.get(req.clientOrderId) : null
      if (ord) ord.status = 'CANCELED'
      return ord || ({ status: 'CANCELED' } as any)
    },
  }

  const wakeNotices: any[] = []
  const plans = new TradePlanManager(store, risk, mirror, () => port)
  plans.onWakeNotice = (n) => wakeNotices.push(n)

  // 1) External SL cancel MUST emit CRITICAL alert upon re-attachment!
  const pA = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r4-fee',
    thesis: 'External SL cancel critical alert + multi-fill close fees',
  })
  wakeNotices.length = 0
  orders.get(pA.slClientId)!.status = 'CANCELED'
  await plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: pA.slOrderId,
    clientOrderId: pA.slClientId,
    isAlgo: true,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'STOP_MARKET',
    status: 'CANCELED',
    origQty: '0.010',
    executedQty: '0',
    avgPrice: '0',
    price: '0',
    stopPrice: '93800',
    reduceOnly: true,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })
  assert.equal(plans.getPlan(pA.planId)?.status, 'PROTECTED')
  assert.ok(
    wakeNotices.some((n) => n.priority === 'CRITICAL' && /原止损单被外部撤销/.test(n.summary)),
    'External SL cancel must emit CRITICAL wakeup alert',
  )

  // 2) Close with WS Fill #1 (0.19 USDT fee) arriving BEFORE placeReduceOrder HTTP resolves,
  //    followed by WS Fill #2 (0.285 USDT fee) arriving AFTER placeReduceOrder marked CLOSED -> total 0.475 USDT in SQLite AND trades.jsonl!
  let pendingWs1: Promise<void> | null = null
  let capturedCloseCid = ''
  onBeforeReduceReturn = async (closeCid) => {
    capturedCloseCid = closeCid
    // Dispatch WS event BEFORE HTTP placeReduceOrder returns!
    pendingWs1 = plans.handleOrderEvent({
      env: 'live',
      accountKey: 'live:uid:888888',
      symbol: 'BTCUSDT',
      orderId: 'ws_cls_1',
      clientOrderId: closeCid,
      isAlgo: false,
      side: 'SELL',
      positionSide: 'BOTH',
      orderType: 'MARKET',
      status: 'PARTIALLY_FILLED',
      origQty: '0.010',
      executedQty: '0.004',
      avgPrice: '96000',
      price: '0',
      stopPrice: '0',
      reduceOnly: true,
      realizedPnl: '4',
      feeUsdt: '0.19',
      eventTime: Date.now(),
    })
  }
  await plans.closePlan({ planId: pA.planId })
  await pendingWs1
  // Now send 2nd split fill commission event AFTER plan is already CLOSED!
  await plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: 'ws_cls_1',
    clientOrderId: capturedCloseCid,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'MARKET',
    status: 'FILLED',
    origQty: '0.010',
    executedQty: '0.010',
    avgPrice: '96600',
    price: '0',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '12',
    feeUsdt: '0.285',
    eventTime: Date.now(),
  })
  onBeforeReduceReturn = null

  const closedA = plans.getPlan(pA.planId)!
  assert.equal(closedA.closeFeeUsdt, 0.475, 'Must accumulate both 0.19 + 0.285 = 0.475 USDT close fees')
  assert.equal(closedA.feeUsdt, 0.475)
  const jsonlLines = readFileSync(join(dir, 'records', 'trades.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  const mirroredA = jsonlLines.find((r) => r.planId === pA.planId)
  assert.equal(mirroredA.feeUsdt, 0.475, 'records/trades.jsonl must be synced in-place with late commissions')

  // 3) Multi-price LIMIT close fills (0.004 @ 96000, then 0.006 @ 97000 -> cumulative o.ap = 96600) MUST record avgExitPrice = 96600 (NOT 96360)!
  //    Also verify offline 0.006 partial fill + CANCELED reconciliation!
  reduceReturnStatus = 'NEW'
  const pB = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r4-fee',
    thesis: 'Multi-price avgExitPrice 96600',
  })
  const pBClosing = await plans.closePlan({ planId: pB.planId, type: 'LIMIT', price: 96000 })
  await plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: pBClosing.closeOrderId,
    clientOrderId: pBClosing.closeClientId,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'PARTIALLY_FILLED',
    origQty: '0.010',
    executedQty: '0.004',
    avgPrice: '96000',
    price: '96000',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '0',
    feeUsdt: '0.19',
    eventTime: Date.now(),
  })
  orders.get(pBClosing.closeClientId)!.status = 'FILLED'
  positions = []
  await plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: pBClosing.closeOrderId,
    clientOrderId: pBClosing.closeClientId,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'FILLED',
    origQty: '0.010',
    executedQty: '0.010',
    avgPrice: '96600', // 0.004*96000 + 0.006*97000 = 966 / 0.010 = 96600
    price: '96000',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '0',
    feeUsdt: '0.285',
    eventTime: Date.now(),
  })
  const closedB = plans.getPlan(pB.planId)!
  assert.equal(closedB.status, 'CLOSED')
  assert.equal(closedB.avgExitPrice, 96600, 'avgExitPrice must be exact 96600, not double-weighted 96360')
  assert.equal(closedB.realizedPnl, 16, '(96600 - 95000) * 0.010 = 16 USDT exact')
  assert.equal(closedB.feeUsdt, 0.475)

  // Offline partial close (0.006) + CANCELED during stream disconnect -> reconcileSinglePlan settles 0.006 and resizes SL to 0.004!
  const pC = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r4-fee',
    thesis: 'Offline partial close then canceled',
  })
  const pCClosing = await plans.closePlan({ planId: pC.planId, type: 'LIMIT', price: 96500 })
  const clsOrd = orders.get(pCClosing.closeClientId)!
  clsOrd.status = 'CANCELED'
  clsOrd.executedQty = '0.006'
  clsOrd.avgPrice = '96500'
  positions[0].qty = '0.004'

  await plans.reconcileActiveEnv()
  const afterRecC = plans.getPlan(pC.planId)!
  assert.equal(afterRecC.closedQty, '0.006')
  assert.equal(afterRecC.closeClientId, '')
  assert.equal(afterRecC.slCoveredQty, '0.004')
  assert.equal(afterRecC.status, 'PROTECTED')

  // 4) Paper reset WHILE placeEntryOrder is awaiting getMarketQuote -> rejects stale entry & leaves 0 positions!
  let releaseQuote: (() => void) | null = null
  let holdFirstQuote = true
  const paper = new PaperUmGateway(store, feeds, async (symbol) => {
    if (holdFirstQuote) {
      holdFirstQuote = false
      await new Promise<void>((r) => {
        releaseQuote = r
      })
    }
    return {
      symbol,
      markPrice: 95000,
      bidPrice: 94999,
      askPrice: 95001,
      lastPrice: 95000,
      quoteTs: Date.now(),
      stepSize: '0.001',
      tickSize: '0.1',
      minQty: '0.001',
      minNotional: 5,
    }
  })
  const inflightEntry = paper.placeEntryOrder({
    symbol: 'BTCUSDT',
    side: 'BUY',
    positionSide: 'BOTH',
    type: 'MARKET',
    quantity: '0.010',
    clientOrderId: 'dshE_race_reset',
  })
  await new Promise((r) => setTimeout(r, 15))
  await paper.reset(10000)
  releaseQuote!()
  await assert.rejects(() => inflightEntry, /已重置/)
  assert.equal((await paper.getAccountSnapshot()).positions.length, 0)

  // 5) Deleting Hook while HookEngine.tick() is awaiting buildEvalInput -> stays 'removed' (never resurrected to 'active')!
  risk.updateFromPanel({ mode: 'paper', workspacePath: dir }, { connected: false })
  ;(feeds as any).detail = function (m: string, s: string, i: string, mark = false) {
    const key = [m, s, i, mark].join(':')
    if (!this.details.has(key)) {
      this.details.set(key, { at: Date.now(), events: new Map(), socket: { close() {}, last: Date.now() } })
    }
    return this.details.get(key)
  }
  let releaseChart: (() => void) | null = null
  let blockNextChart = false
  feeds.chart = async () => {
    if (blockNextChart) {
      blockNextChart = false
      await new Promise<void>((r) => {
        releaseChart = r
      })
    }
    return {
      bars: [
        { time: 1734000000, end: 1734000899000, open: 95000, high: 95100, low: 94900, close: 95050, volume: 100 },
      ],
      live: true,
      mark: undefined,
    }
  }
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 0)
  const hk = await hooks.manage(
    {
      action: 'create',
      kind: 'price',
      symbol: 'BTCUSDT',
      onBarClose: true, // this fixture explicitly stalls the chart read
      prompt: 'Delete mid-tick test',
      spec: { rule: 'above', threshold: 99000 },
    },
    'sess-del',
  )
  blockNextChart = true
  const tickPromise = hooks.tick()
  await new Promise((r) => setTimeout(r, 15))
  await hooks.manage({ action: 'remove', id: hk.hook.id })
  releaseChart!()
  await tickPromise
  assert.equal(hooks.getHook(hk.hook.id)?.status, 'removed', 'Deleted hook must NOT be resurrected to active by in-flight tick')
  hooks.shutdown()

  // 6) Verify public tool schemas expose add, cancel_close, closePct, closedAfterPlanId, and top-level array spec!
  const tpSchema = tradePlanSchema()
  assert.ok(tpSchema.properties.action.enum.includes('add'))
  assert.ok(tpSchema.properties.action.enum.includes('cancel_close'))
  assert.ok(tpSchema.properties.closePct)
  assert.ok(tpSchema.properties.closedAfterPlanId)
  const hmSchema = hookManageSchema()
  assert.ok(Array.isArray(hmSchema.properties.spec.anyOf), 'hook_manage spec schema must allow both object and array')
})
