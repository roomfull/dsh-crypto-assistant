import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { sanitizeMessage, errorText } from '../src/host/credentials'
import { decode, NativeToolCatalog, type Tool } from '../src/host/catalog'
import { diagnostic } from '../src/host/diagnostic'
import { BinanceMcp } from '../src/host/mcp'
import { panelRoute } from '../src/host/panel'
import { Store, dataDir } from '../src/host/store'

const body =
  'MCP error -32603\r\nuid=9123456789 email=demo@example.org phone=13800000000 orderId=98765432101234567890\n' +
  '地址 0x' +
  'a'.repeat(2000) +
  '\nhttps://example.org/order?code=-1130&key=order#detail\n' +
  'Basic Margin, API key invalid\n{"code":-1130,"msg":"parameter \'pair\' is invalid."}\n  '

test('业务字段、token 字段、报表签名链接与纯文本结果保持完整，不误删正常输出', () => {
  assert.equal(sanitizeMessage(body), body)
  const signedUrl = 'https://s3.amazonaws.com/export.csv?X-Amz-Signature=KEEPME123&foo=1'
  assert.equal(sanitizeMessage(signedUrl), signedUrl)
  assert.ok(sanitizeMessage(signedUrl, [], true).includes('X-Amz-Signature=[已隐藏]&foo=1'))
  const data = {
    email: 'demo@private.invalid',
    phone: '1234567890',
    uid: 42,
    token: 'BTC',
    signatureStatus: 'invalid',
    url: signedUrl,
    body,
  }
  assert.deepEqual(decode({ structuredContent: { data } }), data)
  assert.deepEqual(decode({ content: [{ type: 'text', text: '纯文本研究摘要\n第二行' }] }), {
    text: '纯文本研究摘要\n第二行',
  })
  assert.deepEqual(decode({ content: [{ type: 'text', text: '   ' }] }), {})
  assert.throws(
    () => decode({ isError: true, content: [{ type: 'text', text: body }] }),
    (e) => diagnostic(e).rawError === body,
  )
  const d = diagnostic({ code: -32603, message: body })
  assert.equal(d.rawError, body)
  assert.equal(d.rpcCode, '-32603')
  assert.equal(d.businessCode, '-1130')
  assert.equal(
    diagnostic({ code: -32603, message: '{"code":-32603,"data":{"error":{"code":-1102}}}' }).businessCode,
    '-1102',
  )
})

test('日志脱敏只隐藏真实运行时凭据、认证头与落盘签名，幂等不破坏相邻参数', () => {
  const lines = [
    'X-MBX-APIKEY: SECRET1',
    'Authorization: Bearer SECRET2',
    'Authorization: Basic SECRET3',
    'Cookie: sid=SECRET4; session=SECRET5',
    'https://x.test/order?symbol=BTC&signature=SECRET6&code=-1130#order',
    'https://x.test/?X-Amz-Signature=SECRET7&foo=42',
    'https://localhost/callback?code=SECRET8&state=9',
    '-----BEGIN PRIVATE KEY-----\nSECRET9\n-----END PRIVATE KEY-----',
    'https://user:SECRET10@example.test/api',
    'known SECRET18 and SECRET%2B19',
  ]
  const s = sanitizeMessage(lines.join('\n'), ['SECRET18', 'SECRET+19'], true)
  assert.doesNotMatch(s, /SECRET/)
  assert.ok(s.includes('?symbol=BTC&signature=[已隐藏]&code=-1130#order'))
  assert.ok(s.includes('&foo=42'))
  assert.ok(s.includes('&state=9'))
  assert.equal(sanitizeMessage(s, ['SECRET18', 'SECRET+19'], true), s)
})

test('保留完整 MCP 多段结构化报错并隐藏已知运行时密钥', () => {
  const response = {
    isError: true,
    structuredContent: { code: -1102, msg: body, detail: 'TOKEN_A' },
    content: [
      { type: 'text', text: 'refresh=TOKEN_B' },
      { type: 'text', text: 'trace id 123' },
    ],
  }
  assert.throws(
    () => decode(response, ['TOKEN_A', 'TOKEN_B']),
    (e) => {
      const actual = JSON.parse(diagnostic(e, ['TOKEN_A', 'TOKEN_B']).rawError)
      assert.deepEqual(actual, {
        ...response,
        structuredContent: { ...response.structuredContent, detail: '[已隐藏]' },
        content: [{ type: 'text', text: 'refresh=[已隐藏]' }, response.content[1]],
      })
      return true
    },
  )
})

test('模拟 MCP 异常经插件面板与本地日志输出完整正文，运行时凭据不会落盘', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-diagnostic-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const db = new Store(':memory:')
  t.after(() => {
    db.close()
    if (previous) process.env.DSH_HOME = previous
    else delete process.env.DSH_HOME
    rmSync(home, { recursive: true, force: true })
  })
  const api = new BinanceMcp(
    { get: async () => null, save: async () => {}, erase: async () => {} },
    async () => {
      throw Error('offline')
    },
  )
  const name = 'margin.getAllCrossMarginPairs'
  const tools: Tool[] = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))
  Object.assign(api, {
    catalog: new NativeToolCatalog(tools.filter((x) => x.name === name)),
    account: 'A',
    grant: { until: Date.now() + 3600000, access_token: 'SECRET1', refresh_token: 'SECRET2' },
    conn: {
      callTool: async () => {
        throw Object.assign(Error(body + 'SECRET1'), {
          code: -32603,
          data: { detail: 'SECRET2', orderId: 42 },
        })
      },
    },
  })
  api.onFailure = (r) => db.failure(r)
  const route = panelRoute(async () => api.read(name))
  const res = await route.fetch(
    new Request('http://localhost/', {
      headers: { host: 'localhost', 'x-dsh-crypto': '1', 'content-type': 'application/json' },
      method: 'POST',
      body: '{"op":"read"}',
    }),
  )
  const { error } = (await res.json()) as { error: string }
  assert.equal(res.status, 400)
  assert.ok(error.includes(body), error.slice(0, 100))
  assert.doesNotMatch(error, /SECRET/)
  const path = join(dataDir(), 'mcp-errors.jsonl')
  const log = readFileSync(path, 'utf8')
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.doesNotMatch(log, /SECRET/)
  const row = JSON.parse(log)
  assert.equal(row.rpcCode, '-32603')
  assert.equal(row.businessCode, '-1130')
  assert.equal(
    row.rawError,
    body + '[已隐藏]\n' + JSON.stringify({ detail: '[已隐藏]', orderId: 42 }),
  )
  assert.ok(error.endsWith(row.rawError))
})
