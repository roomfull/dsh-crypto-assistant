import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { RiskGuard } from '../src/host/riskGuard'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { ExchangeError } from '../src/host/catalog'
import type {
  UmAccountSnapshot,
  UmExecutionPort,
  UmMarketQuote,
  UmOrder,
  UmOrderEvent,
} from '../src/host/autoGateway'

function createMockLiveHarness(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-plan-fsm-'))
  mkdirSync(join(dir, 'strategies', 'um-trend-pullback'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'um-trend-pullback', 'v1.md'), '# um-trend-pullback v1\n')
  const store = new Store(join(dir, 'test.sqlite'))
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    { mode: 'live', workspacePath: dir, maxRiskPerTradeUsdt: 100, maxSymbolExposureUsdt: 2500, maxTotalExposureUsdt: 5000 },
    {
      connected: true,
      uid: '888888',
    },
  )
  const mirror = new WorkspaceMirror(store, () => dir)

  let seq = 1
  let markPrice = 95000
  let symbolLeverage = 3
  let positions: UmAccountSnapshot['positions'] = []
  const orders = new Map<string, UmOrder>()
  const calls: string[] = []

  let onBeforeEntryReturn: ((order: UmOrder) => Promise<void> | void) | undefined
  let failEntryAmbiguousOnce = false
  let failProtectionCode: string | null = null

  const port: UmExecutionPort = {
    env: 'live',
    accountKey: () => 'live:uid:888888',
    async getMarketQuote(symbol: string): Promise<UmMarketQuote> {
      return {
        symbol,
        markPrice,
        bidPrice: markPrice - 1,
        askPrice: markPrice + 1,
        lastPrice: markPrice,
        quoteTs: Date.now(),
        stepSize: '0.001',
        tickSize: '0.1',
        minQty: '0.001',
        minNotional: 5,
      }
    },
    async getAccountSnapshot(): Promise<UmAccountSnapshot> {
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
        positions,
        openOrders: [...orders.values()].filter((o) => !o.isAlgo && ['NEW', 'PARTIALLY_FILLED'].includes(o.status)),
        openAlgoOrders: [...orders.values()].filter((o) => o.isAlgo && o.status === 'NEW'),
      }
    },
    async getSymbolLeverage() {
      return symbolLeverage
    },
    async ensureLeverage(_sym, lev) {
      symbolLeverage = lev
      calls.push(`ensureLeverage:${_sym}:${lev}`)
      return symbolLeverage
    },
    async placeEntryOrder(req): Promise<UmOrder> {
      calls.push('placeEntry:' + req.clientOrderId)
      const created: UmOrder = {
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
        price: req.price || String(markPrice),
        stopPrice: '0',
        reduceOnly: false,
        updateTime: Date.now(),
      }
      orders.set(created.clientOrderId, created)
      if (failEntryAmbiguousOnce) {
        failEntryAmbiguousOnce = false
        created.status = 'FILLED'
        created.executedQty = req.quantity
        created.avgPrice = req.price || String(markPrice)
        positions = [{ symbol: req.symbol, side: req.side === 'BUY' ? 'LONG' : 'SHORT', qty: req.quantity, entryPrice: Number(created.avgPrice), markPrice, unrealizedPnl: 0, leverage: 3 }]
        throw new ExchangeError('-1007', 'Timeout waiting for response from backend server. Send status unknown.', false)
      }
      if (onBeforeEntryReturn) {
        await onBeforeEntryReturn(created)
      }
      return { ...created }
    },
    async placeProtectionOrder(req): Promise<UmOrder> {
      calls.push(`placeProt:${req.type}:${req.quantity}@${req.triggerPrice}`)
      if (failProtectionCode) {
        throw new ExchangeError(failProtectionCode, 'Order would immediately trigger.', true)
      }
      const algo: UmOrder = {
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
      orders.set(algo.clientOrderId, algo)
      return algo
    },
    async placeReduceOrder(req): Promise<UmOrder> {
      calls.push(`placeReduce:${req.type}:${req.quantity}`)
      positions = []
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
        avgPrice: String(markPrice),
        price: '0',
        stopPrice: '0',
        reduceOnly: true,
        updateTime: Date.now(),
      }
    },
    async queryOrder(req): Promise<UmOrder | null> {
      calls.push('query:' + (req.clientOrderId || req.orderId))
      if (req.clientOrderId && orders.has(req.clientOrderId)) return { ...orders.get(req.clientOrderId)! }
      for (const o of orders.values()) if (req.orderId && o.orderId === req.orderId) return { ...o }
      return null
    },
    async cancelOrder(req): Promise<UmOrder> {
      calls.push('cancel:' + (req.clientOrderId || req.orderId))
      const found =
        (req.clientOrderId ? orders.get(req.clientOrderId) : undefined) ??
        [...orders.values()].find((o) => o.orderId === req.orderId)
      if (!found) throw new ExchangeError('-2011', 'Unknown order', true)
      found.status = 'CANCELED'
      return { ...found }
    },
  }

  const plans = new TradePlanManager(store, risk, mirror, () => port)
  return {
    store,
    risk,
    plans,
    port,
    orders,
    calls,
    setMarkPrice: (px: number) => {
      markPrice = px
    },
    setPositions: (p: UmAccountSnapshot['positions']) => {
      positions = p
    },
    setBeforeEntryReturn: (fn?: (o: UmOrder) => Promise<void> | void) => {
      onBeforeEntryReturn = fn
    },
    triggerAmbiguousEntryTimeoutOnce: () => {
      failEntryAmbiguousOnce = true
    },
    setFailProtectionCode: (code: string | null) => {
      failProtectionCode = code
    },
  }
}

