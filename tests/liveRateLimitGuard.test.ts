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
import { Assistant } from '../src/host/assistant'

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

test('[Live-1003-4] 现货与合约限流桶物理隔离（spot -1003 不连坐冻结 futures_usds）、现货快照零 MCP 公开权重与 20s 余额缓存降级', async (t) => {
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
  const mcpCalls: Record<string, number> = {}
  let failSpot1003 = true

  ;(client as any).catalog = catalog
  ;(client as any).account = 'acct-spot-um'
  ;(client as any).grant = {
    access_token: 'tok-spot-1',
    refresh_token: 'ref-spot-1',
    client_id: 'cid',
    until: Date.now() + 3600_000,
    account: 'acct-spot-um',
  }
  ;(client as any).conn = {
    async callTool(req: any) {
      mcpCalls[req.name] = (mcpCalls[req.name] ?? 0) + 1
      if (req.name === 'spot.getAccount') {
        if (failSpot1003) {
          const err: any = new Error(
            'MCP error -32603: {"code":-1003,"msg":"Too much request weight used; current limit is 6000 request weight per 1 MINUTE. Please use WebSocket Streams for live updates to avoid polling the API."}',
          )
          err.code = -32603
          throw err
        }
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                balances: [
                  { asset: 'USDC', free: '128.50', locked: '0' },
                  { asset: 'SOL', free: '1.25', locked: '0' },
                ],
              }),
            },
          ],
        }
      }
      if (req.name === 'futures_usds.startUserDataStream') {
        return { content: [{ type: 'text', text: JSON.stringify({ listenKey: 'lk_valid_1234567890abcdef' }) }] }
      }
      if (req.name === 'futures_usds.futuresAccountBalanceV3') {
        return { content: [{ type: 'text', text: JSON.stringify([{ asset: 'USDC', balance: '38.99', availableBalance: '38.99' }]) }] }
      }
      return { content: [{ type: 'text', text: JSON.stringify({}) }] }
    },
    async close() {},
  }

  // 1) Spot -1003 arms ONLY the 'spot' bucket; 'futures_usds' reads & userStream remain 100% unblocked!
  await assert.rejects(() => client.read('spot.getAccount', { omitZeroBalances: true }), /-1003|请求受限/)
  assert.equal(client.isRateLimited(Date.now(), 'spot'), true)
  assert.equal(client.isRateLimited(Date.now(), 'futures_usds'), false)
  assert.equal(client.isRateLimited(Date.now(), 'futures_coin'), false)

  const umBal = await client.read('futures_usds.futuresAccountBalanceV3', {})
  assert.equal(umBal[0]?.asset, 'USDC')
  const lk = await client.userStream(false)
  assert.equal(lk, 'lk_valid_1234567890abcdef')
  await assert.rejects(() => client.read('spot.getAccount', { omitZeroBalances: true }), /现货 MCP 限流保护冷却中/)
  assert.equal(mcpCalls['spot.getAccount'], 1, 'Spot read during spot cooldown must short-circuit with 0 network packets')

  // 2) Clear spot cooldown -> Assistant.panel('snapshot', { venue: 'spot' }) uses public Feeds for exchangeInfo & bookTicker (0 MCP calls)
  //    and caches spot.getAccount across symbol switches!
  failSpot1003 = false
  ;(client as any).rateLimitedUntil = 0

  const tmpHome = mkdtempSync(join(tmpdir(), 'dsh-spot-snap-home-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = tmpHome
  const app = new Assistant()
  const origFeed = app.feed
  t.after(async () => {
    origFeed.stop()
    await app.close()
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(tmpHome, { recursive: true, force: true })
  })
  app.api = client
  app.feed = new Feeds(app.store, async (url: string) => {
    if (url.includes('/exchangeInfo')) {
      return {
        symbols: ['SOLUSDC', 'BTCUSDC'].map((s) => ({
          symbol: s,
          status: 'TRADING',
          baseAsset: s.slice(0, 3),
          quoteAsset: 'USDC',
          quoteAssetPrecision: 8,
          filters: [
            { filterType: 'LOT_SIZE', stepSize: '0.01', minQty: '0.01' },
            { filterType: 'PRICE_FILTER', tickSize: '0.01' },
            { filterType: 'NOTIONAL', minNotional: '5' },
          ],
        })),
      }
    }
    if (url.includes('/ticker/bookTicker')) {
      return { symbol: url.includes('SOLUSDC') ? 'SOLUSDC' : 'BTCUSDC', bidPrice: '55.11', askPrice: '55.12' }
    }
    if (url.includes('/ticker/24hr')) {
      throw new Error('simulated transient public ticker24hr timeout')
    }
    return []
  })
  t.after(() => app.feed.stop())

  const beforeSpotAcct = mcpCalls['spot.getAccount'] ?? 0
  const solSnap = await app.panel('snapshot', { venue: 'spot', symbol: 'SOLUSDC' })
  const btcSnap = await app.panel('snapshot', { venue: 'spot', symbol: 'BTCUSDC' })
  assert.equal(solSnap.quote, 'USDC')
  assert.equal(solSnap.freeQuote, '128.50')
  assert.equal(solSnap.freeBase, '1.25')
  assert.equal(btcSnap.freeQuote, '128.50')
  assert.equal(mcpCalls['spot.exchangeInfo'] ?? 0, 0, 'Spot snapshot must NOT waste 20 MCP weight on public spot.exchangeInfo!')
  assert.equal(mcpCalls['spot.tickerBookTicker'] ?? 0, 0, 'Spot snapshot must NOT waste MCP weight on public spot.tickerBookTicker!')
  assert.equal((mcpCalls['spot.getAccount'] ?? 0) - beforeSpotAcct, 1, 'Switching SOLUSDC -> BTCUSDC within 20s must reuse cached spot.getAccount!')

  // 3) Public pairs() ticker24hr failure must NOT dump 80-weight spot.ticker24hr onto MCP!
  const spotPairs = await app.feed.pairs('spot', client)
  assert.equal(spotPairs.length, 2)
  assert.equal(mcpCalls['spot.ticker24hr'] ?? 0, 0, 'Public ticker24hr failure must NEVER fall back to 80-weight MCP spot.ticker24hr!')

  // 4) If spot.getAccount hits -1003 after 20s cache TTL expires, snapshot gracefully degrades to cached balances + staleAccountNotice!
  ;(app as any).spotAccountCache.ts = Date.now() - 25_000
  failSpot1003 = true
  const degradedSnap = await app.panel('snapshot', { venue: 'spot', symbol: 'SOLUSDC' })
  assert.equal(degradedSnap.freeQuote, '128.50')
  assert.match(String(degradedSnap.staleAccountNotice || ''), /限流冷却中.*缓存余额/)
})
