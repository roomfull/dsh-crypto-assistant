import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Assistant } from '../src/host/assistant'
import { NativeToolCatalog, type Tool } from '../src/host/catalog'
import { AUDITED_READ_ONLY_TOOLS } from '../src/host/readOnlyCatalog'

const allCatalogTools: Tool[] = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))

function createIsolatedAssistant(t: test.TestContext, preseedLegacyExtraFalse = false) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-quant-safety-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  if (preseedLegacyExtraFalse) {
    app.store.set('extraConfirmation', false)
  }
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })
  return { app, dir }
}

test('[P0-1] 旧版关闭二次确认的用户升级后默认仍为手动确认，不自动获得实盘或模拟自主交易权限', async (t) => {
  const { app } = createIsolatedAssistant(t, true)
  assert.equal(app.store.get('extraConfirmation', true), false)
  assert.equal(app.risk.config.mode, 'manual')

  const status = await app.query('trade_plan', { action: 'status' })
  assert.equal(status.authMode, 'manual')
  assert.equal(status.autonomousEnabled, false)

  await assert.rejects(
    app.query('trade_plan', {
      action: 'open',
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.01',
      stopLossPrice: 90000,
      strategyId: 'um-trend-pullback',
      thesis: 'upgrade check',
    }),
    /手动确认/,
  )

  // Cannot switch to Live without connected & UID-verified Binance account
  await assert.rejects(app.panel('quantConfig', { mode: 'live' }), /真实 UID/)
})

test('[P0-2] 355 项无 annotations 原生工具及未知新工具强制读写隔离，写工具传 confirm=false 绝不走 read()', async (t) => {
  const { app } = createIsolatedAssistant(t)
  const unknownTool: Tool = {
    name: 'futures_usds.brandNewUnannotatedWrite',
    inputSchema: { type: 'object', properties: { symbol: { type: 'string' } } },
  }
  const catalog = new NativeToolCatalog([...allCatalogTools, unknownTool])
  assert.equal(catalog.entries.size, 356)

  let readCount = 0
  let writeCount = 0
  for (const entry of catalog.entries.values()) {
    if (entry.readOnly) {
      readCount++
      assert.ok(AUDITED_READ_ONLY_TOOLS.has(entry.name), `Unexpected readOnly: ${entry.name}`)
    } else {
      writeCount++
      assert.ok(!AUDITED_READ_ONLY_TOOLS.has(entry.name), `Missing readOnly: ${entry.name}`)
    }
  }
  assert.equal(readCount, 267)
  assert.equal(writeCount, 89) // 88 audited non-read + 1 unknownTool

  let rawCalls = 0
  Object.assign(app.api, {
    catalog,
    account: 'grant-1',
    grant: { until: Date.now() + 3600_000, access_token: 'tok' },
    conn: {
      close: async () => {},
      callTool: async () => {
        rawCalls++
        return { structuredContent: { data: { ok: true } } }
      },
    },
  })
  app.store.bindUID('grant-1', '10001')

  // Even if AI autonomous mode is switched to 'live' or 'paper', native tool_execute NEVER auto-executes writes!
  await app.panel('quantConfig', { mode: 'paper', maxSymbolExposureUsdt: 2500, maxTotalExposureUsdt: 5000 })

  for (const dangerousName of [
    'futures_usds.newOrder',
    'futures_usds.newAlgoOrder',
    'futures_usds.cancelOrder',
    'futures_usds.futuresTradfiPerpsContract',
    'futures_usds.getDownloadIdForFuturesOrderHistory',
    'margin.querySpecialKey',
    'wallet.userUniversalTransfer',
    'convert.acceptQuote',
    unknownTool.name,
  ]) {
    await assert.rejects(app.api.read(dangerousName, {}), /非只读/)
    const schema = catalog.get(dangerousName).inputSchema
    const sampleArgs = Object.fromEntries(
      (Array.isArray(schema?.required) ? schema.required : []).map((k: string) => [
        k,
        schema.properties?.[k]?.example ?? (schema.properties?.[k]?.type === 'integer' ? 1 : 'BTCUSDT'),
      ]),
    )
    const res = await app.query('tool_execute', {
      toolName: dangerousName,
      arguments: sampleArgs,
      confirm: false,
    })
    assert.ok(res.pendingCard, `Expected pendingCard for ${dangerousName}`)
    assert.equal(rawCalls, 0, `Tool ${dangerousName} must never invoke remote MCP without human card confirmation`)
  }
})

test('[P0-3] Paper 模式下所有自主交易零实盘请求，且切换环境后旧环境 Hook 绝不跨环境触发', async (t) => {
  const { app } = createIsolatedAssistant(t)
  let mcpInvocations = 0
  const catalog = new NativeToolCatalog(allCatalogTools)
  Object.assign(app.api, {
    catalog,
    account: 'live-grant',
    grant: { until: Date.now() + 3600_000, access_token: 'tok' },
    conn: {
      close: async () => {},
      callTool: async () => {
        mcpInvocations++
        return { structuredContent: { data: {} } }
      },
    },
  })
  app.store.bindUID('live-grant', '778899')

  let markPx = 95000
  app.paperUm.setQuoteProvider((symbol) => ({
    symbol,
    markPrice: markPx,
    bidPrice: markPx - 0.5,
    askPrice: markPx + 0.5,
    lastPrice: markPx,
    quoteTs: Date.now(),
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))

  await app.panel('quantConfig', { mode: 'paper', maxSymbolExposureUsdt: 2500, maxTotalExposureUsdt: 5000 })

  // Register a price hook in Paper environment
  const createdHook = await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'BTCUSDT',
      prompt: 'Paper price breakout',
      spec: { rule: 'above', threshold: 96000 },
    },
    { sessionId: 'sess-paper' },
  )
  assert.equal(createdHook.hook.env, 'paper')

  // Execute full open -> protection modify -> close lifecycle in Paper
  const plan = await app.query('trade_plan', {
    action: 'open',
    symbol: 'BTCUSDT',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.01',
    stopLossPrice: 94000,
    takeProfitPrice: 97000,
    strategyId: 'um-trend-pullback',
    strategyVersion: 'v1',
    thesis: 'Paper isolation check',
  })
  assert.equal(plan.env, 'paper')
  assert.equal(plan.status, 'PROTECTED')
  assert.ok(plan.slOrderId)

  await app.query('trade_plan', {
    action: 'modify_protection',
    planId: plan.planId,
    stopLossPrice: 94500,
  })
  const closed = await app.query('trade_plan', {
    action: 'close',
    planId: plan.planId,
  })
  assert.equal(closed.status, 'CLOSED')
  assert.equal(mcpInvocations, 0, 'Paper mode must issue 0 calls to BinanceMcp')

  // Switch to Manual (or Live), then move price past 96000 -> Paper hook MUST NOT fire!
  const outboxBeforeManual = app.hooks.listOutbox().length
  await app.panel('quantConfig', { mode: 'manual' })
  markPx = 96500
  await app.hooks.tick()
  assert.equal(app.hooks.getHook(createdHook.hook.id)?.status, 'active')
  assert.equal(app.hooks.listOutbox().filter((o) => o.sessionId === 'sess-paper').length, 0)
  assert.equal(app.hooks.listOutbox().length, outboxBeforeManual)
})
