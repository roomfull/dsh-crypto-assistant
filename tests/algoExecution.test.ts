import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { PaperUmGateway } from '../src/host/paperUm'
import { RiskGuard } from '../src/host/riskGuard'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { ExchangeError } from '../src/host/catalog'
import { samplePostFillMarkouts, createInitialTcaMetrics } from '../src/host/algoExecution'
import type { UmMarketQuote } from '../src/host/autoGateway'

function createPaperAlgoHarness(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-algo-exec-'))
  mkdirSync(join(dir, 'strategies', 'um-discretionary-short'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'um-discretionary-short', 'v11.md'), '# B-011 Quant Algo Execution\n')
  const store = new Store(join(dir, 'assistant.sqlite'))
  const feed = new Feeds(store, async () => ({ symbols: [] }))
  t.after(() => {
    feed.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const quotes = new Map<string, UmMarketQuote>([
    [
      'SOLUSDC',
      {
        symbol: 'SOLUSDC',
        quoteAsset: 'USDC',
        marginAsset: 'USDC',
        markPrice: 59.1,
        bidPrice: 59.09,
        askPrice: 59.1,
        lastPrice: 59.1,
        quoteTs: Date.now(),
        stepSize: '0.01',
        tickSize: '0.01',
        minQty: '0.1',
        minNotional: 5,
        rulesVerified: true,
      },
    ],
    [
      'BTCUSDC',
      {
        symbol: 'BTCUSDC',
        quoteAsset: 'USDC',
        marginAsset: 'USDC',
        markPrice: 46700,
        bidPrice: 46699.9,
        askPrice: 46700.0,
        lastPrice: 46700,
        quoteTs: Date.now(),
        stepSize: '0.001',
        tickSize: '0.1',
        minQty: '0.001',
        minNotional: 100,
        rulesVerified: true,
      },
    ],
  ])

  const paper = new PaperUmGateway(store, feed, (sym) => {
    const q = quotes.get(sym.toUpperCase())
    if (!q) throw new Error('missing mock quote ' + sym)
    return { ...q, quoteTs: Date.now() }
  })

  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'paper',
      workspacePath: dir,
      symbolWhitelist: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC', 'BNBUSDC'],
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 35,
      maxSymbolExposureUsdt: 500,
      maxTotalExposureUsdt: 900,
      maxDailyLossUsdt: 60,
      cooldownMs: 0,
    },
    { connected: false },
  )

  const mirror = new WorkspaceMirror(store, () => dir)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  plans.setMicrostructureProvider((sym, now) => feed.micro.snapshot('um', sym, now))
  paper.onOrderEvent = (ev) => {
    void plans.handleOrderEvent(ev)
  }

  const notices: any[] = []
  plans.onWakeNotice = (n) => notices.push(n)

  const setQuote = (sym: string, patch: Partial<UmMarketQuote>) => {
    const prev = quotes.get(sym)!
    const next = { ...prev, ...patch, quoteTs: Date.now() }
    quotes.set(sym, next)
    return next
  }

  return { dir, store, feed, paper, risk, mirror, plans, notices, quotes, setQuote }
}

test('Primitive 1 (cancelIf) & TCA: 跨币破位 <50ms 自动撤单（复现并根治 B-LIVE-004 竞态）且精确记录踏空距离 missedBps', async (t) => {
  const h = createPaperAlgoHarness(t)

  const plan = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 57.4,
    quantity: '1.40',
    leverage: 5,
    stopLossPrice: 57.09,
    takeProfitPrice: 58.02,
    timeInForce: 'GTX',
    cancelIf: {
      markAbove: 58.01,
      cross: [{ symbol: 'BTCUSDC', markBelow: 45765.55 }],
    },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'SOL pullback with BTC cross invalidation guard',
  })
  assert.equal(plan.status, 'ENTRY_WORKING')

  // SOL dips to 57.52 (12 cents / ~20.91 bps above 57.40), does not fill yet
  h.setQuote('SOLUSDC', { markPrice: 57.52, lastPrice: 57.52, bidPrice: 57.51, askPrice: 57.52 })
  h.plans.onRealtimeQuoteTick('SOLUSDC', { markPrice: 57.52, lastPrice: 57.52 })

  // BTC breaks 45765.55 -> triggers immediate local cross-symbol cancel BEFORE SOL dumps to 57.40!
  h.setQuote('BTCUSDC', { markPrice: 45764.2, lastPrice: 45764.2, bidPrice: 45764.1, askPrice: 45764.3 })
  h.plans.onRealtimeQuoteTick('BTCUSDC', { markPrice: 45764.2, lastPrice: 45764.2 })

  // Wait microtask queue for async stepSinglePlanAlgo
  await new Promise((r) => setTimeout(r, 25))

  const after = h.plans.getPlan(plan.planId)!
  assert.equal(after.status, 'CANCELED')
  assert.match(after.closeReason, /AUTO_CANCEL_CROSS_GUARD: BTCUSDC markPrice 45764\.2 <= 45765\.55/)
  assert.equal(after.filledQty, '0')
  assert.equal(after.tcaMetrics?.bestTouchPrice, 57.52)
  assert.ok(after.tcaMetrics?.missedBps != null && Math.abs(after.tcaMetrics.missedBps - 20.91) < 0.1)
  assert.ok(h.notices.some((n) => n.detail?.event === 'PLAN_AUTO_CANCEL_GUARD'))

  // Subsequent SOL dump to 57.30 cannot fill the already-canceled order!
  h.setQuote('SOLUSDC', { markPrice: 57.3, lastPrice: 57.3, bidPrice: 57.29, askPrice: 57.3 })
  await h.paper.tick()
  assert.equal(h.plans.getPlan(plan.planId)!.filledQty, '0')

  // Verify trades.jsonl exported tcaMetrics
  const tradeLines = readFileSync(join(h.dir, 'records', 'trades.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  assert.equal(tradeLines.at(-1).tcaMetrics.bestTouchPrice, 57.52)
})

