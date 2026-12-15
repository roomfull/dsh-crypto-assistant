import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { RiskGuard, defaultQuantAuthConfig } from '../src/host/riskGuard'
import { LiveUmGateway, type UmAccountSnapshot, type UmExecutionPort, type UmOrder, type UmOrderEvent } from '../src/host/autoGateway'
import { PaperUmGateway } from '../src/host/paperUm'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { validateHookExpr, evaluateHookExpr } from '../src/host/hookDsl'
import { HookEngine } from '../src/host/hooks'
import { ExchangeError, NativeToolCatalog, type Tool } from '../src/host/catalog'
import type { Gateway } from '../src/host/rules'
import type { Bar } from '../src/market/analysis'
import { readFileSync } from 'node:fs'

const allCatalogTools: Tool[] = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))

test('[Audit-1 & 2] LiveUmGateway 真实合约杠杆核查（无仓压降/有仓硬拦）、快照禁吞错及单向持仓反向开仓拦截', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-audit-1-2-'))
  mkdirSync(join(dir, 'strategies', 'audit-test'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'audit-test', 'v1.md'), '# audit-test v1\n')
  const store = new Store(join(dir, 'audit12.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const catalog = new NativeToolCatalog(allCatalogTools)
  let btcLeverage = 20
  let failOpenOrdersRpc = false
  let btcPositionAmt = '0'
  const leverageCalls: Array<{ symbol: string; leverage: number }> = []

  const mockGateway: Gateway = {
    account: 'grant-live',
    catalog,
    writable: true,
    async read(tool: string, args = {}) {
      if (tool === 'futures_usds.symbolConfiguration') {
        assert.equal(args.symbol, 'BTCUSDT')
        return [{ symbol: 'BTCUSDT', leverage: btcLeverage, marginType: 'CROSSED' }]
      }
      if (tool === 'futures_usds.getCurrentPositionMode') {
        return { dualSidePosition: false } // One-way mode
      }
      if (tool === 'futures_usds.futuresAccountBalanceV3') {
        return [{ asset: 'USDT', balance: '10000', availableBalance: '9500', crossUnPnl: '0' }]
      }
      if (tool === 'futures_usds.positionInformationV3') {
        // Deliberately put ETHUSDT (2x) AFTER BTCUSDT (20x) so old loop bug would falsely read 2x!
        return [
          { symbol: 'BTCUSDT', positionSide: 'BOTH', positionAmt: btcPositionAmt, entryPrice: '95000', markPrice: '95000', unRealizedProfit: '0', leverage: String(btcLeverage) },
          { symbol: 'ETHUSDT', positionSide: 'BOTH', positionAmt: '0.5', entryPrice: '3000', markPrice: '3000', unRealizedProfit: '0', leverage: '2' },
        ]
      }
      if (tool === 'futures_usds.currentAllOpenOrders') {
        if (failOpenOrdersRpc) throw Error('Upstream timeout reading open orders')
        return []
      }
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') {
        return []
      }
      if (tool === 'futures_usds.getIncomeHistory') {
        return []
      }
      if (tool === 'futures_usds.symbolOrderBookTicker') {
        return { symbol: 'BTCUSDT', bidPrice: '94999.5', askPrice: '95000.5', time: Date.now() }
      }
      if (tool === 'futures_usds.markPrice') {
        return { symbol: 'BTCUSDT', markPrice: '95000', lastFundingRate: '0.0001', time: Date.now() }
      }
      if (tool === 'futures_usds.orderBook') {
        return { bids: [['94999.5', '1']], asks: [['95000.5', '1']] }
      }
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
      throw Error('Unexpected read tool: ' + tool)
    },
    async invoke(tool: string, args) {
      if (tool === 'futures_usds.changeInitialLeverage') {
        leverageCalls.push({ symbol: String(args.symbol), leverage: Number(args.leverage) })
        btcLeverage = Number(args.leverage)
        return { symbol: args.symbol, leverage: btcLeverage }
      }
      if (tool === 'futures_usds.newOrder') {
        return {
          symbol: args.symbol,
          orderId: 1001,
          clientOrderId: args.newClientOrderId,
          side: args.side,
          positionSide: 'BOTH',
          type: args.type,
          status: 'NEW',
          origQty: args.quantity,
          executedQty: '0',
          avgPrice: '0',
          price: args.price || '0',
          updateTime: Date.now(),
        }
      }
      if (tool === 'futures_usds.cancelOrder') {
        return { symbol: args.symbol, origClientOrderId: args.origClientOrderId, status: 'CANCELED' }
      }
      throw Error('Unexpected write tool: ' + tool)
    },
  }

  store.bindUID('grant-live', '990011')
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    { mode: 'live', cooldownMs: 0, maxLeverage: 5, maxSymbolExposureUsdt: 2500, maxTotalExposureUsdt: 5000, workspacePath: dir },
    { connected: true, uid: '990011' },
  )
  const mirror = new WorkspaceMirror(store, () => dir)
  const livePort = new LiveUmGateway(mockGateway, store, feeds, risk)
  const plans = new TradePlanManager(store, risk, mirror, () => livePort)

  // 1) Fail-closed snapshot when currentAllOpenOrders times out
  failOpenOrdersRpc = true
  await assert.rejects(livePort.getAccountSnapshot(), /Upstream timeout/)
  failOpenOrdersRpc = false

  // 2) Symbol has existing LONG position at 20x (> maxLeverage 5x) & leverage omitted -> MUST hard-reject without changing leverage!
  btcPositionAmt = '0.01'
  await assert.rejects(
    plans.openPlan({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'LIMIT',
      entryPrice: 94500,
      quantity: '0.005',
      stopLossPrice: 93500,
      strategyId: 'audit-test',
      thesis: 'should block changing leverage when position exists',
    }),
    /真实杠杆为 20×.*已有持仓或挂单/,
  )
  assert.equal(leverageCalls.length, 0)

  // 3) Flat symbol at 20x & leverage omitted -> MUST auto-lower leverage to maxLeverage (5x) via changeInitialLeverage!
  btcPositionAmt = '0'
  const opened = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 94500,
    quantity: '0.005',
    stopLossPrice: 93500,
    strategyId: 'audit-test',
    thesis: 'auto lower leverage when flat',
  })
  assert.deepEqual(leverageCalls, [{ symbol: 'BTCUSDT', leverage: 5 }])
  assert.equal(opened.leverage, 5)
  await plans.cancelPlan({ planId: opened.planId })

  // 4) One-way mode (!hedgeMode): holding LONG position on BTCUSDT blocks opening reverse SHORT plan!
  btcPositionAmt = '0.01' // now at 5x
  await assert.rejects(
    plans.openPlan({
      symbol: 'BTCUSDT',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 95500,
      quantity: '0.005',
      stopLossPrice: 96500,
      strategyId: 'audit-test',
      thesis: 'reverse position in one-way mode must be rejected',
    }),
    /单向持仓模式下.*已持有反向/,
  )
})

