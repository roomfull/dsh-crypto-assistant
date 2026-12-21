import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Assistant } from '../src/host/assistant'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { RiskGuard } from '../src/host/riskGuard'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { PaperUmGateway } from '../src/host/paperUm'
import { TradePlanManager } from '../src/host/tradePlan'
import { HookEngine } from '../src/host/hooks'
import {
  buildFollowupPlanSubagentPrompt,
  buildInitialPlanSubagentPrompt,
  isTerminalSettlementItems,
  makeSubagentName,
  shouldRouteOutboxToLead,
} from '../src/host/planSubagent'

function seedStrategyWorkspace(wsDir: string) {
  mkdirSync(join(wsDir, 'strategies', 'um-discretionary-short'), { recursive: true })
  writeFileSync(join(wsDir, 'strategies', 'um-discretionary-short', 'v8.md'), '# Frozen V8 Strategy\n')
  writeFileSync(join(wsDir, 'MEMORY.md'), '# Long-term Memory\n')
}

function mockFourCoinPaperQuotes(t: test.TestContext, app: Assistant, quotes: Record<string, number>) {
  t.mock.method(app.paperUm, 'getMarketQuote', async (symbol: string) => {
    const px = quotes[symbol] ?? 100
    return {
      symbol,
      lastPrice: px,
      markPrice: px,
      bidPrice: Number((px - 0.01).toFixed(2)),
      askPrice: Number((px + 0.01).toFixed(2)),
      quoteTs: Date.now(),
      tickSize: '0.01',
      stepSize: '0.001',
      minQty: '0.001',
      minNotional: 5,
    }
  })
  t.mock.method(app.feed, 'chart', async ({ symbol }: { symbol: string }) => {
    const px = quotes[symbol] ?? 100
    const nowSec = Math.floor(Date.now() / 1000) - 900
    return {
      live: true,
      stale: false,
      bars: [
        {
          time: nowSec,
          open: px,
          high: px + 2,
          low: px - 2,
          close: px,
          volume: 100,
          end: (nowSec + 900) * 1000 - 1,
          quote: 100 * px,
          buy: 50 * px,
        },
      ],
    }
  })
}

test('[PlanSubagent-1] v3.2.10 存量 SQLite 数据库 (version=1) 无损平滑迁移至 v3.2.11 (manager_session_id + plan_id)', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-mig-'))
  const dbPath = join(dir, 'legacy.sqlite')
  const store = new Store(dbPath)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  // Seed exact v3.2.10 v1 tables WITHOUT manager_session_id or plan_id
  store.db.exec(`
    CREATE TABLE crypto_schema_versions (component TEXT PRIMARY KEY, version INTEGER NOT NULL);
    INSERT INTO crypto_schema_versions VALUES ('plans', 1), ('hooks', 1);

    CREATE TABLE quant_plans (
      plan_id TEXT PRIMARY KEY,
      env TEXT NOT NULL,
      account_key TEXT NOT NULL,
      session_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      leverage INTEGER NOT NULL,
      hedge_mode INTEGER NOT NULL,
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
      strategy_id TEXT NOT NULL,
      strategy_version TEXT NOT NULL,
      strategy_hash TEXT NOT NULL,
      memory_hash TEXT NOT NULL,
      model_id TEXT NOT NULL,
      thesis TEXT NOT NULL,
      market_snapshot TEXT NOT NULL,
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
      risk_decision_deadline_at INTEGER NOT NULL DEFAULT 0,
      risk_breach_reason TEXT NOT NULL DEFAULT '',
      cost_verify_pending INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO quant_plans (
      plan_id, env, account_key, session_id, symbol, side, leverage, hedge_mode, status, entry_type,
      target_qty, stop_loss_price, entry_client_id, strategy_id, strategy_version, strategy_hash,
      memory_hash, model_id, thesis, market_snapshot, created_at, updated_at
    ) VALUES (
      'qp_legacy_1', 'paper', 'paper:default', 'sess-lead-old', 'BTCUSDC', 'SHORT', 5, 0, 'PROTECTED', 'MARKET',
      '0.002', 78000, 'dsh_legacy_cid1', 'um-discretionary-short', 'v8', 'h1', 'm1', 'deepseek', 'legacy', '{}', 1000, 1000
    );

    CREATE TABLE quant_hooks (
      id TEXT PRIMARY KEY,
      env TEXT NOT NULL,
      account_key TEXT NOT NULL,
      session_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      interval TEXT NOT NULL,
      kind TEXT NOT NULL,
      priority TEXT NOT NULL,
      on_bar_close INTEGER NOT NULL,
      once INTEGER NOT NULL,
      cooldown_sec INTEGER NOT NULL,
      expires_at INTEGER,
      prompt TEXT NOT NULL,
      spec TEXT NOT NULL,
      status TEXT NOT NULL,
      pinned_key TEXT NOT NULL DEFAULT '',
      last_bar_time INTEGER NOT NULL DEFAULT 0,
      last_quote_price REAL,
      last_triggered_at INTEGER NOT NULL DEFAULT 0,
      trigger_count INTEGER NOT NULL DEFAULT 0,
      last_eval_detail TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO quant_hooks VALUES (
      'hk_legacy_1', 'paper', 'paper:default', 'sess-lead-old', 'BTCUSDC', '15m', 'price', 'SIGNAL',
      0, 1, 60, NULL, 'legacy prompt', '{"rule":"above","threshold":80000}', 'active', '', 0, NULL, 0, 0, '', 1000, 1000
    );

    CREATE TABLE hook_outbox (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL DEFAULT '',
      env TEXT NOT NULL,
      account_key TEXT NOT NULL,
      session_id TEXT NOT NULL,
      priority TEXT NOT NULL,
      summary TEXT NOT NULL,
      payload TEXT NOT NULL,
      items_json TEXT NOT NULL DEFAULT '[]',
      summaries_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_retry_at INTEGER NOT NULL,
      last_error TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      delivered_at INTEGER
    );
  `)

  const feeds = new Feeds(store, async () => [])
  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'paper', workspacePath: dir }, { connected: false })
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 0)
  t.after(() => {
    hooks.shutdown()
    feeds.stop()
  })

  const migratedPlan = plans.getPlan('qp_legacy_1')
  assert.ok(migratedPlan)
  assert.equal(migratedPlan.managerSessionId, '')
  plans.setPlanManagerSession('qp_legacy_1', 'child-legacy-1')
  assert.equal(plans.getPlanByManagerSession('child-legacy-1')?.planId, 'qp_legacy_1')

  const migratedHook = hooks.getHook('hk_legacy_1')
  assert.ok(migratedHook)
  assert.equal(migratedHook.planId, '')
  assert.equal(migratedHook.symbol, 'BTCUSDC')

  // Verify saveHook with explicit column list works cleanly even though ALTER TABLE appended plan_id at the end
  await hooks.manage({ action: 'pause', id: 'hk_legacy_1' }, 'sess-lead-old')
  assert.equal(hooks.getHook('hk_legacy_1')?.status, 'paused')
})

test('[PlanSubagent-2] 懒启动 + 三单同时脉冲 (BTCUSDC/ETHUSDC/SOLUSDC) 按 planId 分桶真并发拉起 3 个 spawn Subagent，0 排队且 0 主会话唤醒', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-3plans-'))
  seedStrategyWorkspace(dir)
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  await app.paperUm.reset(5000)
  app.risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      cooldownMs: 0,
      maxRiskPerTradeUsdt: 100,
      maxSymbolExposureUsdt: 1500,
      maxTotalExposureUsdt: 4000,
      symbolWhitelist: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC', 'BNBUSDC'],
      workspacePath: dir,
    },
    { connected: false },
  )

  const quotes: Record<string, number> = {
    BTCUSDC: 75000,
    ETHUSDC: 2400,
    SOLUSDC: 150,
  }
  mockFourCoinPaperQuotes(t, app, quotes)

  const leadFollowups: any[] = []
  const leadAgent = {
    id: 'sess-lead',
    status: 'idle',
    session: { id: 'sess-lead' },
    inbox: { nextTurn: [], nextStep: [] },
    followup: (msg: any) => leadFollowups.push(msg),
  }

  let activeSpawnCalls = 0
  let maxConcurrentSpawns = 0
  const spawnedActivations: Array<{ planName: string; label: string; childId: string; delivery: string; promptText: string }> = []
  const resident = new Map<string, any>()

  app.hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') return { get: (sid: string) => (sid === 'sess-lead' ? leadAgent : undefined) }
      if (svc === 'sessions') return { flush: async () => true }
      if (svc === 'subagents') {
        return {
          manager: { resident },
          getProvider: (id: string) => (id === 'spawn' ? { id: 'spawn' } : undefined),
          rootOf: (ag: any) => (ag?.parentRoot ? leadAgent : ag),
          async startActivation(opts: any) {
            activeSpawnCalls++
            if (activeSpawnCalls > maxConcurrentSpawns) maxConcurrentSpawns = activeSpawnCalls
            await new Promise((r) => setTimeout(r, 35))
            activeSpawnCalls--
            const childId = `child-${opts.name}`
            const promptText = String(opts.prompt?.[0]?.text || '')
            spawnedActivations.push({
              planName: opts.name,
              label: opts.label,
              childId,
              delivery: opts.delivery,
              promptText,
            })
            const act = {
              childId,
              name: opts.name,
              delivery: opts.delivery,
              handle: { agent: { id: childId, status: 'idle', session: { id: childId }, parentRoot: true } },
              result: { promise: Promise.resolve({ status: 'completed' }) },
            }
            resident.set(childId, act)
            return {
              childId,
              name: opts.name,
              result: act.result.promise,
              dispose: () => resident.delete(childId),
            }
          },
        }
      }
      return undefined
    },
  })

  // 1) Lead opens 3 LIMIT plans and creates 3 planId-bound TRADE sentinel hooks -> Lazy Spawn = 0 Subagents spawned yet!
  const btcOpen = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 76500,
      leverage: 5,
      quoteUsdt: 300,
      stopLossPrice: 78000,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'BTC 1h OB supply rejection',
    },
    { sessionId: 'sess-lead' },
  )
  const ethOpen = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 2480,
      leverage: 5,
      quoteUsdt: 300,
      stopLossPrice: 2560,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'ETH 15m FVG supply rejection',
    },
    { sessionId: 'sess-lead' },
  )
  const solOpen = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'SOLUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 156,
      leverage: 5,
      quoteUsdt: 300,
      stopLossPrice: 162,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'SOL 15m breakdown retest',
    },
    { sessionId: 'sess-lead' },
  )

  for (const [sym, pid, target] of [
    ['BTCUSDC', btcOpen.planId, 74200],
    ['ETHUSDC', ethOpen.planId, 2360],
    ['SOLUSDC', solOpen.planId, 147],
  ] as const) {
    const hk = await app.query(
      'hook_manage',
      {
        action: 'create',
        planId: pid,
        kind: 'price',
        symbol: sym,
        priority: 'TRADE',
        once: true,
        spec: { rule: 'below', threshold: target },
        prompt: `${sym} 未成先达目标预撤检查`,
      },
      { sessionId: 'sess-lead' },
    )
    assert.equal(hk.hook.planId, pid)
    assert.equal(hk.hook.sessionId, 'sess-lead')
  }

  assert.equal(spawnedActivations.length, 0, 'Lazy Spawn: opening plans & creating hooks must spawn 0 subagents upfront')

  // 2) Simultaneous market drop hits ALL 3 plans' hooks at the exact same tick!
  quotes.BTCUSDC = 74000
  quotes.ETHUSDC = 2350
  quotes.SOLUSDC = 146
  await app.hooks.tick(Date.now())

  // Wait > 250ms micro-coalesce window for all 3 plan buckets to flush concurrently
  await new Promise((r) => setTimeout(r, 340))

  const outboxRows = app.hooks.listOutbox({ limit: 10 })
  assert.equal(outboxRows.length, 3, '3 distinct planIds must split into 3 independent outbox rows, never cross-merged!')
  assert.equal(spawnedActivations.length, 3, 'All 3 dedicated Plan Subagents must be spawned')
  assert.equal(maxConcurrentSpawns, 3, 'All 3 Plan Subagents must dispatch truly concurrently with 0 head-of-line blocking')
  for (const act of spawnedActivations) {
    assert.equal(act.delivery, 'caller', 'Subagents must use delivery="caller" so Lead is never awakened on idle')
  }
  assert.equal(leadFollowups.length, 0, 'Lead session must receive 0 wakeups for in-flight plan events')

  // Verify 1:1 managerSessionId persistence in SQLite quant_plans
  assert.ok(app.plans.getPlan(btcOpen.planId)?.managerSessionId.startsWith('child-plan-btcusdc-'))
  assert.ok(app.plans.getPlan(ethOpen.planId)?.managerSessionId.startsWith('child-plan-ethusdc-'))
  assert.ok(app.plans.getPlan(solOpen.planId)?.managerSessionId.startsWith('child-plan-solusdc-'))
})

