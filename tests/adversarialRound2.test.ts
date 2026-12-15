import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { Assistant } from '../src/host/assistant'
import { RiskGuard } from '../src/host/riskGuard'
import { LiveUmGateway, type UmAccountSnapshot, type UmExecutionPort, type UmOrder } from '../src/host/autoGateway'
import { PaperUmGateway } from '../src/host/paperUm'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { evaluateHookExpr, validateHookExpr } from '../src/host/hookDsl'
import { HookEngine } from '../src/host/hooks'
import { parseUmStreamAccountUpdate } from '../src/host/fillRecorder'
import { isVerifiedReadOnlyTool } from '../src/host/readOnlyCatalog'
import { ExchangeError, NativeToolCatalog, type Tool } from '../src/host/catalog'
import type { Gateway } from '../src/host/rules'
import type { Bar } from '../src/market/analysis'

const allCatalogTools: Tool[] = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))

function makeCustomPortHarness(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-adv-r2-'))
  for (const sid of [
    'r2-p0-1',
    'r2-p0-2',
    'r2-p0-2b',
    'r2-p0-3',
    'r2-p0-5',
    'r2-p0-6',
    'r2-p0-8a',
    'r2-p0-8b',
    'r2-freshness',
    'r2-timeout',
  ]) {
    mkdirSync(join(dir, 'strategies', sid), { recursive: true })
    writeFileSync(join(dir, 'strategies', sid, 'v1.md'), `# ${sid} v1\n`)
  }
  const store = new Store(join(dir, 'r2.sqlite'))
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
      maxDailyLossUsdt: 60,
      workspacePath: dir,
    },
    { connected: true, uid: '888888' },
  )
  const mirror = new WorkspaceMirror(store, () => dir)

  let seq = 1
  let markPrice = 95000
  let quoteAgeOffsetMs = 0
  let positions: UmAccountSnapshot['positions'] = []
  const orders = new Map<string, UmOrder>()

  let nextReduceResultOverride: ((req: any) => UmOrder) | null = null
  let nextCancelResultOverride: ((req: any, existing: UmOrder) => UmOrder) | null = null
  let failTpPlacementOnce = false
  let onQueryEntryHook: ((entry: UmOrder) => void) | null = null
  let customSnapshotProvider: (() => UmAccountSnapshot) | null = null
  let leverageDelayMs = 0

  const port: UmExecutionPort = {
    env: 'live',
    accountKey: () => 'live:uid:888888',
    async getMarketQuote(symbol) {
      return {
        symbol,
        markPrice,
        bidPrice: markPrice - 1,
        askPrice: markPrice + 1,
        lastPrice: markPrice,
        quoteTs: Date.now() - quoteAgeOffsetMs,
        stepSize: '0.001',
        tickSize: '0.1',
        minQty: '0.001',
        minNotional: 5,
      }
    },
    async getAccountSnapshot() {
      if (customSnapshotProvider) return customSnapshotProvider()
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
      return 3
    },
    async ensureLeverage(_sym, lev) {
      if (leverageDelayMs > 0) await new Promise((r) => setTimeout(r, leverageDelayMs))
      return lev
    },
    async placeEntryOrder(req) {
      const filled = req.type === 'MARKET'
      const o: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: filled ? 'FILLED' : 'NEW',
        origQty: req.quantity,
        executedQty: filled ? req.quantity : '0',
        avgPrice: filled ? String(markPrice) : '0',
        price: req.price || String(markPrice),
        stopPrice: '0',
        reduceOnly: false,
        updateTime: Date.now(),
      }
      orders.set(o.clientOrderId, o)
      if (filled) {
        positions = [
          {
            symbol: req.symbol,
            side: req.side === 'BUY' ? 'LONG' : 'SHORT',
            qty: req.quantity,
            entryPrice: markPrice,
            markPrice,
            unrealizedPnl: 0,
            leverage: 3,
          },
        ]
      }
      return { ...o }
    },
    async placeProtectionOrder(req) {
      if (req.type === 'TAKE_PROFIT_MARKET' && failTpPlacementOnce) {
        failTpPlacementOnce = false
        throw new ExchangeError('-2021', 'TP trigger invalid', true)
      }
      const o: UmOrder = {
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
      orders.set(o.clientOrderId, o)
      return { ...o }
    },
    async placeReduceOrder(req) {
      if (nextReduceResultOverride) {
        const fn = nextReduceResultOverride
        nextReduceResultOverride = null
        const custom = fn(req)
        orders.set(custom.clientOrderId, custom)
        return { ...custom }
      }
      const filled = req.type === 'MARKET'
      const o: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: filled ? 'FILLED' : 'NEW',
        origQty: req.quantity,
        executedQty: filled ? req.quantity : '0',
        avgPrice: filled ? String(markPrice) : '0',
        price: req.price || String(markPrice),
        stopPrice: '0',
        reduceOnly: true,
        updateTime: Date.now(),
      }
      orders.set(o.clientOrderId, o)
      if (filled) positions = []
      return { ...o }
    },
    async queryOrder({ clientOrderId, orderId }) {
      for (const o of orders.values()) {
        if ((clientOrderId && o.clientOrderId === clientOrderId) || (orderId && o.orderId === orderId)) {
          if (!o.isAlgo && onQueryEntryHook) onQueryEntryHook(o)
          return { ...o }
        }
      }
      return null
    },
    async cancelOrder({ clientOrderId, orderId }) {
      for (const o of orders.values()) {
        if ((clientOrderId && o.clientOrderId === clientOrderId) || (orderId && o.orderId === orderId)) {
          if (nextCancelResultOverride) {
            const fn = nextCancelResultOverride
            nextCancelResultOverride = null
            const updated = fn({ clientOrderId, orderId }, o)
            orders.set(o.clientOrderId, updated)
            return { ...updated }
          }
          o.status = 'CANCELED'
          return { ...o }
        }
      }
      throw new ExchangeError('-2011', 'Unknown order sent.', true)
    },
  }

  const plans = new TradePlanManager(store, risk, mirror, () => port)
  return {
    dir,
    store,
    risk,
    mirror,
    port,
    plans,
    orders,
    setMarkPrice: (px: number) => (markPrice = px),
    setQuoteAgeOffsetMs: (ms: number) => (quoteAgeOffsetMs = ms),
    setPositions: (p: UmAccountSnapshot['positions']) => (positions = p),
    getPositions: () => positions,
    setNextReduceOverride: (fn: ((req: any) => UmOrder) | null) => (nextReduceResultOverride = fn),
    setNextCancelOverride: (fn: ((req: any, existing: UmOrder) => UmOrder) | null) => (nextCancelResultOverride = fn),
    setFailTpPlacementOnce: (v: boolean) => (failTpPlacementOnce = v),
    setOnQueryEntryHook: (fn: ((entry: UmOrder) => void) | null) => (onQueryEntryHook = fn),
    setCustomSnapshotProvider: (fn: (() => UmAccountSnapshot) | null) => (customSnapshotProvider = fn),
    setLeverageDelayMs: (ms: number) => (leverageDelayMs = ms),
  }
}

