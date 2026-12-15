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
import { TradePlanManager } from '../src/host/tradePlan'
import { HookEngine } from '../src/host/hooks'
import { evaluateHookExpr } from '../src/host/hookDsl'
import { parseUmStreamOrderEvent } from '../src/host/fillRecorder'
import { ExchangeError } from '../src/host/catalog'

function createIsolatedHarness(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-r5-'))
  mkdirSync(join(dir, 'strategies', 'r5-strat'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'r5-strat', 'v1.md'), '# r5-strat v1\n')
  writeFileSync(join(dir, 'MEMORY.md'), '# memory\n')

  const store = new Store(join(dir, 'r5.sqlite'))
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

  return { dir, store, feeds, risk, mirror, market, paper, plans }
}

function createBarrier() {
  let markEntered!: () => void
  let releaseWait!: () => void
  const entered = new Promise<void>((r) => {
    markEntered = r
  })
  const wait = new Promise<void>((r) => {
    releaseWait = r
  })
  return {
    entered,
    release: releaseWait,
    async pause() {
      markEntered()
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
  strategyId: 'r5-strat',
  thesis: 'r5 regression',
}

test('[R5-01 & 02] addPlan 等待快照期间并发全平严禁开出无保护新仓；加仓后迟到的上一代 entryClientId 对账回执绝不重复累加', async (t) => {
  // Part A: addPlan racing with closePlan
  const ctx1 = createIsolatedHarness(t)
  const { planId } = await ctx1.plans.openPlan(baseOpen)
  const gate1 = createBarrier()
  const origSnap = ctx1.paper.getAccountSnapshot.bind(ctx1.paper)
  let intercepted = false
  ctx1.paper.getAccountSnapshot = async (...args) => {
    const snap = await origSnap(...args)
    if (!intercepted) {
      intercepted = true
      await gate1.pause()
    }
    return snap
  }
  ctx1.market.px = 96000
  const pendingAdd = ctx1.plans.addPlan({ planId, quantity: '0.003' }).catch((e) => e)
  await gate1.entered
  await ctx1.plans.closePlan({ planId })
  gate1.release()
  const addErr = await pendingAdd
  assert.ok(addErr instanceof Error)
  const snap1 = await origSnap()
  assert.equal(ctx1.plans.getPlan(planId)?.status, 'CLOSED')
  assert.equal(snap1.positions.length, 0)
  assert.equal(snap1.openAlgoOrders.length, 0)

  // Part B: Stale previous-generation entryClientId query response arriving after addPlan switched entryClientId
  const ctx2 = createIsolatedHarness(t)
  const opened = await ctx2.plans.openPlan(baseOpen)
  const firstEntryCid = opened.entryClientId
  const gate2 = createBarrier()
  const origQuery = ctx2.paper.queryOrder.bind(ctx2.paper)
  ctx2.paper.queryOrder = async (req) => {
    const res = await origQuery(req)
    if (req.clientOrderId === firstEntryCid) {
      ctx2.paper.queryOrder = origQuery
      await gate2.pause()
    }
    return res
  }
  const reconTask = ctx2.plans.reconcileActiveEnv()
  await gate2.entered
  ctx2.market.px = 96000
  const afterAdd = await ctx2.plans.addPlan({ planId: opened.planId, quantity: '0.003' })
  gate2.release()
  await reconTask
  const finalPlan = ctx2.plans.getPlan(opened.planId)!
  const snap2 = await ctx2.paper.getAccountSnapshot()
  assert.equal(finalPlan.entryOrderId, afterAdd.entryOrderId)
  assert.equal(finalPlan.filledQty, '0.013')
  assert.equal(finalPlan.slCoveredQty, '0.013')
  assert.equal(snap2.positions[0]?.qty, '0.013')
})

test('[R5-03 & 04] 减仓后再加仓按剩余未平仓位加权均价（与模拟账本误差 < 1e-6）；在途限价加仓期修改止损强制双腿风控核算', async (t) => {
  const { plans, paper, market } = createIsolatedHarness(t)
  const { planId } = await plans.openPlan(baseOpen)
  market.px = 96000
  await plans.closePlan({ planId, closePct: 50 }) // 0.005 closed, 0.005 remaining
  market.px = 97000
  await plans.addPlan({ planId, quantity: '0.005', stopLossPrice: 95800 }) // remaining becomes 0.010

  // Place a pending LIMIT add at 97000 (below current mark 98000 so it rests unfilled)
  market.px = 98000
  await plans.addPlan({ planId, entryType: 'LIMIT', entryPrice: 97000, quantity: '0.010', stopLossPrice: 96200 })

  // Attempting to loosen SL to 94500 would risk > 40 USDT across open (0.010) + pending add (0.010 @ 97000) > 25 USDT cap!
  await assert.rejects(
    () => plans.modifyProtection({ planId, stopLossPrice: 94500 }),
    /修改后单笔计划止损亏损.*超过上限/,
  )

  // Cancel unfilled add via timeout or full close verification: let's fill at 98000 after canceling pending add? Instead test exact PnL parity on a clean closePct -> add -> close sequence!
  const ctx2 = createIsolatedHarness(t)
  const p2 = await ctx2.plans.openPlan(baseOpen)
  ctx2.market.px = 96000
  await ctx2.plans.closePlan({ planId: p2.planId, closePct: 50 })
  ctx2.market.px = 97000
  const added2 = await ctx2.plans.addPlan({ planId: p2.planId, quantity: '0.005', stopLossPrice: 95500 })
  const snapMid = await ctx2.paper.getAccountSnapshot()
  assert.ok(Math.abs(added2.avgEntryPrice - snapMid.positions[0].entryPrice) < 1e-6)
  ctx2.market.px = 98000
  const closed2 = await ctx2.plans.closePlan({ planId: p2.planId })
  const ledger2 = ctx2.store.db.prepare('SELECT SUM(realized_pnl) pnl FROM paper_um_realized').get() as { pnl: number }
  assert.ok(Math.abs(closed2.realizedPnl - ledger2.pnl) < 1e-6)
  void paper
})

test('[R5-05, 06, 07 & 08] 撤单与回查权限异常严禁吞错或假标 CANCELED；cancel_close 遇 -32042 立即冻结，部分成交撤单失败先缩减保护单', async (t) => {
  // 05: addPlan must reject and preserve closeClientId when queryOrder throws permission error (-2015)
  const ctx5 = createIsolatedHarness(t)
  const p5 = await ctx5.plans.openPlan(baseOpen)
  await ctx5.plans.closePlan({ planId: p5.planId, type: 'LIMIT', price: 98000, closePct: 50 })
  ctx5.paper.queryOrder = async () => {
    throw new ExchangeError('-2015', 'API-key permission denied', true)
  }
  ctx5.market.px = 96000
  await assert.rejects(() => ctx5.plans.addPlan({ planId: p5.planId, quantity: '0.003' }), /API-key permission/)
  assert.ok(ctx5.plans.getPlan(p5.planId)?.closeClientId)

  // 06: cancelPlan must NOT mark plan CANCELED when both cancelOrder and queryOrder fail with permission error
  const ctx6 = createIsolatedHarness(t)
  const p6 = await ctx6.plans.openPlan({ ...baseOpen, entryType: 'LIMIT', entryPrice: 94000 })
  ctx6.paper.cancelOrder = async () => {
    throw new ExchangeError('-2015', 'API-key permission denied', true)
  }
  ctx6.paper.queryOrder = async () => {
    throw new ExchangeError('-2015', 'API-key permission denied', true)
  }
  await assert.rejects(() => ctx6.plans.cancelPlan({ planId: p6.planId }), /API-key permission/)
  assert.equal(ctx6.plans.getPlan(p6.planId)?.status, 'ENTRY_WORKING')
  await assert.rejects(() => ctx6.plans.closePlan({ planId: p6.planId }), /无法确认未成交入场单已撤|API-key permission/)
  assert.equal(ctx6.plans.getPlan(p6.planId)?.status, 'ENTRY_WORKING')

  // 07: cancelCloseOrder encountering -32042 freezes autonomous new entries immediately
  const ctx7 = createIsolatedHarness(t)
  const alerts7: string[] = []
  ctx7.plans.onAlert = (msg) => alerts7.push(msg)
  const p7 = await ctx7.plans.openPlan(baseOpen)
  await ctx7.plans.closePlan({ planId: p7.planId, type: 'LIMIT', price: 98000, closePct: 50 })
  ctx7.paper.cancelOrder = async () => {
    throw Object.assign(new Error('MCP -32042 extra verification required'), { mcpCode: -32042 })
  }
  await assert.rejects(() => ctx7.plans.cancelCloseOrder({ planId: p7.planId }))
  assert.equal(ctx7.risk.config.paused, true)
  assert.ok(alerts7.some((a) => a.includes('-32042')))

  // 08: cancelCloseOrder resizes SL/TP in finally when queryOrder discovers partial fill despite cancel failure
  const ctx8 = createIsolatedHarness(t)
  const p8 = await ctx8.plans.openPlan(baseOpen)
  const workingClose = await ctx8.plans.closePlan({ planId: p8.planId, type: 'LIMIT', price: 98000, closePct: 50 })
  const origQuery8 = ctx8.paper.queryOrder.bind(ctx8.paper)
  ctx8.paper.cancelOrder = async (req) => {
    if (req.clientOrderId === workingClose.closeClientId) throw new Error('network timeout')
    return { ...(await origQuery8(req))!, status: 'CANCELED' }
  }
  ctx8.paper.queryOrder = async (req) => {
    const o = await origQuery8(req)
    if (o && req.clientOrderId === workingClose.closeClientId) {
      return { ...o, status: 'PARTIALLY_FILLED', executedQty: '0.004', avgPrice: '98000' }
    }
    return o
  }
  await assert.rejects(() => ctx8.plans.cancelCloseOrder({ planId: p8.planId }), /撤销在途限价平仓挂单未获确认/)
  const after8 = ctx8.plans.getPlan(p8.planId)!
  assert.equal(after8.closedQty, '0.004')
  assert.equal(after8.slCoveredQty, '0.006')
  assert.equal(after8.tpCoveredQty, '0.006')
})

test('[R5-09 & 15] 面板紧急暂停 0ms 直通中止调杠杆中的开仓；已有持仓且交易所实际杠杆超硬上限时严禁顺势加仓', async (t) => {
  const ctx = createIsolatedHarness(t)
  const gate = createBarrier()
  const origEnsure = ctx.paper.ensureLeverage.bind(ctx.paper)
  ctx.paper.ensureLeverage = async (sym, lev) => {
    await gate.pause()
    return origEnsure(sym, lev)
  }
  const opening = ctx.plans.openPlan({ ...baseOpen, leverage: 4 }).catch((e) => e)
  await gate.entered
  const pausing = Assistant.prototype.panel.call(
    {
      risk: ctx.risk,
      store: ctx.store,
      plans: ctx.plans,
      paperUm: ctx.paper,
      api: { ready: false, account: '' },
    },
    'quantConfig',
    { paused: true },
  )
  await drain()
  assert.equal(ctx.risk.config.paused, true, 'paused must flip to true immediately while ensureLeverage is still in flight')
  gate.release()
  const [openRes] = await Promise.all([opening, pausing])
  assert.ok(openRes instanceof Error)
  assert.equal((await ctx.paper.getAccountSnapshot()).positions.length, 0)

  // Unpause, open 0.010 at 3x, externally raise symbol leverage to 10x (> maxLeverage=5), verify addPlan rejects
  ctx.risk.setPaused(false)
  const { planId } = await ctx.plans.openPlan(baseOpen)
  await origEnsure('BTCUSDT', 10)
  ctx.market.px = 96000
  await assert.rejects(
    () => ctx.plans.addPlan({ planId, quantity: '0.003' }),
    /杠杆 10× 超过上限 5×/,
  )
  assert.equal((await ctx.paper.getAccountSnapshot()).positions[0]?.qty, '0.01')
})

test('[R5-10, 11 & Aligned A2] 最新 5m 衍生桶 90s 等待窗 + >=90s 回退 <10m 同构容忍度 + 三值 Kleene NOT 求值', async (t) => {
  // 11: Kleene 3-valued NOT
  const end = Math.floor(Date.now() / 900_000) * 900_000
  const sampleBar = {
    time: (end - 900_000) / 1000,
    end: end - 1,
    open: 94900,
    close: 95000,
    high: 95200,
    low: 94800,
    volume: 100,
  }
  const notNull = evaluateHookExpr(
    { not: { key: 'ratio', op: 'lt', value: 1 } },
    { symbol: 'BTCUSDT', quote: { lastPrice: 95000, markPrice: 95000 }, metrics: [], funding: [], closedBars: [sampleBar] },
  )
  assert.equal(notNull.hit, false, 'NOT(null) must evaluate to null -> hit: false')

  // Kleene NOT(false AND null) === NOT(false) === true
  const notFalseAndNull = evaluateHookExpr(
    { not: { all: [{ field: 'lastPrice', op: 'lt', value: 90000 }, { key: 'ratio', op: 'lt', value: 1 }] } },
    { symbol: 'BTCUSDT', quote: { lastPrice: 95000, markPrice: 95000 }, metrics: [], funding: [], closedBars: [sampleBar] },
  )
  assert.equal(notFalseAndNull.hit, true, 'NOT(false AND null) must evaluate to true under Kleene logic')

  // 10 & Aligned A2: Within <90s waits for exact 5m bucket (even if stale prev bucket would have hit or missed); after >=90s falls back to <10m bucket!
  const ctx = createIsolatedHarness(t)
  const bars = Array.from({ length: 60 }, (_, i) => {
    const start = end - (60 - i) * 900_000
    return {
      time: start / 1000,
      end: start + 899_999,
      open: 94900,
      close: 95000,
      high: 95200,
      low: 94800,
      volume: 100,
    }
  })
  let phase = 0
  ctx.feeds.pinDetail = () => 'local'
  ctx.feeds.chart = async () => ({ bars: phase === 0 ? bars.slice(0, -1) : bars, live: false, mark: undefined })
  // Only 3 buckets up to end - 600_000 (missing latest end - 300_000 bucket!), with ratio = 0.85 (< 1.0)
  ctx.feeds.get = async (url) => {
    if (url.includes('fundingRate')) return [{ fundingTime: end - 3_600_000, fundingRate: '0.0001' }]
    return Array.from({ length: 3 }, (_, i) => ({
      timestamp: end - (4 - i) * 300_000,
      sumOpenInterest: String(1000 + i * 10),
      longShortRatio: '0.85',
    }))
  }
  const hooks = new HookEngine(ctx.store, ctx.feeds, ctx.risk, ctx.plans, ctx.mirror, () => ctx.paper, undefined, 0)
  t.after(() => hooks.shutdown())

  const { hook } = await hooks.manage(
    {
      action: 'create',
      kind: 'dsl',
      symbol: 'BTCUSDT',
      interval: '15m',
      once: true,
      onBarClose: true,
      prompt: 'check 5m wait & 90s fallback',
      spec: { key: 'ratio', op: 'lt', value: 1 },
    },
    'sess-a2',
  )
  // Now the new 15m bar closes (`phase = 1`), while the latest 5m bucket (end - 300_000) is still delayed
  phase = 1
  // At +15s (< 90s), latest end - 300_000 bucket hasn't arrived -> MUST wait and NOT advance lastBarTime (even though stale end - 600_000 has ratio=0.85 < 1)!
  await hooks.tick(end + 15_000)
  const at15s = hooks.getHook(hook.id)!
  assert.equal(at15s.status, 'active')
  assert.equal(at15s.lastBarTime, hook.lastBarTime)

  // At +95s (>= 90s), Aligned A2 falls back to Engine's <10m tolerance (end - 600_000 is 599,999ms < 600,000ms) -> evaluates & fires!
  await hooks.tick(end + 95_000)
  const at95s = hooks.getHook(hook.id)!
  assert.equal(at95s.status, 'triggered')
})

test('[R5-12, 13, 14 & 18] 旧止损撤单失败转入 pendingCancelOrders 巡检清零、Live 重复 tradeId 去重、减仓后 15s 紧急平仓保护期及 CANCELED 减仓累计量结算', async (t) => {
  // 12: Orphan old SL failed cancel enters pendingCancelOrders, keeps plan in EMERGENCY_CLOSING on close until tick() cancels it
  const ctx12 = createIsolatedHarness(t)
  const p12 = await ctx12.plans.openPlan(baseOpen)
  const origCancel12 = ctx12.paper.cancelOrder.bind(ctx12.paper)
  ctx12.paper.cancelOrder = async (req) => {
    if (req.clientOrderId === p12.slClientId) throw new Error('cancel old SL timeout')
    return origCancel12(req)
  }
  ctx12.market.px = 96000
  await ctx12.plans.addPlan({ planId: p12.planId, quantity: '0.003' })
  const closedAttempt = await ctx12.plans.closePlan({ planId: p12.planId })
  assert.equal(closedAttempt.status, 'EMERGENCY_CLOSING', 'Must not finalize CLOSED while orphan SL remains open')
  ctx12.paper.cancelOrder = origCancel12
  await ctx12.plans.tick(Date.now() + 60_000)
  assert.equal(ctx12.plans.getPlan(p12.planId)?.status, 'CLOSED')
  assert.equal((await ctx12.paper.getAccountSnapshot()).openAlgoOrders.length, 0)

  // 13: Duplicate Live ORDER_TRADE_UPDATE with identical tradeId must not double-count close commission
  const ctx13 = createIsolatedHarness(t)
  const p13 = await ctx13.plans.openPlan(baseOpen)
  const c13 = await ctx13.plans.closePlan({ planId: p13.planId })
  await drain()
  const liveKey = 'live:uid:777777'
  ctx13.store.db
    .prepare("UPDATE quant_plans SET env='live',account_key=?,close_fee_usdt=0,fee_usdt=0 WHERE plan_id=?")
    .run(liveKey, p13.planId)
  const dupEv = parseUmStreamOrderEvent(
    {
      e: 'ORDER_TRADE_UPDATE',
      T: Date.now(),
      o: {
        s: 'BTCUSDT',
        i: c13.closeOrderId,
        c: c13.closeClientId,
        x: 'TRADE',
        t: 556677,
        S: 'SELL',
        o: 'MARKET',
        X: 'FILLED',
        ps: 'BOTH',
        q: '0.010',
        z: '0.010',
        l: '0.010',
        ap: '95000',
        N: 'USDT',
        n: '0.475',
        R: true,
      },
    },
    liveKey,
  )!
  await ctx13.plans.handleOrderEvent(dupEv)
  await ctx13.plans.handleOrderEvent(dupEv)
  assert.equal(ctx13.plans.getPlan(p13.planId)?.feeUsdt, 0.475)

  // 14: Partial close (closedQty > 0) + add + emergency close EXPIRED(0) within 15s must NOT close on transient empty snapshot
  const ctx14 = createIsolatedHarness(t)
  const p14 = await ctx14.plans.openPlan(baseOpen)
  ctx14.market.px = 96000
  await ctx14.plans.closePlan({ planId: p14.planId, closePct: 50 })
  const origSnap14 = ctx14.paper.getAccountSnapshot.bind(ctx14.paper)
  ctx14.paper.placeProtectionOrder = async () => {
    throw new Error('SL unavailable')
  }
  ctx14.paper.placeReduceOrder = async (req) => ({
    ...req,
    orderId: '88001',
    isAlgo: false,
    status: 'EXPIRED',
    origQty: req.quantity,
    executedQty: '0',
    avgPrice: '0',
    price: '0',
    stopPrice: '0',
    reduceOnly: true,
    updateTime: Date.now(),
  })
  await ctx14.plans.addPlan({ planId: p14.planId, quantity: '0.003' })
  assert.equal(ctx14.plans.getPlan(p14.planId)?.status, 'EMERGENCY_CLOSING')
  ctx14.paper.getAccountSnapshot = async (...args) => ({ ...(await origSnap14(...args)), positions: [] })
  await ctx14.plans.tick()
  assert.equal(ctx14.plans.getPlan(p14.planId)?.status, 'EMERGENCY_CLOSING')

  // 18: CANCELED event on working LIMIT close order still settles its cumulative executedQty
  const ctx18 = createIsolatedHarness(t)
  const p18 = await ctx18.plans.openPlan(baseOpen)
  const w18 = await ctx18.plans.closePlan({ planId: p18.planId, type: 'LIMIT', price: 98000, closePct: 50 })
  await ctx18.plans.handleOrderEvent({
    env: 'paper',
    accountKey: ctx18.paper.accountKey(),
    symbol: 'BTCUSDT',
    orderId: w18.closeOrderId,
    clientOrderId: w18.closeClientId,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'CANCELED',
    origQty: '0.005',
    executedQty: '0.004',
    avgPrice: '98000',
    price: '98000',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })
  const after18 = ctx18.plans.getPlan(p18.planId)!
  assert.equal(after18.closedQty, '0.004')
  assert.equal(after18.slCoveredQty, '0.006')
})

test('[R5-16, 17 & Aligned A1] 老单超时标 REJECTED 后已有同币种新计划时：风控内迟到成交合并扩止损，超风控自动市价削减超额敞口，且切模式提交前复核阻断', async (t) => {
  async function createDelayedFirstOrder(ctx: ReturnType<typeof createIsolatedHarness>, customOpen = baseOpen) {
    const submit = ctx.paper.placeEntryOrder.bind(ctx.paper)
    let savedReq!: Parameters<typeof submit>[0]
    ctx.paper.placeEntryOrder = async (req) => {
      savedReq = req
      throw new Error('entry timeout')
    }
    const first = await ctx.plans.openPlan(customOpen)
    ctx.paper.placeEntryOrder = submit
    ctx.store.db.prepare('UPDATE quant_plans SET created_at=? WHERE plan_id=?').run(Date.now() - 20_000, first.planId)
    await ctx.plans.reconcileActiveEnv()
    assert.equal(ctx.plans.getPlan(first.planId)?.status, 'REJECTED')
    return {
      firstPlanId: first.planId,
      deliverLateFill: async () => {
        await submit(savedReq)
        await drain()
      },
    }
  }

  // Case A (Within risk cap: tighter SL = 94500 so 0.020 risk ≈ 12.3 USDT <= 25 USDT) -> merges to 0.020 & expands SL/TP!
  const ctxMerge = createIsolatedHarness(t)
  const tightOpen = { ...baseOpen, stopLossPrice: 94500 }
  const { firstPlanId: oldIdA, deliverLateFill: deliverA } = await createDelayedFirstOrder(ctxMerge, tightOpen)
  const activeA = await ctxMerge.plans.openPlan(tightOpen)
  await deliverA()
  const activeListA = ctxMerge.plans.listPlans({ activeOnly: true })
  assert.equal(activeListA.length, 1)
  assert.equal(activeListA[0].planId, activeA.planId)
  assert.equal(activeListA[0].filledQty, '0.02')
  assert.equal(activeListA[0].slCoveredQty, '0.02')
  assert.equal(activeListA[0].tpCoveredQty, '0.02')
  assert.equal(ctxMerge.plans.getPlan(oldIdA)?.status, 'REJECTED')
  assert.ok(ctxMerge.plans.getPlan(oldIdA)?.closeReason.startsWith('LATE_FILL_MERGED_TO_'))

  // Case B (Exceeds maxRiskPerTradeUsdt=25: SL = 93800 so 0.020 risk ≈ 25.9 USDT > 25 USDT):
  // T=0 attaches full 0.020 SL & arms 60s AI decision watchdog; at T>=60s trims ONLY excess 0.001 down to max safe qty 0.019!
  const ctxTrim = createIsolatedHarness(t)
  const { deliverLateFill: deliverB } = await createDelayedFirstOrder(ctxTrim, baseOpen)
  const activeB = await ctxTrim.plans.openPlan(baseOpen)
  await deliverB()
  const beforeWatchdogB = ctxTrim.plans.getPlan(activeB.planId)!
  assert.equal(beforeWatchdogB.slCoveredQty, '0.02')
  assert.ok(beforeWatchdogB.riskDecisionDeadlineAt > 0)
  await ctxTrim.plans.tick(Date.now() + 61_000)
  const activeListB = ctxTrim.plans.listPlans({ activeOnly: true })
  const snapB = await ctxTrim.paper.getAccountSnapshot()
  assert.equal(activeListB.length, 1)
  assert.equal(activeListB[0].planId, activeB.planId)
  assert.equal(snapB.positions[0]?.qty, '0.019')
  assert.equal(activeListB[0].slCoveredQty, '0.019')
  assert.equal(activeListB[0].riskDecisionDeadlineAt, 0)

  // Case C (R5-17): Mode switch re-checks getUnfinishedPlanSummary AFTER getAccountSnapshot resolves inside risk.mutex
  const ctxSwitch = createIsolatedHarness(t)
  const { deliverLateFill: deliverC } = await createDelayedFirstOrder(ctxSwitch, baseOpen)
  const gate = createBarrier()
  const origSnap = ctxSwitch.paper.getAccountSnapshot.bind(ctxSwitch.paper)
  ctxSwitch.paper.getAccountSnapshot = async (...args) => {
    const s = await origSnap(...args)
    ctxSwitch.paper.getAccountSnapshot = origSnap
    await gate.pause()
    return s
  }
  const switching = Assistant.prototype.panel.call(
    {
      risk: ctxSwitch.risk,
      store: ctxSwitch.store,
      plans: ctxSwitch.plans,
      paperUm: ctxSwitch.paper,
      api: { ready: false, account: '' },
      hooks: { pauseInactiveEnvOutbox() {} },
    },
    'quantConfig',
    { mode: 'manual' },
  )
  await gate.entered
  await deliverC()
  assert.equal(ctxSwitch.plans.listPlans({ activeOnly: true }).length, 1)
  gate.release()
  await switching
  assert.equal(ctxSwitch.risk.config.mode, 'paper', 'Mode switch must be blocked when late fill revived a plan during snapshot wait')
})
