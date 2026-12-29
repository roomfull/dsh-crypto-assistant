import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { RiskGuard } from '../src/host/riskGuard'
import { PaperUmGateway } from '../src/host/paperUm'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { HookEngine } from '../src/host/hooks'
import type { Bar } from '../src/market/analysis'

function makeBars(count: number, px = 48200): Bar[] {
  const baseSec = 1735000000
  const out: Bar[] = []
  for (let i = 0; i < count; i++) {
    const t = baseSec + i * 3600
    out.push({
      time: t,
      end: (t + 3600) * 1000 - 1,
      open: px - 20,
      high: px + 50,
      low: px - 50,
      close: px,
      volume: 150,
    })
  }
  return out
}

test('[Runner Lifecycle] Dead-hook AST pruning excludes order/indicator/any/null-TP, enforces (planId, stopLossPrice) watermark lock, and routes PLAN_INTEL_DIRECTIVE_UPDATE before reasons===0 early exit', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-runner-lifecycle-'))
  mkdirSync(join(dir, 'intel'), { recursive: true })
  const store = new Store(join(dir, 'runner.sqlite'))
  const feeds = new Feeds(store, async () => [])
  let currentMark = 48200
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
  feeds.chart = async () => ({ bars: makeBars(48, currentMark), live: true, mark: currentMark })
  ;(feeds as any).liveQuote = async (symbol: string) => ({
    symbol,
    markPrice: currentMark,
    lastPrice: currentMark,
    bidPrice: currentMark - 0.5,
    askPrice: currentMark + 0.5,
    ts: Date.now(),
  })

  const leadMsgs: string[] = []
  const subagentMsgs: Array<{ childId: string; text: string }> = []
  const agentsMap = new Map<string, any>()
  const leadSid = 'session-v13-lead'
  agentsMap.set(leadSid, {
    id: leadSid,
    status: 'idle',
    inbox: { nextTurn: [], nextStep: [] },
    session: { id: leadSid, tokenUsage: { totalTokens: 6000 } },
    followup(msg: any) {
      leadMsgs.push(String(msg?.content?.[0]?.text || ''))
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
          manager: {
            resident: fakeResident,
            async deliverPrompt(childId: string, content: any[]) {
              subagentMsgs.push({ childId, text: String(content?.[0]?.text || '') })
              return { status: 'delivered' }
            },
          },
          getProvider: () => ({ id: 'spawn' }),
          rootOf: (ag: any) => ag,
          async startActivation(opts: any) {
            spawnSeq++
            const childId = `child-runner-${spawnSeq}`
            const promptStr = Array.isArray(opts.prompt)
              ? String(opts.prompt?.[0]?.text || '')
              : String(opts.prompt || '')
            subagentMsgs.push({ childId, text: promptStr })
            const act = {
              childId,
              name: opts.name,
              delivery: opts.delivery,
              handle: {
                agent: {
                  id: childId,
                  status: 'idle',
                  session: { id: childId },
                  followup(msg: any) {
                    subagentMsgs.push({ childId, text: String(msg?.content?.[0]?.text || '') })
                  },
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

  // 1. Open LONG BTCUSDT @ 47603.9 (currentMark=47604 initially, then rally to 48200) without hard TP (takeProfitPrice null!)
  currentMark = 47604
  const plan = await plans.openPlan(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.003',
      leverage: 5,
      stopLossPrice: 46668,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v13',
      thesis: '[单腿计划][主线单] V13 runner lifecycle test',
    },
    { sessionId: leadSid, modelId: 'deepseek-reasoner' },
  )
  assert.equal(plan.status, 'PROTECTED')
  assert.equal(plan.takeProfitPrice, null)

  // Create 5 distinct hooks to verify surgical AST dead-hook detection & zero false kills:
  const deadDslHook = (
    await hooks.manage(
      {
        action: 'create',
        planId: plan.planId,
        symbol: 'BTCUSDT',
        interval: '1h',
        kind: 'dsl',
        priority: 'TRADE',
        spec: { all: [{ left: 'close', op: 'lte', right: 47217.7 }] },
        prompt: '1h close <= 47217.7 invalidation',
      },
      leadSid,
    )
  ).hook

  const rsiHook = (
    await hooks.manage(
      {
        action: 'create',
        planId: plan.planId,
        symbol: 'BTCUSDT',
        interval: '15m',
        kind: 'dsl',
        priority: 'TRADE',
        spec: { all: [{ left: 'rsi14', op: 'lte', right: 30 }] },
        prompt: 'rsi14 <= 30 non-price indicator',
      },
      leadSid,
    )
  ).hook

  const anyOrHook = (
    await hooks.manage(
      {
        action: 'create',
        planId: plan.planId,
        symbol: 'BTCUSDT',
        interval: '1h',
        kind: 'dsl',
        priority: 'TRADE',
        spec: {
          any: [
            { left: 'close', op: 'lte', right: 47217.7 },
            { left: 'close', op: 'gte', right: 48500 },
          ],
        },
        prompt: 'OR branch hook must survive',
      },
      leadSid,
    )
  ).hook

  const upwardHookNoTp = (
    await hooks.manage(
      {
        action: 'create',
        planId: plan.planId,
        symbol: 'BTCUSDT',
        interval: '15m',
        kind: 'price',
        priority: 'TRADE',
        spec: { rule: 'above', threshold: 48500 },
        prompt: 'upward checkpoint when TP is null',
      },
      leadSid,
    )
  ).hook

  const orderHook = (
    await hooks.manage(
      {
        action: 'create',
        symbol: 'BTCUSDT',
        interval: '1m',
        kind: 'order',
        priority: 'TRADE',
        spec: { planId: plan.planId, clientOrderId: 'dshCLS_T1_TEST', events: ['filled'] },
        prompt: 'T1 order fill hook',
      },
      leadSid,
    )
  ).hook

  // 2. Rally to 48200 and push stopLossPrice up to breakeven 47642.0!
  currentMark = 48200
  const modPlan = await plans.modifyProtection({
    planId: plan.planId,
    stopLossPrice: 47642.0,
  })
  assert.equal(modPlan.stopLossPrice, 47642.0)

  // Run pruner: ONLY `deadDslHook` (47217.7 <= 47642.0) must be expired; all 4 safe hooks MUST stay active!
  const bootedWhile4Alive = hooks.pruneUnreachablePlanHooksAndBootstrapRunner(plan.planId, Date.now() + 20_000)
  assert.equal(bootedWhile4Alive, false, '4 valid hooks remain -> must not emit bootstrap')
  assert.equal(hooks.getHook(deadDslHook.id)?.status, 'expired')
  assert.equal(hooks.getHook(deadDslHook.id)?.lastEvalDetail, 'expired:unreachable_beyond_stop_loss')
  assert.equal(hooks.getHook(rsiHook.id)?.status, 'active', 'rsi14 <= 30 must NEVER be misclassified as price <= SL')
  assert.equal(hooks.getHook(anyOrHook.id)?.status, 'active', 'any (OR) hook must NEVER be killed')
  assert.equal(hooks.getHook(upwardHookNoTp.id)?.status, 'active', 'upward hook when TP is null must NEVER be killed')
  assert.equal(hooks.getHook(orderHook.id)?.status, 'active', 'kind=order hook must NEVER be killed')

  // 3. Remove the 4 test hooks to simulate runner with 0 surviving hooks -> verify >=15s grace & (planId, stopLossPrice) watermark lock!
  for (const h of [rsiHook, anyOrHook, upwardHookNoTp, orderHook]) {
    await hooks.manage({ action: 'remove', id: h.id }, leadSid)
  }

  const baseTs = Math.max(modPlan.createdAt, modPlan.lastProtectedAt || 0, modPlan.lastExposureAddAt || 0)
  assert.equal(
    hooks.pruneUnreachablePlanHooksAndBootstrapRunner(plan.planId, baseTs + 5_000),
    false,
    'Within 15s grace window -> must defer runner bootstrap',
  )

  subagentMsgs.length = 0
  leadMsgs.length = 0
  assert.equal(
    hooks.pruneUnreachablePlanHooksAndBootstrapRunner(plan.planId, baseTs + 16_000),
    true,
    'After 15s grace with 0 active hooks -> must emit 1 PLAN_RUNNER_HOOK_BOOTSTRAP',
  )
  await hooks.processOutbox(Date.now())
  assert.equal(leadMsgs.length, 0, 'PLAN_RUNNER_HOOK_BOOTSTRAP must route to 1:1 Plan Subagent, NOT Lead')
  assert.equal(subagentMsgs.length, 1)
  assert.ok(subagentMsgs[0].text.includes('PLAN_RUNNER_HOOK_BOOTSTRAP'))

  // Simulate subagent NOT creating any hook -> subsequent 30s polls at same stopLossPrice MUST NOT loop!
  assert.equal(hooks.pruneUnreachablePlanHooksAndBootstrapRunner(plan.planId, baseTs + 46_000), false)
  assert.equal(hooks.pruneUnreachablePlanHooksAndBootstrapRunner(plan.planId, baseTs + 900_000), false)
  await hooks.processOutbox(Date.now())
  assert.equal(subagentMsgs.length, 1, 'Watermark lock (planId, stopLossPrice) must prevent infinite loop')

  // 4. Verify `PLAN_INTEL_DIRECTIVE_UPDATE` fires BEFORE `reasons.length === 0` early exit against `rosterPrev`!
  const directivePath = join(dir, 'intel', '.latest_directive.json')
  const nowMs = Date.now()
  const writeDirective = (
    id: string,
    mtimeTick: number,
    pbOverrides: Record<string, any>,
    topOverrides: Record<string, any> = {},
  ) => {
    const payload = {
      schemaVersion: 4,
      run: 'b013_live_01',
      id,
      at: nowMs + mtimeTick,
      until: nowMs + 270 * 60_000,
      trigger: 'SCHEDULED',
      outcome: null,
      scenarioWeights: { bullish: 55, bearish: 17, range: 28 },
      stance: 'BULLISH',
      directionalBias: 'BULLISH',
      entryPermission: 'SELECTIVE',
      confidence: 'MEDIUM',
      verdict: `Report ${id}`,
      anchors: { BTCUSDT: '48200.0' },
      primarySymbols: ['BTCUSDT'],
      watchSymbols: [],
      avoidSymbols: [],
      playbooks: {
        BTCUSDT: {
          tier: 'PRIMARY',
          bias: 'LONG',
          engine: 'LEAD_DISCRETION',
          newEntry: 'ALLOW',
          pendingEntry: 'KEEP',
          thesisStatus: 'INTACT',
          entryZone: '47940–48090 support zone',
          invalidZone: '1h close < 47217.7',
          targetZone: 'T1 48709 -> T2 49547',
          rationale: 'initial',
          ...pbOverrides,
        },
      },
      ...topOverrides,
    }
    writeFileSync(directivePath, JSON.stringify(payload, null, 2) + '\n'.repeat(mtimeTick), 'utf8')
  }

  // R1 establishes initial baseline
  writeDirective('R1_INIT', 1, {})
  hooks.checkWorkspaceIntelDirective(nowMs + 100, 'paper', modPlan.accountKey)
  await hooks.processOutbox(nowMs + 200)
  leadMsgs.length = 0
  subagentMsgs.length = 0

  // R2 (`UPDATE_VIEW` / tighter invalidZone ONLY — Lead's `reasons.length === 0`!)
  writeDirective('R2_TIGHTER_INVALID', 2, {
    invalidZone: '1h close < 47731.4',
    targetZone: 'T1 48600 -> T2 49100',
  })
  const r2Triggered = hooks.checkWorkspaceIntelDirective(nowMs + 1000, 'paper', modPlan.accountKey)
  assert.equal(r2Triggered, true, 'Open-position directive shift must return true even when Lead reasons.length === 0')
  await hooks.processOutbox(nowMs + 1200)
  assert.equal(leadMsgs.length, 0, 'Lead must stay silent on UPDATE_VIEW when entryZone/newEntry unchanged')
  assert.equal(subagentMsgs.length, 1, 'Open-position Plan Subagent MUST receive PLAN_INTEL_DIRECTIVE_UPDATE')
  assert.ok(subagentMsgs[0].text.includes('PLAN_INTEL_DIRECTIVE_UPDATE'))
  assert.ok(subagentMsgs[0].text.includes('47731.4'))

  // R3 (No further change to invalidZone/targetZone -> `rosterPrev` comparison MUST stay 100% silent!)
  writeDirective('R3_UNCHANGED', 3, {
    invalidZone: '1h close < 47731.4',
    targetZone: 'T1 48600 -> T2 49100',
  })
  const r3Triggered = hooks.checkWorkspaceIntelDirective(nowMs + 2000, 'paper', modPlan.accountKey)
  assert.equal(r3Triggered, false, 'rosterPrev baseline must prevent duplicate wakeups on subsequent unchanged reports')
  await hooks.processOutbox(nowMs + 2200)
  assert.equal(subagentMsgs.length, 1)

  // R4 (`WITHDRAW`: newEntry ALLOW -> WAIT) -> wakes both Lead and open-position Plan Subagent!
  writeDirective('R4_WITHDRAW', 4, {
    newEntry: 'WAIT',
    invalidZone: '1h close < 47731.4',
    targetZone: 'T1 48600 -> T2 49100',
  }, {
    trigger: 'TARGET_HIT',
    outcome: 'WITHDRAW',
    scenarioWeights: { bullish: 52, bearish: 18, range: 30 },
  })
  hooks.checkWorkspaceIntelDirective(nowMs + 3000, 'paper', modPlan.accountKey)
  await hooks.processOutbox(nowMs + 3200)
  assert.equal(subagentMsgs.length, 2, 'WITHDRAW must wake open-position Plan Subagent')
  assert.ok(subagentMsgs[1].text.includes('撤回开仓许可'))
  assert.ok(subagentMsgs[1].text.includes('TARGET_HIT'))

  // R4b (Consecutive WITHDRAW: R4 was TARGET_HIT + WITHDRAW at 52%; R4b turns into non-TARGET_HIT VOLUME_SPIKE + WITHDRAW at 51% with same zones -> MUST wake!)
  writeDirective('R4b_NON_TARGET_WITHDRAW', 5, {
    newEntry: 'WAIT',
    invalidZone: '1h close < 47731.4',
    targetZone: 'T1 48600 -> T2 49100',
  }, {
    trigger: 'VOLUME_SPIKE',
    outcome: 'WITHDRAW',
    scenarioWeights: { bullish: 51, bearish: 19, range: 30 },
  })
  const r4bTriggered = hooks.checkWorkspaceIntelDirective(nowMs + 3500, 'paper', modPlan.accountKey)
  assert.equal(r4bTriggered, true, 'Transition from TARGET_HIT WITHDRAW to non-TARGET_HIT WITHDRAW must wake Plan Subagent')
  await hooks.processOutbox(nowMs + 3600)
  assert.equal(subagentMsgs.length, 3)
  assert.ok(subagentMsgs[2].text.includes('非目标命中退潮型撤回许可'))

  // R4c (Repeated non-TARGET_HIT WITHDRAW with unchanged 51% weight & zones -> MUST NOT spam!)
  writeDirective('R4c_REPEAT_NON_TARGET_WITHDRAW', 6, {
    newEntry: 'WAIT',
    invalidZone: '1h close < 47731.4',
    targetZone: 'T1 48600 -> T2 49100',
  }, {
    trigger: 'VOLUME_SPIKE',
    outcome: 'WITHDRAW',
    scenarioWeights: { bullish: 51, bearish: 19, range: 30 },
  })
  const r4cTriggered = hooks.checkWorkspaceIntelDirective(nowMs + 3800, 'paper', modPlan.accountKey)
  assert.equal(r4cTriggered, false, 'Repeated non-TARGET_HIT WITHDRAW with no new drop must not spam')
  await hooks.processOutbox(nowMs + 3900)
  assert.equal(subagentMsgs.length, 3)

  // R5 (`UPDATE_VIEW` dropping main scenario weight from 51% -> 40% (<42%) while newEntry/zones stay unchanged!)
  writeDirective('R5_WEIGHT_CRASH', 7, {
    newEntry: 'WAIT',
    invalidZone: '1h close < 47731.4',
    targetZone: 'T1 48600 -> T2 49100',
  }, {
    trigger: 'STRUCTURE_BREAK',
    outcome: 'UPDATE_VIEW',
    scenarioWeights: { bullish: 40, bearish: 28, range: 32 },
  })
  const r5Triggered = hooks.checkWorkspaceIntelDirective(nowMs + 4000, 'paper', modPlan.accountKey)
  assert.equal(r5Triggered, true, 'Main scenario weight crossing <42% on UPDATE_VIEW must wake Plan Subagent')
  await hooks.processOutbox(nowMs + 4200)
  assert.equal(subagentMsgs.length, 4)
  assert.ok(subagentMsgs[3].text.includes('同向主剧本权重跌破 42%'))
})
