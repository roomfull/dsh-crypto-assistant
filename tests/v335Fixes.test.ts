import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { RiskGuard } from '../src/host/riskGuard'
import { PaperUmGateway } from '../src/host/paperUm'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { HookEngine } from '../src/host/hooks'
import { buildInitialPlanSubagentPrompt } from '../src/host/planSubagent'
import type { Bar } from '../src/market/analysis'

function makeBars(count: number, px = 45000): Bar[] {
  const baseSec = 1734000000
  const out: Bar[] = []
  for (let i = 0; i < count; i++) {
    const t = baseSec + i * 300
    out.push({
      time: t,
      end: (t + 300) * 1000 - 1,
      open: px - 10,
      high: px + 30,
      low: px - 30,
      close: px,
      volume: 100,
    })
  }
  return out
}

test('[v3.3.5 Fixes] firstFillAt 锚定根治加仓/分档成交刷新 lastProtectedAt 自检误报，wakeups.jsonl 原地同步 delivered 终态，子代理提示版本中立', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-v335-fixes-'))
  mkdirSync(join(dir, 'intel'), { recursive: true })
  const store = new Store(join(dir, 'v335.sqlite'))
  const feeds = new Feeds(store, async () => [])
  let currentMark = 45000
  ;(feeds as any).detail = function (m: string, s: string, i: string, mark = false) {
    const key = [m, s, i, mark].join(':')
    if (!this.details.has(key)) {
      this.ensureDetailSlot()
      this.details.set(key, {
        at: Date.now(),
        events: new Map(),
        socket: { close() {}, last: Date.now() },
      })
    }
    return this.details.get(key)
  }
  feeds.chart = async () => ({ bars: makeBars(40, currentMark), live: true, mark: currentMark })
  ;(feeds as any).liveQuote = async (symbol: string) => ({
    symbol,
    markPrice: currentMark,
    lastPrice: currentMark,
    bidPrice: currentMark - 0.5,
    askPrice: currentMark + 0.5,
    ts: Date.now(),
  })

  const deliveredMsgs: Array<{ sessionId: string; id: string; text: string }> = []
  const agentsMap = new Map<string, any>()
  const leadSid = 'session-v12-lead'
  agentsMap.set(leadSid, {
    id: leadSid,
    status: 'idle',
    inbox: { nextTurn: [], nextStep: [] },
    session: { id: leadSid, tokenUsage: { totalTokens: 8000 } },
    followup(msg: any) {
      deliveredMsgs.push({
        sessionId: leadSid,
        id: String(msg?.id || ''),
        text: String(msg?.content?.[0]?.text || ''),
      })
    },
  })

  const fakeResident = new Map<string, any>()
  let spawnSeq = 0
  const fakeHostCtx = {
    get(service: string) {
      if (service === 'agents') return agentsMap
      if (service === 'sessions') return { flush: async () => true }
      if (service === 'workspaceRegistry') return { archivedSessionIds: [] }
      if (service === 'subagents') {
        return {
          manager: { resident: fakeResident },
          getProvider: () => ({ id: 'spawn' }),
          rootOf: (ag: any) => ag,
          async startActivation(opts: any) {
            spawnSeq++
            const childId = `child-v335-${spawnSeq}`
            const act = {
              childId,
              name: opts.name,
              delivery: opts.delivery,
              handle: {
                agent: {
                  id: childId,
                  status: 'idle',
                  session: { id: childId },
                  followup() {},
                },
              },
              result: { promise: Promise.resolve({ status: 'completed' }) },
            }
            fakeResident.set(childId, act)
            return act
          },
        }
      }
      return undefined
    },
  }

  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'paper', paused: false, workspacePath: dir }, { connected: false })
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
    symbol,
    markPrice: currentMark,
    bidPrice: currentMark - 0.5,
    askPrice: currentMark + 0.5,
    lastPrice: currentMark,
    quoteTs: Date.now(),
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 0)
  hooks.bindHostContext(fakeHostCtx)

  t.after(() => {
    hooks.shutdown()
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  hooks.noteActiveSession(leadSid)

  // 1. Open first leg in Paper mode -> fills immediately, setting tcaMetrics.firstFillAt & lastProtectedAt
  const plan = await plans.openPlan(
    {
      symbol: 'BTCUSDT',
      side: 'SHORT',
      entryType: 'MARKET',
      quantity: '0.003',
      leverage: 5,
      stopLossPrice: 45500,
      takeProfitPrice: 44200,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v12',
      thesis: 'V12 first leg test',
    },
    { sessionId: leadSid, modelId: 'deepseek-reasoner' },
  )
  assert.equal(plan.status, 'PROTECTED')
  const firstFillAt = Number(plan.tcaMetrics?.firstFillAt || 0)
  assert.ok(firstFillAt > 0, 'firstFillAt must be recorded on first leg fill')

  // 2. Pre-fill stale hook (createdAt < firstFillAt - 5000) alone MUST NOT suppress holding bootstrap check
  const preFillHookRes = await hooks.manage(
    {
      action: 'create',
      planId: plan.planId,
      symbol: 'BTCUSDT',
      interval: '5m',
      kind: 'price',
      priority: 'TRADE',
      spec: { rule: 'below', threshold: 44300 },
      prompt: 'pre-fill target cancel check',
    },
    leadSid,
  )
  store.db.prepare('UPDATE quant_hooks SET created_at=? WHERE id=?').run(firstFillAt - 10_000, preFillHookRes.hook.id)
  const firedOnStalePreFillOnly = (hooks as any).runSubagentBootstrapCheck(plan.planId, 'protected')
  assert.equal(firedOnStalePreFillOnly, true, 'Only pre-fill hook exists -> must wake subagent for holding transition')

  await hooks.processOutbox(Date.now())

  // Verify wakeups.jsonl updated in-place to `status: "delivered"` and non-null `deliveredAt` without duplicate rows!
  const wakeupsPath = join(dir, 'records', 'wakeups.jsonl')
  const linesAfterFirst = readFileSync(wakeupsPath, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  assert.equal(linesAfterFirst.length, 1, 'wakeups.jsonl must maintain 1 row per outbox id')
  assert.equal(linesAfterFirst[0].status, 'delivered')
  assert.ok(typeof linesAfterFirst[0].deliveredAt === 'number' && linesAfterFirst[0].deliveredAt > 0)

  // 3. Lead creates holding-phase TRADE hook at firstFillAt + 15s
  const holdingHookRes = await hooks.manage(
    {
      action: 'create',
      planId: plan.planId,
      symbol: 'BTCUSDT',
      interval: '15m',
      kind: 'price',
      priority: 'TRADE',
      spec: { rule: 'above', threshold: 45350 },
      prompt: 'holding invalidation check',
    },
    leadSid,
  )
  store.db.prepare('UPDATE quant_hooks SET created_at=? WHERE id=?').run(firstFillAt + 15_000, holdingHookRes.hook.id)

  // 4. Simulate V12 second-leg `add` fill 20 minutes later refreshing `last_protected_at` while `firstFillAt` stays immutable!
  const twentyMinLater = firstFillAt + 20 * 60_000
  store.db.prepare('UPDATE quant_plans SET last_protected_at=? WHERE plan_id=?').run(twentyMinLater, plan.planId)
  const refreshedPlan = plans.getPlan(plan.planId)!
  assert.equal(refreshedPlan.lastProtectedAt, twentyMinLater)
  assert.equal(refreshedPlan.tcaMetrics?.firstFillAt, firstFillAt)

  const falseAlarmOnSecondLeg = (hooks as any).runSubagentBootstrapCheck(plan.planId, 'protected')
  assert.equal(
    falseAlarmOnSecondLeg,
    false,
    'Holding hook created after firstFillAt must NOT be misclassified as stale when second leg refreshes lastProtectedAt',
  )

  // 5. Verify buildInitialPlanSubagentPrompt no longer injects V11 30-45m deep-slice pull mandate
  const bootPrompt = buildInitialPlanSubagentPrompt(refreshedPlan, 'test payload', false)
  assert.ok(!bootPrompt.includes('首档成交逾 30-45m 迟迟无预期方向推进'))
  assert.ok(bootPrompt.includes('不擅自提前撤除仍在有效期内且结构完好的反抽挂单'))
})