test('[PlanSubagent-3] 第 2+ 轮粘性缓存续投 (queue + restoreTarget 重锁 delivery=caller)、运行中同单 steer 追投与 NOT_RESUMABLE 自愈重拉', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-cache-'))
  seedStrategyWorkspace(dir)
  const store = new Store(join(dir, 'cache.sqlite'))
  const feeds = new Feeds(store, async () => [])
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      cooldownMs: 0,
      maxRiskPerTradeUsdt: 100,
      maxSymbolExposureUsdt: 1500,
      maxTotalExposureUsdt: 3000,
      symbolWhitelist: ['BTCUSDC', 'ETHUSDC'],
      workspacePath: dir,
    },
    { connected: false },
  )
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
    symbol,
    lastPrice: 2400,
    markPrice: 2400,
    bidPrice: 2399.9,
    askPrice: 2400.1,
    quoteTs: Date.now(),
    tickSize: '0.01',
    stepSize: '0.001',
    minQty: '0.001',
    minNotional: 5,
  }))
  await paper.reset(3000)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 0)
  plans.onWakeNotice = (n) => hooks.enqueuePlanNotice(n)
  plans.onPlanTerminal = (p) => hooks.handlePlanTerminal(p)

  t.after(() => {
    hooks.shutdown()
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const leadAgent = {
    id: 'sess-lead',
    status: 'idle',
    session: { id: 'sess-lead' },
    inbox: { nextTurn: [], nextStep: [] },
    followup() {
      throw Error('Lead must NOT be woken during subagent turns!')
    },
  }

  let spawnSeq = 0
  let failNextPromptUnresumable = false
  const resident = new Map<string, any>()
  const promptCalls: Array<{ childSessionId: string; delivery: string; text: string }> = []

  hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') return { get: (sid: string) => (sid === 'sess-lead' ? leadAgent : undefined) }
      if (svc === 'sessions') return { flush: async () => true }
      if (svc === 'subagents') {
        return {
          manager: { resident },
          getProvider: () => ({ id: 'spawn' }),
          async startActivation(opts: any) {
            spawnSeq++
            const childId = `child-eth-v${spawnSeq}`
            const act = {
              childId,
              name: opts.name,
              delivery: opts.delivery,
              handle: { agent: { id: childId, status: 'idle', session: { id: childId } } },
              result: { promise: Promise.resolve({ status: 'completed' }) },
            }
            resident.set(childId, act)
            return {
              childId,
              name: opts.name,
              result: act.result.promise,
              dispose: () => resident.delete(childId),
            }
          },
          async prompt(req: any) {
            if (failNextPromptUnresumable) {
              failNextPromptUnresumable = false
              throw Error('Subagent session is NOT_RESUMABLE: absent from its creator catalog')
            }
            promptCalls.push({
              childSessionId: req.childSessionId,
              delivery: req.delivery,
              text: String(req.content?.[0]?.text || ''),
            })
            // Simulate DSH restoreTarget() bug: cold-restored activation defaults `delivery` back to 'parent'!
            if (!resident.has(req.childSessionId)) {
              resident.set(req.childSessionId, {
                childId: req.childSessionId,
                delivery: 'parent',
                handle: { agent: { id: req.childSessionId, status: 'running', session: { id: req.childSessionId } } },
                result: { promise: new Promise(() => {}) },
              })
            }
            return { status: 'accepted', childSessionId: req.childSessionId }
          },
        }
      }
      return undefined
    },
  })

  // Open MARKET plan -> auto-fills & fires PLAN_ENTRY_FILLED -> Turn 1 spawns child-eth-v1
  const opened = await plans.openPlan(
    {
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 240,
      stopLossPrice: 2480,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'ETH momentum breakdown',
    },
    { sessionId: 'sess-lead' },
  )
  await hooks.processOutbox(Date.now() + 10)
  assert.equal(spawnSeq, 1)
  assert.equal(plans.getPlan(opened.planId)?.managerSessionId, 'child-eth-v1')

  // Simulate DSH watchLocalSettlement evicting idle resident activation to disk after Turn 1 completes
  resident.delete('child-eth-v1')

  // Turn 2 (idle/cold on disk): new plan event arrives -> must reuse 'child-eth-v1' with delivery='queue'
  // AND immediately re-lock restored activation's delivery from 'parent' back to 'caller'!
  hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-lead',
    planId: opened.planId,
    priority: 'TRADE',
    summary: 'ETH +1R structure check',
    detail: { planId: opened.planId },
  })
  await hooks.processOutbox(Date.now() + 10)
  assert.equal(spawnSeq, 1, 'Turn 2 must reuse existing childSessionId for sticky prompt_cache_key')
  assert.equal(promptCalls.length, 1)
  assert.equal(promptCalls[0].childSessionId, 'child-eth-v1')
  assert.equal(promptCalls[0].delivery, 'queue')
  assert.equal(
    resident.get('child-eth-v1')?.delivery,
    'caller',
    'Cold-restored activation delivery MUST be re-locked from "parent" to "caller"!',
  )

  // Turn 2 is STILL running (`status = 'running'`): urgent event arrives mid-turn -> must inject via delivery='steer'!
  hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-lead',
    planId: opened.planId,
    priority: 'TRADE',
    summary: 'ETH sharp wick mid-turn update',
    detail: { planId: opened.planId },
  })
  await hooks.processOutbox(Date.now() + 10)
  assert.equal(spawnSeq, 1, 'Mid-turn event must steer into active subagent, never double-spawn!')
  assert.equal(promptCalls.length, 2)
  assert.equal(promptCalls[1].delivery, 'steer')

  // Simulate unresumable / corrupted child log -> must transparently respawn child-eth-v2 and update quant_plans!
  resident.delete('child-eth-v1')
  failNextPromptUnresumable = true
  hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-lead',
    planId: opened.planId,
    priority: 'TRADE',
    summary: 'ETH recovery after missing session file',
    detail: { planId: opened.planId },
  })
  await hooks.processOutbox(Date.now() + 10)
  assert.equal(spawnSeq, 2, 'NOT_RESUMABLE must transparently respawn a replacement subagent')
  assert.equal(plans.getPlan(opened.planId)?.managerSessionId, 'child-eth-v2')
})

test('[PlanSubagent-4 & 5] 代码级硬权限围栏、lastActiveSession 防篡改、结清 0ms 过期残留 Hook + 补回空仓 SIGNAL + 自动 dispose 及 CRITICAL 分级直达', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-guard-'))
  seedStrategyWorkspace(dir)
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  await app.paperUm.reset(5000)
  app.risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      cooldownMs: 0,
      maxRiskPerTradeUsdt: 100,
      maxSymbolExposureUsdt: 1500,
      maxTotalExposureUsdt: 4000,
      symbolWhitelist: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC'],
      workspacePath: dir,
    },
    { connected: false },
  )

  const quotes: Record<string, number> = {
    BTCUSDC: 75000,
    ETHUSDC: 2400,
    SOLUSDC: 150,
  }
  mockFourCoinPaperQuotes(t, app, quotes)

  const leadFollowups: any[] = []
  const leadAgent = {
    id: 'sess-lead',
    status: 'idle',
    session: { id: 'sess-lead' },
    inbox: { nextTurn: [], nextStep: [] },
    followup: (m: any) => leadFollowups.push(m),
  }

  const resident = new Map<string, any>()
  const disposedChildIds: string[] = []
  const turnResolvers = new Map<string, () => void>()
  let failSolSubagentDelivery = false

  app.hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') return { get: (sid: string) => (sid === 'sess-lead' ? leadAgent : undefined) }
      if (svc === 'sessions') return { flush: async () => true }
      if (svc === 'subagents') {
        return {
          manager: { resident },
          getProvider: () => ({ id: 'spawn' }),
          rootOf: (ag: any) => (ag?.isChild ? leadAgent : ag),
          async startActivation(opts: any) {
            if (failSolSubagentDelivery && String(opts.name).includes('solusdc')) {
              throw Error('Simulated subagent spawn failure during CRITICAL breach')
            }
            const childId = `child-${opts.name}`
            let resolveTurn!: () => void
            const turnPromise = new Promise<void>((r) => {
              resolveTurn = r
            })
            const act = {
              childId,
              name: opts.name,
              delivery: opts.delivery,
              handle: { agent: { id: childId, status: 'running', session: { id: childId }, isChild: true } },
              result: { promise: turnPromise },
            }
            resident.set(childId, act)
            turnResolvers.set(childId, () => {
              act.handle.agent.status = 'idle'
              resolveTurn()
            })
            return {
              childId,
              name: opts.name,
              result: turnPromise,
              dispose: () => {
                disposedChildIds.push(childId)
                resident.delete(childId)
              },
            }
          },
          async prompt(req: any) {
            const act = resident.get(req.childSessionId)
            if (act) {
              let resolveTurn!: () => void
              const turnPromise = new Promise<void>((r) => {
                resolveTurn = r
              })
              act.handle.agent.status = 'running'
              act.result = { promise: turnPromise }
              turnResolvers.set(req.childSessionId, () => {
                act.handle.agent.status = 'idle'
                resolveTurn()
              })
            }
            return { status: 'accepted', childSessionId: req.childSessionId }
          },
        }
      }
      return undefined
    },
  })

  // Lead opens ETH MARKET plan & BTC MARKET plan (with hard TP)
  const ethPlan = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 240,
      stopLossPrice: 2480,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'ETH short thesis',
    },
    { sessionId: 'sess-lead' },
  )
  const btcPlan = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 300,
      stopLossPrice: 76500,
      takeProfitPrice: 73500,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'BTC short thesis with hard TP',
    },
    { sessionId: 'sess-lead' },
  )

  // Flush initial fill notices to spawn both dedicated subagents
  await new Promise((r) => setTimeout(r, 320))
  await app.hooks.processOutbox(Date.now() + 500)

  const ethChildId = app.plans.getPlan(ethPlan.planId)!.managerSessionId
  const btcChildId = app.plans.getPlan(btcPlan.planId)!.managerSessionId
  assert.ok(ethChildId && btcChildId && ethChildId !== btcChildId)
  const ethChildAgent = { id: ethChildId, session: { id: ethChildId }, isChild: true }
  const btcChildAgent = { id: btcChildId, session: { id: btcChildId }, isChild: true }

  // 1) Hard Permission Guards on ETH Subagent
  await assert.rejects(
    app.query(
      'trade_plan',
      {
        action: 'open',
        symbol: 'SOLUSDC',
        side: 'SHORT',
        entryType: 'MARKET',
        leverage: 5,
        quoteUsdt: 150,
        stopLossPrice: 160,
        strategyId: 'um-discretionary-short',
        strategyVersion: 'v8',
        thesis: 'unauthorized open',
      },
      { sessionId: ethChildId, callerAgent: ethChildAgent },
    ),
    /权限拦截.*严禁调用 trade_plan\(open\)/,
  )
  await assert.rejects(
    app.query(
      'trade_plan',
      { action: 'add', planId: ethPlan.planId, quoteUsdt: 100, thesis: 'unauthorized add' },
      { sessionId: ethChildId, callerAgent: ethChildAgent },
    ),
    /权限拦截.*严禁调用 trade_plan\(add\)/,
  )
  await assert.rejects(
    app.query(
      'trade_plan',
      { action: 'close', planId: btcPlan.planId },
      { sessionId: ethChildId, callerAgent: ethChildAgent },
    ),
    /权限拦截.*严禁越权操作其他计划/,
  )
  await assert.rejects(
    app.query(
      'hook_manage',
      {
        action: 'create',
        kind: 'price',
        symbol: 'BTCUSDC',
        spec: { rule: 'below', threshold: 73000 },
        prompt: 'cross-symbol hook attempt',
      },
      { sessionId: ethChildId, callerAgent: ethChildAgent },
    ),
    /权限拦截.*仅允许创建绑定合约 ETHUSDC/,
  )

  // 2) Active ETH Subagent creates an in-flight hook & modifies protection (omitting planId) -> auto-bound to ethPlan & rootSessionId!
  const ethInflightHook = await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'ETHUSDC',
      once: true,
      spec: { rule: 'below', threshold: 2320 },
      prompt: 'ETH +1R move SL to breakeven',
    },
    { sessionId: ethChildId, callerAgent: ethChildAgent },
  )
  assert.equal(ethInflightHook.hook.planId, ethPlan.planId, 'Active subagent hook must auto-bind to boundPlan.planId')
  assert.equal(ethInflightHook.hook.sessionId, 'sess-lead', 'Subagent hook sessionId must anchor to Lead (zero orphan hooks)')
  assert.equal(ethInflightHook.hook.priority, 'TRADE')

  await app.query(
    'trade_plan',
    { action: 'modify_protection', stopLossPrice: 2450 },
    { sessionId: ethChildId, callerAgent: ethChildAgent },
  )
  assert.equal(app.plans.getPlan(ethPlan.planId)?.stopLossPrice, 2450)
  assert.equal(app.store.get('lastActiveSession:paper:paper:default', ''), 'sess-lead', 'lastActiveSession must stay Lead!')

  // 3) Active Terminal Settlement (Option A): ETH Subagent closes full position mid-turn -> expires planId hooks, wakes Lead with PLAN_ACTIVE_CLOSE_FILLED, and auto-disposes once turn ends
  await app.query(
    'trade_plan',
    { action: 'close', type: 'MARKET' },
    { sessionId: ethChildId, callerAgent: ethChildAgent },
  )
  assert.equal(app.plans.getPlan(ethPlan.planId)?.status, 'CLOSED')
  assert.equal(
    app.hooks.getHook(ethInflightHook.hook.id)?.status,
    'expired',
    'Remaining planId-bound hooks must expire at 0ms when plan enters CLOSED!',
  )
  assert.equal(
    disposedChildIds.includes(ethChildId),
    false,
    'Running subagent turn must NOT be killed mid-turn while finishing its close response!',
  )

  const ethRearmedSignal = await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'ETHUSDC',
      priority: 'SIGNAL',
      once: true,
      spec: { rule: 'above', threshold: 2490 },
      prompt: 'ETH 空仓等待反抽压力区再评估新开仓',
    },
    { sessionId: ethChildId, callerAgent: ethChildAgent },
  )
  assert.equal(ethRearmedSignal.hook.planId, '', 'Post-close SIGNAL hook must have planId="" so it wakes Lead on next opportunity!')
  assert.equal(ethRearmedSignal.hook.sessionId, 'sess-lead')

  // Complete ETH Subagent's turn -> plugin must automatically call dispose(), and PLAN_ACTIVE_CLOSE_FILLED wakes Lead!
  turnResolvers.get(ethChildId)?.()
  await new Promise((r) => setTimeout(r, 320))
  await app.hooks.processOutbox(Date.now() + 500)
  assert.equal(disposedChildIds.includes(ethChildId), true, 'Settled terminal Plan Subagent must be auto-disposed!')
  assert.equal(leadFollowups.length, 1, 'Subagent-initiated full close must notify Lead directly under Option A!')
  assert.match(String(leadFollowups[0]?.content?.[0]?.text || JSON.stringify(leadFollowups[0])), /PLAN_ACTIVE_CLOSE_FILLED|主动平仓成交结清/)

  // 4) Passive Exchange TP Close on BTCUSDC (Option A) -> immediately disposes idle BTC Subagent AND wakes Lead with PLAN_TAKE_PROFIT_CLOSED!
  turnResolvers.get(btcChildId)?.()
  quotes.BTCUSDC = 73400
  await app.paperUm.tick()
  await new Promise((r) => setTimeout(r, 320))
  await app.hooks.processOutbox(Date.now() + 500)
  assert.equal(app.plans.getPlan(btcPlan.planId)?.status, 'CLOSED')
  assert.equal(disposedChildIds.includes(btcChildId), true, 'Idle BTC Subagent must immediately dispose on passive TP close')
  assert.equal(leadFollowups.length, 2, 'Passive TP close must wake Lead directly under Option A!')
  assert.match(String(leadFollowups[1]?.content?.[0]?.text || JSON.stringify(leadFollowups[1])), /PLAN_TAKE_PROFIT_CLOSED|触发止盈结清/)

  // 5) CRITICAL Grading:
  // 5a) Account-level / emergency CRITICAL (MCP_EXTRA_VERIFICATION_REQUIRED & PLAN_EMERGENCY_CLOSE) -> MUST wake Lead directly!
  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-lead',
    planId: btcPlan.planId,
    priority: 'CRITICAL',
    summary: '紧急市价平仓告警',
    detail: { event: 'PLAN_EMERGENCY_CLOSE', planId: btcPlan.planId },
  })
  await app.hooks.processOutbox(Date.now() + 10)
  assert.equal(leadFollowups.length, 3, 'PLAN_EMERGENCY_CLOSE must wake Lead directly even when planId is present')

  // 5b) Per-plan RISK_BREACH_DECISION_WINDOW when subagent spawn throws -> MUST immediately fall back to Lead without stalling!
  const solPlan = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'SOLUSDC',
      side: 'LIMIT' === 'LIMIT' ? 'SHORT' : 'LONG',
      entryType: 'LIMIT',
      entryPrice: 158,
      leverage: 5,
      quoteUsdt: 200,
      stopLossPrice: 164,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'SOL limit order',
    },
    { sessionId: 'sess-lead' },
  )
  failSolSubagentDelivery = true
  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-lead',
    planId: solPlan.planId,
    priority: 'CRITICAL',
    summary: 'SOL 被动浮盈/漂移超敞口裁量告警',
    detail: { event: 'PLAN_PASSIVE_EXPOSURE_BREACH', planId: solPlan.planId },
  })
  await app.hooks.processOutbox(Date.now() + 10)
  assert.equal(
    leadFollowups.length,
    4,
    'If Subagent delivery fails on CRITICAL PLAN_PASSIVE_EXPOSURE_BREACH, it must fall back immediately to Lead!',
  )
})

