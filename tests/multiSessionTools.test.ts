import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import { Assistant } from '../src/host/assistant'
import { Store } from '../src/host/store'
import { History, initialSettings, source, step, floor } from '../src/research/history'
import type { Bar } from '../src/market/analysis'

function makeSyntheticBars(count: number, startSec = 1_760_000_000, stepSec = 900): Bar[] {
  const out: Bar[] = []
  let price = 1400
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 8 + (i % 5 === 0 ? 3 : -1.5)
    const open = Number(price.toFixed(2))
    const close = Number((price + wave * 0.4).toFixed(2))
    const high = Number((Math.max(open, close) + 4.2).toFixed(2))
    const low = Number((Math.min(open, close) - 3.8).toFixed(2))
    const time = startSec + i * stepSec
    out.push({
      time,
      open,
      high,
      low,
      close,
      volume: 500 + (i % 17) * 40,
      end: (time + stepSec) * 1000 - 1,
      quote: (500 + (i % 17) * 40) * close,
      buy: (260 + (i % 11) * 20) * close,
    })
    price = close
  }
  return out
}

test('[MultiSession-1] market_chart 默认保留全量 K 线，传 tailLimit 仅截断 tail 且全量预热指标与支撑压力完全一致', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ms-chart-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  const bars240 = makeSyntheticBars(240)
  t.mock.method(app.feed, 'chart', async () => ({
    bars: bars240,
    live: true,
    stale: false,
  }))

  const full = await app.query('market_chart', { market: 'um', symbol: 'ETHUSDC', interval: '15m' })
  assert.equal(full.totalBars, 240)
  assert.equal(full.tail.length, 240)
  assert.ok(full.values.EMA20 != null && Object.keys(full.values).length >= 5, '240 根历史应完整算出全套指标')

  const compact = await app.query('market_chart', {
    market: 'um',
    symbol: 'ETHUSDC',
    interval: '15m',
    tailLimit: 24,
  })
  assert.equal(compact.totalBars, 240)
  assert.equal(compact.tail.length, 24)
  assert.deepEqual(compact.tail, bars240.slice(-24))
  assert.deepEqual(compact.values, full.values, 'tailLimit 截断不得改变全量预热计算出的指标值')
  assert.deepEqual(compact.levels, full.levels, 'tailLimit 截断不得改变全区间波段支撑压力位')
  assert.deepEqual(compact.last, full.last)
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length * 0.25)
})

test('[MultiSession-2] 非值班会话调用 trade_plan/hook_manage 只读查询绝不篡改 lastActiveSession 或抢走待投递通知', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ms-routing-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  app.risk.updateFromPanel({ mode: 'paper', paused: false }, { connected: false })
  const bars100 = makeSyntheticBars(100)
  t.mock.method(app.feed, 'chart', async () => ({ bars: bars100, live: true, stale: false }))

  // 1) On-duty trader session binds itself via status & hook creation
  await app.query('trade_plan', { action: 'status' }, { sessionId: 'sess-duty-trader' })
  const createdHook = await app.query(
    'hook_manage',
    {
      action: 'create',
      kind: 'price',
      symbol: 'ETHUSDT',
      priority: 'SIGNAL',
      once: true,
      spec: { rule: 'above', threshold: 99999 },
      prompt: 'test',
    },
    { sessionId: 'sess-duty-trader' },
  )
  assert.equal(app.store.get('lastActiveSession:paper:paper:default', ''), 'sess-duty-trader')
  assert.equal(app.store.get('lastActiveSession:any', ''), 'sess-duty-trader')

  // Insert an unassigned pending outbox notice (session_id = '')
  app.store.db
    .prepare(
      `INSERT INTO hook_outbox (id, message_id, env, account_key, session_id, priority, summary, payload, status, attempts, next_retry_at, last_error, created_at)
       VALUES ('ob_unassigned_1', 'msg_1', 'paper', 'paper:default', '', 'CRITICAL', 'alert', 'payload', 'pending', 0, 0, '', ?)`,
    )
    .run(Date.now())

  // 2) Review & Intel sessions call read-only actions
  await app.query('trade_plan', { action: 'list', limit: 10 }, { sessionId: 'sess-review-12h' })
  await app.query('trade_plan', { action: 'list_decisions', limit: 10 }, { sessionId: 'sess-review-12h' })
  await app.query('trade_plan', { action: 'list_experiments', limit: 10 }, { sessionId: 'sess-review-12h' })
  await app.query('hook_manage', { action: 'list' }, { sessionId: 'sess-intel-1h' })
  await app.query('hook_manage', { action: 'get', id: createdHook.hook.id }, { sessionId: 'sess-intel-1h' })
  await app.query(
    'hook_manage',
    {
      action: 'dry_run',
      kind: 'dsl',
      symbol: 'ETHUSDT',
      interval: '15m',
      spec: { left: 'close', op: 'gt', right: 1000 },
    },
    { sessionId: 'sess-intel-1h' },
  )

  // Verify lastActiveSession & unassigned outbox row were NEVER hijacked!
  assert.equal(app.store.get('lastActiveSession:paper:paper:default', ''), 'sess-duty-trader')
  assert.equal(app.store.get('lastActiveSession:any', ''), 'sess-duty-trader')
  const rowAfterReadOnly = app.store.db
    .prepare(`SELECT session_id FROM hook_outbox WHERE id='ob_unassigned_1'`)
    .get() as { session_id: string }
  assert.equal(rowAfterReadOnly.session_id, '', '只读查询绝不能抢绑无主待投递通知')
})

