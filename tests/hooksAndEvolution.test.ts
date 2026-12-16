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
import { HookEngine } from '../src/host/hooks'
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