test('[R2-P0-1] 平仓仅部分成交 (0.003/0.010) 或紧急平仓 EXPIRED(0) 时绝不误撤止损标 CLOSED，且支持 LIMIT 限价平仓', async (t) => {
  const h = makeCustomPortHarness(t)
  const p = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 93500, // risk ~15 + fee < 25
    strategyId: 'r2-p0-1',
    thesis: 'partial close safety',
  })
  assert.equal(p.status, 'PROTECTED')

  // Simulate market close filling only 0.003 of 0.010 BTC!
  h.setPositions([{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.007', entryPrice: 95000, markPrice: 95200, unrealizedPnl: 1.4, leverage: 3 }])
  h.setNextReduceOverride((req) => ({
    symbol: req.symbol,
    orderId: '9001',
    clientOrderId: req.clientOrderId,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    type: 'MARKET',
    status: 'EXPIRED',
    origQty: '0.010',
    executedQty: '0.003',
    avgPrice: '95200',
    price: '0',
    stopPrice: '0',
    reduceOnly: true,
    updateTime: Date.now(),
  }))

  const afterPartialClose = await h.plans.closePlan({ planId: p.planId })
  assert.equal(afterPartialClose.status, 'PROTECTED', 'Remaining 0.007 BTC must stay PROTECTED, never prematurely CLOSED!')
  assert.equal(afterPartialClose.closedQty, '0.003')
  assert.equal(afterPartialClose.slCoveredQty, '0.007', 'Stop-loss must resize to cover remaining 0.007 BTC')
  const activeSl = h.orders.get(afterPartialClose.slClientId)!
  assert.equal(activeSl.status, 'NEW')
  assert.equal(activeSl.origQty, '0.007')

  // Optional LIMIT close order stays working while keeping 0.007 SL active until filled!
  const afterLimitClose = await h.plans.closePlan({ planId: p.planId, type: 'LIMIT', price: 96000 })
  assert.equal(afterLimitClose.status, 'PROTECTED')
  assert.equal(h.orders.get(afterLimitClose.slClientId)?.status, 'NEW', 'SL must remain active while LIMIT close order is working')

  // Now LIMIT close fills remaining 0.007 -> plan transitions to CLOSED and cancels SL!
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: afterLimitClose.closeOrderId,
    clientOrderId: afterLimitClose.closeClientId,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'FILLED',
    origQty: '0.007',
    executedQty: '0.007',
    avgPrice: '96000',
    price: '96000',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '7',
    feeUsdt: '0.13',
    eventTime: Date.now(),
  })
  const fullyClosed = h.plans.getPlan(p.planId)!
  assert.equal(fullyClosed.status, 'CLOSED')
  assert.equal(h.orders.get(afterLimitClose.slClientId)?.status, 'CANCELED')
})

