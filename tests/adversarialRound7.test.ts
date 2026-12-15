import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as drain } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { RiskGuard } from '../src/host/riskGuard'
import { PaperUmGateway } from '../src/host/paperUm'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager, type PlanWakeNotice } from '../src/host/tradePlan'
import { HookEngine } from '../src/host/hooks'
import type { UmMarketQuote } from '../src/host/autoGateway'

function setupR7Harness(t: TestContext, opts?: { aiDecisionTimeoutSec?: number }) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r7-'))
  mkdirSync(join(dir, 'strategies', 'r7-strat'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'r7-strat', 'v1.md'), '# r7-strat v1\n')
  mkdirSync(join(dir, 'strategies', 'eth-strat'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'eth-strat', 'v1.md'), '# eth-strat v1\n')
  writeFileSync(join(dir, 'MEMORY.md'), '# memory\n')

  const store = new Store(join(dir, 'r7.sqlite'))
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
      maxDailyLossUsdt: 50,
      aiDecisionTimeoutSec: opts?.aiDecisionTimeoutSec ?? 60,
      workspacePath: dir,
    },
    { connected: false },
  )
  const mirror = new WorkspaceMirror(store, () => dir)
  const market = { px: 95000, ethPx: 3000, rulesOk: true, quoteDown: false }
  const quoteFn = (symbol: string): UmMarketQuote => {
    if (market.quoteDown) throw new Error('quote unavailable')
    const px = symbol === 'ETHUSDT' ? market.ethPx : market.px
    return {
      symbol,
      markPrice: px,
      bidPrice: px - 1,
      askPrice: px + 1,
      lastPrice: px,
      quoteTs: Date.now(),
      stepSize: market.rulesOk ? '0.001' : '0',
      tickSize: '0.1',
      minQty: market.rulesOk ? '0.001' : '0',
      minNotional: 5,
      rulesVerified: market.rulesOk,
    }
  }
  const paper = new PaperUmGateway(store, feeds, quoteFn)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const wakeNotices: PlanWakeNotice[] = []
  const alerts: string[] = []
  plans.onWakeNotice = (n) => wakeNotices.push(n)
  plans.onAlert = (msg) => alerts.push(msg)
  paper.onOrderEvent = (ev) => {
    void plans.handleOrderEvent(ev)
  }
  paper.onReset = () => {
    plans.abortPaperPlansOnReset()
  }

  t.after(async () => {
    await drain()
    feeds.stop()
    if (!store.closed) store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  return { dir, store, feeds, risk, mirror, market, paper, plans, wakeNotices, alerts, quoteFn }
}

type R7Ctx = ReturnType<typeof setupR7Harness>

const baseLong = {
  symbol: 'BTCUSDT',
  side: 'LONG',
  entryType: 'MARKET',
  quantity: '0.010',
  stopLossPrice: 93800,
  takeProfitPrice: 99000,
  strategyId: 'r7-strat',
  thesis: 'round7 adversarial verification',
}

const tightLong = { ...baseLong, stopLossPrice: 94500 }
const baseShort = { ...baseLong, side: 'SHORT', stopLossPrice: 96000, takeProfitPrice: 91000 }

async function makeTimedOutPlan(ctx: R7Ctx, args = baseLong) {
  const submit = ctx.paper.placeEntryOrder.bind(ctx.paper)
  let savedReq!: Parameters<typeof submit>[0]
  ctx.paper.placeEntryOrder = async (req) => {
    savedReq = req
    throw new Error('simulated upstream timeout')
  }
  const first = await ctx.plans.openPlan(args)
  ctx.paper.placeEntryOrder = submit
  ctx.store.db.prepare('UPDATE quant_plans SET created_at=? WHERE plan_id=?').run(Date.now() - 20_000, first.planId)
  await ctx.plans.reconcileActiveEnv()
  assert.equal(ctx.plans.getPlan(first.planId)?.status, 'REJECTED')
  return {
    first,
    req: savedReq,
    deliver: async () => {
      const ord = await submit(savedReq)
      await drain()
      return ord
    },
  }
}

function cloneDbSnapshot(srcStore: Store, dir: string, name: string) {
  const snapFile = join(dir, `${name}.sqlite`)
  srcStore.db.exec(`VACUUM INTO '${snapFile.replace(/'/g, "''")}'`)
  const store = new Store(snapFile)
  const feeds = new Feeds(store, async () => [])
  const risk = new RiskGuard(store)
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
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
    rulesVerified: true,
  }))
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  paper.onOrderEvent = (ev) => {
    void plans.handleOrderEvent(ev)
  }
  return {
    store,
    feeds,
    risk,
    mirror,
    paper,
    plans,
    close() {
      feeds.stop()
      if (!store.closed) store.close()
    },
  }
}

