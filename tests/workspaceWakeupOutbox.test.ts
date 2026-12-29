import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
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

test('[Workspace Wakeup Outbox] Cold-boot deferral without swallowing, multi-envelope non-interference, v3.3.6 read-only upgrade watermarks, directional sides isolation, env & inode safety', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-wakeup-outbox-'))
  const intelDir = join(dir, 'intel')
  mkdirSync(intelDir, { recursive: true })
  const outboxPath = join(intelDir, '.wakeup_outbox.jsonl')
  const directivePath = join(intelDir, '.latest_directive.json')

  const store = new Store(join(dir, 'outbox.sqlite'))
  const feeds = new Feeds(store, async () => [])
  const prices: Record<string, number> = {
    BTCUSDT: 49500,
    ETHUSDT: 1600,
    SOLUSDT: 61.5,
    BNBUSDT: 470,
  }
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
  feeds.chart = async (v: any) => {
    const px = prices[String(v?.symbol || '')] ?? 1600
    return { bars: makeBars(48, px), live: true, mark: px }
  }
  ;(feeds as any).liveQuote = async (symbol: string) => {
    const px = prices[symbol] ?? 1600
    return {
      symbol,
      markPrice: px,
      lastPrice: px,
      bidPrice: px - 0.1,
      askPrice: px + 0.1,
      ts: Date.now(),
    }
  }

  const leadMsgs: string[] = []
  const subagentMsgs: Array<{ childId: string; text: string }> = []
  const agentsMap = new Map<string, any>()
  const leadSid = 'session-v15-lead'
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
            const childId = `child-outbox-${spawnSeq}`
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
  risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      workspacePath: dir,
      symbolWhitelist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'],
      cooldownMs: 0,
    },
    { connected: false },
  )
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds, (symbol) => {
    const px = prices[symbol] ?? 1600
    return {
      symbol,
      markPrice: px,
      bidPrice: px - 0.1,
      askPrice: px + 0.1,
      lastPrice: px,
      quoteTs: Date.now(),
      stepSize: '0.001',
      tickSize: '0.01',
      minQty: '0.001',
      minNotional: 5,
    }
  })
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 0)
  hooks.bindHostContext(fakeHostCtx)
  const accKey = 'paper:default'

  t.after(() => {
    hooks.shutdown()
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const writeOutbox = (envelopes: any[]) => {
    writeFileSync(outboxPath, envelopes.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8')
  }

  const nowMs = Date.now()
  const outboxEnvelopes: any[] = []

  // =========================================================================
  // 1. Cold-boot deferral + zero-side-effect bypass of checkWorkspaceIntelDirective
  // =========================================================================
  writeFileSync(
    directivePath,
    JSON.stringify({
      schemaVersion: 5,
      wakeupManagedBy: 'workspace_outbox',
      run: 'b015_test',
      id: 'R15_BOOT',
      stance: 'BULLISH',
      at: nowMs,
      until: nowMs + 16_200_000,
      anchors: { ETHUSDT: '1600' },
      playbooks: {
        ETHUSDT: {
          tier: 'PRIMARY',
          bias: 'LONG',
          newEntry: 'ALLOW',
          entryRange: [1598.5, 1604.5],
          invalidPrice: 1586.5,
          targets: [1624.93, 1631.73],
        },
      },
    }),
    'utf8',
  )
  outboxEnvelopes.push({
    schemaVersion: 1,
    env: 'paper',
    eventId: 'wk_b015_test_R15_BOOT_lead',
    dedupeToken: 'b015_test::R15_BOOT',
    createdAt: nowMs,
    expiresAt: nowMs + 16_200_000,
    target: 'lead',
    priority: 'SIGNAL',
    summary: '[全局判断切换] BULLISH(MEDIUM) · 主攻[ETHUSDT] · 首次发布全局战略剧本',
    payload: {
      event: 'INTEL_DIRECTIVE_SHIFT',
      reportId: 'R15_BOOT',
      stance: 'BULLISH',
      reasons: ['首次发布全局战略剧本 (BULLISH)'],
    },
  })
  writeOutbox(outboxEnvelopes)

  // Tick 1 BEFORE any Lead session is attached: MUST defer without checkWorkspaceIntelDirective writing lastSeenIntelReportId!
  await hooks.tick()
  assert.equal(leadMsgs.length, 0, 'No Lead session attached yet on Tick 1')
  assert.equal(
    store.get<string>(`lastSeenIntelReportId:paper:${accKey}`, ''),
    '',
    'checkWorkspaceIntelDirective must NOT mutate lastSeenIntelReportId when wakeupManagedBy === workspace_outbox',
  )
  assert.deepEqual(
    store.get<string[]>(`seenWakeupOutboxIds:paper:${accKey}`, []),
    [],
    'Deferred envelope must not be marked seen before Lead session attaches',
  )

  // Now mount Lead session and run Tick 2 WITHOUT touching disk files: MUST deliver deferred wakeup!
  agentsMap.set(leadSid, {
    id: leadSid,
    status: 'idle',
    inbox: { nextTurn: [], nextStep: [] },
    session: { id: leadSid, tokenUsage: { totalTokens: 5000 } },
    followup(msg: any) {
      leadMsgs.push(String(msg?.content?.[0]?.text || ''))
    },
  })
  hooks.noteActiveSession(leadSid)

  await hooks.tick()
  assert.equal(leadMsgs.length, 1, 'Deferred cold-boot wakeup must fire once Lead session mounts')
  assert.ok(leadMsgs[0].includes('R15_BOOT'))

  // Tick 3: statSync cache hit & eventId in seenWakeupOutboxIds -> 0 duplicate wakeups
  await hooks.tick()
  assert.equal(leadMsgs.length, 1)

  // =========================================================================
  // 2. Conditional `lead_if_exposed` zero-token silence + multi-envelope same `dedupeToken` non-interference
  // =========================================================================
  // 2a) Unexposed `SOLUSDT` -> 0 tokens, marked seen immediately
  outboxEnvelopes.push({
    schemaVersion: 1,
    env: 'paper',
    eventId: 'wk_b015_test_R15_UNEXPOSED_exposed',
    dedupeToken: 'b015_test::R15_UNEXPOSED',
    createdAt: nowMs + 1000,
    expiresAt: nowMs + 16_200_000,
    target: 'lead_if_exposed',
    symbols: ['SOLUSDT'],
    exposureRules: [{ symbols: ['SOLUSDT'], match: ['active_signals', 'working_entries'], reason: 'SOL转入避雷' }],
    priority: 'SIGNAL',
    summary: '[全局判断切换] SOL转入避雷',
    payload: { event: 'INTEL_DIRECTIVE_SHIFT', reportId: 'R15_UNEXPOSED' },
  })
  writeOutbox(outboxEnvelopes)
  await hooks.tick()
  assert.equal(leadMsgs.length, 1, 'Unexposed lead_if_exposed must consume 0 tokens')
  assert.ok(
    store.get<string[]>(`seenWakeupOutboxIds:paper:${accKey}`, []).includes('wk_b015_test_R15_UNEXPOSED_exposed'),
  )

  // 2b) Create active root SIGNAL hook on ETHUSDT, open BTCUSDT LONG plan & SOLUSDT SHORT plan
  await hooks.manage(
    {
      action: 'create',
      symbol: 'ETHUSDT',
      interval: '15m',
      kind: 'price',
      priority: 'SIGNAL',
      spec: { rule: 'below', threshold: 1590.0 },
      prompt: 'ETH pullback sentinel',
    },
    leadSid,
  )
  const btcLongPlan = await plans.openPlan(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.002',
      leverage: 5,
      stopLossPrice: 48900,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v15',
      thesis: '[单腿计划][主线单] BTC long test',
    },
    { sessionId: leadSid, modelId: 'deepseek-reasoner' },
  )
  const solShortPlan = await plans.openPlan(
    {
      symbol: 'SOLUSDT',
      side: 'SHORT',
      entryType: 'MARKET',
      quantity: '1',
      leverage: 5,
      stopLossPrice: 63.2,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v15',
      thesis: '[单腿计划][主线单] SOL short test',
    },
    { sessionId: leadSid, modelId: 'deepseek-reasoner' },
  )
  assert.equal(btcLongPlan.status, 'PROTECTED')
  assert.equal(solShortPlan.status, 'PROTECTED')
  const baselineSubMsgs = subagentMsgs.length

  // Emit 4 envelopes sharing the SAME `dedupeToken: 'b015_test::R15_MULTI'`:
  // - `wk_multi_exposed` (ETHUSDT has active SIGNAL hook -> MUST wake Lead)
  // - `wk_multi_btc_long` (BTCUSDT LONG open plan -> MUST wake BTC Plan Subagent)
  // - `wk_multi_sol_long` (SOLUSDT LONG -> MUST NOT wake SOLUSDT SHORT Plan Subagent!)
  // - `wk_multi_bnb_long` (BNBUSDT LONG has 0 open plans -> MUST be marked seen immediately!)
  outboxEnvelopes.push(
    {
      schemaVersion: 1,
      env: 'paper',
      eventId: 'wk_multi_exposed',
      dedupeToken: 'b015_test::R15_MULTI',
      createdAt: nowMs + 2000,
      expiresAt: nowMs + 16_200_000,
      target: 'lead_if_exposed',
      symbols: ['ETHUSDT'],
      exposureRules: [{ symbols: ['ETHUSDT'], match: ['active_signals'], reason: 'ETH哨兵转入禁做避雷' }],
      priority: 'SIGNAL',
      summary: '[全局判断切换] ETH哨兵转入禁做避雷',
      payload: { event: 'INTEL_DIRECTIVE_SHIFT', reportId: 'R15_MULTI' },
    },
    {
      schemaVersion: 1,
      env: 'paper',
      eventId: 'wk_multi_btc_long',
      dedupeToken: 'b015_test::R15_MULTI',
      createdAt: nowMs + 2000,
      expiresAt: nowMs + 16_200_000,
      target: 'open_plans',
      symbols: ['BTCUSDT'],
      sides: ['LONG'],
      priority: 'TRADE',
      summary: '[持仓研报更新] BTCUSDT LONG · 同向主剧本权重跌破 45% (52% → 44%)',
      payload: {
        event: 'PLAN_INTEL_DIRECTIVE_UPDATE',
        reportId: 'R15_MULTI',
        reasons: ['同向主剧本权重跌破 45% (52% → 44%)'],
      },
    },
    {
      schemaVersion: 1,
      env: 'paper',
      eventId: 'wk_multi_sol_long',
      dedupeToken: 'b015_test::R15_MULTI',
      createdAt: nowMs + 2000,
      expiresAt: nowMs + 16_200_000,
      target: 'open_plans',
      symbols: ['SOLUSDT'],
      sides: ['LONG'],
      priority: 'TRADE',
      summary: '[持仓研报更新] SOLUSDT LONG · 同向主剧本权重跌破 45%',
      payload: {
        event: 'PLAN_INTEL_DIRECTIVE_UPDATE',
        reportId: 'R15_MULTI',
        reasons: ['同向主剧本权重跌破 45%'],
      },
    },
    {
      schemaVersion: 1,
      env: 'paper',
      eventId: 'wk_multi_bnb_long',
      dedupeToken: 'b015_test::R15_MULTI',
      createdAt: nowMs + 2000,
      expiresAt: nowMs + 16_200_000,
      target: 'open_plans',
      symbols: ['BNBUSDT'],
      sides: ['LONG'],
      priority: 'TRADE',
      summary: '[持仓研报更新] BNBUSDT LONG · 同向主剧本权重跌破 45%',
      payload: {
        event: 'PLAN_INTEL_DIRECTIVE_UPDATE',
        reportId: 'R15_MULTI',
        reasons: ['同向主剧本权重跌破 45%'],
      },
    },
  )
  writeOutbox(outboxEnvelopes)
  await hooks.tick()

  assert.equal(leadMsgs.length, 2, 'Exposed lead_if_exposed must wake Lead without colliding with sibling envelopes')
  assert.ok(leadMsgs[1].includes('ETH哨兵转入禁做避雷'))
  assert.equal(
    subagentMsgs.length,
    baselineSubMsgs + 1,
    'ONLY BTCUSDT LONG Plan Subagent must be woken; SOLUSDT SHORT must NOT be disturbed by sides=["LONG"]',
  )
  assert.ok(subagentMsgs[subagentMsgs.length - 1].text.includes('BTCUSDT'))

  // Open a new BNBUSDT LONG plan AFTER `wk_multi_bnb_long` was already processed with 0 matching plans:
  // MUST NOT replay the old `wk_multi_bnb_long` update onto the newly opened plan!
  const bnbLongPlan = await plans.openPlan(
    {
      symbol: 'BNBUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.1',
      leverage: 5,
      stopLossPrice: 460,
      strategyId: 'um-discretionary-short',
      strategyVersion: 'v15',
      thesis: '[单腿计划][主线单] BNB opened later',
    },
    { sessionId: leadSid, modelId: 'deepseek-reasoner' },
  )
  assert.equal(bnbLongPlan.status, 'PROTECTED')
  await hooks.tick()
  assert.equal(subagentMsgs.length, baselineSubMsgs + 1, '0-match open_plans eventId must not replay on future plans')

  // =========================================================================
  // 3. Seamless v3.3.6 -> v3.3.7 read-only legacy upgrade watermarks
  // =========================================================================
  store.set(`lastSeenIntelReportId:paper:${accKey}`, 'b015_test::R_LEGACY_336')
  store.set(`lastPlanIntelSeen:${solShortPlan.planId}`, 'b015_test::R_LEGACY_336')

  outboxEnvelopes.push(
    {
      schemaVersion: 1,
      env: 'paper',
      eventId: 'wk_legacy_336_lead',
      dedupeToken: 'b015_test::R_LEGACY_336',
      createdAt: nowMs + 3000,
      expiresAt: nowMs + 16_200_000,
      target: 'lead',
      priority: 'SIGNAL',
      summary: '[全局判断切换] 已由 v3.3.6 投递过的研报',
      payload: { event: 'INTEL_DIRECTIVE_SHIFT', reportId: 'R_LEGACY_336' },
    },
    {
      schemaVersion: 1,
      env: 'paper',
      eventId: 'wk_legacy_336_sol_short',
      dedupeToken: 'b015_test::R_LEGACY_336',
      createdAt: nowMs + 3000,
      expiresAt: nowMs + 16_200_000,
      target: 'open_plans',
      symbols: ['SOLUSDT'],
      sides: ['SHORT'],
      priority: 'TRADE',
      summary: '[持仓研报更新] 已由 v3.3.6 投递过的持仓更新',
      payload: { event: 'PLAN_INTEL_DIRECTIVE_UPDATE', reportId: 'R_LEGACY_336', reasons: ['旧版已投递'] },
    },
  )
  writeOutbox(outboxEnvelopes)
  await hooks.tick()
  assert.equal(leadMsgs.length, 2, 'Read-only lastSeenIntelReportId watermark must suppress duplicate Lead wake on upgrade')
  assert.equal(
    subagentMsgs.length,
    baselineSubMsgs + 1,
    'Read-only lastPlanIntelSeen watermark must suppress duplicate Plan Subagent wake on upgrade',
  )

  // =========================================================================
  // 4. `env` isolation + atomic `inode` replacement with identical byte size + 1000-cap FIFO
  // =========================================================================
  // 4a) `env: 'live'` envelope must NOT fire in `paper` AND must NOT pollute paper's seenWakeupOutboxIds
  const singleLiveLine =
    JSON.stringify({
      schemaVersion: 1,
      env: 'live',
      eventId: 'wk_live_only_01',
      dedupeToken: 'b015_live::R_LIVE_1',
      createdAt: nowMs + 4000,
      expiresAt: nowMs + 16_200_000,
      target: 'lead',
      priority: 'SIGNAL',
      summary: '[LIVE 专属唤醒] PAPER 严禁消费',
      payload: { event: 'INTEL_DIRECTIVE_SHIFT', reportId: 'R_LIVE_01' },
    }) + '\n'
  writeFileSync(outboxPath, singleLiveLine, 'utf8')
  await hooks.tick()
  assert.equal(leadMsgs.length, 2, 'Paper mode must ignore env="live" envelopes')
  assert.ok(!store.get<string[]>(`seenWakeupOutboxIds:paper:${accKey}`, []).includes('wk_live_only_01'))

  // 4b) Atomic `renameSync` replacement with IDENTICAL byte length (`ino` changes, `size` identical!)
  const beforeStat = statSync(outboxPath)
  const rawSameLenObj = {
    schemaVersion: 1,
    env: 'paper',
    eventId: 'wk_same_size_02',
    dedupeToken: 'b015_p::R_PAPER_2',
    createdAt: nowMs + 4000,
    expiresAt: nowMs + 16_200_000,
    target: 'lead',
    priority: 'SIGNAL',
    summary: '',
    payload: { event: 'INTEL_DIRECTIVE_SHIFT', reportId: 'R_PAP_02' },
  }
  const baseBytes = Buffer.byteLength(JSON.stringify(rawSameLenObj) + '\n', 'utf8')
  const padNeeded = beforeStat.size - baseBytes
  assert.ok(padNeeded > 0, 'Padding budget must be positive')
  rawSameLenObj.summary = 'X'.repeat(padNeeded)
  const sameSizePaperLine = JSON.stringify(rawSameLenObj) + '\n'
  assert.equal(Buffer.byteLength(sameSizePaperLine, 'utf8'), beforeStat.size, 'Exact byte-size collision test')

  const tmpReplacePath = join(intelDir, '.wakeup_outbox.jsonl.tmp')
  writeFileSync(tmpReplacePath, sameSizePaperLine, 'utf8')
  renameSync(tmpReplacePath, outboxPath)
  const afterStat = statSync(outboxPath)
  assert.notEqual(afterStat.ino, beforeStat.ino, 'Atomic replace creates a fresh inode')
  assert.equal(afterStat.size, beforeStat.size)

  await hooks.tick()
  assert.equal(leadMsgs.length, 3, 'Inode-aware stat cache must detect atomic same-size replacement')
  assert.ok(leadMsgs[2].includes('R_PAP_02'))

  // 4c) 1000-cap FIFO > 200-line outbox retention
  const preSeeded = Array.from({ length: 1005 }, (_, i) => `wk_hist_${i}`)
  store.set(`seenWakeupOutboxIds:paper:${accKey}`, preSeeded)
  writeOutbox([
    {
      schemaVersion: 1,
      env: 'paper',
      eventId: 'wk_cap_check_final',
      dedupeToken: 'b015_p::R_CAP',
      createdAt: nowMs + 5000,
      expiresAt: nowMs + 16_200_000,
      target: 'lead',
      priority: 'SIGNAL',
      summary: '[容量截断校验]',
      payload: { event: 'INTEL_DIRECTIVE_SHIFT', reportId: 'R_CAP' },
    },
  ])
  await hooks.tick()
  const finalSeen = store.get<string[]>(`seenWakeupOutboxIds:paper:${accKey}`, [])
  assert.equal(finalSeen.length, 1000, 'seenWakeupOutboxIds must cap FIFO at 1000 (> 200 file lines)')
  assert.equal(finalSeen[finalSeen.length - 1], 'wk_cap_check_final')
  assert.ok(!finalSeen.includes('wk_hist_0'))
  assert.ok(finalSeen.includes('wk_hist_900'))
})
