import test from 'node:test'
import assert from 'node:assert/strict'
import { ResultPages, resultLimit } from '../src/host/results'

test('结果默认不限长，超长工具详情仍是完整 JSON', () => {
  const pages = new ResultPages()
  const value = { detail: { schema: '详'.repeat(25000) }, items: [1, 2, 3] }
  for (const limit of [0, 10_000_000])
    assert.deepEqual(JSON.parse(pages.format(value, limit, undefined, '')), value)
  for (const limit of [-1, 255, NaN, Infinity, 257.2, '300']) assert.throws(() => resultLimit(limit))
})
test('自定义分页整行优先，大字段和单行可逐页还原，保留工具的远端游标', () => {
  const pages = new ResultPages()
  const large = '你好💶"\n\\\n'.repeat(200)
  const value = {
    detail: { schema: large },
    nextCursor: 'remote',
    rows: [{ id: 0 }, ...Array.from({ length: 35 }, (_, id) => ({ id })), { large }, null, { id: 60 }],
  }
  const card = '482a8daf-e85d-4ba3-8c2a-414741d35c77'
  let text = pages.format(value, 256, 'session', 'a', card)
  const output: any = { rows: [] }
  let part = ''
  for (let i = 0; ; i++) {
    assert.ok(i < 1000)
    assert.ok(text.length <= 256)
    const page = JSON.parse(text)
    assert.equal(page.pendingCard, card)
    const [key, index] = page.path
    if (page.items) {
      assert.equal(page.offset, output[key].length)
      output[key].push(...page.items)
    } else if ('value' in page) output[key] = page.value
    else {
      part += page.jsonPart
      if (page.lastPart) {
        if (index === undefined) output[key] = JSON.parse(part)
        else output[key][index] = JSON.parse(part)
        part = ''
      }
    }
    if (!page.nextPage) break
    text = pages.read(page.nextPage, 'session', 'a')
  }
  assert.deepEqual(output, value)
  pages.clear()
})
test('续页跨会话且永不过期，隔离账户，清除后失效', (t) => {
  const pages = new ResultPages()
  const data = { ['值'.repeat(900)]: 5 }
  assert.ok(pages.format(data, 256, undefined, 'a'))
  const first = JSON.parse(pages.format(data, 256, 'session', 'a'))
  const read = () => pages.read(first.nextPage, 'session', 'a')
  assert.equal(pages.read(first.nextPage, 'other', 'a'), read())
  assert.throws(() => pages.read(first.nextPage, 'session', 'b'))
  let part = first.jsonPart,
    page = first
  while (page.nextPage) {
    page = JSON.parse(pages.read(page.nextPage, 'session', 'a'))
    part += page.jsonPart
  }
  assert.deepEqual(JSON.parse(part), data)
  const future = Date.now() + 300001
  t.mock.method(Date, 'now', () => future)
  assert.ok(read())
  const next = JSON.parse(pages.format(data, 256, 'session', 'a'))
  pages.clear()
  assert.throws(() => pages.read(next.nextPage, 'session', 'a'))
})
test('公开分页跨登录态可读，多重转义控制字符严格不超每页上限', () => {
  const pages = new ResultPages()
  const escaped = { text: '\b\f\n\r\t"\\\u0001\u001f'.repeat(160) }
  let text = pages.format(escaped, 256, 's1', '')
  let joined = ''
  for (let n = 0; ; n++) {
    assert.ok(n < 200 && text.length <= 256)
    const p = JSON.parse(text)
    assert.ok(p.jsonPart.length > 0)
    joined += p.jsonPart
    if (!p.nextPage) break
    text = pages.read(p.nextPage, n % 2 ? 's1' : 's2', n % 2 ? 'logged-in-account' : '')
  }
  assert.equal(JSON.parse(joined), escaped.text)
})