test('[R2-P0-2] cancelPlan 撤单回执带成交量 (0.004) 立即转 PROTECTED 补挂止损；closePlan 撤入场单失败绝不假标 CANCELED', async (t) => {
  const h = makeCustomPortHarness(t)
  const p = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94800,
    quantity: '0.010',
    stopLossPrice: 93500,
    strategyId: 'r2-p0-2',
    thesis: 'cancel vs fill race',
  })
  assert.equal(p.filledQty, '0')

  // Cancel receipt reveals 0.004 BTC already filled right as cancel landed!
  h.setPositions([{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.004', entryPrice: 94800, markPrice: 94800, unrealizedPnl: 0, leverage: 3 }])
  h.setNextCancelOverride((_req, existing) => ({
    ...existing,
    status: 'CANCELED',
    executedQty: '0.004',
    avgPrice: '94800',
  }))

  const afterRaceCancel = await h.plans.cancelPlan({ planId: p.planId })
  assert.equal(afterRaceCancel.status, 'PROTECTED', 'Must NOT mark CANCELED when cancel receipt shows 0.004 BTC filled!')
  assert.equal(afterRaceCancel.filledQty, '0.004')
  assert.equal(afterRaceCancel.slCoveredQty, '0.004')
  assert.equal(h.orders.get(afterRaceCancel.slClientId)?.status, 'NEW')

  // Second check: unfilled entry order where cancelOrder throws AND exchange still shows order as NEW -> closePlan MUST throw!
  const p2 = await h.plans.openPlan({
    symbol: 'ETHUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 3000,
    quantity: '0.1',
    stopLossPrice: 2900,
    strategyId: 'r2-p0-2b',
    thesis: 'close cancel failure check',
  })
  h.setNextCancelOverride(() => {
    throw Error('Simulated cancel network failure while order stays NEW')
  })
  await assert.rejects(h.plans.closePlan({ planId: p2.planId }), /仍处于 NEW/)
  assert.equal(h.plans.getPlan(p2.planId)?.status, 'ENTRY_WORKING', 'Local plan must stay ENTRY_WORKING when exchange order is still NEW')
})

test('[R2-P0-3] 对账过程中入场单刚成交并挂好止损，即便持仓快照暂未刷新也绝不误撤刚挂好的止损单', async (t) => {
  const h = makeCustomPortHarness(t)
  const p = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94900,
    quantity: '0.010',
    stopLossPrice: 93500,
    strategyId: 'r2-p0-3',
    thesis: 'reconcile stale snapshot race',
  })
  assert.equal(p.status, 'ENTRY_WORKING')

  // Simulate race: getAccountSnapshot returns empty positions (lagging REST), while queryOrder(entry) sees FILLED 0.010 BTC!
  h.setPositions([])
  h.setOnQueryEntryHook((entry) => {
    entry.status = 'FILLED'
    entry.executedQty = '0.010'
    entry.avgPrice = '94900'
  })

  await h.plans.reconcileActiveEnv()
  const afterRec = h.plans.getPlan(p.planId)!
  assert.equal(afterRec.status, 'PROTECTED', 'Reconcile must NOT close plan with RECONCILED_POSITION_FLAT in the cycle entry just filled!')
  assert.equal(afterRec.slCoveredQty, '0.01')
  assert.equal(h.orders.get(afterRec.slClientId)?.status, 'NEW', 'Newly placed SL must NOT be canceled by reconcile!')
})

test('[R2-P0-4 & P0-7] 活跃计划强阻断模式切换并返回四项计数；保存普通配置禁改绑实盘 UID 且断网可紧急暂停', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-adv-p047-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  // Setup Paper mode with 1 filled protected plan + 1 unfilled limit plan
  app.paperUm.setQuoteProvider((symbol) => ({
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
  }))
  await app.panel('quantConfig', { mode: 'paper', cooldownMs: 0, maxSymbolExposureUsdt: 5000, maxTotalExposureUsdt: 5000 })

  const p1 = await app.query('trade_plan', {
    action: 'open',
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.01',
    stopLossPrice: 93500,
    strategyId: 's1',
    thesis: 'holding plan',
  })
  const p2 = await app.query('trade_plan', {
    action: 'open',
    symbol: 'ETHUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 2800,
    quantity: '0.05',
    stopLossPrice: 2700,
    strategyId: 's2',
    thesis: 'unfilled entry plan',
  })

  // Attempt to switch Paper -> Manual while plans are active -> MUST strongly block without canceling or closing!
  const blockRes = (await app.panel('quantConfig', { mode: 'manual' })) as any
  assert.equal(blockRes.blockedByActivePlans, true)
  assert.equal(blockRes.counts.holdingPlans, 1)
  assert.equal(blockRes.counts.unfilledEntryOrders, 1)
  assert.equal(blockRes.counts.activeStopOrders, 1)
  assert.equal(app.risk.config.mode, 'paper', 'Mode must remain unchanged when blocked')
  assert.equal(app.plans.getPlan(p1.planId)?.status, 'PROTECTED')
  assert.equal(app.plans.getPlan(p2.planId)?.status, 'ENTRY_WORKING')

  // Close & cancel plans -> mode switch now succeeds!
  await app.query('trade_plan', { action: 'close', planId: p1.planId })
  await app.query('trade_plan', { action: 'cancel', planId: p2.planId })
  const switched = (await app.panel('quantConfig', { mode: 'manual' })) as any
  assert.equal(switched.mode, 'manual')

  // P0-7: Activate Live with UID 888888, then switch connected account to UID 999999 and update maxDailyWakeups -> boundLiveUid MUST stay 888888!
  app.risk.updateFromPanel({ mode: 'live' }, { connected: true, uid: '888888' })
  assert.equal(app.risk.config.boundLiveUid, '888888')

  const afterSaveOnDifferentUid = app.risk.updateFromPanel({ maxDailyWakeups: 50 }, { connected: true, uid: '999999' })
  assert.equal(afterSaveOnDifferentUid.boundLiveUid, '888888', 'Ordinary config save must NEVER rebind boundLiveUid to 999999!')

  // Disconnected state MUST still allow emergency pause (paused: true)!
  const pausedWhileOffline = app.risk.updateFromPanel({ paused: true }, { connected: false })
  assert.equal(pausedWhileOffline.paused, true)

  // Unpausing while connected to mismatched UID 999999 MUST be rejected!
  assert.throws(() => app.risk.updateFromPanel({ paused: false }, { connected: true, uid: '999999' }), /不一致/)
})