test('[PlanSubagent-6] 六项对抗缺陷回归：savePlan 并发 await 绝不抹空 manager_session_id、SiblingNameReservations 防重名 + RemoteError(subagent/not-resumable) 自愈、禁 v.sessionId 伪造绕权、禁绑终态 planId 及第 2+ 轮动态 dispose', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-6bugs-'))
  seedStrategyWorkspace(dir)
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  await app.paperUm.reset(5000)
  app.risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      cooldownMs: 0,
      maxRiskPerTradeUsdt: 100,
      maxSymbolExposureUsdt: 1500,
      maxTotalExposureUsdt: 4000,
      symbolWhitelist: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC'],
      workspacePath: dir,
    },
    { connected: false },
  )

  const quotes: Record<string, number> = {
    BTCUSDC: 75000,
    ETHUSDC: 2400,
    SOLUSDC: 150,
  }
  mockFourCoinPaperQuotes(t, app, quotes)

  const leadAgent = {
    id: 'sess-lead',
    status: 'idle',
    session: { id: 'sess-lead' },
    inbox: { nextTurn: [], nextStep: [] },
    followup() {},
  }

  // Real DSH SiblingNameReservations simulation: every sibling name ever reserved on `sess-lead` is permanently remembered!
  const reservedSiblingNames = new Set<string>()
  const resident = new Map<string, any>()
  const managerDisposedActivations: any[] = []
  let throwRealRemoteNotResumable = false
  let spawnCounter = 0

  app.hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') return { get: (sid: string) => (sid === 'sess-lead' ? leadAgent : undefined) }
      if (svc === 'sessions') return { flush: async () => true }
      if (svc === 'subagents') {
        return {
          manager: {
            resident,
            async dispose(act: any) {
              managerDisposedActivations.push(act)
              resident.delete(act.childId)
            },
          },
          getProvider: () => ({ id: 'spawn' }),
          rootOf: (ag: any) => (ag?.isChild ? leadAgent : ag),
          async startActivation(opts: any) {
            const reqName = String(opts.name || '')
            assert.match(reqName, /^[a-z][a-z0-9-]{0,31}$/, `Invalid DSH subagent name: ${reqName}`)
            if (reservedSiblingNames.has(reqName)) {
              throw Object.assign(
                new Error(`${JSON.stringify(reqName)} is already used by another subagent you created; choose another name`),
                { code: 'DUPLICATE_AGENT_NAME' },
              )
            }
            reservedSiblingNames.add(reqName)
            spawnCounter++
            const childId = `child-s${spawnCounter}-${reqName}`
            const turn1Act = {
              childId,
              name: reqName,
              turn: 1,
              delivery: opts.delivery,
              handle: { agent: { id: childId, status: 'idle', session: { id: childId }, isChild: true } },
              result: { promise: Promise.resolve({ status: 'completed' }) },
            }
            resident.set(childId, turn1Act)
            return {
              childId,
              name: reqName,
              result: turn1Act.result.promise,
              // Turn 1 receipt.dispose ONLY knows about Turn 1 (becomes a no-op once Turn 1 is evicted!)
              dispose: () => {
                if (resident.get(childId) === turn1Act) {
                  resident.delete(childId)
                }
              },
            }
          },
          async prompt(req: any) {
            if (throwRealRemoteNotResumable) {
              throwRealRemoteNotResumable = false
              // Exact DSH `control.ts` rejectPrompt RemoteError shape: message has NO "not-resumable" substring!
              const cause = Object.assign(new Error('absent from catalog'), { code: 'NOT_RESUMABLE' })
              throw Object.assign(new Error('subagent cannot be resumed'), {
                name: 'RemoteError',
                code: 'subagent/not-resumable',
                cause,
              })
            }
            // Simulate Turn 2 cold restore creating a brand-new activation object in `resident`
            const turn2Act = {
              childId: req.childSessionId,
              turn: 2,
              delivery: 'parent',
              handle: {
                agent: { id: req.childSessionId, status: 'running', session: { id: req.childSessionId }, isChild: true },
              },
              result: { promise: new Promise<void>(() => {}) },
            }
            resident.set(req.childSessionId, turn2Act)
            return { status: 'accepted', childSessionId: req.childSessionId }
          },
        }
      }
      return undefined
    },
  })

  // --- Bug #1: savePlan(p) during concurrent slow exchange await MUST NOT clobber manager_session_id ---
  const ethPlan = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 2450,
      leverage: 5,
      quoteUsdt: 245,
      stopLossPrice: 2520,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'ETH race test',
    },
    { sessionId: 'sess-lead' },
  )
  assert.equal(app.plans.getPlan(ethPlan.planId)?.managerSessionId, '')

  // Pre-reserve the deterministic name before Turn 1 even runs to ALSO verify DUPLICATE_AGENT_NAME fallback on first spawn!
  reservedSiblingNames.add(makeSubagentName('ETHUSDC', ethPlan.planId))

  // Simulate an in-flight TradePlanManager operation holding an old snapshot `p` (where managerSessionId === '') across an async await:
  const origPlaceProt = app.paperUm.placeProtectionOrder.bind(app.paperUm)
  let delayNextProtOrder = false
  t.mock.method(app.paperUm, 'placeProtectionOrder', async (req: any) => {
    if (delayNextProtOrder) {
      delayNextProtOrder = false
      // Midway through exchange await, Hook triggers and binds manager_session_id!
      app.hooks.enqueueWakeup({
        env: 'paper',
        accountKey: 'paper:default',
        sessionId: 'sess-lead',
        planId: ethPlan.planId,
        priority: 'TRADE',
        summary: 'ETH limit check during concurrent modify',
        detail: { planId: ethPlan.planId },
      })
      await new Promise((r) => setTimeout(r, 280))
      await app.hooks.processOutbox(Date.now() + 500)
    }
    return origPlaceProt(req)
  })

  // Fill ETH limit order (note: clear initial fill wakeup first while managerSessionId is still '', or delay right during initial fill!)
  delayNextProtOrder = true
  quotes.ETHUSDC = 2455
  await app.paperUm.tick()
  await app.plans.modifyProtection({ planId: ethPlan.planId, stopLossPrice: 2510 })

  const afterConcurrentSave = app.plans.getPlan(ethPlan.planId)!
  assert.ok(
    afterConcurrentSave.managerSessionId.startsWith('child-s1-'),
    `Bug #1 & #2 regression: savePlan(p) after async await wiped manager_session_id (${afterConcurrentSave.managerSessionId})!`,
  )
  const firstChildId = afterConcurrentSave.managerSessionId
  assert.equal(app.plans.getPlanByManagerSession(firstChildId)?.planId, ethPlan.planId)

  // --- Bug #4: Subagent passing spoofed `sessionId: "sess-lead"` in `hook_manage` args MUST still be blocked! ---
  const ethChildAgent = { id: firstChildId, session: { id: firstChildId }, isChild: true }
  await assert.rejects(
    app.query(
      'hook_manage',
      {
        action: 'create',
        kind: 'price',
        symbol: 'BTCUSDC',
        sessionId: 'sess-lead', // Spoof attempt!
        spec: { rule: 'above', threshold: 80000 },
        prompt: 'spoofed cross-symbol hook',
      },
      { sessionId: firstChildId, callerAgent: ethChildAgent },
    ),
    /权限拦截.*仅允许创建绑定合约 ETHUSDC/,
  )
  const btcLeadHook = await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'BTCUSDC',
      spec: { rule: 'above', threshold: 80000 },
      prompt: 'lead BTC hook',
    },
    { sessionId: 'sess-lead' },
  )
  await assert.rejects(
    app.query(
      'hook_manage',
      {
        action: 'remove',
        id: btcLeadHook.hook.id,
        sessionId: 'sess-lead', // Spoof attempt on remove!
      },
      { sessionId: firstChildId, callerAgent: ethChildAgent },
    ),
    /权限拦截.*仅允许操作绑定合约 ETHUSDC/,
  )

  // --- Bug #3 & #2: Exact DSH RemoteError(code='subagent/not-resumable', message='subagent cannot be resumed')
  //     MUST trigger respawn AND avoid SiblingNameReservations DUPLICATE_AGENT_NAME! ---
  resident.delete(firstChildId)
  throwRealRemoteNotResumable = true
  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-lead',
    planId: ethPlan.planId,
    priority: 'TRADE',
    summary: 'ETH wakeup after session log eviction',
    detail: { planId: ethPlan.planId },
  })
  await new Promise((r) => setTimeout(r, 280))
  await app.hooks.processOutbox(Date.now() + 500)

  const respawnedChildId = app.plans.getPlan(ethPlan.planId)!.managerSessionId
  assert.notEqual(respawnedChildId, firstChildId, 'RemoteError(subagent/not-resumable) must trigger respawn')
  assert.ok(respawnedChildId.startsWith('child-s2-'), `Expected child-s2-*, got ${respawnedChildId}`)

  // --- Bug #5b: Turn 2 cold-restored activation MUST be dynamically disposed via `subagents.manager.dispose(curAct)`! ---
  resident.delete(respawnedChildId) // Evict Turn 1 activation just like DSH watchLocalSettlement
  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-lead',
    planId: ethPlan.planId,
    priority: 'TRADE',
    summary: 'ETH Turn 2 cold restore',
    detail: { planId: ethPlan.planId },
  })
  await new Promise((r) => setTimeout(r, 280))
  await app.hooks.processOutbox(Date.now() + 500)
  const turn2ResidentAct = resident.get(respawnedChildId)
  assert.equal(turn2ResidentAct?.turn, 2)
  assert.equal(turn2ResidentAct?.delivery, 'caller')

  // --- Bug #5a: Binding a new Hook to an already-terminal planId MUST be rejected! ---
  await app.query('trade_plan', { action: 'close', planId: ethPlan.planId }, { sessionId: 'sess-lead' })
  assert.equal(app.plans.getPlan(ethPlan.planId)?.status, 'CLOSED')
  await assert.rejects(
    app.query(
      'hook_manage',
      {
        action: 'create',
        planId: ethPlan.planId,
        kind: 'price',
        symbol: 'ETHUSDC',
        spec: { rule: 'below', threshold: 2300 },
        prompt: 'late hook bound to already-closed plan',
      },
      { sessionId: 'sess-lead' },
    ),
    /已处于终态/,
  )
  await assert.rejects(
    app.query(
      'hook_manage',
      {
        action: 'create',
        kind: 'order',
        symbol: 'ETHUSDC',
        spec: { planId: ethPlan.planId, events: ['filled'] },
        prompt: 'late order hook bound to already-closed plan',
      },
      { sessionId: 'sess-lead' },
    ),
    /已处于终态/,
  )

  // Calling shutdown() while Turn 2 activation is still resident MUST invoke `subagents.manager.dispose(turn2ResidentAct)`!
  app.hooks.shutdown()
  assert.equal(
    managerDisposedActivations.includes(turn2ResidentAct),
    true,
    'Bug #5b regression: shutdown() must dynamically dispose Turn 2 cold-restored activation via subagents.manager.dispose!',
  )
})

