import { readFileSync } from 'node:fs'
import type { Tool } from '../src/host/catalog'
import { NativeToolCatalog, decode, discoverTools } from '../src/host/catalog'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { request } from 'node:http'
import { BinanceMcp, callbackFor, clientIdentity, endpoint, parseOauthConfig } from '../src/host/mcp'
import type { Dict } from '../src/shared/model'
function raw(redirect: string, host: string, path?: string): Promise<number> {
  const target = new URL(redirect)
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port: target.port,
        path: path ?? target.pathname,
        method: 'GET',
        headers: { host },
      },
      (res) => {
        res.resume()
        resolve(res.statusCode || 0)
      },
    )
    req.on('error', reject)
    req.end()
  })
}
const order = {
  name: 'spot_place_order',
  inputSchema: {
    type: 'object',
    properties: { symbol: { type: 'string' }, quantity: { type: 'number' }, order_id: { type: 'integer' } },
    required: ['symbol', 'quantity'],
  },
}
const balance = {
  name: 'spot.getAccount',
  inputSchema: { type: 'object', properties: {} },
}
test('仅收原生名称，布尔与字符串双向兼容，超双精度长整数与18位小数原样保留，跳过单个损坏定义', () => {
  const c = new NativeToolCatalog([
    order,
    balance,
    { ...balance, name: 'tool_execute' },
    { name: '', inputSchema: {} } as any,
  ])
  assert.equal(c.get(order.name).internal, false)
  assert.throws(() => c.get('tool_execute'))
  assert.throws(() => c.get('spot.place'))
  const a = { symbol: 'BTCUSDT', quantity: '0.1' }
  assert.deepEqual(c.prepare(order.name, { ...a, order_id: '123' }), { ...a, quantity: 0.1, order_id: 123 })
  assert.throws(() => c.prepare(order.name, { quantity: '1' }), /不兼容/)
  assert.throws(() => c.prepare(order.name, { ...a, order_id: '12.34' }), /不兼容/)
  assert.equal(c.prepare(order.name, { ...a, orderId: 123 }).orderId, 123)
  assert.throws(
    () =>
      new NativeToolCatalog([
        { ...order, inputSchema: { ...order.inputSchema, additionalProperties: false } },
      ]).prepare(order.name, { ...a, orderId: 123 }),
    /不兼容/,
  )
  assert.equal(c.prepare(order.name, { ...a, order_id: '9999999999999999999' }).order_id, '9999999999999999999')
  assert.equal(
    c.prepare(order.name, { ...a, quantity: '0.123456789012345678' }).quantity,
    '0.123456789012345678',
  )
  const boolCatalog = new NativeToolCatalog([
    {
      name: 'demo.flags',
      inputSchema: {
        type: 'object',
        properties: {
          asString: { type: 'string', enum: ['true', 'false'] },
          asBool: { type: 'boolean' },
        },
      },
    },
  ])
  assert.deepEqual(boolCatalog.prepare('demo.flags', { asString: true, asBool: 'false' }), {
    asString: 'true',
    asBool: false,
  })
})
test('原生两层分页合并、内部工具隔离与循环游标保护', async () => {
  const tools = [balance, ...['tool_search', 'tool_execute'].map((name) => ({ ...balance, name }))]
  const listTools = async () => ({ tools })
  const page = await discoverTools({
    listTools,
    search: async ({ cursor }) => (cursor ? { tools: [order] } : { tools: [balance], nextCursor: 'next' }),
  })
  assert.equal(new NativeToolCatalog(page.tools).entries.size, 2)
  await assert.rejects(
    discoverTools({ listTools, search: async () => ({ tools: [], nextCursor: 'broken' }) }),
    /分页异常/,
  )
  assert.equal(
    new NativeToolCatalog([
      { ...balance, name: 'futures_usds.startUserDataStream' },
      { ...balance, name: 'margin.createSpecialKey' },
    ]).get('futures_usds.startUserDataStream').internal,
    true,
  )
  assert.equal(
    new NativeToolCatalog([{ ...balance, name: 'margin.createSpecialKey' }]).get('margin.createSpecialKey')
      .internal,
    false,
  )
  assert.equal(new NativeToolCatalog([balance, { ...balance, description: 'changed' }]).entries.size, 1)
})
test('错误响应不会当作成交，纯文本正常返回且不误删业务字段', () => {
  assert.throws(() => decode({ isError: true }), /错误/)
  assert.throws(() => decode({ structuredContent: { code: -1003 } }), /未确认/)
  assert.deepEqual(decode({ content: [{ type: 'text', text: 'ok' }] }), { text: 'ok' })
  assert.deepEqual(
    decode({ structuredContent: { data: [{ symbol: 'ETHUSDT', email: 'demo', apiKey: 'demo' }] } }),
    [{ symbol: 'ETHUSDT', email: 'demo', apiKey: 'demo' }],
  )
})
test('借用 Codex CLI 的客户端身份，回调固定为本机随机端口的 /callback', () => {
  assert.equal(clientIdentity.id, 'https://chatgpt.com/oauth/codex/client.json')
  assert.equal(clientIdentity.host, '127.0.0.1')
  assert.equal(clientIdentity.port, 0)
  assert.equal(clientIdentity.path, '/callback')
  assert.equal(callbackFor(41234), 'http://127.0.0.1:41234/callback')
})
test('复制与打开复用一次登录，取消后更换 PKCE，验证只读查询和断开', async (t) => {
  const issuer = 'https://agent.binance.com'
  const meta = issuer + '/.well-known/oauth-protected-resource/gateway-mcp'
  const auth = 'https://accounts.binance.com/agentic-oauth/authorize'
  const token = 'https://accounts.binance.com/oauth-agentic/token'
  const memory = new Map<string, any>()
  const vault = {
    get: async (k: string) => memory.get(k),
    save: async (k: string, v: any) => {
      memory.set(k, v)
    },
    erase: async (k: string) => {
      memory.delete(k)
    },
  }
  let metadataSupported = false
  let link = '',
    calls = 0,
    pages = 0
  const mock: typeof fetch = async (url, opts = {}) => {
    const u = String(url)
    const json = (data: Dict) => Response.json(data)
    if (u === meta) return json({ resource: endpoint, authorization_servers: [issuer] })
    if (u === issuer + '/.well-known/oauth-authorization-server')
      return json({
        issuer,
        authorization_endpoint: auth,
        token_endpoint: token,
        code_challenge_methods_supported: ['S256'],
        client_id_metadata_document_supported: metadataSupported,
      })
    if (u === token) {
      const body = new URLSearchParams(String(opts.body))
      assert.equal(body.get('client_id'), clientIdentity.id)
      assert.equal(body.get('redirect_uri'), new URL(link).searchParams.get('redirect_uri'))
      assert.equal(
        createHash('sha256').update(body.get('code_verifier')!).digest('base64url'),
        new URL(link).searchParams.get('code_challenge'),
      )
      return json({ access_token: 'test-only', expires_in: 1800 })
    }
    assert.equal(u, endpoint)
    const header = new Headers(opts.headers).get('authorization')
    if (!header)
      return new Response(null, {
        status: 401,
        headers: { 'www-authenticate': 'Bearer resource_metadata="' + meta + '"' },
      })
    assert.equal(header, 'Bearer test-only')
    if (opts.method !== 'POST') return new Response(null, { status: 405 })
    const { id, method, params } = JSON.parse(String(opts.body))
    const ok = (result: Dict) => json({ jsonrpc: '2.0', id, result })
    switch (method) {
      case 'initialize':
        return ok({
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'fake', version: '1.0' },
        })
      case 'notifications/initialized':
        return new Response(null, { status: 202 })
      case 'tools/list':
        pages++
        return ok(params.cursor ? { tools: [order] } : { tools: [balance], nextCursor: 'two' })
      case 'tools/call':
        calls++
        assert.equal(params.name, balance.name)
        return ok({
          content: [{ type: 'text', text: JSON.stringify({ balances: [{ asset: 'USDT', free: '10' }] }) }],
        })
      default:
        throw Error(method)
    }
  }
  const clips: string[] = []
  const client = new BinanceMcp(
    vault,
    mock,
    (u) => {
      link = u
    },
    (u) => {
      clips.push(u)
    },
  )
  t.after(() => client.stop())
  memory.set('oauth', 'existing')
  const result = await client.login('copy')
  assert.equal(link, '')
  assert.equal(result.pending, true)
  assert.ok((result.loginUntil || 0) > Date.now())
  assert.doesNotMatch(
    JSON.stringify(result),
    /client_id|clientId|github\.io|authorize\?|code_challenge|state=/i,
  )
  const first = new URL(clips[0])
  assert.equal(first.searchParams.get('client_id'), clientIdentity.id)
  assert.equal(first.searchParams.has('code_verifier'), false)
  const redirect = first.searchParams.get('redirect_uri')!
  assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/)
  assert.equal(new URL(redirect).pathname, '/callback')
  assert.equal((await client.login('copy')).loginUntil, result.loginUntil)
  await client.login()
  assert.deepEqual(clips, [link, link])
  await assert.rejects(client.connect(), /取消当前登录/)
  client.cancelLogin()
  assert.equal(client.state().pending, false)
  assert.equal(client.state().loginUntil, undefined)
  assert.equal(memory.get('oauth'), 'existing')
  await client.login()
  await client.login('copy')
  assert.equal(clips[2], link)
  const target = new URL(link)
  assert.equal(target.origin + target.pathname, auth)
  assert.equal(target.searchParams.get('client_id'), clientIdentity.id)
  const liveRedirect = target.searchParams.get('redirect_uri')!
  assert.match(liveRedirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/)
  assert.equal(new URL(liveRedirect).pathname, '/callback')
  assert.equal(target.searchParams.get('resource'), endpoint)
  assert.notEqual(first.searchParams.get('state'), target.searchParams.get('state'))
  assert.notEqual(first.searchParams.get('code_challenge'), target.searchParams.get('code_challenge'))
  assert.equal(target.searchParams.get('code_challenge_method'), 'S256')
  const port = new URL(liveRedirect).port
  assert.equal(await raw(liveRedirect, `localhost:${port}`), 400)
  assert.equal(await raw(liveRedirect, `127.0.0.1:${port}`, '/callback/'), 400)
  assert.equal(await raw(liveRedirect, `127.0.0.1:${port}`, '/dsh-binance/callback'), 400)
  assert.equal(await raw(liveRedirect, `127.0.0.1:${port}`, '/callback?state=wrong'), 400)
  assert.equal(client.state().pending, true)
  const cb = new URL(liveRedirect)
  cb.searchParams.set('code', 'mock')
  cb.searchParams.set('state', first.searchParams.get('state')!)
  const stale = await fetch(cb)
  assert.equal(stale.status, 400)
  await stale.text()
  assert.equal(client.state().pending, true)
  cb.searchParams.set('state', target.searchParams.get('state')!)
  const res = await fetch(cb)
  assert.equal(res.status, 200)
  await res.text()
  await client.connect()
  await assert.rejects(client.login('copy'), /已连接/)
  assert.equal(pages, 2)
  assert.equal(client.catalog.entries.size, 2)
  assert.ok(client.state().connected)
  assert.equal((await client.read(balance.name, {})).balances[0].free, '10')
  await assert.rejects(
    client.invoke(order.name, { symbol: 'BTCUSDT', quantity: '0.1' }, { account: 'other-account' }),
    /授权或连接变更/,
  )
  assert.equal(calls, 1)
  assert.ok(!JSON.stringify(client.state()).includes('test-only'))
  client.stop()
  await client.connect()
  assert.ok(client.state().connected)
  assert.equal(pages, 4)
  await client.disconnect()
  assert.equal(memory.size, 0)
  assert.equal(client.state().connected, false)
})