test('[Audit-3] TradePlan 状态机：部分成交止盈同步扩容、离线止盈对账撤残留止损、EMERGENCY_CLOSING 断网重试自愈', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-audit-3-'))
  for (const sid of ['audit-tp', 'audit-emerg']) {
    mkdirSync(join(dir, 'strategies', sid), { recursive: true })
    writeFileSync(join(dir, 'strategies', sid, 'v1.md'), `# ${sid} v1\n`)
  }
  const store = new Store(join(dir, 'audit3.sqlite'))
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    { mode: 'live', cooldownMs: 0, maxRiskPerTradeUsdt: 200, maxSymbolExposureUsdt: 15000, maxTotalExposureUsdt: 20000, workspacePath: dir },
    { connected: true, uid: '888888' },
  )
  const mirror = new WorkspaceMirror(store, () => dir)

  let seq = 1
  let markPrice = 95000
  let positions: UmAccountSnapshot['positions'] = []
  const orders = new Map<string, UmOrder>()
  const calls: string[] = []
  let failProtection = false
  let failReduceOnce = false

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
        quoteTs: Date.now(),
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
        equityUsdt: 20000,
        availableUsdt: 19000,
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
    async ensureLeverage(_s, lev) {
      return lev
    },
    async placeEntryOrder(req) {
      const o: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: 'BOTH',
        type: req.type,
        status: req.type === 'MARKET' ? 'FILLED' : 'NEW',
        origQty: req.quantity,
        executedQty: req.type === 'MARKET' ? req.quantity : '0',
        avgPrice: req.type === 'MARKET' ? String(markPrice) : '0',
        price: req.price || String(markPrice),
        stopPrice: '0',
        reduceOnly: false,
        updateTime: Date.now(),
      }
      orders.set(o.clientOrderId, o)
      if (req.type === 'MARKET') {
        positions = [{ symbol: req.symbol, side: req.side === 'BUY' ? 'LONG' : 'SHORT', qty: req.quantity, entryPrice: markPrice, markPrice, unrealizedPnl: 0, leverage: 3 }]
      }
      return { ...o }
    },
    async placeProtectionOrder(req) {
      calls.push(`placeProt:${req.type}:${req.quantity}`)
      if (failProtection) throw new ExchangeError('-2021', 'Order would immediately trigger', true)
      const o: UmOrder = {
        symbol: req.symbol,
        orderId: String(seq++),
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
      calls.push(`placeReduce:${req.quantity}`)
      if (failReduceOnce) {
        failReduceOnce = false
        throw new ExchangeError('-1007', 'Temporary network failure during emergency close', false)
      }
      const o: UmOrder = {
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
        avgPrice: String(markPrice),
        price: String(markPrice),
        stopPrice: '0',
        reduceOnly: true,
        updateTime: Date.now(),
      }
      orders.set(o.clientOrderId, o)
      positions = []
      return { ...o }
    },
    async queryOrder({ clientOrderId, orderId }) {
      for (const o of orders.values()) {
        if ((clientOrderId && o.clientOrderId === clientOrderId) || (orderId && o.orderId === orderId)) return { ...o }
      }
      return null
    },
    async cancelOrder({ symbol, clientOrderId, orderId }) {
      for (const o of orders.values()) {
        if ((clientOrderId && o.clientOrderId === clientOrderId) || (orderId && o.orderId === orderId)) {
          o.status = 'CANCELED'
          calls.push(`cancel:${o.type}:${o.origQty}`)
          return { ...o }
        }
      }
      throw Error(`Order not found for cancel: ${symbol} ${clientOrderId || orderId}`)
    },
  }

  const plans = new TradePlanManager(store, risk, mirror, () => port)

  // (A) Partial fill increment 0.04 -> 0.10 MUST resize BOTH SL and TP orders!
  const p1 = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 95000,
    quantity: '0.1',
    stopLossPrice: 94000,
    takeProfitPrice: 99000,
    strategyId: 'audit-tp',
    thesis: 'partial fill TP resize',
  })
  positions = [{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.04', entryPrice: 95000, markPrice: 95000, unrealizedPnl: 0, leverage: 3 }]
  await plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: p1.entryOrderId,
    clientOrderId: p1.entryClientId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'PARTIALLY_FILLED',
    origQty: '0.1',
    executedQty: '0.04',
    avgPrice: '95000',
    price: '95000',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0.5',
    eventTime: Date.now(),
  })
  let afterFirst = plans.getPlan(p1.planId)!
  assert.equal(afterFirst.slCoveredQty, '0.04')
  assert.equal(afterFirst.tpCoveredQty, '0.04')

  positions = [{ symbol: 'BTCUSDT', side: 'LONG', qty: '0.1', entryPrice: 95000, markPrice: 95000, unrealizedPnl: 0, leverage: 3 }]
  orders.get(p1.entryClientId)!.status = 'FILLED'
  orders.get(p1.entryClientId)!.executedQty = '0.1'
  await plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:888888',
    symbol: 'BTCUSDT',
    orderId: p1.entryOrderId,
    clientOrderId: p1.entryClientId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'FILLED',
    origQty: '0.1',
    executedQty: '0.1',
    avgPrice: '95000',
    price: '95000',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '1.2',
    eventTime: Date.now(),
  })
  const afterSecond = plans.getPlan(p1.planId)!
  assert.equal(afterSecond.slCoveredQty, '0.1')
  assert.equal(afterSecond.tpCoveredQty, '0.1', 'TP covered qty must expand from 0.04 to 0.1 on fill increment')
  assert.ok(calls.includes('placeProt:TAKE_PROFIT_MARKET:0.1'))
  assert.ok(calls.includes('cancel:TAKE_PROFIT_MARKET:0.04'))

  // (B) Simulate offline TAKE_PROFIT_MARKET fill @ 99000 while position went flat, markPrice later drifted to 96500
  const tpOrder = orders.get(afterSecond.tpClientId)!
  tpOrder.status = 'FILLED'
  tpOrder.executedQty = '0.1'
  tpOrder.avgPrice = '99000'
  positions = []
  markPrice = 96500

  await plans.reconcileActiveEnv()
  const afterReconcile = plans.getPlan(p1.planId)!
  assert.equal(afterReconcile.status, 'CLOSED')
  assert.equal(afterReconcile.closeReason, 'TAKE_PROFIT_FILLED')
  assert.equal(afterReconcile.avgExitPrice, 99000, 'Reconcile must settle at real TP fill price 99000, not markPrice 96500')
  assert.equal(orders.get(afterSecond.slClientId)?.status, 'CANCELED', 'Orphan SL conditional order must be canceled on offline TP fill')

  // (C) EMERGENCY_CLOSING survives initial placeReduceOrder failure and self-heals on subsequent tick()
  markPrice = 95000
  failProtection = true
  failReduceOnce = true
  const p2 = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.05',
    stopLossPrice: 94000,
    strategyId: 'audit-emerg',
    thesis: 'emergency close self-heal test',
  })
  assert.equal(p2.status, 'EMERGENCY_CLOSING')
  assert.equal(positions.length, 1, 'Initial reduce failed due to simulated -1007 network drop')

  // Next tick() must retry emergency close and flatten the position!
  await plans.tick()
  const healed = plans.getPlan(p2.planId)!
  assert.equal(healed.status, 'CLOSED')
  assert.equal(positions.length, 0, 'EMERGENCY_CLOSING must self-heal on tick() and flatten naked position')
})