test('[PlanSubagent-7] 部分成交 PLAN_ENTRY_TIMEOUT 禁误标终态、CRITICAL 白名单 Fail-Safe 直达 Lead、hook_manage(resume/order) 终态与跨币校验及 act.path 识别', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-r2-'))
  seedStrategyWorkspace(dir)
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  await app.paperUm.reset(5000)
  app.risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      cooldownMs: 0,
      maxRiskPerTradeUsdt: 100,
      maxSymbolExposureUsdt: 1500,
      maxTotalExposureUsdt: 4000,
      symbolWhitelist: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC'],
      workspacePath: dir,
    },
    { connected: false },
  )

  const quotes: Record<string, number> = {
    BTCUSDC: 75000,
    ETHUSDC: 2400,
    SOLUSDC: 150,
  }
  mockFourCoinPaperQuotes(t, app, quotes)

  const leadFollowups: any[] = []
  const leadAgent = {
    id: 'sess-lead',
    status: 'idle',
    session: { id: 'sess-lead' },
    inbox: { nextTurn: [], nextStep: [] },
    followup: (m: any) => leadFollowups.push(m),
  }

  const resident = new Map<string, any>()
  const subagentPrompts: Array<{ childId: string; text: string }> = []
  const disposedChildIds: string[] = []
  let midSpawnIdentityCheckPassed = false

  app.hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') return { get: (sid: string) => (sid === 'sess-lead' ? leadAgent : undefined) }
      if (svc === 'sessions') return { flush: async () => true }
      if (svc === 'subagents') {
        return {
          manager: { resident },
          getProvider: () => ({ id: 'spawn' }),
          rootOf: (ag: any) => (ag?.isChild ? leadAgent : ag),
          async startActivation(opts: any) {
            const childId = `child-${opts.name}`
            const text = String(opts.prompt?.[0]?.text || '')
            subagentPrompts.push({ childId, text })
            // Real DSH Activation sets `act.path` (NOT `act.name`), and callerAgent has NO `.name` property!
            const act = {
              childId,
              path: `lead/${opts.name}`,
              delivery: opts.delivery,
              handle: { agent: { id: childId, status: 'running', session: { id: childId }, isChild: true } },
              result: { promise: Promise.resolve({ status: 'completed' }) },
            }
            resident.set(childId, act)

            // Verify #3b: Before startActivation even returns receipt, `resolveCallerIdentity` resolves boundPlan via `act.path`!
            const midCaller = app.hooks.resolveCallerIdentity(childId, act.handle.agent)
            if (midCaller.boundPlan) midSpawnIdentityCheckPassed = true

            act.handle.agent.status = 'idle'
            return {
              childId,
              name: opts.name,
              result: act.result.promise,
              dispose: () => {
                disposedChildIds.push(childId)
                resident.delete(childId)
              },
            }
          },
          async prompt(req: any) {
            const text = String(req.content?.[0]?.text || '')
            subagentPrompts.push({ childId: req.childSessionId, text })
            return { status: 'accepted', childSessionId: req.childSessionId }
          },
        }
      }
      return undefined
    },
  })

  // 1) Issue #1: Partially-filled LIMIT plan (`PROTECTED`) hitting `PLAN_ENTRY_TIMEOUT` MUST NOT be treated as terminal settlement!
  const ethPlan = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 2450,
      leverage: 5,
      quantity: '0.100',
      stopLossPrice: 2520,
      unfilledTimeoutSec: 30,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'ETH partial fill timeout test',
    },
    { sessionId: 'sess-lead' },
  )

  // Simulate partial fill of 0.040 / 0.100 -> plan enters PROTECTED while 0.060 remains open on LIMIT entry
  const ethBeforeFill = app.plans.getPlan(ethPlan.planId)!
  await app.plans.handleOrderEvent({
    env: 'paper',
    accountKey: 'paper:default',
    symbol: 'ETHUSDC',
    orderId: ethBeforeFill.entryOrderId,
    clientOrderId: ethBeforeFill.entryClientId,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'PARTIALLY_FILLED',
    origQty: '0.100',
    executedQty: '0.040',
    avgPrice: '2450',
    price: '2450',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })
  const protectedEth = app.plans.getPlan(ethPlan.planId)!
  assert.equal(protectedEth.status, 'PROTECTED')
  assert.equal(
    isTerminalSettlementItems(protectedEth, [{ event: 'PLAN_ENTRY_TIMEOUT', planId: protectedEth.planId }]),
    false,
    'Partially-filled PROTECTED plan hitting PLAN_ENTRY_TIMEOUT must NEVER be classified as terminal empty-position settlement!',
  )

  // Under Option A, async PLAN_PROTECTED & PLAN_ENTRY_TIMEOUT wake Lead directly, while in-flight planId monitoring spawns/wakes Plan Subagent!
  assert.equal(
    shouldRouteOutboxToLead(ethPlan.planId, 'TRADE', [{ event: 'PLAN_ENTRY_TIMEOUT', planId: ethPlan.planId }]),
    true,
    'PLAN_ENTRY_TIMEOUT must route to Lead under Option A!',
  )
  const leadBeforeTimeout = leadFollowups.length
  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-lead',
    planId: ethPlan.planId,
    priority: 'TRADE',
    summary: 'ETHUSDC 限价入场单超 30s 未完全成交，已自动撤销剩余委托',
    detail: { event: 'PLAN_ENTRY_TIMEOUT', planId: ethPlan.planId, symbol: 'ETHUSDC', filledQty: '0.04' },
  })
  await new Promise((r) => setTimeout(r, 280))
  await app.hooks.processOutbox(Date.now() + 500)
  assert.ok(leadFollowups.length > leadBeforeTimeout, 'Async partial fill + PLAN_ENTRY_TIMEOUT must wake Lead!')

  // Dispatch in-flight PLAN_SUBAGENT_BOOTSTRAP on PROTECTED plan -> spawns subagent, recognizes `act.path`, uses non-terminal prompt, and stays alive!
  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-lead',
    planId: ethPlan.planId,
    priority: 'TRADE',
    summary: '[持仓盯盘自检] ETHUSDC 已进入持仓保护态，请接管在途盯单',
    detail: { event: 'PLAN_SUBAGENT_BOOTSTRAP', phase: 'protected', planId: ethPlan.planId, symbol: 'ETHUSDC' },
  })
  await new Promise((r) => setTimeout(r, 280))
  await app.hooks.processOutbox(Date.now() + 500)
  await new Promise((r) => setTimeout(r, 30))

  assert.equal(midSpawnIdentityCheckPassed, true, 'resolvePendingPlanId must recognize DSH act.path ("lead/plan-...")')
  const latestEthPrompt = subagentPrompts.at(-1)?.text || ''
  assert.doesNotMatch(latestEthPrompt, /终态结清收尾/, 'Active PROTECTED plan must not receive terminal settlement header!')
  const ethChildId = app.plans.getPlan(ethPlan.planId)!.managerSessionId
  assert.ok(ethChildId)
  assert.equal(disposedChildIds.includes(ethChildId), false, 'PROTECTED plan subagent must remain alive after in-flight bootstrap!')

  // Conversely, a 0-fill CANCELED plan with PLAN_ENTRY_TIMEOUT IS terminal!
  const solZeroPlan = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'SOLUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 160,
      leverage: 5,
      quoteUsdt: 160,
      stopLossPrice: 166,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'SOL zero-fill timeout test',
    },
    { sessionId: 'sess-lead' },
  )
  await app.query('trade_plan', { action: 'cancel', planId: solZeroPlan.planId }, { sessionId: 'sess-lead' })
  const canceledSol = app.plans.getPlan(solZeroPlan.planId)!
  assert.equal(canceledSol.status, 'CANCELED')
  assert.equal(isTerminalSettlementItems(canceledSol, [{ event: 'PLAN_ENTRY_TIMEOUT' }]), true)

  // 2) Issue #2: Fail-Safe CRITICAL Whitelist — all 4 previously-missed protection CRITICAL events + unknown future CRITICAL MUST wake Lead directly!
  for (const critEvent of [
    'PLAN_PROTECTION_UNVERIFIED',
    'PLAN_WATCHDOG_FLATTENED',
    'PLAN_OPPOSITE_LATE_FILL_FLATTENED',
    'PLAN_PROTECTION_REATTACHED',
    'PLAN_FUTURE_UNKNOWN_CRITICAL',
  ]) {
    assert.equal(
      shouldRouteOutboxToLead(ethPlan.planId, 'CRITICAL', [{ event: critEvent, planId: ethPlan.planId }]),
      true,
      `CRITICAL event ${critEvent} MUST route to Lead directly!`,
    )
    const beforeLeadCount = leadFollowups.length
    app.hooks.enqueueWakeup({
      env: 'paper',
      accountKey: 'paper:default',
      sessionId: 'sess-lead',
      planId: ethPlan.planId,
      priority: 'CRITICAL',
      summary: `紧急异常: ${critEvent}`,
      detail: { event: critEvent, planId: ethPlan.planId },
    })
    await app.hooks.processOutbox(Date.now() + 10)
    assert.equal(leadFollowups.length, beforeLeadCount + 1, `${critEvent} must wake Lead session directly!`)
  }

  // Meanwhile, routine single-plan `PLAN_PASSIVE_EXPOSURE_BREACH` routes to the Plan Subagent (0 Lead wakeups when subagent succeeds!)
  assert.equal(
    shouldRouteOutboxToLead(ethPlan.planId, 'CRITICAL', [{ event: 'PLAN_PASSIVE_EXPOSURE_BREACH', planId: ethPlan.planId }]),
    false,
  )
  const leadBeforePassive = leadFollowups.length
  const subPromptsBeforePassive = subagentPrompts.length
  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-lead',
    planId: ethPlan.planId,
    priority: 'CRITICAL',
    summary: 'ETH 被动漂移超单币敞口',
    detail: { event: 'PLAN_PASSIVE_EXPOSURE_BREACH', planId: ethPlan.planId },
  })
  await app.hooks.processOutbox(Date.now() + 10)
  assert.equal(leadFollowups.length, leadBeforePassive, 'PLAN_PASSIVE_EXPOSURE_BREACH should be handled by Plan Subagent without waking Lead')
  assert.equal(subagentPrompts.length, subPromptsBeforePassive + 1)

  // 3) Issue #3a: `kind="order"` with `spec.planId` cross-symbol mismatch & `hook_manage(action="resume")` on terminal planId MUST be rejected!
  await assert.rejects(
    app.query(
      'hook_manage',
      {
        action: 'create',
        kind: 'order',
        symbol: 'BTCUSDC',
        spec: { planId: ethPlan.planId, events: ['filled'] },
        prompt: 'mismatched order hook symbol',
      },
      { sessionId: 'sess-lead' },
    ),
    /不一致/,
  )

  const btcRealPlan = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 300,
      stopLossPrice: 76500,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'BTC market plan to test resume guard after close',
    },
    { sessionId: 'sess-lead' },
  )
  const btcBoundHook = await app.query(
    'hook_manage',
    {
      action: 'create',
      planId: btcRealPlan.planId,
      kind: 'price',
      symbol: 'BTCUSDC',
      spec: { rule: 'below', threshold: 73000 },
      prompt: 'BTC bound hook to test resume after close',
    },
    { sessionId: 'sess-lead' },
  )
  await app.query('hook_manage', { action: 'pause', id: btcBoundHook.hook.id }, { sessionId: 'sess-lead' })
  await app.query('trade_plan', { action: 'close', planId: btcRealPlan.planId }, { sessionId: 'sess-lead' })
  assert.equal(app.plans.getPlan(btcRealPlan.planId)?.status, 'CLOSED')

  await assert.rejects(
    app.query('hook_manage', { action: 'resume', id: btcBoundHook.hook.id }, { sessionId: 'sess-lead' }),
    /已处于终态.*禁止恢复/,
  )

  // 4) Anti-reverse-wakeup guard: both initial & follow-up subagent prompts must explicitly forbid routine `send_message` to `lead`
  const closedBtcRecord = app.plans.getPlan(btcRealPlan.planId)!
  const initPrompt = buildInitialPlanSubagentPrompt(closedBtcRecord, 'test-payload', true)
  const followupNormal = buildFollowupPlanSubagentPrompt(closedBtcRecord, 'test-payload', false)
  const followupFinal = buildFollowupPlanSubagentPrompt(closedBtcRecord, 'test-payload', true)
  for (const pText of [initPrompt, followupNormal, followupFinal]) {
    assert.match(pText, /严禁调用 send_message/, 'Subagent prompt must explicitly override DSH <system-reminder> send_message instruction!')
  }
})