test('Primitive 2 (Trigger + Band): SWEEP_RECLAIM 扫低进入吸收区再收回触发价后自动 SMART_GTX 建仓并挂妥硬止损', async (t) => {
  const h = createPaperAlgoHarness(t)

  const plan = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    leverage: 5,
    riskUsdt: 1.2,
    stopLossPrice: 58.12,
    takeProfitPrice: 60.8,
    trigger: {
      mode: 'SWEEP_RECLAIM',
      armZone: [58.48, 58.65],
      triggerPrice: 58.72,
      priceSource: 'last',
    },
    entryBand: {
      worstPrice: 58.85,
      targetAvgPrice: 58.75,
      execMode: 'SMART_GTX',
      chaseWaitSec: 1,
      maxChases: 3,
    },
    cancelIf: { markBelow: 58.35, markAbove: 60.46 },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'SOL sweep 58.48-58.65 then reclaim 58.72 dynamic entry',
  })

  // Starts ARMED with 0 exchange orders placed
  assert.equal(plan.status, 'ARMED')
  const snap0 = await h.paper.getAccountSnapshot('SOLUSDC')
  assert.equal(snap0.openOrders.length, 0)

  // Price is at 58.90 (above triggerPrice 58.72, but has NOT visited armZone [58.48, 58.65] yet -> must NOT fire!)
  h.setQuote('SOLUSDC', { markPrice: 58.9, lastPrice: 58.9, bidPrice: 58.89, askPrice: 58.9 })
  await h.plans.stepSinglePlanAlgo(plan.planId, Date.now(), false)
  assert.equal(h.plans.getPlan(plan.planId)!.status, 'ARMED')

  // Step 1: Price dips into armZone at 58.58 -> sets armedVisited = true, still waiting for reclaim >= 58.72
  h.setQuote('SOLUSDC', { markPrice: 58.58, lastPrice: 58.58, bidPrice: 58.57, askPrice: 58.58 })
  await h.plans.stepSinglePlanAlgo(plan.planId, Date.now(), false)
  const armed = h.plans.getPlan(plan.planId)!
  assert.equal(armed.status, 'ARMED')
  assert.equal(armed.execPolicy?.trigger?.armedVisited, true)

  // Step 2: Price reclaims 58.74 (within [58.72, 58.85]) -> fires immediately and posts GTX at bid 58.73!
  h.setQuote('SOLUSDC', { markPrice: 58.74, lastPrice: 58.74, bidPrice: 58.73, askPrice: 58.74 })
  await h.plans.stepSinglePlanAlgo(plan.planId, Date.now(), false)
  const working = h.plans.getPlan(plan.planId)!
  assert.equal(working.status, 'ENTRY_WORKING')
  assert.equal(working.entryPrice, 58.73)

  // Micro pullback fills resting GTX at 58.73 -> automatically attaches STOP_MARKET @ 58.12!
  h.setQuote('SOLUSDC', { markPrice: 58.72, lastPrice: 58.72, bidPrice: 58.71, askPrice: 58.72 })
  await h.paper.tick()
  await new Promise((r) => setTimeout(r, 25))

  const filled = h.plans.getPlan(plan.planId)!
  assert.equal(filled.status, 'PROTECTED')
  assert.equal(filled.avgEntryPrice, 58.73)
  assert.equal(filled.slCoveredQty, filled.targetQty)
  assert.ok(filled.tcaMetrics?.implementationShortfallBps != null)
})

test('Primitive 3 & 4 (Zone Ladder + SMART_GTX Close + Markout): 区间 3 档梯队逐档放大止损、BTC 最小名义自动降级、SMART_GTX 追价平仓与 Markout 同步', async (t) => {
  const h = createPaperAlgoHarness(t)

  // 1) BTCUSDC small notional (~140 USDC) requesting 3 slices automatically degrades to 1 slice >= 100 minNotional
  const btcPlan = await h.plans.openPlan({
    symbol: 'BTCUSDC',
    side: 'LONG',
    quoteUsdt: 140,
    leverage: 5,
    stopLossPrice: 46110,
    takeProfitPrice: 47600,
    entryZone: { low: 46430, high: 46590, slices: 3, skew: 'target_avg', targetAvgPrice: 46500 },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'BTC FVG zone auto-degradation check',
  })
  assert.equal(btcPlan.execPolicy?.zone?.requestedSlices, 3)
  assert.equal(btcPlan.execPolicy?.zone?.actualSlices, 1)
  await h.plans.cancelPlan({ planId: btcPlan.planId, reason: 'cleanup' })

  // 2) SOLUSDC 3-slice Zone Ladder (~180 USDC -> 3 valid slices >= 5 USDC each)
  const tStart = Date.now()
  const solPlan = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    quantity: '3.00',
    leverage: 5,
    stopLossPrice: 58.0,
    takeProfitPrice: 60.5,
    entryZone: { low: 58.4, high: 58.8, slices: 3, skew: 'deep_heavy' },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'SOL 3-rung FVG ladder test',
  })
  assert.equal(solPlan.execPolicy?.zone?.actualSlices, 3)
  const slices = solPlan.execPolicy!.zone!.slices
  assert.equal(slices.length, 3)
  assert.equal(slices[0].price, 58.8)
  assert.equal(slices[1].price, 58.6)
  assert.equal(slices[2].price, 58.4)

  // Rung 1 (58.80) & Rung 2 (58.60) fill as price dips to 58.55; Rung 3 (58.40) stays open!
  h.setQuote('SOLUSDC', { markPrice: 58.55, lastPrice: 58.55, bidPrice: 58.54, askPrice: 58.55 })
  await h.paper.tick()
  await new Promise((r) => setTimeout(r, 30))

  const partial = h.plans.getPlan(solPlan.planId)!
  assert.equal(partial.status, 'PROTECTED')
  const expectedTwoRungQty = (Number(slices[0].qty) + Number(slices[1].qty)).toFixed(2)
  assert.equal(Number(partial.filledQty).toFixed(2), expectedTwoRungQty)
  assert.equal(Number(partial.slCoveredQty).toFixed(2), expectedTwoRungQty)
  assert.ok(partial.avgEntryPrice < 58.8 && partial.avgEntryPrice > 58.6)

  // Sample +10s Markout when price bounces to 59.20
  h.setQuote('SOLUSDC', { markPrice: 59.2, lastPrice: 59.2, bidPrice: 59.19, askPrice: 59.2 })
  h.plans.onRealtimeQuoteTick('SOLUSDC', { markPrice: 59.2, lastPrice: 59.2 }, tStart + 15_000)
  await h.plans.tick(tStart + 15_000)
  const withMarkout = h.plans.getPlan(solPlan.planId)!
  assert.ok(withMarkout.tcaMetrics?.markoutsBps.s10 != null && withMarkout.tcaMetrics.markoutsBps.s10 > 70)

  // Active exit using SMART_GTX (cancels unfilled Rung 3 automatically, posts GTX at ask 59.20, then chases & falls back to market on timeout)
  const closing = await h.plans.closePlan({
    planId: solPlan.planId,
    execMode: 'SMART_GTX',
    chaseWaitSec: 1,
    maxChases: 1,
    marketFallback: true,
    reason: 'Take profit via SMART_GTX',
  })
  assert.equal(closing.targetQty, closing.filledQty) // Unfilled Rung 3 cleanly canceled
  assert.ok(closing.closeClientId !== '')

  // Price moves down slightly to 59.15 so ask 59.20 didn't fill -> step 1 chases to 59.15, step 2 marketFallback finishes!
  h.setQuote('SOLUSDC', { markPrice: 59.15, lastPrice: 59.15, bidPrice: 59.14, askPrice: 59.15 })
  await h.plans.stepSinglePlanAlgo(solPlan.planId, Date.now() + 1500, false)
  assert.equal(h.plans.getPlan(solPlan.planId)!.tcaMetrics?.closeChaseCount, 1)

  await h.plans.stepSinglePlanAlgo(solPlan.planId, Date.now() + 3500, false)
  const closed = h.plans.getPlan(solPlan.planId)!
  assert.equal(closed.status, 'CLOSED')
  assert.equal(closed.closedQty, closed.filledQty)
  assert.ok(closed.realizedPnl > 0)
})