test('[R2-P0-5 & P0-9] modify_protection 单笔最大风险硬上限、暂停期并发锁内防放宽、分步落盘及外部撤止损秒级自动补挂', async (t) => {
  const h = makeCustomPortHarness(t)
  const p = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010', // @ 95000, SL @ 93800 -> risk ~12 + 0.95 = 12.95 <= 25 USDT
    stopLossPrice: 93800,
    takeProfitPrice: 98000,
    strategyId: 'r2-p0-5',
    thesis: 'modify protection risk cap & race',
  })

  // 1) Attempt to widen SL to 50200 (loss = 448 USDT >> 25 USDT maxRiskPerTradeUsdt) -> MUST reject!
  await assert.rejects(
    h.plans.modifyProtection({ planId: p.planId, stopLossPrice: 50200 }),
    /超过上限 25 USDT/,
  )

  // 2) Simultaneous SL + TP update where new SL succeeds & old SL is canceled, then TP throws -> DB MUST keep new SL!
  const oldSlCid = p.slClientId
  h.setFailTpPlacementOnce(true)
  await assert.rejects(
    h.plans.modifyProtection({ planId: p.planId, stopLossPrice: 94000, takeProfitPrice: 99000 }),
    /TP trigger invalid/,
  )
  const afterPartialMod = h.plans.getPlan(p.planId)!
  assert.equal(afterPartialMod.stopLossPrice, 94000)
  assert.notEqual(afterPartialMod.slClientId, oldSlCid, 'DB must persist new SL client ID even when subsequent TP update fails!')
  assert.equal(h.orders.get(afterPartialMod.slClientId)?.status, 'NEW')

  // 3) Pause trading and fire two CONCURRENT modifyProtection calls: 94000 -> 94500 and 94000 -> 94100.
  // Second call would loosen 94500 -> 94100 and MUST be rejected once serialized inside planLock!
  h.risk.setPaused(true)
  const [r1, r2] = await Promise.allSettled([
    h.plans.modifyProtection({ planId: p.planId, stopLossPrice: 94500 }),
    h.plans.modifyProtection({ planId: p.planId, stopLossPrice: 94100 }),
  ])
  assert.equal(r1.status, 'fulfilled')
  assert.equal(r2.status, 'rejected', 'Concurrent looser SL must fail after first call tightens SL to 94500')
  assert.equal(h.plans.getPlan(p.planId)?.stopLossPrice, 94500)
  h.risk.setPaused(false)

  // 4) External cancellation of active SL order -> handleOrderEvent MUST immediately re-attach a new STOP_MARKET!
  const currentSl = h.plans.getPlan(p.planId)!
  h.orders.get(currentSl.slClientId)!.status = 'CANCELED'
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: currentSl.slOrderId,
    clientOrderId: currentSl.slClientId,
    isAlgo: true,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'STOP_MARKET',
    status: 'CANCELED',
    origQty: '0.01',
    executedQty: '0',
    avgPrice: '0',
    price: '0',
    stopPrice: '94500',
    reduceOnly: true,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })
  const healed = h.plans.getPlan(p.planId)!
  assert.equal(healed.status, 'PROTECTED')
  assert.notEqual(healed.slClientId, currentSl.slClientId, 'External SL cancel must immediately place a replacement SL order!')
  assert.equal(h.orders.get(healed.slClientId)?.status, 'NEW')
})

