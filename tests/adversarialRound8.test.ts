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
import type { UmMarketQuote, UmOrderEvent } from '../src/host/autoGateway'

function setupR8Harness(t: TestContext, opts?: { aiDecisionTimeoutSec?: number }) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r8-'))
  mkdirSync(join(dir, 'strategies', 'r8-strat'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'r8-strat', 'v1.md'), '# r8-strat v1\n')
  writeFileSync(join(dir, 'MEMORY.md'), '# memory\n')

  const store = new Store(join(dir, 'r8.sqlite'))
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
  const market = { px: 95000, ethPx: 3000 }
  const quoteFn = (symbol: string): UmMarketQuote => {
    const px = symbol === 'ETHUSDT' ? market.ethPx : market.px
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
  }
  const paper = new PaperUmGateway(store, feeds, quoteFn)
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
    if (!store.closed) store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  return { dir, store, feeds, risk, mirror, market, paper, plans, wakeNotices }
}

type R8Ctx = ReturnType<typeof setupR8Harness>

const baseLong = {
  symbol: 'BTCUSDT',
  side: 'LONG',
  entryType: 'MARKET',
  quantity: '0.010',
  stopLossPrice: 93800,
  takeProfitPrice: 99000,
  strategyId: 'r8-strat',
  thesis: 'round8 adversarial verification',
}

const tightLong = { ...baseLong, stopLossPrice: 94500 }
const baseShort = { ...baseLong, side: 'SHORT', stopLossPrice: 96000, takeProfitPrice: 91000 }