test('Primitive 5 (VPIN Toxicity Shield) & Schema Migration: 瀑布毒性流自动暂撤避险 + 企稳自动重挂 + v3.2.14 存量库平滑升级', async (t) => {
  const h = createPaperAlgoHarness(t)
  const t0 = Date.now()

  const plan = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 58.9,
    quantity: '1.50',
    leverage: 5,
    stopLossPrice: 58.2,
    takeProfitPrice: 60.2,
    timeInForce: 'GTX',
    toxicityShield: {
      enabled: true,
      vpinThreshold: 0.7,
      maxVelocityBps5s: 30,
      proximityBps: 50,
      cooldownSec: 5,
    },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'Passive limit protected by VPIN toxicity shield',
  })
  assert.equal(plan.status, 'ENTRY_WORKING')

  // Simulate sudden toxic dump from 59.30 to 59.02 (-47 bps in 3s, within 50 bps proximity of 58.90 resting bid!)
  for (let i = 0; i < 8; i++) {
    const px = 59.3 - i * 0.04
    h.feed.micro.onBookTicker('um', 'SOLUSDC', px - 0.01, 5, px + 0.01, 90, t0 + i * 300)
    h.feed.micro.onAggTrade('um', 'SOLUSDC', px, 500, true, t0 + i * 300 + 50)
  }
  h.setQuote('SOLUSDC', { markPrice: 59.02, lastPrice: 59.02, bidPrice: 59.01, askPrice: 59.02 })
  await h.plans.stepSinglePlanAlgo(plan.planId, t0 + 2500, false)

  const pulled = h.plans.getPlan(plan.planId)!
  assert.equal(pulled.status, 'ARMED')
  assert.equal(pulled.execPolicy?.toxicityPaused, true)
  assert.equal(pulled.tcaMetrics?.toxicityPullCount, 1)
  // Confirm resting order was pulled from exchange so a flash wick to 58.85 does NOT catch the falling knife!
  h.setQuote('SOLUSDC', { markPrice: 58.85, lastPrice: 58.85, bidPrice: 58.84, askPrice: 58.85 })
  await h.paper.tick()
  assert.equal(h.plans.getPlan(plan.planId)!.filledQty, '0')

  // 10 seconds later, flow stabilizes back at 58.96 with balanced buying -> Toxicity Shield automatically RESUMES passive GTX!
  const tResume = t0 + 14_000
  h.feed.micro.onBookTicker('um', 'SOLUSDC', 58.95, 60, 58.96, 20, tResume)
  h.feed.micro.onAggTrade('um', 'SOLUSDC', 58.96, 30, false, tResume + 100)
  h.setQuote('SOLUSDC', { markPrice: 58.96, lastPrice: 58.96, bidPrice: 58.95, askPrice: 58.96 })
  await h.plans.stepSinglePlanAlgo(plan.planId, tResume + 200, false)

  const resumed = h.plans.getPlan(plan.planId)!
  assert.equal(resumed.status, 'ENTRY_WORKING')
  assert.equal(resumed.execPolicy?.toxicityPaused, false)
  const snapAfter = await h.paper.getAccountSnapshot('SOLUSDC')
  assert.equal(snapAfter.openOrders.length, 1)
  assert.equal(Number(snapAfter.openOrders[0].price), 58.9)

  // Verify warm-start SQLite schema migration from v3.2.14 (component 'plans' at version 3 without exec_policy/tca_metrics)
  const migPath = join(h.dir, 'warm-v3214.sqlite')
  const rawDb = new DatabaseSync(migPath)
  rawDb.exec(`
    CREATE TABLE crypto_schema_versions (component TEXT PRIMARY KEY, version INTEGER NOT NULL);
    INSERT INTO crypto_schema_versions VALUES ('plans', 3);
    CREATE TABLE quant_plans (
      plan_id TEXT PRIMARY KEY, env TEXT NOT NULL, account_key TEXT NOT NULL, session_id TEXT NOT NULL,
      manager_session_id TEXT NOT NULL DEFAULT '', symbol TEXT NOT NULL, side TEXT NOT NULL, leverage INTEGER NOT NULL,
      hedge_mode INTEGER NOT NULL, status TEXT NOT NULL, entry_type TEXT NOT NULL, entry_price REAL,
      target_qty TEXT NOT NULL, filled_qty TEXT NOT NULL DEFAULT '0', closed_qty TEXT NOT NULL DEFAULT '0',
      closed_quote TEXT NOT NULL DEFAULT '0', avg_entry_price REAL NOT NULL DEFAULT 0, avg_exit_price REAL NOT NULL DEFAULT 0,
      stop_loss_price REAL NOT NULL, take_profit_price REAL, entry_client_id TEXT UNIQUE NOT NULL,
      entry_order_id TEXT NOT NULL DEFAULT '', entry_base_filled_qty TEXT NOT NULL DEFAULT '0',
      entry_base_open_qty TEXT NOT NULL DEFAULT '0', entry_base_avg_price REAL NOT NULL DEFAULT 0,
      entry_order_exec_qty TEXT NOT NULL DEFAULT '0', entry_order_avg_price REAL NOT NULL DEFAULT 0,
      entry_order_fee_usdt REAL NOT NULL DEFAULT 0, sl_client_id TEXT NOT NULL DEFAULT '', sl_order_id TEXT NOT NULL DEFAULT '',
      sl_covered_qty TEXT NOT NULL DEFAULT '0', tp_client_id TEXT NOT NULL DEFAULT '', tp_order_id TEXT NOT NULL DEFAULT '',
      tp_covered_qty TEXT NOT NULL DEFAULT '0', close_client_id TEXT NOT NULL DEFAULT '', close_order_id TEXT NOT NULL DEFAULT '',
      close_filled_qty TEXT NOT NULL DEFAULT '0', close_base_closed_qty TEXT NOT NULL DEFAULT '0',
      close_base_avg_exit_price REAL NOT NULL DEFAULT 0, close_fee_usdt REAL NOT NULL DEFAULT 0,
      pending_cancel_orders TEXT NOT NULL DEFAULT '[]', reconcile_misses INTEGER NOT NULL DEFAULT 0,
      unfilled_timeout_sec INTEGER NOT NULL DEFAULT 1800, expires_at INTEGER, wake_on_fill INTEGER NOT NULL DEFAULT 1,
      strategy_id TEXT NOT NULL, strategy_version TEXT NOT NULL, strategy_hash TEXT NOT NULL, memory_hash TEXT NOT NULL,
      model_id TEXT NOT NULL, thesis TEXT NOT NULL, market_snapshot TEXT NOT NULL, realized_pnl REAL NOT NULL DEFAULT 0,
      fee_usdt REAL NOT NULL DEFAULT 0, mfe_usdt REAL NOT NULL DEFAULT 0, mae_usdt REAL NOT NULL DEFAULT 0,
      close_reason TEXT NOT NULL DEFAULT '', closed_day TEXT NOT NULL DEFAULT '', closed_at INTEGER,
      last_error TEXT NOT NULL DEFAULT '', last_protected_at INTEGER NOT NULL DEFAULT 0,
      last_exposure_add_at INTEGER NOT NULL DEFAULT 0, risk_decision_deadline_at INTEGER NOT NULL DEFAULT 0,
      risk_breach_reason TEXT NOT NULL DEFAULT '', cost_verify_pending INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE quant_plan_orders (
      account_key TEXT NOT NULL, client_order_id TEXT NOT NULL, order_id TEXT NOT NULL DEFAULT '',
      plan_id TEXT NOT NULL, symbol TEXT NOT NULL, role TEXT NOT NULL, side TEXT NOT NULL,
      orig_qty TEXT NOT NULL DEFAULT '0', exec_qty TEXT NOT NULL DEFAULT '0', cum_quote TEXT NOT NULL DEFAULT '0',
      fee_usdt REAL NOT NULL DEFAULT 0, fee_exact TEXT NOT NULL DEFAULT '0', netted_qty TEXT NOT NULL DEFAULT '0',
      price_verified INTEGER NOT NULL DEFAULT 1, entry_anchor_price REAL NOT NULL DEFAULT 0,
      credited_qty TEXT NOT NULL DEFAULT '0', credited_pnl REAL NOT NULL DEFAULT 0,
      explicit_pnl_sum REAL NOT NULL DEFAULT 0, explicit_pnl_qty TEXT NOT NULL DEFAULT '0',
      fill_quote_sum TEXT NOT NULL DEFAULT '0', fill_quote_qty TEXT NOT NULL DEFAULT '0',
      status TEXT NOT NULL DEFAULT 'NEW', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY (account_key, client_order_id)
    );
    CREATE TABLE quant_experiments (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, strategy_id TEXT NOT NULL, base_version TEXT NOT NULL,
      candidate_version TEXT NOT NULL, strategy_hash TEXT NOT NULL DEFAULT '', memory_hash TEXT NOT NULL DEFAULT '',
      hypothesis TEXT NOT NULL, in_sample_metrics TEXT NOT NULL, out_of_sample_metrics TEXT NOT NULL,
      paper_metrics TEXT NOT NULL, verdict TEXT NOT NULL, notes TEXT NOT NULL, model_id TEXT NOT NULL, ts INTEGER NOT NULL
    );
  `)
  rawDb.close()

  const warmStore = new Store(migPath)
  try {
    const warmRisk = new RiskGuard(warmStore)
    const warmMirror = new WorkspaceMirror(warmStore, () => h.dir)
    const warmPlans = new TradePlanManager(warmStore, warmRisk, warmMirror, () => h.paper)
    assert.equal(warmPlans.listPlans().length, 0)
    const verRow = warmStore.db
      .prepare("SELECT version FROM crypto_schema_versions WHERE component='plans'")
      .get() as { version?: number }
    assert.equal(verRow?.version, 4)
  } finally {
    warmStore.close()
  }
  assert.ok(existsSync(migPath))
})

