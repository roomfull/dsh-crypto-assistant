import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NativeToolCatalog, type Tool } from '../src/host/catalog'
import { BinanceMcp } from '../src/host/mcp'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { RiskGuard } from '../src/host/riskGuard'
import { LiveUmGateway } from '../src/host/autoGateway'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { HookEngine } from '../src/host/hooks'

const allCatalogTools: Tool[] = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))

test('[Live-1003-1] MCP -1003 熔断器：解析 banned until 时间戳、冷却期只读 0 网络短路防加刑、紧急平仓/撤单写操作直通无阻', async (t) => {
  const client = new BinanceMcp({
    get: async () => undefined,
    save: async () => {},
    erase: async () => {},
  })
  t.after(() => client.stop())

  const catalog = new NativeToolCatalog([
    ...allCatalogTools,
    {
      name: 'futures_usds.startUserDataStream',
      description: 'internal stream',
      inputSchema: { type: 'object', properties: {} },
    },
  ])
  let networkCalls = 0
  let failWithBanUntil = 0
  const failuresLogged: any[] = []
  client.onFailure = (rec) => failuresLogged.push(rec)

  // Inject an active authenticated session on BinanceMcp
  ;(client as any).catalog = catalog
  ;(client as any).account = 'acct-live-1'
  ;(client as any).grant = {
    access_token: 'tok-secret-1',
    refresh_token: 'ref-secret-1',
    client_id: 'cid',
    until: Date.now() + 3600_000,
    account: 'acct-live-1',
  }
  ;(client as any).conn = {
    async callTool(req: any) {
      networkCalls++
      if (failWithBanUntil > 0 && req.name === 'futures_usds.futuresAccountBalanceV3') {
        const err: any = new Error(
          `MCP error -32603: {"code":-1003,"msg":"Way too many requests; IP(159.13.32.101) banned until ${failWithBanUntil}. Please use the websocket for live updates to avoid bans."}`,
        )
        err.code = -32603
        throw err
      }
      if (req.name === 'futures_usds.cancelOrder') {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ symbol: 'ETHUSDT', orderId: 991, origClientOrderId: 'dsh-sl-1', status: 'CANCELED' }),
            },
          ],
        }
      }
      return {
        content: [{ type: 'text', text: JSON.stringify([{ asset: 'USDT', balance: '40.00', availableBalance: '40.00' }]) }],
      }
    },
    async close() {},
  }

  const banUntil = Date.now() + 30_000
  failWithBanUntil = banUntil

  // 1) First read hits -1003 ban -> arms circuit breaker until banUntil + 2000ms
  await assert.rejects(() => client.read('futures_usds.futuresAccountBalanceV3', {}), /-1003|请求受限/)
  assert.equal(networkCalls, 1)
  assert.equal(failuresLogged.length, 1)
  assert.equal(client.isRateLimited(), true)
  assert.equal(client.state().rateLimit.active, true)
  assert.equal(client.state().rateLimit.until, banUntil + 2000)

  // 2) Subsequent read() and userStream() calls during cooldown MUST fail fast locally with 0 network packets!
  for (let i = 0; i < 5; i++) {
    await assert.rejects(() => client.read('futures_usds.futuresAccountBalanceV3', {}), /限流保护冷却中/)
  }
  await assert.rejects(() => client.userStream(false), /限流保护冷却中/)
  assert.equal(networkCalls, 1, 'Read-only polling MUST NOT send network packets during -1003 ban window!')
  assert.equal(failuresLogged.length, 1, 'Local short-circuit MUST NOT spam mcp-errors.jsonl!')

  // 3) Protective write operations (invoke / cleanup) MUST NEVER be blocked locally during cooldown!
  const cancelRes = await client.invoke(
    'futures_usds.cancelOrder',
    { symbol: 'ETHUSDT', origClientOrderId: 'dsh-sl-1' },
    { account: 'acct-live-1', autonomous: true },
  )
  assert.equal(cancelRes.status, 'CANCELED')
  assert.equal(networkCalls, 2, 'Protective write call must penetrate local read cooldown!')

  // 4) Once cooldown expires, read() resumes automatically
  failWithBanUntil = 0
  ;(client as any).rateLimitedUntil = Date.now() - 1
  assert.equal(client.isRateLimited(), false)
  const recovered = await client.read('futures_usds.futuresAccountBalanceV3', {})
  assert.equal(Array.isArray(recovered), true)
  assert.equal(networkCalls, 3)
})

