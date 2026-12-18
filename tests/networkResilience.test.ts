import test from 'node:test'
import assert from 'node:assert/strict'
import * as http2 from 'node:http2'
import type { AddressInfo } from 'node:net'
import * as zlib from 'node:zlib'
import { WebSocketServer } from 'ws'
import { H2FetchPool } from '../src/host/h2Transport'
import { FillRecorder } from '../src/host/fillRecorder'
import { Feeds } from '../src/market/feeds'
import { Store } from '../src/host/store'
import { RiskGuard } from '../src/host/riskGuard'
import { LiveUmGateway } from '../src/host/autoGateway'
import { NativeToolCatalog } from '../src/host/catalog'
import { TradePlanManager } from '../src/host/tradePlan'
import { Assistant, isTransientSnapshotError } from '../src/host/assistant'
import fs from 'node:fs'

// Ephemeral localhost-only ECDSA test certificate (SAN: DNS:localhost, IP:127.0.0.1)
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIIBeQIBADCCAQMGByqGSM49AgEwgfcCAQEwLAYHKoZIzj0BAQIhAP////8AAAAB
AAAAAAAAAAAAAAAA////////////////MFsEIP////8AAAABAAAAAAAAAAAAAAAA
///////////////8BCBaxjXYqjqT57PrvVV2mIa8ZR0GsMxTsPY7zjw+J9JgSwMV
AMSdNgiG5wSTamZ44ROdJreBn36QBEEEaxfR8uEsQkf4vOblY6RA8ncDfYEt6zOg
9KE5RdiYwpZP40Li/hp/m47n60p8D54WK84zV2sxXs7LtkBoN79R9QIhAP////8A
AAAA//////////+85vqtpxeehPO5ysL8YyVRAgEBBG0wawIBAQQgq+xPrO5VEdSf
B+5F0TiKS4oTibOWZNV5R/USCsauSb+hRANCAARbY3zHIBCIRmLwevgMmlCxZNII
keBgHy+fGzwApZl0jsJMroslIs6XI9zcw9q1lJ9tzfLKTZdbwS9XWAqRwovt
-----END PRIVATE KEY-----`

const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIICNDCCAdmgAwIBAgIJANbqySPlqoWVMAoGCCqGSM49BAMCMBQxEjAQBgNVBAMM
CWxvY2FsaG9zdDAgFw0yNjEyMTcyMzU4MTdaGA8yMTI2MTEyMzIzNTgxN1owFDES
MBAGA1UEAwwJbG9jYWxob3N0MIIBSzCCAQMGByqGSM49AgEwgfcCAQEwLAYHKoZI
zj0BAQIhAP////8AAAABAAAAAAAAAAAAAAAA////////////////MFsEIP////8A
AAABAAAAAAAAAAAAAAAA///////////////8BCBaxjXYqjqT57PrvVV2mIa8ZR0G
sMxTsPY7zjw+J9JgSwMVAMSdNgiG5wSTamZ44ROdJreBn36QBEEEaxfR8uEsQkf4
vOblY6RA8ncDfYEt6zOg9KE5RdiYwpZP40Li/hp/m47n60p8D54WK84zV2sxXs7L
tkBoN79R9QIhAP////8AAAAA//////////+85vqtpxeehPO5ysL8YyVRAgEBA0IA
BFtjfMcgEIhGYvB6+AyaULFk0giR4GAfL58bPAClmXSOwkyuiyUizpcj3NzD2rWU
n23N8spNl1vBL1dYCpHCi+2jHjAcMBoGA1UdEQQTMBGCCWxvY2FsaG9zdIcEfwAA
ATAKBggqhkjOPQQDAgNJADBGAiEAgqkF+8W1Q2rrnKr8lWvA5sh7HLkXiLw7DvyJ
xRyPwwQCIQDuAsoRUVrmJY8duC3gTeCxcHe7EyfrCEM0EAyyljyr1A==
-----END CERTIFICATE-----`

async function waitFor(predicate: () => boolean, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 15))
  }
  assert.ok(predicate(), `waitFor timed out after ${timeoutMs}ms`)
}

