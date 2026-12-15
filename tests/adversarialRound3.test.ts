import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
import { Engine, matches, preset } from '../src/research/engine'
import { strategyConfig, type Strategy } from '../src/research/rules'
import { ExchangeError, NativeToolCatalog, type Tool } from '../src/host/catalog'
import type { Gateway } from '../src/host/rules'
import type { Bar } from '../src/market/analysis'

const allCatalogTools: Tool[] = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))

function makeRound3Harness(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-adv-r3-'))
  for (const sid of [
    'r3-p0-1',
    'r3-p0-2',
    'r3-p0-2b',
    'r3-p0-3',
    'r3-p0-4',
    'r3-p0-5',
    'r3-p0-6',
    'r3-p0-7',
    'r3-p0-8a',
    'r3-p0-8b',
    'r3-p0-8c',
    'r3-p1-fee',
  ]) {
    mkdirSync(join(dir, 'strategies', sid), { recursive: true })
    writeFileSync(join(dir, 'strategies', sid, 'v1.md'), `# ${sid} v1\n`)
  }
  const store = new Store(join(dir, 'r3.sqlite'))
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
  let positions: UmAccountSnapshot['positions'] = []
  const orders = new Map<string, UmOrder>()
  const snapshotArgsSeen: Array<string | undefined> = []

  let failEntryTimeoutOnce = false
  let failSlQueryOnce = false
  let failProtectionMcp32042 = false
  let nextCancelOverride: ((req: any, ord: UmOrder) => UmOrder) | null = null
  let customDailyNetPnl: number | null = null

  const port: UmExecutionPort = {
    env: 'live',
    accountKey: () => 'live:uid:888888',
    async getMarketQuote(symbol) {
      const px = symbol.startsWith('ETH') ? 3000 : markPrice
      return {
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
      }
    },
    async getAccountSnapshot(symbol?: string) {
      snapshotArgsSeen.push(symbol)
      const filteredPos = symbol ? positions.filter((p) => p.symbol === symbol) : positions
      const upnl = filteredPos.reduce((acc, p) => acc + p.unrealizedPnl, 0)
      return {
        env: 'live',
        accountKey: 'live:uid:888888',
        equityUsdt: 10000 + upnl,
        availableUsdt: 9500,
        unrealizedPnlUsdt: upnl,
        realizedTodayUsdt: 0,
        dailyNetPnlUsdt: customDailyNetPnl != null ? customDailyNetPnl : upnl,
        hedgeMode: false,
        defaultLeverage: 3,
        positions: filteredPos,
        openOrders: [...orders.values()].filter((o) => !o.isAlgo && ['NEW', 'PARTIALLY_FILLED'].includes(o.status)),
        openAlgoOrders: [...orders.values()].filter((o) => o.isAlgo && ['NEW', 'TRIGGERING', 'TRIGGERED'].includes(o.status)),
      }
    },
    async getSymbolLeverage() {
      return 3
    },
    async ensureLeverage(_sym, lev) {
      return lev
    },
    async placeEntryOrder(req) {
      if (failEntryTimeoutOnce) {
        failEntryTimeoutOnce = false
        throw new ExchangeError('-1007', 'Timeout waiting for response from backend server.', false)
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
        reduceOnly: false,
        updateTime: Date.now(),
      }
      orders.set(o.clientOrderId, o)
      if (filled) {
        positions = [
          ...positions.filter((x) => x.symbol !== req.symbol),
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
      if (failProtectionMcp32042) {
        const err: any = new Error('币安要求额外验证 · -32042')
        err.mcpCode = -32042
        throw err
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
      if (filled) positions = positions.filter((p) => p.symbol !== req.symbol)
      return { ...o }
    },
    async queryOrder({ clientOrderId, orderId, isAlgo }) {
      if (isAlgo && failSlQueryOnce) {
        failSlQueryOnce = false
        throw new ExchangeError('-1007', 'Temporary network timeout querying algo order', false)
      }
      for (const o of orders.values()) {
        if ((clientOrderId && o.clientOrderId === clientOrderId) || (orderId && o.orderId === orderId)) {
          return { ...o }
        }
      }
      return null
    },
    async cancelOrder({ clientOrderId, orderId }) {
      for (const o of orders.values()) {
        if ((clientOrderId && o.clientOrderId === clientOrderId) || (orderId && o.orderId === orderId)) {
          if (nextCancelOverride) {
            const fn = nextCancelOverride
            nextCancelOverride = null
            const res = fn({ clientOrderId, orderId }, o)
            orders.set(o.clientOrderId, res)
            return { ...res }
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
    snapshotArgsSeen,
    setPositions: (p: UmAccountSnapshot['positions']) => (positions = p),
    setFailEntryTimeoutOnce: (v: boolean) => (failEntryTimeoutOnce = v),
    setFailSlQueryOnce: (v: boolean) => (failSlQueryOnce = v),
    setFailProtectionMcp32042: (v: boolean) => (failProtectionMcp32042 = v),
    setNextCancelOverride: (fn: ((req: any, ord: UmOrder) => UmOrder) | null) => (nextCancelOverride = fn),
    setCustomDailyNetPnl: (v: number | null) => (customDailyNetPnl = v),
  }
}

test('[R3-P0-1] 限价平仓单多次部分成交 (累计 0.004 -> 累计 0.006 -> 累计 0.010) 严格按增量结算，绝不提前撤止损标 CLOSED', async (t) => {
  const h = makeRound3Harness(t)
  const p = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r3-p0-1',
    thesis: 'cumulative partial limit close test',
  })
  assert.equal(p.status, 'PROTECTED')

  const closing = await h.plans.closePlan({ planId: p.planId, type: 'LIMIT', price: 96000 })
  assert.equal(closing.status, 'PROTECTED')

  // 1st partial fill: cumulative executedQty = 0.004 -> remaining = 0.006
  h.setPositions([{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.006', entryPrice: 95000, markPrice: 95800, unrealizedPnl: 4.8, leverage: 3 }])
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: closing.closeOrderId,
    clientOrderId: closing.closeClientId,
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
    realizedPnl: '4',
    feeUsdt: '0.0768',
    eventTime: Date.now(),
  })
  const afterFirst = h.plans.getPlan(p.planId)!
  assert.equal(afterFirst.closedQty, '0.004')
  assert.equal(afterFirst.status, 'PROTECTED')
  assert.equal(afterFirst.slCoveredQty, '0.006')

  // 2nd partial fill: Binance o.z reports CUMULATIVE executedQty = 0.006 (incremental delta = 0.002, remaining = 0.004!)
  h.setPositions([{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.004', entryPrice: 95000, markPrice: 95900, unrealizedPnl: 3.6, leverage: 3 }])
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: closing.closeOrderId,
    clientOrderId: closing.closeClientId,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'PARTIALLY_FILLED',
    origQty: '0.010',
    executedQty: '0.006',
    avgPrice: '96000',
    price: '96000',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '2',
    feeUsdt: '0.0384',
    eventTime: Date.now(),
  })
  const afterSecond = h.plans.getPlan(p.planId)!
  assert.equal(afterSecond.closedQty, '0.006', 'Cumulative executedQty=0.006 MUST NOT double-add 0.004+0.006=0.010!')
  assert.equal(afterSecond.status, 'PROTECTED', 'Remaining 0.004 BTC MUST remain PROTECTED!')
  assert.equal(afterSecond.slCoveredQty, '0.004')
  assert.equal(h.orders.get(afterSecond.slClientId)?.status, 'NEW', 'Active SL for remaining 0.004 BTC MUST NOT be canceled!')
  assert.equal(h.plans.getUnfinishedPlanSummary('live', 'live:uid:888888').total, 1)

  // 3rd fill: cumulative executedQty = 0.010 -> fully closed!
  h.setPositions([])
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: closing.closeOrderId,
    clientOrderId: closing.closeClientId,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'FILLED',
    origQty: '0.010',
    executedQty: '0.010',
    avgPrice: '96000',
    price: '96000',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '4',
    feeUsdt: '0.0768',
    eventTime: Date.now(),
  })
  const afterFull = h.plans.getPlan(p.planId)!
  assert.equal(afterFull.status, 'CLOSED')
  assert.equal(afterFull.closedQty, '0.01')
  assert.equal(h.orders.get(afterSecond.slClientId)?.status, 'CANCELED')
})

test('[R3-P0-2] closePlan(LIMIT) 撤入场单发现已成交 0.004 且新限价平仓未成交时立即挂止损；止损成交但入场余单撤单失败转入紧急重试', async (t) => {
  const h = makeRound3Harness(t)
  const p = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94800,
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r3-p0-2',
    thesis: 'entry cancel partial fill + resting limit close',
  })
  assert.equal(p.status, 'ENTRY_WORKING')
  assert.equal(p.slOrderId, '')

  // Cancel of entry order reveals 0.004 BTC filled right before cancel, while new 96200 LIMIT close does not fill yet!
  h.setPositions([{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.004', entryPrice: 94800, markPrice: 95000, unrealizedPnl: 0.8, leverage: 3 }])
  h.setNextCancelOverride((_req, ord) => ({
    ...ord,
    status: 'CANCELED',
    executedQty: '0.004',
    avgPrice: '94800',
  }))

  const afterLimitClose = await h.plans.closePlan({ planId: p.planId, type: 'LIMIT', price: 96200 })
  assert.equal(afterLimitClose.filledQty, '0.004')
  assert.equal(afterLimitClose.status, 'PROTECTED', 'Must immediately transition to PROTECTED, never stay ENTRY_WORKING without SL!')
  assert.equal(afterLimitClose.slCoveredQty, '0.004')
  assert.ok(afterLimitClose.slOrderId)
  assert.equal(h.orders.get(afterLimitClose.slClientId)?.status, 'NEW')

  // Part B: Partial fill 0.004 with remaining 0.006 entry order still NEW; SL fills, and canceling remaining entry fails once!
  const p2 = await h.plans.openPlan({
    symbol: 'ETHUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 3000,
    quantity: '0.100',
    stopLossPrice: 2920,
    strategyId: 'r3-p0-2b',
    thesis: 'sl fill entry cancel failure retry',
  })
  h.orders.get(p2.entryClientId)!.status = 'PARTIALLY_FILLED'
  h.orders.get(p2.entryClientId)!.executedQty = '0.040'
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'ETHUSDT',
    orderId: p2.entryOrderId,
    clientOrderId: p2.entryClientId,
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
    feeUsdt: '0.05',
    eventTime: Date.now(),
  })
  const protectedP2 = h.plans.getPlan(p2.planId)!
  assert.equal(protectedP2.status, 'PROTECTED')

  // SL fills 0.040, while canceling remaining entry order fails transiently twice (in handleOrderEvent and first retry), leaving entry order PARTIALLY_FILLED!
  let failCancels = 2
  const origCancel = h.port.cancelOrder.bind(h.port)
  h.port.cancelOrder = async (req) => {
    if (req.clientOrderId === p2.entryClientId && failCancels > 0) {
      failCancels--
      throw new ExchangeError('-1007', 'Cancel timeout', false)
    }
    return origCancel(req)
  }

  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'ETHUSDT',
    orderId: protectedP2.slOrderId,
    clientOrderId: protectedP2.slClientId,
    isAlgo: true,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'STOP_MARKET',
    status: 'FILLED',
    origQty: '0.040',
    executedQty: '0.040',
    avgPrice: '2920',
    price: '0',
    stopPrice: '2920',
    reduceOnly: true,
    realizedPnl: '-3.2',
    feeUsdt: '0.06',
    eventTime: Date.now(),
  })

  const midP2 = h.plans.getPlan(p2.planId)!
  assert.equal(midP2.status, 'EMERGENCY_CLOSING', 'Must NOT mark terminal CLOSED while remaining entry order is still open!')
  assert.equal(h.orders.get(p2.entryClientId)?.status, 'PARTIALLY_FILLED')

  // Subsequent tick() retries entry cancellation and closes cleanly!
  await h.plans.tick()
  assert.equal(h.orders.get(p2.entryClientId)?.status, 'CANCELED')
  assert.equal(h.plans.getPlan(p2.planId)?.status, 'CLOSED')
})

test('[R3-P0-3] 15s 对账延迟保护期（第 6s 快照为空不误撤止损）与查询止损单网络超时绝不误判止损丢失', async (t) => {
  const h = makeRound3Harness(t)
  const p = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r3-p0-3',
    thesis: '15s settle grace & sl query timeout',
  })
  assert.equal(p.status, 'PROTECTED')
  const origSlCid = p.slClientId

  // 1) 6 seconds after protection attached (> old 5s bug, < 15s V4 grace), snapshot temporarily returns empty positions [] while SL is NEW!
  h.store.db.prepare('UPDATE quant_plans SET last_protected_at = ? WHERE plan_id = ?').run(Date.now() - 6_000, p.planId)
  h.setPositions([])
  await h.plans.reconcileActiveEnv()
  const after6s = h.plans.getPlan(p.planId)!
  assert.equal(after6s.status, 'PROTECTED', 'At +6s (<15s grace), transient empty position snapshot MUST NOT close plan or cancel SL!')
  assert.equal(h.orders.get(origSlCid)?.status, 'NEW')

  // 2) Restore real position, then simulate transient network timeout (-1007) querying slOrder while protection placement would fail!
  h.setPositions([{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.010', entryPrice: 95000, markPrice: 95000, unrealizedPnl: 0, leverage: 3 }])
  h.setFailSlQueryOnce(true)
  h.setFailProtectionMcp32042(true)
  await h.plans.reconcileActiveEnv()
  h.setFailProtectionMcp32042(false)

  const afterSlTimeout = h.plans.getPlan(p.planId)!
  assert.equal(afterSlTimeout.status, 'PROTECTED', 'Transient queryOrder timeout on SL MUST NOT be treated as missing SL or trigger emergency close!')
  assert.equal(afterSlTimeout.slClientId, origSlCid)
})

test('[R3-P0-4 & A2] 止损成交自动撤除在途 96000 限价平仓挂单（重开新仓涨至 96000 绝不被误平）；残留 dsh* 交易所挂单强阻断模式切换', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r3-p04-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  let px = 95000
  app.paperUm.setQuoteProvider((symbol) => ({
    symbol,
    markPrice: px,
    bidPrice: px,
    askPrice: px,
    lastPrice: px,
    quoteTs: Date.now(),
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))
  await app.panel('quantConfig', { mode: 'paper', cooldownMs: 0, maxRiskPerTradeUsdt: 50, maxSymbolExposureUsdt: 5000, maxTotalExposureUsdt: 5000 })

  // 1) Open BTC LONG, place 96000 LIMIT close order, then drop price to 94000 so STOP_MARKET triggers first!
  const p1 = await app.query('trade_plan', {
    action: 'open',
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 94000,
    strategyId: 's-orphan-check',
    thesis: 'limit close + sl trigger cleanup',
  })
  const closingP1 = await app.query('trade_plan', {
    action: 'close',
    planId: p1.planId,
    type: 'LIMIT',
    price: 96000,
  })
  assert.ok(closingP1.closeClientId)

  px = 93900
  await app.paperUm.tick()
  await new Promise((r) => setTimeout(r, 25))

  assert.equal(app.plans.getPlan(p1.planId)?.status, 'CLOSED')
  const oldCloseOrd = await app.paperUm.queryOrder({ symbol: 'BTCUSDT', clientOrderId: closingP1.closeClientId })
  assert.equal(oldCloseOrd?.status, 'CANCELED', '96000 LIMIT close order MUST be automatically canceled when 94000 SL triggers!')

  // Re-open BTC LONG @ 95000 and rally to 96100 -> new position MUST NOT be closed by any leftover order!
  px = 95000
  const p2 = await app.query('trade_plan', {
    action: 'open',
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 94000,
    strategyId: 's-reopen-check',
    thesis: 'verify old 96000 limit close cannot touch new position',
  })
  px = 96100
  await app.paperUm.tick()
  const snapAt96100 = await app.paperUm.getAccountSnapshot('BTCUSDT')
  assert.equal(snapAt96100.positions.length, 1, 'New BTC LONG position MUST still be held at 96100!')
  assert.equal(snapAt96100.positions[0].qty, '0.01')
  assert.equal(app.plans.getPlan(p2.planId)?.status, 'PROTECTED')
  await app.query('trade_plan', { action: 'close', planId: p2.planId })

  // 2) Aligned A2: Inject an untracked residual dsh* open order on the account even with 0 active local plans -> mode switch MUST block!
  await app.paperUm.placeEntryOrder({
    symbol: 'BTCUSDT',
    side: 'BUY',
    positionSide: 'BOTH',
    type: 'LIMIT',
    price: '90000',
    quantity: '0.005',
    clientOrderId: 'dshOrphanResidualOrder1',
  })
  const blockedByResidual = (await app.panel('quantConfig', { mode: 'manual' })) as any
  assert.equal(blockedByResidual.blockedByActivePlans, true, 'Residual dsh* open order on account must strongly block mode switching!')
  assert.equal(blockedByResidual.counts.unfilledEntryOrders, 1)
})

test('[R3-P0-5 & P0-6] 缺失 clientOrderId 的 ETH 事件绝不串单关掉 BTC 计划；条件单 FINISHED 仍有余仓立即补挂止损并发 CRITICAL 告警', async (t) => {
  const h = makeRound3Harness(t)
  const notices: any[] = []
  h.plans.onWakeNotice = (n) => notices.push(n)

  const btcPlan = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r3-p0-5',
    thesis: 'cross-symbol & empty clientOrderId isolation',
  })
  const origSlCid = btcPlan.slClientId

  // 1) P0-5: Inject anomalous ETHUSDT FILLED event with empty clientOrderId '' (while btcPlan.tpClientId is also '')!
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'ETHUSDT',
    orderId: '9999999',
    clientOrderId: '',
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'MARKET',
    status: 'FILLED',
    origQty: '0.5',
    executedQty: '0.5',
    avgPrice: '3100',
    price: '0',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '15',
    feeUsdt: '0.5',
    eventTime: Date.now(),
  })

  const afterEthEvent = h.plans.getPlan(btcPlan.planId)!
  assert.equal(afterEthEvent.status, 'PROTECTED', 'ETH event with empty clientOrderId MUST NOT touch BTC plan!')
  assert.equal(h.orders.get(origSlCid)?.status, 'NEW', 'BTC stop-loss MUST remain untouched!')

  // 2) P0-6: Binance Algo SL enters FINISHED while account still holds 0.004 BTC remaining -> MUST immediately re-attach SL & emit CRITICAL!
  h.orders.get(origSlCid)!.status = 'FINISHED'
  h.setPositions([{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.004', entryPrice: 95000, markPrice: 94900, unrealizedPnl: -0.4, leverage: 3 }])

  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: afterEthEvent.slOrderId,
    clientOrderId: origSlCid,
    isAlgo: true,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'STOP_MARKET',
    status: 'FINISHED',
    origQty: '0.010',
    executedQty: '0.006',
    avgPrice: '93800',
    price: '0',
    stopPrice: '93800',
    reduceOnly: true,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })

  const afterFinished = h.plans.getPlan(btcPlan.planId)!
  assert.equal(afterFinished.status, 'PROTECTED')
  assert.notEqual(afterFinished.slClientId, origSlCid, 'FINISHED SL with remaining 0.004 BTC position MUST place a fresh STOP_MARKET!')
  assert.equal(afterFinished.slCoveredQty, '0.004')
  assert.equal(h.orders.get(afterFinished.slClientId)?.status, 'NEW')
  assert.equal(
    notices.some((n) => n.priority === 'CRITICAL' && n.detail?.event === 'PLAN_PROTECTION_REATTACHED'),
    true,
    'Re-attaching invalidated/finished SL MUST emit a CRITICAL wakeup alert!',
  )
})