test('[P0 Regression] ZONE_LADDER 仅第 1 档成交后触发 TAKE_PROFIT / 紧急平仓：剩余第 2、3 档挂单 100% 自动撤净零孤儿裸单', async (t) => {
  const h = createPaperAlgoHarness(t)

  // 1) Case A: Rung 1 fills, then TAKE_PROFIT triggers -> Rungs 2 & 3 MUST be canceled on exchange!
  const planTp = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    quantity: '3.00',
    leverage: 5,
    stopLossPrice: 57.5,
    takeProfitPrice: 60.0,
    entryZone: { low: 58.2, high: 59.0, slices: 3, skew: 'equal' },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'Zone ladder partial fill then TP settlement test',
  })

  // Dip to 58.95 -> only Rung 1 (59.00) fills; Rung 2 (58.60) & Rung 3 (58.20) remain resting!
  h.setQuote('SOLUSDC', { markPrice: 58.95, lastPrice: 58.95, bidPrice: 58.94, askPrice: 58.95 })
  await h.paper.tick()
  await new Promise((r) => setTimeout(r, 25))
  assert.equal(h.plans.getPlan(planTp.planId)!.status, 'PROTECTED')
  const snapBeforeTp = await h.paper.getAccountSnapshot('SOLUSDC')
  assert.equal(snapBeforeTp.openOrders.length, 2)

  // Rally to 60.05 -> TAKE_PROFIT triggers and settles Rung 1!
  h.setQuote('SOLUSDC', { markPrice: 60.05, lastPrice: 60.05, bidPrice: 60.04, askPrice: 60.05 })
  await h.paper.tick()
  await new Promise((r) => setTimeout(r, 35))

  const afterTp = h.plans.getPlan(planTp.planId)!
  assert.equal(afterTp.status, 'CLOSED')
  assert.equal(afterTp.closeReason, 'TAKE_PROFIT_FILLED')
  const snapAfterTp = await h.paper.getAccountSnapshot('SOLUSDC')
  assert.equal(snapAfterTp.openOrders.length, 0, 'Remaining ladder slices 2 & 3 must be 100% canceled after TP!')
  assert.equal(snapAfterTp.positions.length, 0)

  // Verify Maker (entry slice) vs Taker (TAKE_PROFIT_MARKET) fill quantities recorded in TCA
  assert.equal(afterTp.tcaMetrics?.makerFillQty, 1)
  assert.equal(afterTp.tcaMetrics?.takerFillQty, 1)

  // 2) Case B: Rung 1 fills, then SL attachment failure triggers retryEmergencyClose -> Rungs 2 & 3 MUST be canceled!
  h.setQuote('SOLUSDC', { markPrice: 59.1, lastPrice: 59.1, bidPrice: 59.09, askPrice: 59.1 })
  const planEmg = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    quantity: '3.00',
    leverage: 5,
    stopLossPrice: 57.5,
    takeProfitPrice: 60.2,
    entryZone: { low: 58.2, high: 59.0, slices: 3, skew: 'equal' },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'Zone ladder emergency close orphan slice regression',
  })
  const origPlaceProt = h.paper.placeProtectionOrder.bind(h.paper)
  h.paper.placeProtectionOrder = async () => {
    throw new ExchangeError('-2021', 'Order would immediately trigger.', true)
  }
  try {
    h.setQuote('SOLUSDC', { markPrice: 58.95, lastPrice: 58.95, bidPrice: 58.94, askPrice: 58.95 })
    await h.paper.tick()
    await new Promise((r) => setTimeout(r, 40))
  } finally {
    h.paper.placeProtectionOrder = origPlaceProt
  }
  const afterEmg = h.plans.getPlan(planEmg.planId)!
  assert.equal(afterEmg.status, 'CLOSED')
  const snapAfterEmg = await h.paper.getAccountSnapshot('SOLUSDC')
  assert.equal(snapAfterEmg.openOrders.length, 0, 'Emergency close must cancel all remaining Zone Ladder slices!')
})