test('[R7-S1..S4 & ForeignIsolation] 无移交记录裸仓重启找回、外部人工仓位安全隔离、加仓前减仓校准、并发单飞空快照与跨零轴反手均价校准', async (t) => {
  // S1: Order filled on exchange before timeout, WS lost, first 2 queryOrder return null -> REJECTED, restart with 0 active plans & 0 handoffs
  const ctx1 = setupR7Harness(t)
  const realPlace = ctx1.paper.placeEntryOrder.bind(ctx1.paper)
  const realQuery = ctx1.paper.queryOrder.bind(ctx1.paper)
  const savedListener = ctx1.paper.onOrderEvent
  let hiddenCid = ''
  let blind = true
  ctx1.paper.placeEntryOrder = async (req) => {
    hiddenCid = req.clientOrderId
    ctx1.paper.onOrderEvent = undefined
    await realPlace(req)
    ctx1.paper.onOrderEvent = savedListener
    throw new Error('HTTP response lost after exchange execution')
  }
  ctx1.paper.queryOrder = async (req) => {
    if (blind && req.clientOrderId === hiddenCid) {
      return null
    }
    return realQuery(req)
  }
  const s1Plan = await ctx1.plans.openPlan(baseLong)
  ctx1.paper.placeEntryOrder = realPlace
  ctx1.store.db.prepare('UPDATE quant_plans SET created_at=? WHERE plan_id=?').run(Date.now() - 20_000, s1Plan.planId)
  await ctx1.plans.reconcileActiveEnv()
  await ctx1.plans.reconcileActiveEnv()
  assert.equal(ctx1.plans.getPlan(s1Plan.planId)?.status, 'REJECTED')
  assert.equal(ctx1.plans.listPlans({ activeOnly: true }).length, 0)

  blind = false
  ctx1.paper.queryOrder = realQuery
  const restarted = new TradePlanManager(ctx1.store, ctx1.risk, ctx1.mirror, () => ctx1.paper)
  ctx1.paper.onOrderEvent = (ev) => {
    void restarted.handleOrderEvent(ev)
  }
  const recRes = await restarted.reconcileActiveEnv()
  assert.ok(recRes.checked >= 1)
  assert.equal(restarted.getPlan(s1Plan.planId)?.status, 'PROTECTED')
  assert.equal(restarted.getPlan(s1Plan.planId)?.slCoveredQty, '0.01')
  const snap1 = await ctx1.paper.getAccountSnapshot()
  assert.equal(snap1.openAlgoOrders.filter((o) => o.type === 'STOP_MARKET' && o.origQty === '0.01').length, 1)

  // S1b: Genuinely unattributable manual/external position on ETHUSDT -> safely isolated (not flattened!), deduplicated CRITICAL alert, blocks ETH openPlan
  await ctx1.paper.placeEntryOrder({
    symbol: 'ETHUSDT',
    side: 'BUY',
    positionSide: 'BOTH',
    type: 'MARKET',
    quantity: '0.500',
    clientOrderId: 'manual_external_order_1',
  })
  const foreignWakeLog: PlanWakeNotice[] = []
  restarted.onWakeNotice = (w) => foreignWakeLog.push(w)
  await restarted.reconcileActiveEnv()
  await restarted.reconcileActiveEnv() // 2nd call must NOT emit duplicate alert for unchanged qty!
  const foreignAlerts = foreignWakeLog.filter((w) => w.detail.event === 'FOREIGN_POSITION_ISOLATED')
  assert.equal(foreignAlerts.length, 1, 'Foreign position alert must be deduplicated when qty unchanged')
  assert.equal((await ctx1.paper.getAccountSnapshot('ETHUSDT')).positions[0]?.qty, '0.5', 'Never flatten unknown manual position')
  await assert.rejects(
    () =>
      restarted.openPlan({
        symbol: 'ETHUSDT',
        side: 'LONG',
        entryType: 'MARKET',
        quantity: '0.100',
        stopLossPrice: 2950,
        strategyId: 'eth-strat',
        thesis: 'must block conflicting symbol with isolated manual position',
      }),
    /外部\/人工持仓.*安全隔离/,
  )
  // Once external user closes ETHUSDT manually, next reconcile automatically clears foreign lock!
  await ctx1.paper.placeReduceOrder({
    symbol: 'ETHUSDT',
    side: 'SELL',
    positionSide: 'BOTH',
    hedgeMode: false,
    type: 'MARKET',
    quantity: '0.500',
    clientOrderId: 'manual_external_close_1',
  })
  await restarted.reconcileActiveEnv()
  const ethOpened = await restarted.openPlan({
    symbol: 'ETHUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.100',
    stopLossPrice: 2950,
    strategyId: 'eth-strat',
    thesis: 'unblocked after manual position closed',
  })
  assert.equal(ethOpened.status, 'PROTECTED')

  // S2: Partial external reduction from 0.010 -> 0.006 (> 0) right during addPlan -> rejects add, syncs closedQty=0.004 & resizes SL to 0.006
  const ctx2 = setupR7Harness(t)
  const p2 = await ctx2.plans.openPlan(tightLong)
  const origReduce2 = ctx2.paper.placeReduceOrder.bind(ctx2.paper)
  const origNewAlgo2 = ctx2.paper.placeProtectionOrder.bind(ctx2.paper)
  let injectedPartial = false
  ctx2.paper.placeProtectionOrder = async (req) => {
    const ord = await origNewAlgo2(req)
    if (!injectedPartial && req.type === 'STOP_MARKET' && Number(req.triggerPrice) === 94700) {
      injectedPartial = true
      const ls = ctx2.paper.onOrderEvent
      ctx2.paper.onOrderEvent = undefined
      await origReduce2({
        symbol: 'BTCUSDT',
        side: 'SELL',
        positionSide: 'BOTH',
        hedgeMode: false,
        type: 'MARKET',
        quantity: '0.004',
        clientOrderId: 'extPartial1',
      })
      ctx2.paper.onOrderEvent = ls
    }
    return ord
  }
  await assert.rejects(
    () => ctx2.plans.addPlan({ planId: p2.planId, quantity: '0.003', stopLossPrice: 94700 }),
    /实际持仓已变为 0\.006.*中止本次加仓/,
  )
  const afterS2 = ctx2.plans.getPlan(p2.planId)!
  assert.equal(afterS2.filledQty, '0.01')
  assert.equal(afterS2.closedQty, '0.004')
  assert.equal(afterS2.slCoveredQty, '0.006')

  // S3: Two concurrent reconcileActiveEnv() calls when >15s old & 1 transient empty snapshot -> Single-Flight coalesces so SL stays intact!
  const ctx3 = setupR7Harness(t)
  const p3 = await ctx3.plans.openPlan(baseLong)
  const future3 = Date.now() + 25_000
  t.mock.method(Date, 'now', () => future3)
  const origSnap3 = ctx3.paper.getAccountSnapshot.bind(ctx3.paper)
  let snapReads = 0
  ctx3.paper.getAccountSnapshot = async (sym, o) => {
    if (sym === 'BTCUSDT' && snapReads === 0) {
      snapReads++
      await drain()
      return { ...(await origSnap3(sym, o)), positions: [] }
    }
    return origSnap3(sym, o)
  }
  await Promise.all([ctx3.plans.reconcileActiveEnv(), ctx3.plans.reconcileActiveEnv()])
  assert.equal(snapReads, 1)
  assert.equal(ctx3.plans.getPlan(p3.planId)?.status, 'PROTECTED')
  assert.equal((await origSnap3('BTCUSDT')).openAlgoOrders.filter((o) => o.type === 'STOP_MARKET').length, 1)

  // S4: Cross-zero 2-slice fill where first slice event was lost and ONLY final cumulative report arrives -> calibrates avgEntryPrice from exchange pos!
  const ctx4 = setupR7Harness(t)
  const timed4 = await makeTimedOutPlan(ctx4, baseLong)
  await ctx4.plans.openPlan({ ...baseShort, quantity: '0.006' })
  const place4 = ctx4.paper.placeEntryOrder.bind(ctx4.paper)
  const ls4 = ctx4.paper.onOrderEvent
  ctx4.paper.onOrderEvent = undefined
  ctx4.market.px = 95000
  const slice1 = await place4({ ...timed4.req, clientOrderId: `${timed4.req.clientOrderId}_a`, quantity: '0.006' })
  ctx4.market.px = 95800
  const slice2 = await place4({ ...timed4.req, clientOrderId: `${timed4.req.clientOrderId}_b`, quantity: '0.004' })
  ctx4.paper.onOrderEvent = ls4
  const cumAvg = (0.006 * Number(slice1.avgPrice) + 0.004 * Number(slice2.avgPrice)) / 0.01
  await ctx4.plans.handleOrderEvent({
    env: 'paper',
    accountKey: 'paper:default',
    symbol: 'BTCUSDT',
    orderId: slice2.orderId,
    clientOrderId: timed4.req.clientOrderId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'BOTH',
    orderType: 'MARKET',
    status: 'FILLED',
    origQty: '0.010',
    executedQty: '0.010',
    avgPrice: cumAvg.toFixed(8),
    price: '0',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })
  const realPos4 = (await ctx4.paper.getAccountSnapshot('BTCUSDT')).positions[0]!
  const revived4 = ctx4.plans.getPlan(timed4.first.planId)!
  assert.equal(revived4.status, 'PROTECTED')
  assert.equal(revived4.slCoveredQty, '0.004')
  assert.ok(Math.abs(revived4.avgEntryPrice - realPos4.entryPrice) < 1e-6)
})