async function makeTimedOutPlan(ctx: R8Ctx, args = baseLong) {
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

test('[R8-P0-1] 看门狗减仓 0.010 实际成交但 HTTP 回执丢失 + WS 丢失 + 2.5s 二次 tick，及减仓成交瞬间崩溃重启，绝不重复卖光合规底仓', async (t) => {
  // Case A: 0.020 merged -> 60s expires -> trim 0.010 fills on exchange, HTTP response & WS lost + immediate queryOrder down -> 2.5s later tick recovers!
  const ctxA = setupR8Harness(t, { aiDecisionTimeoutSec: 60 })
  ctxA.risk.updateFromPanel({ maxSymbolExposureUsdt: 955 }, { connected: false })
  const lateA = await makeTimedOutPlan(ctxA, tightLong)
  const actA = await ctxA.plans.openPlan(tightLong)
  await lateA.deliver()
  assert.equal((await ctxA.paper.getAccountSnapshot()).positions[0]?.qty, '0.02')

  const realReduceA = ctxA.paper.placeReduceOrder.bind(ctxA.paper)
  const realQueryA = ctxA.paper.queryOrder.bind(ctxA.paper)
  let lostTrimCid = ''
  let blockQueryOnce = false
  ctxA.paper.placeReduceOrder = async (req) => {
    lostTrimCid = req.clientOrderId
    const ls = ctxA.paper.onOrderEvent
    ctxA.paper.onOrderEvent = undefined
    await realReduceA(req)
    ctxA.paper.onOrderEvent = ls
    ctxA.paper.placeReduceOrder = realReduceA
    blockQueryOnce = true
    throw new Error('HTTP response lost after exchange filled trim')
  }
  ctxA.paper.queryOrder = async (req) => {
    if (blockQueryOnce && req.clientOrderId === lostTrimCid) {
      throw new Error('queryOrder temporarily unreachable')
    }
    return realQueryA(req)
  }

  const baseNow = Date.now()
  await ctxA.plans.tick(baseNow + 61_000)
  // Exchange already dropped to 0.010 while local plan hasn't received ack yet:
  assert.equal((await ctxA.paper.getAccountSnapshot()).positions[0]?.qty, '0.01')

  // While queryOrder is still unreachable (+1s), watchdog MUST refuse to send a second blind market sell!
  await ctxA.plans.tick(baseNow + 62_000)
  assert.equal((await ctxA.paper.getAccountSnapshot()).positions[0]?.qty, '0.01', 'Must NOT double-sell while prior trim status is unknown')

  // Network recovers 2.5s after first trim -> settles prior trimCid, disarms watchdog, keeps 0.010 compliant base & 0.010 SL!
  blockQueryOnce = false
  await ctxA.plans.tick(baseNow + 63_500)
  const snapA = await ctxA.paper.getAccountSnapshot()
  const pA = ctxA.plans.getPlan(actA.planId)!
  assert.equal(snapA.positions[0]?.qty, '0.01', 'Compliant 0.010 base position MUST remain intact')
  assert.equal(pA.filledQty, '0.02')
  assert.equal(pA.closedQty, '0.01')
  assert.equal(pA.slCoveredQty, '0.01')
  assert.equal(pA.status, 'PROTECTED')
  assert.equal(pA.riskDecisionDeadlineAt, 0)

  // Case B: VACUUM INTO crash right after exchange executed 0.010 trim BEFORE placeReduceOrder returned -> restart reconcile + tick!
  const ctxB = setupR8Harness(t, { aiDecisionTimeoutSec: 60 })
  ctxB.risk.updateFromPanel({ maxSymbolExposureUsdt: 955 }, { connected: false })
  const lateB = await makeTimedOutPlan(ctxB, tightLong)
  const actB = await ctxB.plans.openPlan(tightLong)
  await lateB.deliver()

  const realReduceB = ctxB.paper.placeReduceOrder.bind(ctxB.paper)
  const crashHolder: { snap: ReturnType<typeof cloneDbSnapshot> | null } = { snap: null }
  ctxB.paper.placeReduceOrder = async (req) => {
    const ls = ctxB.paper.onOrderEvent
    ctxB.paper.onOrderEvent = undefined
    const res = await realReduceB(req)
    ctxB.paper.onOrderEvent = ls
    if (!crashHolder.snap) {
      crashHolder.snap = cloneDbSnapshot(ctxB.store, ctxB.dir, 'crash_after_trim_fill')
    }
    return res
  }
  await ctxB.plans.tick(baseNow + 61_000)
  const crashed = crashHolder.snap
  assert.ok(crashed)
  try {
    crashed.risk.updateFromPanel({ maxSymbolExposureUsdt: 955 }, { connected: false })
    await crashed.plans.reconcileActiveEnv()
    await crashed.plans.tick(baseNow + 65_000)
    const snapB = await crashed.paper.getAccountSnapshot()
    const pB = crashed.plans.getPlan(actB.planId)!
    assert.equal(snapB.positions[0]?.qty, '0.01', 'Restart after crash must NEVER sell remaining 0.010 base')
    assert.equal(pB.closedQty, '0.01', 'Must NOT double-subtract closedQty across reconcile & watchdog')
    assert.equal(pB.slCoveredQty, '0.01')
    assert.equal(pB.status, 'PROTECTED')
  } finally {
    crashed.close()
  }
})

test('[R8-P0-3] 0.006 空仓遇 0.010 迟到多单翻仓且并发返回单次空持仓快照，立即复活 0.004 多仓并挂止损（零裸仓、不误标外部人工仓位）', async (t) => {
  const ctx = setupR8Harness(t)
  const lateLong = await makeTimedOutPlan(ctx, baseLong) // 0.010 LONG
  const shortPlan = await ctx.plans.openPlan({ ...baseShort, quantity: '0.006' })

  // Inject a single bogus empty positions snapshot right when opposite handoff fetches whole-account snapshot!
  const origSnap = ctx.paper.getAccountSnapshot.bind(ctx.paper)
  let injectedEmpty = false
  ctx.paper.getAccountSnapshot = async (symbol, opts) => {
    const real = await origSnap(symbol, opts)
    if (!injectedEmpty && symbol == null) {
      injectedEmpty = true
      return { ...real, positions: [] }
    }
    return real
  }

  await lateLong.deliver()
  assert.ok(injectedEmpty)
  assert.equal(ctx.plans.getPlan(shortPlan.planId)?.status, 'CLOSED')

  const revivedLong = ctx.plans.getPlan(lateLong.first.planId)!
  assert.equal(revivedLong.status, 'PROTECTED', 'Must revive LONG plan on 0.010 - 0.006 = 0.004 net delta despite single empty snapshot')
  assert.equal(revivedLong.slCoveredQty, '0.004')

  await ctx.plans.reconcileActiveEnv()
  const finalSnap = await origSnap()
  assert.equal(finalSnap.positions.length, 1)
  assert.equal(finalSnap.positions[0].side, 'LONG')
  assert.equal(finalSnap.positions[0].qty, '0.004')
  assert.equal(
    finalSnap.openAlgoOrders.filter((o) => o.type === 'STOP_MARKET' && o.side === 'SELL' && o.origQty === '0.004').length,
    1,
  )
  assert.equal(ctx.plans.hasForeignPosition('paper:default', 'BTCUSDT'), null, 'Must NEVER misclassify own dsh* reversal as foreign position')
})

test('[R8-P0-4] 止损单在交易所已挂成功但 HTTP 回执超时绝不误触发紧急全平，崩溃重启绝不挂双份 0.010 止损，真断网紧急全平绝不留孤儿止损', async (t) => {
  // Case A: Exchange accepts 0.010 STOP_MARKET, HTTP response times out -> queryOrder adopts SL -> PROTECTED (NO emergency close!)
  const ctxA = setupR8Harness(t)
  const origProtA = ctxA.paper.placeProtectionOrder.bind(ctxA.paper)
  let timedOutOnce = false
  ctxA.paper.placeProtectionOrder = async (req) => {
    const created = await origProtA(req)
    if (!timedOutOnce && req.type === 'STOP_MARKET') {
      timedOutOnce = true
      throw new Error('HTTP timeout after exchange accepted STOP_MARKET')
    }
    return created
  }
  const pA = await ctxA.plans.openPlan(baseLong)
  assert.ok(timedOutOnce)
  assert.equal(pA.status, 'PROTECTED', 'Must adopt live STOP_MARKET instead of triggering EMERGENCY_CLOSING')
  const snapA = await ctxA.paper.getAccountSnapshot()
  assert.equal(snapA.positions[0]?.qty, '0.01')
  assert.equal(snapA.openAlgoOrders.filter((o) => o.type === 'STOP_MARKET').length, 1)

  // Case B: Process crashes right after exchange accepted STOP_MARKET BEFORE placeProtectionOrder returned -> restart adopts single SL (NO 2x 0.010 SLs!)
  const ctxB = setupR8Harness(t)
  const origProtB = ctxB.paper.placeProtectionOrder.bind(ctxB.paper)
  const crashHolderB: { snap: ReturnType<typeof cloneDbSnapshot> | null } = { snap: null }
  ctxB.paper.placeProtectionOrder = async (req) => {
    const created = await origProtB(req)
    if (!crashHolderB.snap && req.type === 'STOP_MARKET') {
      crashHolderB.snap = cloneDbSnapshot(ctxB.store, ctxB.dir, 'crash_after_sl_placed')
    }
    return created
  }
  const pB = await ctxB.plans.openPlan(baseLong)
  const crashedB = crashHolderB.snap
  assert.ok(crashedB)
  try {
    // Verify crashed snapshot had empty sl_order_id before restart reconciliation
    assert.equal(crashedB.plans.getPlan(pB.planId)?.slOrderId, '')
    await crashedB.plans.reconcileActiveEnv()
    const recPlanB = crashedB.plans.getPlan(pB.planId)!
    assert.equal(recPlanB.status, 'PROTECTED')
    assert.equal(recPlanB.slCoveredQty, '0.01')
    const snapB = await crashedB.paper.getAccountSnapshot()
    assert.equal(
      snapB.openAlgoOrders.filter((o) => o.type === 'STOP_MARKET').length,
      1,
      'Must adopt pre-persisted STOP_MARKET without creating a duplicate second STOP_MARKET',
    )
  } finally {
    crashedB.close()
  }

  // Case C: Both placeProtectionOrder AND queryOrder fail with outage after exchange accepted STOP_MARKET -> EMERGENCY_CLOSING cleans orphan SL!
  const ctxC = setupR8Harness(t)
  const origProtC = ctxC.paper.placeProtectionOrder.bind(ctxC.paper)
  const origQueryC = ctxC.paper.queryOrder.bind(ctxC.paper)
  let slOutage = true
  ctxC.paper.placeProtectionOrder = async (req) => {
    await origProtC(req)
    throw new Error('gateway timeout')
  }
  ctxC.paper.queryOrder = async (req) => {
    if (slOutage && req.isAlgo) throw new Error('algo query unreachable')
    return origQueryC(req)
  }
  const pC = await ctxC.plans.openPlan({ ...baseLong, takeProfitPrice: undefined })
  slOutage = false
  ctxC.paper.placeProtectionOrder = origProtC
  await ctxC.plans.tick(Date.now() + 20_000)
  const snapC = await ctxC.paper.getAccountSnapshot()
  assert.equal(snapC.positions.length, 0)
  assert.equal(snapC.openAlgoOrders.length, 0, 'Pre-persisted pendingCancelOrders MUST clean up orphan STOP_MARKET')
  assert.equal(ctxC.plans.getPlan(pC.planId)?.status, 'CLOSED')
})

test('[R8-P0-5] 迟到成交先被对账看到 0.020 持仓快照、后收到同一笔 WS 成交事件，单源委托入账严格保持 0.020（绝不重复计为 0.030）', async (t) => {
  const ctx = setupR8Harness(t)
  const late = await makeTimedOutPlan(ctx, tightLong)
  const active = await ctx.plans.openPlan(tightLong)

  // Execute late fill on exchange while delaying WS event delivery until AFTER reconcileActiveEnv sees the 0.020 position snapshot!
  let delayedEv: UmOrderEvent | null = null
  const origListener = ctx.paper.onOrderEvent
  ctx.paper.onOrderEvent = (ev) => {
    if (ev.clientOrderId === late.req.clientOrderId) {
      delayedEv = ev
      return
    }
    origListener?.(ev)
  }
  await ctx.paper.placeEntryOrder(late.req)
  ctx.paper.onOrderEvent = origListener
  assert.ok(delayedEv)

  // Step 1: Position snapshot (`0.020`) is observed by reconcileActiveEnv BEFORE WS event arrives
  await ctx.plans.reconcileActiveEnv()
  const afterSnap = ctx.plans.getPlan(active.planId)!
  assert.equal(afterSnap.filledQty, '0.02')
  assert.equal(afterSnap.slCoveredQty, '0.02')

  // Step 2: Now the delayed WS ORDER_TRADE_UPDATE for the exact same late order arrives!
  await ctx.plans.handleOrderEvent(delayedEv!)
  await drain()
  const afterWs = ctx.plans.getPlan(active.planId)!
  const snap = await ctx.paper.getAccountSnapshot()
  assert.equal(snap.positions[0]?.qty, '0.02')
  assert.equal(afterWs.filledQty, '0.02', 'Must NEVER double-credit late fill to 0.030')
  assert.equal(afterWs.slCoveredQty, '0.02')
  assert.equal(snap.openAlgoOrders.filter((o) => o.type === 'STOP_MARKET')[0]?.origQty, '0.02')
})

test('[R8-Checklist-All7] 运行中改 0s 阻断在途减仓、行情上涨超敞口仅唤醒不砍盈、自然恢复解冻、超限 T=0 撤在途加仓单、浮亏日亏即刻唤醒、模拟盘日亏状态与无 sessionId 告警投递 AI 会话', async (t) => {
  // 1) Runtime switch to aiDecisionTimeoutSec = 0 WHILE enforceExpiredRiskWatchdog is mid-flight -> aborts reduce order!
  const ctx1 = setupR8Harness(t, { aiDecisionTimeoutSec: 60 })
  ctx1.risk.updateFromPanel({ maxSymbolExposureUsdt: 955 }, { connected: false })
  const late1 = await makeTimedOutPlan(ctx1, tightLong)
  const act1 = await ctx1.plans.openPlan(tightLong)
  await late1.deliver()
  const origSnap1 = ctx1.paper.getAccountSnapshot.bind(ctx1.paper)
  let switchedMidFlight = false
  ctx1.paper.getAccountSnapshot = async (sym, opts) => {
    const s = await origSnap1(sym, opts)
    if (!switchedMidFlight && sym == null) {
      switchedMidFlight = true
      ctx1.risk.updateFromPanel({ aiDecisionTimeoutSec: 0 }, { connected: false })
      ctx1.plans.disarmAutoTrimDeadlinesOnAlertOnlyMode()
    }
    return s
  }
  await ctx1.plans.tick(Date.now() + 61_000)
  assert.ok(switchedMidFlight)
  assert.equal((await origSnap1()).positions[0]?.qty, '0.02', 'Switching to 0s mid-flight must prevent watchdog sell')
  assert.equal(ctx1.plans.getPlan(act1.planId)?.riskDecisionDeadlineAt, 0)

  // 2 & 3) Normal compliant position rallies over exposure cap (Aligned A1: wakes AI + freezes addPlan, NEVER auto-trims profit!)
  //        and when price pulls back within cap, automatically unfreezes addPlan!
  const ctx2 = setupR8Harness(t, { aiDecisionTimeoutSec: 60 })
  ctx2.market.px = 90000
  ctx2.risk.updateFromPanel({ maxSymbolExposureUsdt: 1300 }, { connected: false })
  const trendPlan = await ctx2.plans.openPlan({ ...baseLong, stopLossPrice: 89000 }) // 0.010 * 90000 = 900 <= 1300
  ctx2.wakeNotices.length = 0

  // Price rallies to 135,000 -> notional 1350 > 1300!
  ctx2.market.px = 135000
  await ctx2.plans.tick(Date.now() + 5_000)
  await ctx2.plans.tick(Date.now() + 10_000) // 2nd tick must NOT spam duplicate alert
  const driftNotices = ctx2.wakeNotices.filter((w) => w.detail.event === 'PLAN_PASSIVE_EXPOSURE_BREACH')
  assert.equal(driftNotices.length, 1, 'Must actively wake AI once when mark-price rally breaches exposure cap')
  assert.ok(ctx2.plans.getPlan(trendPlan.planId)!.riskBreachReason.length > 0)
  assert.equal(ctx2.plans.getPlan(trendPlan.planId)!.riskDecisionDeadlineAt, 0, 'Aligned A1: must NOT arm auto-trim on profitable drift')
  await assert.rejects(() => ctx2.plans.addPlan({ planId: trendPlan.planId, quantity: '0.001' }), /未解除的风控超限告警/)
  // Even after 120s, profitable trend position is NEVER auto-cut!
  await ctx2.plans.tick(Date.now() + 120_000)
  assert.equal((await ctx2.paper.getAccountSnapshot()).positions[0]?.qty, '0.01')

  // Price pulls back to 95,000 (950 <= 1300) -> natural recovery clears riskBreachReason & unfreezes addPlan!
  ctx2.market.px = 95000
  await ctx2.plans.tick(Date.now() + 125_000)
  assert.equal(ctx2.plans.getPlan(trendPlan.planId)!.riskBreachReason, '')
  await ctx2.plans.addPlan({ planId: trendPlan.planId, quantity: '0.002', stopLossPrice: 94200 })
  assert.equal(ctx2.plans.getPlan(trendPlan.planId)!.filledQty, '0.012')

  // 4) Passive breach at T=0s IMMEDIATELY cancels any unfilled working LIMIT add order without selling held position!
  const ctx4 = setupR8Harness(t, { aiDecisionTimeoutSec: 60 })
  ctx4.risk.updateFromPanel({ maxSymbolExposureUsdt: 1600 }, { connected: false })
  const late4 = await makeTimedOutPlan(ctx4, tightLong) // 0.010
  const act4 = await ctx4.plans.openPlan(tightLong) // 0.010 held (950 <= 1600)
  await ctx4.plans.addPlan({ planId: act4.planId, entryType: 'LIMIT', entryPrice: 94600, quantity: '0.005' }) // working 0.005 LIMIT (total 1423 <= 1600)
  assert.equal((await ctx4.paper.getAccountSnapshot()).openOrders.length, 1)

  // Late 0.010 fill merges -> held becomes 0.020 (1900 > 1600):
  // At T=0s, held 0.020 is NOT sold, AND the unfilled 0.005 LIMIT add order IS IMMEDIATELY CANCELED!
  await late4.deliver()
  const snap4At0 = await ctx4.paper.getAccountSnapshot()
  assert.equal(snap4At0.positions[0]?.qty, '0.02', 'Held position untouched at T=0s')
  assert.equal(snap4At0.openOrders.length, 0, 'Unfilled working LIMIT add order MUST be canceled immediately at T=0s')
  assert.equal(ctx4.plans.getPlan(act4.planId)?.targetQty, '0.02')

  // 5 & 6) Floating unrealized loss hits -maxDailyLossUsdt -> tick immediately wakes AI & trade_plan(status) reports circuitBroken=false, dailyLossTriggered=true!
  const ctx5 = setupR8Harness(t)
  ctx5.risk.updateFromPanel({ maxDailyLossUsdt: 10 }, { connected: false })
  await ctx5.plans.openPlan(baseLong) // 0.010 @ ~95000, SL = 93800
  ctx5.wakeNotices.length = 0
  ctx5.market.px = 93900 // Floating unrealized loss ~ -11 USDT <= -10 USDT (SL 93800 not yet hit!)
  await ctx5.plans.tick(Date.now() + 5_000)
  const floatReviews = ctx5.wakeNotices.filter((w) => w.detail.event === 'DAILY_LOSS_REVIEW_REQUIRED')
  assert.equal(floatReviews.length, 1, 'Floating PnL crossing -maxDailyLossUsdt must immediately wake AI for review')
  assert.equal((await ctx5.paper.getAccountSnapshot()).positions[0]?.qty, '0.01', 'Aligned A2: keep SL-protected position intact')

  // Verify Assistant.dispatchTradePlan({ action: 'status' }) reports accurate Paper soft-advisory state
  const hooks5 = new HookEngine(ctx5.store, ctx5.feeds, ctx5.risk, ctx5.plans, ctx5.mirror, () => ctx5.paper, undefined, 0)
  t.after(() => hooks5.shutdown())
  const statusRes = await Assistant.prototype.dispatchTradePlan.call(
    {
      risk: ctx5.risk,
      plans: ctx5.plans,
      hooks: hooks5,
      resolveUmPort: () => ctx5.paper,
    },
    { action: 'status' },
    { sessionId: 'sess-paper-status' },
  )
  assert.equal(statusRes.circuitBroken, false, 'Paper mode must NOT report circuitBroken: true on daily loss')
  assert.equal(statusRes.dailyLossTriggered, true)
  assert.match(statusRes.riskAdvisory || '', /模拟盘日亏复盘提醒/)

  // 7) Account-level wakeup with empty sessionId (e.g. FOREIGN_POSITION_ISOLATED) resolves active session & delivers to AI agent!
  const ctx7 = setupR8Harness(t)
  const deliveredPayloads: any[] = []
  const desktopNotes: string[] = []
  const hooks7 = new HookEngine(
    ctx7.store,
    ctx7.feeds,
    ctx7.risk,
    ctx7.plans,
    ctx7.mirror,
    () => ctx7.paper,
    (msg) => desktopNotes.push(msg),
    0,
  )
  t.after(() => hooks7.shutdown())
  ctx7.plans.onWakeNotice = (n) => hooks7.enqueuePlanNotice(n)

  const fakeAgent = {
    status: 'idle',
    inbox: { nextTurn: [], nextStep: [] },
    followup(msg: any) {
      deliveredPayloads.push(msg)
    },
  }
  const agentsMap = new Map<string, any>([['sess-ai-777', fakeAgent]])
  hooks7.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') return agentsMap
      return undefined
    },
  })
  hooks7.noteActiveSession('sess-ai-777', 'paper', 'paper:default')

  await ctx7.paper.placeEntryOrder({
    symbol: 'ETHUSDT',
    side: 'BUY',
    positionSide: 'BOTH',
    type: 'MARKET',
    quantity: '0.200',
    clientOrderId: 'ext_manual_eth_7',
  })
  await ctx7.plans.reconcileActiveEnv()
  await drain()

  assert.equal(desktopNotes.length, 1)
  assert.equal(deliveredPayloads.length, 1, 'CRITICAL foreign-position alert MUST be delivered to AI agent inbox, not just desktop!')
  assert.match(String(deliveredPayloads[0]?.content?.[0]?.text || ''), /FOREIGN_POSITION_ISOLATED/)
  const outboxRows = hooks7.listOutbox({ limit: 5 })
  assert.equal(outboxRows[0]?.sessionId, 'sess-ai-777')
  assert.equal(outboxRows[0]?.status, 'delivered')
})