test('[P1 Regression] add(execMode="SMART_GTX", worstPrice=...) 完整追单闭环、-5022 自愈与 definite 拒单回滚', async (t) => {
  const h = createPaperAlgoHarness(t)
  h.setQuote('SOLUSDC', { markPrice: 59.0, lastPrice: 59.0, bidPrice: 58.99, askPrice: 59.0 })

  const plan = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '1.00',
    leverage: 5,
    stopLossPrice: 58.0,
    takeProfitPrice: 61.0,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'Initial position before SMART_GTX add',
  })
  assert.equal(plan.status, 'PROTECTED')

  // Add using execMode="SMART_GTX" and worstPrice ONLY (no entryPrice!) -> posts passive GTX @ bid 58.99 (NOT crossing 59.15 as Taker!)
  const added = await h.plans.addPlan({
    planId: plan.planId,
    execMode: 'SMART_GTX',
    worstPrice: 59.15,
    quantity: '1.00',
    chaseWaitSec: 1,
    maxChases: 3,
    thesis: 'Scale-in via SMART_GTX',
  })
  assert.equal(added.entryPrice, 58.99)
  assert.equal(added.execPolicy?.smartEntry?.active, true)
  assert.equal(added.execPolicy?.smartEntry?.worstPrice, 59.15)
  const snapOpen = await h.paper.getAccountSnapshot('SOLUSDC')
  assert.equal(snapOpen.openOrders.length, 1)
  assert.equal(Number(snapOpen.openOrders[0].price), 58.99)
  assert.equal(added.filledQty, '1') // Did NOT cross immediately!

  // Market drifts up to 59.06/59.07 -> chase step re-pegs ADD order passively to 59.06 with role='ADD'
  h.setQuote('SOLUSDC', { markPrice: 59.07, lastPrice: 59.07, bidPrice: 59.06, askPrice: 59.07 })
  await h.plans.stepSinglePlanAlgo(plan.planId, Date.now() + 2000, false)
  const chased = h.plans.getPlan(plan.planId)!
  assert.equal(chased.entryPrice, 59.06)
  const addOrdRow = h.store.db
    .prepare('SELECT role FROM quant_plan_orders WHERE account_key=? AND client_order_id=?')
    .get(chased.accountKey, chased.entryClientId) as { role?: string }
  assert.equal(addOrdRow?.role, 'ADD')

  // Dip to 59.04 fills the chased GTX add -> total position 2.00, SL resized to 2.00, smartEntry deactivated!
  h.setQuote('SOLUSDC', { markPrice: 59.04, lastPrice: 59.04, bidPrice: 59.03, askPrice: 59.04 })
  await h.paper.tick()
  await new Promise((r) => setTimeout(r, 25))
  const afterAddFill = h.plans.getPlan(plan.planId)!
  assert.equal(afterAddFill.filledQty, '2')
  assert.equal(afterAddFill.slCoveredQty, '2')
  assert.equal(afterAddFill.execPolicy?.smartEntry?.active, false)

  // Verify definite rejection on another SMART_GTX add cleanly resets smartEntry.active = false
  const origPlaceEntry = h.paper.placeEntryOrder.bind(h.paper)
  h.paper.placeEntryOrder = async () => {
    throw new ExchangeError('-2019', 'Margin is insufficient.', true)
  }
  try {
    await assert.rejects(
      () =>
        h.plans.addPlan({
          planId: plan.planId,
          execMode: 'SMART_GTX',
          worstPrice: 59.2,
          quantity: '0.50',
        }),
      /Margin is insufficient/,
    )
  } finally {
    h.paper.placeEntryOrder = origPlaceEntry
  }
  assert.equal(h.plans.getPlan(plan.planId)!.execPolicy?.smartEntry?.active, false)
  assert.equal(h.plans.getPlan(plan.planId)!.targetQty, '2')
})