test('[R3-P0-7 & A2] 入场超时首次查单为空保持 RECONCILING 不误标 REJECTED；即便已标 REJECTED 后收到迟到真实成交，自动复活计划补挂止损并发 CRITICAL 告警', async (t) => {
  const h = makeRound3Harness(t)
  const notices: any[] = []
  h.plans.onWakeNotice = (n) => notices.push(n)

  // Simulate ambiguous network timeout (-1007) on placeEntryOrder where first queryOrder returns null (exchange indexing lag)!
  h.setFailEntryTimeoutOnce(true)
  const timedOutPlan = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94800,
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r3-p0-7',
    thesis: 'timeout grace & late fill auto-revive',
  })

  assert.equal(
    timedOutPlan.status,
    'RECONCILING',
    'First queryOrder=null after ambiguous network timeout MUST stay RECONCILING during 15s grace window!',
  )

  // Force plan past 15s grace & 2nd miss so it transitions to REJECTED
  h.store.db.prepare('UPDATE quant_plans SET created_at = ? WHERE plan_id = ?').run(Date.now() - 20_000, timedOutPlan.planId)
  await h.plans.reconcileActiveEnv()
  assert.equal(h.plans.getPlan(timedOutPlan.planId)?.status, 'REJECTED')

  // Now late WebSocket fill arrives from exchange for entryClientId! Aligned A2: MUST auto-revive, attach SL, and emit CRITICAL!
  h.setPositions([{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.010', entryPrice: 94800, markPrice: 94900, unrealizedPnl: 1, leverage: 3 }])
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: '777888',
    clientOrderId: timedOutPlan.entryClientId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'FILLED',
    origQty: '0.010',
    executedQty: '0.010',
    avgPrice: '94800',
    price: '94800',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0.47',
    eventTime: Date.now(),
  })

  const revived = h.plans.getPlan(timedOutPlan.planId)!
  assert.equal(revived.status, 'PROTECTED', 'Late fill on REJECTED plan MUST auto-revive to PROTECTED!')
  assert.equal(revived.filledQty, '0.01')
  assert.equal(revived.slCoveredQty, '0.01')
  assert.ok(revived.slOrderId)
  assert.equal(h.orders.get(revived.slClientId)?.status, 'NEW')
  assert.equal(
    notices.some((n) => n.priority === 'CRITICAL' && String(n.summary).includes('迟到成交保护复活')),
    true,
  )
})