test('[Live-1003-2 & 3] 实盘空仓 60s 巡检降重 99%、并发快照合并与实盘 4 币种 Hook 零 MCP 调用', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-live-rl-'))
  const store = new Store(join(dir, 'live.sqlite'))
  const barNow = Math.floor(Date.now() / 60_000) * 60_000
  const sampleKlines = Array.from({ length: 30 }, (_, idx) => {
    const openTs = barNow - (30 - idx) * 60_000
    return [openTs, '1400', '1405', '1395', '1402', '120', openTs + 59_999, '168240', 80, '70', '98140', '0']
  })
  const feeds = new Feeds(store, async (url: string) => {
    if (url.includes('klines')) return sampleKlines
    if (url.includes('bookTicker')) return { symbol: 'ETHUSDT', bidPrice: '1401.9', askPrice: '1402.1', time: Date.now() }
    return []
  })
  const risk = new RiskGuard(store)
  store.bindUID('acct-live', '1300089358')
  risk.updateFromPanel(
    {
      mode: 'live',
      symbolWhitelist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'],
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 10,
      maxSymbolExposureUsdt: 150,
      maxTotalExposureUsdt: 160,
      maxDailyLossUsdt: 15,
      workspacePath: dir,
    },
    { connected: true, uid: '1300089358' },
  )

  const catalog = new NativeToolCatalog(allCatalogTools)
  const callCounts: Record<string, number> = {}
  const mockLiveApi: any = {
    account: 'acct-live',
    ready: true,
    writable: true,
    catalog,
    async read(tool: string) {
      callCounts[tool] = (callCounts[tool] ?? 0) + 1
      await new Promise((r) => setTimeout(r, 5))
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: false }
      if (tool === 'futures_usds.futuresAccountBalanceV3') return [{ asset: 'USDT', balance: '40', availableBalance: '40' }]
      if (tool === 'futures_usds.positionInformationV3') return []
      if (tool === 'futures_usds.currentAllOpenOrders') return []
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return []
      if (tool === 'futures_usds.getIncomeHistory') return []
      return []
    },
    async invoke() {
      return {}
    },
  }

  const liveGw = new LiveUmGateway(mockLiveApi, store, feeds, risk)
  const mirror = new WorkspaceMirror(store, () => dir)
  const plans = new TradePlanManager(store, risk, mirror, () => liveGw)
  const hooks = new HookEngine(store, feeds, risk, plans, mirror, () => liveGw, undefined, 0)

  t.after(() => {
    hooks.shutdown()
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  // 1) Simulate 24 consecutive 2.5s ticks (57.5s) while flat in Live mode
  const t0 = Date.now()
  for (let i = 0; i < 24; i++) {
    await plans.tick(t0 + i * 2500)
  }

  assert.equal(callCounts['futures_usds.currentAllOpenOrders'] ?? 0, 0, 'Flat background patrol must skip 40-weight openOrders!')
  assert.equal(
    callCounts['futures_usds.currentAllAlgoOpenOrders'] ?? 0,
    0,
    'Flat background patrol must skip 40-weight algoOpenOrders!',
  )
  assert.equal(callCounts['futures_usds.getCurrentPositionMode'], 1, 'Position mode must be cached for 5 minutes!')
  assert.ok(
    (callCounts['futures_usds.futuresAccountBalanceV3'] ?? 0) <= 2,
    `Expected <= 2 balance reads across 60s flat patrol, got ${callCounts['futures_usds.futuresAccountBalanceV3']}`,
  )
  assert.ok(
    (callCounts['futures_usds.positionInformationV3'] ?? 0) <= 2,
    `Expected <= 2 position reads across 60s flat patrol, got ${callCounts['futures_usds.positionInformationV3']}`,
  )

  // 2) Concurrent full getAccountSnapshot() calls coalesce into 1 single flight
  const beforeBal = callCounts['futures_usds.futuresAccountBalanceV3'] ?? 0
  const [s1, s2, s3, s4] = await Promise.all([
    liveGw.getAccountSnapshot(),
    liveGw.getAccountSnapshot(),
    liveGw.getAccountSnapshot(),
    liveGw.getAccountSnapshot(),
  ])
  assert.equal(s1.equityUsdt, 40)
  assert.equal(s4.equityUsdt, 40)
  assert.equal(
    (callCounts['futures_usds.futuresAccountBalanceV3'] ?? 0) - beforeBal,
    1,
    '4 concurrent identical getAccountSnapshot calls must coalesce into 1 MCP round-trip!',
  )
  assert.equal(callCounts['futures_usds.getCurrentPositionMode'], 1, 'Cached hedgeMode must still be reused!')

  // 3) Create 4 Live DSL hooks across BTC/ETH/SOL/BNB and run hooks.tick() -> MUST make ZERO MCP api.read calls!
  const beforeTotalMcp = Object.values(callCounts).reduce((a, b) => a + b, 0)
  for (const sym of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']) {
    await hooks.manage(
      {
        action: 'create',
        kind: 'dsl',
        symbol: sym,
        interval: '5m',
        onBarClose: true,
        once: false,
        prompt: `watch ${sym}`,
        spec: { left: 'close', op: 'gt', right: 999999 },
      },
      'sess-live-1',
    )
  }
  await hooks.tick(t0 + 5_000)
  await hooks.tick(t0 + 10_000)
  const afterTotalMcp = Object.values(callCounts).reduce((a, b) => a + b, 0)
  assert.equal(afterTotalMcp - beforeTotalMcp, 0, 'Live Hook creation & tick evaluation MUST consume 0 MCP calls!')
})