test('币安返回 3346001 时明确说明 Agent 不受支持，不保存授权或泄漏地址', async (t) => {
  const issuer = 'https://agent.binance.com'
  const resource = issuer + '/.well-known/oauth-protected-resource/gateway-mcp'
  const token = 'https://accounts.binance.com/token'
  let tokenCalls = 0
  const mock: typeof fetch = async (url) => {
    if (url === endpoint)
      return new Response(null, {
        status: 401,
        headers: { 'www-authenticate': 'Bearer resource_metadata="' + resource + '"' },
      })
    if (url === resource) return Response.json({ resource: endpoint, authorization_servers: [issuer] })
    if (url === token) {
      tokenCalls++
      return Response.json({ code: 3346001, msg: 'uid=42000 access_token=HIDDEN' }, { status: 400 })
    }
    return Response.json({
      issuer,
      authorization_endpoint: 'https://accounts.binance.com/agentic-oauth/authorize',
      token_endpoint: token,
      code_challenge_methods_supported: ['S256'],
      client_id_metadata_document_supported: true,
    })
  }
  let copied = '',
    saves = 0
  const client = new BinanceMcp(
    {
      get: async () => undefined,
      erase: async () => {},
      save: async () => {
        saves++
      },
    },
    mock,
    () => {
      throw Error('浏览器未打开')
    },
    (u) => {
      copied = u
    },
  )
  t.after(() => client.stop())
  for (const query of ['error=3346001-abcdef12', 'code=mock']) {
    await assert.rejects(client.login(), /浏览器未打开/)
    await client.login('copy')
    const session = new URL(copied)
    const state = session.searchParams.get('state')!
    const res = await fetch(session.searchParams.get('redirect_uri')! + '?' + query + '&state=' + state)
    assert.equal(res.status, 400)
    const reply = await res.text()
    assert.match(reply, /不支持.*3346001/)
    if (query === 'code=mock') {
      assert.ok(reply.endsWith('{"code":3346001,"msg":"uid=42000 access_token=[已隐藏]"}'))
      assert.doesNotMatch(client.state().message, /HIDDEN/)
    }
    assert.equal(client.state().pending, false)
    assert.equal(client.state().loginUntil, undefined)
    assert.ok(!JSON.stringify(client.state()).includes(state))
    assert.equal(client.state().connected, false)
  }
  assert.equal(saves, 0)
  assert.equal(tokenCalls, 1)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await client.login('copy')
  const oldLink = copied
  t.mock.timers.tick(300_000)
  assert.equal(client.state().pending, false)
  assert.equal(client.state().loginUntil, undefined)
  assert.match(client.state().message, /过期/)
  await client.login('copy')
  assert.notEqual(oldLink, copied)
  client.cancelLogin()
})
test('旧客户端身份留下的授权要求重新登录，不静默沿用', async () => {
  const memory = new Map<string, any>([
    [
      'oauth',
      {
        access_token: 'old',
        client_id: 'https://roomfull.github.io/dsh-binance-oauth/client-metadata.json',
        until: Date.now() + 3600_000,
        account: 'old-account',
      },
    ],
  ])
  let fetched = 0
  const broken: typeof fetch = async () => {
    fetched++
    throw Error('不应访问网络')
  }
  const client = new BinanceMcp(
    {
      get: async (k) => memory.get(k),
      save: async (k, v) => {
        memory.set(k, v)
      },
      erase: async (k) => {
        memory.delete(k)
      },
    },
    broken,
  )
  await assert.rejects(client.connect(), /身份已变更/)
  assert.equal(fetched, 0)
  assert.equal(memory.has('oauth'), true)
  assert.match(client.state().message, /身份已变更/)
  assert.equal(client.state().connected, false)
  client.stop()
})
test('原生网关端到端分页，新工具逐次确认，刷新失败继续使用原目录', async (t) => {
  const fixture: Tool[] = JSON.parse(readFileSync(new URL('./native-tools.json', import.meta.url), 'utf8'))
  const account = 'sample',
    unknown = { name: 'spot.newFeature', inputSchema: { type: 'object', properties: {} } }
  const spot = fixture.find((t) => t.name === 'spot.tickerPrice')!
  const calls: Dict[] = []
  let failed = false
  const mock: typeof fetch = async (_url, options = {}) => {
    if (options.method !== 'POST') return new Response(null, { status: 405 })
    const { id, method, params } = JSON.parse(String(options.body))
    const reply = (result: Dict) => Response.json({ jsonrpc: '2.0', id, result })
    if (method === 'initialize')
      return reply({
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'mock', version: '1' },
      })
    if (method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (method === 'tools/list')
      return reply({
        tools: [
          { ...spot, description: 'short' },
          ...['tool_search', 'tool_execute'].map((name) => ({ ...balance, name })),
        ],
      })
    assert.equal(method, 'tools/call')
    if (params.name === 'tool_search') {
      const r = params.arguments.cursor ? { tools: [unknown] } : { tools: [spot], nextCursor: 'next' }
      return reply({ content: [{ type: 'text', text: JSON.stringify(failed ? {} : r) }] })
    }
    calls.push(params)
    return reply({ content: [{ type: 'text', text: '{"symbol":"BTCUSDC","price":"48000"}' }] })
  }
  const c = new BinanceMcp(
    {
      get: async () => ({
        account,
        access_token: 'fixture',
        until: Date.now() + 3600000,
        client_id: clientIdentity.id,
      }),
      erase: async () => {},
      save: async () => {},
    },
    mock,
  )
  t.after(() => c.stop())
  await c.connect()
  assert.equal(c.catalog.entries.size, 2)
  assert.equal((await c.read(spot.name, { symbol: 'BTCUSDC' })).price, '48000')
  assert.deepEqual(calls, [
    { name: 'tool_execute', arguments: { toolName: 'spot.tickerPrice', arguments: { symbol: 'BTCUSDC' } } },
  ])
  c.stop()
  await c.connect()
  assert.equal(c.catalog.get(unknown.name).internal, false)
  assert.equal(c.catalog.get(unknown.name).readOnly, false)
  await assert.rejects(c.read(unknown.name, {}), /非只读/)
  failed = true
  await assert.rejects(c.refresh())
  assert.ok(c.writable)
  await c.invoke(unknown.name, {}, { account })
  assert.equal(calls.length, 2)
})
test('服务端验证等待本人选择，验证过期或被拒绝不会重放', async (t) => {
  const c = new BinanceMcp({ get: async () => null, erase: async () => {}, save: async () => {} })
  t.after(() => c.stop())
  const wait = (c as any).ask({
    message: '额外验证',
    requestedSchema: { type: 'object', properties: { size: { type: 'integer' } }, required: ['size'] },
  })
  const id = c.interaction!.id
  assert.throws(() => c.answer({ id, action: 'accept', content: {} }))
  c.answer({ id, action: 'accept', content: { size: '2' } })
  assert.deepEqual(await wait, { action: 'accept', content: { size: 2 } })
  assert.throws(() => c.answer({ id, action: 'accept', content: { size: 2 } }))
  const decline = (c as any).ask({
    message: '打开验证页面',
    mode: 'url',
    url: 'https://accounts.binance.com/',
  })
  c.answer({ id: c.interaction!.id, action: 'decline' })
  assert.deepEqual(await decline, { action: 'decline' })
  const signal = new AbortController()
  const warning = (c as any).ask(
    { message: '请勿输入密码', requestedSchema: { type: 'object' } },
    signal.signal,
  )
  assert.ok(c.interaction)
  signal.abort()
  assert.deepEqual(await warning, { action: 'cancel' })
})