test('[NetCure-1a] H2FetchPool 单飞建连多路复用 6 并发仅 1 次 TLS 握手，支持 gzip/SSE 与 H2 PING 保活', async (t) => {
  let serverTlsHandshakes = 0
  const server = http2.createSecureServer({ key: TEST_KEY, cert: TEST_CERT })
  server.on('secureConnection', () => {
    serverTlsHandshakes++
  })
  server.on('stream', (stream, headers) => {
    stream.on('error', () => {})
    const path = String(headers[':path'] || '')
    if (path === '/gzip') {
      const payload = zlib.gzipSync(Buffer.from(JSON.stringify({ compressed: true, ok: 1 })))
      stream.respond({ ':status': 200, 'content-type': 'application/json', 'content-encoding': 'gzip' })
      stream.end(payload)
      return
    }
    if (path === '/sse') {
      stream.respond({ ':status': 200, 'content-type': 'text/event-stream' })
      stream.write('data: {"step":1}\n\n')
      setTimeout(() => {
        if (!stream.destroyed) stream.end('data: {"step":2}\n\n')
      }, 20)
      return
    }
    const chunks: Buffer[] = []
    stream.on('data', (c: Buffer) => chunks.push(c))
    stream.on('end', () => {
      const reqBody = Buffer.concat(chunks).toString('utf8')
      setTimeout(() => {
        if (!stream.destroyed) {
          stream.respond({ ':status': 200, 'content-type': 'application/json' })
          stream.end(JSON.stringify({ path, echoed: reqBody }))
        }
      }, 15)
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const baseUrl = `https://127.0.0.1:${port}`

  const pool = new H2FetchPool({
    pingIntervalMs: 40,
    pingTimeoutMs: 120,
    tlsOptions: { ca: TEST_CERT },
    ignoreGlobalFetchMock: true,
  })
  t.after(() => {
    pool.close()
    server.close()
  })

  // 6 concurrent cold POSTs + 1 gzip GET + 1 SSE stream must share a SINGLE TLS handshake
  const burst = await Promise.all([
    ...Array.from({ length: 6 }, (_, idx) =>
      pool
        .fetch(`${baseUrl}/rpc/${idx}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ idx }),
        })
        .then((r) => r.json()),
    ),
    pool.fetch(`${baseUrl}/gzip`).then(async (r) => ({
      encoding: r.headers.get('content-encoding'),
      body: await r.json(),
    })),
    pool
      .fetch(`${baseUrl}/sse`, { headers: { accept: 'text/event-stream' } })
      .then((r) => r.text()),
  ])

  assert.equal(serverTlsHandshakes, 1, '6+2 concurrent cold requests must negotiate exactly 1 TLS connection')
  assert.equal(pool.tlsHandshakes, 1)
  for (let i = 0; i < 6; i++) {
    assert.equal(burst[i].path, `/rpc/${i}`)
    assert.deepEqual(JSON.parse(burst[i].echoed), { idx: i })
  }
  assert.equal(burst[6].encoding, null, 'Decompressed response must clear content-encoding header')
  assert.deepEqual(burst[6].body, { compressed: true, ok: 1 })
  assert.match(burst[7], /"step":1/)
  assert.match(burst[7], /"step":2/)

  await waitFor(() => pool.pingSuccessCount >= 1, 800)
  assert.ok(pool.pingSuccessCount >= 1, 'H2 periodic PING frame must succeed on idle multiplexed session')
})

test('[NetCure-1b] H2FetchPool 零字节安全重试边界：握手前断连与 REFUSED_STREAM 自动自愈，已受理 POST 故障绝不重发', async (t) => {
  let dropNextPreTls = true
  let refuseNextPost = true
  let executedWriteCount = 0
  let midFlightPostCount = 0

  const server = http2.createSecureServer({ key: TEST_KEY, cert: TEST_CERT })
  server.prependListener('connection', (rawSocket) => {
    if (dropNextPreTls) {
      dropNextPreTls = false
      rawSocket.destroy()
    }
  })
  server.on('stream', (stream, headers) => {
    stream.on('error', () => {})
    const path = String(headers[':path'] || '')
    if (path === '/safe-order') {
      if (refuseNextPost) {
        refuseNextPost = false
        stream.close(http2.constants.NGHTTP2_REFUSED_STREAM)
        return
      }
      executedWriteCount++
      stream.respond({ ':status': 200, 'content-type': 'application/json' })
      stream.end(JSON.stringify({ ok: true, executedWriteCount }))
      return
    }
    if (path === '/midflight-fail-order') {
      // Server accepted headers and mutated state, then crashed before responding
      midFlightPostCount++
      stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR)
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const baseUrl = `https://127.0.0.1:${port}`
  const pool = new H2FetchPool({
    tlsOptions: { ca: TEST_CERT },
    ignoreGlobalFetchMock: true,
  })
  t.after(() => {
    pool.close()
    server.close()
  })

  // 1) Pre-TLS handshake reset on cold connect -> 0 bytes sent -> safe automatic 1-shot retry!
  dropNextPreTls = true
  refuseNextPost = false
  executedWriteCount = 0
  const preTlsRecovered = await pool
    .fetch(`${baseUrl}/safe-order`, { method: 'POST', body: '{"qty":1}' })
    .then((r) => r.json())
  assert.equal(dropNextPreTls, false)
  assert.deepEqual(preTlsRecovered, { ok: true, executedWriteCount: 1 })
  assert.equal(executedWriteCount, 1)

  // 2) NGHTTP2_REFUSED_STREAM (RFC 9113 zero-processing guarantee) -> safe automatic 1-shot retry!
  refuseNextPost = true
  const refusedRecovered = await pool
    .fetch(`${baseUrl}/safe-order`, { method: 'POST', body: '{"qty":2}' })
    .then((r) => r.json())
  assert.deepEqual(refusedRecovered, { ok: true, executedWriteCount: 2 })
  assert.equal(executedWriteCount, 2)

  // 3) Mid-flight NGHTTP2_INTERNAL_ERROR on POST -> MUST NOT retry (prevents duplicate order placement)!
  await assert.rejects(
    pool.fetch(`${baseUrl}/midflight-fail-order`, { method: 'POST', body: '{"qty":3}' }),
    /fetch failed/,
  )
  assert.equal(midFlightPostCount, 1, 'Accepted POST that fails mid-flight must NEVER be retried')
})

test('[NetCure-2] FillRecorder 私有流 WS Ping/Pong 保活、断线秒级自动重连、限流静默与空仓 60s / 有责 15s 兜底分级', async (t) => {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise<void>((resolve) => wss.once('listening', resolve))
  const port = (wss.address() as AddressInfo).port

  let wsConnections = 0
  let pingsReceived = 0
  let latestServerSocket: any = null
  wss.on('connection', (socket) => {
    wsConnections++
    latestServerSocket = socket
    socket.on('ping', () => {
      pingsReceived++
    })
  })

  const store = new Store(':memory:')
  store.bindUID('acct1', '888001')
  let rateLimited = false
  let rlRemainingMs = 260
  let rateLimitInfoCalls = 0
  let streamKeySeq = 0
  const api: any = {
    account: 'acct1',
    ready: true,
    isRateLimited: () => rateLimited,
    rateLimitInfo: (now: number, bucket: string) => {
      rateLimitInfoCalls++
      return {
        active: rateLimited,
        bucket,
        until: rateLimited ? now + rlRemainingMs : 0,
        remainingMs: rateLimited ? rlRemainingMs : 0,
        reason: rateLimited ? '-1003' : '',
      }
    },
    userStream: async () => `lk_${++streamKeySeq}`,
    read: async () => [],
  }

  const recorder = new FillRecorder(
    api,
    { quick: async () => 0 } as any,
    store,
    () => false,
    undefined,
    {
      wsBaseUrl: `ws://127.0.0.1:${port}/`,
      pingIntervalMs: 40,
      pongTimeoutMs: 180,
      initialBackoffMs: 70,
      maxBackoffMs: 300,
      stableResetMs: 80,
    },
  )

  t.after(async () => {
    recorder.stop()
    store.close()
    await new Promise<void>((resolve) => wss.close(() => resolve()))
  })

  recorder.start()
  await waitFor(() => recorder.state.stream === true && wsConnections === 1)
  await waitFor(() => pingsReceived >= 1, 1000)
  assert.ok(pingsReceived >= 1, 'FillRecorder must actively send WebSocket ping frames')

  // Simulate TUN proxy dropping idle private WebSocket -> must reconnect in ~70ms (not 300s!)
  latestServerSocket.close()
  await waitFor(() => wsConnections >= 2 && recorder.state.stream === true, 1500)
  assert.equal(recorder.state.stream, true)

  // Simulate disconnect DURING -1003 rate-limit cooldown -> must read real rateLimitInfo.remainingMs (not spin every 70ms)
  const beforeRlSeq = streamKeySeq
  rateLimitInfoCalls = 0
  rateLimited = true
  rlRemainingMs = 260
  latestServerSocket.close()
  await waitFor(() => recorder.state.stream === false, 500)
  await new Promise((r) => setTimeout(r, 180))
  assert.equal(streamKeySeq, beforeRlSeq, 'Must send 0 userStream calls during futures_usds rate-limit cooldown')
  assert.equal(
    rateLimitInfoCalls,
    1,
    'scheduleReconnect must sleep across rateLimitInfo.remainingMs + 250ms instead of spinning every initialBackoffMs',
  )
  rateLimited = false
  await waitFor(() => recorder.state.stream === true && streamKeySeq > beforeRlSeq, 1500)

  // Verify server-initiated WS ping refreshes lastAliveAt without dropping connection
  latestServerSocket.ping()
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(recorder.state.stream, true)

  // Verify Assistant flat vs active-trade-duty fallback classification
  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'live', symbolWhitelist: ['SOLUSDC'] }, { connected: true, uid: '888001' })
  const plans = new TradePlanManager(store, risk, { appendJsonl() {} } as any, () => ({}) as any)
  let orderHooks: any[] = []
  const app = Object.assign(Object.create(Assistant.prototype), {
    store,
    api,
    risk,
    plans,
    hooks: { listHooks: () => orderHooks },
    smart: { list: () => [] },
  }) as Assistant

  assert.equal(app.hasActiveLiveTradeDuty(), false, 'Completely flat account uses 60s relaxed fallback')
  orderHooks = [{ id: 'h1', kind: 'order', status: 'active' }]
  assert.equal(app.hasActiveLiveTradeDuty(), true, 'Active order hook must keep 15s fast fallback')
})

test('[NetCure-3] Feeds scanOI 常驻仅轮询高优关注集合，请求 oiChange 异动榜按需激活全市场并在窗口到期后自动收敛', async (t) => {
  const store = new Store(':memory:')
  t.after(() => store.close())

  const oiQueried: string[] = []
  const allSymbols = [
    'BTCUSDT',
    'ETHUSDT',
    'BTCUSDC',
    'SOLUSDC',
    ...Array.from({ length: 24 }, (_, i) => `ALT${i}USDT`),
  ]
  const feed = new Feeds(store, async (url) => {
    const u = new URL(url)
    if (u.pathname.endsWith('/openInterest')) {
      const sym = u.searchParams.get('symbol')!
      oiQueried.push(sym)
      return { symbol: sym, openInterest: '12345', time: Date.now() }
    }
    return []
  })
  t.after(() => feed.stop())

  // Seed UM tickers in memory without opening live public WebSockets
  const now = Date.now()
  for (const s of allSymbols) {
    ;(feed as any).quotes.um.set(s, s.endsWith('USDC') ? 'USDC' : 'USDT')
    ;(feed as any).tick.um.set(s, {
      symbol: s,
      price: 100,
      change: 1,
      high: 105,
      low: 95,
      volume: 1_000_000,
      trades: 100,
      bid: 99.9,
      ask: 100.1,
      ts: now,
    })
  }
  ;(feed as any).started.um = true
  ;(feed as any).updated.um = now
  ;(feed as any).done = true // prevent real socket creation on pinDetail
  store.set('watch', ['um:BTCUSDT'])
  feed.setPriorityUmSymbolsProvider(() => ['BTCUSDC'])
  ;(feed as any).pinnedDetails.set('um:SOLUSDC:15m:false', 1)
  ;(feed as any).done = false

  // 1) Resident mode: drain 1 full 5-minute OI cycle -> ONLY priority symbols (BTCUSDT, ETHUSDT, BTCUSDC, SOLUSDC)
  do {
    await (feed as any).scanOI()
  } while ((feed as any).queue.length > 0)

  assert.deepEqual(
    [...new Set(oiQueried)].sort(),
    ['BTCUSDC', 'BTCUSDT', 'ETHUSDT', 'SOLUSDC'],
    'Resident OI scan must ONLY query watched/benchmark/pinned/whitelisted symbols, skipping 24 altcoins',
  )

  // 2) Demand-driven full market mode: calling overview({ market: 'um', sort: 'oiChange' }) unlocks all 28 symbols
  oiQueried.length = 0
  feed.evictCache('/openInterest')
  t.mock.method(feed, 'start', async () => {})
  await feed.overview({ market: 'um', sort: 'oiChange' })
  // Wait for any kickstarted scanOI to settle, then drain queue
  while ((feed as any).scanning) await new Promise((r) => setTimeout(r, 5))
  while ((feed as any).queue.length > 0) {
    await (feed as any).scanOI()
  }
  assert.equal(new Set(oiQueried).size, allSymbols.length, 'oiChange overview must activate full-market OI scan')

  // 3) Demand window expires -> next cycle automatically converges back to the 4 priority symbols!
  ;(feed as any).oiFullDemandUntil = Date.now() - 1
  oiQueried.length = 0
  feed.evictCache('/openInterest')
  do {
    await (feed as any).scanOI()
  } while ((feed as any).queue.length > 0)
  assert.deepEqual([...new Set(oiQueried)].sort(), ['BTCUSDC', 'BTCUSDT', 'ETHUSDT', 'SOLUSDC'])

  // 4) Mid-flight upgrade race: overview(sort='oiChange') arrives WHILE lightweight scanOI() is awaiting responses
  oiQueried.length = 0
  feed.evictCache('/openInterest')
  let releaseLightBatch!: () => void
  let enteredLightBatch = false
  const lightBarrier = new Promise<void>((resolve) => {
    releaseLightBatch = resolve
  })
  const origGetData = (feed as any).getData
  ;(feed as any).getData = async (url: string) => {
    if (!enteredLightBatch && url.includes('/openInterest')) {
      enteredLightBatch = true
      await lightBarrier
    }
    return origGetData(url)
  }
  const inFlightLight = (feed as any).scanOI()
  await waitFor(() => enteredLightBatch && (feed as any).scanning === true, 500)
  await feed.overview({ market: 'um', sort: 'oiChange' })
  releaseLightBatch()
  await inFlightLight
  assert.equal(
    (feed as any).nextScan,
    0,
    'Mid-flight upgrade to fullMode must NOT push nextScan out by 5 minutes',
  )
  while ((feed as any).scanning) await new Promise((r) => setTimeout(r, 5))
  while ((feed as any).queue.length > 0) {
    await (feed as any).scanOI()
  }
  assert.equal(
    new Set(oiQueried).size,
    allSymbols.length,
    'Mid-flight upgrade must seamlessly chain into full-market OI scan without waiting 5 minutes',
  )
})

test('[NetCure-4] LiveUmGateway getIncomeHistory 12s/6s 时限隔离，且 Assistant trade_plan(status) 瞬断单次自愈（限流不重试）', async (t) => {
  const now = 1_770_000_000_000
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const catalog = new NativeToolCatalog(JSON.parse(fs.readFileSync('tests/catalog-2.1.json', 'utf8')))
  const store = new Store(':memory:')
  t.after(() => store.close())
  store.bindUID('acct', '999001')
  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'live', symbolWhitelist: ['SOLUSDC'] }, { connected: true, uid: '999001' })
  const feed = new Feeds(store, async () => [])

  const incomeTimeouts: number[] = []
  const api: any = {
    account: 'acct',
    writable: true,
    ready: true,
    catalog,
    isRateLimited: () => false,
    read: (name: string, _args: any, ms: number) =>
      new Promise((resolve, reject) => {
        if (name === 'futures_usds.getIncomeHistory') {
          incomeTimeouts.push(ms)
          // Simulate slow 8.5s upstream response on getIncomeHistory:
          // 6000ms urgent call times out at 6000ms, whereas 12000ms foreground status succeeds at 8500ms!
          const delay = 8500
          if (delay > ms) {
            setTimeout(() => reject(Error('Request timed out (-32001)')), ms)
          } else {
            setTimeout(
              () =>
                resolve([
                  { tranId: 77, incomeType: 'REALIZED_PNL', income: '1.25', asset: 'USDC', time: Date.now() - 10 },
                ]),
              delay,
            )
          }
          return
        }
        setTimeout(() => {
          if (name.endsWith('getCurrentPositionMode')) resolve({ dualSidePosition: false })
          else if (name.endsWith('getCurrentMultiAssetsMode')) resolve({ multiAssetsMargin: false })
          else if (name.endsWith('futuresAccountBalanceV3'))
            resolve([{ asset: 'USDC', balance: '239.16', availableBalance: '239.16' }])
          else resolve([])
        }, 50)
      }),
  }

  const live = new LiveUmGateway(api, store, feed, risk)

  // Start background urgent snapshot (6000ms) -> waits 5800ms -> foreground status snapshot (12000ms) arrives!
  const urgentTask = assert.rejects(live.getAccountSnapshot(undefined, { urgent: true }), /timed out/)
  t.mock.timers.tick(5800)
  const foregroundTask = live.getAccountSnapshot(undefined)
  t.mock.timers.tick(200)
  await urgentTask
  t.mock.timers.tick(8500)
  const fgSnap = await foregroundTask

  assert.deepEqual(incomeTimeouts, [6000, 12000], 'Foreground 12s status must NOT inherit urgent 6s income flight')
  assert.equal(fgSnap.realizedTodayUsdt, 1.25)

  // Now verify Assistant.dispatchTradePlan({ action: 'status' }) 1-shot transient recovery vs rate-limit fail-fast
  assert.equal(
    isTransientSnapshotError(
      Error('MCP 请求未获确认 · 通信异常\nClient network socket disconnected before secure TLS connection was established'),
    ),
    true,
  )
  assert.equal(
    isTransientSnapshotError(Object.assign(Error('Streamable HTTP error: upstream error'), { code: 502 })),
    true,
    'StreamableHTTPError with numeric err.code=502 must be recognized as transient',
  )
  assert.equal(
    isTransientSnapshotError(Error('fetch failed while reading liquidity pool uuid-abcd')),
    true,
    'English words containing uid substring (liquidity/uuid) must NOT match \\bUID\\b exclusion',
  )
  assert.equal(isTransientSnapshotError(Error('实盘绑定 UID 校验不匹配')), false)
  assert.equal(isTransientSnapshotError(Error('Too many requests (-1003)')), false)

  // Verify status transient retry NEVER calls invalidateAccount or invalidates concurrent getProtectionPositions!
  const guardPromise = live.getProtectionPositions('SOLUSDC')
  t.mock.timers.tick(60)
  const protectionGuard = await guardPromise
  assert.equal(protectionGuard.current(), true)
  const revBeforeStatusRetry = live.accountRevision

  let snapCalls = 0
  let invalidateCalls = 0
  let failWith = Error('fetch failed: ECONNRESET')
  const plans = new TradePlanManager(store, risk, { appendJsonl() {} } as any, () => live)
  const mockPort: any = {
    env: 'live',
    accountKey: () => 'live:uid:999001',
    invalidateAccount: () => {
      invalidateCalls++
      live.invalidateAccount(undefined, false)
    },
    getAccountSnapshot: async () => {
      snapCalls++
      if (snapCalls === 1) throw failWith
      return fgSnap
    },
  }
  const app = Object.assign(Object.create(Assistant.prototype), {
    stopped: false,
    store,
    api,
    risk,
    plans,
    liveUm: mockPort,
    hooks: { noteActiveSession() {} },
    resolveUmPort: () => mockPort,
  }) as Assistant

  const statusPromise = app.dispatchTradePlan({ action: 'status' })
  await new Promise((r) => setImmediate(r))
  t.mock.timers.tick(400)
  const statusRes = await statusPromise
  assert.equal(snapCalls, 2, 'Transient ECONNRESET on read-only trade_plan(status) must auto-recover in 1 retry')
  assert.equal(invalidateCalls, 0, 'status retry must NEVER call invalidateAccount and abort concurrent stop-loss checks')
  assert.equal(live.accountRevision, revBeforeStatusRetry)
  assert.equal(protectionGuard.current(), true, 'Concurrent getProtectionPositions guard must stay valid')
  assert.equal(statusRes.account.realizedTodayUsdt, 1.25)

  // Rate-limit (-1003) must NEVER retry!
  snapCalls = 0
  failWith = Error('MCP 请求受限 · -1003')
  await assert.rejects(app.dispatchTradePlan({ action: 'status' }), /-1003/)
  assert.equal(snapCalls, 1, 'Rate-limit error must fail fast with 0 retries')
})

test('[NetCure-5] H2FetchPool 响应体半截断流（服务端 RST_STREAM 与客户端会话销毁）必抛 ECONNRESET 绝不静默截断，且校验 te/resetEpoch/ENV_PROXY', async (t) => {
  let receivedTeValues: Array<string | undefined> = []
  let holdHandshake = false
  let releaseHandshake: (() => void) | null = null
  let lastRawSocket: { destroy: () => void } | null = null

  const server = http2.createSecureServer({ key: TEST_KEY, cert: TEST_CERT })
  server.prependListener('connection', (rawSocket) => {
    lastRawSocket = rawSocket
    if (holdHandshake) {
      rawSocket.pause()
      releaseHandshake = () => rawSocket.resume()
    }
  })
  server.on('stream', (stream, headers) => {
    stream.on('error', () => {})
    const path = String(headers[':path'] || '')
    if (path === '/te-check') {
      receivedTeValues.push(headers['te'] as string | undefined)
      stream.respond({ ':status': 200, 'content-type': 'application/json' })
      stream.end(JSON.stringify({ te: headers['te'] ?? null }))
      return
    }
    if (path === '/truncate-json-rst') {
      stream.respond({ ':status': 200, 'content-type': 'application/json' })
      stream.write('{"half": ')
      setTimeout(() => {
        if (!stream.destroyed) {
          stream.destroy(new Error('upstream mid-body RST_STREAM'))
        }
      }, 15)
      return
    }
    if (path === '/truncate-json-tcpdrop') {
      stream.respond({ ':status': 200, 'content-type': 'application/json' })
      stream.write('{"half": ')
      setTimeout(() => {
        lastRawSocket?.destroy()
      }, 15)
      return
    }
    if (path === '/truncate-sse-local-destroy') {
      stream.respond({ ':status': 200, 'content-type': 'text/event-stream' })
      stream.write('data: {"hello":1}\n\n')
      // Keep stream open without ending; client will destroy session to simulate pingWatchdog eviction
      return
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const baseUrl = `https://127.0.0.1:${port}`
  const pool = new H2FetchPool({
    tlsOptions: { ca: TEST_CERT },
    ignoreGlobalFetchMock: true,
  })
  t.after(() => {
    pool.close()
    server.close()
  })

  // 1) RFC 9113 `te` header handling: `te: trailers` allowed, `te: gzip` stripped
  await pool.fetch(`${baseUrl}/te-check`, { headers: { te: 'trailers' } }).then((r) => r.json())
  await pool.fetch(`${baseUrl}/te-check`, { headers: { te: 'gzip' } }).then((r) => r.json())
  assert.deepEqual(receivedTeValues, ['trailers', undefined])

  // 2a) Server sends RST_STREAM mid-body -> res.text() MUST reject with ECONNRESET (never return '{"half": ')
  const truncRstRes = await pool.fetch(`${baseUrl}/truncate-json-rst`)
  let truncRstErr: any = null
  try {
    await truncRstRes.text()
  } catch (e) {
    truncRstErr = e
  }
  assert.ok(truncRstErr, 'Mid-body RST_STREAM must reject body consumption rather than silently returning truncated JSON')
  assert.equal(truncRstErr.code, 'ECONNRESET')
  assert.equal(isTransientSnapshotError(truncRstErr), true)

  // 2b) Proxy / upstream abruptly drops raw TCP socket mid-body (rstCode=0, aborted=false) -> MUST also reject with ECONNRESET!
  const truncTcpRes = await pool.fetch(`${baseUrl}/truncate-json-tcpdrop`)
  let truncTcpErr: any = null
  try {
    await truncTcpRes.text()
  } catch (e) {
    truncTcpErr = e
  }
  assert.ok(truncTcpErr, 'Mid-body raw TCP drop must reject body consumption with ECONNRESET')
  assert.equal(truncTcpErr.code, 'ECONNRESET')
  assert.equal(isTransientSnapshotError(truncTcpErr), true)

  // 3) Client session eviction (e.g. pingWatchdog / resetSessions) mid-SSE -> reader.read() MUST reject with ECONNRESET
  const sseRes = await pool.fetch(`${baseUrl}/truncate-sse-local-destroy`, {
    headers: { accept: 'text/event-stream' },
  })
  const reader = sseRes.body!.getReader()
  reader.closed.catch(() => {})
  const firstChunk = await reader.read()
  assert.equal(firstChunk.done, false)
  pool.resetSessions()
  await assert.rejects(reader.read(), /ECONNRESET/)

  // 4) resetSessions() during in-flight TLS handshake must block stale session registration
  holdHandshake = true
  const inFlightDial = pool.fetch(`${baseUrl}/te-check`).catch((e) => e)
  await new Promise((r) => setTimeout(r, 25))
  pool.resetSessions()
  holdHandshake = false
  ;(releaseHandshake as (() => void) | null)?.()
  await inFlightDial
  assert.equal(pool.activeOrigins, 0, 'Stale handshake completed/aborted after resetSessions must not populate sessions')

  // 5) NODE_USE_ENV_PROXY=1 + HTTPS_PROXY (respecting NO_PROXY) fallback check
  const prevUseEnv = process.env.NODE_USE_ENV_PROXY
  const prevHttpsProxy = process.env.HTTPS_PROXY
  const prevNoProxy = process.env.NO_PROXY
  let fallbackFetchCount = 0
  const savedFetch = globalThis.fetch
  globalThis.fetch = (async () => {
    fallbackFetchCount++
    return Response.json({ viaGlobalFetch: true })
  }) as any
  try {
    // Without NODE_USE_ENV_PROXY=1, residual macOS HTTPS_PROXY must NOT disable H2
    delete process.env.NODE_USE_ENV_PROXY
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7890'
    delete process.env.NO_PROXY
    const h2StillUsed = await pool.fetch(`${baseUrl}/te-check`).then((r) => r.json())
    assert.equal(fallbackFetchCount, 0)
    assert.deepEqual(h2StillUsed, { te: null })

    // With NODE_USE_ENV_PROXY=1 + HTTPS_PROXY, delegates to globalThis.fetch
    process.env.NODE_USE_ENV_PROXY = '1'
    const proxyUsed = await pool.fetch(`${baseUrl}/te-check`).then((r) => r.json())
    assert.equal(fallbackFetchCount, 1)
    assert.deepEqual(proxyUsed, { viaGlobalFetch: true })

    // When target matches NO_PROXY, stays on native H2!
    process.env.NO_PROXY = '127.0.0.1,localhost'
    const noProxyH2 = await pool.fetch(`${baseUrl}/te-check`).then((r) => r.json())
    assert.equal(fallbackFetchCount, 1)
    assert.deepEqual(noProxyH2, { te: null })
  } finally {
    globalThis.fetch = savedFetch
    if (prevUseEnv === undefined) delete process.env.NODE_USE_ENV_PROXY
    else process.env.NODE_USE_ENV_PROXY = prevUseEnv
    if (prevHttpsProxy === undefined) delete process.env.HTTPS_PROXY
    else process.env.HTTPS_PROXY = prevHttpsProxy
    if (prevNoProxy === undefined) delete process.env.NO_PROXY
    else process.env.NO_PROXY = prevNoProxy
  }
})
