import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { RiskGuard } from '../src/host/riskGuard'
import { PaperUmGateway } from '../src/host/paperUm'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import {
  HookEngine,
  advanceHookEpisode,
  extractEntryZoneBounds,
  type HookEpisodeSpec,
} from '../src/host/hooks'
import type { Bar } from '../src/market/analysis'

function makeClosedBars(count: number, lastClose = 95000, barTimeOffsetSec = 0): Bar[] {
  const baseSec = 1734000000 + barTimeOffsetSec
  const bars: Bar[] = []
  for (let i = 0; i < count; i++) {
    const t = baseSec + i * 900
    const px = 94000 + i * 25
    bars.push({
      time: t,
      end: (t + 900) * 1000 - 1,
      open: px - 10,
      high: px + 40,
      low: px - 50,
      close: i === count - 1 ? lastClose : px,
      volume: i === count - 1 ? 40 : 100, // last bar has shrunk volume (volumeRatio < 0.6) & long lower wick!
    })
  }
  const last = bars[bars.length - 1]
  last.open = lastClose - 10
  last.close = lastClose
  last.high = lastClose + 5
  last.low = lastClose - 60 // lowerWick = 50, body = 10 -> lowerWick = 5 * body!
  return bars
}

test('[P1-1] 侧栏关闭超 25s 且新开 16 个临时流时常驻 Hook K 线流不回收，同一根收盘 K 线重复推送不重复触发', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-hooks-p1-'))
  const store = new Store(join(dir, 'hooks.sqlite'))
  const feeds = new Feeds(store, async () => [])
  // Prevent real outbound WebSockets in offline unit test by stubbing detail() socket creation
  let fakeBars = makeClosedBars(40, 95200)
  ;(feeds as any).detail = function (m: string, s: string, i: string, mark = false) {
    const key = [m, s, i, mark].join(':')
    if (!this.details.has(key)) {
      this.ensureDetailSlot()
      this.details.set(key, {
        at: Date.now() - 120_000, // pretend idle for 120s (> 25s threshold!)
        events: new Map(),
        socket: { close() {}, last: Date.now() },
      })
    }
    return this.details.get(key)
  }
  feeds.chart = async () => ({ bars: fakeBars, live: true, mark: undefined })

  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'paper', workspacePath: dir }, { connected: false })
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds, (symbol) => ({
    symbol,
    markPrice: 95200,
    bidPrice: 95199,
    askPrice: 95201,
    lastPrice: 95200,
    quoteTs: Date.now(),
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 0)

  t.after(() => {
    hooks.shutdown()
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  // Create a declarative JSON DSL hook (shrinking volume + long lower wick > 2x body)
  const created = await hooks.manage(
    {
      action: 'create',
      kind: 'dsl',
      symbol: 'BTCUSDT',
      interval: '15m',
      once: false,
      cooldownSec: 5,
      onBarClose: true,
      prompt: '15m 缩量长下影线确认',
      spec: {
        all: [
          { left: 'lowerWick', op: 'gt', right: { field: 'body', mul: 2 } },
          { left: 'volumeRatio', op: 'lt', right: 0.8 },
        ],
      },
    },
    'sess-main',
  )
  assert.equal(created.dryRun.matchedNow, true)
  const pinnedKey = created.hook.pinnedKey
  assert.ok(feeds.isDetailPinned(pinnedKey))

  // Open 18 unpinned UI temporary detail streams & run maintain() -> pinnedKey MUST survive!
  for (let n = 0; n < 18; n++) {
    ;(feeds as any).detail('um', `TEMP${n}USDT`, '5m', false)
  }
  ;(feeds as any).maintain()
  assert.ok((feeds as any).details.has(pinnedKey), 'Pinned hook stream must not be evicted after >25s or >15 UI slots')

  // Same closed K-line pushed 3 times -> must NOT trigger because initialBarTime already recorded current bar
  await hooks.tick()
  await hooks.tick()
  assert.equal(hooks.listOutbox().length, 0)

  // Advance to a NEW closed 15m K-line, then evaluate 3 times on that same new bar -> must trigger EXACTLY ONCE!
  fakeBars = makeClosedBars(41, 95300)
  await hooks.tick(Date.now() + 10_000)
  await hooks.tick(Date.now() + 20_000)
  await hooks.tick(Date.now() + 30_000)
  assert.equal(hooks.listOutbox().length, 1, 'Same closed K-line must trigger at most once')
})

test('[P1-3] 会话防抖合并、flush() 失败持久化退避重试与归档会话安全拦截', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-outbox-p1-'))
  const store = new Store(join(dir, 'outbox.sqlite'))
  const feeds = new Feeds(store, async () => [])
  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'paper', workspacePath: dir }, { connected: false })
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  // 40ms coalesce window for fast deterministic test
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 40)

  t.after(() => {
    hooks.shutdown()
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const deliveredMessages: any[] = []
  let flushSuccess = false
  const archivedSessionIds = ['sess-archived']

  hooks.bindHostContext({
    get(serviceName: string) {
      if (serviceName === 'workspaceRegistry') return { archivedSessionIds }
      if (serviceName === 'sessionController') {
        return {
          async resolveAgent(sessionId: string) {
            return {
              agent: {
                id: sessionId,
                session: { id: sessionId },
                followup(msg: any) {
                  deliveredMessages.push(msg)
                },
              },
            }
          },
        }
      }
      if (serviceName === 'sessions') {
        return {
          async flush() {
            return flushSuccess
          },
        }
      }
      return undefined
    },
  })

  // 1) 3 rapid events within 40ms coalesce window -> merged into 1 Outbox item!
  hooks.enqueueWakeup({ env: 'paper', accountKey: 'paper:default', sessionId: 'sess-live', priority: 'TRADE', summary: '子单1成交', detail: { n: 1 } })
  hooks.enqueueWakeup({ env: 'paper', accountKey: 'paper:default', sessionId: 'sess-live', priority: 'TRADE', summary: '子单2成交', detail: { n: 2 } })
  hooks.enqueueWakeup({ env: 'paper', accountKey: 'paper:default', sessionId: 'sess-live', priority: 'TRADE', summary: '子单3成交', detail: { n: 3 } })
  hooks.enqueueWakeup({ env: 'paper', accountKey: 'paper:default', sessionId: 'sess-archived', priority: 'SIGNAL', summary: '归档会话测试', detail: {} })

  await new Promise((r) => setTimeout(r, 90))

  const allOutbox = hooks.listOutbox()
  assert.equal(allOutbox.length, 2)
  const archivedItem = allOutbox.find((x) => x.sessionId === 'sess-archived')!
  assert.equal(archivedItem.status, 'paused_archived')

  // First attempt had flushSuccess = false -> item MUST remain 'pending' for retry, not falsely 'delivered'!
  const liveItem = allOutbox.find((x) => x.sessionId === 'sess-live')!
  assert.equal(liveItem.status, 'pending')
  assert.equal(liveItem.attempts, 1)
  assert.match(liveItem.lastError, /flush=false/)

  // Now persistence recovers -> force retry time and run processOutbox -> transitions to 'delivered'!
  flushSuccess = true
  await hooks.processOutbox(Date.now() + 10_000)
  const updatedLive = hooks.listOutbox().find((x) => x.sessionId === 'sess-live')!
  assert.equal(updatedLive.status, 'delivered')
  assert.ok(updatedLive.deliveredAt)
  assert.match(deliveredMessages.at(-1).content[0].text, /3 项事件触发/)
})