test('[P0-4a] 订单在 HTTP 返回及 Hook 注册前即由私有流推送成交，仍立即自动挂妥 STOP_MARKET 保护单', async (t) => {
  const h = createMockLiveHarness(t)
  h.setBeforeEntryReturn(async (entryOrder) => {
    // WebSocket push arrives BEFORE placeEntryOrder returns (and returning snapshot still says 'NEW')!
    const wsFill: UmOrderEvent = {
      env: 'live',
      accountKey: 'live:uid:888888',
      symbol: 'BTCUSDT',
      orderId: entryOrder.orderId,
      clientOrderId: entryOrder.clientOrderId,
      isAlgo: false,
      side: 'BUY',
      positionSide: 'BOTH',
      orderType: 'LIMIT',
      status: 'FILLED',
      origQty: entryOrder.origQty,
      executedQty: entryOrder.origQty,
      avgPrice: '94800',
      price: '94800',
      stopPrice: '0',
      reduceOnly: false,
      realizedPnl: '0',
      feeUsdt: '0.47',
      eventTime: Date.now(),
    }
    h.setPositions([{ symbol: 'BTCUSDT', side: 'LONG', qty: entryOrder.origQty, entryPrice: 94800, markPrice: 95000, unrealizedPnl: 2, leverage: 3 }])
    await h.plans.handleOrderEvent(wsFill)
  })

  const plan = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94800,
    quantity: '0.01',
    stopLossPrice: 93800,
    strategyId: 'um-trend-pullback',
    thesis: 'race condition test',
  })

  assert.equal(plan.status, 'PROTECTED')
  assert.equal(Number(plan.filledQty), 0.01)
  assert.ok(plan.slOrderId, 'STOP_MARKET must already be placed locally')
  assert.equal(Number(plan.slCoveredQty), 0.01)
})

test('[P0-4b] 入场提交超时(-1007状态未知)绝不重复下单，自动按 clientOrderId 回查对账并补挂止损', async (t) => {
  const h = createMockLiveHarness(t)
  h.triggerAmbiguousEntryTimeoutOnce()

  const plan = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94900,
    quantity: '0.01',
    stopLossPrice: 93900,
    strategyId: 'um-trend-pullback',
    thesis: 'timeout reconciliation test',
  })

  const entryPlacements = h.calls.filter((c) => c.startsWith('placeEntry:'))
  assert.equal(entryPlacements.length, 1, 'Must NEVER submit duplicate entry order on -1007 timeout')
  assert.ok(h.calls.some((c) => c.startsWith('query:dshE')), 'Must query order by clientOrderId')
  assert.equal(plan.status, 'PROTECTED')
  assert.ok(plan.slOrderId)
})