test('[P1 Regression] TRIGGER_BAND 跳空越过 worstPrice 时立即中止撤单（拒绝挂静置接刀单）+ close(SMART_GTX) worstPrice 方向护栏', async (t) => {
  const h = createPaperAlgoHarness(t)
  h.setQuote('SOLUSDC', { markPrice: 58.6, lastPrice: 58.6, bidPrice: 58.59, askPrice: 58.6 })

  // 1) BREAKOUT LONG triggerPrice=58.80, worstPrice=58.90; market gaps straight to 59.25 (> 58.90) -> must ABORT!
  const trigPlan = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    quantity: '1.00',
    leverage: 5,
    stopLossPrice: 58.1,
    takeProfitPrice: 60.5,
    trigger: {
      mode: 'BREAKOUT',
      triggerPrice: 58.8,
      priceSource: 'last',
    },
    entryBand: {
      worstPrice: 58.9,
      execMode: 'SMART_GTX',
    },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'Breakout with strict worstPrice odds cap',
  })
  assert.equal(trigPlan.status, 'ARMED')

  h.setQuote('SOLUSDC', { markPrice: 59.25, lastPrice: 59.25, bidPrice: 59.24, askPrice: 59.25 })
  await h.plans.stepSinglePlanAlgo(trigPlan.planId, Date.now() + 1000, false)

  const gapCanceled = h.plans.getPlan(trigPlan.planId)!
  assert.equal(gapCanceled.status, 'CANCELED')
  assert.equal(gapCanceled.closeReason, 'TRIGGER_GAP_EXCEEDED_WORST_PRICE')
  const snapAfterGap = await h.paper.getAccountSnapshot('SOLUSDC')
  assert.equal(snapAfterGap.openOrders.length, 0, 'Must NOT leave a resting limit order at 58.90!')
  assert.ok(h.notices.some((n) => n.detail?.event === 'PLAN_TRIGGER_GAP_ABORTED'))

  // 2) close(execMode="SMART_GTX", worstPrice=...) directional check:
  // Open LONG at ~59.25; passing worstPrice=60.50 (> markPrice 59.25) must be REJECTED immediately!
  const livePos = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '1.00',
    leverage: 5,
    stopLossPrice: 58.2,
    takeProfitPrice: 61.0,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'Close worstPrice directional validation test',
  })
  await assert.rejects(
    () =>
      h.plans.closePlan({
        planId: livePos.planId,
        execMode: 'SMART_GTX',
        worstPrice: 60.5, // Wrong side of markPrice 59.25 for LONG close!
      }),
    /防守底线价，必须低于当前标记价/,
  )
  // Valid defensive floor (< 59.25) succeeds and rests passively at ask 59.25 without dumping at market!
  const validClose = await h.plans.closePlan({
    planId: livePos.planId,
    execMode: 'SMART_GTX',
    worstPrice: 59.0,
  })
  assert.equal(validClose.status, 'PROTECTED')
  assert.ok(validClose.closeClientId !== '')
})

test('[P1 & P2 Regression] toxicityShield RESUME 遇 -5022 保持 pausedSlices 重试、遇 definite 拒单干净终结、ZONE_LADDER front_heavy 按 riskUsdt 算量及 Markout 无重叠窗口', async (t) => {
  const h = createPaperAlgoHarness(t)
  const t0 = Date.now()

  // 1) ZONE_LADDER with skew="front_heavy" and riskUsdt EQUAL to maxRiskPerTradeUsdt (5.0 USDT, notional ~210 < 500 cap) -> must NOT trigger false RiskGuard rejection!
  h.risk.updateFromPanel({ maxRiskPerTradeUsdt: 5 }, { connected: false })
  const ladderRiskPlan = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'SHORT',
    riskUsdt: 5.0, // Exact maxRiskPerTradeUsdt cap! Midpoint sizing would have exceeded 5.0 USDT and failed!
    leverage: 5,
    stopLossPrice: 61.0,
    takeProfitPrice: 56.0,
    entryZone: { low: 59.2, high: 60.4, slices: 3, skew: 'front_heavy' },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'Front-heavy ladder exact riskUsdt pre-sizing',
  })
  assert.equal(ladderRiskPlan.status, 'ENTRY_WORKING')
  assert.ok(Number(ladderRiskPlan.marketSnapshot.plannedLossUsdt) <= 5.0)
  await h.plans.cancelPlan({ planId: ladderRiskPlan.planId, reason: 'cleanup' })
  h.risk.updateFromPanel({ maxRiskPerTradeUsdt: 35 }, { connected: false })

  // 2) ToxicityShield RESUME hitting -5022 keeps pausedSlices & ARMED, then succeeds on next tick!
  h.setQuote('SOLUSDC', { markPrice: 59.1, lastPrice: 59.1, bidPrice: 59.09, askPrice: 59.1 })
  const toxPlan = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 58.9,
    quantity: '1.00',
    leverage: 5,
    stopLossPrice: 58.0,
    takeProfitPrice: 60.5,
    timeInForce: 'GTX',
    toxicityShield: { enabled: true, vpinThreshold: 0.7, maxVelocityBps5s: 25, proximityBps: 50, cooldownSec: 4 },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'Toxicity resume -5022 resilience test',
  })

  for (let i = 0; i < 8; i++) {
    const px = 59.3 - i * 0.04
    h.feed.micro.onBookTicker('um', 'SOLUSDC', px - 0.01, 5, px + 0.01, 90, t0 + i * 250)
    h.feed.micro.onAggTrade('um', 'SOLUSDC', px, 500, true, t0 + i * 250 + 50, `tox_${i}`)
  }
  h.setQuote('SOLUSDC', { markPrice: 59.02, lastPrice: 59.02, bidPrice: 59.01, askPrice: 59.02 })
  await h.plans.stepSinglePlanAlgo(toxPlan.planId, t0 + 2200, false)
  assert.equal(h.plans.getPlan(toxPlan.planId)!.execPolicy?.toxicityPaused, true)

  // First RESUME attempt hits transient -5022 Post-Only rejection -> must stay ARMED with pausedSlices preserved!
  const origPlace = h.paper.placeEntryOrder.bind(h.paper)
  let failOnce = true
  h.paper.placeEntryOrder = async (req) => {
    if (failOnce) {
      failOnce = false
      throw new ExchangeError('-5022', 'Post Only rejected', true)
    }
    return origPlace(req)
  }
  try {
    const tRes1 = t0 + 10_000
    h.feed.micro.onBookTicker('um', 'SOLUSDC', 58.95, 60, 58.96, 20, tRes1)
    h.feed.micro.onAggTrade('um', 'SOLUSDC', 58.96, 30, false, tRes1 + 50, 'res_1')
    h.setQuote('SOLUSDC', { markPrice: 58.96, lastPrice: 58.96, bidPrice: 58.95, askPrice: 58.96 })
    await h.plans.stepSinglePlanAlgo(toxPlan.planId, tRes1 + 100, false)

    const after5022 = h.plans.getPlan(toxPlan.planId)!
    assert.equal(after5022.status, 'ARMED')
    assert.equal(after5022.execPolicy?.toxicityPaused, true)
    assert.equal(after5022.execPolicy?.pausedSlices?.length, 1)

    // 1.2s later, retry succeeds -> cleanly transitions to ENTRY_WORKING with 1 live order!
    h.feed.micro.onBookTicker('um', 'SOLUSDC', 58.95, 60, 58.96, 20, tRes1 + 1200)
    await h.plans.stepSinglePlanAlgo(toxPlan.planId, tRes1 + 1300, false)
    const afterRetry = h.plans.getPlan(toxPlan.planId)!
    assert.equal(afterRetry.status, 'ENTRY_WORKING')
    assert.equal(afterRetry.execPolicy?.toxicityPaused, false)
    assert.equal((await h.paper.getAccountSnapshot('SOLUSDC')).openOrders.length, 1)
  } finally {
    h.paper.placeEntryOrder = origPlace
  }

  // 3) Verify Markout non-overlapping window: first tick arriving at +65s populates m1 ONLY and leaves s10 undefined!
  const mockTca = createInitialTcaMetrics({
    execMode: 'LIMIT',
    now: 1_000_000,
    quote: h.quotes.get('SOLUSDC')!,
    targetEntryPrice: 59.0,
    worstAllowedPrice: 59.0,
    slicesRequested: 1,
    slicesPlaced: 1,
  })
  mockTca.firstFillAt = 1_000_000
  samplePostFillMarkouts(mockTca, 'LONG', 59.0, 59.3, 1_000_000 + 65_000)
  assert.equal(mockTca.markoutsBps.s10, undefined)
  assert.ok(mockTca.markoutsBps.m1 != null && mockTca.markoutsBps.m1 > 50)
})