test('[R2-P0-6 & P0-8] 条件开仓单与 RECONCILING 在途单纳入总敞口预占；-32042 自动冻结告警及改杠杆期间点暂停中止发单', async (t) => {
  const h = makeCustomPortHarness(t)
  h.risk.updateFromPanel({ maxTotalExposureUsdt: 1200, maxSymbolExposureUsdt: 1200 }, { connected: true, uid: '888888' })

  // 1) Inject an existing non-reduceOnly conditional entry order (950 USDT notional) in openAlgoOrders -> opening another 500 USDT must fail!
  h.setCustomSnapshotProvider(() => ({
    env: 'live',
    accountKey: 'live:uid:888888',
    equityUsdt: 10000,
    availableUsdt: 9500,
    unrealizedPnlUsdt: 0,
    realizedTodayUsdt: 0,
    dailyNetPnlUsdt: 0,
    hedgeMode: false,
    defaultLeverage: 3,
    positions: [],
    openOrders: [],
    openAlgoOrders: [
      {
        symbol: 'BTCUSDT',
        orderId: 'algo_entry_1',
        clientOrderId: 'manual_cond_entry',
        isAlgo: true,
        side: 'BUY',
        positionSide: 'BOTH',
        type: 'STOP_MARKET',
        status: 'NEW',
        origQty: '0.010', // 0.01 * 95000 = 950 USDT
        executedQty: '0',
        avgPrice: '0',
        price: '0',
        stopPrice: '95000',
        reduceOnly: false,
        updateTime: Date.now(),
      },
    ],
  }))

  await assert.rejects(
    h.plans.openPlan({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'LIMIT',
      entryPrice: 94000,
      quantity: '0.005', // +470 USDT -> 1420 > 1200!
      stopLossPrice: 93000,
      strategyId: 'r2-p0-6',
      thesis: 'algo entry exposure check',
    }),
    /总名义敞口|累计名义敞口/,
  )
  h.setCustomSnapshotProvider(null)

  // 2) Turn on paused=true DURING async ensureLeverage -> placeEntryOrder MUST abort!
  h.setLeverageDelayMs(40)
  const pendingOpen = h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94000,
    quantity: '0.005',
    leverage: 2, // triggers ensureLeverage (actual is 3)
    stopLossPrice: 93000,
    strategyId: 'r2-p0-8a',
    thesis: 'pause during leverage change',
  })
  setTimeout(() => h.risk.setPaused(true), 10)
  await assert.rejects(pendingOpen, /已触发紧急暂停/)
  assert.equal(h.orders.size, 0, 'No entry order may be sent if emergency pause occurred during leverage adjustment')
  h.risk.setPaused(false)
  h.setLeverageDelayMs(0)

  // 3) Simulate MCP -32042 extra verification error -> auto-freezes paused=true & emits CRITICAL notice, blocking 2nd open!
  const notices: any[] = []
  h.plans.onWakeNotice = (n) => notices.push(n)
  const origPlaceEntry = h.port.placeEntryOrder.bind(h.port)
  let entryAttempts = 0
  h.port.placeEntryOrder = async (req) => {
    entryAttempts++
    if (entryAttempts === 1) {
      const err: any = new Error('币安要求额外验证 · -32042，未自动重发')
      err.mcpCode = -32042
      throw err
    }
    return origPlaceEntry(req)
  }

  const firstAttemptPlan = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94000,
    quantity: '0.005',
    stopLossPrice: 93000,
    strategyId: 'r2-p0-8b',
    thesis: '-32042 freeze check',
  })
  assert.equal(h.risk.config.paused, true, '-32042 must automatically set paused = true!')
  assert.equal(notices.some((n) => n.priority === 'CRITICAL' && n.detail?.code === -32042), true)
  // And since queryOrder found no order on exchange, firstAttemptPlan reconciled cleanly to REJECTED!
  assert.equal(firstAttemptPlan.status, 'REJECTED')

  await assert.rejects(
    h.plans.openPlan({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'LIMIT',
      entryPrice: 94000,
      quantity: '0.005',
      stopLossPrice: 93000,
      strategyId: 'r2-p0-8b',
      thesis: 'second open must be frozen',
    }),
    /紧急暂停/,
  )
  assert.equal(entryAttempts, 1, 'Second openPlan must be blocked before calling placeEntryOrder')
})