test('[P0-4c] 部分成交自动挂部分止损；保护单失败(-2021)且模型完全离线时自动执行市价紧急平仓兜底', async (t) => {
  const h = createMockLiveHarness(t)
  const alerts: string[] = []
  h.plans.onAlert = (msg) => alerts.push(msg)

  const plan = await h.plans.openPlan({
    symbol: 'ETHUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 3000,
    quantity: '0.1',
    stopLossPrice: 2920,
    strategyId: 'um-trend-pullback',
    thesis: 'partial fill & emergency flatten',
  })
  assert.equal(plan.status, 'ENTRY_WORKING')

  // 1) Partial fill 0.04 -> automatically places STOP_MARKET for 0.04 without any LLM
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'ETHUSDT',
    orderId: plan.entryOrderId,
    clientOrderId: plan.entryClientId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'PARTIALLY_FILLED',
    origQty: '0.100',
    executedQty: '0.040',
    avgPrice: '3000',
    price: '3000',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0.06',
    eventTime: Date.now(),
  })
  const afterPartial = h.plans.getPlan(plan.planId)!
  assert.equal(afterPartial.status, 'PROTECTED')
  assert.equal(Number(afterPartial.slCoveredQty), 0.04)

  // 2) Remaining 0.06 fills during flash crash where price already pierced below 2920 -> SL throws -2021!
  h.setFailProtectionCode('-2021')
  h.setMarkPrice(2900)
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'ETHUSDT',
    orderId: plan.entryOrderId,
    clientOrderId: plan.entryClientId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'FILLED',
    origQty: '0.100',
    executedQty: '0.100',
    avgPrice: '3000',
    price: '3000',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0.09',
    eventTime: Date.now(),
  })

  const afterCrash = h.plans.getPlan(plan.planId)!
  assert.equal(afterCrash.status, 'CLOSED')
  assert.equal(afterCrash.closeReason, 'EMERGENCY_STOP_FALLBACK')
  assert.ok(h.calls.some((c) => c.startsWith('placeReduce:MARKET:0.1')))
  assert.equal(alerts.length, 1)
})

test('[P0-4d] 重启后 reconcileActiveEnv 核对实际持仓与条件挂单，自动为脱保仓位补挂止损', async (t) => {
  const h = createMockLiveHarness(t)
  const plan = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 96000,
    quantity: '0.01',
    stopLossPrice: 97000,
    strategyId: 'um-trend-pullback',
    thesis: 'restart reconcile test',
  })
  assert.equal(plan.status, 'ENTRY_WORKING')

  // Simulate exchange filling the entry order while DSH was closed (no WS event received)
  const storedEntry = h.orders.get(plan.entryClientId)!
  storedEntry.status = 'FILLED'
  storedEntry.executedQty = '0.010'
  storedEntry.avgPrice = '96000'
  h.setPositions([
    { symbol: 'BTCUSDT', side: 'SHORT', qty: '0.010', entryPrice: 96000, markPrice: 95800, unrealizedPnl: 2, leverage: 3 },
  ])

  // Restart TradePlanManager on same SQLite DB
  const restartedPlans = new TradePlanManager(h.store, h.risk, new WorkspaceMirror(h.store, () => ''), () => h.port)
  const rec = await restartedPlans.reconcileActiveEnv()
  assert.equal(rec.checked, 1)
  const recovered = restartedPlans.getPlan(plan.planId)!
  assert.equal(recovered.status, 'PROTECTED')
  assert.equal(Number(recovered.filledQty), 0.01)
  assert.ok(recovered.slOrderId, 'Must automatically place missing STOP_MARKET upon startup reconciliation')
})
