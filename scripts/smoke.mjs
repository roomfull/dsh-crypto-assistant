import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
// Verify the compiled bundle in an isolated, disposable DSH home.
const tmp = mkdtempSync(join(tmpdir(), 'dsh-crypto-'))
process.env.DSH_HOME = tmp
const root = resolve(process.argv[2] || '.')
let dispose
try {
  assert.equal(existsSync(join(root, 'lib/authorize')), false)
  const clientBundle = readFileSync(join(root, 'lib/client.js'), 'utf8')
  assert.doesNotMatch(
    clientBundle,
    /roomfull\.github\.io|chatgpt\.com\/oauth\/codex|defaultClientId|\.clientId\b|client-metadata\.json/,
  )
  assert.match(clientBundle, /copyLogin/)
  assert.match(clientBundle, /unlockVault/)
  assert.doesNotMatch(clientBundle, /若币安提示 3346001/)
  const serverBundle = readFileSync(join(root, 'lib/index.js'), 'utf8')
  assert.ok(serverBundle.includes('https://chatgpt.com/oauth/codex/client.json'))
  assert.doesNotMatch(serverBundle, /53782|SecItemCopyMatching|lib\/authorize/)
  assert.match(serverBundle, /aes-256-gcm/)
  assert.doesNotMatch(readFileSync(join(root, 'README.md'), 'utf8'), /\/Users\/[^/]+\//)
  const plugin = await import(pathToFileURL(join(root, 'lib/index.js')))
  const tools = new Map()
  let route, skill
  plugin.apply({
    on: (e, fn) => {
      if (e === 'dispose') dispose = fn
    },
    tools: { register: (t) => tools.set(t.name, t) },
    skills: { register: (x) => (skill = x) },
    connection: {
      fetch: {
        register: (x) => {
          route = x
        },
      },
    },
  })
  assert.equal(tools.size, 21)
  assert.ok(tools.has('trade_plan'))
  assert.ok(tools.has('hook_manage'))
  for (const op of ['trialReview', 'trialApprove', 'trialDiscard', 'trialRecheck']) assert.ok(!tools.has(op))
  assert.equal(tools.has('spot_trial'), false)
  const library = await tools.get('strategy_library').execute({ action: 'list' })
  assert.ok(JSON.parse(library.text).builtins.composite)
  const db = new DatabaseSync(join(tmp, 'data', 'crypto-assistant', 'research.sqlite'))
  const insert = db.prepare('INSERT INTO reports VALUES(?,?,?,?,?)')
  for (const kind of ['backtest', 'smc', 'score']) {
    const payload =
      kind === 'backtest'
        ? { rule: { interval: '1h' }, trades: [] }
        : kind === 'smc'
          ? { interval: '1h', bars: [] }
          : { interval: '1h', higher: '1d', scope: 'single', rows: [{ symbol: 'ETHUSDT' }] }
    insert.run(
      kind,
      kind,
      Date.now(),
      '[]',
      JSON.stringify({
        market: 'spot',
        ...(kind !== 'score' && { symbol: 'ETHUSDT' }),
        ...payload,
      }),
    )
  }
  db.close()
  for (const [key, id] of [
    ['research_job', 'backtest'],
    ['research_job', 'smc'],
    ['research_job', 'score'],
    ['strategy_performance', 'backtest'],
  ]) {
    const result = await tools.get(key).execute({ id })
    assert.equal(JSON.parse(result.text).op, id)
    const nav = new URLSearchParams(result.address)
    assert.deepEqual(
      ['tab', 'jobId', 'market', 'symbol', 'interval'].map((k) => nav.get(k)),
      [id, id, 'spot', 'ETHUSDT', '1h'],
    )
  }
  assert.equal(JSON.parse((await tools.get('market_history').execute({})).text).rows.length, 0)
  for (const name of ['researchAssign', 'researchPurge', 'researchSettings', 'researchCapture', 'userStream'])
    assert.ok(!tools.has(name))
  assert.equal(skill.name, 'crypto-assistant')
  assert.equal(route.path, '/api/dsh-crypto/v1')
  assert.deepEqual(route.methods, ['POST'])
  for (const origin of [undefined, 'http://127.0.0.1:1234']) {
    const response = await route.fetch(
      new Request('http://dsh.internal' + route.path, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:1234',
          'content-type': 'application/json',
          'x-dsh-crypto': '1',
          ...(origin ? { origin } : {}),
        },
        body: JSON.stringify({ op: 'status', args: {} }),
      }),
    )
    assert.equal(response.status, 200)
    const status = (await response.json()).value
    assert.equal(status.connected, false)
    assert.deepEqual(status.vault, { configured: false, unlocked: false })
    assert.doesNotMatch(
      JSON.stringify(status),
      /clientId|client_id|chatgpt\.com|roomfull\.github\.io|code_challenge|loginUrl/i,
    )
    assert.equal(status.account, '')
    assert.equal(status.pending, false)
    assert.deepEqual(status.alerts, [])
  }
  for (const op of ['login', 'copyLogin']) {
    const res = await route.fetch(
      new Request('http://dsh.internal' + route.path, {
        method: 'POST',
        headers: { host: '127.0.0.1:1234', 'content-type': 'application/json', 'x-dsh-crypto': '1' },
        body: JSON.stringify({ op, args: { clientId: 'outside' } }),
      }),
    )
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /内置配置/)
  }
  for (const name of [
    'confirm',
    'reconcile',
    'login',
    'copyLogin',
    'cancelLogin',
    'disconnect',
    'saveKey',
    'unlockVault',
    'trade_execute',
  ])
    assert.ok(!tools.has(name))
  assert.ok(!tools.has('trade_preview'))
  assert.ok(tools.has('tool_search'))
  const t = tools.get('tool_execute')
  const value = await t.execute({ toolName: 'spot.newOrder', arguments: { symbol: 'BTCUSDC' } })
  assert.match(value.text, /未提供/)
  assert.equal(t.output.render({}, value)[0].type, 'text')
  assert.equal(t.output.presentationMeta({}, value).binanceAddress, '')
  const pref = await route.fetch(
    new Request('http://dsh.internal' + route.path, {
      method: 'POST',
      headers: { host: 'localhost', 'Content-Type': 'application/json', 'X-DSH-Crypto': '1' },
      body: JSON.stringify({ op: 'status' }),
    }),
  )
  const prefJson = (await pref.json()).value
  assert.equal(prefJson.extra, false)
  assert.equal(prefJson.quant.mode, 'manual')
  const alerts = tools.get('alert_manage')
  const added = JSON.parse(
    (
      await alerts.execute({
        market: 'spot',
        symbol: 'BTCUSDT',
        action: 'add',
        rule: 'above',
        threshold: 100,
      })
    ).text,
  )
  assert.equal(added.length, 1)
  await alerts.execute({ action: 'remove', id: added[0].id })
  assert.deepEqual(JSON.parse((await alerts.execute({ action: 'list' })).text), [])
  const call = async (op, args = {}) => {
    const response = await route.fetch(
      new Request('http://dsh.internal' + route.path, {
        method: 'POST',
        headers: { host: 'localhost', 'Content-Type': 'application/json', 'X-DSH-Crypto': '1' },
        body: JSON.stringify({ op, args }),
      }),
    )
    return response.json()
  }
  assert.deepEqual((await call('status')).value.oauthConfig, {
    custom: false,
    metadataUrl: '',
    callbackUrl: '',
  })
  assert.deepEqual(
    (
      await call('saveOauthConfig', {
        metadataUrl: 'https://example.com/oauth/client.json',
        callbackUrl: 'http://127.0.0.1:53782/callback',
      })
    ).value,
    {
      custom: true,
      metadataUrl: 'https://example.com/oauth/client.json',
      callbackUrl: 'http://127.0.0.1:53782/callback',
    },
  )
  assert.equal((await call('status')).value.oauthConfig.custom, true)
  assert.deepEqual(
    (await call('saveOauthConfig', { metadataUrl: '', callbackUrl: '' })).value,
    { custom: false, metadataUrl: '', callbackUrl: '' },
  )
  for (const op of ['login', 'copyLogin', 'connect']) assert.match((await call(op)).error, /先解锁/)
  assert.equal((await call('status', { text: '测'.repeat(33000) })).value.connected, false)
  for (const op of ['spotTrial', 'reportStart', 'reportTrial', 'reconcile', 'auditExit'])
    assert.match((await call(op)).error, /未知/)
  const orders = tools.get('account_orders')
  for (let i = 0; i < 32; i++) await call('choose', { market: 'um', symbol: 'T' + i + 'USDT' })
  const recent = (await call('choose', { market: 'um', symbol: 'T10USDT' })).value
  assert.equal(recent.length, 30)
  assert.equal(new Set(recent).size, 30)
  assert.deepEqual(recent.slice(0, 2), ['T10USDT', 'T31USDT'])
  assert.ok(!recent.includes('T1USDT'))
  assert.deepEqual(orders.parameters.properties.market.enum, ['spot', 'um', 'cm'])
  for (const kind of ['history', 'fills'])
    assert.match((await orders.execute({ market: 'cm', kind })).text, /symbol/)
  const session = { agent: { session: { id: 'demo' } } }
  const more = tools.get('binance_result_page')
  const query = plugin.Assistant.prototype.query
  const fixture = { detail: { schema: 'a'.repeat(19841) }, nextCursor: 'upstream' }
  let searches = 0,
    app
  try {
    plugin.Assistant.prototype.query = async function (op, args) {
      if (op === 'market_chart') {
        app = this
        await Promise.resolve()
        this.api.account = 'connected-during-read'
        this.pages.clear()
        return fixture
      }
      if (op === 'account_overview') {
        if (args.symbol === 'ETHUSDT') {
          this.api.account = 'switched-during-private-read'
          this.pages.clear()
          return fixture
        }
        return { positions: [] }
      }
      if (op === 'tool_search') {
        searches++
        return fixture
      }
      return query.call(this, op, args)
    }
    const cm = await tools.get('account_overview').execute({ market: 'cm' }, session)
    assert.equal(new URLSearchParams(cm.address).get('symbol'), 'BTCUSD_PERP')
    const search = () => tools.get('tool_search').execute({ query: 'fixture' }, session)
    assert.deepEqual(JSON.parse((await search()).text), fixture)
    assert.equal((await call('resultLimit', { value: 1024 })).value, 1024)
    let reply = await search()
    let part = '',
      cursor
    for (;;) {
      assert.ok(reply.text.length <= 1024)
      const page = JSON.parse(reply.text)
      if (page.jsonPart) part += page.jsonPart
      if (page.path[0] === 'nextCursor') cursor = page.value
      if (!page.nextPage) break
      reply = await more.execute({ cursor: page.nextPage }, session)
    }
    assert.equal(cursor, 'upstream')
    assert.deepEqual(JSON.parse(part), fixture.detail)
    assert.equal(searches, 2)
    const chart = await tools.get('market_chart').execute({ symbol: 'ETHUSDT' }, session)
    const chartCursor = JSON.parse(chart.text).nextPage
    assert.ok(JSON.parse((await more.execute({ cursor: chartCursor }, session)).text).jsonPart)
    app.api.account = ''
    assert.ok(JSON.parse((await more.execute({ cursor: chartCursor }, session)).text).jsonPart)
    app.api.account = 'original'
    app.store.bindUID('original', 1234)
    app.store.log('操作', 'um', 'BTCUSDT', { account: 'original' })
    app.store.log('操作', 'um', 'ETHUSDT', { account: 'other' })
    app.store.bindUID('other', 5678)
    app.store.bindUID('next', 1234)
    app.api.account = 'next'
    assert.equal((await call('status')).value.uid, '1234')
    assert.equal((await call('records')).value.rows.length, 1)
    assert.equal((await call('records', { allAccounts: true })).value.rows.length, 2)
    assert.doesNotMatch((await call('export')).value, /ETHUSDT/)
    assert.match((await call('export', { allAccounts: true })).value, /ETHUSDT/)
    assert.ok((await call('status')).value.pageBytes > 0)
    await call('clearPages')
    assert.equal((await call('status')).value.pageBytes, 0)
    assert.equal((await call('records')).value.rows.length, 1)
    app.api.account = 'original'
    const overview = await tools.get('account_overview').execute({ symbol: 'ETHUSDT' }, session)
    const privateCursor = JSON.parse(overview.text).nextPage
    assert.ok(privateCursor)
    assert.match((await more.execute({ cursor: privateCursor }, session)).text, /续页已失效/)
    app.api.account = ''
    assert.equal((await call('resultLimit', { value: 0 })).value, 0)
  } finally {
    plugin.Assistant.prototype.query = query
  }
  // Exercise the installed bundle through the panel and chat with a local MCP double.
  const requestName = 'futures_usds.getDownloadIdForFuturesOrderHistory'
  const downloadName = 'futures_usds.getFuturesOrderHistoryDownloadLinkById'
  const definitions = JSON.parse(readFileSync(new URL('../tests/catalog-2.1.json', import.meta.url), 'utf8'))
  const catalog = new app.api.catalog.constructor(
    definitions.filter((t) =>
      [requestName, downloadName, 'spot.getAccount', 'spot.deleteOrder'].includes(t.name),
    ),
  )
  const signedUrl = 'https://example.invalid/test?signature=testonly'
  const calls = []
  Object.assign(app.api, {
    catalog,
    account: 'original',
    grant: { until: Date.now() + 60000 },
    conn: {
      close: async () => {},
      callTool: async ({ name, arguments: args }) => {
        calls.push(name)
        const data =
          name === requestName
            ? { downloadId: '123' }
            : name === downloadName
              ? { url: signedUrl }
              : name === 'spot.deleteOrder'
                ? { ...args, status: 'CANCELED' }
                : { balances: [], uid: 1234 }
        return { structuredContent: { data } }
      },
    },
  })
  const request = await t.execute({
    toolName: requestName,
    arguments: { startTime: 1710000000000, endTime: 1710003600000 },
    confirm: true,
  })
  const card = JSON.parse(request.text).pendingCard
  const review = (await call('confirm', { id: card })).value
  assert.ok(review.review)
  const result = await call('confirm', { id: card, nonce: review.review.nonce })
  assert.equal(result.value.draft.result.downloadId, '123')
  const download = { toolName: downloadName, arguments: { downloadId: '123' } }
  assert.equal((await call('readTool', { name: downloadName, args: { downloadId: '123' } })).value.url, signedUrl)
  assert.equal(JSON.parse((await t.execute(download)).text).url, signedUrl)
  const cancel = async (orderId) => {
    const args = {
      account: 'original',
      name: 'spot.deleteOrder',
      args: { symbol: 'BTCUSDT', orderId },
    }
    const draft = (await call('draft', args)).value
    assert.equal((await call('confirm', { id: draft.id })).value.draft.status, 'CANCELED')
  }
  await cancel(1)
  await cancel(2)
  assert.equal(calls.filter((n) => n === requestName).length, 1)
  assert.equal(calls.filter((n) => n === 'spot.deleteOrder').length, 2)

  // End-to-end offline smoke verification of Paper mode, hook_manage (DSL sequence/oi), trade_plan (SL/TP lifecycle), and isolated workspace mirror.
  const smokeWs = join(tmp, 'quant-ws')
  mkdirSync(smokeWs, { recursive: true })
  const origChart = app.feed.chart.bind(app.feed)
  const origPin = app.feed.pinDetail.bind(app.feed)
  const origUnpin = app.feed.unpinDetail.bind(app.feed)
  app.paperUm.setQuoteProvider((sym) => ({
    symbol: sym,
    markPrice: 100000,
    bidPrice: 99995,
    askPrice: 100005,
    lastPrice: 100000,
    quoteTs: Date.now(),
    fundingRate: 0.0001,
    oi: 25000,
    stepSize: '0.001',
    tickSize: '0.1',
    minQty: '0.001',
    minNotional: 5,
  }))
  app.feed.pinDetail = (m, s, i, mark) => [m, s, i, Boolean(mark)].join(':')
  app.feed.unpinDetail = () => {}
  app.feed.chart = async () => {
    const now = Date.now()
    return {
      bars: Array.from({ length: 40 }, (_, i) => ({
        time: Math.floor((now - (40 - i) * 60_000) / 1000),
        end: i < 39 ? now - (39 - i) * 60_000 - 1 : now + 60_000,
        open: 99800 + i * 5,
        high: 99900 + i * 6,
        low: 99750 + i * 4,
        close: 99850 + i * 5,
        volume: 100 + i * 2,
      })),
    }
  }
  try {
    const qCfg = (await call('quantConfig', { mode: 'paper', workspacePath: smokeWs })).value
    assert.equal(qCfg.mode, 'paper')
    assert.equal(qCfg.maxDailyWakeups, 0)

    const hookTool = tools.get('hook_manage')
    const dryRes = JSON.parse(
      (
        await hookTool.execute(
          {
            action: 'dry_run',
            symbol: 'BTCUSDT',
            interval: '15m',
            kind: 'dsl',
            spec: {
              expr: {
                sequence: [
                  { field: 'close', op: 'gt', value: 90000 },
                  { field: 'oi', op: 'gt', value: 10000 },
                ],
              },
            },
          },
          session,
        )
      ).text,
    )
    assert.equal(dryRes.matchedNow, true)

    const createdHook = JSON.parse(
      (
        await hookTool.execute(
          {
            action: 'create',
            symbol: 'BTCUSDT',
            interval: '15m',
            kind: 'dsl',
            prompt: 'Smoke DSL hook',
            spec: { expr: { field: 'oi', op: 'gt', value: 10000 } },
          },
          session,
        )
      ).text,
    )
    assert.equal(createdHook.hook.status, 'active')
    await hookTool.execute({ action: 'remove', id: createdHook.hook.id }, session)

    const planTool = tools.get('trade_plan')
    const openedPlan = JSON.parse(
      (
        await planTool.execute(
          {
            action: 'open',
            symbol: 'BTCUSDT',
            side: 'LONG',
            entryType: 'MARKET',
            quantity: '0.002',
            leverage: 3,
            stopLossPrice: 98000,
            takeProfitPrice: 104000,
            strategyId: 'smoke-strategy',
            strategyVersion: 'v1',
            thesis: 'Offline smoke test',
          },
          session,
        )
      ).text,
    )
    assert.equal(openedPlan.status, 'PROTECTED')
    assert.ok(openedPlan.slOrderId)
    assert.ok(openedPlan.tpOrderId)

    const planStatus = JSON.parse((await planTool.execute({ action: 'status' }, session)).text)
    assert.equal(planStatus.authMode, 'paper')
    assert.equal(planStatus.activePlans.length, 1)

    const closedPlan = JSON.parse(
      (await planTool.execute({ action: 'close', planId: openedPlan.planId, reason: 'SMOKE_CLOSE' }, session)).text,
    )
    assert.equal(closedPlan.status, 'CLOSED')

    await planTool.execute(
      {
        action: 'log_decision',
        symbol: 'BTCUSDT',
        decision: 'SKIP',
        strategyId: 'smoke-strategy',
        strategyVersion: 'v1',
        reason: 'Smoke skip record',
      },
      session,
    )
    assert.equal(existsSync(join(smokeWs, 'records', 'trades.jsonl')), true)
    assert.equal(existsSync(join(smokeWs, 'records', 'decisions.jsonl')), true)
    await call('quantConfig', { mode: 'manual', workspacePath: '' })
  } finally {
    app.paperUm.setQuoteProvider(undefined)
    app.feed.chart = origChart
    app.feed.pinDetail = origPin
    app.feed.unpinDetail = origUnpin
  }

  app.api.stop()
  const password = crypto.randomUUID()
  assert.equal((await call('unlockVault', { password, create: true })).value, true)
  const after = (await call('status')).value
  assert.deepEqual(after.vault, { configured: true, unlocked: true })
  assert.ok(!JSON.stringify(after).includes(password))
  assert.ok(!after.connected)
  console.log(
    '已验证插件注册、空白账户、本地解锁、提醒、21 个对话工具、模拟盘 trade_plan 保护单闭环、hook_manage DSL 求值、报表链接、验收期间模拟撤单、UID 筛选及分页清除',
  )
} finally {
  await dispose?.()
  rmSync(tmp, { force: true, recursive: true })
}