test('[R7-CrashHandoff & SingleTxIdempotency] 翻仓与同向归并中途崩溃重启恢复，且目标入账与 APPLIED 单事务原子提交绝不重复入账 0.030', async (t) => {
  // 1) Crash during opposite reversal handoff (`22`) right while fetching whole-account snapshot -> restart recovers 0.004 LONG + SL
  const ctxRev = setupR7Harness(t)
  const timedRev = await makeTimedOutPlan(ctxRev, baseLong)
  await ctxRev.plans.openPlan({ ...baseShort, quantity: '0.006' })
  const revHolder: { snap: ReturnType<typeof cloneDbSnapshot> | null } = { snap: null }
  const origSnapRev = ctxRev.paper.getAccountSnapshot.bind(ctxRev.paper)
  let lastRevEv: any = null
  ctxRev.paper.onOrderEvent = (ev) => {
    lastRevEv = ev
    void ctxRev.plans.handleOrderEvent(ev)
  }
  ctxRev.paper.getAccountSnapshot = async (symbol, opts) => {
    if (!revHolder.snap && symbol == null && opts?.includeDailyPnl === false) {
      revHolder.snap = cloneDbSnapshot(ctxRev.store, ctxRev.dir, 'crash_rev')
    }
    return origSnapRev(symbol, opts)
  }
  await timedRev.deliver()
  const snappedRev = revHolder.snap
  assert.ok(snappedRev)
  try {
    await Promise.all([snappedRev.plans.reconcileActiveEnv(), snappedRev.plans.handleOrderEvent(lastRevEv)])
    const recSnap = await snappedRev.paper.getAccountSnapshot()
    assert.equal(recSnap.positions[0]?.side, 'LONG')
    assert.equal(recSnap.positions[0]?.qty, '0.004')
    assert.equal(recSnap.openAlgoOrders.filter((o) => o.type === 'STOP_MARKET' && o.origQty === '0.004').length, 1)
  } finally {
    snappedRev.close()
  }

  // 2) Crash during same-side merge handoff (`23`) BEFORE Tx2 AND AFTER Tx2 -> verifies 0.020 exact credit (NEVER 0.030 double credit!)
  const ctxMerge = setupR7Harness(t)
  const timedMerge = await makeTimedOutPlan(ctxMerge, tightLong)
  const actMerge = await ctxMerge.plans.openPlan(tightLong)
  const mergeHolder: { snap: ReturnType<typeof cloneDbSnapshot> | null } = { snap: null }
  const origSnapMerge = ctxMerge.paper.getAccountSnapshot.bind(ctxMerge.paper)
  let lastMergeEv: any = null
  ctxMerge.paper.onOrderEvent = (ev) => {
    lastMergeEv = ev
    void ctxMerge.plans.handleOrderEvent(ev)
  }
  ctxMerge.paper.getAccountSnapshot = async (symbol, opts) => {
    if (!mergeHolder.snap && symbol == null && opts?.includeDailyPnl === false) {
      mergeHolder.snap = cloneDbSnapshot(ctxMerge.store, ctxMerge.dir, 'crash_merge_pre_tx2')
    }
    return origSnapMerge(symbol, opts)
  }
  await timedMerge.deliver()
  const beforeTx2Snap = mergeHolder.snap
  assert.ok(beforeTx2Snap)
  // Also take a snapshot immediately AFTER Tx2 committed to verify replaying event + reconcile NEVER double-credits 0.020 -> 0.030
  const afterTx2Snap = cloneDbSnapshot(ctxMerge.store, ctxMerge.dir, 'crash_merge_post_tx2')
  try {
    const preRow = beforeTx2Snap.store.db.prepare(`SELECT state FROM quant_plan_handoffs`).get() as { state: string }
    assert.equal(preRow.state, 'PENDING')
    assert.equal(beforeTx2Snap.plans.getPlan(actMerge.planId)?.filledQty, '0.01')

    await Promise.all([
      beforeTx2Snap.plans.reconcileActiveEnv(),
      beforeTx2Snap.plans.handleOrderEvent(lastMergeEv),
      beforeTx2Snap.plans.handleOrderEvent(lastMergeEv),
    ])
    const pRecovered = beforeTx2Snap.plans.getPlan(actMerge.planId)!
    assert.equal(pRecovered.filledQty, '0.02')
    assert.equal(pRecovered.slCoveredQty, '0.02')

    const postRow = afterTx2Snap.store.db.prepare(`SELECT state FROM quant_plan_handoffs`).get() as { state: string }
    assert.equal(postRow.state, 'APPLIED')
    await Promise.all([afterTx2Snap.plans.reconcileActiveEnv(), afterTx2Snap.plans.handleOrderEvent(lastMergeEv)])
    assert.equal(afterTx2Snap.plans.getPlan(actMerge.planId)?.filledQty, '0.02', 'Must NEVER double-credit to 0.030')
  } finally {
    beforeTx2Snap.close()
    afterTx2Snap.close()
  }
})

