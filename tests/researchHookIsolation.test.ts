import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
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

function makeBars(count: number, px = 46000): Bar[] {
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
      volume: 120,
    })
  }
  return out
}

test('[v3.3.4 RESEARCH Isolation] 空仓期 RESEARCH 建删与 once=true 触发绝不污染 Lead 焦点，且双向代码级防跨角色误删与漏传 priority', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-research-iso-'))
  mkdirSync(join(dir, 'intel'), { recursive: true })
  const store = new Store(join(dir, 'hooks.sqlite'))
  const feeds = new Feeds(store, async () => [])
  let currentMark = 46300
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

  const delivered: Array<{ sessionId: string; text: string }> = []
  const agentsMap = new Map<string, any>()
  const makeFakeAgent = (sid: string) => ({
    id: sid,
    status: 'idle',
    session: {
      id: sid,
      tokenUsage: { totalTokens: 12000 },
    },
    async prompt(msg: any) {
      const text = typeof msg === 'string' ? msg : JSON.stringify(msg)
      delivered.push({ sessionId: sid, text })
    },
  })
  const leadSid = 'session-lead-trader'
  const researchSid = 'session-market-outlook'
  agentsMap.set(leadSid, makeFakeAgent(leadSid))
  agentsMap.set(researchSid, makeFakeAgent(researchSid))
  const fakeHostCtx = {
    get(service: string) {
      if (service === 'agents') return agentsMap
      if (service === 'workspaceRegistry') return { archivedSessionIds: [] }
      if (service === 'tokenMeter') {
        return {
          contextPressure: () => ({ pressureTokens: 15000, contextWindow: 128000 }),
          measure: () => ({ totalTokens: 15000 }),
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

  // 1. Lead comes on duty (flat: 0 plans, creates 1 SIGNAL hook)
  hooks.noteActiveSession(leadSid)
  const leadHookRes = await hooks.manage(
    {
      action: 'create',
      kind: 'price',
      symbol: 'BTCUSDC',
      interval: '15m',
      priority: 'SIGNAL',
      once: true,
      prompt: 'Lead 空仓观察 46700 供给带',
      spec: { rule: 'above', threshold: 46700 },
    },
    leadSid,
  )
  const leadHookId = leadHookRes.hook.id
  assert.equal(store.get('lastActiveSession:paper:paper:default', ''), leadSid)
  assert.equal(hooks.resolveTargetSessionId('paper', 'paper:default'), leadSid)

  // Remove Lead's SIGNAL hook so Lead has ZERO active plans AND ZERO active hooks (pure flat waiting state!)
  await hooks.manage({ action: 'remove', id: leadHookId }, leadSid)

  // 2. Market Outlook Strategist creates 2 `priority="RESEARCH"` hooks while Lead is 100% flat
  const resHook1 = await hooks.manage(
    {
      action: 'create',
      kind: 'price',
      symbol: 'BTCUSDC',
      interval: '5m',
      priority: 'RESEARCH',
      once: true,
      expiresInSec: 15600,
      prompt: '二次探底鉴别区 45850 唤醒推演官核查现货吸收',
      spec: { rule: 'below', threshold: 45850 },
    },
    researchSid,
  )
  const resHook2 = await hooks.manage(
    {
      action: 'create',
      kind: 'price',
      symbol: 'BTCUSDC',
      interval: '15m',
      priority: 'RESEARCH',
      once: true,
      expiresInSec: 15600,
      prompt: '证伪分水岭 47030 唤醒推演官核查真假突破',
      spec: { rule: 'above', threshold: 47030 },
    },
    researchSid,
  )

  // Focus MUST remain 100% on Lead even though Strategist has the newest active hooks and Lead has 0 plans/hooks!
  assert.equal(store.get('lastActiveSession:paper:paper:default', ''), leadSid)
  assert.equal(store.get('lastActiveSession:any', ''), leadSid)
  assert.equal(hooks.resolveTargetSessionId('paper', 'paper:default'), leadSid)
  assert.equal(hooks.isResearchOnlySession(researchSid), true)
  assert.equal(hooks.isResearchOnlySession(leadSid), false)

  // 3. Priority-filtered listing works cleanly
  const onlyResList = await hooks.manage({ action: 'list', status: 'active', priority: 'RESEARCH' }, researchSid)
  assert.equal(onlyResList.hooks.length, 2)
  const onlySigList = await hooks.manage({ action: 'list', status: 'active', priority: 'SIGNAL' }, leadSid)
  assert.equal(onlySigList.hooks.length, 0)

  // 4. Hard code-level cross-role guard:
  // 4a) Strategist forgetting `priority="RESEARCH"` (would default to SIGNAL) is hard-blocked!
  await assert.rejects(
    () =>
      hooks.manage(
        {
          action: 'create',
          kind: 'price',
          symbol: 'ETHUSDC',
          prompt: '漏传 priority',
          spec: { rule: 'below', threshold: 1500 },
        },
        researchSid,
      ),
    /必须显式指定 priority="RESEARCH"/,
  )

  // 4b) Lead creating a fresh SIGNAL hook, and Strategist trying to remove Lead's SIGNAL hook -> hard-blocked!
  const leadSig2 = await hooks.manage(
    {
      action: 'create',
      kind: 'price',
      symbol: 'ETHUSDC',
      priority: 'SIGNAL',
      prompt: 'Lead ETH 哨兵',
      spec: { rule: 'above', threshold: 1550 },
    },
    leadSid,
  )
  await assert.rejects(
    () => hooks.manage({ action: 'remove', id: leadSig2.hook.id }, researchSid),
    /独立推演官会话仅允许管理 priority="RESEARCH"/,
  )

  // 4c) Lead trying to remove Strategist's live RESEARCH hook -> hard-blocked!
  await assert.rejects(
    () => hooks.manage({ action: 'remove', id: resHook1.hook.id }, leadSid),
    /为独立推演官专属 RESEARCH 分水岭哨兵/,
  )

  // 4d) Human sidebar UI (`sessionFromAgent === undefined`) CAN still freely pause/resume/remove RESEARCH hooks!
  await hooks.manage({ action: 'pause', id: resHook2.hook.id })
  await hooks.manage({ action: 'resume', id: resHook2.hook.id })
  await hooks.manage({ action: 'remove', id: resHook2.hook.id })
  await hooks.manage({ action: 'remove', id: leadSig2.hook.id }, leadSid)

  // 5. Trigger the remaining `once=true` RESEARCH hook (`resHook1`) so ALL RESEARCH hooks become non-active (`triggered`/`removed`)!
  currentMark = 45800
  await hooks.tick(Date.now())

  // Verify the RESEARCH hook wakeup went strictly to `researchSid` (and recorded token telemetry on `researchSid`),
  // yet `resolveTargetSessionId` STILL resolves strictly to `leadSid` (zero residual focus pollution)!
  assert.equal(hooks.getHook(resHook1.hook.id)?.status, 'triggered')
  assert.equal(hooks.resolveTargetSessionId('paper', 'paper:default'), leadSid)

  // 6. Verify `.latest_directive.json` (`270m` validUntil) wakes `leadSid`, NOT `researchSid`!
  const now = Date.now()
  writeFileSync(
    join(dir, 'intel', '.latest_directive.json'),
    JSON.stringify({
      schemaVersion: 4,
      run: 'b011_live_03',
      id: 'R11L03_TEST_4H',
      at: now,
      until: now + 270 * 60_000,
      stance: 'BEARISH',
      directionalBias: 'BEARISH',
      entryPermission: 'SELECTIVE',
      confidence: 'HIGH',
      verdict: '现货抛压确认二次探底',
      anchors: { BTCUSDC: '45800' },
      primarySymbols: ['BTCUSDC'],
      watchSymbols: [],
      avoidSymbols: [],
      invalidatedSymbols: [],
      cancelPendingSymbols: [],
      playbooks: {
        BTCUSDC: {
          tier: 'PRIMARY',
          bias: 'SHORT',
          engine: 'LEAD_DISCRETION',
          newEntry: 'ALLOW',
          pendingEntry: 'KEEP',
          thesisStatus: 'INTACT',
          entryZone: '46100–46250 反抽供给带',
          invalidZone: '46700',
          targetZone: '45500',
          rationale: '现货抛压主导',
        },
      },
    }),
  )
  const shifted = hooks.checkWorkspaceIntelDirective(now, 'paper', 'paper:default')
  assert.equal(shifted, true)
  const pendingToLead = hooks.listOutbox({ limit: 10 }).filter((o) => o.summary.includes('全局判断切换'))
  assert.equal(pendingToLead.length, 1)
  assert.equal(pendingToLead[0].sessionId, leadSid)
  const researchOutbox = hooks.listOutbox({ limit: 10 }).filter((o) => o.priority === 'RESEARCH')
  assert.equal(researchOutbox.length, 1)
  assert.equal(researchOutbox[0].sessionId, researchSid)

  // 7. Brand-new blank Strategist session (0 historical RESEARCH rows in quant_hooks!) first-turn `create` omitting `priority="RESEARCH"`:
  // 7a) Bound in `schedule.json` active research schedule -> intercepted on Turn 1 Call 1 without touching Lead focus!
  const freshScheduledStrategist = 'session-fresh-scheduled-strategist'
  agentsMap.set(freshScheduledStrategist, makeFakeAgent(freshScheduledStrategist))
  const fakeSchedulePath = join(dir, 'schedule.json')
  writeFileSync(
    fakeSchedulePath,
    JSON.stringify({
      tables: {
        tasks: {
          'schedule-5587893b-393d-4c28-9a29-8da3897b80b9': {
            status: 'active',
            record: {
              id: 'schedule-5587893b-393d-4c28-9a29-8da3897b80b9',
              title: '市场走势推演（4h换线兜底+RESEARCH分水岭自唤醒）',
              prompt: '遵循 market-outlook 与 publish_outlook.py 运行',
            },
            target: { kind: 'session', sessionId: freshScheduledStrategist },
          },
        },
      },
    }),
  )
  hooks.setScheduleStoragePath(fakeSchedulePath)
  assert.equal(hooks.isResearchOnlySession(freshScheduledStrategist), true)
  await assert.rejects(
    () =>
      hooks.manage(
        {
          action: 'create',
          kind: 'price',
          symbol: 'BTCUSDC',
          prompt: '首轮首次调用漏传 priority',
          spec: { rule: 'below', threshold: 45500 },
        },
        freshScheduledStrategist,
      ),
    /必须显式指定 priority="RESEARCH"/,
  )
  assert.equal(store.get('lastActiveSession:paper:paper:default', ''), leadSid)

  // 7b) Unscheduled fresh manual `/market-outlook` session calling `list(priority="RESEARCH")` first, then forgetting `priority` on `create`
  const freshManualStrategist = 'session-fresh-manual-strategist'
  agentsMap.set(freshManualStrategist, makeFakeAgent(freshManualStrategist))
  await hooks.manage({ action: 'list', status: 'active', priority: 'RESEARCH' }, freshManualStrategist)
  assert.equal(hooks.isResearchOnlySession(freshManualStrategist), true)
  await assert.rejects(
    () =>
      hooks.manage(
        {
          action: 'create',
          kind: 'price',
          symbol: 'SOLUSDC',
          prompt: '手动推演首建漏传 priority',
          spec: { rule: 'above', threshold: 61 },
        },
        freshManualStrategist,
      ),
    /必须显式指定 priority="RESEARCH"/,
  )
  assert.equal(store.get('lastActiveSession:paper:paper:default', ''), leadSid)
})