test('[Audit-4, 5 & 7] 默认配置零路径污染、A2 已发生日亏熔断口径与 hookDsl 5 项新语法求值', () => {
  const def = defaultQuantAuthConfig()
  assert.equal(def.workspacePath, '', 'Default workspacePath must be empty to prevent polluting real directories')
  assert.equal(def.maxDailyWakeups, 0, 'Default maxDailyWakeups must be 0 (unlimited)')

  const dir = mkdtempSync(join(tmpdir(), 'dsh-audit-457-'))
  const store = new Store(join(dir, 'audit457.sqlite'))
  try {
    const risk = new RiskGuard(store)
    risk.updateFromPanel(
      { mode: 'paper', cooldownMs: 0, maxDailyLossUsdt: 60, maxRiskPerTradeUsdt: 25, maxSymbolExposureUsdt: 2000, maxTotalExposureUsdt: 5000 },
      { connected: false },
    )

    // A2: dailyNetPnlUsdt = -55 (> -60), plannedLoss = 20 (<= 25) -> MUST pass even though -55 - 20 = -75 < -60
    const res = risk.validateOpenPlan({
      envKey: 'paper:default',
      symbol: 'BTCUSDT',
      side: 'LONG',
      hedgeMode: false,
      entryRefPrice: 100000,
      stopLossPrice: 98000,
      finalQty: '0.01', // plannedLoss = 0.01 * 2000 = 20 USDT
      leverage: 3,
      quoteAgeMs: 100,
      existingPositions: [],
      openEntryOrders: [],
      dailyNetPnlUsdt: -55,
    })
    assert.ok(res.plannedLossUsdt >= 20 && res.plannedLossUsdt <= 25)

    // Once already incurred daily loss reaches -60:
    // - Paper mode (`paper:default`): soft advisory warning (does NOT hard-block AI cultivation)
    // - Live mode (`live:uid:888888`): hard circuit breaker blocks new entry!
    const paperDailyRes = risk.validateOpenPlan({
      envKey: 'paper:default',
      symbol: 'BTCUSDT',
      side: 'LONG',
      hedgeMode: false,
      entryRefPrice: 100000,
      stopLossPrice: 99000,
      finalQty: '0.01',
      leverage: 3,
      quoteAgeMs: 100,
      existingPositions: [],
      openEntryOrders: [],
      dailyNetPnlUsdt: -60,
    })
    assert.match(paperDailyRes.advisoryWarning || '', /模拟盘日亏复盘提醒|已触及复盘阈值/)

    assert.throws(
      () =>
        risk.validateOpenPlan({
          envKey: 'live:uid:888888',
          symbol: 'BTCUSDT',
          side: 'LONG',
          hedgeMode: false,
          entryRefPrice: 100000,
          stopLossPrice: 99000,
          finalQty: '0.01',
          leverage: 3,
          quoteAgeMs: 100,
          existingPositions: [],
          openEntryOrders: [],
          dailyNetPnlUsdt: -60,
        }),
      /已触及亏损红线/,
    )
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }

  // hookDsl: sequence + oi + mfeR + maeR + unfilledAgeSec
  const closedBars: Bar[] = Array.from({ length: 30 }, (_, i) => {
    const t = 1734000000 + i * 900
    return {
      time: t,
      end: (t + 900) * 1000 - 1,
      open: 95000 + i * 10,
      high: 95050 + i * 10,
      low: 94950 + i * 10,
      close: i === 27 ? 94800 : 95020 + i * 10,
      volume: 100,
    }
  })
  const expr = validateHookExpr({
    all: [
      {
        sequence: [
          { field: 'close', op: 'lt', value: 94900, withinBars: 5 },
          { field: 'close', op: 'gt', value: 95200 },
        ],
      },
      { field: 'oi', op: 'gte', value: 18000 },
      { field: 'mfeR', op: 'gte', value: 1.5 },
      { field: 'maeR', op: 'lte', value: 0.5 },
      { field: 'unfilledAgeSec', op: 'gt', value: 120 },
    ],
  })
  const evalRes = evaluateHookExpr(expr, {
    symbol: 'BTCUSDT',
    closedBars,
    unfilledAgeSec: 185,
    quote: {
      lastPrice: 95320,
      markPrice: 95320,
      bidPrice: 95319,
      askPrice: 95321,
      oi: 21500,
    },
    position: {
      qty: 0.1,
      side: 'LONG',
      entryPrice: 95000,
      unrealizedPnl: 32,
      initialRiskUsdt: 100, // mfeR = 160 / 100 = 1.6, maeR = 40 / 100 = 0.4
      mfeUsdt: 160,
      maeUsdt: 40,
    },
  })
  assert.equal(evalRes.hit, true, `Expected DSL hit, got details: ${evalRes.details.join(' | ')}`)
})

