import pkg from '../package.json' with { type: 'json' }
import assert from 'node:assert/strict'
import test from 'node:test'
import { panelRoute } from '../src/host/panel'
import { route } from '../src/shared/model'
import { api } from '../src/client/shared'

for (const desktop of [true, false]) {
  test((desktop ? '桌面应用转发' : '浏览器同源') + '可连接侧栏状态与行情', async (t) => {
    const host = '127.0.0.1:18412'
    const calls: string[] = []
    const handler = panelRoute(async (op, args) => {
      calls.push(op)
      return op === 'status'
        ? { connected: false, version: pkg.version }
        : { market: args.market, total: 543 }
    })
    assert.ok(handler.path.startsWith('/api/'))
    t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
      assert.equal(input, route)
      assert.equal(input, handler.path)
      const headers = new Headers(init.headers)
      headers.set('host', host)
      if (!desktop) headers.set('origin', 'http://' + host)
      return handler.fetch(new Request('http://dsh.internal' + input, { ...init, headers }))
    })
    assert.deepEqual(await api('status'), { connected: false, version: pkg.version })
    assert.deepEqual(await api('market_overview', { market: 'spot' }), { market: 'spot', total: 543 })
    assert.deepEqual(calls, ['status', 'market_overview'])
  })
}
test('DSH 入口暂不可用时指明原因，避免与币安账户混淆', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('not found', { status: 404 }))
  await assert.rejects(api('status'), /DSH 未加载币圈助手接口/)
})

test('旧后台的缺失版本不会进入新版交易面板', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ value: { connected: true } }))
  await assert.rejects(api('status'), /前后台版本不一致/)
})
