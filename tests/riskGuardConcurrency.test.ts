import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { RiskGuard } from '../src/host/riskGuard'
import { PaperUmGateway } from '../src/host/paperUm'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'

function setupPaperRiskEnv(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-risk-conc-'))
  const store = new Store(join(dir, 'risk.sqlite'))
  const feeds = new Feeds(store)
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  let mark = 3000
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
    symbol,
    markPrice: mark,
    bidPrice: mark - 0.5,
    askPrice: mark + 0.5,
    lastPrice: mark,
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
      symbolWhitelist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'ADAUSDT'],
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 25,
      maxSymbolExposureUsdt: 400,
      maxTotalExposureUsdt: 700,
      maxDailyLossUsdt: 60,
      cooldownMs: 0, // disable cooldown to test pure concurrency exposure serialization!
      workspacePath: dir,
    },
    { connected: false },
  )
  const mirror = new WorkspaceMirror(store, () => dir)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  paper.onOrderEvent = (ev) => {
    void plans.handleOrderEvent(ev)
  }
  return { store, risk, paper, plans, setMark: (px: number) => (mark = px) }
}

test('[P0-5a] 多策略并发开仓（含未成交挂单风险占用）通过互斥锁串行核算，绝不突破账户总敞口上限', async (t) => {
  const { plans } = setupPaperRiskEnv(t)

  // Launch 5 concurrent LIMIT entry orders across different symbols, each ~300 USDT notional (0.1 * 2990 = 299 USDT).
  // Total exposure cap is 700 USDT -> at most 2 orders (598 USDT) can pass; the other 3 MUST be blocked!
  const symbols = ['ETHUSDT', 'BTCUSDT', 'SOLUSDT', 'BNBUSDT', 'ADAUSDT']
  const tasks = symbols.map((symbol) =>
    plans.openPlan({
      symbol,
      side: 'LONG',
      entryType: 'LIMIT',
      entryPrice: 2990,
      quantity: '0.1',
      stopLossPrice: 2940, // risk = 50 * 0.1 = 5 USDT <= 25 USDT
      strategyId: 'multi-strat-' + symbol,
      thesis: 'concurrent cap test',
    }),
  )

  const results = await Promise.allSettled(tasks)
  const fulfilled = results.filter((r) => r.status === 'fulfilled')
  const rejected = results.filter((r) => r.status === 'rejected')

  assert.equal(fulfilled.length, 2, 'Exactly 2 orders (598 USDT <= 700 USDT) may pass concurrent gate')
  assert.equal(rejected.length, 3, 'Remaining 3 concurrent orders must be rejected by total exposure limit')
  for (const r of rejected) {
    assert.match(String((r as PromiseRejectedResult).reason), /总名义敞口/)
  }

  const decisions = plans.listDecisions()
  assert.equal(decisions.filter((d) => d.decision === 'risk_rejected').length, 3)
})

test('[P0-5b & 5c] 最终换算后单笔止损风险超限拦截；持仓期间严禁撤唯一止损单，熔断期仅允许收紧止损', async (t) => {
  const { risk, plans, setMark } = setupPaperRiskEnv(t)

  // Notional is only 300 USDT (within 400 cap), but SL distance is 350 -> 0.1 * 350 = 35 USDT > 25 USDT maxRiskPerTradeUsdt!
  await assert.rejects(
    plans.openPlan({
      symbol: 'ETHUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quoteUsdt: 300,
      stopLossPrice: 2650,
      strategyId: 'um-trend-pullback',
      thesis: 'wide stop check',
    }),
    /单笔计划止损亏损/,
  )

  // Valid market open: 0.1 ETH @ ~3000.5, SL @ 2900 (~10 USDT risk)
  const plan = await plans.openPlan({
    symbol: 'ETHUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.1',
    stopLossPrice: 2900,
    strategyId: 'um-trend-pullback',
    thesis: 'active protection lock check',
  })
  assert.equal(plan.status, 'PROTECTED')
  assert.ok(plan.slClientId)

  // Cannot cancel a filled protected plan or its stop-loss order!
  await assert.rejects(plans.cancelPlan({ planId: plan.planId }), /保护中|不可撤销/)
  await assert.rejects(
    plans.cancelPlan({ planId: plan.planId, clientOrderId: plan.slClientId }),
    /严禁单方面撤销持仓中的止损保护单/,
  )

  // Pause (circuit-break) AI trading: widening SL (2900 -> 2850) must be blocked, tightening SL (2900 -> 2950) must succeed!
  setMark(3020)
  risk.updateFromPanel({ paused: true }, { connected: false })
  await assert.rejects(
    plans.modifyProtection({ planId: plan.planId, stopLossPrice: 2850 }),
    /仅允许上移收紧/,
  )
  const tightened = await plans.modifyProtection({ planId: plan.planId, stopLossPrice: 2950 })
  assert.equal(tightened.stopLossPrice, 2950)

  // Closing position is still permitted even while paused!
  const closed = await plans.closePlan({ planId: plan.planId })
  assert.equal(closed.status, 'CLOSED')
})