test('[Audit-6 & 8] HookEngine planId 精确过滤、Outbox 固定 messageId 幂等重推、TokenMeter 软遥测与 Paper 8h 资金费结算', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-audit-68-'))
  const store = new Store(join(dir, 'audit68.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  // Start just before 08:00:00 UTC (e.g. 2026-12-14T07:59:50Z)
  let nowTs = Date.UTC(2026, 11, 14, 7, 59, 50)
  const realNow = Date.now
  Date.now = () => nowTs
  t.after(() => {
    Date.now = realNow
  })

  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    { mode: 'paper', cooldownMs: 0, maxRiskPerTradeUsdt: 200, maxSymbolExposureUsdt: 25000, maxTotalExposureUsdt: 50000, workspacePath: dir },
    { connected: false },
  )
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
    symbol,
    markPrice: 100000,
    bidPrice: 99999,
    askPrice: 100001,
    lastPrice: 100000,
    quoteTs: nowTs,
    fundingRate: 0.0005, // +5 bps (LONG pays 5 USDT on 10,000 USDT notional)
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 0)
  t.after(() => hooks.shutdown())

  // Open and cancel a prior BTCUSDT LIMIT plan (planB), then open active planA (single unfinished plan per symbol/side)
  const planB = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 97500,
    quantity: '0.01',
    stopLossPrice: 96500,
    strategyId: 'audit-hook',
    thesis: 'plan B (prior plan on same symbol)',
  })
  await plans.cancelPlan({ planId: planB.planId })

  const planA = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 98000,
    quantity: '0.01',
    stopLossPrice: 97000,
    strategyId: 'audit-hook',
    thesis: 'plan A',
  })

  // Register order hook bound strictly to planA.planId
  await hooks.manage(
    {
      action: 'create',
      kind: 'order',
      symbol: 'BTCUSDT',
      prompt: 'Wake only when planA fills',
      spec: { planId: planA.planId, on: ['FILLED'] },
    },
    'sess-quant',
  )

  // Fire order FILLED event for planB -> MUST NOT trigger planA's hook!
  const fakeEventBase: Omit<UmOrderEvent, 'orderId' | 'clientOrderId'> = {
    env: 'paper',
    accountKey: 'paper:default',
    symbol: 'BTCUSDT',
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'FILLED',
    origQty: '0.01',
    executedQty: '0.01',
    avgPrice: '97500',
    price: '97500',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0.2',
    eventTime: nowTs,
  }
  hooks.handleOrderEvent({ ...fakeEventBase, orderId: planB.entryOrderId, clientOrderId: planB.entryClientId })
  assert.equal(hooks.listOutbox().length, 0, 'Order hook with spec.planId must ignore other plans on same symbol')

  // Setup mock DSH hostCtx with realistic agent.inbox.nextTurn + tokenMeter + initial flush=false
  const inboxNextTurn: any[] = []
  let flushOk = false
  const sessionObj = { id: 'sess-quant' }
  hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'workspaceRegistry') return { archivedSessionIds: [] }
      if (svc === 'tokenMeter') {
        return {
          contextPressure: () => ({ pressureTokens: 102400, contextWindow: 128000 }), // 80% -> soft /compact hint!
          measure: () => ({ totalTokens: 102400 }),
        }
      }
      if (svc === 'agents') {
        return {
          get(sid: string) {
            if (sid !== 'sess-quant') return undefined
            return {
              id: sid,
              status: 'running',
              session: sessionObj,
              inbox: {
                nextTurn: inboxNextTurn,
                nextStep: [],
                remove(id: string) {
                  const idx = inboxNextTurn.findIndex((m) => m.id === id)
                  if (idx >= 0) inboxNextTurn.splice(idx, 1)
                },
              },
              followup(msg: any) {
                inboxNextTurn.push(msg)
              },
            }
          },
        }
      }
      if (svc === 'sessions') {
        return {
          async flush() {
            return flushOk
          },
        }
      }
      return undefined
    },
  })

  // Now fire order FILLED event for planA -> triggers outbox! First attempt has flushOk = false
  hooks.handleOrderEvent({ ...fakeEventBase, orderId: planA.entryOrderId, clientOrderId: planA.entryClientId })
  await new Promise((r) => setTimeout(r, 20))

  assert.equal(inboxNextTurn.length, 1, 'First attempt pushed message into memory inbox')
  const firstMsgId = inboxNextTurn[0].id
  assert.equal(hooks.listOutbox()[0].status, 'pending')

  // Retry after flush recovers -> MUST NOT push duplicate message into inboxNextTurn!
  flushOk = true
  nowTs += 5000
  await hooks.processOutbox(nowTs)
  assert.equal(hooks.listOutbox()[0].status, 'delivered')
  assert.equal(inboxNextTurn.length, 1, 'Outbox retry must reuse fixed messageId without duplicate inbox entries')
  assert.equal(inboxNextTurn[0].id, firstMsgId)
  assert.match(inboxNextTurn[0].content[0].text, /~102400 Tokens \/ 128000 \(80%\).*\/compact/)
  assert.equal(hooks.getSessionTokenSummary()[0]?.ratioPct, 80)

  // Cancel unfilled limit planA before testing exact Paper 8h funding fee settlement
  await plans.cancelPlan({ planId: planA.planId })

  // Open 0.1 BTC MARKET LONG @ ~100,001 right before 08:00:00 UTC
  nowTs = Date.UTC(2026, 11, 14, 7, 59, 55)
  const fundedPlan = await plans.openPlan({
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.1',
    stopLossPrice: 99000,
    strategyId: 'audit-funding',
    thesis: '8h funding settlement test',
  })
  assert.equal(fundedPlan.status, 'PROTECTED')
  const snapBefore08 = await paper.getAccountSnapshot()

  // Cross 08:00:00 UTC boundary -> 0.1 * 100,000 * 0.0005 = 5.00 USDT funding deduction!
  nowTs = Date.UTC(2026, 11, 14, 8, 0, 5)
  await paper.tick(nowTs)
  const snapAfter08 = await paper.getAccountSnapshot()
  const balanceDelta = Number((snapAfter08.equityUsdt - snapBefore08.equityUsdt).toFixed(4))
  assert.equal(balanceDelta, -5, 'Crossing 08:00 UTC must settle -5.00 USDT funding fee on 10,000 USDT LONG position')

  // Ticking again at 08:15:00 UTC (same 8h window) must NOT double-charge funding
  nowTs = Date.UTC(2026, 11, 14, 8, 15, 0)
  await paper.tick(nowTs)
  const snapSameWindow = await paper.getAccountSnapshot()
  assert.equal(Number(snapSameWindow.equityUsdt.toFixed(4)), Number(snapAfter08.equityUsdt.toFixed(4)))
})