test('[R7-R6CoreFixes] 轮换 addClientId 迟到复活、断流平/加仓反向冲销、调杠杆期并发复活防双计划、清零底仓不污染新单均价、EMERGENCY_CLOSING 单调汇点与 oiValue 解耦', async (t) => {
  // 01: First addPlan times out & rolls back, second addPlan rotates entryClientId, plan closes 100%, then first add fills -> revives 0.003 protected!
  const ctx01 = setupR7Harness(t)
  const { planId: id01 } = await ctx01.plans.openPlan(tightLong)
  const submit01 = ctx01.paper.placeEntryOrder.bind(ctx01.paper)
  let firstAddReq!: Parameters<typeof submit01>[0]
  ctx01.paper.placeEntryOrder = async (req) => {
    firstAddReq = req
    throw new Error('timeout')
  }
  await ctx01.plans.addPlan({ planId: id01, quantity: '0.003' }).catch(() => {})
  ctx01.paper.placeEntryOrder = submit01
  await ctx01.plans.reconcileActiveEnv()
  await ctx01.plans.reconcileActiveEnv()
  assert.equal(ctx01.plans.getPlan(id01)?.status, 'PROTECTED')
  await ctx01.plans.addPlan({ planId: id01, quantity: '0.002' })
  assert.notEqual(firstAddReq.clientOrderId, ctx01.plans.getPlan(id01)?.entryClientId)
  await ctx01.plans.closePlan({ planId: id01 })
  assert.equal(ctx01.plans.getPlan(id01)?.status, 'CLOSED')
  await submit01(firstAddReq)
  await drain()
  const rev01 = ctx01.plans.getPlan(id01)!
  assert.equal(rev01.status, 'PROTECTED')
  assert.equal(rev01.slCoveredQty, '0.003')

  // 03 & 04: Disconnected SHORT limit close (03) and disconnected SHORT limit add (04) followed by late LONG fill
  const ctx03 = setupR7Harness(t)
  const late03 = await makeTimedOutPlan(ctx03, baseLong)
  const sh03 = await ctx03.plans.openPlan(baseShort)
  await ctx03.plans.closePlan({ planId: sh03.planId, type: 'LIMIT', price: 94800 })
  const ls03 = ctx03.paper.onOrderEvent
  ctx03.paper.onOrderEvent = undefined
  ctx03.market.px = 94700
  await ctx03.paper.tick()
  ctx03.paper.onOrderEvent = ls03
  await late03.deliver()
  assert.equal(ctx03.plans.getPlan(sh03.planId)?.status, 'CLOSED')
  assert.equal(ctx03.plans.getPlan(late03.first.planId)?.status, 'PROTECTED')
  assert.equal(ctx03.plans.getPlan(late03.first.planId)?.slCoveredQty, '0.01')

  const ctx04 = setupR7Harness(t)
  const late04 = await makeTimedOutPlan(ctx04, { ...baseLong, quantity: '0.006' })
  const sh04 = await ctx04.plans.openPlan({ ...baseShort, quantity: '0.006' })
  await ctx04.plans.addPlan({ planId: sh04.planId, entryType: 'LIMIT', entryPrice: 95200, quantity: '0.003' })
  const ls04 = ctx04.paper.onOrderEvent
  ctx04.paper.onOrderEvent = undefined
  ctx04.market.px = 95250
  await ctx04.paper.tick()
  ctx04.paper.onOrderEvent = ls04
  await late04.deliver()
  assert.equal(ctx04.plans.getPlan(sh04.planId)?.status, 'PROTECTED')
  assert.equal(ctx04.plans.getPlan(sh04.planId)?.slCoveredQty, '0.003')

  // 05: Old plan revives while new openPlan is awaiting ensureLeverage -> openPlan rejects duplicate & leaves 1 active plan
  const ctx05 = setupR7Harness(t)
  const late05 = await makeTimedOutPlan(ctx05, baseLong)
  let releaseLev!: () => void
  let enteredLev!: () => void
  const levEntered = new Promise<void>((r) => {
    enteredLev = r
  })
  const levGate = new Promise<void>((r) => {
    releaseLev = r
  })
  const origLev05 = ctx05.paper.ensureLeverage.bind(ctx05.paper)
  ctx05.paper.ensureLeverage = async (s, l) => {
    enteredLev()
    await levGate
    return origLev05(s, l)
  }
  const opening05 = ctx05.plans.openPlan({ ...baseLong, leverage: 4 })
  await levEntered
  await late05.deliver()
  releaseLev()
  await assert.rejects(() => opening05, /已存在未结清交易计划/)
  assert.equal(ctx05.plans.listPlans({ activeOnly: true }).length, 1)

  // 11: Closed base position on working LIMIT plan NEVER pollutes avgEntryPrice when working LIMIT order subsequently fills!
  const ctx11b = setupR7Harness(t, { aiDecisionTimeoutSec: 1 })
  ctx11b.risk.updateFromPanel({ maxSymbolExposureUsdt: 955 }, { connected: false })
  const late11b = await makeTimedOutPlan(ctx11b, tightLong)
  const lim11b = await ctx11b.plans.openPlan({ ...tightLong, entryType: 'LIMIT', entryPrice: 94800, quantity: '0.008' })
  // Create second symbol or tighten cap after late fill merges so watchdog flattens the 0.010 base while we test fresh cost basis:
  await late11b.deliver()
  // Close the 0.010 base via external/opposite late fill BEFORE the working LIMIT 94800 order fills:
  const origRed11 = ctx11b.paper.placeReduceOrder.bind(ctx11b.paper)
  const ls11 = ctx11b.paper.onOrderEvent
  ctx11b.paper.onOrderEvent = undefined
  await origRed11({
    symbol: 'BTCUSDT',
    side: 'SELL',
    positionSide: 'BOTH',
    hedgeMode: false,
    type: 'MARKET',
    quantity: '0.010',
    clientOrderId: 'ext_flat_base_11',
  })
  ctx11b.paper.onOrderEvent = ls11
  // Reconcile 2 empty snapshots after 15s? No — working entry is still alive! Instead update plan closedQty via reconcile when partial or test add after partial close:
  ctx11b.store.db.prepare(`UPDATE quant_plans SET closed_qty='0.01' WHERE plan_id=?`).run(lim11b.planId)
  ctx11b.market.px = 94799
  await ctx11b.paper.tick()
  await drain()
  const pos11b = (await ctx11b.paper.getAccountSnapshot('BTCUSDT')).positions[0]!
  assert.equal(pos11b.qty, '0.008')
  assert.ok(Math.abs(ctx11b.plans.getPlan(lim11b.planId)!.avgEntryPrice - pos11b.entryPrice) < 1e-6)

  // 14: EMERGENCY_CLOSING monotonic sink — when SL placement fails putting plan into EMERGENCY_CLOSING and 1st flatten fails,
  // a subsequent late fill merge MUST keep status === 'EMERGENCY_CLOSING' (never downgrade to PROTECTED) and flatten all!
  const ctx14 = setupR7Harness(t)
  const late14 = await makeTimedOutPlan(ctx14, tightLong)
  const origAlgo14 = ctx14.paper.placeProtectionOrder.bind(ctx14.paper)
  const origReduce14 = ctx14.paper.placeReduceOrder.bind(ctx14.paper)
  ctx14.paper.placeProtectionOrder = async () => {
    throw new Error('algo service unavailable')
  }
  ctx14.paper.placeReduceOrder = async () => {
    throw new Error('reduce temporary outage')
  }
  const emPlan = await ctx14.plans.openPlan(tightLong)
  assert.equal(ctx14.plans.getPlan(emPlan.planId)?.status, 'EMERGENCY_CLOSING')
  ctx14.paper.placeProtectionOrder = origAlgo14
  await late14.deliver()
  assert.equal(ctx14.plans.getPlan(emPlan.planId)?.status, 'EMERGENCY_CLOSING', 'Must NEVER downgrade EMERGENCY_CLOSING')
  assert.equal(ctx14.plans.getPlan(emPlan.planId)?.filledQty, '0.02')
  ctx14.paper.placeReduceOrder = origReduce14
  await ctx14.plans.tick(Date.now() + 20_000)
  assert.equal((await ctx14.paper.getAccountSnapshot()).positions.length, 0)
  assert.equal(ctx14.plans.getPlan(emPlan.planId)?.status, 'CLOSED')

  // 16 & 24: Disconnected limit close fee persisted in paper_um_orders, and unverified rules block partial close while allowing full close
  const ctx16 = setupR7Harness(t)
  const p16 = await ctx16.plans.openPlan(baseLong)
  await ctx16.plans.closePlan({ planId: p16.planId, type: 'LIMIT', price: 95100, quantity: '0.004' })
  const ls16 = ctx16.paper.onOrderEvent
  ctx16.paper.onOrderEvent = undefined
  ctx16.market.px = 95200
  await ctx16.paper.tick()
  ctx16.paper.onOrderEvent = ls16
  await ctx16.plans.addPlan({ planId: p16.planId, quantity: '0.002' })
  await ctx16.plans.closePlan({ planId: p16.planId })
  const ledgerFee16 = (ctx16.store.db.prepare('SELECT SUM(fee_usdt) AS f FROM paper_um_realized').get() as { f: number }).f
  assert.ok(Math.abs(ctx16.plans.getPlan(p16.planId)!.feeUsdt - ledgerFee16) < 1e-6)

  const ctx24 = setupR7Harness(t)
  const p24 = await ctx24.plans.openPlan(baseLong)
  ctx24.market.rulesOk = false
  await assert.rejects(() => ctx24.plans.closePlan({ planId: p24.planId, closePct: 50 }), /步长与最小下单量规则/)
  await ctx24.plans.closePlan({ planId: p24.planId })
  assert.equal(ctx24.plans.getPlan(p24.planId)?.status, 'CLOSED')

  // 17 & 18: HookEngine oiValue explicit endpoint dependency (oiValue + ratio both fetched; oiValue alone waits when OI delayed)
  const ctxHook = setupR7Harness(t)
  const endMs = Math.floor(Date.now() / 3_600_000) * 3_600_000
  const bars = Array.from({ length: 50 }, (_, i) => {
    const start = endMs - (50 - i) * 3_600_000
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
  let hookPhase = 0
  let oiReady = false
  const calledEndpoints: string[] = []
  ctxHook.feeds.pinDetail = () => 'local'
  ctxHook.feeds.chart = async () => ({ bars: hookPhase === 0 ? bars.slice(0, -1) : bars, live: false, mark: undefined })
  ctxHook.feeds.get = async (url) => {
    if (url.includes('openInterestHist')) {
      calledEndpoints.push('oi')
      if (!oiReady) throw new Error('oi delayed')
      return Array.from({ length: 4 }, (_, i) => ({
        timestamp: endMs - (4 - i) * 300_000,
        sumOpenInterest: String(1000 + i * 10),
      }))
    }
    if (url.includes('LongShort')) {
      calledEndpoints.push('ratio')
      return Array.from({ length: 4 }, (_, i) => ({
        timestamp: endMs - (4 - i) * 300_000,
        longShortRatio: '0.80',
      }))
    }
    return []
  }
  const hooks = new HookEngine(ctxHook.store, ctxHook.feeds, ctxHook.risk, ctxHook.plans, ctxHook.mirror, () => ctxHook.paper, undefined, 0)
  t.after(() => hooks.shutdown())
  const { hook: h18 } = await hooks.manage(
    {
      action: 'create',
      kind: 'dsl',
      symbol: 'BTCUSDT',
      interval: '1h',
      once: true,
      onBarClose: true,
      prompt: 'oiValue delayed wait test',
      spec: { key: 'oiValue', op: 'gt', value: 1000 },
    },
    'sess-r7',
  )
  hookPhase = 1
  await hooks.tick(endMs + 2_000)
  assert.deepEqual([...new Set(calledEndpoints)], ['oi'])
  assert.equal(hooks.getHook(h18.id)?.status, 'active', 'Must wait for delayed OI when oiValue is referenced')
  oiReady = true
  await hooks.tick(endMs + 10_000)
  assert.equal(hooks.getHook(h18.id)?.status, 'triggered')

  // 17: Combo oiValue + ratio requests BOTH endpoints and triggers immediately
  calledEndpoints.length = 0
  hookPhase = 0
  const { hook: h17 } = await hooks.manage(
    {
      action: 'create',
      kind: 'dsl',
      symbol: 'ETHUSDT',
      interval: '1h',
      once: true,
      onBarClose: true,
      prompt: 'oiValue + ratio combo test',
      spec: {
        all: [
          { key: 'ratio', op: 'lt', value: 1 },
          { key: 'oiValue', op: 'gt', value: 1000 },
        ],
      },
    },
    'sess-r7',
  )
  hookPhase = 1
  await hooks.tick(endMs + 20_000)
  assert.ok(calledEndpoints.includes('oi') && calledEndpoints.includes('ratio'))
  assert.equal(hooks.getHook(h17.id)?.status, 'triggered')
})

test('[R7-Watchdog60s & AIAutonomousCultivation] 60s 思考窗口零偷卖、AI 改止损/主动减仓自动解警、逾期仅削超额差额不误杀合规底仓、行情漂移复核与模拟盘日亏软培养 vs 实盘硬熔断', async (t) => {
  // 1) AI Self-Rescue within 60s via modifyProtection (tightening SL disarms watchdog & preserves 100% 0.020 position!)
  const ctxAiSl = setupR7Harness(t, { aiDecisionTimeoutSec: 60 })
  const lateSl = await makeTimedOutPlan(ctxAiSl, baseLong)
  const actSl = await ctxAiSl.plans.openPlan(baseLong)
  await lateSl.deliver()
  const pAt0 = ctxAiSl.plans.getPlan(actSl.planId)!
  assert.equal(pAt0.filledQty, '0.02')
  assert.equal(pAt0.slCoveredQty, '0.02', 'T=0 must protect 100% of real position without selling behind AI back')
  assert.ok(pAt0.riskDecisionDeadlineAt > 0)
  assert.ok(ctxAiSl.wakeNotices.some((w) => w.priority === 'CRITICAL'))
  // addPlan blocked while riskBreachReason is active
  await assert.rejects(() => ctxAiSl.plans.addPlan({ planId: actSl.planId, quantity: '0.001' }), /未解除的风控超限告警/)
  // At T=20s AI tightens stopLossPrice from 93800 -> 94500 -> risk drops to ~10.95 <= 25 -> watchdog disarms!
  await ctxAiSl.plans.modifyProtection({ planId: actSl.planId, stopLossPrice: 94500, reason: 'AI 主动上移止损锁住风险' })
  const pAfterAiSl = ctxAiSl.plans.getPlan(actSl.planId)!
  assert.equal(pAfterAiSl.riskDecisionDeadlineAt, 0)
  assert.equal(pAfterAiSl.riskBreachReason, '')
  await ctxAiSl.plans.tick(Date.now() + 75_000)
  assert.equal((await ctxAiSl.paper.getAccountSnapshot()).positions[0]?.qty, '0.02', '100% position preserved after AI tightened SL')

  // 2) AI Self-Rescue within 60s via partial closePlan -> disarms watchdog & preserves 0.018!
  const ctxAiClose = setupR7Harness(t, { aiDecisionTimeoutSec: 60 })
  const lateCl = await makeTimedOutPlan(ctxAiClose, baseLong)
  const actCl = await ctxAiClose.plans.openPlan(baseLong)
  await lateCl.deliver()
  assert.ok(ctxAiClose.plans.getPlan(actCl.planId)!.riskDecisionDeadlineAt > 0)
  await ctxAiClose.plans.closePlan({ planId: actCl.planId, quantity: '0.002', reason: 'AI 主动小幅减仓回归红线内' })
  assert.equal(ctxAiClose.plans.getPlan(actCl.planId)!.riskDecisionDeadlineAt, 0)
  await ctxAiClose.plans.tick(Date.now() + 75_000)
  assert.equal((await ctxAiClose.paper.getAccountSnapshot()).positions[0]?.qty, '0.018')

  // 3) Watchdog Expiry: Partial EXPIRED trim (0.008/0.010) + Post-trim Mark Drift (95000 -> 96500) NEVER wipes compliant base!
  const ctxTrim = setupR7Harness(t, { aiDecisionTimeoutSec: 60 })
  ctxTrim.risk.updateFromPanel({ maxSymbolExposureUsdt: 955 }, { connected: false })
  const lateTr = await makeTimedOutPlan(ctxTrim, tightLong)
  const actTr = await ctxTrim.plans.openPlan(tightLong)
  await lateTr.deliver()
  // Before 60s (at +30s), tick does NOT trim!
  await ctxTrim.plans.tick(Date.now() + 30_000)
  assert.equal((await ctxTrim.paper.getAccountSnapshot()).positions[0]?.qty, '0.02')

  // At +61s: 1st trim only partially fills 0.008 with EXPIRED -> keeps 0.012 protected, NEVER enters EMERGENCY_CLOSING!
  // 2nd trim fills 0.002 while markPrice jumps to 96500 -> 0.010 * 96500 = 965 > 955 -> post-trim check keeps deadline=1!
  // 3rd trim trims final 0.001 excess -> 0.009 * 96500 = 868.5 <= 955 -> disarms!
  const origRedTr = ctxTrim.paper.placeReduceOrder.bind(ctxTrim.paper)
  let trimStep = 0
  ctxTrim.paper.placeReduceOrder = async (req) => {
    trimStep++
    if (trimStep === 1) {
      const part = await origRedTr({ ...req, quantity: '0.008' })
      return { ...part, origQty: req.quantity, status: 'EXPIRED' }
    }
    if (trimStep === 2) {
      ctxTrim.market.px = 96500
      return origRedTr(req)
    }
    return origRedTr(req)
  }
  await ctxTrim.plans.tick(Date.now() + 61_000)
  assert.equal(ctxTrim.plans.getPlan(actTr.planId)?.status, 'PROTECTED')
  assert.equal((await ctxTrim.paper.getAccountSnapshot()).positions[0]?.qty, '0.012')
  assert.equal(ctxTrim.plans.getPlan(actTr.planId)?.slCoveredQty, '0.012')
  assert.equal(ctxTrim.plans.getPlan(actTr.planId)?.riskDecisionDeadlineAt, 1)

  await ctxTrim.plans.tick(Date.now() + 75_000)
  assert.equal((await ctxTrim.paper.getAccountSnapshot()).positions[0]?.qty, '0.01')
  assert.equal(ctxTrim.plans.getPlan(actTr.planId)?.riskDecisionDeadlineAt, 1, 'Mark drift 965 > 955 must keep watchdog armed for 0.001 excess')

  await ctxTrim.plans.tick(Date.now() + 90_000)
  const finalSnapTr = await ctxTrim.paper.getAccountSnapshot()
  assert.equal(finalSnapTr.positions[0]?.qty, '0.009')
  assert.equal(ctxTrim.plans.getPlan(actTr.planId)?.slCoveredQty, '0.009')
  assert.equal(ctxTrim.plans.getPlan(actTr.planId)?.riskDecisionDeadlineAt, 0)

  // 4) Fail-safe on quote outage at T>=60s (keeps full STOP_MARKET without blind selling) + aiDecisionTimeoutSec=0 alert-only mode
  const ctxOut = setupR7Harness(t, { aiDecisionTimeoutSec: 60 })
  const lateOut = await makeTimedOutPlan(ctxOut, baseLong)
  const actOut = await ctxOut.plans.openPlan(baseLong)
  await lateOut.deliver()
  ctxOut.market.quoteDown = true
  await ctxOut.plans.tick(Date.now() + 61_000)
  assert.equal(ctxOut.plans.getPlan(actOut.planId)?.slCoveredQty, '0.02', 'Must keep full SL intact during quote outage')
  ctxOut.market.quoteDown = false
  await ctxOut.plans.tick(Date.now() + 75_000)
  assert.equal((await ctxOut.paper.getAccountSnapshot()).positions[0]?.qty, '0.019')
  assert.equal(ctxOut.plans.getPlan(actOut.planId)?.slCoveredQty, '0.019')

  const ctxZero = setupR7Harness(t, { aiDecisionTimeoutSec: 0 })
  const lateZ = await makeTimedOutPlan(ctxZero, baseLong)
  const actZ = await ctxZero.plans.openPlan(baseLong)
  await lateZ.deliver()
  assert.equal(ctxZero.plans.getPlan(actZ.planId)?.riskDecisionDeadlineAt, 0)
  assert.ok(ctxZero.plans.getPlan(actZ.planId)?.riskBreachReason.length! > 0)
  await ctxZero.plans.tick(Date.now() + 300_000)
  assert.equal((await ctxZero.paper.getAccountSnapshot()).positions[0]?.qty, '0.02')

  // 5) Paper Daily Loss Soft Cultivation + Daily-Dedup CRITICAL Wakeup vs Live Hard Circuit Breaker
  const ctxDaily = setupR7Harness(t)
  ctxDaily.risk.updateFromPanel({ maxDailyLossUsdt: 10 }, { connected: false })
  const lossPlan = await ctxDaily.plans.openPlan(baseLong)
  ctxDaily.market.px = 93500
  await ctxDaily.plans.closePlan({ planId: lossPlan.planId }) // Realized loss ~ -15 USDT <= -10 USDT!
  const dailyReviews = ctxDaily.wakeNotices.filter((w) => w.detail.event === 'DAILY_LOSS_REVIEW_REQUIRED')
  assert.equal(dailyReviews.length, 1, 'Must emit CRITICAL daily-loss review wakeup once')

  // Paper mode allows next openPlan with riskAdvisory (soft reminder, no hard lock!) and does NOT spam duplicate review wakeup
  ctxDaily.market.px = 95000
  const cultPlan = await ctxDaily.plans.openPlan(tightLong)
  assert.equal(cultPlan.status, 'PROTECTED')
  assert.match(cultPlan.riskAdvisory || '', /模拟盘日亏复盘提醒/)
  await ctxDaily.plans.tick(Date.now() + 15_000)
  assert.equal(ctxDaily.wakeNotices.filter((w) => w.detail.event === 'DAILY_LOSS_REVIEW_REQUIRED').length, 1)

  // Live mode keeps strict hard circuit breaker on open, add, and relaxing SL (while still allowing tightening SL!)
  assert.throws(
    () =>
      ctxDaily.risk.validateOpenPlan({
        envKey: 'live:uid:999',
        symbol: 'BTCUSDT',
        side: 'LONG',
        hedgeMode: false,
        entryRefPrice: 95000,
        stopLossPrice: 94500,
        finalQty: '0.005',
        leverage: 3,
        quoteAgeMs: 50,
        existingPositions: [],
        openEntryOrders: [],
        dailyNetPnlUsdt: -12,
      }),
    /已触及亏损红线/,
  )
  assert.throws(
    () =>
      ctxDaily.risk.validateModifyProtection({
        env: 'live',
        side: 'LONG',
        entryPrice: 95000,
        riskQty: '0.005',
        openQty: '0.005',
        currentStopLoss: 94600,
        newStopLoss: 94500, // relaxing SL while daily loss triggered in Live -> BLOCKED!
        markPrice: 95000,
        dailyNetPnlUsdt: -12,
      }),
    /禁止放宽风险/,
  )
  const tightenLiveOk = ctxDaily.risk.validateModifyProtection({
    env: 'live',
    side: 'LONG',
    entryPrice: 95000,
    riskQty: '0.005',
    openQty: '0.005',
    currentStopLoss: 94500,
    newStopLoss: 94700, // tightening SL in Live -> ALLOWED!
    markPrice: 95000,
    dailyNetPnlUsdt: -12,
  })
  assert.equal(tightenLiveOk.advisoryWarning, undefined)
})

test('[R7-SchemaMigrationIdempotency] 旧版 V8 SQLite（无订单表/移交表/17列 paper_um_orders）连续两次启动迁移幂等兼容与后续交易读写', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r7-mig-'))
  mkdirSync(join(dir, 'strategies', 'mig-strat'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'mig-strat', 'v1.md'), '# mig v1\n')
  writeFileSync(join(dir, 'MEMORY.md'), '# mem\n')
  const dbPath = join(dir, 'legacy_v8.sqlite')

  t.after(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  // Construct legacy V8 schema BEFORE Store/PaperUmGateway/TradePlanManager run migrations:
  // - legacy 17-column paper_um_orders (no fee_usdt, no realized_pnl)
  // - legacy quant_plans without risk_decision_deadline_at / risk_breach_reason / cost_verify_pending, and NO quant_plan_orders table
  const raw = new DatabaseSync(dbPath)
  raw.exec(`
    CREATE TABLE paper_um_orders (
      account_key TEXT NOT NULL,
      order_id TEXT PRIMARY KEY,
      client_order_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      is_algo INTEGER NOT NULL,
      side TEXT NOT NULL,
      position_side TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      orig_qty TEXT NOT NULL,
      executed_qty TEXT NOT NULL,
      avg_price TEXT NOT NULL,
      price TEXT NOT NULL,
      stop_price TEXT NOT NULL,
      reduce_only INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO paper_um_orders VALUES (
      'paper:default', '1001', 'dshENT_legacy1', 'BTCUSDT', 0, 'BUY', 'BOTH', 'MARKET', 'FILLED',
      '0.01', '0.01', '95000', '0', '0', 0, 1700000000000, 1700000000000
    );
    CREATE TABLE quant_plans (
      plan_id TEXT PRIMARY KEY,
      env TEXT NOT NULL,
      account_key TEXT NOT NULL,
      session_id TEXT NOT NULL DEFAULT '',
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      leverage INTEGER NOT NULL DEFAULT 3,
      hedge_mode INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      entry_price REAL,
      target_qty TEXT NOT NULL,
      filled_qty TEXT NOT NULL DEFAULT '0',
      closed_qty TEXT NOT NULL DEFAULT '0',
      avg_entry_price REAL NOT NULL DEFAULT 0,
      avg_exit_price REAL NOT NULL DEFAULT 0,
      stop_loss_price REAL NOT NULL,
      take_profit_price REAL,
      entry_client_id TEXT UNIQUE NOT NULL,
      entry_order_id TEXT NOT NULL DEFAULT '',
      entry_base_filled_qty TEXT NOT NULL DEFAULT '0',
      entry_base_open_qty TEXT NOT NULL DEFAULT '0',
      entry_base_avg_price REAL NOT NULL DEFAULT 0,
      entry_order_exec_qty TEXT NOT NULL DEFAULT '0',
      entry_order_avg_price REAL NOT NULL DEFAULT 0,
      entry_order_fee_usdt REAL NOT NULL DEFAULT 0,
      sl_client_id TEXT NOT NULL DEFAULT '',
      sl_order_id TEXT NOT NULL DEFAULT '',
      sl_covered_qty TEXT NOT NULL DEFAULT '0',
      tp_client_id TEXT NOT NULL DEFAULT '',
      tp_order_id TEXT NOT NULL DEFAULT '',
      tp_covered_qty TEXT NOT NULL DEFAULT '0',
      close_client_id TEXT NOT NULL DEFAULT '',
      close_order_id TEXT NOT NULL DEFAULT '',
      close_filled_qty TEXT NOT NULL DEFAULT '0',
      close_base_closed_qty TEXT NOT NULL DEFAULT '0',
      close_base_avg_exit_price REAL NOT NULL DEFAULT 0,
      close_fee_usdt REAL NOT NULL DEFAULT 0,
      pending_cancel_orders TEXT NOT NULL DEFAULT '[]',
      reconcile_misses INTEGER NOT NULL DEFAULT 0,
      unfilled_timeout_sec INTEGER NOT NULL DEFAULT 1800,
      expires_at INTEGER,
      wake_on_fill INTEGER NOT NULL DEFAULT 1,
      strategy_id TEXT NOT NULL DEFAULT '',
      strategy_version TEXT NOT NULL DEFAULT 'v1',
      strategy_hash TEXT NOT NULL DEFAULT '',
      memory_hash TEXT NOT NULL DEFAULT '',
      model_id TEXT NOT NULL DEFAULT '',
      thesis TEXT NOT NULL DEFAULT '',
      market_snapshot TEXT NOT NULL DEFAULT '{}',
      realized_pnl REAL NOT NULL DEFAULT 0,
      fee_usdt REAL NOT NULL DEFAULT 0,
      mfe_usdt REAL NOT NULL DEFAULT 0,
      mae_usdt REAL NOT NULL DEFAULT 0,
      close_reason TEXT NOT NULL DEFAULT '',
      closed_day TEXT NOT NULL DEFAULT '',
      closed_at INTEGER,
      last_error TEXT NOT NULL DEFAULT '',
      last_protected_at INTEGER NOT NULL DEFAULT 0,
      last_exposure_add_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO quant_plans (
      plan_id, env, account_key, symbol, side, entry_type, stop_loss_price, target_qty, filled_qty,
      avg_entry_price, fee_usdt, entry_client_id, entry_order_id, status, strategy_id, created_at, updated_at
    ) VALUES (
      'PLN_LEGACY_1', 'paper', 'paper:default', 'BTCUSDT', 'LONG', 'MARKET', 93800, '0.01', '0.01',
      95000, 0.475, 'dshENT_legacy1', '1001', 'PROTECTED', 'mig-strat', 1700000000000, 1700000000000
    );
  `)
  raw.close()

  // Upgrade Boot #1 & Boot #2 consecutively on the same SQLite DB
  for (let boot = 1; boot <= 2; boot++) {
    const store = new Store(dbPath)
    const feeds = new Feeds(store, async () => [])
    const risk = new RiskGuard(store)
    risk.updateFromPanel({ mode: 'paper', cooldownMs: 0, workspacePath: dir }, { connected: false })
    const mirror = new WorkspaceMirror(store, () => dir)
    const paper = new PaperUmGateway(store, feeds, (symbol) => {
      const px = symbol === 'ETHUSDT' ? 3000 : 95000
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
        rulesVerified: true,
      }
    })
    const plans = new TradePlanManager(store, risk, mirror, () => paper)
    paper.onOrderEvent = (ev) => {
      void plans.handleOrderEvent(ev)
    }

    const backfilled = store.db
      .prepare(`SELECT client_order_id, exec_qty, fee_usdt FROM quant_plan_orders WHERE plan_id='PLN_LEGACY_1'`)
      .all() as { client_order_id: string; exec_qty: string; fee_usdt: number }[]
    assert.equal(backfilled.length, 1)
    assert.equal(backfilled[0].client_order_id, 'dshENT_legacy1')
    assert.equal(backfilled[0].exec_qty, '0.01')

    const legacyOrd = await paper.queryOrder({ symbol: 'BTCUSDT', clientOrderId: 'dshENT_legacy1' })
    assert.equal(legacyOrd?.orderId, '1001')

    if (boot === 2) {
      // Replay duplicate event for backfilled order -> idempotent (must NOT double-credit filledQty)
      await plans.handleOrderEvent({
        env: 'paper',
        accountKey: 'paper:default',
        symbol: 'BTCUSDT',
        orderId: '1001',
        clientOrderId: 'dshENT_legacy1',
        isAlgo: false,
        side: 'BUY',
        positionSide: 'BOTH',
        orderType: 'MARKET',
        status: 'FILLED',
        origQty: '0.01',
        executedQty: '0.01',
        avgPrice: '95000',
        price: '0',
        stopPrice: '0',
        reduceOnly: false,
        realizedPnl: '0',
        feeUsdt: '0.475',
        eventTime: Date.now(),
      })
      assert.equal(plans.getPlan('PLN_LEGACY_1')?.filledQty, '0.01')
      // Verify upgraded paper_um_orders accepts new orders cleanly
      const ethPlan = await plans.openPlan({
        symbol: 'ETHUSDT',
        side: 'LONG',
        entryType: 'MARKET',
        quantity: '0.010',
        stopLossPrice: 2950,
        strategyId: 'mig-strat',
        thesis: 'post-upgrade order write',
      })
      assert.equal(ethPlan.status, 'PROTECTED')
    }

    await drain()
    feeds.stop()
    store.close()
  }
})