test('[PlanSubagent-8] Option A 生命周期全链路回传主交易员 (Lead)：异步入场/阶梯合并、分批减仓禁伪造入场唤醒、全撤单路径、对账结清与终态单次幂等', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-opt-a-'))
  seedStrategyWorkspace(dir)
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  await app.paperUm.reset(6000)
  app.risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      cooldownMs: 0,
      maxRiskPerTradeUsdt: 150,
      maxSymbolExposureUsdt: 2500,
      maxTotalExposureUsdt: 5000,
      maxLeverage: 10,
      maxConcurrentPositions: 4,
      symbolWhitelist: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC', 'BNBUSDC'],
      strategyWorkspacePath: dir,
    },
    { connected: false },
  )

  const quotes: Record<string, number> = { BTCUSDC: 75000, ETHUSDC: 2400, SOLUSDC: 150 }
  mockFourCoinPaperQuotes(t, app, quotes)

  const leadFollowups: any[] = []
  const leadAgent = {
    id: 'sess-lead',
    status: 'idle',
    session: { id: 'sess-lead' },
    inbox: { nextTurn: [], nextStep: [] },
    followup: (m: any) => leadFollowups.push(m),
  }
  const subagentMessages: { childId: string; text: string }[] = []
  const resident = new Map<string, any>()

  app.hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') return { get: (sid: string) => (sid === 'sess-lead' ? leadAgent : undefined) }
      if (svc === 'sessions') return { flush: async () => true }
      if (svc === 'subagents') {
        return {
          manager: {
            resident,
            async deliverPrompt(targetSessionId: string, content: any[]) {
              subagentMessages.push({
                childId: targetSessionId,
                text: String(content?.[0]?.text || ''),
              })
              return { status: 'queued', childSessionId: targetSessionId }
            },
          },
          getProvider: () => ({ id: 'spawn' }),
          rootOf: (ag: any) => (ag?.isChild ? leadAgent : ag),
          async startActivation(opts: any) {
            const childId = `child-${opts.name}`
            const act = {
              childId,
              path: `lead/${opts.name}`,
              delivery: opts.delivery,
              handle: { agent: { id: childId, status: 'idle', session: { id: childId }, isChild: true } },
              result: { promise: Promise.resolve({ status: 'completed' }) },
            }
            resident.set(childId, act)
            subagentMessages.push({ childId, text: String(opts.prompt || '') })
            return {
              childId,
              name: opts.name,
              result: act.result.promise,
              dispose: () => {
                resident.delete(childId)
              },
            }
          },
        }
      }
      return undefined
    },
  })

  const flushAll = async () => {
    await new Promise((r) => setTimeout(r, 280))
    await app.hooks.processOutbox(Date.now() + 500)
  }
  const latestLeadText = () => String(leadFollowups.at(-1)?.content?.[0]?.text || '')

  // 1) Sync Lead MARKET open -> routes initialSyncFill PLAN_PROTECTED to Subagent (0 Lead self-wakeups); Lead direct MARKET close -> 0 Lead self-wakeups
  const btcSync = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 300,
      stopLossPrice: 76500,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Sync market open check',
    },
    { sessionId: 'sess-lead' },
  )
  await flushAll()
  assert.equal(leadFollowups.length, 0, 'Sync Lead open(MARKET) must NOT self-wake Lead!')
  assert.ok(app.plans.getPlan(btcSync.planId)?.managerSessionId, 'Sync open(MARKET) must bootstrap Plan Subagent')
  await app.query('trade_plan', { action: 'close', planId: btcSync.planId, type: 'MARKET' }, { sessionId: 'sess-lead' })
  await flushAll()
  assert.equal(leadFollowups.length, 0, 'Lead calling close(MARKET) directly must NOT self-wake Lead!')

  // 2) Async resting LIMIT fill -> wakes Lead with PLAN_PROTECTED; partial LIMIT close -> wakes Lead with PLAN_PARTIAL_CLOSE_FILLED (NO bogus PLAN_PROTECTED); full LIMIT close + duplicate WS -> 1 PLAN_ACTIVE_CLOSE_FILLED
  const ethLimit = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 2450,
      leverage: 5,
      quantity: '0.100',
      stopLossPrice: 2520,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Async limit fill & partial/full limit close check',
    },
    { sessionId: 'sess-lead' },
  )
  const ethRec0 = app.plans.getPlan(ethLimit.planId)!
  assert.ok(ethRec0.entryClientId)
  quotes.ETHUSDC = 2455
  await app.paperUm.tick()
  quotes.ETHUSDC = 2400
  await flushAll()
  assert.equal(leadFollowups.length, 1, 'Async resting LIMIT fill MUST wake Lead!')
  assert.match(latestLeadText(), /PLAN_PROTECTED/)

  // Place partial LIMIT close (0.040 / 0.100) and fill via paperUm.tick()
  await app.query(
    'trade_plan',
    { action: 'close', planId: ethLimit.planId, type: 'LIMIT', price: 2390, quantity: '0.040' },
    { sessionId: 'sess-lead' },
  )
  const ethPartialWorking = app.plans.getPlan(ethLimit.planId)!
  assert.ok(ethPartialWorking.closeClientId)
  quotes.ETHUSDC = 2388
  await app.paperUm.tick()
  await flushAll()
  assert.equal(leadFollowups.length, 2, 'Async partial LIMIT close fill MUST wake Lead once!')
  assert.match(latestLeadText(), /PLAN_PARTIAL_CLOSE_FILLED/)
  assert.doesNotMatch(latestLeadText(), /PLAN_PROTECTED|入场成交/, 'SL resize after partial close must NEVER emit bogus entry fill notice!')

  // Place remaining full LIMIT close (0.060) + duplicate WS FILLED event -> strictly 1 terminal wakeup!
  await app.query(
    'trade_plan',
    { action: 'close', planId: ethLimit.planId, type: 'LIMIT', price: 2380 },
    { sessionId: 'sess-lead' },
  )
  const ethFullCloseWorking = app.plans.getPlan(ethLimit.planId)!
  const dupFullCloseEv = {
    env: 'paper' as const,
    accountKey: 'paper:default',
    symbol: 'ETHUSDC',
    orderId: ethFullCloseWorking.closeOrderId,
    clientOrderId: ethFullCloseWorking.closeClientId,
    isAlgo: false,
    side: 'BUY' as const,
    positionSide: 'BOTH' as const,
    orderType: 'LIMIT',
    status: 'FILLED' as const,
    origQty: '0.060',
    executedQty: '0.060',
    avgPrice: '2380',
    price: '2380',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '4.2',
    feeUsdt: '0.03',
    eventTime: Date.now(),
  }
  quotes.ETHUSDC = 2378
  await app.paperUm.tick()
  await app.plans.handleOrderEvent(dupFullCloseEv)
  quotes.ETHUSDC = 2400
  await flushAll()
  assert.equal(app.plans.getPlan(ethLimit.planId)?.status, 'CLOSED')
  assert.equal(leadFollowups.length, 3, 'Duplicate terminal WS events must emit strictly 1 terminal wakeup to Lead!')
  assert.match(latestLeadText(), /PLAN_ACTIVE_CLOSE_FILLED/)

  // 3) Multi-slice ZONE_LADDER rapid fills coalesce in-place into 1 cumulative PLAN_PROTECTED wakeup + child slice kind="order" hook matching + sidebar closePlan wakeup
  const solLadder = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'SOLUSDC',
      side: 'SHORT',
      executionMode: 'ZONE_LADDER',
      entryZone: { low: 156, high: 158, slices: 2 },
      leverage: 5,
      quantity: '1.000',
      stopLossPrice: 164,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'SOL 2-slice zone ladder coalescing & child order hook test',
    },
    { sessionId: 'sess-lead' },
  )
  const solOrderHook = await app.query(
    'hook_manage',
    {
      action: 'create',
      planId: solLadder.planId,
      kind: 'order',
      symbol: 'SOLUSDC',
      once: false,
      cooldownSec: 0,
      spec: { planId: solLadder.planId, events: ['filled'] },
      prompt: 'SOL 阶梯子单成交盯盘',
    },
    { sessionId: 'sess-lead' },
  )
  const entrySlices = app.plans.listPlanOrders(solLadder.planId).filter((o) => o.role === 'ENTRY')
  assert.equal(entrySlices.length, 2, 'ZONE_LADDER should persist 2 child ENTRY slices in quant_plan_orders')

  // Tick paperUm through the [156, 158] ladder zone so both child slices fill natively in paperUm & fire order events
  quotes.SOLUSDC = 159
  await app.paperUm.tick()
  quotes.SOLUSDC = 150
  await flushAll()
  assert.equal(app.hooks.getHook(solOrderHook.hook.id)?.triggerCount, 2, 'kind="order" hook must match ALL ZONE_LADDER child slices!')
  assert.equal(leadFollowups.length, 4, 'Rapid multi-slice ZONE_LADDER fills must coalesce into 1 Lead wakeup!')
  assert.match(latestLeadText(), /"filledQty":\s*"1"/, 'Coalesced PLAN_PROTECTED must carry cumulative filledQty="1"')

  // Non-Lead (sidebar/panel, no sessionId) closePlan -> must wake Lead!
  await app.query('trade_plan', { action: 'close', planId: solLadder.planId, type: 'MARKET' })
  await flushAll()
  assert.equal(app.plans.getPlan(solLadder.planId)?.status, 'CLOSED')
  assert.equal(leadFollowups.length, 5, 'Sidebar/panel closePlan must wake Lead!')
  assert.match(latestLeadText(), /PLAN_ACTIVE_CLOSE_FILLED/)

  // 4) All Cancel / Abort Paths + Reconciled External Flatten (PLAN_RECONCILED_CLOSED)
  // 4a) External exchange CANCELED (0 fill) -> PLAN_ENTRY_CANCELED
  const extZero = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 2460,
      leverage: 5,
      quantity: '0.050',
      stopLossPrice: 2520,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'External zero-fill cancel check',
    },
    { sessionId: 'sess-lead' },
  )
  const extZeroRec = app.plans.getPlan(extZero.planId)!
  await app.paperUm.cancelOrder({
    symbol: 'ETHUSDC',
    orderId: extZeroRec.entryOrderId,
    clientOrderId: extZeroRec.entryClientId,
    isAlgo: false,
  })
  await flushAll()
  assert.equal(app.plans.getPlan(extZero.planId)?.status, 'CANCELED')
  assert.equal(leadFollowups.length, 6, 'External 0-fill order cancellation MUST wake Lead!')
  assert.match(latestLeadText(), /PLAN_ENTRY_CANCELED/)

  // 4b) External exchange CANCELED after partial fill -> PLAN_PARTIAL_REMAINDER_CANCELED, followed by external manual flatten reconcile -> PLAN_RECONCILED_CLOSED
  const extPart = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 2460,
      leverage: 5,
      quantity: '0.100',
      stopLossPrice: 2520,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'External partial remainder cancel & external flatten reconcile check',
    },
    { sessionId: 'sess-lead' },
  )
  const extPartRec = app.plans.getPlan(extPart.planId)!
  await app.plans.handleOrderEvent({
    env: 'paper',
    accountKey: 'paper:default',
    symbol: 'ETHUSDC',
    orderId: extPartRec.entryOrderId,
    clientOrderId: extPartRec.entryClientId,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'BOTH',
    orderType: 'LIMIT',
    status: 'PARTIALLY_FILLED',
    origQty: '0.100',
    executedQty: '0.040',
    avgPrice: '2460',
    price: '2460',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0.02',
    eventTime: Date.now(),
  })
  await flushAll()
  assert.equal(leadFollowups.length, 7) // async PLAN_PROTECTED for 0.040

  await app.paperUm.cancelOrder({
    symbol: 'ETHUSDC',
    orderId: extPartRec.entryOrderId,
    clientOrderId: extPartRec.entryClientId,
    isAlgo: false,
  })
  await flushAll()
  assert.equal(app.plans.getPlan(extPart.planId)?.status, 'PROTECTED')
  assert.equal(leadFollowups.length, 8, 'External remainder cancel on partially filled plan MUST wake Lead!')
  assert.match(latestLeadText(), /PLAN_PARTIAL_REMAINDER_CANCELED/)

  // Simulate external manual flatten while WS was offline: mock exchange position flat >15s after protection, run 2 reconciles
  app.store.db
    .prepare(`UPDATE quant_plans SET last_protected_at=?, last_exposure_add_at=0 WHERE plan_id=?`)
    .run(Date.now() - 25_000, extPart.planId)
  const origGetSnap = app.paperUm.getAccountSnapshot.bind(app.paperUm)
  let mockFlatPositions = true
  t.mock.method(app.paperUm, 'getAccountSnapshot', async (...args: any[]) => {
    const snap = await origGetSnap(...args)
    return mockFlatPositions ? { ...snap, positions: [] } : snap
  })
  await app.query('trade_plan', { action: 'reconcile' }, { sessionId: 'sess-lead' })
  await app.query('trade_plan', { action: 'reconcile' }, { sessionId: 'sess-lead' })
  mockFlatPositions = false
  await flushAll()
  assert.equal(app.plans.getPlan(extPart.planId)?.status, 'CLOSED')
  assert.equal(app.plans.getPlan(extPart.planId)?.closeReason, 'RECONCILED_POSITION_FLAT')
  assert.equal(leadFollowups.length, 9, 'Reconciled external flatten MUST wake Lead with PLAN_RECONCILED_CLOSED!')
  assert.match(latestLeadText(), /PLAN_RECONCILED_CLOSED/)

  // 4c) Sidebar/subagent cancelPlan wakes Lead, whereas Lead direct cancelPlan does NOT self-wake
  const sideCancelPlan = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 76000,
      leverage: 5,
      quoteUsdt: 200,
      stopLossPrice: 77200,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Sidebar cancel wakeup check',
    },
    { sessionId: 'sess-lead' },
  )
  await app.query('trade_plan', { action: 'cancel', planId: sideCancelPlan.planId })
  await flushAll()
  assert.equal(leadFollowups.length, 10, 'Sidebar cancelPlan MUST wake Lead!')
  assert.match(latestLeadText(), /PLAN_ENTRY_CANCELED/)

  const leadCancelPlan = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 76000,
      leverage: 5,
      quoteUsdt: 200,
      stopLossPrice: 77200,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Lead self-cancel silent check',
    },
    { sessionId: 'sess-lead' },
  )
  await app.query('trade_plan', { action: 'cancel', planId: leadCancelPlan.planId }, { sessionId: 'sess-lead' })
  await flushAll()
  assert.equal(leadFollowups.length, 10, 'Lead calling cancel directly must NOT self-wake!')

  // 4d) Algo TRIGGER_BAND gap/worst-price abort -> wakes Lead
  const solTrig = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'SOLUSDC',
      side: 'SHORT',
      executionMode: 'TRIGGER_BAND',
      trigger: { mode: 'BREAKOUT', triggerPrice: 149, requireNonToxic: false },
      entryBand: { worstPrice: 148.5, execMode: 'LIMIT_IOC' },
      leverage: 5,
      quoteUsdt: 180,
      stopLossPrice: 154,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Trigger gap abort check',
    },
    { sessionId: 'sess-lead' },
  )
  quotes.SOLUSDC = 145.5 // Gaps below worstPrice 148.5!
  await app.plans.tick()
  await flushAll()
  assert.equal(app.plans.getPlan(solTrig.planId)?.status, 'CANCELED')
  assert.equal(leadFollowups.length, 11, 'Algo trigger gap/worstPrice abort MUST wake Lead!')
  assert.match(latestLeadText(), /PLAN_TRIGGER_GAP_ABORTED|PLAN_ALGO_ENTRY_ABORTED/)
})

test('[PlanSubagent-9] Turn 2+ manager.deliverPrompt(crypto-hook) 优先 + ACTIVATION_CLOSING 等待重试、归档会话迁移 + delivery-unavailable 重拉、Bootstrap 兜底自检与空仓 SIGNAL 到期巡检', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-proto-'))
  seedStrategyWorkspace(dir)
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  await app.paperUm.reset(5000)
  app.risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      cooldownMs: 0,
      maxRiskPerTradeUsdt: 120,
      maxSymbolExposureUsdt: 2000,
      maxTotalExposureUsdt: 4000,
      maxLeverage: 10,
      maxConcurrentPositions: 4,
      symbolWhitelist: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC', 'BNBUSDC'],
      strategyWorkspacePath: dir,
    },
    { connected: false },
  )

  const quotes: Record<string, number> = { BTCUSDC: 75000, ETHUSDC: 2400, SOLUSDC: 150 }
  mockFourCoinPaperQuotes(t, app, quotes)

  const archivedSessionIds: string[] = []
  const oldLeadFollowups: any[] = []
  const newLeadFollowups: any[] = []
  const oldLeadAgent = {
    id: 'sess-old-lead',
    status: 'idle',
    session: { id: 'sess-old-lead' },
    inbox: { nextTurn: [], nextStep: [] },
    followup: (m: any) => oldLeadFollowups.push(m),
  }
  const newLeadAgent = {
    id: 'sess-new-lead',
    status: 'idle',
    session: { id: 'sess-new-lead' },
    inbox: { nextTurn: [], nextStep: [] },
    followup: (m: any) => newLeadFollowups.push(m),
  }

  const resident = new Map<string, any>()
  const spawnRecords: { childId: string; parentId: string; name: string }[] = []
  const deliverPromptCalls: any[] = []
  let remotePromptCalled = 0
  let simulateClosingOnce = false
  let simulateDeadRootOnce = false

  app.hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'workspaceRegistry') return { archivedSessionIds }
      if (svc === 'agents') {
        return {
          get: (sid: string) =>
            sid === 'sess-old-lead' && !archivedSessionIds.includes('sess-old-lead')
              ? oldLeadAgent
              : sid === 'sess-new-lead'
                ? newLeadAgent
                : undefined,
        }
      }
      if (svc === 'sessions') return { flush: async () => true }
      if (svc === 'subagents') {
        return {
          manager: {
            resident,
            async deliverPrompt(targetSessionId: string, content: any[], opts: any) {
              if (simulateClosingOnce) {
                simulateClosingOnce = false
                const act = resident.get(targetSessionId)
                if (act) {
                  act.closing = new Promise<void>((r) => setTimeout(r, 25))
                }
                throw Object.assign(new Error('subagent activation is closing'), { code: 'ACTIVATION_CLOSING' })
              }
              if (simulateDeadRootOnce) {
                simulateDeadRootOnce = false
                throw Object.assign(new Error('subagent tree root is not live'), {
                  code: 'subagent/delivery-unavailable',
                  data: { code: 'CONTINUATION_UNAVAILABLE' },
                })
              }
              deliverPromptCalls.push({ targetSessionId, content, ...(opts || {}) })
              return { status: 'queued', childSessionId: targetSessionId }
            },
          },
          getProvider: () => ({ id: 'spawn' }),
          rootOf: (ag: any) => (ag?.isChild ? newLeadAgent : ag),
          async startActivation(opts: any) {
            const childId = `child-${spawnRecords.length + 1}-${opts.name}`
            const parentId = String(opts.parent?.session?.id ?? opts.parent?.id ?? '')
            spawnRecords.push({ childId, parentId, name: opts.name })
            const act: any = {
              childId,
              path: `lead/${opts.name}`,
              delivery: opts.delivery,
              handle: { agent: { id: childId, status: 'idle', session: { id: childId }, isChild: true } },
              result: { promise: Promise.resolve({ status: 'completed' }) },
            }
            resident.set(childId, act)
            return {
              childId,
              name: opts.name,
              result: act.result.promise,
              dispose: () => {
                resident.delete(childId)
              },
            }
          },
          async prompt() {
            remotePromptCalled += 1
            return { status: 'accepted' }
          },
        }
      }
      return undefined
    },
  })

  const flushAll = async () => {
    await new Promise((r) => setTimeout(r, 280))
    await app.hooks.processOutbox(Date.now() + 500)
  }

  // 1) Open MARKET plan under sess-old-lead -> spawns child-1; Turn 2 uses manager.deliverPrompt with source.kind='crypto-hook' & survives ACTIVATION_CLOSING!
  const ethPlan = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 240,
      stopLossPrice: 2480,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'ETH Turn 2+ deliverPrompt & archived migration test',
    },
    { sessionId: 'sess-old-lead' },
  )
  await flushAll()
  const firstChildId = app.plans.getPlan(ethPlan.planId)!.managerSessionId
  assert.ok(firstChildId)
  assert.equal(spawnRecords.length, 1)
  assert.equal(spawnRecords[0].parentId, 'sess-old-lead')

  // Turn 2: simulate `ACTIVATION_CLOSING` race during watchLocalSettlement -> must wait on act.closing & succeed via manager.deliverPrompt!
  simulateClosingOnce = true
  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-old-lead',
    planId: ethPlan.planId,
    priority: 'TRADE',
    summary: '[行情 Hook] ETHUSDC +1R 推保本检查',
    detail: { hookId: 'hk_eth_1r', planId: ethPlan.planId, kind: 'price', symbol: 'ETHUSDC' },
  })
  await flushAll()
  assert.equal(remotePromptCalled, 0, 'Must prefer internal manager.deliverPrompt over @Remote subagents.prompt!')
  assert.equal(deliverPromptCalls.length, 1, 'ACTIVATION_CLOSING must wait and retry deliverPrompt on existing child')
  assert.equal(deliverPromptCalls[0].targetSessionId, firstChildId)
  assert.equal(deliverPromptCalls[0].source?.kind, 'crypto-hook', 'Turn 2+ subagent prompt must carry source.kind="crypto-hook"!')
  assert.equal(deliverPromptCalls[0].source?.form, 'notice')
  assert.equal(spawnRecords.length, 1, 'ACTIVATION_CLOSING retry must NOT spawn a duplicate subagent!')

  // 2) Archive `sess-old-lead`, switch active Lead to `sess-new-lead`, and simulate `subagent/delivery-unavailable` on dead root tree
  archivedSessionIds.push('sess-old-lead')
  app.hooks.noteActiveSession('sess-new-lead', 'paper', 'paper:default')
  simulateDeadRootOnce = true

  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-old-lead',
    planId: ethPlan.planId,
    priority: 'TRADE',
    summary: '[行情 Hook] ETHUSDC +2R 追踪止损检查',
    detail: { hookId: 'hk_eth_2r', planId: ethPlan.planId, kind: 'price', symbol: 'ETHUSDC' },
  })
  await flushAll()
  assert.equal(app.plans.getPlan(ethPlan.planId)?.sessionId, 'sess-new-lead', 'Plan Lead sessionId must auto-migrate away from archived session!')
  assert.equal(spawnRecords.length, 2, 'subagent/delivery-unavailable must respawn a fresh replacement subagent!')
  assert.equal(spawnRecords[1].parentId, 'sess-new-lead', 'Replacement subagent must bind to the new live Lead session!')
  assert.notEqual(app.plans.getPlan(ethPlan.planId)?.managerSessionId, firstChildId)

  // Lifecycle notice stamped with archived `sess-old-lead` must ALSO migrate to `sess-new-lead` instead of dying in paused_archived!
  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-old-lead',
    planId: ethPlan.planId,
    priority: 'TRADE',
    summary: '[计划止盈平仓] ETHUSDC SHORT 触发止盈结清',
    detail: { event: 'PLAN_TAKE_PROFIT_CLOSED', planId: ethPlan.planId, symbol: 'ETHUSDC' },
  })
  await flushAll()
  assert.equal(newLeadFollowups.length, 1, 'TRADE lifecycle notice targeting archived Lead MUST migrate and wake sess-new-lead!')
  assert.match(String(newLeadFollowups[0]?.content?.[0]?.text || ''), /PLAN_TAKE_PROFIT_CLOSED/)
  await app.query('trade_plan', { action: 'close', planId: ethPlan.planId, type: 'MARKET' }, { sessionId: 'sess-new-lead' })

  // 3) `runSubagentBootstrapCheck`: Resting LIMIT plan with 0 `planId` hooks auto-spawns monitoring subagent without waking Lead!
  const btcBare = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 76000,
      leverage: 5,
      quoteUsdt: 250,
      stopLossPrice: 77200,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Bare LIMIT plan without companion hooks',
    },
    { sessionId: 'sess-new-lead' },
  )
  assert.equal(app.plans.getPlan(btcBare.planId)?.managerSessionId, '')
  const bootstrapped = app.hooks.runSubagentBootstrapCheck(btcBare.planId, 'open')
  assert.equal(bootstrapped, true, 'runSubagentBootstrapCheck must detect 0 active planId hooks and enqueue bootstrap')
  await flushAll()
  assert.ok(app.plans.getPlan(btcBare.planId)?.managerSessionId, 'PLAN_SUBAGENT_BOOTSTRAP must spawn dedicated Plan Subagent!')
  assert.equal(newLeadFollowups.length, 1, 'PLAN_SUBAGENT_BOOTSTRAP must route strictly to Subagent (0 Lead wakeups)')
  await app.query('trade_plan', { action: 'cancel', planId: btcBare.planId }, { sessionId: 'sess-new-lead' })

  // 4) Empty-SIGNAL Expiry Anti-Coma Watchdog (`HOOK_WATCHDOG_EMPTY`): fires once when last root SIGNAL hook expires, debounced 30m
  const rootSig = await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'BTCUSDC',
      priority: 'SIGNAL',
      once: true,
      expiresInSec: 60,
      spec: { rule: 'above', threshold: 78000 },
      prompt: 'BTC 空仓观察哨',
    },
    { sessionId: 'sess-new-lead' },
  )
  app.store.db.prepare(`UPDATE quant_hooks SET expires_at=? WHERE id=?`).run(Date.now() - 1000, rootSig.hook.id)
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 3500)
  assert.equal(app.hooks.getHook(rootSig.hook.id)?.status, 'expired')
  assert.equal(newLeadFollowups.length, 2, 'Expiring the last root SIGNAL hook in autonomous mode must trigger HOOK_WATCHDOG_EMPTY!')
  assert.match(String(newLeadFollowups[1]?.content?.[0]?.text || ''), /HOOK_WATCHDOG_EMPTY/)

  // Immediate second expiry within 30m window must be debounced (0 extra wakeups)
  const rootSig2 = await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'ETHUSDC',
      priority: 'SIGNAL',
      once: true,
      expiresInSec: 60,
      spec: { rule: 'above', threshold: 2600 },
      prompt: 'ETH 空仓观察哨',
    },
    { sessionId: 'sess-new-lead' },
  )
  app.store.db.prepare(`UPDATE quant_hooks SET expires_at=? WHERE id=?`).run(Date.now() - 1000, rootSig2.hook.id)
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(newLeadFollowups.length, 2, '30m debounce must prevent repeated HOOK_WATCHDOG_EMPTY spam!')
})