test('[R3-P0-8] 实盘硬风控四项补漏：快照滞后总敞口预占、跨币种全账户浮亏熔断、挂止损 -32042 冻结新开仓、缺失真实行情时间戳拒单', async (t) => {
  const h = makeRound3Harness(t)
  h.risk.updateFromPanel({ maxTotalExposureUsdt: 1200, maxSymbolExposureUsdt: 1200 }, { connected: true, uid: '888888' })

  // 1) P0-8a: First order (0.010 * 95000 = 950 USDT) fills, but exchange REST snap.positions lags (empty []).
  // Second order (950 USDT) -> 950 + 950 = 1900 > 1200 MUST still be rejected!
  const p1 = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r3-p0-8a',
    thesis: 'first 950 USDT fill',
  })
  assert.equal(p1.status, 'PROTECTED')
  h.setPositions([]) // simulate lagging REST positionInformationV3 returning 0 positions!

  await assert.rejects(
    h.plans.openPlan({
      symbol: 'ETHUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.320', // ~960 USDT -> 950 + 960 = 1910 > 1200!
      stopLossPrice: 2950,
      strategyId: 'r3-p0-8a',
      thesis: 'second 960 USDT during snapshot lag',
    }),
    /总名义敞口/,
  )

  // 2) P0-8b: ETHUSDT has -70 USDT floating loss (exceeding -60 circuit breaker), while BTCUSDT has 0 loss.
  // Modifying BTCUSDT SL to widen risk (93800 -> 93500) MUST fetch whole-account snapshot (symbol === undefined) and REJECT!
  h.setPositions([
    { symbol: 'BTCUSDT', side: 'LONG', qty: '0.010', entryPrice: 95000, markPrice: 95000, unrealizedPnl: 0, leverage: 3 },
    { symbol: 'ETHUSDT', side: 'LONG', qty: '1.000', entryPrice: 3070, markPrice: 3000, unrealizedPnl: -70, leverage: 3 },
  ])
  h.snapshotArgsSeen.length = 0
  await assert.rejects(
    h.plans.modifyProtection({ planId: p1.planId, stopLossPrice: 93500 }),
    /禁止放宽风险/,
  )
  assert.equal(h.snapshotArgsSeen.includes(undefined), true, 'modifyProtection must request whole-account snapshot without symbol filter')
  await h.plans.closePlan({ planId: p1.planId })
  h.setPositions([])

  // 3) P0-8c: Placing SL hits MCP -32042 -> emergency closes naked position AND sets risk.config.paused = true so next openPlan is frozen!
  const notices: any[] = []
  h.plans.onWakeNotice = (n) => notices.push(n)
  h.setFailProtectionMcp32042(true)
  const emgClosed = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.005',
    stopLossPrice: 93800,
    strategyId: 'r3-p0-8c',
    thesis: 'sl -32042 freeze check',
  })
  h.setFailProtectionMcp32042(false)
  assert.equal(emgClosed.status, 'CLOSED')
  assert.equal(h.risk.config.paused, true, '-32042 during SL placement MUST automatically set paused = true!')
  assert.equal(notices.some((n) => n.priority === 'CRITICAL' && n.detail?.code === -32042), true)

  await assert.rejects(
    h.plans.openPlan({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.005',
      stopLossPrice: 93800,
      strategyId: 'r3-p0-8c',
      thesis: 'must be blocked after -32042 on SL',
    }),
    /紧急暂停/,
  )
  h.risk.setPaused(false)

  // 4) P0-8d: LiveUmGateway with missing timestamp on both book & markPrice MUST return quoteTs = 0 (not Date.now()) and fail freshness check!
  const catalog = new NativeToolCatalog(allCatalogTools)
  const timelessApi: Gateway = {
    account: 'g-timeless',
    catalog,
    writable: true,
    async read(tool: string) {
      if (tool === 'futures_usds.exchangeInformation') {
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
          ],
        }
      }
      if (tool === 'futures_usds.symbolOrderBookTicker') return { symbol: 'BTCUSDT', bidPrice: '94999', askPrice: '95001' } // NO time!
      if (tool === 'futures_usds.markPrice') return { symbol: 'BTCUSDT', markPrice: '95000' } // NO time!
      if (tool === 'futures_usds.symbolConfiguration') return [{ symbol: 'BTCUSDT', leverage: 3 }]
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: false }
      if (tool === 'futures_usds.futuresAccountBalanceV3') return [{ asset: 'USDT', balance: '5000', availableBalance: '5000' }]
      if (tool === 'futures_usds.positionInformationV3') return []
      if (tool === 'futures_usds.currentAllOpenOrders') return []
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return []
      if (tool === 'futures_usds.getIncomeHistory') return []
      return []
    },
    async invoke() {
      return {}
    },
  }
  h.store.bindUID('g-timeless', '888888')
  const feeds = new Feeds(h.store, async () => [])
  t.after(() => feeds.stop())
  const timelessGw = new LiveUmGateway(timelessApi, h.store, feeds, h.risk)
  const timelessQuote = await timelessGw.getMarketQuote('BTCUSDT')
  assert.equal(timelessQuote.quoteTs, 0, 'Missing exchange timestamps MUST NOT fabricate Date.now()!')

  const timelessPlans = new TradePlanManager(h.store, h.risk, h.mirror, () => timelessGw)
  await assert.rejects(
    timelessPlans.openPlan({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.002',
      stopLossPrice: 94000,
      strategyId: 'r3-p0-8b',
      thesis: 'timeless quote must reject',
    }),
    /超过 10 秒/,
  )
})