test('[MultiSession-3] market_smc 与 market_score 传 waitMs 可一步同步返回完整结果，不传保持异步排队兼容，超时安全降级', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ms-smc-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  // Seed local SQLite market history for ETHUSDC & SOLUSDC 15m & 1h so worker needs zero network
  const cfg = initialSettings(dir)
  const hist = new History(cfg, [], undefined, async () => Response.json([]))
  const nowMs = floor(Date.now(), '1h')
  for (const sym of ['ETHUSDC', 'SOLUSDC'] as const) {
    for (const iv of ['15m', '1h'] as const) {
      const w = step(iv)
      const count = 320
      const startMs = nowMs - count * w
      const rawBars: Bar[] = []
      let px = sym === 'ETHUSDC' ? 1450 : 58
      for (let i = 0; i < count; i++) {
        const ts = startMs + i * w
        const delta = ((i % 7) - 3) * (sym === 'ETHUSDC' ? 2.5 : 0.15)
        const o = px
        const c = Number((px + delta).toFixed(2))
        rawBars.push({
          time: Math.floor(ts / 1000),
          open: o,
          high: Number((Math.max(o, c) + (sym === 'ETHUSDC' ? 4 : 0.3)).toFixed(2)),
          low: Number((Math.min(o, c) - (sym === 'ETHUSDC' ? 4 : 0.3)).toFixed(2)),
          close: c,
          volume: 1000 + i * 3,
          end: ts + w - 1,
          quote: (1000 + i * 3) * c,
          buy: (520 + i) * c,
        })
        px = c
      }
      hist.write(source({ market: 'um', symbol: sym, interval: iv }), rawBars)
    }
  }
  hist.close()

  const bundleCommon = {
    bundle: true,
    platform: 'node' as const,
    target: 'node22',
    format: 'esm' as const,
    external: ['node:*'],
  }
  buildSync({
    ...bundleCommon,
    entryPoints: ['src/host/research.ts'],
    outfile: join(dir, 'research-host.mjs'),
  })
  buildSync({
    ...bundleCommon,
    entryPoints: ['src/research/worker.ts'],
    outfile: join(dir, 'research-worker.js'),
    banner: {
      js:
        "import {createRequire as __req} from 'node:module';const require=__req(import.meta.url);" +
        "globalThis.fetch=async(u)=>{const s=String(u);if(s.includes('SLOWUSDC')){await new Promise(r=>setTimeout(r,260));return Response.json([]);}" +
        "if(s.includes('LIMITUSDC'))return new Response('',{status:429,headers:{'Retry-After':'5'}});return Response.json([]);};",
    },
  })

  const mod = await import(join(dir, 'research-host.mjs'))
  const store = new Store(':memory:')
  store.set('watch', ['um:ETHUSDC', 'um:SOLUSDC'])
  const host = new mod.Research(store, () => '', dir)
  t.after(async () => {
    await host.close()
    store.close()
  })

  // 1) Without waitMs -> returns queued/running immediately without result
  const asyncView = await host.dispatch('market_smc', {
    market: 'um',
    symbol: 'ETHUSDC',
    interval: '15m',
    to: nowMs,
  })
  assert.ok(['queued', 'running'].includes(asyncView.state))
  assert.equal(asyncView.result, undefined)
  await host.dispatch('research_job', { id: asyncView.id, action: 'cancel' })

  // 2) With waitMs: 8000 -> returns state='done' + slimmed SMC result (strips 500 raw bars for AI, keeps full bars for UI panel)
  const syncSmc = await host.dispatch('market_smc', {
    market: 'um',
    symbol: 'ETHUSDC',
    interval: '15m',
    to: nowMs,
    waitMs: 8000,
  })
  assert.equal(syncSmc.state, 'done', syncSmc.error)
  assert.ok(syncSmc.result && Array.isArray(syncSmc.result.events), '应一步直接返回 SMC 结构结果')
  assert.equal(syncSmc.result.bars, undefined, 'AI 对话返回须默认剔除 500 根原始 K 线避免 60KB 上下文膨胀')
  assert.equal(syncSmc.result.barCount, 320)
  assert.ok(syncSmc.result.lastBar?.close > 0)

  const panelSmc = await host.dispatch('research_job', { id: syncSmc.id }, true)
  assert.equal(panelSmc.result?.bars?.length, 320, '侧栏 UI panel=true 仍保留完整 bars 用于绘图')

  // 3) Multi-coin market_score with waitMs -> passes through reportSlice slimming
  const syncWatchScore = await host.dispatch('market_score', {
    market: 'um',
    scope: 'watch',
    model: 'trend',
    interval: '15m',
    higher: '1h',
    to: nowMs,
    waitMs: 8000,
  })
  assert.equal(syncWatchScore.state, 'done', syncWatchScore.error)
  assert.equal(syncWatchScore.result?.covered, 2)
  assert.equal(syncWatchScore.result?.count, 2)
  assert.equal(syncWatchScore.result?.rows?.[0]?.values, undefined, '多币榜单须经 reportSlice 剔除单币重型指标明细')
  assert.equal(syncWatchScore.result?.rows?.[0]?.detail, undefined)

  // 4) Genuine timeout fallback: slow fetch (260ms) with waitMs: 30 resolves early without hanging
  const t0 = Date.now()
  const timedOutView = await host.dispatch('market_smc', {
    market: 'um',
    symbol: 'SLOWUSDC',
    interval: '15m',
    to: nowMs,
    waitMs: 30,
  })
  const elapsedTimeout = Date.now() - t0
  assert.ok(elapsedTimeout < 220, `超时降级应在 ~30ms 返回而非阻塞等完，实际耗时 ${elapsedTimeout}ms`)
  assert.ok(['queued', 'running'].includes(timedOutView.state))
  assert.equal(timedOutView.result, undefined)
  await host.dispatch('research_job', { id: timedOutView.id, action: 'cancel' })

  // 5) Rate-limit 429 deferral early wakeup: waitMs: 5000 wakes immediately when worker hits 429 resumeAt
  const t1 = Date.now()
  const rateDeferred = await host.dispatch('market_smc', {
    market: 'um',
    symbol: 'LIMITUSDC',
    interval: '15m',
    to: nowMs,
    waitMs: 5000,
  })
  const elapsedLimit = Date.now() - t1
  assert.ok(elapsedLimit < 1500, `遇 429 转入冷却队列时应立即唤醒而非空等 5000ms，实际耗时 ${elapsedLimit}ms`)
  assert.equal(rateDeferred.state, 'queued')
  assert.equal(rateDeferred.result, undefined)
  await host.dispatch('research_job', { id: rateDeferred.id, action: 'cancel' })
})
