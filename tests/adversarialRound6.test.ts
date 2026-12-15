import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as drain } from 'node:timers/promises'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { Assistant } from '../src/host/assistant'
import { RiskGuard } from '../src/host/riskGuard'
import { PaperUmGateway } from '../src/host/paperUm'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager, type PlanWakeNotice } from '../src/host/tradePlan'
import { HookEngine } from '../src/host/hooks'

function setupHarness(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r6-'))
  mkdirSync(join(dir, 'strategies', 'r6-strat'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'r6-strat', 'v1.md'), '# r6-strat v1\n')
  writeFileSync(join(dir, 'MEMORY.md'), '# memory\n')

  const store = new Store(join(dir, 'r6.sqlite'))
  const feeds = new Feeds(store, async () => [])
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
  const market = { px: 95000 }
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
    symbol,
    markPrice: market.px,
    bidPrice: market.px - 1,
    askPrice: market.px + 1,
    lastPrice: market.px,
    quoteTs: Date.now(),
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const wakeNotices: PlanWakeNotice[] = []
  plans.onWakeNotice = (n) => wakeNotices.push(n)
  paper.onOrderEvent = (ev) => {
    void plans.handleOrderEvent(ev)
  }
  paper.onReset = () => {
    plans.abortPaperPlansOnReset()
  }

  t.after(async () => {
    await drain()
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  return { dir, store, feeds, risk, mirror, market, paper, plans, wakeNotices }
}

function makeBarrier() {
  let markStarted!: () => void
  let releaseWait!: () => void
  const started = new Promise<void>((r) => {
    markStarted = r
  })
  const wait = new Promise<void>((r) => {
    releaseWait = r
  })
  return {
    started,
    release: releaseWait,
    async block() {
      markStarted()
      await wait
    },
  }
}

const baseOpen = {
  symbol: 'BTCUSDT',
  side: 'LONG',
  entryType: 'MARKET',
  quantity: '0.010',
  stopLossPrice: 93800,
  takeProfitPrice: 99000,
  strategyId: 'r6-strat',
  thesis: 'r6 regression',
}

const tightOpen = { ...baseOpen, stopLossPrice: 94500 }

async function createTimedOutEntry(ctx: ReturnType<typeof setupHarness>, args = baseOpen) {
  const submit = ctx.paper.placeEntryOrder.bind(ctx.paper)
  let pendingReq!: Parameters<typeof submit>[0]
  ctx.paper.placeEntryOrder = async (req) => {
    pendingReq = req
    throw new Error('upstream timeout')
  }
  const first = await ctx.plans.openPlan(args)
  ctx.paper.placeEntryOrder = submit
  ctx.store.db.prepare('UPDATE quant_plans SET created_at=? WHERE plan_id=?').run(Date.now() - 20_000, first.planId)
  await ctx.plans.reconcileActiveEnv()
  assert.equal(ctx.plans.getPlan(first.planId)?.status, 'REJECTED')
  return {
    first,
    deliver: async () => {
      const ord = await submit(pendingReq)
      await drain()
      return ord
    },
  }
}

test('[R6-P0-01 & 02] 加仓超时且全平后才收到迟到 WS 成交立即复活挂止损；持仓 >15s 后单次空快照防抖绝不误撤止损', async (t) => {
  // 01: addPlan times out -> base position closed -> late add WS event arrives -> plan revives from CLOSED & attaches SELL 0.003 SL
  const ctx1 = setupHarness(t)
  const { planId } = await ctx1.plans.openPlan(baseOpen)
  ctx1.market.px = 96000
  const submit = ctx1.paper.placeEntryOrder.bind(ctx1.paper)
  let delayedAdd!: Parameters<typeof submit>[0]
  ctx1.paper.placeEntryOrder = async (req) => {
    delayedAdd = req
    throw new Error('add timeout')
  }
  await ctx1.plans.addPlan({ planId, quantity: '0.003' }).catch(() => {})
  ctx1.paper.placeEntryOrder = submit
  await ctx1.plans.closePlan({ planId })
  assert.equal(ctx1.plans.getPlan(planId)?.status, 'CLOSED')

  await submit(delayedAdd)
  await drain()
  await ctx1.plans.tick(Date.now() + 60_000)
  await ctx1.plans.reconcileActiveEnv()
  const snap1 = await ctx1.paper.getAccountSnapshot()
  const revived1 = ctx1.plans.getPlan(planId)!
  assert.equal(revived1.status, 'PROTECTED')
  assert.equal(snap1.positions[0]?.qty, '0.003')
  assert.ok(snap1.openAlgoOrders.some((o) => o.type === 'STOP_MARKET' && o.side === 'SELL' && o.origQty === '0.003'))

  // Duplicate WS delivery is strictly idempotent
  await ctx1.plans.handleOrderEvent({
    env: 'paper',
    accountKey: ctx1.paper.accountKey(),
    symbol: 'BTCUSDT',
    orderId: revived1.entryOrderId,
    clientOrderId: revived1.entryClientId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'MARKET',
    status: 'FILLED',
    origQty: '0.003',
    executedQty: '0.003',
    avgPrice: String(revived1.avgEntryPrice),
    price: '0',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })
  assert.equal(ctx1.plans.getPlan(planId)?.filledQty, '0.013')

  // 02: >15s after entry, a single transient empty position snapshot MUST NOT cancel live STOP_MARKET
  const ctx2 = setupHarness(t)
  const p2 = await ctx2.plans.openPlan(baseOpen)
  const realNow = Date.now()
  t.mock.method(Date, 'now', () => realNow + 25_000)
  const origSnap2 = ctx2.paper.getAccountSnapshot.bind(ctx2.paper)
  let injectedEmpty = false
  ctx2.paper.getAccountSnapshot = async (...args) => {
    const s = await origSnap2(...args)
    if (!injectedEmpty) {
      injectedEmpty = true
      return { ...s, positions: [] }
    }
    return s
  }
  await ctx2.plans.reconcileActiveEnv()
  ctx2.paper.getAccountSnapshot = origSnap2
  await ctx2.plans.reconcileActiveEnv()
  const snap2 = await ctx2.paper.getAccountSnapshot()
  assert.equal(ctx2.plans.getPlan(p2.planId)?.status, 'PROTECTED')
  assert.equal(snap2.positions[0]?.qty, '0.01')
  assert.ok(snap2.openAlgoOrders.some((o) => o.type === 'STOP_MARKET' && o.origQty === '0.01'))
})

test('[R6-P0-03 & Aligned A1] 单向模式反向老单迟到成交：部分冲销缩止损、等额轧平结清、超额翻仓复活原超时计划接管净余仓挂原止损并 CRITICAL 唤醒', async (t) => {
  // Subcase A (Reversal: old LONG 0.010 > new SHORT 0.006 -> flattens SHORT, revives old LONG for 0.004 with SELL 0.004 SL + CRITICAL)
  const ctxRev = setupHarness(t)
  const { first: oldLong, deliver } = await createTimedOutEntry(ctxRev, baseOpen)
  const activeShort = await ctxRev.plans.openPlan({
    ...baseOpen,
    side: 'SHORT',
    quantity: '0.006',
    stopLossPrice: 96000,
    takeProfitPrice: 91000,
  })
  await deliver()
  const snapEarly = await ctxRev.paper.getAccountSnapshot()
  assert.equal(ctxRev.plans.getPlan(activeShort.planId)?.status, 'CLOSED')
  const revivedLong = ctxRev.plans.getPlan(oldLong.planId)!
  assert.equal(revivedLong.status, 'PROTECTED')
  assert.equal(revivedLong.filledQty, '0.01')
  assert.equal(revivedLong.closedQty, '0.006')
  assert.equal(snapEarly.positions.length, 1)
  assert.equal(snapEarly.positions[0].side, 'LONG')
  assert.equal(snapEarly.positions[0].qty, '0.004')
  assert.ok(snapEarly.openAlgoOrders.some((o) => o.type === 'STOP_MARKET' && o.side === 'SELL' && o.origQty === '0.004'))
  assert.ok(!snapEarly.openAlgoOrders.some((o) => o.side === 'BUY' && o.type === 'STOP_MARKET'))
  assert.ok(ctxRev.wakeNotices.some((w) => w.priority === 'CRITICAL'))

  // Reconcile twice 30s later -> remains PROTECTED with SELL 0.004 SL intact
  const baseMs = Date.now()
  t.mock.method(Date, 'now', () => baseMs + 30_000)
  await ctxRev.plans.reconcileActiveEnv()
  await ctxRev.plans.reconcileActiveEnv()
  const snapLate = await ctxRev.paper.getAccountSnapshot()
  assert.equal(ctxRev.plans.getPlan(oldLong.planId)?.status, 'PROTECTED')
  assert.ok(snapLate.openAlgoOrders.some((o) => o.type === 'STOP_MARKET' && o.side === 'SELL' && o.origQty === '0.004'))

  // Subcase B (Partial opposite netting: old LONG 0.004 < new SHORT 0.010 -> SHORT stays PROTECTED with BUY 0.006 SL)
  const ctxNet = setupHarness(t)
  const { deliver: deliverSmall } = await createTimedOutEntry(ctxNet, { ...baseOpen, quantity: '0.004' })
  const bigShort = await ctxNet.plans.openPlan({
    ...baseOpen,
    side: 'SHORT',
    quantity: '0.010',
    stopLossPrice: 96000,
    takeProfitPrice: 91000,
  })
  await deliverSmall()
  const snapNet = await ctxNet.paper.getAccountSnapshot()
  const updatedShort = ctxNet.plans.getPlan(bigShort.planId)!
  assert.equal(updatedShort.status, 'PROTECTED')
  assert.equal(updatedShort.closedQty, '0.004')
  assert.equal(snapNet.positions[0]?.side, 'SHORT')
  assert.equal(snapNet.positions[0]?.qty, '0.006')
  assert.ok(snapNet.openAlgoOrders.some((o) => o.type === 'STOP_MARKET' && o.side === 'BUY' && o.origQty === '0.006'))
})

test('[R6-P1-04, 05, 06, 07, 08, 14 & 15 · Aligned A2] 未成交首单归并底仓成本、跨币种总敞口、削减零成交/均价恶化直接紧急全平+CRITICAL、复活手续费与多笔分价均价', async (t) => {
  // 04: Merge late fill into UNFILLED LIMIT first order -> subsequent LIMIT fill matches Paper ledger avgEntryPrice to <1e-6
  const ctx4 = setupHarness(t)
  const { deliver: del4 } = await createTimedOutEntry(ctx4, tightOpen)
  const limPlan = await ctx4.plans.openPlan({ ...tightOpen, entryType: 'LIMIT', entryPrice: 94800 })
  await del4()
  ctx4.market.px = 94799
  await ctx4.paper.tick()
  await drain()
  await ctx4.plans.reconcileActiveEnv()
  const snap4 = await ctx4.paper.getAccountSnapshot()
  assert.ok(Math.abs(ctx4.plans.getPlan(limPlan.planId)!.avgEntryPrice - snap4.positions[0].entryPrice) < 1e-6)

  // 05: Cross-symbol total exposure cap (BTC 1900 + ETH 900 = 2800 > 2500):
  // T=0 protects full 0.020 BTC & arms 60s AI watchdog; T>=60s trims ONLY excess BTC so total <= 2500
  const ctx5 = setupHarness(t)
  ctx5.risk.updateFromPanel({ maxTotalExposureUsdt: 2500 }, { connected: false })
  ctx5.paper.setQuoteProvider((sym) => {
    const px = sym === 'ETHUSDT' ? 3000 : 95000
    return {
      symbol: sym,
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
  })
  const { deliver: del5 } = await createTimedOutEntry(ctx5, tightOpen)
  await ctx5.plans.openPlan({ ...baseOpen, symbol: 'ETHUSDT', quantity: '0.300', stopLossPrice: 2980, takeProfitPrice: 3200 })
  const btc5 = await ctx5.plans.openPlan(tightOpen)
  await del5()
  assert.equal(ctx5.plans.getPlan(btc5.planId)?.slCoveredQty, '0.02')
  await ctx5.plans.tick(Date.now() + 61_000)
  const snap5 = await ctx5.paper.getAccountSnapshot()
  const total5 = snap5.positions.reduce((s, p) => s + Number(p.qty) * p.markPrice, 0)
  assert.ok(total5 <= 2500)

  // 06 & 07: First watchdog trim EXPIRED (0 fill) keeps full STOP_MARKET without wiping compliant base, and retries excess trim on next tick!
  const ctx6 = setupHarness(t)
  const { deliver: del6 } = await createTimedOutEntry(ctx6, baseOpen)
  const act6 = await ctx6.plans.openPlan(baseOpen)
  const origReduce6 = ctx6.paper.placeReduceOrder.bind(ctx6.paper)
  let trimCalls = 0
  ctx6.paper.placeReduceOrder = async (req) => {
    if (++trimCalls === 1) {
      return {
        ...req,
        orderId: '99101',
        isAlgo: false,
        status: 'EXPIRED',
        origQty: req.quantity,
        executedQty: '0',
        avgPrice: '0',
        price: '0',
        stopPrice: '0',
        reduceOnly: true,
        updateTime: Date.now(),
      }
    }
    return origReduce6(req)
  }
  await del6()
  await ctx6.plans.tick(Date.now() + 61_000)
  assert.equal(ctx6.plans.getPlan(act6.planId)?.slCoveredQty, '0.02')
  assert.equal(ctx6.plans.getPlan(act6.planId)?.riskDecisionDeadlineAt, 1)
  await ctx6.plans.tick(Date.now() + 80_000)
  assert.equal((await ctx6.paper.getAccountSnapshot()).positions[0]?.qty, '0.019')
  assert.equal(ctx6.plans.getPlan(act6.planId)?.slCoveredQty, '0.019')
  assert.ok(ctx6.wakeNotices.some((w) => w.priority === 'CRITICAL'))

  const ctx7 = setupHarness(t)
  const { deliver: del7 } = await createTimedOutEntry(ctx7, baseOpen)
  const act7 = await ctx7.plans.openPlan(baseOpen)
  ctx7.wakeNotices.length = 0
  await del7()
  assert.ok(ctx7.wakeNotices.some((w) => w.priority === 'CRITICAL'))
  await ctx7.plans.tick(Date.now() + 61_000)
  assert.equal((await ctx7.paper.getAccountSnapshot()).positions[0]?.qty, '0.019')
  assert.equal(ctx7.plans.getPlan(act7.planId)?.slCoveredQty, '0.019')

  // 08: Late fill at 98200 pulls merged avgEntryPrice to ~96620; T=0 attaches 0.020 SL + CRITICAL, T>=60s trims ONLY excess down to safeQty 0.008!
  const ctx8 = setupHarness(t)
  const { deliver: del8 } = await createTimedOutEntry(ctx8, baseOpen)
  const act8 = await ctx8.plans.openPlan(baseOpen)
  ctx8.wakeNotices.length = 0
  ctx8.market.px = 98200
  await del8()
  assert.ok(ctx8.wakeNotices.some((w) => w.priority === 'CRITICAL'))
  assert.equal(ctx8.plans.getPlan(act8.planId)?.slCoveredQty, '0.02')
  await ctx8.plans.tick(Date.now() + 61_000)
  const snap8 = await ctx8.paper.getAccountSnapshot()
  assert.equal(snap8.positions[0]?.qty, '0.008')
  assert.equal(ctx8.plans.getPlan(act8.planId)?.slCoveredQty, '0.008')

  // 14: Solo revival records late fill commission matching Paper ledger
  const ctx14 = setupHarness(t)
  const { first: soloFirst, deliver: del14 } = await createTimedOutEntry(ctx14, baseOpen)
  await del14()
  const ledger14 = ctx14.store.db.prepare('SELECT SUM(fee_usdt) AS fees FROM paper_um_realized').get() as { fees: number }
  assert.ok(ledger14.fees > 0)
  assert.ok(Math.abs(ctx14.plans.getPlan(soloFirst.planId)!.feeUsdt - ledger14.fees) < 1e-6)

  // 15: Multi-slice late fill with cumulative avgPrice computes exact slice notional delta
  const ctx15 = setupHarness(t)
  const { first: multiFirst } = await createTimedOutEntry(ctx15, tightOpen)
  const act15 = await ctx15.plans.openPlan(tightOpen)
  const base15 = act15.avgEntryPrice
  for (const [st, q, ap] of [
    ['PARTIALLY_FILLED', '0.004', '95000'],
    ['FILLED', '0.010', '95600'],
  ] as const) {
    await ctx15.plans.handleOrderEvent({
      env: 'paper',
      accountKey: ctx15.paper.accountKey(),
      symbol: 'BTCUSDT',
      orderId: '771122',
      clientOrderId: multiFirst.entryClientId,
      isAlgo: false,
      side: 'BUY',
      positionSide: 'BOTH',
      orderType: 'MARKET',
      status: st,
      origQty: '0.010',
      executedQty: q,
      avgPrice: ap,
      price: '0',
      stopPrice: '0',
      reduceOnly: false,
      realizedPnl: '0',
      feeUsdt: '0',
      eventTime: Date.now(),
    })
  }
  const expectedAvg15 = (base15 * 0.01 + 95000 * 0.004 + 96000 * 0.006) / 0.02
  assert.ok(Math.abs(ctx15.plans.getPlan(act15.planId)!.avgEntryPrice - expectedAvg15) < 1e-6)
})

test('[R6-P1-09..13 & P2-16] 持仓巡检独立清理旧止损、加仓改止损 -32042 冻结、发单前重验最新风控上限、断流全平单先结算拒重开、部分减仓验 minQty 与 Ratio/OI 接口解耦', async (t) => {
  // 09: Failed old-SL cancel during modifyProtection drains on normal holding tick() / reconcile
  const ctx9 = setupHarness(t)
  const p9 = await ctx9.plans.openPlan(baseOpen)
  const origCancel9 = ctx9.paper.cancelOrder.bind(ctx9.paper)
  ctx9.paper.cancelOrder = async (req) => {
    if (req.clientOrderId === p9.slClientId) throw new Error('cancel old SL timeout')
    return origCancel9(req)
  }
  ctx9.market.px = 96000
  await ctx9.plans.modifyProtection({ planId: p9.planId, stopLossPrice: 94500 })
  assert.equal(ctx9.plans.getPlan(p9.planId)!.pendingCancelOrders.length, 1)
  ctx9.paper.cancelOrder = origCancel9
  await ctx9.plans.tick(Date.now() + 20_000)
  assert.equal(ctx9.plans.getPlan(p9.planId)!.pendingCancelOrders.length, 0)
  assert.equal((await ctx9.paper.getAccountSnapshot()).openAlgoOrders.filter((o) => o.type === 'STOP_MARKET').length, 1)

  // 10: addPlan tightening SL encountering -32042 freezes autonomous trading
  const ctx10 = setupHarness(t)
  const p10 = await ctx10.plans.openPlan(baseOpen)
  ctx10.market.px = 96000
  ctx10.paper.placeProtectionOrder = async () => {
    throw Object.assign(new Error('extra verification required'), { mcpCode: -32042 })
  }
  await assert.rejects(() => ctx10.plans.addPlan({ planId: p10.planId, quantity: '0.003', stopLossPrice: 95100 }))
  assert.equal(ctx10.risk.config.paused, true)

  // 11: Panel lowers maxRiskPerTradeUsdt from 25 -> 1 while addPlan awaits placeProtectionOrder -> pre-submit re-check blocks add
  const ctx11 = setupHarness(t)
  const p11 = await ctx11.plans.openPlan(baseOpen)
  ctx11.market.px = 96000
  const gate11 = makeBarrier()
  const origPlaceProt11 = ctx11.paper.placeProtectionOrder.bind(ctx11.paper)
  ctx11.paper.placeProtectionOrder = async (req) => {
    ctx11.paper.placeProtectionOrder = origPlaceProt11
    await gate11.block()
    return origPlaceProt11(req)
  }
  const addTask11 = ctx11.plans.addPlan({ planId: p11.planId, quantity: '0.006', stopLossPrice: 95100 }).catch((e) => e)
  await gate11.started
  await Assistant.prototype.panel.call(
    { risk: ctx11.risk, store: ctx11.store, plans: ctx11.plans, paperUm: ctx11.paper, api: { ready: false, account: '' } },
    'quantConfig',
    { maxRiskPerTradeUsdt: 1 },
  )
  gate11.release()
  const res11 = await addTask11
  assert.ok(res11 instanceof Error)
  assert.equal((await ctx11.paper.getAccountSnapshot()).positions[0]?.qty, '0.01')

  // 12: LIMIT full-close fills while WS stream is disconnected -> subsequent addPlan settles close & rejects re-opening!
  const ctx12 = setupHarness(t)
  const p12 = await ctx12.plans.openPlan(tightOpen)
  await ctx12.plans.closePlan({ planId: p12.planId, type: 'LIMIT', price: 96000 })
  const savedListener = ctx12.paper.onOrderEvent
  ctx12.paper.onOrderEvent = undefined
  ctx12.market.px = 96500
  await ctx12.paper.tick()
  ctx12.paper.onOrderEvent = savedListener
  await assert.rejects(() => ctx12.plans.addPlan({ planId: p12.planId, quantity: '0.003' }), /已全部成交结清|无.*实际持仓/)
  assert.equal((await ctx12.paper.getAccountSnapshot()).positions.length, 0)
  assert.equal(ctx12.plans.getPlan(p12.planId)?.status, 'CLOSED')

  // 13: Partial close rejected when minQty is '0' (unverified), while full close remains permitted
  const ctx13 = setupHarness(t)
  const p13 = await ctx13.plans.openPlan(baseOpen)
  const origQuote13 = ctx13.paper.getMarketQuote.bind(ctx13.paper)
  ctx13.paper.getMarketQuote = async (sym) => ({ ...(await origQuote13(sym)), minQty: '0' })
  await assert.rejects(() => ctx13.plans.closePlan({ planId: p13.planId, closePct: 50 }), /有效步长与最小下单量规则/)
  assert.equal((await ctx13.paper.getAccountSnapshot()).positions[0]?.qty, '0.01')

  // 16: Ratio-only Hook triggers on schedule even when openInterestHist endpoint throws an outage error
  const ctx16 = setupHarness(t)
  const end = Math.floor(Date.now() / 3_600_000) * 3_600_000
  const bars = Array.from({ length: 50 }, (_, i) => {
    const start = end - (50 - i) * 3_600_000
    return {
      time: start / 1000,
      end: start + 3_599_999,
      open: 94900,
      close: 95000,
      high: 95200,
      low: 94800,
      volume: 100,
    }
  })
  let phase = 0
  ctx16.feeds.pinDetail = () => 'local'
  ctx16.feeds.chart = async () => ({ bars: phase === 0 ? bars.slice(0, -1) : bars, live: false, mark: undefined })
  ctx16.feeds.get = async (url) => {
    if (url.includes('openInterestHist')) throw new Error('OI 503 outage')
    if (url.includes('fundingRate')) return []
    return Array.from({ length: 4 }, (_, i) => ({
      timestamp: end - (4 - i) * 300_000,
      longShortRatio: i === 3 ? '0.82' : '1.15',
    }))
  }
  const hooks = new HookEngine(ctx16.store, ctx16.feeds, ctx16.risk, ctx16.plans, ctx16.mirror, () => ctx16.paper, undefined, 0)
  t.after(() => hooks.shutdown())
  const { hook } = await hooks.manage(
    {
      action: 'create',
      kind: 'dsl',
      symbol: 'BTCUSDT',
      interval: '1h',
      once: true,
      onBarClose: true,
      prompt: 'ratio independent of OI outage',
      spec: { key: 'ratio', op: 'lt', value: 1 },
    },
    'sess-r6',
  )
  phase = 1
  await hooks.tick(end + 2_000)
  assert.equal(hooks.getHook(hook.id)?.status, 'triggered')
})