test('[R3-P1-1, P1-2 & IV-3] 模拟盘并发 tick() 互斥防重、reset() 竞态拦截、真实盘口 2bps 冲击滑点、迟到手续费补记与跨环境 Outbox 挂起', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r3-paper-'))
  const store = new Store(join(dir, 'paper.sqlite'))
  const feeds = new Feeds(store, async (url: string) => {
    if (url.includes('bookTicker')) {
      return { symbol: 'BTCUSDT', bidPrice: '94999.0', askPrice: '95001.0', time: Date.now() }
    }
    return []
  })
  ;(feeds as any).marks.set('BTCUSDT', { symbol: 'BTCUSDT', markPrice: '95000', time: Date.now() })
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  let quoteDelayMs = 20
  let px = 94800
  const paper = new PaperUmGateway(store, feeds, async (symbol) => {
    if (quoteDelayMs > 0) await new Promise((r) => setTimeout(r, quoteDelayMs))
    return {
      symbol,
      markPrice: px,
      bidPrice: px,
      askPrice: px,
      lastPrice: px,
      quoteTs: Date.now(),
      stepSize: '0.001',
      tickSize: '0.1',
      minQty: '0.001',
      minNotional: 5,
    }
  })

  // 1) P1-1a: Place 0.010 BTC LIMIT BUY @ 95000 (currently resting since px=94800? Wait: BUY @ 94500 while px=94800, then drop px to 94400)
  await paper.placeEntryOrder({
    symbol: 'BTCUSDT',
    side: 'BUY',
    positionSide: 'BOTH',
    type: 'LIMIT',
    price: '94500',
    quantity: '0.010',
    clientOrderId: 'conc_limit_1',
  })
  px = 94400
  // Fire 3 concurrent tick() calls -> MUST fill 0.010 BTC ONCE, never 0.020 or 0.030!
  await Promise.all([paper.tick(), paper.tick(), paper.tick()])
  const snapAfterConc = await paper.getAccountSnapshot('BTCUSDT')
  assert.equal(snapAfterConc.positions.length, 1)
  assert.equal(snapAfterConc.positions[0].qty, '0.01', 'Concurrent paper.tick() MUST NOT double-fill 0.010 -> 0.020 BTC!')

  // 2) P1-1b: Place resting order, trigger tick() (suspended inside 40ms quote fetch), call paper.reset() mid-tick -> reset account MUST stay empty!
  paper.reset(10000)
  px = 94800
  await paper.placeEntryOrder({
    symbol: 'BTCUSDT',
    side: 'BUY',
    positionSide: 'BOTH',
    type: 'LIMIT',
    price: '94500',
    quantity: '0.010',
    clientOrderId: 'race_reset_1',
  })
  px = 94400
  quoteDelayMs = 45
  const inFlightTick = paper.tick()
  await new Promise((r) => setTimeout(r, 10))
  paper.reset(10000)
  await inFlightTick
  const snapAfterResetRace = await paper.getAccountSnapshot()
  assert.equal(snapAfterResetRace.positions.length, 0, 'paper.reset() mid-tick MUST NOT leave behind resurrected fills!')
  assert.equal(snapAfterResetRace.openOrders.length, 0)

  // 3) IV-3: Real L1 bookTicker (bid=94999.0, ask=95001.0) MUST still add 2 bps impact slippage on MARKET execution!
  paper.setQuoteProvider(undefined)
  const mktWithRealBook = await paper.placeEntryOrder({
    symbol: 'BTCUSDT',
    side: 'BUY',
    positionSide: 'BOTH',
    type: 'MARKET',
    quantity: '0.010',
    clientOrderId: 'real_book_slip_1',
  })
  assert.ok(
    Number(mktWithRealBook.avgPrice) > 95001.0,
    `Expected MARKET BUY fill > real askPrice 95001.0 (with +2bps impact slippage), got ${mktWithRealBook.avgPrice}`,
  )
  assert.equal(Number(mktWithRealBook.avgPrice), Number((95001 * 1.0002).toFixed(6)))

  // 4) P1-2a: Late live WebSocket close commission fee (0.475 USDT) arriving AFTER synchronous closePlan marked CLOSED!
  const h = makeRound3Harness(t)
  const livePlan = await h.plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.010',
    stopLossPrice: 93800,
    strategyId: 'r3-p1-fee',
    thesis: 'late close commission fee test',
  })
  const closedSync = await h.plans.closePlan({ planId: livePlan.planId })
  assert.equal(closedSync.status, 'CLOSED')
  assert.equal(closedSync.feeUsdt, 0)

  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: closedSync.closeOrderId,
    clientOrderId: closedSync.closeClientId,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'MARKET',
    status: 'FILLED',
    origQty: '0.010',
    executedQty: '0.010',
    avgPrice: '95000',
    price: '0',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '0',
    feeUsdt: '0.475',
    eventTime: Date.now(),
  })
  assert.equal(h.plans.getPlan(livePlan.planId)?.feeUsdt, 0.475, 'Late WS commission event on CLOSED plan MUST be recorded!')

  // 5) P1-2b & c: Paper pending Outbox wakeup MUST pause on switch to Live; flush returning non-boolean 'ok' MUST fail closed!
  h.risk.updateFromPanel({ mode: 'paper' }, { connected: true, uid: '888888' })
  const hooks = new HookEngine(h.store, feeds, h.risk, h.plans, h.mirror, () => paper, undefined, 0)
  t.after(() => hooks.shutdown())

  const delivered: any[] = []
  let flushReturnVal: any = 'ok' // truthy non-boolean!
  hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') {
        return {
          get: (sid: string) => ({
            id: sid,
            status: 'idle',
            session: { id: sid },
            inbox: { nextTurn: [], nextStep: [] },
            followup: (m: any) => delivered.push(m),
          }),
        }
      }
      if (svc === 'sessions') {
        return { flush: async () => flushReturnVal }
      }
      return undefined
    },
  })

  // Enqueue Paper wakeup while hostCtx temporarily unbound so it stays pending, then switch to Live and run processOutbox!
  hooks.bindHostContext(undefined)
  hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-cross',
    priority: 'SIGNAL',
    summary: 'Paper signal before switch',
    detail: {},
  })
  h.risk.updateFromPanel({ mode: 'live' }, { connected: true, uid: '888888' })
  hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') {
        return {
          get: (sid: string) => ({
            id: sid,
            status: 'idle',
            session: { id: sid },
            inbox: { nextTurn: [], nextStep: [] },
            followup: (m: any) => delivered.push(m),
          }),
        }
      }
      if (svc === 'sessions') return { flush: async () => flushReturnVal }
      return undefined
    },
  })
  await hooks.processOutbox(Date.now() + 1000)
  assert.equal(delivered.length, 0, 'Pending Paper SIGNAL MUST NOT wake session after switching to Live!')
  assert.equal(hooks.listOutbox()[0].status, 'paused_env')

  // Live SIGNAL with flush returning truthy string 'ok' (not === true) MUST stay pending!
  hooks.enqueueWakeup({
    env: 'live',
    accountKey: 'live:uid:888888',
    sessionId: 'sess-strict-flush',
    priority: 'SIGNAL',
    summary: 'Live signal strict flush check',
    detail: {},
  })
  await hooks.processOutbox(Date.now() + 1000)
  const strictRow = hooks.listOutbox().find((x) => x.sessionId === 'sess-strict-flush')!
  assert.equal(strictRow.status, 'pending', 'flush() returning non-boolean truthy value MUST NOT mark delivered!')
  flushReturnVal = true
  await hooks.processOutbox(Date.now() + 10_000)
  assert.equal(hooks.listOutbox().find((x) => x.sessionId === 'sess-strict-flush')?.status, 'delivered')
})