test('[P1-4] 修改策略文件后历史已开仓计划仍锁定原 strategyHash，且复盘游标不重复统计旧样本', async (t) => {
  const wsDir = mkdtempSync(join(tmpdir(), 'dsh-ws-evo-'))
  mkdirSync(join(wsDir, 'strategies', 'um-trend-pullback'), { recursive: true })
  const stratFile = join(wsDir, 'strategies', 'um-trend-pullback', 'v1.md')
  writeFileSync(stratFile, '# v1 original rules\nentry: EMA50 pullback\n')
  writeFileSync(join(wsDir, 'MEMORY.md'), '# initial memory\n')

  const store = new Store(join(wsDir, 'evo.sqlite'))
  const feeds = new Feeds(store, async () => [])
  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'paper', cooldownMs: 0, workspacePath: wsDir }, { connected: false })
  const mirror = new WorkspaceMirror(store, () => wsDir)
  const paper = new PaperUmGateway(store, feeds, (symbol) => {
    const px = symbol.startsWith('ETH') ? 3000 : 95000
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
    }
  })
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  paper.onOrderEvent = (ev) => void plans.handleOrderEvent(ev)

  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(wsDir, { recursive: true, force: true })
  })

  const plan1 = await plans.openPlan(
    {
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.002',
      stopLossPrice: 94000,
      strategyId: 'um-trend-pullback',
      strategyVersion: 'v1',
      thesis: 'first trade before edit',
    },
    { sessionId: 's1', modelId: 'deepseek/deepseek-reasoner' },
  )
  await plans.logDecision(
    {
      symbol: 'ETHUSDT',
      decision: 'skip',
      strategyId: 'um-trend-pullback',
      strategyVersion: 'v1',
      reason: '4h structure bearish',
    },
    { sessionId: 's1', modelId: 'deepseek/deepseek-reasoner' },
  )

  // Agent edits v1.md & MEMORY.md later
  writeFileSync(stratFile, '# v1 modified text\nentry: stricter volume filter\n')
  writeFileSync(join(wsDir, 'MEMORY.md'), '# updated memory after review 1\n')

  const plan2 = await plans.openPlan(
    {
      symbol: 'ETHUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.02',
      stopLossPrice: 2900,
      strategyId: 'um-trend-pullback',
      strategyVersion: 'v1',
      thesis: 'second trade after edit',
    },
    { sessionId: 's1', modelId: 'openai/gpt-6.3-astra' },
  )

  const reloadedPlan1 = plans.getPlan(plan1.planId)!
  assert.equal(reloadedPlan1.strategyHash, plan1.strategyHash)
  assert.notEqual(plan2.strategyHash, reloadedPlan1.strategyHash, 'Strategy modification must produce distinct hash while preserving historical trade binding')
  assert.notEqual(plan2.memoryHash, reloadedPlan1.memoryHash)
  assert.equal(reloadedPlan1.modelId, 'deepseek/deepseek-reasoner')
  assert.equal(plan2.modelId, 'openai/gpt-6.3-astra')

  // Verify review cursor (afterSeq) prevents double-counting previous decisions
  const firstBatch = plans.listDecisions({ afterSeq: 0 })
  assert.equal(firstBatch.length, 3) // open1, skip, open2
  const cursor = firstBatch.at(-1)!.seq
  assert.equal(plans.listDecisions({ afterSeq: cursor }).length, 0)

  await plans.logDecision({
    symbol: 'BTCUSDT',
    decision: 'watch',
    strategyId: 'um-trend-pullback',
    strategyVersion: 'v1',
    reason: 'waiting for 15m close',
  })
  const secondBatch = plans.listDecisions({ afterSeq: cursor })
  assert.equal(secondBatch.length, 1)
  assert.equal(secondBatch[0].decision, 'watch')

  // Verify JSONL workspace mirror exists and strips raw account tokens
  const decisionsJsonl = readFileSync(join(wsDir, 'records', 'decisions.jsonl'), 'utf8').trim().split('\n')
  assert.equal(decisionsJsonl.length, 4)
})

test('[V3-1 & V3-2] 40U 模拟本金重置与分级防插队投递：SIGNAL/RESEARCH 忙时排队合并、TRADE/CRITICAL 忙时即时穿透', async (t) => {
  const wsDir = mkdtempSync(join(tmpdir(), 'dsh-ws-v3-'))
  const store = new Store(join(wsDir, 'v3.sqlite'))
  const feeds = new Feeds(store, async () => [])
  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'paper', cooldownMs: 0, workspacePath: wsDir }, { connected: false })
  const mirror = new WorkspaceMirror(store, () => wsDir)
  const paper = new PaperUmGateway(store, feeds)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 20)

  t.after(() => {
    hooks.shutdown()
    feeds.stop()
    store.close()
    rmSync(wsDir, { recursive: true, force: true })
  })

  // 1) Paper reset supports 40 USDT (down to 10 USDT) and rejects < 10 USDT
  assert.throws(() => paper.reset(5), /10 至 1亿/)
  const snap40 = await paper.reset(40)
  assert.equal(snap40.equityUsdt, 40)
  assert.equal(snap40.availableUsdt, 40)

  // 2) Bind host context with a busy running session
  const delivered: any[] = []
  const liveAgent: any = {
    id: 'sess-duty',
    status: 'running',
    session: { id: 'sess-duty' },
    inbox: { nextTurn: [], nextStep: [] },
    followup(msg: any) {
      delivered.push(msg)
    },
  }
  hooks.bindHostContext({
    get(svc: string) {
      if (svc === 'agents') return { get: (sid: string) => (sid === 'sess-duty' ? liveAgent : undefined) }
      if (svc === 'sessions') return { flush: async () => true }
      return undefined
    },
  })

  // Enqueue SIGNAL + RESEARCH across multiple intervals while session is running -> must defer & merge into 1 pending row
  hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-duty',
    priority: 'SIGNAL',
    summary: 'ETH 5m 结构触发',
    detail: { step: 1 },
  })
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(delivered.length, 0, 'SIGNAL must not interrupt mid-turn while agent.status is running')

  hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-duty',
    priority: 'SIGNAL',
    summary: 'SOL 5m 放量突破',
    detail: { step: 2 },
  })
  hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-duty',
    priority: 'RESEARCH',
    summary: '独立研究员课题完成',
    detail: { step: 3 },
  })
  await hooks.processOutbox(Date.now() + 200)
  assert.equal(delivered.length, 0, 'Merged SIGNAL/RESEARCH must stay queued while turn is still running')

  const pendingSignals = hooks.listOutbox().filter((r) => r.priority === 'SIGNAL')
  assert.equal(pendingSignals.length, 1, 'Multiple busy-period SIGNAL/RESEARCH events must coalesce into 1 row')
  assert.equal(pendingSignals[0].status, 'pending')
  assert.equal(pendingSignals[0].attempts, 0, 'Busy deferral must not increment failure attempts')

  // 3) TRADE and CRITICAL penetrate immediately even while agent.status === 'running'
  hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-duty',
    priority: 'TRADE',
    summary: 'ETH 限价单成交',
    detail: { fill: true },
  })
  hooks.enqueueWakeup({
    env: 'paper',
    accountKey: 'paper:default',
    sessionId: 'sess-duty',
    priority: 'CRITICAL',
    summary: '硬风控紧急提醒',
    detail: { alert: true },
  })
  await new Promise((r) => setTimeout(r, 50))
  await hooks.processOutbox(Date.now() + 500)
  assert.equal(delivered.length, 2, 'CRITICAL and TRADE must deliver immediately even while session is busy')
  assert.match(delivered[0].content[0].text, /优先级=CRITICAL/)
  assert.match(delivered[1].content[0].text, /优先级=TRADE/)

  // 4) Session finishes turn (status -> 'idle') -> next processOutbox delivers the single merged SIGNAL row
  liveAgent.status = 'idle'
  await hooks.processOutbox(Date.now() + 1000)
  assert.equal(delivered.length, 3)
  assert.match(delivered[2].content[0].text, /优先级=SIGNAL/)
  assert.match(delivered[2].content[0].text, /3 项事件触发/)
  assert.doesNotMatch(delivered[2].content[0].text, /完成决策（或记录 log_decision）/)
})