test('[Edge Regression] toxicityShield RESUME 遇网络超时绑定新单号自动对账恢复（绝不误读旧 CANCELED 单）+ 普通 LIMIT GTC 同步穿盘回执记入 takerFillQty', async (t) => {
  const h = createPaperAlgoHarness(t)
  const t0 = Date.now()

  // 1) Ordinary LIMIT GTC crossing spread synchronously on placement, even when REST ack lacks `isMaker` field -> 100% takerFillQty!
  const origPlace = h.paper.placeEntryOrder.bind(h.paper)
  h.paper.placeEntryOrder = async (req) => {
    const ord = await origPlace(req)
    // Simulate raw Binance REST POST /fapi/v1/order synchronous response which omits `isMaker`
    const stripped = { ...ord }
    delete stripped.isMaker
    return stripped
  }
  let gtcCrossPlanId = ''
  try {
    h.setQuote('SOLUSDC', { markPrice: 59.1, lastPrice: 59.1, bidPrice: 59.09, askPrice: 59.1 })
    const gtcCross = await h.plans.openPlan({
      symbol: 'SOLUSDC',
      side: 'LONG',
      entryType: 'LIMIT',
      timeInForce: 'GTC',
      entryPrice: 59.25, // Crosses ask 59.10 immediately on placement!
      quantity: '1.00',
      leverage: 5,
      stopLossPrice: 58.1,
      takeProfitPrice: 60.8,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v11',
      thesis: 'Aggressive crossing LIMIT GTC taker attribution test',
    })
    gtcCrossPlanId = gtcCross.planId
    const filledGtc = h.plans.getPlan(gtcCrossPlanId)!
    assert.equal(filledGtc.status, 'PROTECTED')
    assert.equal(filledGtc.tcaMetrics?.takerFillQty, 1)
    assert.equal(filledGtc.tcaMetrics?.makerFillQty, 0)
  } finally {
    h.paper.placeEntryOrder = origPlace
  }
  await h.plans.closePlan({ planId: gtcCrossPlanId, execMode: 'MARKET' })

  // 2) toxicityShield RESUME hits ambiguous network timeout AFTER order actually landed on exchange:
  //    cur.entryClientId MUST update to the new cid so reconcileSinglePlan recovers ENTRY_WORKING instead of reading old CANCELED order!
  h.setQuote('SOLUSDC', { markPrice: 59.1, lastPrice: 59.1, bidPrice: 59.09, askPrice: 59.1 })
  const toxTimeoutPlan = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 58.9,
    quantity: '1.00',
    leverage: 5,
    stopLossPrice: 58.0,
    takeProfitPrice: 60.5,
    timeInForce: 'GTX',
    toxicityShield: { enabled: true, vpinThreshold: 0.7, maxVelocityBps5s: 25, proximityBps: 50, cooldownSec: 4 },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'Toxicity resume network timeout reconciliation test',
  })
  const oldCidBeforePull = toxTimeoutPlan.entryClientId

  for (let i = 0; i < 8; i++) {
    const px = 59.3 - i * 0.04
    h.feed.micro.onBookTicker('um', 'SOLUSDC', px - 0.01, 5, px + 0.01, 90, t0 + i * 250)
    h.feed.micro.onAggTrade('um', 'SOLUSDC', px, 500, true, t0 + i * 250 + 50, `edge_tox_${i}`)
  }
  h.setQuote('SOLUSDC', { markPrice: 59.02, lastPrice: 59.02, bidPrice: 59.01, askPrice: 59.02 })
  await h.plans.stepSinglePlanAlgo(toxTimeoutPlan.planId, t0 + 2200, false)
  assert.equal(h.plans.getPlan(toxTimeoutPlan.planId)!.execPolicy?.toxicityPaused, true)

  // On RESUME, exchange executes placeEntryOrder (order rests as NEW on exchange), then HTTP response times out!
  let timedOutNewCid = ''
  h.paper.placeEntryOrder = async (req) => {
    const landed = await origPlace(req)
    timedOutNewCid = landed.clientOrderId
    throw new Error('ETIMEDOUT: socket hang up after order landed')
  }
  try {
    const tRes = t0 + 10_000
    h.feed.micro.onBookTicker('um', 'SOLUSDC', 58.95, 60, 58.96, 20, tRes)
    h.feed.micro.onAggTrade('um', 'SOLUSDC', 58.96, 30, false, tRes + 50, 'edge_res_1')
    h.setQuote('SOLUSDC', { markPrice: 58.96, lastPrice: 58.96, bidPrice: 58.95, askPrice: 58.96 })
    await h.plans.stepSinglePlanAlgo(toxTimeoutPlan.planId, tRes + 100, false)
  } finally {
    h.paper.placeEntryOrder = origPlace
  }

  const recovered = h.plans.getPlan(toxTimeoutPlan.planId)!
  assert.notEqual(recovered.entryClientId, oldCidBeforePull)
  assert.equal(recovered.entryClientId, timedOutNewCid)
  assert.equal(recovered.status, 'ENTRY_WORKING', 'Must reconcile the landed new order back to ENTRY_WORKING instead of ENTRY_CANCELED!')
})