test('[R3-IV-1, IV-2, A1 & A3] 回测与实时 Hook 量比/综合评分 100% 数学同构、顶层数组支持、禁 SKILL.md 冒充策略版本及 Live 强制文件溯源', async (t) => {
  // 1) Exact reproduction of adversarial volumeRatio boundary case (backtest = 1.0510 > 1.05 -> false; old Hook = 1.0483 <= 1.05)!
  // Prior 20 bars all have volume = 100 (avg = 100); 21st bar has volume = 105.1 -> backtest volumeRatio = 105.1 / 100 = 1.0510!
  // (Old Hook included 105.1 in SMA20: avg = (19*100 + 105.1)/20 = 100.255 -> 105.1 / 100.255 = 1.048326 <= 1.05!)
  const baseTs = 1734000000
  const bars21: Bar[] = Array.from({ length: 21 }, (_, i) => {
    const ts = baseTs + i * 900
    return {
      time: ts,
      end: (ts + 900) * 1000 - 1,
      open: 95000,
      high: 95100,
      low: 94900,
      close: 95050,
      volume: i === 20 ? 105.1 : 100,
      quote: 9500000,
      buy: 5200000,
    }
  })

  const eng = new Engine({ bars: bars21, higher: [], metrics: [], funding: [] }, preset('composite', false))
  let lastFrame: any
  for (const b of bars21) lastFrame = eng.step(b)
  assert.equal(Number(lastFrame.values.volumeRatio.toFixed(4)), 1.051)

  // Top-level Rule[] array passed directly to validateHookExpr & evaluateHookExpr MUST work AND return hit = false (1.0510 > 1.05)!
  const topLevelArrayRule = [{ key: 'volumeRatio', op: 'lte', value: 1.05 }]
  const validatedArr = validateHookExpr(topLevelArrayRule)
  assert.ok(Array.isArray((validatedArr as any).all))
  const hookVolEval = evaluateHookExpr(topLevelArrayRule as any, {
    symbol: 'BTCUSDT',
    closedBars: bars21,
    quote: { lastPrice: 95050, markPrice: 95050 },
  })
  assert.equal(hookVolEval.hit, false, `Hook volumeRatio MUST equal backtest 1.0510 (> 1.05 -> false), details: ${hookVolEval.details.join(';')}`)

  // 2) Aligned A1: When derivatives data (metrics/funding) is missing, composite `score` MUST return null (hit = false), NEVER rescaled!
  const scoreRule: Strategy = strategyConfig({
    interval: '15m',
    higher: '4h',
    side: 'long',
    model: 'composite',
    all: [{ key: 'score', op: 'gte', value: 10 }],
    capital: 10000,
    sizing: 'risk',
    size: 1,
    stopPct: 1,
    stopAt: 'percent',
    targets: [{ r: 2, percent: 100 }],
    adds: [],
    breakEvenR: 1,
    trailPct: 0,
    feeBps: 5,
    slippageBps: 2,
    splitPct: 70,
  })
  const warmupBars: Bar[] = Array.from({ length: 240 }, (_, i) => {
    const ts = baseTs + i * 900
    const px = 90000 + i * 30
    return {
      time: ts,
      end: (ts + 900) * 1000 - 1,
      open: px - 10,
      high: px + 40 + (i % 5 === 0 ? 120 : 0),
      low: px - 40 - (i % 7 === 0 ? 90 : 0),
      close: px + 15,
      volume: 100 + (i % 3) * 20,
      quote: 9500000,
      buy: 5800000,
    }
  })
  const higher4h: Bar[] = Array.from({ length: 220 }, (_, i) => {
    const ts = baseTs - 220 * 14400 + i * 14400
    const px = 80000 + i * 80
    return {
      time: ts,
      end: (ts + 14400) * 1000 - 1,
      open: px - 20,
      high: px + 100,
      low: px - 60,
      close: px + 50,
      volume: 1000,
      quote: 90000000,
      buy: 50000000,
    }
  })

  const noDerivEval = evaluateHookExpr(scoreRule as any, {
    symbol: 'BTCUSDT',
    closedBars: warmupBars,
    higherBars: higher4h,
    quote: { lastPrice: 97200, markPrice: 97200 },
  })
  assert.equal(noDerivEval.hit, false, 'Without 5m OI/ratio derivatives data, composite score MUST be null (false), never rescaled!')

  // Now test HookEngine on-demand derivatives fetching (openInterestHist + globalLongShortAccountRatio + fundingRate) matching Engine 100%!
  const lastEnd = warmupBars.at(-1)!.end
  const bucket2 = Math.floor(lastEnd / 300_000) * 300_000 - 300_000
  const bucket1 = bucket2 - 300_000
  const fundingTs = Math.floor(lastEnd / (8 * 3600_000)) * (8 * 3600_000)

  const dir = mkdtempSync(join(tmpdir(), 'dsh-r3-evo-'))
  const store = new Store(join(dir, 'evo.sqlite'))
  const feeds = new Feeds(store, async (url: string) => {
    if (url.includes('openInterestHist')) {
      return [
        { timestamp: bucket1, sumOpenInterest: '50000' },
        { timestamp: bucket2, sumOpenInterest: '50800' }, // +1.6% OI increase
      ]
    }
    if (url.includes('globalLongShortAccountRatio')) {
      return [
        { timestamp: bucket1, longShortRatio: '0.92' },
        { timestamp: bucket2, longShortRatio: '0.88' },
      ]
    }
    if (url.includes('/fapi/v1/fundingRate')) {
      return [{ fundingTime: fundingTs, fundingRate: '-0.0001', markPrice: '97000' }]
    }
    return []
  })
  feeds.chart = async (v: any) => ({
    bars: v.interval === '4h' ? higher4h : warmupBars,
    live: true,
    mark: undefined,
  })
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'paper' }, { connected: false })
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
    symbol,
    markPrice: 97200,
    bidPrice: 97199,
    askPrice: 97201,
    lastPrice: 97200,
    quoteTs: Date.now(),
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 0)
  t.after(() => hooks.shutdown())

  // Compare Research Engine exact score & matches() against HookEngine dry_run!
  const refEngine = new Engine(
    {
      bars: warmupBars,
      higher: higher4h,
      metrics: [
        { ts: bucket1, oi: 50000, ratio: 0.92 },
        { ts: bucket2, oi: 50800, ratio: 0.88 },
      ],
      funding: [{ ts: fundingTs, rate: -0.0001, mark: 97000 }],
    },
    preset('composite', false),
  )
  const refFrames = warmupBars.map((b) => refEngine.step(b))
  const exactScore = refFrames.at(-1)!.scores.long
  assert.ok(typeof exactScore === 'number' && Number.isFinite(exactScore), 'Complete series must produce exact numeric composite score')
  const backtestHit = matches(refFrames, refFrames.length - 1, scoreRule, 'long')

  const liveDryRun = await hooks.manage({
    action: 'dry_run',
    kind: 'dsl',
    symbol: 'BTCUSDT',
    interval: '15m',
    spec: scoreRule,
  })
  assert.equal(liveDryRun.matchedNow, backtestHit, 'HookEngine on-demand derivatives evaluation MUST match strategy_backtest!')
  assert.ok(liveDryRun.details.some((d: string) => d.includes(exactScore!.toFixed(4))))

  // 3) IV-2 & Aligned A3: .dsh/skills/quant-execution/SKILL.md MUST NEVER impersonate strategies/quant-execution/v999.md!
  mkdirSync(join(dir, '.dsh', 'skills', 'quant-execution'), { recursive: true })
  writeFileSync(join(dir, '.dsh', 'skills', 'quant-execution', 'SKILL.md'), '# methodology skill, NOT a versioned strategy!\n')
  mkdirSync(join(dir, 'strategies', 'real-strat'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'real-strat', 'v1.md'), '# real strategy v1\n')

  assert.throws(
    () => mirror.computeStrategyHash('quant-execution', 'v999', { requireRealFile: true }),
    /未找到策略版本文件/,
  )
  assert.equal(
    mirror.computeStrategyHash('quant-execution', 'v999', false).startsWith('tag:'),
    true,
    'Methodology SKILL.md must NEVER return file:SHA256 for non-existent strategy version v999!',
  )

  // Aligned A3: Unbound workspace in Live mode MUST block openPlan, while unbound workspace in Paper mode is allowed!
  const unboundMirror = new WorkspaceMirror(store, () => '')
  assert.throws(
    () => unboundMirror.computeStrategyHash('real-strat', 'v1', { requireRealFile: true }),
    /Live 实盘模式必须绑定有效的量化工作区目录/,
  )
  assert.equal(
    unboundMirror.computeStrategyHash('real-strat', 'v1', { strictIfRegistryExists: true, requireRealFile: false }).startsWith('tag:'),
    true,
  )
})