test('[v3.3.2] extractEntryZoneBounds 分句抗观察线干扰、checkWorkspaceIntelDirective 累计小漂移/同中点扩界/0-PRIMARY下WATCH变更唤醒与脱敏白名单镜像', async (t) => {
  // 1) Clause-aware parser vectors (identical to Python bridge.py vectors)
  assert.deepEqual(extractEntryZoneBounds('100–101 只检查。首选 105–106', 103), {
    low: 105,
    high: 106,
    mid: 105.5,
  })
  assert.deepEqual(
    extractEntryZoneBounds(
      '46528.1–46546.95只检查能否重回小时箱内。首选等扫过46760进入46767.6–46849.3未回补缺口',
      46386.9,
    ),
    { low: 46767.6, high: 46849.3, mid: 46808.45 },
  )
  assert.deepEqual(
    extractEntryZoneBounds(
      '保留46612–46714.5反压带，前高46655.6为扫高线；46385.5及46439.1–46446.3未回补缺口只观察',
      46328.46,
    ),
    { low: 46612, high: 46714.5, mid: 46663.25 },
  )
  assert.deepEqual(
    extractEntryZoneBounds('只观察59.62–59.71未回补缺口，需先扫过59.685，再试59.60–59.62失败', 59.39),
    { low: 59.62, high: 59.71, mid: 59.665 },
  )
  assert.equal(
    extractEntryZoneBounds('100–101 或 108–109 双候选未定', 104),
    null,
    'Ambiguous disjoint ranges without preferred marker must return null',
  )
  assert.equal(
    extractEntryZoneBounds('59.45–59.92区间回避；59.62–59.77仅观察反弹力度', 59.52),
    null,
    'AVOID + pure observation clause must return null',
  )

  // 2) Directive shift cumulative drift, WATCH coverage under 0-PRIMARY & same-PRIMARY, and targetSid retry
  const wsDir = mkdtempSync(join(tmpdir(), 'dsh-intel-332-'))
  mkdirSync(join(wsDir, 'intel'), { recursive: true })
  const store = new Store(join(wsDir, 'intel332.sqlite'))
  const feeds = new Feeds(store, async () => [])
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'paper',
      paused: false,
      symbolWhitelist: ['BTCUSDC', 'SOLUSDC'],
      workspacePath: wsDir,
    },
    { connected: false },
  )
  const mirror = new WorkspaceMirror(store, () => wsDir)
  const paper = new PaperUmGateway(store, feeds)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 10)

  t.after(() => {
    hooks.shutdown()
    feeds.stop()
    store.close()
    rmSync(wsDir, { recursive: true, force: true })
  })

  // Verify sanitized .runtime_policy.json mirror
  const synced = mirror.syncRuntimePolicy(risk.config, 1_797_766_000_000)
  assert.equal(synced, true)
  const policyObj = JSON.parse(readFileSync(join(wsDir, 'intel', '.runtime_policy.json'), 'utf8'))
  assert.equal(policyObj.mode, 'paper')
  assert.equal(policyObj.rawWhitelistCount, 2)
  assert.deepEqual(policyObj.symbolWhitelist, ['BTCUSDC', 'SOLUSDC'])
  assert.equal('boundLiveUid' in policyObj, false)

  const sidecar = join(wsDir, 'intel', '.latest_directive.json')
  let now = 1_797_766_000_000
  let step = 0
  const writeSidecar = (obj: Record<string, any>) => {
    step++
    writeFileSync(sidecar, JSON.stringify(obj, null, 2) + '\n'.repeat(step))
  }

  const mkPb = (tier: string, bias: string, entryZone: string, newEntry = 'WAIT') => ({
    tier,
    newEntry,
    pendingEntry: tier === 'AVOID' ? 'CANCEL' : 'REVIEW',
    thesisStatus: tier === 'AVOID' ? 'NONE' : 'INTACT',
    bias,
    engine: tier === 'AVOID' ? 'NO_TRADE' : 'SWEEP_RECLAIM',
    entryZone,
    invalidZone: '110',
    targetZone: '95',
    rationale: 'test',
  })

  // Before Lead attaches (`targetSid` missing): initial fresh report R1 must NOT consume seenKey!
  writeSidecar({
    id: 'R1',
    at: now,
    until: now + 3_600_000,
    stance: 'BEARISH',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'MEDIUM',
    verdict: 'init',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: ['BTCUSDC'],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: [],
    playbooks: {
      BTCUSDC: mkPb('PRIMARY', 'SHORT', '100.00–101.00'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '102.00–103.00'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 1000, 'paper', 'paper:default'), false)

  // Now attach Lead session -> retrying same R1 succeeds and enqueues wakeup #1!
  hooks.noteActiveSession('sess-lead-332', 'paper', 'paper:default')
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 2000, 'paper', 'paper:default'), true)
  assert.equal(hooks.listOutbox().length, 1)

  // R2: BTC shifts -15 bps (100.00–101.00 -> 99.85–100.85, ~14.9bps < 20bps) -> 0 wakeup, notified baseline stays R1!
  writeSidecar({
    id: 'R2',
    at: now + 60_000,
    until: now + 3_660_000,
    stance: 'BEARISH',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'MEDIUM',
    verdict: 'step1',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: ['BTCUSDC'],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: [],
    playbooks: {
      BTCUSDC: mkPb('PRIMARY', 'SHORT', '99.85–100.85'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '102.00–103.00'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 61_000, 'paper', 'paper:default'), false)

  // R3: BTC shifts another -15 bps (99.85–100.85 -> 99.70–100.70, cumulative ~29.9bps >= 20bps vs R1!) -> MUST wake!
  writeSidecar({
    id: 'R3',
    at: now + 120_000,
    until: now + 3_720_000,
    stance: 'BEARISH',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'MEDIUM',
    verdict: 'step2 cumulative',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: ['BTCUSDC'],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: [],
    playbooks: {
      BTCUSDC: mkPb('PRIMARY', 'SHORT', '99.70–100.70'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '102.00–103.00'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 121_000, 'paper', 'paper:default'), true)

  // R4: Same midpoint (100.20), but boundary widens >= 20bps (99.70–100.70 -> 99.45–100.95, 25bps low/high shift) -> MUST wake!
  writeSidecar({
    id: 'R4',
    at: now + 180_000,
    until: now + 3_780_000,
    stance: 'BEARISH',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'MEDIUM',
    verdict: 'same mid wider bounds',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: ['BTCUSDC'],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: [],
    playbooks: {
      BTCUSDC: mkPb('PRIMARY', 'SHORT', '99.45–100.95'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '102.00–103.00'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 181_000, 'paper', 'paper:default'), true)

  // R5: Same PRIMARY (BTC unchanged), newEntry flips WAIT -> ALLOW -> MUST wake!
  writeSidecar({
    id: 'R5',
    at: now + 240_000,
    until: now + 3_840_000,
    stance: 'BEARISH',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'MEDIUM',
    verdict: 'primary allow',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: ['BTCUSDC'],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: [],
    playbooks: {
      BTCUSDC: mkPb('PRIMARY', 'SHORT', '99.45–100.95', 'ALLOW'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '102.00–103.00'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 241_000, 'paper', 'paper:default'), true)

  // R6 -> R7: Consecutive 0-PRIMARY reports (`primarySymbols: [] -> []`), WATCH ETH shifts zone by 30bps -> MUST wake!
  writeSidecar({
    id: 'R6',
    at: now + 300_000,
    until: now + 3_900_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: '0 primary keep watch',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: [],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: ['BTCUSDC'],
    playbooks: {
      BTCUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '102.00–103.00'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 301_000, 'paper', 'paper:default'), true)

  writeSidecar({
    id: 'R7',
    at: now + 360_000,
    until: now + 3_960_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: '0 primary watch shifted 35bps',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: [],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: ['BTCUSDC'],
    playbooks: {
      BTCUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '102.40–103.40'),
    },
  })
  assert.equal(
    hooks.checkWorkspaceIntelDirective(now + 361_000, 'paper', 'paper:default'),
    true,
    'WATCH entryZone shift under consecutive 0-PRIMARY reports MUST trigger INTEL_DIRECTIVE_SHIFT!',
  )

  // R8 -> R9: Same WATCH outer bounds (101–103), inner mandatory sweep trigger shifts 102 -> 102.8 (~78bps >= 20bps) -> MUST wake!
  writeSidecar({
    run: 'b011_live_01',
    id: 'R8',
    at: now + 420_000,
    until: now + 4_020_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: 'watch sweep 102',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: [],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: ['BTCUSDC'],
    playbooks: {
      BTCUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '101–103（必扫 102 收回 101 下）'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 421_000, 'paper', 'paper:default'), true)

  writeSidecar({
    run: 'b011_live_01',
    id: 'R9',
    at: now + 480_000,
    until: now + 4_080_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: 'watch sweep shifted 102 -> 102.8 inside unchanged 101-103 band',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: [],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: ['BTCUSDC'],
    playbooks: {
      BTCUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '101–103（必扫 102.8 收回 101 下）'),
    },
  })
  assert.equal(
    hooks.checkWorkspaceIntelDirective(now + 481_000, 'paper', 'paper:default'),
    true,
    'Inner sweep trigger shift (102 -> 102.8) inside unchanged 101-103 band MUST wake Lead!',
  )

  // R10 -> R11: WATCH -> AVOID (with 0 active SIGNAL hooks, silent) -> back to same-zone WATCH -> MUST wake on return!
  writeSidecar({
    run: 'b011_live_01',
    id: 'R10',
    at: now + 540_000,
    until: now + 4_140_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: 'eth watch temporarily removed to avoid',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: [],
    watchSymbols: [],
    avoidSymbols: ['BTCUSDC', 'ETHUSDC'],
    playbooks: {
      BTCUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
      ETHUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 541_000, 'paper', 'paper:default'), false)

  writeSidecar({
    run: 'b011_live_01',
    id: 'R11',
    at: now + 600_000,
    until: now + 4_200_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: 'eth watch restored at same 101-103 zone',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: [],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: ['BTCUSDC'],
    playbooks: {
      BTCUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '101–103（必扫 102.8 收回 101 下）'),
    },
  })
  assert.equal(
    hooks.checkWorkspaceIntelDirective(now + 601_000, 'paper', 'paper:default'),
    true,
    'WATCH -> AVOID -> same-zone WATCH round-trip MUST trigger newlyAddedWatch wakeup!',
  )

  // Epoch cutover (`run: b011_live_01` -> `run: b011_live_02`) reusing same reportId `R11` -> MUST NOT be deduplicated!
  writeSidecar({
    run: 'b011_live_02',
    id: 'R11',
    at: now + 660_000,
    until: now + 4_260_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: 'new isolation run reusing report id R11',
    anchors: { BTCUSDC: '100', ETHUSDC: '100' },
    primarySymbols: [],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: ['BTCUSDC'],
    playbooks: {
      BTCUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '108–109'),
    },
  })
  assert.equal(
    hooks.checkWorkspaceIntelDirective(now + 661_000, 'paper', 'paper:default'),
    true,
    'Switching isolation `run` MUST isolate deduplication & baseline even when reusing last report ID!',
  )

  // Recheck Counterexample #2a: BTC outer zone fixed at 46612–46714.5, reclaim fixed at 46612,
  // mandatory sweep shifts 46615 -> 46710 (~20.38 bps, within 3 / 4.5 of outer bounds!) -> MUST wake once & deduplicate identical repeat!
  writeSidecar({
    run: 'b011_recheck_btc',
    id: 'RB1',
    at: now + 700_000,
    until: now + 4_300_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: 'btc watch sweep 46615',
    anchors: { BTCUSDC: '46514.60', ETHUSDC: '100' },
    primarySymbols: [],
    watchSymbols: ['BTCUSDC'],
    avoidSymbols: ['ETHUSDC'],
    playbooks: {
      BTCUSDC: mkPb('WATCH', 'SHORT', '46612–46714.5（必扫46615，收回46612）'),
      ETHUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 701_000, 'paper', 'paper:default'), true)

  writeSidecar({
    run: 'b011_recheck_btc',
    id: 'RB2',
    at: now + 760_000,
    until: now + 4_360_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: 'btc watch sweep shifted to 46710 (+20.38bps)',
    anchors: { BTCUSDC: '46514.60', ETHUSDC: '100' },
    primarySymbols: [],
    watchSymbols: ['BTCUSDC'],
    avoidSymbols: ['ETHUSDC'],
    playbooks: {
      BTCUSDC: mkPb('WATCH', 'SHORT', '46612–46714.5（必扫46710，收回46612）'),
      ETHUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
    },
  })
  assert.equal(
    hooks.checkWorkspaceIntelDirective(now + 761_000, 'paper', 'paper:default'),
    true,
    'Sweep price shift 46615 -> 46710 (20.38 bps) near outer bounds 46612-46714.5 MUST wake Lead!',
  )

  // Identical content in RB2_dup -> MUST NOT notify a second time!
  writeSidecar({
    run: 'b011_recheck_btc',
    id: 'RB2_dup',
    at: now + 820_000,
    until: now + 4_420_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: 'unchanged repeat',
    anchors: { BTCUSDC: '46514.60', ETHUSDC: '100' },
    primarySymbols: [],
    watchSymbols: ['BTCUSDC'],
    avoidSymbols: ['ETHUSDC'],
    playbooks: {
      BTCUSDC: mkPb('WATCH', 'SHORT', '46612–46714.5（必扫46710，收回46612）'),
      ETHUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 821_000, 'paper', 'paper:default'), false)

  // Recheck Counterexample #2b: 101–103 band with mandatory sweep 101.1 -> 102.9 (~178 bps near outer bounds) -> MUST wake once!
  writeSidecar({
    run: 'b011_recheck_eth',
    id: 'RE1',
    at: now + 880_000,
    until: now + 4_480_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: '101.1 sweep',
    anchors: { BTCUSDC: '46514.60', ETHUSDC: '102' },
    primarySymbols: [],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: ['BTCUSDC'],
    playbooks: {
      BTCUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '101–103（必扫 101.1，收回 101）'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(now + 881_000, 'paper', 'paper:default'), true)

  writeSidecar({
    run: 'b011_recheck_eth',
    id: 'RE2',
    at: now + 940_000,
    until: now + 4_540_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: '102.9 sweep',
    anchors: { BTCUSDC: '46514.60', ETHUSDC: '102' },
    primarySymbols: [],
    watchSymbols: ['ETHUSDC'],
    avoidSymbols: ['BTCUSDC'],
    playbooks: {
      BTCUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
      ETHUSDC: mkPb('WATCH', 'SHORT', '101–103（必扫 102.9，收回 101）'),
    },
  })
  assert.equal(
    hooks.checkWorkspaceIntelDirective(now + 941_000, 'paper', 'paper:default'),
    true,
    'Sweep price shift 101.1 -> 102.9 (~178 bps) near 101-103 bounds MUST wake Lead!',
  )

  // Recheck Qualification #3a: New `run` (`b011_late_handoff`) whose unexpired first report (`RE2` reused ID)
  // is first read 11 minutes after `at` (`now - at === 660_000 > 10m`, `now < until`) -> MUST wake once, then silence unchanged `RE3`!
  const lateCheckNow = now + 1_600_000
  writeSidecar({
    run: 'b011_late_handoff',
    id: 'RE2',
    at: lateCheckNow - 660_000,
    until: lateCheckNow + 3_600_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: 'late first read in new run',
    anchors: { BTCUSDC: '46514.60', ETHUSDC: '102' },
    primarySymbols: [],
    watchSymbols: ['BTCUSDC'],
    avoidSymbols: ['ETHUSDC'],
    playbooks: {
      BTCUSDC: mkPb('WATCH', 'SHORT', '46800–46900（必扫46888，收回46800）'),
      ETHUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
    },
  })
  assert.equal(
    hooks.checkWorkspaceIntelDirective(lateCheckNow, 'paper', 'paper:default'),
    true,
    'Valid unexpired first report of a newly switched `run` read at +11m MUST still wake Lead once!',
  )

  writeSidecar({
    run: 'b011_late_handoff',
    id: 'RE3',
    at: lateCheckNow - 60_000,
    until: lateCheckNow + 3_600_000,
    stance: 'RANGE',
    directionalBias: 'BEARISH',
    entryPermission: 'WAIT',
    confidence: 'LOW',
    verdict: 'same content next report in new run',
    anchors: { BTCUSDC: '46514.60', ETHUSDC: '102' },
    primarySymbols: [],
    watchSymbols: ['BTCUSDC'],
    avoidSymbols: ['ETHUSDC'],
    playbooks: {
      BTCUSDC: mkPb('WATCH', 'SHORT', '46800–46900（必扫46888，收回46800）'),
      ETHUSDC: mkPb('AVOID', 'NEUTRAL', '—', 'BLOCK'),
    },
  })
  assert.equal(hooks.checkWorkspaceIntelDirective(lateCheckNow + 5_000, 'paper', 'paper:default'), false)
})

test('[v3.3.3 Episode Matrix] 进区前旧吸收不沿用、02:35 正反序区分、同刻歧义/跨世代断流标未知、04:35 标记价与成交价隔离、05:37 撤销不复活及 SHORT 对称', () => {
  const baseLong: HookEpisodeSpec = {
    opportunityKey: 'b011_live_02:R_0202:ETHUSDC:LONG',
    side: 'LONG',
    sweepZone: [1508.91, 1511.25],
    reclaimPrice: 1511.25,
    worstPrice: 1512.0,
    cancelPrice: 1502.38,
    priceSource: 'last',
  }
  const mkMicro = (
    absorption: 'BULLISH_ABSORPTION' | 'BEARISH_ABSORPTION' | 'NONE',
    tradeEpochAt = 1_000_000,
    live = true,
    tradeStreamLive = true,
  ) => ({
    live,
    tradeStreamLive,
    tradeEpochAt,
    absorptionReady: live && tradeStreamLive && absorption !== 'NONE',
    absorption,
  })

  // 1) Pre-entry absorption MUST NOT carry over when zone sweep itself has no absorption
  let st1 = advanceHookEpisode(baseLong, null, {
    ts: 1_010_000,
    lastPrice: 1513.0,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 1_010_000,
    micro: mkMicro('BULLISH_ABSORPTION'),
  })
  assert.equal(st1.verdict, 'NOT_ENTERED')
  assert.equal(st1.inZoneAbsorptionConfirmed, false)

  st1 = advanceHookEpisode(baseLong, st1, {
    ts: 1_012_000,
    lastPrice: 1510.4,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 1_012_000,
    micro: mkMicro('NONE'),
  })
  assert.equal(st1.verdict, 'IN_ZONE_WAITING_RECLAIM')
  assert.equal(st1.inZoneAbsorptionConfirmed, false)

  st1 = advanceHookEpisode(baseLong, st1, {
    ts: 1_015_000,
    lastPrice: 1511.35,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 1_015_000,
    micro: mkMicro('NONE'),
  })
  assert.equal(st1.verdict, 'RECLAIMED_WITHOUT_PRIOR_ABSORPTION')

  // 2) 02:35 Forward vs Reverse Order:
  // 2a) Forward: enter -> in-zone BULLISH_ABSORPTION -> absorption fades -> reclaim -> 25s wakeup delay -> ABSORPTION_BEFORE_RECLAIM
  let stFwd = advanceHookEpisode(baseLong, null, {
    ts: 2_001_000,
    lastPrice: 1510.6,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 2_001_000,
    micro: mkMicro('NONE', 2_000_000),
  })
  stFwd = advanceHookEpisode(baseLong, stFwd, {
    ts: 2_003_000,
    lastPrice: 1509.8,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 2_003_000,
    micro: mkMicro('BULLISH_ABSORPTION', 2_000_000),
  })
  assert.equal(stFwd.inZoneAbsorptionConfirmed, true)
  // Absorption fades as price climbs toward reclaim
  stFwd = advanceHookEpisode(baseLong, stFwd, {
    ts: 2_006_000,
    lastPrice: 1511.05,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 2_006_000,
    micro: mkMicro('NONE', 2_000_000),
  })
  // Reclaim while current snapshot is NONE -> prior latched absorption proves ABSORPTION_BEFORE_RECLAIM!
  stFwd = advanceHookEpisode(baseLong, stFwd, {
    ts: 2_008_000,
    lastPrice: 1511.3,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 2_008_000,
    micro: mkMicro('NONE', 2_000_000),
  })
  assert.equal(stFwd.verdict, 'ABSORPTION_BEFORE_RECLAIM')
  assert.equal(stFwd.withinWorstAtReclaim, true)
  // 25s later price drifts past worstPrice 1512.0 -> 1512.6, then pulls back to 1511.8
  stFwd = advanceHookEpisode(baseLong, stFwd, {
    ts: 2_033_000,
    lastPrice: 1512.6,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 2_033_000,
    micro: mkMicro('NONE', 2_000_000),
  })
  assert.equal(stFwd.verdict, 'ABSORPTION_BEFORE_RECLAIM')
  assert.equal(stFwd.exceededWorstAfterReclaimAt, 2_033_000)
  assert.equal(stFwd.currentlyWithinWorst, false)

  // 2b) Reverse: enter -> reclaim WITHOUT absorption -> post-reclaim absorption 3s later -> MUST stay RECLAIMED_WITHOUT_PRIOR_ABSORPTION!
  let stRev = advanceHookEpisode(baseLong, null, {
    ts: 2_101_000,
    lastPrice: 1510.6,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 2_101_000,
    micro: mkMicro('NONE', 2_000_000),
  })
  stRev = advanceHookEpisode(baseLong, stRev, {
    ts: 2_104_000,
    lastPrice: 1511.35,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 2_104_000,
    micro: mkMicro('NONE', 2_000_000),
  })
  assert.equal(stRev.verdict, 'RECLAIMED_WITHOUT_PRIOR_ABSORPTION')
  stRev = advanceHookEpisode(baseLong, stRev, {
    ts: 2_107_000,
    lastPrice: 1511.45,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 2_107_000,
    micro: mkMicro('BULLISH_ABSORPTION', 2_000_000),
  })
  assert.equal(stRev.verdict, 'RECLAIMED_WITHOUT_PRIOR_ABSORPTION', 'Post-reclaim absorption MUST NOT backfill verdict!')
  assert.equal(stRev.postReclaimAbsorptionSeenAt, 2_107_000)

  // 3) Same-tick / same-millisecond order ambiguity & cross-epoch blackout -> STREAM_GAP_OR_ORDER_UNKNOWN
  let stSameTick = advanceHookEpisode(baseLong, null, {
    ts: 3_001_000,
    lastPrice: 1510.5,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 3_001_000,
    micro: mkMicro('NONE', 3_000_000),
  })
  stSameTick = advanceHookEpisode(baseLong, stSameTick, {
    ts: 3_002_000,
    lastPrice: 1511.35,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 3_002_000,
    micro: mkMicro('BULLISH_ABSORPTION', 3_000_000),
  })
  assert.equal(stSameTick.sameTickOrderAmbiguous, true)
  assert.equal(stSameTick.verdict, 'STREAM_GAP_OR_ORDER_UNKNOWN')

  let stSameMs = advanceHookEpisode(baseLong, null, {
    ts: 3_101_000,
    lastPrice: 1510.5,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 3_101_000,
    micro: mkMicro('NONE', 3_000_000),
  })
  stSameMs = advanceHookEpisode(baseLong, stSameMs, {
    ts: 3_102_000,
    lastPrice: 1510.8,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 3_102_000,
    micro: mkMicro('BULLISH_ABSORPTION', 3_000_000),
  })
  stSameMs = advanceHookEpisode(baseLong, stSameMs, {
    ts: 3_102_000, // exact same millisecond as first absorption!
    lastPrice: 1511.35,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 3_102_000,
    micro: mkMicro('BULLISH_ABSORPTION', 3_000_000),
  })
  assert.equal(stSameMs.sameTickOrderAmbiguous, true)
  assert.equal(stSameMs.verdict, 'STREAM_GAP_OR_ORDER_UNKNOWN')

  let stGap = advanceHookEpisode(baseLong, null, {
    ts: 3_201_000,
    lastPrice: 1510.5,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 3_201_000,
    micro: mkMicro('NONE', 3_000_000),
  })
  // Trade epoch shifts from 3_000_000 -> 3_240_000 after reconnect
  stGap = advanceHookEpisode(baseLong, stGap, {
    ts: 3_241_000,
    lastPrice: 1510.3,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 3_241_000,
    micro: mkMicro('BULLISH_ABSORPTION', 3_240_000),
  })
  stGap = advanceHookEpisode(baseLong, stGap, {
    ts: 3_245_000,
    lastPrice: 1511.4,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 3_245_000,
    micro: mkMicro('BULLISH_ABSORPTION', 3_240_000),
  })
  assert.equal(stGap.streamBrokenDuringEpisode, true)
  assert.equal(stGap.verdict, 'STREAM_GAP_OR_ORDER_UNKNOWN')

  // 4) 04:35 BTC markPrice crosses 46331.4 while lastPrice (46320.0) has NOT crossed (or lastPriceSource is mark_fallback)
  const btcSpec: HookEpisodeSpec = {
    side: 'LONG',
    sweepZone: [46246.3, 46331.4],
    reclaimPrice: 46331.4,
    cancelPrice: 46095.0,
    priceSource: 'last',
  }
  let stBtc = advanceHookEpisode(btcSpec, null, {
    ts: 4_001_000,
    lastPrice: 46320.0,
    markPrice: 46335.5, // mark already above reclaimPrice!
    lastPriceSource: 'agg_trade',
    lastTradeTs: 4_001_000,
    micro: mkMicro('BULLISH_ABSORPTION', 4_000_000),
  })
  assert.equal(stBtc.verdict, 'IN_ZONE_WAITING_RECLAIM')
  assert.equal(stBtc.reclaimedAt, null)
  assert.equal(stBtc.currentlyReclaimed, false)

  // Missing real lastPrice (mark_fallback) while markPrice is above reclaim MUST mark streamBroken and NOT fake reclaim!
  stBtc = advanceHookEpisode(btcSpec, stBtc, {
    ts: 4_003_000,
    lastPrice: 46338.0,
    markPrice: 46338.0,
    lastPriceSource: 'mark_fallback',
    micro: mkMicro('BULLISH_ABSORPTION', 4_000_000),
  })
  assert.equal(stBtc.reclaimedAt, null)
  assert.equal(stBtc.streamBrokenDuringEpisode, true)

  // 5) 05:37 Cancel-first & SHORT symmetry: hit cancelPrice -> permanently CANCELED_FIRST (never resurrects!)
  const solShort: HookEpisodeSpec = {
    side: 'SHORT',
    sweepZone: [59.17, 59.38],
    reclaimPrice: 59.17,
    worstPrice: 59.05,
    cancelPrice: 59.5,
    priceSource: 'last',
  }
  let stCancel = advanceHookEpisode(solShort, null, {
    ts: 5_001_000,
    lastPrice: 59.28,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 5_001_000,
    micro: mkMicro('BEARISH_ABSORPTION', 5_000_000),
  })
  assert.equal(stCancel.verdict, 'IN_ZONE_WAITING_RECLAIM')
  // Breaches cancelPrice 59.50 -> 59.53
  stCancel = advanceHookEpisode(solShort, stCancel, {
    ts: 5_004_000,
    lastPrice: 59.53,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 5_004_000,
    micro: mkMicro('NONE', 5_000_000),
  })
  assert.equal(stCancel.verdict, 'CANCELED_FIRST')
  assert.equal(stCancel.canceledAt, 5_004_000)
  // Returns into zone with BEARISH_ABSORPTION and reclaims 59.12 -> MUST remain CANCELED_FIRST!
  stCancel = advanceHookEpisode(solShort, stCancel, {
    ts: 5_008_000,
    lastPrice: 59.26,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 5_008_000,
    micro: mkMicro('BEARISH_ABSORPTION', 5_000_000),
  })
  stCancel = advanceHookEpisode(solShort, stCancel, {
    ts: 5_010_000,
    lastPrice: 59.12,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 5_010_000,
    micro: mkMicro('BEARISH_ABSORPTION', 5_000_000),
  })
  assert.equal(stCancel.verdict, 'CANCELED_FIRST')
  assert.equal(stCancel.reclaimedAt, null)

  // Valid SHORT sweep-reclaim without cancel breach (strict enteredZoneAt < inZoneAbsorptionFirstAt < reclaimedAt) -> ABSORPTION_BEFORE_RECLAIM
  let stShortOk = advanceHookEpisode(solShort, null, {
    ts: 5_101_000,
    lastPrice: 59.25,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 5_101_000,
    micro: mkMicro('BEARISH_ABSORPTION', 5_000_000),
  })
  assert.equal(stShortOk.inZoneAbsorptionConfirmed, false, 'Entry tick (ts === enteredZoneAt) MUST NOT latch pre-entry 5m absorption')
  stShortOk = advanceHookEpisode(solShort, stShortOk, {
    ts: 5_103_000,
    lastPrice: 59.28,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 5_103_000,
    micro: mkMicro('BEARISH_ABSORPTION', 5_000_000),
  })
  assert.equal(stShortOk.inZoneAbsorptionConfirmed, true)
  stShortOk = advanceHookEpisode(solShort, stShortOk, {
    ts: 5_105_000,
    lastPrice: 59.14,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 5_105_000,
    micro: mkMicro('NONE', 5_000_000),
  })
  assert.equal(stShortOk.verdict, 'ABSORPTION_BEFORE_RECLAIM')
  assert.equal(stShortOk.withinWorstAtReclaim, true)

  // 6) Tight (<8bp) pre-entry 5m rolling absorption + 1 tiny entry trade + non-trade heartbeat tick + immediate reclaim -> MUST NOT pass!
  let stTightCarry = advanceHookEpisode(baseLong, null, {
    ts: 6_001_000,
    lastPrice: 1511.4, // <8bp outside [1508.91, 1511.25] with pre-existing 5m BULLISH_ABSORPTION
    lastPriceSource: 'agg_trade',
    lastTradeTs: 6_001_000,
    micro: mkMicro('BULLISH_ABSORPTION', 6_000_000),
  })
  assert.equal(stTightCarry.preEntryAbsorptionActive, true)
  // First tiny trade steps inside zone at 1511.15; 5m rolling window still carries pre-entry BULLISH_ABSORPTION
  stTightCarry = advanceHookEpisode(baseLong, stTightCarry, {
    ts: 6_002_000,
    lastPrice: 1511.15,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 6_002_000,
    micro: mkMicro('BULLISH_ABSORPTION', 6_000_000),
  })
  assert.equal(stTightCarry.inZoneAbsorptionConfirmed, false)
  // Passive BBO/mark heartbeat arrives at 6_002_400 with NO new post-entry trade (lastTradeTs still 6_002_000 === enteredZoneAt)
  stTightCarry = advanceHookEpisode(baseLong, stTightCarry, {
    ts: 6_002_400,
    lastPrice: 1511.15,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 6_002_000,
    micro: mkMicro('BULLISH_ABSORPTION', 6_000_000),
  })
  assert.equal(stTightCarry.inZoneAbsorptionConfirmed, false, 'Heartbeat without a post-entry trade MUST NOT latch pre-entry absorption')
  // Reclaims 1511.35 on next trade while 5m absorption fades -> RECLAIMED_WITHOUT_PRIOR_ABSORPTION
  stTightCarry = advanceHookEpisode(baseLong, stTightCarry, {
    ts: 6_003_000,
    lastPrice: 1511.35,
    lastPriceSource: 'agg_trade',
    lastTradeTs: 6_003_000,
    micro: mkMicro('NONE', 6_000_000),
  })
  assert.equal(stTightCarry.verdict, 'RECLAIMED_WITHOUT_PRIOR_ABSORPTION')
})

test('[v3.3.3 HookEngine E2E] price Hook 真实 live_bbo 注入（bookSource 显式标记）与 onRealtimeTick 亚秒级密封 episodeEvidence + microAtTrigger 投递', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-hooks-ep-e2e-'))
  const store = new Store(join(dir, 'hooks.sqlite'))
  const feeds = new Feeds(store, async () => [])
  ;(feeds as any).start = async () => {}
  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'live', workspacePath: dir }, { connected: true, uid: '100001' })
  const mirror = new WorkspaceMirror(store, () => dir)
  const paper = new PaperUmGateway(store, feeds)
  const plans = new TradePlanManager(store, risk, mirror, () => paper)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => paper, undefined, 0)

  t.after(() => {
    hooks.shutdown()
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const baseTs = Date.now() - 20_000
  // Seed initial market quote above sweepZone [1509, 1511.25] (no BBO yet -> bookSource should be mark_fallback)
  ;(feeds as any).marks.set('ETHUSDC', { symbol: 'ETHUSDC', markPrice: '1513.5', time: Date.now() })
  ;(feeds as any).tick.um.set('ETHUSDC', {
    symbol: 'ETHUSDC',
    price: 1513.5,
    volume: 10_000_000,
    change: 0,
    high: 1520,
    low: 1500,
    ts: Date.now(),
  })

  const created = await hooks.manage(
    {
      action: 'create',
      kind: 'price',
      symbol: 'ETHUSDC',
      interval: '15m',
      once: true,
      prompt: 'ETH 扫入 1509-1511.25 区内吸收后收回 1511.25',
      spec: {
        rule: 'cross_above',
        threshold: 1511.25,
        useLastPrice: true,
      },
      episode: {
        opportunityKey: 'b011_live_02:R_0202:ETHUSDC:LONG',
        side: 'LONG',
        sweepZone: [1509.0, 1511.25],
        reclaimPrice: 1511.25,
        worstPrice: 1512.0,
        cancelPrice: 1505.0,
        priceSource: 'last',
      },
    },
    'sess-lead-333',
  )
  assert.equal(created.dryRun.quote.bookSource, 'mark_fallback')
  assert.equal(created.dryRun.episodeEvidence.verdict, 'NOT_ENTERED')

  // Simulate sub-second WebSocket ticks BETWEEN two HookEngine.tick() intervals:
  // 1) Sweep into zone 1510.0 with heavy seller effort absorbed by resting bid (BULLISH_ABSORPTION)
  for (let i = 0; i < 12; i++) {
    const ts = baseTs + i * 1_000
    feeds.micro.onBookTicker('um', 'ETHUSDC', 1509.95, 60, 1510.05, 20, ts)
    feeds.micro.onAggTrade('um', 'ETHUSDC', 1510.0, 8, true, ts + 50, `sell_${i}`)
    hooks.onRealtimeTick({
      market: 'um',
      symbol: 'ETHUSDC',
      lastPrice: 1510.0,
      markPrice: 1510.0,
      bidPrice: 1509.95,
      askPrice: 1510.05,
      ts: ts + 50,
    })
  }
  const midHook = hooks.getHook(created.hook.id)!
  assert.equal(midHook.episodeState?.verdict, 'IN_ZONE_WAITING_RECLAIM')
  assert.equal(midHook.episodeState?.inZoneAbsorptionConfirmed, true)

  // 2) Buyers lift price past 1511.25 -> 1511.40 (lifting 5m buy ratio to ~51% > 42% so point-in-time absorption fades to NONE!)
  const reclaimTs = Date.now()
  for (let j = 0; j < 4; j++) {
    feeds.micro.onAggTrade('um', 'ETHUSDC', 1511.4, 25, false, reclaimTs - (3 - j) * 200, `buy_${j}`)
  }
  feeds.micro.onBookTicker('um', 'ETHUSDC', 1511.35, 35, 1511.45, 25, reclaimTs)
  ;(feeds as any).marks.set('ETHUSDC', { symbol: 'ETHUSDC', markPrice: '1511.42', time: reclaimTs })
  ;(feeds as any).tick.um.set('ETHUSDC', {
    symbol: 'ETHUSDC',
    price: 1511.4,
    volume: 10_200_000,
    change: 0,
    high: 1520,
    low: 1500,
    ts: reclaimTs,
  })
  hooks.onRealtimeTick({
    market: 'um',
    symbol: 'ETHUSDC',
    lastPrice: 1511.4,
    markPrice: 1511.42,
    bidPrice: 1511.35,
    askPrice: 1511.45,
    ts: reclaimTs,
  })
  // Even when the entire sweep (1513.5 -> 1510.0 -> 1511.4) happens between two 2.5s tick() polls,
  // onRealtimeTick tracked the in-zone extreme in last_quote_price so cross_above fires deterministically!
  await hooks.tick(reclaimTs + 100)

  const outbox = hooks.listOutbox()
  assert.equal(outbox.length, 1)
  const items = JSON.parse(String((store.db.prepare(`SELECT items_json FROM hook_outbox WHERE id=?`).get(outbox[0].id) as any).items_json))
  const item = items[0]
  // Even for a `kind="price"` Hook (needs.book === false), live BBO 1511.35 / 1511.45 is injected with bookSource='live_bbo'!
  assert.equal(item.quote.bookSource, 'live_bbo')
  assert.equal(item.quote.bidPrice, 1511.35)
  assert.equal(item.quote.askPrice, 1511.45)
  assert.equal(item.quote.lastPriceSource, 'agg_trade')
  assert.ok(item.microAtTrigger && item.microAtTrigger.live === true)
  // Current microAtTrigger.absorption already faded to NONE (+9.27bp bounce off 1510 > 8bp),
  // YET sealed episodeEvidence deterministically proves ABSORPTION_BEFORE_RECLAIM!
  assert.equal(item.microAtTrigger.absorption, 'NONE')
  assert.equal(item.episodeEvidence.verdict, 'ABSORPTION_BEFORE_RECLAIM')
  assert.equal(item.episodeEvidence.withinWorstAtReclaim, true)
  assert.ok(item.episodeEvidence.enteredZoneAt < item.episodeEvidence.inZoneAbsorptionFirstAt)
  assert.ok(item.episodeEvidence.inZoneAbsorptionFirstAt < item.episodeEvidence.reclaimedAt)

  // Async buildEvalInput micro-race test:
  // Create a DSL Hook (needs.bars === true -> awaits feeds.chart()) while price is 1513.5;
  // during await feeds.chart(), onRealtimeTick sweeps into zone (1510.2) without hitting a 5s SQLite write
  // AND/OR with timestamp > tick(now). Verify in-memory lastQuotePrice is never clobbered and cross_above fires!
  const raceNow = Date.now() + 5_000
  ;(feeds as any).marks.set('ETHUSDC', { symbol: 'ETHUSDC', markPrice: '1513.5', time: raceNow })
  ;(feeds as any).tick.um.set('ETHUSDC', {
    symbol: 'ETHUSDC',
    price: 1513.5,
    volume: 10_300_000,
    change: 0,
    high: 1520,
    low: 1500,
    ts: raceNow,
  })
  feeds.micro.onAggTrade('um', 'ETHUSDC', 1513.5, 5, false, raceNow, 'race_init')
  feeds.chart = async () => ({ bars: makeClosedBars(30, 1513), live: true, mark: undefined })

  const raceHook = await hooks.manage(
    {
      action: 'create',
      kind: 'dsl',
      symbol: 'ETHUSDC',
      interval: '15m',
      onBarClose: false,
      once: true,
      prompt: '并发异步 buildEvalInput 快针测试',
      spec: {
        all: [
          { left: 'lastPrice', op: 'cross_above', right: 1511.25 },
          { left: 'rsi14', op: 'gt', right: 0 },
        ],
      },
      episode: {
        side: 'LONG',
        sweepZone: [1509.0, 1511.25],
        reclaimPrice: 1511.25,
        priceSource: 'last',
      },
    },
    'sess-lead-333',
  )

  // First tick(raceNow + 1000) snapshots 1513.5, and mid-flight inside feeds.chart() a sub-second wick hits 1510.4 -> 1510.1
  let injectedMidAwait = false
  feeds.chart = async () => {
    if (!injectedMidAwait) {
      injectedMidAwait = true
      // Tick 1 enters zone at raceNow + 1100 (writes SQLite @ 1510.4), Tick 2 deepens to 1510.1 at raceNow + 1200 (<5s heartbeat, memory-only!)
      feeds.micro.onAggTrade('um', 'ETHUSDC', 1510.4, 2, true, raceNow + 1100, 'race_w1')
      hooks.onRealtimeTick({ market: 'um', symbol: 'ETHUSDC', lastPrice: 1510.4, markPrice: 1510.4, ts: raceNow + 1100 })
      feeds.micro.onAggTrade('um', 'ETHUSDC', 1510.1, 2, true, raceNow + 1200, 'race_w2')
      hooks.onRealtimeTick({ market: 'um', symbol: 'ETHUSDC', lastPrice: 1510.1, markPrice: 1510.1, ts: raceNow + 1200 })
    }
    return { bars: makeClosedBars(30, 1513), live: true, mark: undefined }
  }
  await hooks.tick(raceNow + 1000)
  // Stale tick(raceNow + 1000) quote 1513.5 MUST NOT clobber fresher in-zone lastQuotePrice 1510.1!
  assert.equal(hooks.getHook(raceHook.hook.id)?.lastQuotePrice, 1510.1)

  // Now price bounces to 1511.50 and next tick() runs -> cross_above(1511.25) MUST fire!
  feeds.micro.onAggTrade('um', 'ETHUSDC', 1511.5, 4, false, raceNow + 2000, 'race_rec')
  ;(feeds as any).marks.set('ETHUSDC', { symbol: 'ETHUSDC', markPrice: '1511.5', time: raceNow + 2000 })
  await hooks.tick(raceNow + 2100)
  assert.equal(hooks.getHook(raceHook.hook.id)?.status, 'triggered')
  assert.equal(hooks.listOutbox().length, 2)
})
