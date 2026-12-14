import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, csv } from '../src/host/store'
import { ResultPages } from '../src/host/results'
import { decode, ExchangeError } from '../src/host/catalog'

test('按真实 UID 关联旧授权、隔离其他账户，未知归属只出现在全部记录，导出按相同条件', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  db.log('操作', 'spot', 'ETHUSDT', { account: 'unmapped' })
  db.log('操作', 'spot', 'BTCUSDT', { account: 'old' })
  db.log('操作', 'um', 'SOLUSDT', { account: 'other' })
  db.bindUID('old', 123)
  db.bindUID('new', '123')
  db.bindUID('other', '456')
  db.bindUID('unmapped', undefined)
  assert.equal(db.uid('unmapped'), undefined)
  assert.equal(db.ledgerAccount('new'), 'old')
  assert.equal(db.ledgerAccount('other'), 'other')
  const rows = db.recordPage({}, 'new').rows
  assert.deepEqual(
    rows.map((x) => x.uid),
    ['123'],
  )
  assert.doesNotMatch(csv(rows), /ETHUSDT|SOLUSDT/)
  assert.match(csv(db.records()), /ETHUSDT/)
  assert.equal(db.records().length, 3)
  const orders = [{ time: Date.now(), symbol: 'BTCUSDT', orderId: 1 }]
  for (const id of ['old', 'new', 'other']) db.saveHistory('订单', 'spot', orders, id)
  assert.equal(db.records({ kind: '订单' }).length, 2)
  assert.equal(db.records({ kind: '订单' }, -1, 'new').length, 1)
})
test('重启后跨聊天续页，同 UID 继续，清除只删除分页结果', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'binance-cache-')),
    file = join(dir, 'old.sqlite')
  let db = new Store(file)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  db.bindUID('first', 101)
  db.set('config', { abc: true })
  db.log('操作', 'um', 'BTCUSDT', { account: 'first' })
  db.saveHistory('订单', 'um', [{ symbol: 'BTCUSDT', time: Date.now(), orderId: 2 }], 'first')
  let pages = new ResultPages(db)
  const cursor = JSON.parse(pages.format({ data: 'abc'.repeat(5000) }, 512, 'session-a', 'first')).nextPage
  const size = pages.bytes()
  assert.ok(size > 15000)
  db.close()
  db = new Store(file)
  pages = new ResultPages(db)
  db.bindUID('second', 101)
  db.bindUID('foreign', 102)
  assert.equal(pages.bytes(), size)
  assert.throws(() => pages.read(cursor, 'session-a', 'foreign'), /当前账户/)
  assert.ok(JSON.parse(pages.read(cursor, 'session-b', 'second')).jsonPart)
  pages.clear()
  assert.equal(pages.bytes(), 0)
  assert.throws(() => pages.read(cursor, 'session-b', 'second'))
  assert.deepEqual(db.get('config', {}), { abc: true })
  assert.equal(db.records({}, -1, 'second').length, 2)
})
test('业务拒绝按实际错误返回，超时与网关故障保持结果未确认', () => {
  for (const [code, msg, definite] of [
    [-4003, 'Quantity less than zero', true],
    [-9999, 'order rejected', true],
    [-1007, 'execution status unknown', false],
    [503, 'Internal error', false],
  ]) {
    assert.throws(
      () => decode({ isError: true, structuredContent: { code, msg } }),
      (e) => e instanceof ExchangeError && e.definite === definite && e.message.includes(String(msg)),
    )
  }
})

import { BinanceMcp } from '../src/host/mcp'
import { NativeToolCatalog } from '../src/host/catalog'
import { readFileSync } from 'node:fs'
test('通过现货实际账户响应绑定 UID，授权尾号和上级标识不参与，普通操作可用到到期前', async (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const tools = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))
  const c = new BinanceMcp({ get: async () => null, save: async () => {}, erase: async () => {} })
  const catalog = new NativeToolCatalog(tools.filter((x: any) => x.name === 'spot.getAccount'))
  let payload: any = { parentUid: 999, balances: [] }
  Object.assign(c, {
    account: 'grant',
    catalog,
    grant: { until: Date.now() + 10000 },
    conn: { callTool: async () => ({ structuredContent: { data: payload } }) },
  })
  c.onAccountUID = (grant, id) => db.bindUID(grant, id)
  await c.read('spot.getAccount', {})
  assert.equal(db.uid('grant'), undefined)
  assert.ok(c.writable)
  assert.equal(c.canCover(20000), false)
  payload.uid = '888'
  await c.read('spot.getAccount', {})
  assert.equal(db.uid('grant'), '888')
})

test('现货市价买入无盘口时仍保留手填的计价金额', async () => {
  const { PositionSizer } = await import('../src/shared/orders')
  const x = PositionSizer.convert(
    { venue: 'spot', quoteMarket: true },
    { type: 'MARKET', side: 'BUY' },
    { unit: 'quote', value: '1.23' },
  )
  assert.deepEqual(x.params, { quoteOrderQty: '1.23' })
})