test('[R2-P1-All] 部分成交超时撤余单、getIncomeHistory 真实日账单熔断、未知工具禁信 readOnlyHint、<10s 行情、Hook 跨环境/flush/并发/0ms 持久化与 ACCOUNT_UPDATE', async (t) => {
  // 1) Unknown tool with readOnlyHint=true MUST default-deny (return false)
  assert.equal(isVerifiedReadOnlyTool('futures_usds.brandNewUnknownTool', { readOnlyHint: true }, false), false)
  assert.equal(isVerifiedReadOnlyTool('futures_usds.markPrice', { readOnlyHint: true }, false), true)

  // 2) parseUmStreamAccountUpdate parses ACCOUNT_UPDATE symbols
  const acctEv = parseUmStreamAccountUpdate(
    { e: 'ACCOUNT_UPDATE', E: 1734000000000, a: { m: 'ORDER', P: [{ s: 'BTCUSDT', pa: '0' }] } },
    'live:uid:888888',
  )
  assert.deepEqual(acctEv?.symbols, ['BTCUSDT'])

  // 3) Quote age >= 10_000ms (e.g. 11_000ms) MUST be rejected by <10s freshness check!
  const h = makeCustomPortHarness(t)
  h.setQuoteAgeOffsetMs(11_000)
  await assert.rejects(
    h.plans.openPlan({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.002',
      stopLossPrice: 94000,
      strategyId: 'r2-freshness',
      thesis: '11s stale quote check',
    }),
    /超过 10 秒/,
  )
  h.setQuoteAgeOffsetMs(0)

  // 4) Partial fill enters PROTECTED, then expiresAt passes -> tick() MUST cancel remaining unfilled entry order!
  const partialPlan = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94800,
    quantity: '0.010',
    stopLossPrice: 93500,
    unfilledTimeoutSec: 15,
    strategyId: 'r2-timeout',
    thesis: 'partial fill remainder timeout',
  })
  h.orders.get(partialPlan.entryClientId)!.status = 'PARTIALLY_FILLED'
  h.orders.get(partialPlan.entryClientId)!.executedQty = '0.004'
  h.orders.get(partialPlan.entryClientId)!.avgPrice = '94800'
  h.setPositions([{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.004', entryPrice: 94800, markPrice: 94900, unrealizedPnl: 0.4, leverage: 3 }])
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: partialPlan.entryOrderId,
    clientOrderId: partialPlan.entryClientId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'PARTIALLY_FILLED',
    origQty: '0.010',
    executedQty: '0.004',
    avgPrice: '94800',
    price: '94800',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0.1',
    eventTime: Date.now(),
  })
  assert.equal(h.plans.getPlan(partialPlan.planId)?.status, 'PROTECTED')

  // Advance past expiresAt -> tick() cancels remaining 0.006 while keeping 0.004 PROTECTED!
  await h.plans.tick(Date.now() + 25_000)
  const afterTimeout = h.plans.getPlan(partialPlan.planId)!
  assert.equal(afterTimeout.status, 'PROTECTED')
  assert.equal(afterTimeout.targetQty, '0.004')
  assert.equal(h.orders.get(partialPlan.entryClientId)?.status, 'CANCELED')

  // 5) LiveUmGateway getIncomeHistory whole-account daily loss circuit breaker (manual loss -52 + funding -10 = -62 <= -60!)
  const catalog = new NativeToolCatalog(allCatalogTools)
  const mockLiveApi: Gateway = {
    account: 'g1',
    catalog,
    writable: true,
    async read(tool: string) {
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: false }
      if (tool === 'futures_usds.futuresAccountBalanceV3') return [{ asset: 'USDT', balance: '5000', availableBalance: '5000' }]
      if (tool === 'futures_usds.positionInformationV3') return []
      if (tool === 'futures_usds.currentAllOpenOrders') return []
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return []
      if (tool === 'futures_usds.getIncomeHistory') {
        return [
          { tranId: 1, asset: 'USDT', incomeType: 'TRANSFER', income: '1000', time: Date.now() - 1000 }, // transfer ignored!
          { tranId: 2, asset: 'USDT', incomeType: 'REALIZED_PNL', income: '-52.5', time: Date.now() - 900 },
          { tranId: 3, asset: 'USDT', incomeType: 'FUNDING_FEE', income: '-8.2', time: Date.now() - 800 },
          { tranId: 4, asset: 'USDT', incomeType: 'COMMISSION', income: '-1.3', time: Date.now() - 700 },
        ]
      }
      return []
    },
    async invoke() {
      return {}
    },
  }
  h.store.bindUID('g1', '888888')
  const liveGw = new LiveUmGateway(mockLiveApi, h.store, new Feeds(h.store, async () => []), h.risk)
  const liveSnap = await liveGw.getAccountSnapshot()
  assert.equal(liveSnap.realizedTodayUsdt, -62, 'getIncomeHistory must sum PnL + funding + commission while ignoring TRANSFER')
  assert.equal(h.risk.isCircuitBroken(liveSnap.dailyNetPnlUsdt), true)

  // 6) HookEngine: 0ms durable TRADE outbox, cross-env silence in manual mode, missing sessions.flush fail-closed, concurrent tick() once-only
  const feeds = new Feeds(h.store, async () => [])
  t.after(() => feeds.stop())
  const paper = new PaperUmGateway(h.store, feeds, (symbol) => ({
    symbol,
    markPrice: 96000,
    bidPrice: 95999,
    askPrice: 96001,
    lastPrice: 96000,
    quoteTs: Date.now(),
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))
  h.risk.updateFromPanel({ mode: 'paper' }, { connected: false })
  const hooks = new HookEngine(h.store, feeds, h.risk, h.plans, h.mirror, () => paper, undefined, 3000)
  t.after(() => hooks.shutdown())

  // Host WITHOUT sessions.flush -> must stay 'pending', never falsely 'delivered'!
  hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') {
        return {
          get: (sid: string) => ({
            id: sid,
            status: 'idle',
            session: { id: sid },
            inbox: { nextTurn: [], nextStep: [] },
            followup() {},
          }),
        }
      }
      return undefined
    },
  })

  // TRADE wakeup with 3000ms coalesce window MUST exist in SQLite hook_outbox IMMEDIATELY at 0ms!
  hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-dur',
    priority: 'TRADE',
    summary: 'Immediate durable trade fill',
    detail: { fill: 1 },
  })
  assert.equal(hooks.listOutbox().length, 1, 'TRADE event must be persisted to SQLite at 0ms without waiting 3s in memory!')

  await hooks.processOutbox(Date.now() + 5000)
  assert.equal(hooks.listOutbox()[0].status, 'pending', 'Missing sessions.flush must fail closed and keep item pending')
  assert.match(hooks.listOutbox()[0].lastError, /sessions\.flush/)

  // Concurrent overlapping hooks.tick() on a once:true price hook -> MUST produce at most 1 wakeup!
  await hooks.manage(
    {
      action: 'create',
      kind: 'price',
      symbol: 'BTCUSDT',
      once: true,
      prompt: 'Concurrent tick test',
      spec: { rule: 'above', threshold: 95000 },
    },
    'sess-conc',
  )
  await Promise.all([hooks.tick(), hooks.tick(), hooks.tick()])
  assert.equal(hooks.listOutbox().filter((o) => o.sessionId === 'sess-conc').length, 1, 'Overlapping tick() calls must trigger once:true hook only once!')

  // Order hook in Paper must NOT fire after switching to manual!
  await hooks.manage(
    {
      action: 'create',
      kind: 'order',
      symbol: 'BTCUSDT',
      prompt: 'Paper order hook',
      spec: { events: ['FILLED'] },
    },
    'sess-order-env',
  )
  h.risk.updateFromPanel({ mode: 'manual' }, { connected: false })
  hooks.handleOrderEvent({
    env: 'paper',
    accountKey: 'paper:default',
    symbol: 'BTCUSDT',
    orderId: '999',
    clientOrderId: 'c999',
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'MARKET',
    status: 'FILLED',
    origQty: '0.01',
    executedQty: '0.01',
    avgPrice: '96000',
    price: '96000',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0.1',
    eventTime: Date.now(),
  })
  assert.equal(hooks.listOutbox().filter((o) => o.sessionId === 'sess-order-env').length, 0, 'Order hook must not fire while mode is manual')
})