test('[R9-FailSafe-03-04] 看门狗在交易规则未核实（即使触发全平分支）或行情报价过期 1 小时时，均保留原止损暂停自动减仓，待恢复后再执行', async (t) => {
  // Case 03: Unverified minQty / rulesVerified=false under severe breach (where default 0.001 would trigger flattenAll=true)
  // MUST NOT sell 0.020 BTC; keeps 0.020 STOP_MARKET intact until authentic rules recover!
  const ctx03 = setupR8Harness(t, { aiDecisionTimeoutSec: 60 })
  const late03 = await makeTimedOutPlan(ctx03, tightLong)
  const act03 = await ctx03.plans.openPlan(tightLong)
  await late03.deliver() // 0.020 held
  // Lower symbol exposure cap to 50 USDT so safeQty < 0.001 (would have triggered flattenAll=true if default '0.001' were used!)
  ctx03.risk.updateFromPanel({ maxSymbolExposureUsdt: 50 }, { connected: false })
  await ctx03.plans.reconcileActiveEnv() // triggers passive breach

  let rulesHealthy = false
  ctx03.paper.setQuoteProvider((symbol) => ({
    symbol,
    markPrice: 95000,
    bidPrice: 94999,
    askPrice: 95001,
    lastPrice: 95000,
    quoteTs: Date.now(),
    stepSize: rulesHealthy ? '0.001' : '0',
    tickSize: '0.1',
    minQty: rulesHealthy ? '0.001' : '0',
    minNotional: 5,
    rulesVerified: rulesHealthy,
  }))
  // Manually arm expired watchdog deadline to test enforceExpiredRiskWatchdog directly under unverified rules:
  ctx03.store.db.prepare('UPDATE quant_plans SET risk_decision_deadline_at=1 WHERE plan_id=?').run(act03.planId)

  await ctx03.plans.tick(Date.now() + 61_000)
  const snap03Paused = await ctx03.paper.getAccountSnapshot()
  assert.equal(snap03Paused.positions[0]?.qty, '0.02', 'Case 03: MUST NOT sell or flatten 0.020 BTC when lot rules are unverified')
  assert.equal(
    snap03Paused.openAlgoOrders.filter((o) => o.type === 'STOP_MARKET' && o.origQty === '0.02').length,
    1,
    'Case 03: Full 0.020 STOP_MARKET must remain intact',
  )

  // Once authentic rules recover (and cap set to 955 -> safeQty = 0.010), next tick trims ONLY excess 0.010!
  rulesHealthy = true
  ctx03.risk.updateFromPanel({ maxSymbolExposureUsdt: 955 }, { connected: false })
  await ctx03.plans.tick(Date.now() + 75_000)
  const snap03Recovered = await ctx03.paper.getAccountSnapshot()
  assert.equal(snap03Recovered.positions[0]?.qty, '0.01')
  assert.equal(ctx03.plans.getPlan(act03.planId)?.slCoveredQty, '0.01')

  // Case 04: Quote expired by 1 hour (quoteTs = Date.now() - 3_600_000) -> MUST NOT sell 0.010 BTC; keeps 0.020 STOP_MARKET intact!
  const ctx04 = setupR8Harness(t, { aiDecisionTimeoutSec: 60 })
  ctx04.risk.updateFromPanel({ maxSymbolExposureUsdt: 955 }, { connected: false })
  const late04 = await makeTimedOutPlan(ctx04, tightLong)
  const act04 = await ctx04.plans.openPlan(tightLong)
  await late04.deliver() // 0.020 held, 60s watchdog armed!

  let quoteFresh = false
  ctx04.paper.setQuoteProvider((symbol) => ({
    symbol,
    markPrice: 95000,
    bidPrice: 94999,
    askPrice: 95001,
    lastPrice: 95000,
    quoteTs: quoteFresh ? Date.now() : Date.now() - 3_600_000, // 1 hour expired!
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
    rulesVerified: true,
  }))

  await ctx04.plans.tick(Date.now() + 61_000)
  const snap04Paused = await ctx04.paper.getAccountSnapshot()
  assert.equal(snap04Paused.positions[0]?.qty, '0.02', 'Case 04: MUST NOT sell 0.010 BTC on a 1-hour stale quote')
  assert.equal(
    snap04Paused.openAlgoOrders.filter((o) => o.type === 'STOP_MARKET' && o.origQty === '0.02').length,
    1,
    'Case 04: Full 0.020 STOP_MARKET must remain intact while quote is stale',
  )

  // Once fresh quote (<10s) recovers, next tick trims excess 0.010 down to 0.010!
  quoteFresh = true
  await ctx04.plans.tick(Date.now() + 75_000)
  const snap04Recovered = await ctx04.paper.getAccountSnapshot()
  assert.equal(snap04Recovered.positions[0]?.qty, '0.01')
  assert.equal(ctx04.plans.getPlan(act04.planId)?.slCoveredQty, '0.01')
})