function renewalFixture(t: import('node:test').TestContext) {
  const now = Date.now()
  let clock = now
  t.mock.method(Date, 'now', () => clock)
  const grant = {
    account: 'sample',
    client_id: clientIdentity.id,
    access_token: 'fixture',
    refresh_token: 'rotation',
    until: now + 600_000,
  }
  const db = new Map<string, Dict>([['oauth', grant]])
  const events: string[] = []
  const issuer = 'https://agent.binance.com',
    meta = issuer + '/.well-known/resource'
  const list = JSON.parse(readFileSync(new URL('./native-tools.json', import.meta.url), 'utf8'))
  const hooks: { fail?: boolean; hold?: Promise<void>; holdWrite?: Promise<void> } = {}
  const mock: typeof fetch = async (url, opts = {}) => {
    const u = String(url)
    if (u === meta) return Response.json({ resource: endpoint, authorization_servers: [issuer] })
    if (u === issuer + '/.well-known/oauth-authorization-server')
      return Response.json({
        issuer,
        authorization_endpoint: 'https://accounts.binance.com/authorize',
        token_endpoint: 'https://accounts.binance.com/token',
        code_challenge_methods_supported: ['S256'],
        grant_types_supported: ['refresh_token'],
      })
    if (u === 'https://accounts.binance.com/token') {
      events.push('renew')
      await hooks.hold
      if (hooks.fail) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      return Response.json({ access_token: 'next-fixture', refresh_token: 'rotated', expires_in: 3600 })
    }
    if (!new Headers(opts.headers).has('authorization'))
      return new Response(null, {
        status: 401,
        headers: { 'www-authenticate': 'Bearer resource_metadata="' + meta + '"' },
      })
    if (opts.method !== 'POST') return new Response(null, { status: 405 })
    const { id, method, params } = JSON.parse(String(opts.body))
    const reply = (result: Dict) => Response.json({ jsonrpc: '2.0', id, result })
    if (method === 'initialize')
      return reply({
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'offline', version: '1' },
      })
    if (method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (method === 'tools/list') return reply({ tools: list })
    events.push(params.name)
    if (params.name.endsWith('cancelOrder')) await hooks.holdWrite
    return reply({ content: [{ type: 'text', text: '{"status":"CANCELED"}' }] })
  }
  const client = new BinanceMcp(
    {
      get: async (k) => db.get(k),
      save: async (k, v) => {
        db.set(k, v as Dict)
      },
      erase: async (k) => {
        db.delete(k)
      },
    },
    mock,
  )
  t.after(() => client.stop())
  const binding = (_name: string) => ({ account: grant.account })
  return {
    client,
    db,
    hooks,
    events,
    binding,
    advance: (n: number) => {
      clock += n
    },
  }
}
test('授权进入提前失效窗口时并发续期一次，正常切换不会丢失在途撤单', async (t) => {
  const { client, db, hooks, events, binding, advance } = renewalFixture(t)
  await client.connect()
  let release!: () => void
  hooks.holdWrite = new Promise((r) => (release = r))
  const name = 'futures_usds.cancelOrder'
  const sent = client.invoke(name, { symbol: 'BTCUSDT', origClientOrderId: 'sample' }, binding(name))
  await new Promise((r) => setImmediate(r))
  advance(570_000)
  assert.equal(client.ready, true)
  assert.equal(client.writable, true)
  await Promise.all([
    client.read('spot.tickerPrice', { symbol: 'BTCUSDC' }),
    client.ensureAuthorization(),
    client.ensureAuthorization(8000),
  ])
  release()
  assert.equal((await sent).status, 'CANCELED')
  assert.equal(db.get('oauth')?.refresh_token, 'rotated')
  assert.equal(client.state().connected, true)
  assert.equal(events.filter((x) => x === 'renew').length, 1)
  assert.equal(events.filter((x) => x === name).length, 1)
  await assert.rejects(client.ensureAuthorization(3600_000), /不足/)
})
test('提前续期失败时普通提交仍可用，子单收尾仍绑定原授权', async (t) => {
  const { client, hooks, events, binding, advance } = renewalFixture(t)
  await client.connect()
  hooks.fail = true
  advance(571_000)
  await assert.rejects(client.ensureAuthorization(8000), /授权/)
  await client.ensureAuthorization()
  assert.ok(client.writable)
  assert.match(client.state().message, /续期失败/)
  const args = { symbol: 'BTCUSDT', origClientOrderId: 'child' },
    name = 'futures_usds.cancelOrder'
  await assert.rejects(client.cleanup(name, args, { ...binding(name), account: 'different' }))
  await assert.rejects(client.cleanup('futures_usds.newOrder', args, binding('futures_usds.newOrder')))
  for (const key of [name, 'futures_usds.queryOrder']) await client.cleanup(key, args, binding(key))
  advance(30000)
  await assert.rejects(client.cleanup(name, args, binding(name)))
  assert.deepEqual(
    events.filter((x) => x !== 'renew'),
    [name, 'futures_usds.queryOrder'],
  )
})
test('续期中断开不会复活账户或重新保存授权', async (t) => {
  const { client, db, hooks, events } = renewalFixture(t)
  await client.connect()
  let release!: () => void
  hooks.hold = new Promise((r) => (release = r))
  const result = client.ensureAuthorization(600_000)
  await new Promise((r) => setImmediate(r))
  assert.ok(events.includes('renew'))
  await client.disconnect()
  release()
  await assert.rejects(result)
  assert.equal(client.account, '')
  assert.equal(db.size, 0)
  assert.ok(!client.ready)
})
test('后台定时器在授权到期前续期，无需调用查询或刷新目录', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { client, advance, events, db } = renewalFixture(t)
  await client.connect()
  advance(480000)
  t.mock.timers.tick(480000)
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(events, ['renew'])
  assert.equal(db.get('oauth')?.refresh_token, 'rotated')
  assert.ok(client.canCover(3500000))
})
test('无续期条件时拒绝长任务，剩余有效授权仍可用于只读查询', async (t) => {
  const { client, events, db } = renewalFixture(t)
  delete db.get('oauth')!.refresh_token
  await client.connect()
  await assert.rejects(client.ensureAuthorization(600000), /不足/)
  assert.ok(client.ready)
  assert.ok((await client.search({ query: 'spot.tickerPrice' })).tools.length)
  assert.equal(events.length, 0)
  assert.doesNotMatch(client.state().message, /续期失败/)
})
test('网关续期后再次核验市价提交截止时间，过期请求不会发送', async (t) => {
  const { client, advance, events, binding, hooks } = renewalFixture(t)
  await client.connect()
  advance(600001)
  const name = 'futures_usds.newOrder'
  let release!: () => void
  hooks.hold = new Promise((r) => (release = r))
  const result = client.invoke(
    name,
    { symbol: 'BTCUSDT', type: 'MARKET', side: 'SELL', quantity: 1, reduceOnly: 'true' },
    { ...binding(name), submitBy: Date.now() + 15000 },
  )
  await new Promise((r) => setImmediate(r))
  advance(15001)
  release()
  await assert.rejects(result, /已超过提交时限/)
  assert.deepEqual(events, ['renew'])
})

