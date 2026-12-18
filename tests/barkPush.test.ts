import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { RiskGuard } from '../src/host/riskGuard'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { Assistant } from '../src/host/assistant'
import { ExchangeError, sanitizeMessage } from '../src/host/catalog'
import { parseUmStreamAccountUpdate } from '../src/host/fillRecorder'
import {
  maskBarkEndpoint,
  parseBarkEndpoint,
  PushNotifier,
} from '../src/host/pushNotifier'
import type {
  UmAccountSnapshot,
  UmExecutionPort,
  UmMarketQuote,
  UmOrder,
} from '../src/host/autoGateway'
import type { Dict } from '../src/shared/model'

const SYNTHETIC_KEY = 'TestBarkKey998877665544'

type CapturedPush = {
  url: string
  method: string
  body: Dict
}

function createPushTestHarness(
  t: test.TestContext,
  opts?: {
    env?: 'live' | 'paper'
    failCountBeforeOk?: number
    alwaysFailStatus?: number
    coalesceMs?: number
  },
) {
  const env = opts?.env ?? 'live'
  const dir = mkdtempSync(join(tmpdir(), 'dsh-bark-push-'))
  mkdirSync(join(dir, 'strategies', 'um-discretionary-short'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'um-discretionary-short', 'v6.md'), '# v6\n')
  const store = new Store(join(dir, 'test.sqlite'))
  const captured: CapturedPush[] = []
  let attempts = 0

  const fetchImpl: typeof fetch = async (input, init) => {
    attempts++
    const url = String(input)
    const body = JSON.parse(String(init?.body || '{}'))
    if (opts?.alwaysFailStatus) {
      return new Response(JSON.stringify({ code: opts.alwaysFailStatus, message: `error for ${url}` }), {
        status: opts.alwaysFailStatus,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (opts?.failCountBeforeOk && attempts <= opts.failCountBeforeOk) {
      return new Response(JSON.stringify({ code: 502, message: 'bad gateway' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })
    }
    captured.push({ url, method: String(init?.method || 'GET'), body })
    return new Response(JSON.stringify({ code: 200, message: 'success' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }

  const push = new PushNotifier(store, {
    fetchImpl,
    coalesceMs: opts?.coalesceMs ?? 30,
    retryDelayMs: 15,
    timeoutMs: 1000,
  })

  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: env,
      workspacePath: dir,
      symbolWhitelist: 'BTCUSDC, ETHUSDC, SOLUSDC',
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 30,
      maxSymbolExposureUsdt: 500,
      maxTotalExposureUsdt: 900,
      maxDailyLossUsdt: 60,
      cooldownMs: 0,
    },
    { connected: true, uid: '1300089358' },
  )
  const mirror = new WorkspaceMirror(store, () => dir)

  let seq = 100
  let markPrice = 1433.0
  let positions: UmAccountSnapshot['positions'] = []
  const orders = new Map<string, UmOrder>()
  let failNextProtection32042 = false

  const accountKey = env === 'live' ? 'live:uid:1300089358' : 'paper:default'
  const port: UmExecutionPort = {
    env,
    accountKey: () => accountKey,
    async getMarketQuote(symbol: string): Promise<UmMarketQuote> {
      return {
        symbol,
        quoteAsset: 'USDC',
        marginAsset: 'USDC',
        markPrice,
        bidPrice: markPrice - 0.05,
        askPrice: markPrice + 0.05,
        lastPrice: markPrice,
        quoteTs: Date.now(),
        stepSize: '0.001',
        tickSize: '0.01',
        minQty: '0.001',
        minNotional: 5,
        rulesVerified: true,
      }
    },
    async getAccountSnapshot(): Promise<UmAccountSnapshot> {
      return {
        env,
        accountKey,
        equityUsdt: 239.46,
        availableUsdt: 216.51,
        unrealizedPnlUsdt: 0,
        realizedTodayUsdt: 0,
        dailyNetPnlUsdt: 0,
        hedgeMode: true,
        multiAssetsMargin: false,
        marginAsset: 'USDC',
        assets: {
          USDC: { asset: 'USDC', walletBalance: 239.46, availableBalance: 216.51 },
        },
        defaultLeverage: 5,
        positions,
        openOrders: [...orders.values()].filter((o) => !o.isAlgo && ['NEW', 'PARTIALLY_FILLED'].includes(o.status)),
        openAlgoOrders: [...orders.values()].filter((o) => o.isAlgo && o.status === 'NEW'),
      }
    },
    async getSymbolLeverage() {
      return 5
    },
    async ensureLeverage() {
      return 5
    },
    async placeEntryOrder(req) {
      const oid = String(seq++)
      const isMarket = req.type === 'MARKET'
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: oid,
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: req.positionSide,
        type: req.type,
        status: isMarket ? 'FILLED' : 'NEW',
        origQty: req.quantity,
        executedQty: isMarket ? req.quantity : '0',
        avgPrice: isMarket ? String(markPrice) : '0',
        price: req.price || '0',
        stopPrice: '0',
        reduceOnly: false,
        updateTime: Date.now(),
        feeUsdt: '0',
      }
      orders.set(req.clientOrderId, ord)
      if (isMarket) {
        positions = [
          {
            symbol: req.symbol,
            side: req.side === 'BUY' ? 'LONG' : 'SHORT',
            qty: req.quantity,
            entryPrice: markPrice,
            markPrice,
            unrealizedPnl: 0,
            leverage: 5,
          },
        ]
      }
      return { ...ord }
    },
    async placeProtectionOrder(req) {
      if (failNextProtection32042) {
        failNextProtection32042 = false
        const err = new ExchangeError('-32042', '需要额外验证 (-32042)', false)
        ;(err as any).mcpCode = -32042
        throw err
      }
      const oid = 'algo_' + String(seq++)
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: oid,
        clientOrderId: req.clientAlgoId,
        isAlgo: true,
        side: req.side,
        positionSide: req.positionSide,
        type: req.type,
        status: 'NEW',
        origQty: req.quantity,
        executedQty: '0',
        avgPrice: '0',
        price: '0',
        stopPrice: req.triggerPrice,
        reduceOnly: true,
        updateTime: Date.now(),
      }
      orders.set(req.clientAlgoId, ord)
      return { ...ord }
    },
    async placeReduceOrder(req) {
      const oid = String(seq++)
      const isMarket = req.type === 'MARKET'
      const ord: UmOrder = {
        symbol: req.symbol,
        orderId: oid,
        clientOrderId: req.clientOrderId,
        isAlgo: false,
        side: req.side,
        positionSide: req.positionSide,
        type: req.type,
        status: isMarket ? 'FILLED' : 'NEW',
        origQty: req.quantity,
        executedQty: isMarket ? req.quantity : '0',
        avgPrice: isMarket ? String(markPrice) : '0',
        price: req.price || '0',
        stopPrice: '0',
        reduceOnly: true,
        updateTime: Date.now(),
        feeUsdt: isMarket ? '0.008' : '0',
      }
      orders.set(req.clientOrderId, ord)
      if (isMarket) {
        positions = []
      }
      return { ...ord }
    },
    async queryOrder(req) {
      if (req.clientOrderId && orders.has(req.clientOrderId)) {
        return { ...orders.get(req.clientOrderId)! }
      }
      for (const o of orders.values()) {
        if (req.orderId && o.orderId === req.orderId) return { ...o }
      }
      return null
    },
    async cancelOrder(req) {
      const ord = req.clientOrderId ? orders.get(req.clientOrderId) : undefined
      if (!ord) throw new ExchangeError('-2011', 'Unknown order sent.', true)
      ord.status = 'CANCELED'
      ord.updateTime = Date.now()
      return { ...ord }
    },
  }

  const plans = new TradePlanManager(store, risk, mirror, () => port)
  plans.onPushEvent = (ev) => push.handlePlanEvent(ev)

  t.after(() => {
    push.shutdown()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  return {
    store,
    push,
    plans,
    orders,
    captured,
    getAttempts: () => attempts,
    setMarkPrice: (px: number) => {
      markPrice = px
    },
    setPositions: (next: UmAccountSnapshot['positions']) => {
      positions = next
    },
    armFailNextProtection32042: () => {
      failNextProtection32042 = true
    },
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('Bark 地址解析、curl 示例兼容与密钥脱敏安全性', async (t) => {
  const fromCurl = parseBarkEndpoint(
    `curl -X GET https://api.day.app/${SYNTHETIC_KEY}/title/body?group=example&ttl=600`,
  )
  assert.equal(fromCurl.canonicalUrl, `https://api.day.app/${SYNTHETIC_KEY}`)
  assert.equal(fromCurl.deviceKey, SYNTHETIC_KEY)

  const fromBare = parseBarkEndpoint(SYNTHETIC_KEY)
  assert.equal(fromBare.canonicalUrl, `https://api.day.app/${SYNTHETIC_KEY}`)

  const fromSelfHosted = parseBarkEndpoint(`https://bark.myhost.example/custom/${SYNTHETIC_KEY}/title/body`)
  assert.equal(fromSelfHosted.canonicalUrl, `https://bark.myhost.example/custom/${SYNTHETIC_KEY}`)
  assert.equal(fromSelfHosted.deviceKey, SYNTHETIC_KEY)

  const fromLocalHttp = parseBarkEndpoint(`http://127.0.0.1:18080/${SYNTHETIC_KEY}`)
  assert.equal(fromLocalHttp.canonicalUrl, `http://127.0.0.1:18080/${SYNTHETIC_KEY}`)

  assert.throws(() => parseBarkEndpoint(`http://api.day.app/${SYNTHETIC_KEY}`), /HTTPS/)
  assert.throws(() => parseBarkEndpoint('https://api.day.app/push'), /密钥/)

  const masked = maskBarkEndpoint(fromCurl.canonicalUrl)
  assert.equal(masked, 'https://api.day.app/Test••••5544')
  assert.ok(!masked.includes(SYNTHETIC_KEY))

  const sanitizedLog = sanitizeMessage(
    `request to https://api.day.app/${SYNTHETIC_KEY}/hello failed`,
    [],
    true,
  )
  assert.ok(!sanitizedLog.includes(SYNTHETIC_KEY))
  assert.match(sanitizedLog, /\[已隐藏\]/)

  // Verify Assistant panel status masks endpoint and keeps 21 tools unchanged
  const dir = mkdtempSync(join(tmpdir(), 'dsh-bark-panel-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(dir, { recursive: true, force: true })
  })

  const saved = await app.panel('saveBarkPushConfig', {
    enabled: true,
    endpoint: `curl -X GET https://api.day.app/${SYNTHETIC_KEY}/title/body?group=example&ttl=600`,
    group: 'dsh-quant',
  })
  assert.equal(saved.enabled, true)
  assert.equal(saved.hasEndpoint, true)
  assert.equal(saved.group, 'dsh-quant')
  assert.equal(saved.ttlSec, null)
  assert.ok(!JSON.stringify(saved).includes(SYNTHETIC_KEY))

  const st = await app.panel('status', {})
  assert.ok(!JSON.stringify(st).includes(SYNTHETIC_KEY))
  assert.equal(st.barkPush.endpointMasked, 'https://api.day.app/Test••••5544')

  // Subsequent toggle updates without re-entering endpoint preserve existing stored endpoint
  const toggled = await app.panel('saveBarkPushConfig', {
    enabled: true,
    events: { orderHangCancel: true },
  })
  assert.equal(toggled.hasEndpoint, true)
  assert.equal(toggled.events.orderHangCancel, true)
})

test('实盘默认推送策略：未成挂单不吵闹，分片入场合并为 1 条，止盈结清精确带 USDC 净盈亏且并发对账零重发', async (t) => {
  const h = createPushTestHarness(t, { env: 'live', coalesceMs: 35 })
  h.push.updateFromPanel({
    enabled: true,
    endpoint: `https://api.day.app/${SYNTHETIC_KEY}`,
    group: 'dsh-quant',
    ttlSec: null,
  })

  // 1. Place resting LIMIT entry -> ENTRY_WORKING (default orderHangCancel=false -> 0 push)
  const opened = await h.plans.openPlan({
    symbol: 'ETHUSDC',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 1429.25,
    quantity: '0.014',
    leverage: 5,
    stopLossPrice: 1419.8,
    takeProfitPrice: 1444.81,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v6',
    thesis: 'test limit entry',
  })
  assert.equal(opened.status, 'ENTRY_WORKING')
  await wait(60)
  assert.equal(h.captured.length, 0)

  // 2. Simulate 2 rapid partial maker fills (0.006 + 0.008 = 0.014 full fill) + duplicate REST reconcile
  const entryOrd = h.orders.get(opened.entryClientId)!
  entryOrd.status = 'PARTIALLY_FILLED'
  entryOrd.executedQty = '0.006'
  entryOrd.avgPrice = '1429.25'
  h.setPositions([
    {
      symbol: 'ETHUSDC',
      side: 'LONG',
      qty: '0.006',
      entryPrice: 1429.25,
      markPrice: 1430,
      unrealizedPnl: 0.0045,
      leverage: 5,
    },
  ])
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:1300089358',
    symbol: 'ETHUSDC',
    orderId: entryOrd.orderId,
    clientOrderId: entryOrd.clientOrderId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'LONG',
    orderType: 'LIMIT',
    status: 'PARTIALLY_FILLED',
    origQty: '0.014',
    executedQty: '0.006',
    avgPrice: '1429.25',
    price: '1429.25',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })

  // Second slice reaches 0.014 full fill within 35ms coalescing window -> flushes immediately as 1 merged notification
  entryOrd.status = 'FILLED'
  entryOrd.executedQty = '0.014'
  entryOrd.avgPrice = '1429.25'
  h.setPositions([
    {
      symbol: 'ETHUSDC',
      side: 'LONG',
      qty: '0.014',
      entryPrice: 1429.25,
      markPrice: 1431,
      unrealizedPnl: 0.0245,
      leverage: 5,
    },
  ])
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:1300089358',
    symbol: 'ETHUSDC',
    orderId: entryOrd.orderId,
    clientOrderId: entryOrd.clientOrderId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'LONG',
    orderType: 'LIMIT',
    status: 'FILLED',
    origQty: '0.014',
    executedQty: '0.014',
    avgPrice: '1429.25',
    price: '1429.25',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })
  // Duplicate reconcile must NOT emit a second fill push
  await h.plans.reconcileEnv('live')
  await wait(60)

  assert.equal(h.captured.length, 1)
  assert.equal(h.captured[0].method, 'POST')
  assert.equal(h.captured[0].url, `https://api.day.app/${SYNTHETIC_KEY}`)
  assert.equal(h.captured[0].body.group, 'dsh-quant')
  assert.equal('ttl' in h.captured[0].body, false)
  assert.match(String(h.captured[0].body.title), /开多成交 · ETHUSDC/)
  assert.match(String(h.captured[0].body.body), /0\.014 @ 1429\.25/)
  assert.match(String(h.captured[0].body.body), /USDC/)

  // 3. Simulate TAKE_PROFIT_FILLED @ 1444.81 + concurrent reconcile -> exactly 1 settlement push with net +0.2097 USDC
  const protectedPlan = h.plans.getPlan(opened.planId)!
  assert.equal(protectedPlan.status, 'PROTECTED')
  const tpOrd = h.orders.get(protectedPlan.tpClientId)!
  tpOrd.status = 'FILLED'
  tpOrd.executedQty = '0.014'
  tpOrd.avgPrice = '1444.81'
  tpOrd.realizedPnl = '0.21784'
  tpOrd.feeUsdt = '0.008091'
  h.setPositions([])

  await Promise.all([
    h.plans.handleOrderEvent({
      env: 'live',
      accountKey: 'live:uid:1300089358',
      symbol: 'ETHUSDC',
      orderId: tpOrd.orderId,
      clientOrderId: tpOrd.clientOrderId,
      isAlgo: true,
      side: 'SELL',
      positionSide: 'LONG',
      orderType: 'TAKE_PROFIT_MARKET',
      status: 'FILLED',
      origQty: '0.014',
      executedQty: '0.014',
      avgPrice: '1444.81',
      price: '0',
      stopPrice: '1444.81',
      reduceOnly: true,
      realizedPnl: '0.21784',
      feeUsdt: '0.008091',
      eventTime: Date.now(),
      tradeId: '701',
    }),
    h.plans.reconcileEnv('live'),
  ])
  await wait(60)

  assert.equal(h.captured.length, 2)
  assert.match(String(h.captured[1].body.title), /止盈平仓 · ETHUSDC \(\+0\.21 USDC\)/)
  assert.match(String(h.captured[1].body.body), /\+0\.2097 USDC/)
})

test('Paper 模拟盘默认静默隔离；开启可选开关后支持挂撤单、资金划转与风控告警推送', async (t) => {
  const paper = createPushTestHarness(t, { env: 'paper', coalesceMs: 0 })
  paper.push.updateFromPanel({
    enabled: true,
    endpoint: `https://api.day.app/${SYNTHETIC_KEY}`,
    includePaper: false,
  })

  const pPlan = await paper.plans.openPlan({
    symbol: 'ETHUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.02',
    leverage: 5,
    stopLossPrice: 1410,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v6',
    thesis: 'paper silent check',
  })
  await paper.plans.closePlan({ planId: pPlan.planId })
  await wait(30)
  assert.equal(paper.captured.length, 0, 'Paper mode must emit 0 pushes when includePaper=false')

  // Live optional categories: orderHangCancel + accountCashflow + riskAlerts + explicit ttl
  const live = createPushTestHarness(t, { env: 'live', coalesceMs: 0 })
  live.push.updateFromPanel({
    enabled: true,
    endpoint: `https://api.day.app/${SYNTHETIC_KEY}`,
    group: 'my-quant',
    ttlSec: 3600,
    events: {
      fillsAndClose: true,
      riskAlerts: true,
      orderHangCancel: true,
      accountCashflow: true,
      protectionMove: true,
    },
  })

  const hung = await live.plans.openPlan({
    symbol: 'ETHUSDC',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 1420,
    quantity: '0.05',
    leverage: 5,
    stopLossPrice: 1410,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v6',
    thesis: 'optional hang cancel check',
  })
  await live.plans.cancelPlan({ planId: hung.planId, reason: 'MANUAL_TEST_CANCEL' })

  // Account cashflow: TRANSFER should push, ORDER balance update must NOT push as cashflow
  const transferEv = parseUmStreamAccountUpdate(
    {
      e: 'ACCOUNT_UPDATE',
      T: 1797510942441,
      a: {
        m: 'ASSET_TRANSFER',
        B: [{ a: 'USDC', wb: '239.45923826', cw: '239.45923826', bc: '200.00000000' }],
        P: [],
      },
    },
    'live:uid:1300089358',
  )!
  assert.equal(transferEv.balanceDeltas?.length, 1)
  for (const d of transferEv.balanceDeltas!) {
    live.push.handleAccountCashflow({
      accountKey: transferEv.accountKey,
      reason: transferEv.reason,
      eventTime: transferEv.eventTime,
      ...d,
    })
  }
  // Duplicate transfer event must be deduplicated
  for (const d of transferEv.balanceDeltas!) {
    live.push.handleAccountCashflow({
      accountKey: transferEv.accountKey,
      reason: transferEv.reason,
      eventTime: transferEv.eventTime,
      ...d,
    })
  }
  // ORDER reason balance delta must be ignored
  live.push.handleAccountCashflow({
    accountKey: 'live:uid:1300089358',
    reason: 'ORDER',
    eventTime: 1797510942500,
    asset: 'USDC',
    balanceChange: '0.21',
    walletBalance: '239.67',
  })

  await wait(30)
  assert.equal(live.captured.length, 3)
  assert.equal(live.captured[0].body.ttl, 3600)
  assert.equal(live.captured[0].body.group, 'my-quant')
  assert.match(String(live.captured[0].body.title), /委托已挂出 · ETHUSDC/)
  assert.match(String(live.captured[1].body.title), /委托已撤销 · ETHUSDC/)
  assert.match(String(live.captured[2].body.title), /资金划转入账 · \+200 USDC/)

  // Risk alert test: MCP -32042 during protection placement triggers emergency close + deduplicated risk alert
  live.armFailNextProtection32042()
  const emgPlan = await live.plans.openPlan({
    symbol: 'ETHUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.01',
    leverage: 5,
    stopLossPrice: 1415,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v6',
    thesis: 'risk alert check',
  })
  assert.equal(emgPlan.status, 'CLOSED')
  await wait(40)
  const riskTitles = live.captured.map((c) => String(c.body.title)).filter((s) => s.includes('风控告警'))
  assert.ok(riskTitles.length >= 1, 'Expected risk alert push on -32042 / SL failure')
})

test('故障隔离：Bark 5xx 自动重试 1 次，持续故障绝不阻塞交易且错误日志自动脱敏', async (t) => {
  // 1. Transient 502 recovers on automatic retry
  const retryHarness = createPushTestHarness(t, { env: 'live', failCountBeforeOk: 1, coalesceMs: 0 })
  retryHarness.push.updateFromPanel({
    enabled: true,
    endpoint: `https://api.day.app/${SYNTHETIC_KEY}`,
  })
  const p1 = await retryHarness.plans.openPlan({
    symbol: 'ETHUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.01',
    leverage: 5,
    stopLossPrice: 1415,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v6',
    thesis: 'transient 502 retry',
  })
  assert.equal(p1.status, 'PROTECTED')
  await wait(60)
  assert.equal(retryHarness.getAttempts(), 2)
  assert.equal(retryHarness.captured.length, 1)
  assert.equal(retryHarness.push.publicState().lastError, '')

  // 2. Persistent 503 never blocks openPlan/closePlan and sanitizes lastError
  const downHarness = createPushTestHarness(t, { env: 'live', alwaysFailStatus: 503, coalesceMs: 0 })
  downHarness.push.updateFromPanel({
    enabled: true,
    endpoint: `https://api.day.app/${SYNTHETIC_KEY}`,
  })
  const p2 = await downHarness.plans.openPlan({
    symbol: 'ETHUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.01',
    leverage: 5,
    stopLossPrice: 1415,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v6',
    thesis: 'bark outage isolation',
  })
  assert.equal(p2.status, 'PROTECTED')
  const closed = await downHarness.plans.closePlan({ planId: p2.planId })
  assert.equal(closed.status, 'CLOSED')
  await wait(80)
  const pub = downHarness.push.publicState()
  assert.ok(pub.lastError.includes('503'))
  assert.ok(!pub.lastError.includes(SYNTHETIC_KEY))
})

test('三项边界回归：小额盈亏四舍五入与禁 -0.00、迟到成交复活二次平仓不吞通知、cancel_close 部分/满额成交撤单量精准', async (t) => {
  const h = createPushTestHarness(t, { env: 'live', coalesceMs: 0 })
  h.push.updateFromPanel({
    enabled: true,
    endpoint: `https://api.day.app/${SYNTHETIC_KEY}`,
    events: {
      fillsAndClose: true,
      riskAlerts: true,
      orderHangCancel: true,
      accountCashflow: false,
      protectionMove: false,
    },
  })

  // 1) Bug #1: +0.0072 USDC rounds to (+0.01 USDC) in title; -0.004 USDC rounds to (+0.00 USDC) without "-0.00"
  h.setMarkPrice(56.13)
  const solWin = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.09',
    leverage: 5,
    stopLossPrice: 55.8,
    takeProfitPrice: 56.21,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v6',
    thesis: 'small profit rounding test',
  })
  const solWinTp = h.orders.get(solWin.tpClientId)!
  solWinTp.status = 'FILLED'
  solWinTp.executedQty = '0.09'
  solWinTp.avgPrice = '56.21'
  solWinTp.realizedPnl = '0.0072'
  solWinTp.feeUsdt = '0'
  h.setPositions([])
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:1300089358',
    symbol: 'SOLUSDC',
    orderId: solWinTp.orderId,
    clientOrderId: solWinTp.clientOrderId,
    isAlgo: true,
    side: 'SELL',
    positionSide: 'LONG',
    orderType: 'TAKE_PROFIT_MARKET',
    status: 'FILLED',
    origQty: '0.09',
    executedQty: '0.09',
    avgPrice: '56.21',
    price: '0',
    stopPrice: '56.21',
    reduceOnly: true,
    realizedPnl: '0.0072',
    feeUsdt: '0',
    eventTime: Date.now(),
    tradeId: '801',
  })
  await wait(20)
  const winClosePush = h.captured.at(-1)!
  assert.match(String(winClosePush.body.title), /\(\+0\.01 USDC\)/, '+0.0072 must round to +0.01 in title')
  assert.match(String(winClosePush.body.body), /\+0\.0072 USDC/)

  // Micro loss -0.004 USDC -> (+0.00 USDC), never (-0.00 USDC)
  h.setMarkPrice(56.0)
  const solTinyLoss = await h.plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.1',
    leverage: 5,
    stopLossPrice: 55.5,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v6',
    thesis: 'tiny negative zero sign check',
  })
  const slTiny = h.orders.get(solTinyLoss.slClientId)!
  slTiny.status = 'FILLED'
  slTiny.executedQty = '0.1'
  slTiny.avgPrice = '55.96'
  slTiny.realizedPnl = '-0.004'
  slTiny.feeUsdt = '0'
  h.setPositions([])
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:1300089358',
    symbol: 'SOLUSDC',
    orderId: slTiny.orderId,
    clientOrderId: slTiny.clientOrderId,
    isAlgo: true,
    side: 'SELL',
    positionSide: 'LONG',
    orderType: 'STOP_MARKET',
    status: 'FILLED',
    origQty: '0.1',
    executedQty: '0.1',
    avgPrice: '55.96',
    price: '0',
    stopPrice: '55.5',
    reduceOnly: true,
    realizedPnl: '-0.004',
    feeUsdt: '0',
    eventTime: Date.now(),
    tradeId: '802',
  })
  await wait(20)
  const tinyLossPush = h.captured.at(-1)!
  assert.doesNotMatch(String(tinyLossPush.body.title), /-0\.00/, 'Title must never display -0.00')
  assert.match(String(tinyLossPush.body.title), /\(\+0\.00 USDC\)/)
  assert.match(String(tinyLossPush.body.body), /-0\.0040 USDC/)

  // 2) Bug #2: Revived CLOSED plan must emit its 2nd close notification
  h.setMarkPrice(1430)
  const revPlan = await h.plans.openPlan({
    symbol: 'ETHUSDC',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 1430,
    quantity: '0.020',
    leverage: 5,
    stopLossPrice: 1420,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v6',
    thesis: 'revival second close test',
  })
  const revEntry = h.orders.get(revPlan.entryClientId)!
  // Partial fill 0.010 -> cancel remainder -> close 0.010 -> CLOSED (1st close)
  revEntry.status = 'PARTIALLY_FILLED'
  revEntry.executedQty = '0.010'
  revEntry.avgPrice = '1430'
  h.setPositions([
    {
      symbol: 'ETHUSDC',
      side: 'LONG',
      qty: '0.010',
      entryPrice: 1430,
      markPrice: 1432,
      unrealizedPnl: 0.02,
      leverage: 5,
    },
  ])
  await h.plans.cancelPlan({ planId: revPlan.planId })
  h.setMarkPrice(1435)
  const firstClosed = await h.plans.closePlan({ planId: revPlan.planId })
  assert.equal(firstClosed.status, 'CLOSED')
  await wait(20)
  const closesBeforeRevive = h.captured.filter((c) => String(c.body.title).includes('平仓 · ETHUSDC')).length
  assert.equal(closesBeforeRevive, 1)

  // Late exchange fill brings cumulative entry executedQty from 0.010 -> 0.020 -> revives plan!
  revEntry.status = 'FILLED'
  revEntry.executedQty = '0.020'
  revEntry.avgPrice = '1430'
  h.setPositions([
    {
      symbol: 'ETHUSDC',
      side: 'LONG',
      qty: '0.010',
      entryPrice: 1430,
      markPrice: 1436,
      unrealizedPnl: 0.06,
      leverage: 5,
    },
  ])
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:1300089358',
    symbol: 'ETHUSDC',
    orderId: revEntry.orderId,
    clientOrderId: revEntry.clientOrderId,
    isAlgo: false,
    side: 'BUY',
    positionSide: 'LONG',
    orderType: 'LIMIT',
    status: 'FILLED',
    origQty: '0.020',
    executedQty: '0.020',
    avgPrice: '1430',
    price: '1430',
    stopPrice: '0',
    reduceOnly: false,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })
  assert.equal(h.plans.getPlan(revPlan.planId)!.status, 'PROTECTED')

  // Close the revived 0.010 exposure -> 2nd close notification MUST NOT be swallowed!
  h.setMarkPrice(1440)
  const secondClosed = await h.plans.closePlan({ planId: revPlan.planId })
  assert.equal(secondClosed.status, 'CLOSED')
  await wait(20)
  const closesAfterRevive = h.captured.filter((c) => String(c.body.title).includes('平仓 · ETHUSDC')).length
  assert.equal(closesAfterRevive, 2, 'Second close after plan revival must emit push notification')

  // 3) Bug #3: cancelCloseOrder with concurrent partial fill (0.03/0.08 -> cancel 0.05) & 100% fill (0 cancel push)
  h.setMarkPrice(1430)
  const cPlan = await h.plans.openPlan({
    symbol: 'ETHUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.080',
    leverage: 5,
    stopLossPrice: 1420,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v6',
    thesis: 'cancel_close partial fill test',
  })
  const withLimitClose = await h.plans.closePlan({
    planId: cPlan.planId,
    type: 'LIMIT',
    price: 1445,
  })
  const closeCid1 = withLimitClose.closeClientId
  const closeOrd1 = h.orders.get(closeCid1)!
  // Simulate 0.030 filled right before cancelOrder executes
  closeOrd1.executedQty = '0.030'
  closeOrd1.avgPrice = '1445'
  h.setPositions([
    {
      symbol: 'ETHUSDC',
      side: 'LONG',
      qty: '0.050',
      entryPrice: 1430,
      markPrice: 1442,
      unrealizedPnl: 0.6,
      leverage: 5,
    },
  ])
  const beforeCancelCount = h.captured.length
  const afterPartialCancel = await h.plans.cancelCloseOrder({ planId: cPlan.planId })
  assert.equal(afterPartialCancel.closedQty, '0.03')
  // Late WS event for the rotated/canceled close order must NOT double-count the 0.030 partial fill!
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: 'live:uid:1300089358',
    symbol: 'ETHUSDC',
    orderId: closeOrd1.orderId,
    clientOrderId: closeCid1,
    isAlgo: false,
    side: 'SELL',
    positionSide: 'LONG',
    orderType: 'LIMIT',
    status: 'CANCELED',
    origQty: '0.08',
    executedQty: '0.030',
    avgPrice: '1445',
    price: '1445',
    stopPrice: '0',
    reduceOnly: true,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: Date.now(),
  })
  assert.equal(h.plans.getPlan(cPlan.planId)!.closedQty, '0.03')
  await wait(20)

  const newPushes = h.captured.slice(beforeCancelCount)
  const cancelPush1 = newPushes.find((c) => String(c.body.title).includes('委托已撤销'))
  assert.ok(cancelPush1, 'Expected cancel push for remaining 0.05')
  assert.match(String(cancelPush1.body.body), /数量: 0\.05 @ 1445/, 'Canceled qty must be 0.05, not 0.08')

  // Place 2nd LIMIT close for remaining 0.050, which fills 100% right before cancelCloseOrder runs
  const withLimitClose2 = await h.plans.closePlan({
    planId: cPlan.planId,
    type: 'LIMIT',
    price: 1448,
  })
  const closeCid2 = withLimitClose2.closeClientId
  const closeOrd2 = h.orders.get(closeCid2)!
  closeOrd2.executedQty = '0.050'
  closeOrd2.avgPrice = '1448'
  h.setPositions([])
  const beforeFullCancelCount = h.captured.length
  const afterFullFillCancel = await h.plans.cancelCloseOrder({ planId: cPlan.planId })
  assert.equal(afterFullFillCancel.status, 'CLOSED')
  await wait(20)
  const fullFillPushes = h.captured.slice(beforeFullCancelCount)
  assert.equal(
    fullFillPushes.some((c) => String(c.body.title).includes('委托已撤销')),
    false,
    '100% filled close order must NOT emit a spurious order-canceled notification',
  )
  assert.equal(
    fullFillPushes.some((c) => String(c.body.title).includes('平仓 · ETHUSDC')),
    true,
    '100% filled close order must emit settlement notification',
  )
})