test('[PlanSubagent-10] 四项深度补漏回归：SMART_GTX 市价兜底唤醒 + 看门狗削峰禁双发、Bootstrap 挂单旧哨兵换仓唤醒 + >8s 首轮运行防重推、主会话忙时 inbox.replace 就地合并三档梯队、换班归档 SIGNAL 自动接管与满仓免空仓巡检', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-4deep-'))
  seedStrategyWorkspace(dir)
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  await app.paperUm.reset(6000)
  app.risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      cooldownMs: 0,
      aiDecisionTimeoutSec: 10,
      maxRiskPerTradeUsdt: 150,
      maxSymbolExposureUsdt: 2500,
      maxTotalExposureUsdt: 5000,
      maxLeverage: 10,
      maxConcurrentPositions: 4,
      symbolWhitelist: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC'],
      strategyWorkspacePath: dir,
    },
    { connected: false },
  )

  const quotes: Record<string, number> = { BTCUSDC: 75000, ETHUSDC: 2400, SOLUSDC: 150 }
  mockFourCoinPaperQuotes(t, app, quotes)

  const archivedSessionIds: string[] = []
  const makeRealisticLeadAgent = (sid: string) => {
    const nextTurn: any[] = []
    const claimedTurns: any[] = []
    const ag: any = {
      id: sid,
      status: 'idle',
      session: { id: sid },
      nextTurn,
      claimedTurns,
      inbox: {
        get nextTurn() {
          return nextTurn
        },
        nextStep: [],
        replace(msgId: string, newMsg: any): boolean {
          const idx = nextTurn.findIndex((m) => m.id === msgId)
          if (idx < 0) return false
          nextTurn.splice(idx, 1, newMsg)
          return true
        },
        remove(msgId: string): boolean {
          const idx = nextTurn.findIndex((m) => m.id === msgId)
          if (idx < 0) return false
          nextTurn.splice(idx, 1)
          return true
        },
      },
      followup(msg: any) {
        if (ag.status === 'idle') {
          claimedTurns.push(msg)
        } else {
          nextTurn.push(msg)
        }
      },
    }
    return ag
  }

  const lead1 = makeRealisticLeadAgent('sess-shift-1')
  const lead2 = makeRealisticLeadAgent('sess-shift-2')
  const resident = new Map<string, any>()
  const subagentDeliveries: { childId: string; text: string }[] = []
  let keepNextSpawnRunning = false

  app.hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'workspaceRegistry') return { archivedSessionIds }
      if (svc === 'agents') {
        return {
          get: (sid: string) => {
            if (sid === 'sess-shift-1' && !archivedSessionIds.includes('sess-shift-1')) return lead1
            if (sid === 'sess-shift-2') return lead2
            return undefined
          },
        }
      }
      if (svc === 'sessions') return { flush: async () => true }
      if (svc === 'subagents') {
        return {
          manager: {
            resident,
            async deliverPrompt(targetSessionId: string, content: any[]) {
              subagentDeliveries.push({
                childId: targetSessionId,
                text: String(content?.[0]?.text || ''),
              })
              return { status: 'queued', childSessionId: targetSessionId }
            },
          },
          getProvider: () => ({ id: 'spawn' }),
          rootOf: (ag: any) => (ag?.isChild ? (archivedSessionIds.includes('sess-shift-1') ? lead2 : lead1) : ag),
          async startActivation(opts: any) {
            const childId = `child-${opts.name}`
            const isRunning = keepNextSpawnRunning
            keepNextSpawnRunning = false
            const act: any = {
              childId,
              path: `lead/${opts.name}`,
              delivery: opts.delivery,
              handle: {
                agent: {
                  id: childId,
                  status: isRunning ? 'running' : 'idle',
                  session: { id: childId },
                  isChild: true,
                },
              },
              result: { promise: isRunning ? new Promise(() => {}) : Promise.resolve({ status: 'completed' }) },
            }
            resident.set(childId, act)
            subagentDeliveries.push({ childId, text: String(opts.prompt?.[0]?.text || '') })
            return {
              childId,
              name: opts.name,
              result: act.result.promise,
              dispose: () => {
                resident.delete(childId)
              },
            }
          },
        }
      }
      return undefined
    },
  })

  const flushAll = async () => {
    await new Promise((r) => setTimeout(r, 280))
    await app.hooks.processOutbox(Date.now() + 500)
  }

  // =========================================================================
  // 1a) Issue #1a: SMART_GTX close timing out to SMART_GTX_MARKET_FALLBACK MUST wake Lead!
  // =========================================================================
  const ethSmartClose = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 240,
      stopLossPrice: 2480,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'SMART_GTX market fallback close notification test',
    },
    { sessionId: 'sess-shift-1' },
  )
  await flushAll()
  assert.equal(lead1.claimedTurns.length, 0)

  await app.query(
    'trade_plan',
    {
      action: 'close',
      planId: ethSmartClose.planId,
      execMode: 'SMART_GTX',
      chaseWaitSec: 1,
      maxChases: 0,
      marketFallback: true,
    },
    { sessionId: 'sess-shift-1' },
  )
  assert.equal(app.plans.getPlan(ethSmartClose.planId)?.status, 'PROTECTED', 'Initial GTX close order should rest')

  // Advance past chaseWaitSec (maxChases=0 -> shouldMarketFinish=true -> SMART_GTX_MARKET_FALLBACK)
  await app.plans.stepSinglePlanAlgo(ethSmartClose.planId, Date.now() + 5000)
  await flushAll()
  assert.equal(app.plans.getPlan(ethSmartClose.planId)?.status, 'CLOSED')
  assert.equal(app.plans.getPlan(ethSmartClose.planId)?.closeReason, 'SMART_GTX_MARKET_FALLBACK')
  assert.equal(lead1.claimedTurns.length, 1, 'SMART_GTX_MARKET_FALLBACK synchronous market fill MUST wake Lead!')
  assert.match(String(lead1.claimedTurns[0]?.content?.[0]?.text || ''), /PLAN_ACTIVE_CLOSE_FILLED/)

  // =========================================================================
  // 1b) Issue #1b: enforceExpiredRiskWatchdog trim/flatten MUST NOT double-fire TRADE + CRITICAL!
  // =========================================================================
  const btcWatchdog = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 600,
      stopLossPrice: 76500,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Watchdog trim dedupe test',
    },
    { sessionId: 'sess-shift-1' },
  )
  await flushAll()
  const beforeWdCount = lead1.claimedTurns.length

  // Tighten maxSymbolExposureUsdt to 300 so 600 USDT BTC position breaches by 300 USDT, and expire riskDecisionDeadlineAt
  app.risk.updateFromPanel({ maxSymbolExposureUsdt: 300, aiDecisionTimeoutSec: 10 }, { connected: false })
  app.store.db
    .prepare(`UPDATE quant_plans SET risk_breach_reason=?, risk_decision_deadline_at=? WHERE plan_id=?`)
    .run('单币种敞口超限', Date.now() - 2000, btcWatchdog.planId)
  await app.plans.tick()
  await flushAll()

  const wdMessages = lead1.claimedTurns.slice(beforeWdCount)
  assert.equal(
    wdMessages.length,
    1,
    `Watchdog excess trim must emit ONLY 1 CRITICAL alert (got ${wdMessages.length}, zero duplicate TRADE PLAN_PARTIAL_CLOSE_FILLED!)`,
  )
  assert.match(String(wdMessages[0]?.content?.[0]?.text || ''), /优先级=CRITICAL/)
  assert.doesNotMatch(String(wdMessages[0]?.content?.[0]?.text || ''), /PLAN_PARTIAL_CLOSE_FILLED|PLAN_ACTIVE_CLOSE_FILLED/)
  app.risk.updateFromPanel({ maxSymbolExposureUsdt: 2500 }, { connected: false })
  await app.query('trade_plan', { action: 'close', planId: btcWatchdog.planId, type: 'MARKET' }, { sessionId: 'sess-shift-1' })
  await flushAll()

  // 1c) Watchdog `catch (trimErr)` network-timeout recovery (both partial trim AND full flatten):
  // When `placeReduceOrder` executes on exchange but throws network timeout, `queryOrder` recovery MUST still emit CRITICAL
  // (never zero-wakeup on full flatten, and never bogus `PLAN_PROTECTED` "入场成交" on partial trim!)
  const origPlaceReduce = app.paperUm.placeReduceOrder.bind(app.paperUm)
  let throwTimeoutAfterExecCount = 0
  t.mock.method(app.paperUm, 'placeReduceOrder', async (req: any) => {
    const res = await origPlaceReduce(req)
    if (throwTimeoutAfterExecCount > 0 && String(req.clientOrderId || '').startsWith('dshWTR')) {
      throwTimeoutAfterExecCount -= 1
      throw Error('Simulated -1007 network timeout after exchange filled watchdog order')
    }
    return res
  })

  // Partial trim under `catch (trimErr)` -> 1 CRITICAL alert, 0 bogus PLAN_PROTECTED
  const btcWdTimeoutTrim = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 600,
      stopLossPrice: 76500,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Watchdog catch(trimErr) partial trim test',
    },
    { sessionId: 'sess-shift-1' },
  )
  await flushAll()
  const beforeCatchTrim = lead1.claimedTurns.length
  throwTimeoutAfterExecCount = 1
  app.risk.updateFromPanel({ maxSymbolExposureUsdt: 300, aiDecisionTimeoutSec: 10 }, { connected: false })
  app.store.db
    .prepare(`UPDATE quant_plans SET risk_breach_reason=?, risk_decision_deadline_at=? WHERE plan_id=?`)
    .run('单币种敞口超限', Date.now() - 2000, btcWdTimeoutTrim.planId)
  await app.plans.tick()
  await flushAll()
  const catchTrimMsgs = lead1.claimedTurns.slice(beforeCatchTrim)
  assert.equal(catchTrimMsgs.length, 1, 'Watchdog catch(trimErr) partial trim recovery must emit 1 CRITICAL alert')
  assert.match(String(catchTrimMsgs[0]?.content?.[0]?.text || ''), /优先级=CRITICAL/)
  assert.match(String(catchTrimMsgs[0]?.content?.[0]?.text || ''), /看门狗精准削峰完成/)
  assert.doesNotMatch(String(catchTrimMsgs[0]?.content?.[0]?.text || ''), /PLAN_PROTECTED|入场成交/)

  // Full flatten under `catch (trimErr)` (maxSymbolExposureUsdt=10 < minQty notional 75 -> flattenAll=true) -> 1 CRITICAL PLAN_WATCHDOG_FLATTENED!
  const beforeCatchFlat = lead1.claimedTurns.length
  throwTimeoutAfterExecCount = 1
  app.risk.updateFromPanel({ maxSymbolExposureUsdt: 10, aiDecisionTimeoutSec: 10 }, { connected: false })
  app.store.db
    .prepare(`UPDATE quant_plans SET risk_breach_reason=?, risk_decision_deadline_at=? WHERE plan_id=?`)
    .run('单币种敞口超限', Date.now() - 2000, btcWdTimeoutTrim.planId)
  await app.plans.tick()
  await flushAll()
  assert.equal(app.plans.getPlan(btcWdTimeoutTrim.planId)?.status, 'CLOSED')
  const catchFlatMsgs = lead1.claimedTurns.slice(beforeCatchFlat)
  assert.equal(catchFlatMsgs.length, 1, 'Watchdog catch(trimErr) full flatten recovery must emit 1 CRITICAL PLAN_WATCHDOG_FLATTENED!')
  assert.match(String(catchFlatMsgs[0]?.content?.[0]?.text || ''), /PLAN_WATCHDOG_FLATTENED|看门狗超限托底平清/)
  app.risk.updateFromPanel({ maxSymbolExposureUsdt: 2500 }, { connected: false })

  // =========================================================================
  // 2a & 2b) Issue #2: Stale pre-fill hook does NOT block `protected` bootstrap, while >8s running subagent turn defers!
  // =========================================================================
  const solPrefill = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'SOLUSDC',
      side: 'SHORT',
      entryType: 'LIMIT',
      entryPrice: 158,
      leverage: 5,
      quantity: '1.000',
      stopLossPrice: 164,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Stale pre-fill hook transition to protected bootstrap check',
    },
    { sessionId: 'sess-shift-1' },
  )
  const prefillHook = await app.query(
    'hook_manage',
    {
      action: 'create',
      planId: solPrefill.planId,
      kind: 'price',
      symbol: 'SOLUSDC',
      once: true,
      spec: { rule: 'below', threshold: 145 },
      prompt: '未成交前若直接跌破目标位则撤单',
    },
    { sessionId: 'sess-shift-1' },
  )
  // Backdate pre-fill hook creation by 20s before fill
  app.store.db.prepare(`UPDATE quant_hooks SET created_at=? WHERE id=?`).run(Date.now() - 20_000, prefillHook.hook.id)
  quotes.SOLUSDC = 159
  await app.paperUm.tick()
  quotes.SOLUSDC = 150
  await flushAll()
  assert.equal(app.plans.getPlan(solPrefill.planId)?.status, 'PROTECTED')

  const subCountBeforeBootstrap = subagentDeliveries.length
  const firedProtectedBootstrap = app.hooks.runSubagentBootstrapCheck(solPrefill.planId, 'protected')
  assert.equal(
    firedProtectedBootstrap,
    true,
    'Stale pre-fill hook (createdAt < lastProtectedAt - 2000) MUST NOT short-circuit phase="protected" bootstrap!',
  )
  await flushAll()
  assert.equal(subagentDeliveries.length, subCountBeforeBootstrap + 1)
  await app.query('trade_plan', { action: 'close', planId: solPrefill.planId, type: 'MARKET' }, { sessionId: 'sess-shift-1' })

  // Now test >8s running first turn on a new MARKET plan: subagent stays `running` -> runSubagentBootstrapCheck defers (returns false)!
  keepNextSpawnRunning = true
  const ethLongTurn = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 240,
      stopLossPrice: 2480,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: '>8s slow first subagent turn race guard',
    },
    { sessionId: 'sess-shift-1' },
  )
  await flushAll()
  assert.equal(app.hooks.subagents.isPlanSubagentRunning(ethLongTurn.planId), true)
  const subCountDuringSlowTurn = subagentDeliveries.length
  assert.equal(
    app.hooks.runSubagentBootstrapCheck(ethLongTurn.planId, 'protected'),
    false,
    'runSubagentBootstrapCheck MUST defer while Plan Subagent is actively executing its first turn!',
  )
  await flushAll()
  assert.equal(subagentDeliveries.length, subCountDuringSlowTurn, 'Must NOT double-steer running first subagent turn!')
  const runningChildId = app.plans.getPlan(ethLongTurn.planId)!.managerSessionId
  if (resident.get(runningChildId)) resident.get(runningChildId).handle.agent.status = 'idle'
  await app.query('trade_plan', { action: 'close', planId: ethLongTurn.planId, type: 'MARKET' }, { sessionId: 'sess-shift-1' })
  await flushAll()

  // =========================================================================
  // 3) Issue #3: Staggered 3-slice ZONE_LADDER fills while Lead is busy (`status='running'`) coalesce via `inbox.replace`!
  // =========================================================================
  const ethStaggered = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      executionMode: 'ZONE_LADDER',
      entryZone: { low: 2420, high: 2460, slices: 3 },
      leverage: 5,
      quantity: '0.300',
      stopLossPrice: 2520,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Staggered 0s / 5s / 35s ladder fills while Lead is mid-turn',
    },
    { sessionId: 'sess-shift-1' },
  )
  const ethSlices = app.plans.listPlanOrders(ethStaggered.planId).filter((o) => o.role === 'ENTRY')
  assert.equal(ethSlices.length, 3)

  // Slice 1 fills @ 2420 -> wakes idle Lead & puts Lead into a 30s active turn (`status = 'running'`)
  quotes.ETHUSDC = 2425
  await app.paperUm.tick()
  await flushAll()
  assert.equal(lead1.nextTurn.length, 0)
  lead1.status = 'running' // Lead is now mid-turn analyzing Slice 1!

  // 5s later (separate outbox row!), Slice 2 fills @ 2440 while Lead is STILL running Turn 1 -> queues 1 msg in nextTurn
  quotes.ETHUSDC = 2445
  await app.paperUm.tick()
  await flushAll()
  assert.equal(lead1.nextTurn.length, 1, 'Slice 2 arriving mid-turn queues 1 nextTurn wakeup')

  // 30s later (separate outbox row!), Slice 3 fills @ 2460 while Lead is STILL running Turn 1 -> replaces nextTurn[0] in-place!
  quotes.ETHUSDC = 2465
  await app.paperUm.tick()
  quotes.ETHUSDC = 2400
  await flushAll()
  assert.equal(
    lead1.nextTurn.length,
    1,
    'Slice 3 arriving while Slice 2 is still unclaimed in nextTurn MUST replace in-place via inbox.replace (1 turn instead of 2)!',
  )
  assert.match(
    String(lead1.nextTurn[0]?.content?.[0]?.text || ''),
    /"filledQty":\s*"0\.3"/,
    'In-place replaced inbox message must reflect cumulative 3-slice filledQty="0.3"!',
  )
  lead1.status = 'idle'
  lead1.nextTurn.length = 0
  await app.query('trade_plan', { action: 'close', planId: ethStaggered.planId, type: 'MARKET' }, { sessionId: 'sess-shift-1' })
  await flushAll()

  // =========================================================================
  // 4a & 4b) Issue #4: Archived session SIGNAL hook shift handoff (WITHOUT touching historical paused hooks or stale paused_archived SIGNAL!) + full-position skip for HOOK_WATCHDOG_EMPTY
  // =========================================================================
  const oldPausedHook = await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'BTCUSDC',
      priority: 'SIGNAL',
      once: true,
      spec: { rule: 'above', threshold: 90000 },
      prompt: 'V9 历史已停用 paused Hook（换班不得篡改其 session_id 与 updated_at）',
    },
    { sessionId: 'sess-shift-1' },
  )
  await app.query('hook_manage', { action: 'pause', id: oldPausedHook.hook.id }, { sessionId: 'sess-shift-1' })
  const pausedBeforeTs = app.hooks.getHook(oldPausedHook.hook.id)!.updatedAt

  const shiftSig = await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'SOLUSDC',
      priority: 'SIGNAL',
      once: true,
      spec: { rule: 'above', threshold: 165 },
      prompt: 'SOL 供给区空仓哨兵（跨班次接力测试）',
    },
    { sessionId: 'sess-shift-1' },
  )
  assert.equal(app.hooks.getHook(shiftSig.hook.id)?.sessionId, 'sess-shift-1')

  // User archives `sess-shift-1`; a 10h-old stale `paused_archived` SIGNAL row exists in SQLite (just like live `ob_c0c7d771d57141d9`)
  archivedSessionIds.push('sess-shift-1')
  app.hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-shift-1',
    priority: 'SIGNAL',
    summary: '[行情 Hook] 10h 前 V9 陈旧空仓信号（禁止在 V11 复活投递）',
    detail: { staleV9: true },
  })
  await app.hooks.processOutbox(Date.now() + 5000)
  const staleArchivedRow = app.hooks.listOutbox().find((r) => r.summary.includes('10h 前 V9'))!
  assert.equal(staleArchivedRow.status, 'paused_archived')

  // New shift `sess-shift-2` comes on duty!
  app.hooks.noteActiveSession('sess-shift-2', 'paper', 'paper:default')
  await flushAll()

  assert.equal(
    app.hooks.getHook(shiftSig.hook.id)?.sessionId,
    'sess-shift-2',
    'noteActiveSession MUST migrate running active SIGNAL hooks to the new shift session!',
  )
  assert.equal(
    app.hooks.getHook(oldPausedHook.hook.id)?.sessionId,
    'sess-shift-1',
    'Historical paused hooks MUST remain untouched on their original session!',
  )
  assert.equal(app.hooks.getHook(oldPausedHook.hook.id)?.updatedAt, pausedBeforeTs)
  const staleRowAfterHandoff = app.hooks.listOutbox().find((r) => r.id === staleArchivedRow.id)!
  assert.equal(
    staleRowAfterHandoff.status,
    'paused_archived',
    'Stale paused_archived SIGNAL rows MUST NOT be resurrected on shift handoff!',
  )
  assert.equal(lead2.claimedTurns.length, 0, 'Stale V9 paused_archived SIGNAL must NOT wake sess-shift-2!')

  // Trigger the migrated SIGNAL hook -> must deliver cleanly to `lead2` (NOT paused_archived!)
  quotes.SOLUSDC = 168
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 4000)
  quotes.SOLUSDC = 150
  assert.equal(lead2.claimedTurns.length, 1, 'Migrated SIGNAL hook must wake sess-shift-2!')
  assert.match(String(lead2.claimedTurns[0]?.content?.[0]?.text || ''), /SOL 供给区空仓哨兵/)

  // Finally, verify HOOK_WATCHDOG_EMPTY is suppressed when ALL whitelisted symbols already have active plans!
  app.risk.updateFromPanel({ symbolWhitelist: ['BTCUSDC', 'ETHUSDC'] }, { connected: false })
  const fullSlotBtc = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 250,
      stopLossPrice: 76500,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Full whitelist BTC slot',
    },
    { sessionId: 'sess-shift-2' },
  )
  const fullSlotEth = await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'ETHUSDC',
      side: 'SHORT',
      entryType: 'MARKET',
      leverage: 5,
      quoteUsdt: 240,
      stopLossPrice: 2480,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v8',
      thesis: 'Full whitelist ETH slot',
    },
    { sessionId: 'sess-shift-2' },
  )
  await flushAll()
  const lead2BeforeFullWatchdog = lead2.claimedTurns.length
  const expiringSigWhileFull = await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'ETHUSDC',
      priority: 'SIGNAL',
      once: true,
      expiresInSec: 60,
      spec: { rule: 'above', threshold: 2600 },
      prompt: '白名单全持仓期间到期的观察哨',
    },
    { sessionId: 'sess-shift-2' },
  )
  app.store.db
    .prepare(`UPDATE quant_hooks SET expires_at=? WHERE id=?`)
    .run(Date.now() - 1000, expiringSigWhileFull.hook.id)
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(app.hooks.getHook(expiringSigWhileFull.hook.id)?.status, 'expired')
  assert.equal(
    lead2.claimedTurns.length,
    lead2BeforeFullWatchdog,
    'HOOK_WATCHDOG_EMPTY must NOT fire when all whitelisted symbols already have active plans!',
  )
  await app.query('trade_plan', { action: 'close', planId: fullSlotBtc.planId, type: 'MARKET' }, { sessionId: 'sess-shift-2' })
  await app.query('trade_plan', { action: 'close', planId: fullSlotEth.planId, type: 'MARKET' }, { sessionId: 'sess-shift-2' })
})