test('[R2-IV-All] 模拟盘保证金拒单/IOC过期/reset清计划/MFE与平仓费对账、v1.rule.json 与 hookDsl 同构、rebuildAll 驼峰同构及 closedAfter 游标', async (t) => {
  const wsDir = mkdtempSync(join(tmpdir(), 'dsh-adv-iv-'))
  mkdirSync(join(wsDir, 'strategies', 'um-trend-pullback'), { recursive: true })
  const v1Rule = {
    interval: '15m',
    higher: '4h',
    side: 'both',
    model: 'composite',
    all: [
      { key: 'higher' },
      { key: 'score', op: 'gte', value: 58 },
      { key: 'volumeRatio', op: 'lte', value: 1.05 },
    ],
    sequence: [
      { key: 'bos', within: 20 },
      { key: 'touchOb', within: 4 },
    ],
    capital: 10000,
    sizing: 'risk',
    size: 1,
    stopPct: 0.8,
    stopAt: 'ob',
    targets: [
      { r: 1.5, percent: 50 },
      { r: 2.5, percent: 50 },
    ],
    adds: [],
    breakEvenR: 1.2,
    trailPct: 0,
    feeBps: 5,
    slippageBps: 2,
    splitPct: 70,
  }
  writeFileSync(join(wsDir, 'strategies', 'um-trend-pullback', 'v1.rule.json'), JSON.stringify(v1Rule, null, 2))
  writeFileSync(join(wsDir, 'MEMORY.md'), '# memory v1\n')

  // 1) IV-3: validateHookExpr & evaluateHookExpr MUST directly accept v1.rule.json without error!
  const validatedRule = validateHookExpr(v1Rule)
  assert.ok(validatedRule)
  const sampleBars: Bar[] = Array.from({ length: 240 }, (_, i) => {
    const ts = 1734000000 + i * 900
    const px = 90000 + i * 20
    return {
      time: ts,
      end: (ts + 900) * 1000 - 1,
      open: px - 5,
      high: px + 15,
      low: px - 15,
      close: px + 5,
      volume: 100,
    }
  })
  const higherBars: Bar[] = Array.from({ length: 220 }, (_, i) => {
    const ts = 1730000000 + i * 14400
    const px = 80000 + i * 60
    return {
      time: ts,
      end: (ts + 14400) * 1000 - 1,
      open: px - 10,
      high: px + 30,
      low: px - 30,
      close: px + 20,
      volume: 500,
    }
  })
  const dslEval = evaluateHookExpr(validatedRule, {
    symbol: 'BTCUSDT',
    closedBars: sampleBars,
    higherBars,
    quote: { lastPrice: 94800, markPrice: 94800, fundingRate: 0.0001, oi: 25000 },
  })
  assert.equal(typeof dslEval.hit, 'boolean')

  // 2) PaperUmGateway: -2019 insufficient margin, IOC immediate EXPIRED, MFE/MAE + close fee exact match, and reset clears plans!
  const store = new Store(join(wsDir, 'iv.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(wsDir, { recursive: true, force: true })
  })

  let px = 1000
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
    symbol,
    markPrice: px,
    bidPrice: px,
    askPrice: px,
    lastPrice: px,
    quoteTs: Date.now(),
    stepSize: '0.01',
    tickSize: '0.1',
    minQty: '0.01',
    minNotional: 5,
  }))
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    { mode: 'paper', cooldownMs: 0, maxLeverage: 5, maxRiskPerTradeUsdt: 500, maxSymbolExposureUsdt: 50000, maxTotalExposureUsdt: 50000, workspacePath: wsDir },
    { connected: false },
  )
  const mirror = new WorkspaceMirror(store, () => wsDir)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  paper.onOrderEvent = (ev) => void plans.handleOrderEvent(ev)
  paper.onReset = () => plans.abortPaperPlansOnReset()

  // Reset paper capital to 200 USDT at 2x leverage -> ordering 1.0 ETH (1000 USDT notional -> 500 USDT margin) MUST throw -2019!
  paper.reset(200)
  await paper.ensureLeverage('ETHUSDT', 2)
  await assert.rejects(
    paper.placeEntryOrder({
      symbol: 'ETHUSDT',
      side: 'BUY',
      positionSide: 'BOTH',
      type: 'LIMIT',
      price: '1000',
      quantity: '1.00',
      clientOrderId: 'margin_fail_1',
    }),
    /-2019|Margin is insufficient/,
  )

  // Non-crossing IOC limit order MUST immediately expire (status = EXPIRED), never stay NEW!
  paper.reset(10000)
  const iocOrder = await paper.placeEntryOrder({
    symbol: 'ETHUSDT',
    side: 'BUY',
    positionSide: 'BOTH',
    type: 'LIMIT',
    price: '950', // below ask 1000
    quantity: '0.10',
    timeInForce: 'IOC',
    clientOrderId: 'ioc_test_1',
  })
  assert.equal(iocOrder.status, 'EXPIRED')
  assert.equal((await paper.getAccountSnapshot()).openOrders.length, 0)

  // IV-4: Unregistered strategy file in bound workspace with strategies/ directory MUST be rejected!
  await assert.rejects(
    plans.openPlan({
      symbol: 'ETHUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '1.00',
      stopLossPrice: 950,
      strategyId: 'non-existent-strategy',
      strategyVersion: 'v99',
      thesis: 'must fail missing strategy file',
    }),
    /未找到策略版本文件/,
  )

  // Open 1.00 ETH LONG @ 1000, price rises to 1010 (MFE = +10.00), pulls back to 1005, active market close!
  const traded = await plans.openPlan({
    symbol: 'ETHUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '1.00',
    stopLossPrice: 950,
    strategyId: 'um-trend-pullback',
    strategyVersion: 'v1',
    thesis: 'MFE and close fee accuracy check',
  })
  assert.equal(traded.strategyHash.startsWith('file:'), true)
  assert.equal(traded.strategyHash.length, 5 + 64, 'strategyHash must retain full 64-char SHA-256 hex')

  px = 1010
  await paper.tick()
  px = 1005
  await paper.tick()
  const closedTrade = await plans.closePlan({ planId: traded.planId })
  const acctAfter = await paper.getAccountSnapshot()

  assert.equal(closedTrade.mfeUsdt, 9.8, 'Plan MFE must capture peak +9.8 USDT unrealized profit (1010 - 1000.2 entry after 2bps impact slippage)')
  // Entry @ 1000.2 (fee = 0.5001), Exit @ 1005 * 0.9998 = 1004.799 (fee = 0.5024) -> total fee = 1.0025!
  assert.equal(closedTrade.feeUsdt, 1.0025, 'Plan feeUsdt must include BOTH entry fee (0.5001) and active close fee (0.5024)')
  const planNet = Number((closedTrade.realizedPnl - closedTrade.feeUsdt).toFixed(6))
  const paperNet = Number((acctAfter.equityUsdt - 10000).toFixed(6))
  assert.equal(planNet, paperNet, 'Plan net PnL must exactly equal Paper account net equity change!')

  // Log experiment -> verify strategyHash & memoryHash persisted, and rebuildAll produces 100% identical camelCase JSONL!
  plans.logExperiment({
    strategyId: 'um-trend-pullback',
    baseVersion: 'v1',
    candidateVersion: 'v1',
    hypothesis: 'isomorphic mirror test',
    verdict: 'keep',
  })
  const beforeRebuildTrade = JSON.parse(readFileSync(join(wsDir, 'records', 'trades.jsonl'), 'utf8').trim().split('\n')[0])
  mirror.rebuildAll()
  const afterRebuildTrade = JSON.parse(readFileSync(join(wsDir, 'records', 'trades.jsonl'), 'utf8').trim().split('\n')[0])
  assert.deepEqual(Object.keys(afterRebuildTrade), Object.keys(beforeRebuildTrade))
  assert.equal(afterRebuildTrade.planId, closedTrade.planId)
  assert.equal(typeof afterRebuildTrade.marketSnapshot, 'object')

  const afterRebuildExp = JSON.parse(readFileSync(join(wsDir, 'records', 'experiments.jsonl'), 'utf8').trim().split('\n')[0])
  assert.equal(afterRebuildExp.strategyHash, traded.strategyHash)

  // IV-6: Early-opened plan that closes AFTER a later-opened plan is properly captured by closedAfter cursor!
  const earlyPlan = await plans.openPlan({
    symbol: 'ETHUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 990,
    quantity: '0.50',
    stopLossPrice: 960,
    strategyId: 'um-trend-pullback',
    strategyVersion: 'v1',
    thesis: 'opened early, closed late',
  })
  await new Promise((r) => setTimeout(r, 10))
  const laterPlan = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.10',
    stopLossPrice: 980,
    strategyId: 'um-trend-pullback',
    strategyVersion: 'v1',
    thesis: 'opened late, closed early',
  })
  const laterClosed = await plans.closePlan({ planId: laterPlan.planId })
  const reviewCursorClosedAt = laterClosed.closedAt!

  await new Promise((r) => setTimeout(r, 10))
  px = 985
  await paper.tick() // fills earlyPlan @ 990
  px = 1000
  const earlyClosedLate = await plans.closePlan({ planId: earlyPlan.planId })
  const incrementalClosed = plans.listPlans({ env: 'paper', closedAfter: reviewCursorClosedAt })
  assert.equal(incrementalClosed.length, 1)
  assert.equal(incrementalClosed[0].planId, earlyClosedLate.planId, 'closedAfter cursor must capture early-opened / late-closed plan!')

  // P1-10: paper.reset() must cancel any remaining ENTRY_WORKING paper plan!
  const workingBeforeReset = await plans.openPlan({
    symbol: 'ETHUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 900,
    quantity: '0.20',
    stopLossPrice: 880,
    strategyId: 'um-trend-pullback',
    strategyVersion: 'v1',
    thesis: 'should be canceled on paper reset',
  })
  assert.equal(workingBeforeReset.status, 'ENTRY_WORKING')
  paper.reset(10000)
  assert.equal(plans.getPlan(workingBeforeReset.planId)?.status, 'CANCELED')
  assert.equal(plans.listPlans({ env: 'paper', activeOnly: true }).length, 0)
})