test('[v3.3.2 Symmetry] SWEEP_RECLAIM 必扫边界防误触双向单测：做空 46620→46611 未扫 46655.6 不误触、做多 58.70→58.73 未扫 58.65 不误触', async (t) => {
  const h = createPaperAlgoHarness(t)

  // 1) SHORT SWEEP_RECLAIM: must sweep >= 46655.6 (armZone=[46655.6, 46714.5]) then reclaim <= 46612
  h.setQuote('BTCUSDC', { markPrice: 46550, lastPrice: 46550, bidPrice: 46549.9, askPrice: 46550.0 })
  const shortPlan = await h.plans.openPlan({
    symbol: 'BTCUSDC',
    side: 'SHORT',
    leverage: 5,
    riskUsdt: 2.5,
    stopLossPrice: 46850,
    takeProfitPrice: 46100,
    trigger: {
      mode: 'SWEEP_RECLAIM',
      armZone: [46655.6, 46714.5],
      triggerPrice: 46612,
      priceSource: 'last',
    },
    entryBand: {
      worstPrice: 46580,
      execMode: 'SMART_GTX',
    },
    cancelIf: { markBelow: 46117 },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'BTC short sweep 46655.6 reclaim 46612 counterexample guard',
  })
  assert.equal(shortPlan.status, 'ARMED')

  // Counterexample: BTC rises into resistance lower half 46620 (< 46655.6) then drops to 46611 (<= 46612) -> MUST STAY ARMED!
  h.setQuote('BTCUSDC', { markPrice: 46620, lastPrice: 46620, bidPrice: 46619.9, askPrice: 46620.0 })
  await h.plans.stepSinglePlanAlgo(shortPlan.planId, Date.now(), false)
  assert.equal(h.plans.getPlan(shortPlan.planId)!.execPolicy?.trigger?.armedVisited, false)

  h.setQuote('BTCUSDC', { markPrice: 46611, lastPrice: 46611, bidPrice: 46610.9, askPrice: 46611.0 })
  await h.plans.stepSinglePlanAlgo(shortPlan.planId, Date.now() + 500, false)
  assert.equal(h.plans.getPlan(shortPlan.planId)!.status, 'ARMED', '46620 -> 46611 without sweeping 46655.6 MUST NOT fire short!')

  // Actual sweep of 46660 (>= 46655.6) arms, and subsequent reclaim to 46610 (<= 46612) fires ENTRY_WORKING!
  h.setQuote('BTCUSDC', { markPrice: 46660, lastPrice: 46660, bidPrice: 46659.9, askPrice: 46660.0 })
  await h.plans.stepSinglePlanAlgo(shortPlan.planId, Date.now() + 1_000, false)
  assert.equal(h.plans.getPlan(shortPlan.planId)!.execPolicy?.trigger?.armedVisited, true)
  assert.equal(h.plans.getPlan(shortPlan.planId)!.status, 'ARMED')

  h.setQuote('BTCUSDC', { markPrice: 46610, lastPrice: 46610, bidPrice: 46609.9, askPrice: 46610.0 })
  await h.plans.stepSinglePlanAlgo(shortPlan.planId, Date.now() + 1_500, false)
  assert.equal(h.plans.getPlan(shortPlan.planId)!.status, 'ENTRY_WORKING')

  // 2) LONG SWEEP_RECLAIM symmetry: must sweep <= 58.65 (armZone=[58.48, 58.65]) then reclaim >= 58.72
  h.setQuote('SOLUSDC', { markPrice: 58.9, lastPrice: 58.9, bidPrice: 58.89, askPrice: 58.9 })
  const longPlan = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    leverage: 5,
    riskUsdt: 1.2,
    stopLossPrice: 58.12,
    takeProfitPrice: 60.6,
    trigger: {
      mode: 'SWEEP_RECLAIM',
      armZone: [58.48, 58.65],
      triggerPrice: 58.72,
      priceSource: 'last',
    },
    entryBand: {
      worstPrice: 58.8,
      execMode: 'SMART_GTX',
    },
    cancelIf: { markAbove: 60.45 },
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v11',
    thesis: 'SOL long sweep 58.65 reclaim 58.72 symmetry guard',
  })
  assert.equal(longPlan.status, 'ARMED')

  // Counterexample: SOL dips only to 58.70 (> 58.65) then bounces to 58.73 (>= 58.72) -> MUST STAY ARMED!
  h.setQuote('SOLUSDC', { markPrice: 58.7, lastPrice: 58.7, bidPrice: 58.69, askPrice: 58.7 })
  await h.plans.stepSinglePlanAlgo(longPlan.planId, Date.now() + 2_000, false)
  assert.equal(h.plans.getPlan(longPlan.planId)!.execPolicy?.trigger?.armedVisited, false)

  h.setQuote('SOLUSDC', { markPrice: 58.73, lastPrice: 58.73, bidPrice: 58.72, askPrice: 58.73 })
  await h.plans.stepSinglePlanAlgo(longPlan.planId, Date.now() + 2_500, false)
  assert.equal(h.plans.getPlan(longPlan.planId)!.status, 'ARMED', '58.70 -> 58.73 without sweeping <= 58.65 MUST NOT fire long!')

  // Actual sweep to 58.60 (<= 58.65) arms, and reclaim to 58.73 (>= 58.72) fires ENTRY_WORKING!
  h.setQuote('SOLUSDC', { markPrice: 58.6, lastPrice: 58.6, bidPrice: 58.59, askPrice: 58.6 })
  await h.plans.stepSinglePlanAlgo(longPlan.planId, Date.now() + 3_000, false)
  assert.equal(h.plans.getPlan(longPlan.planId)!.execPolicy?.trigger?.armedVisited, true)

  h.setQuote('SOLUSDC', { markPrice: 58.73, lastPrice: 58.73, bidPrice: 58.72, askPrice: 58.73 })
  await h.plans.stepSinglePlanAlgo(longPlan.planId, Date.now() + 3_500, false)
  assert.equal(h.plans.getPlan(longPlan.planId)!.status, 'ENTRY_WORKING')
})