test('设置页可自定义 OAuth 客户端元数据与回环回调，活跃连接下禁止切换，清空后恢复默认测试配置', async (t) => {
  assert.equal(parseOauthConfig().id, clientIdentity.id)
  assert.equal(parseOauthConfig().custom, false)
  assert.throws(() => parseOauthConfig({ metadataUrl: 'http://insecure.example/client.json' }), /HTTPS/)
  assert.throws(() => parseOauthConfig({ callbackUrl: 'http://localhost:53782/callback' }), /127\.0\.0\.1/)
  assert.throws(() => parseOauthConfig({ callbackUrl: 'http://127.0.0.1:80/callback' }), /1024/)

  const issuer = 'https://agent.binance.com'
  const resourceMeta = issuer + '/.well-known/oauth-protected-resource/gateway-mcp'
  const auth = 'https://accounts.binance.com/agentic-oauth/authorize'
  const token = 'https://accounts.binance.com/oauth-agentic/token'
  const customId = 'https://example.com/dsh-crypto-assistant/client.json'
  let openedUrl = ''
  const mock: typeof fetch = async (url) => {
    const u = String(url)
    if (u === endpoint)
      return new Response(null, {
        status: 401,
        headers: { 'www-authenticate': 'Bearer resource_metadata="' + resourceMeta + '"' },
      })
    if (u === resourceMeta) return Response.json({ resource: endpoint, authorization_servers: [issuer] })
    if (u === issuer + '/.well-known/oauth-authorization-server')
      return Response.json({
        issuer,
        authorization_endpoint: auth,
        token_endpoint: token,
        code_challenge_methods_supported: ['S256'],
      })
    throw Error('unexpected ' + u)
  }
  const client = new BinanceMcp(
    { get: async () => undefined, save: async () => {}, erase: async () => {} },
    mock,
    async (u) => {
      openedUrl = u
    },
  )
  t.after(() => client.stop())
  const cfg = client.configureOauth({
    metadataUrl: customId,
    callbackUrl: 'http://127.0.0.1/custom/callback',
  })
  assert.deepEqual(cfg, {
    custom: true,
    metadataUrl: customId,
    callbackUrl: 'http://127.0.0.1/custom/callback',
  })
  await client.login('open')
  const parsed = new URL(openedUrl)
  assert.equal(parsed.searchParams.get('client_id'), customId)
  assert.match(parsed.searchParams.get('redirect_uri')!, /^http:\/\/127\.0\.0\.1:\d+\/custom\/callback$/)
  assert.throws(() => client.configureOauth({ metadataUrl: '' }), /取消登录/)
  client.cancelLogin()
  assert.deepEqual(client.configureOauth({ metadataUrl: '', callbackUrl: '' }), {
    custom: false,
    metadataUrl: '',
    callbackUrl: '',
  })
})