test('[PlanSubagent-11] 全局判断员 (.latest_directive.json) 差量联动唤醒：首次新鲜剧本唤醒、同方向同主攻连续研报 0 Token 静默、方向/主攻币/禁做哨兵/价格带>=35bps 实质切换自动唤醒 Lead 调哨', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ps-intel-shift-'))
  seedStrategyWorkspace(dir)
  mkdirSync(join(dir, 'intel'), { recursive: true })
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  await app.paperUm.reset(5000)
  app.risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      cooldownMs: 0,
      symbolWhitelist: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC', 'BNBUSDC'],
      workspacePath: dir,
    },
    { connected: false },
  )
  const quotes: Record<string, number> = { BTCUSDC: 47200, ETHUSDC: 1560, SOLUSDC: 60.2, BNBUSDC: 455 }
  mockFourCoinPaperQuotes(t, app, quotes)

  const leadFollowups: any[] = []
  const leadAgent = {
    id: 'sess-lead',
    status: 'idle',
    session: { id: 'sess-lead' },
    inbox: { nextTurn: [], nextStep: [] },
    followup: (m: any) => leadFollowups.push(m),
  }
  app.hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') return { get: (sid: string) => (sid === 'sess-lead' ? leadAgent : undefined) }
      if (svc === 'sessions') return { flush: async () => true }
      return undefined
    },
  })
  app.hooks.noteActiveSession('sess-lead', 'paper', 'paper:default')

  const sidecarFile = join(dir, 'intel', '.latest_directive.json')
  const writeDirective = (patch: Record<string, any>) => {
    const now = Date.now()
    const base = {
      schemaVersion: 1,
      run: 'b011_live_01',
      version: 'v11',
      id: 'R1',
      prev: null,
      at: now,
      until: now + 5_400_000,
      anchors: { BTCUSDC: '47200', ETHUSDC: '1560', SOLUSDC: '60.20', BNBUSDC: '455' },
      stance: 'BEARISH',
      confidence: 'MEDIUM',
      verdict: '高位买盘衰竭，优先伏击 SOL 反抽空单',
      primarySymbols: ['SOLUSDC'],
      watchSymbols: ['BTCUSDC'],
      avoidSymbols: ['ETHUSDC', 'BNBUSDC'],
      playbooks: {
        SOLUSDC: {
          tier: 'PRIMARY',
          bias: 'SHORT',
          engine: 'ZONE_LADDER',
          entryZone: '反抽 15m 空头 OB 60.35–60.55',
          invalidZone: '1h 收复 > 60.68',
          targetZone: '59.42–59.51',
          rationale: '扫高假突破诱多',
        },
        BTCUSDC: {
          tier: 'WATCH',
          bias: 'SHORT',
          engine: 'SWEEP_RECLAIM',
          entryZone: '47420–47446',
          invalidZone: '> 47480',
          targetZone: '46810',
          rationale: '减仓冲高回补耗尽',
        },
        ETHUSDC: {
          tier: 'AVOID',
          bias: 'NEUTRAL',
          engine: 'NO_TRADE',
          entryZone: '—',
          invalidZone: '—',
          targetZone: '—',
          rationale: '多空夹缝插针区禁做',
        },
        BNBUSDC: {
          tier: 'AVOID',
          bias: 'NEUTRAL',
          engine: 'NO_TRADE',
          entryZone: '—',
          invalidZone: '—',
          targetZone: '—',
          rationale: '下方强被动买盘承接',
        },
      },
      ...patch,
    }
    writeFileSync(sidecarFile, JSON.stringify(base, null, 2))
  }

  // 1) Brand-new first playbook published (<10m old) -> wakes Lead once to align SIGNAL hooks!
  writeDirective({ id: 'R1' })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(leadFollowups.length, 1, 'First fresh Global Strategist playbook must wake Lead once!')
  assert.match(String(leadFollowups[0]?.content?.[0]?.text || ''), /INTEL_DIRECTIVE_SHIFT/)

  // Repeated tick on same R1 -> 0 duplicate wakeups
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(leadFollowups.length, 1)

  // 2) Next hour R2 maintains SAME stance ('BEARISH'), SAME primary ('SOLUSDC'), and tiny <35bps zone tweak (60.45 -> 60.50 = 8bps) -> 0 wakeups!
  await new Promise((r) => setTimeout(r, 15))
  writeDirective({
    id: 'R2',
    prev: 'R1',
    playbooks: {
      SOLUSDC: {
        tier: 'PRIMARY',
        bias: 'SHORT',
        engine: 'ZONE_LADDER',
        entryZone: '反抽 15m 空头 OB 60.40–60.60',
        invalidZone: '1h 收复 > 60.68',
        targetZone: '59.42–59.51',
        rationale: '维持原偏空主攻剧本',
      },
    },
  })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(leadFollowups.length, 1, 'Routine continuity report R2 without substantive shift must consume 0 Lead wakeups!')

  // 3) R3 shifts SOLUSDC entryZone significantly (60.50 -> 59.80 = 115bps >= 35bps) -> wakes Lead!
  await new Promise((r) => setTimeout(r, 15))
  writeDirective({
    id: 'R3',
    prev: 'R2',
    playbooks: {
      SOLUSDC: {
        tier: 'PRIMARY',
        bias: 'SHORT',
        engine: 'ZONE_LADDER',
        entryZone: '破位回抽 15m 颈线 59.70–59.90',
        invalidZone: '1h 收复 > 60.15',
        targetZone: '58.55–58.60',
        rationale: '重心下移，下调空头伏击带',
      },
    },
  })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(leadFollowups.length, 2, 'Significant >=35bps entryZone shift on PRIMARY coin must wake Lead to adjust hooks!')
  assert.match(String(leadFollowups[1]?.content?.[0]?.text || ''), /伏击价格带位移/)

  // 4) Lead has an active root SIGNAL hook on BTCUSDC, and R4 newly marks BTCUSDC as AVOID (or flips stance to NO_TRADE) -> wakes Lead!
  await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'BTCUSDC',
      priority: 'SIGNAL',
      once: true,
      spec: { rule: 'above', threshold: 47420 },
      prompt: 'BTC 空仓观察哨',
    },
    { sessionId: 'sess-lead' },
  )
  await new Promise((r) => setTimeout(r, 15))
  writeDirective({
    id: 'R4',
    prev: 'R3',
    stance: 'NO_TRADE',
    primarySymbols: [],
    avoidSymbols: ['BTCUSDC', 'ETHUSDC', 'BNBUSDC'],
  })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(leadFollowups.length, 3, 'Switching stance to NO_TRADE / marking active SIGNAL coin AVOID must wake Lead!')
  assert.match(String(leadFollowups[2]?.content?.[0]?.text || ''), /NO_TRADE/)

  // 5) Thousands-comma price formatting on BTCUSDC ("47,100–47,300" -> "46,700–46,900", ~85bps >= 35bps) MUST still detect zone shift!
  await new Promise((r) => setTimeout(r, 15))
  writeDirective({
    id: 'R5',
    prev: 'R4',
    stance: 'BULLISH',
    primarySymbols: ['BTCUSDC'],
    avoidSymbols: ['ETHUSDC'],
    playbooks: {
      BTCUSDC: {
        tier: 'PRIMARY',
        bias: 'LONG',
        engine: 'ZONE_LADDER',
        entryZone: '回踩 1h 需求区 47,100–47,300',
        invalidZone: '< 46,800',
        targetZone: '48,100',
        rationale: '放量突破回踩',
      },
    },
  })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(leadFollowups.length, 4) // stance NO_TRADE -> BULLISH + primary BTCUSDC

  await new Promise((r) => setTimeout(r, 15))
  writeDirective({
    id: 'R6',
    prev: 'R5',
    stance: 'BULLISH',
    primarySymbols: ['BTCUSDC'],
    avoidSymbols: ['ETHUSDC'],
    playbooks: {
      BTCUSDC: {
        tier: 'PRIMARY',
        bias: 'LONG',
        engine: 'ZONE_LADDER',
        entryZone: '下移回踩区间 46,700–46,900',
        invalidZone: '< 46,450',
        targetZone: '48,100',
        rationale: '支撑带下移 85bps',
      },
    },
  })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(
    leadFollowups.length,
    5,
    'Thousands-comma formatted BTCUSDC entryZone ("47,100–47,300" -> "46,700–46,900") MUST trigger >=35bps shift wakeup!',
  )
  assert.match(String(leadFollowups[4]?.content?.[0]?.text || ''), /BTCUSDC 伏击价格带位移/)

  // 6) Separation of 0-fill pre-placed working order (BTCUSDC) vs filled open position (SOLUSDC) + activePlanPlaybooks
  mkdirSync(join(dir, 'strategies', 'um-discretionary-short'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'um-discretionary-short', 'v11.md'), '# V11\n')
  // BTCUSDC: 0-fill LIMIT ENTRY_WORKING order (filledQty == 0 -> workingEntryPlanSymbols ONLY, NOT inFlightProtectedSymbols!)
  await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'BTCUSDC',
      side: 'LONG',
      entryType: 'LIMIT',
      entryPrice: 46800,
      stopLossPrice: 46200,
      takeProfitPrice: 48100,
      quoteUsdt: 400,
      leverage: 5,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v11',
      thesis: '1h突破回踩预埋单，证伪位 46450',
    },
    { sessionId: 'sess-lead' },
  )
  // SOLUSDC: filled MARKET PROTECTED position (filledQty > 0 -> openPositionSymbols & inFlightProtectedSymbols!)
  await app.query(
    'trade_plan',
    {
      action: 'open',
      symbol: 'SOLUSDC',
      side: 'LONG',
      entryType: 'MARKET',
      stopLossPrice: 59.4,
      takeProfitPrice: 61.5,
      quoteUsdt: 300,
      leverage: 5,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v11',
      thesis: 'SOL 1h顺势多单，证伪位 59.50',
    },
    { sessionId: 'sess-lead' },
  )
  await app.hooks.processOutbox(Date.now() + 5000)
  const baseLen = leadFollowups.length
  await new Promise((r) => setTimeout(r, 15))
  // Both BTCUSDC and SOLUSDC downgraded to AVOID (primarySymbols: []):
  // - 0-fill BTCUSDC must be in workingEntryPlanSymbols (NOT openPositionSymbols / inFlightProtectedSymbols)
  // - filled SOLUSDC must be in openPositionSymbols & inFlightProtectedSymbols
  // - activePlanPlaybooks must include BOTH BTCUSDC and SOLUSDC even though neither is PRIMARY!
  writeDirective({
    id: 'R7',
    prev: 'R6',
    marketState: 'RANGING',
    directionalBias: 'BULLISH',
    entryPermission: 'WAIT',
    stance: 'RANGE',
    stanceDwellMinutes: 0,
    primarySymbols: [],
    avoidSymbols: ['BTCUSDC', 'SOLUSDC', 'ETHUSDC'],
    invalidatedSymbols: [],
    cancelPendingSymbols: [],
    playbooks: {
      BTCUSDC: {
        tier: 'AVOID',
        newEntry: 'BLOCK',
        pendingEntry: 'REVIEW',
        thesisStatus: 'WEAKENING',
        bias: 'NEUTRAL',
        engine: 'NO_TRADE',
        entryZone: '空仓暂不追高',
        invalidZone: '1h收破 46450',
        targetZone: '48100',
        rationale: '脱离挂单区但1h结构未坏',
      },
      SOLUSDC: {
        tier: 'AVOID',
        newEntry: 'BLOCK',
        pendingEntry: 'KEEP',
        thesisStatus: 'WEAKENING',
        bias: 'NEUTRAL',
        engine: 'NO_TRADE',
        entryZone: '空仓暂不追高',
        invalidZone: '1h收破 59.50',
        targetZone: '61.50',
        rationale: '横盘消化涨幅，原结构尚存',
      },
    },
  })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(leadFollowups.length, baseLen + 1)
  const r7Text = String(leadFollowups[baseLen]?.content?.[0]?.text || '')
  assert.match(r7Text, /"openPositionSymbols":\s*\[\s*"SOLUSDC"\s*\]/)
  assert.match(r7Text, /"workingEntryPlanSymbols":\s*\[\s*"BTCUSDC"\s*\]/)
  assert.match(r7Text, /"inFlightProtectedSymbols":\s*\[\s*"SOLUSDC"\s*\]/)
  assert.doesNotMatch(r7Text, /"inFlightProtectedSymbols":\s*\[[^\]]*"BTCUSDC"/)
  assert.match(r7Text, /"activePlanPlaybooks":\s*\{\s*"BTCUSDC":[\s\S]*"SOLUSDC":/)

  // 7) pendingEntry -> CANCEL on 0-fill working BTCUSDC plan MUST wake Lead even when stance/primary don't change!
  await new Promise((r) => setTimeout(r, 15))
  writeDirective({
    id: 'R8',
    prev: 'R7',
    marketState: 'RANGING',
    directionalBias: 'BULLISH',
    entryPermission: 'WAIT',
    stance: 'RANGE',
    primarySymbols: [],
    avoidSymbols: ['BTCUSDC', 'SOLUSDC', 'ETHUSDC'],
    invalidatedSymbols: [],
    cancelPendingSymbols: ['BTCUSDC'],
    playbooks: {
      BTCUSDC: {
        tier: 'AVOID',
        newEntry: 'BLOCK',
        pendingEntry: 'CANCEL',
        thesisStatus: 'WEAKENING',
        bias: 'NEUTRAL',
        engine: 'NO_TRADE',
        entryZone: '—',
        invalidZone: '1h收破 46450',
        targetZone: '—',
        rationale: '久滞不推建议撤除过时预埋单',
      },
      SOLUSDC: {
        tier: 'AVOID',
        newEntry: 'BLOCK',
        pendingEntry: 'KEEP',
        thesisStatus: 'WEAKENING',
        bias: 'NEUTRAL',
        engine: 'NO_TRADE',
        entryZone: '—',
        invalidZone: '1h收破 59.50',
        targetZone: '61.50',
        rationale: '老仓仍待结构确认',
      },
    },
  })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(leadFollowups.length, baseLen + 2, 'pendingEntry=CANCEL on working unfilled plan must wake Lead!')
  assert.match(String(leadFollowups[baseLen + 1]?.content?.[0]?.text || ''), /pendingEntry=CANCEL/)

  // 8) thesisStatus -> INVALIDATED on open-position SOLUSDC plan MUST wake Lead!
  await new Promise((r) => setTimeout(r, 15))
  writeDirective({
    id: 'R9',
    prev: 'R8',
    marketState: 'TRENDING',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    stance: 'RANGE',
    primarySymbols: [],
    avoidSymbols: ['BTCUSDC', 'SOLUSDC', 'ETHUSDC'],
    invalidatedSymbols: ['SOLUSDC'],
    cancelPendingSymbols: ['BTCUSDC'],
    playbooks: {
      BTCUSDC: {
        tier: 'AVOID',
        newEntry: 'BLOCK',
        pendingEntry: 'CANCEL',
        thesisStatus: 'WEAKENING',
        bias: 'NEUTRAL',
        engine: 'NO_TRADE',
        entryZone: '—',
        invalidZone: '1h收破 46450',
        targetZone: '—',
        rationale: '久滞不推',
      },
      SOLUSDC: {
        tier: 'AVOID',
        newEntry: 'BLOCK',
        pendingEntry: 'CANCEL',
        thesisStatus: 'INVALIDATED',
        bias: 'NEUTRAL',
        engine: 'NO_TRADE',
        entryZone: '—',
        invalidZone: '1h实体收破 59.50（收盘59.38）',
        targetZone: '—',
        rationale: '1h已收盘跌破59.50原结构证伪位',
      },
    },
  })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(leadFollowups.length, baseLen + 3, 'Open position symbol transitioning to INVALIDATED must wake Lead!')
  assert.match(String(leadFollowups[baseLen + 2]?.content?.[0]?.text || ''), /INVALIDATED/)

  // 9) Independent directionalBias / entryPermission change when stance stays RANGE & primary stays [] MUST wake Lead!
  await new Promise((r) => setTimeout(r, 15))
  writeDirective({
    id: 'R10',
    prev: 'R9',
    marketState: 'RANGING',
    directionalBias: 'BULLISH',
    entryPermission: 'SELECTIVE',
    stance: 'RANGE',
    primarySymbols: [],
    avoidSymbols: ['SOLUSDC', 'ETHUSDC'],
    invalidatedSymbols: ['SOLUSDC'],
    cancelPendingSymbols: [],
    playbooks: {
      BTCUSDC: {
        tier: 'WATCH',
        newEntry: 'WAIT',
        pendingEntry: 'KEEP',
        thesisStatus: 'INTACT',
        bias: 'LONG',
        engine: 'SWEEP_RECLAIM',
        entryZone: '46700–46800',
        invalidZone: '46450',
        targetZone: '48100',
        rationale: '重新站稳支撑观察',
      },
      SOLUSDC: {
        tier: 'AVOID',
        newEntry: 'BLOCK',
        pendingEntry: 'CANCEL',
        thesisStatus: 'INVALIDATED',
        bias: 'NEUTRAL',
        engine: 'NO_TRADE',
        entryZone: '—',
        invalidZone: '59.50',
        targetZone: '—',
        rationale: '维持证伪',
      },
    },
  })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(
    leadFollowups.length,
    baseLen + 4,
    'directionalBias/entryPermission shift while stance stays RANGE must wake Lead!',
  )
  assert.match(String(leadFollowups[baseLen + 3]?.content?.[0]?.text || ''), /全局方向偏向切换 BEARISH → BULLISH/)

  // 10) 0-fill working order (BTCUSDC, NO root SIGNAL hook) turning AVOID + pendingEntry='REVIEW'
  // while global stance/directionalBias/entryPermission/primarySymbols ALL stay unchanged MUST wake Lead!
  await new Promise((r) => setTimeout(r, 15))
  writeDirective({
    id: 'R11',
    prev: 'R10',
    marketState: 'RANGING',
    directionalBias: 'BULLISH',
    entryPermission: 'SELECTIVE',
    stance: 'RANGE',
    primarySymbols: [],
    avoidSymbols: ['BTCUSDC', 'SOLUSDC', 'ETHUSDC'],
    invalidatedSymbols: ['SOLUSDC'],
    cancelPendingSymbols: [],
    playbooks: {
      BTCUSDC: {
        tier: 'AVOID',
        newEntry: 'BLOCK',
        pendingEntry: 'REVIEW',
        thesisStatus: 'WEAKENING',
        bias: 'NEUTRAL',
        engine: 'NO_TRADE',
        entryZone: '—',
        invalidZone: '46450',
        targetZone: '—',
        rationale: '0成交预埋单转入避雷需复核撤单',
      },
      SOLUSDC: {
        tier: 'AVOID',
        newEntry: 'BLOCK',
        pendingEntry: 'CANCEL',
        thesisStatus: 'INVALIDATED',
        bias: 'NEUTRAL',
        engine: 'NO_TRADE',
        entryZone: '—',
        invalidZone: '59.50',
        targetZone: '—',
        rationale: '维持证伪',
      },
    },
  })
  await app.hooks.tick()
  await app.hooks.processOutbox(Date.now() + 5000)
  assert.equal(
    leadFollowups.length,
    baseLen + 5,
    '0-fill working order turning AVOID + pendingEntry=REVIEW without root SIGNAL hook must wake Lead!',
  )
  const r11Text = String(leadFollowups[baseLen + 4]?.content?.[0]?.text || '')
  assert.match(r11Text, /在途未成挂单标的转入禁做避雷: BTCUSDC/)
  assert.match(r11Text, /在途未成挂单需复核\(pendingEntry=REVIEW\): BTCUSDC/)
})
