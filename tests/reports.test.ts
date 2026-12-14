import assert from 'node:assert/strict'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { Store } from '../src/host/store'
import { NativeToolCatalog } from '../src/host/catalog'
import { reportDefs, ReportTrial, week } from './legacy/reports'
import { parseReport, fetchReport, type ReportKind } from './legacy/reportFile'
import tools from './catalog-2.1.json' with { type: 'json' }
import type { Dict } from '../src/shared/model'

const endTime = Date.UTC(2026, 9, 5),
  range = { startTime: endTime - week + 1, endTime }
const sample = (kind: ReportKind, market: string, empty = false) => {
  const s = market === 'cm' ? 'BTCUSD_PERP' : 'BTCUSDT'
  const [head, row] =
    kind === 'Order'
      ? [
          'Time(UTC),Symbol,Order ID,Quantity,Status',
          '2026-10-04 10:20:01,' + s + ',9223372036854775811,0.0001,CANCELED',
        ]
      : kind === 'Trade'
        ? [
            'Date(UTC),Symbol,Trade ID,Qty,Price',
            '2026-10-03 09:00:01,' + s + ',9223372036854775812,10,1020.12121',
          ]
        : [
            'Time,Symbol,Income Type,Income,TranId,Info',
            '2026-10-02 00:00:12,' + s + ',FUNDING_FEE,-0.00000012,3223,"a,b"',
          ]
  return strToU8('\ufeff' + head + '\r\n' + (empty ? '' : row + '\r\n'))
}
function fixture() {
  const db = new Store(':memory:'),
    log: Dict[] = [],
    results: Dict[] = []
  const catalog = new NativeToolCatalog(
    tools.filter((t) => reportDefs.some((d) => [d.request, d.link].includes(t.name))),
  )
  let clock = endTime
  const env = {
    now: () => clock,
    server: async () => endTime,
    wait: async (ms: number) => {
      clock += ms
    },
    publish: (v: unknown) => {
      results.push(v as Dict)
    },
    download: async (url: string) => {
      const d = reportDefs.find((d) => url.includes(d.caseId))!
      return Buffer.from(sample(d.kind, d.market))
    },
  }
  const api = {
    account: 'A',
    catalog,
    writable: true,
    read: async () => {
      throw Error('无通用读取')
    },
    invoke: async (name: string, args: Dict): Promise<Dict> => {
      catalog.prepare(name, args)
      log.push({ name, args, clock })
      return { downloadId: '888-' + reportDefs.find((d) => d.request === name)!.caseId }
    },
    reportLink: async (name: string, id: string): Promise<Dict> => {
      const def = reportDefs.find((d) => d.link === name)!
      catalog.prepare(name, { downloadId: id })
      return {
        downloadId: id,
        status: 'completed',
        url: 'https://www.binance.com/' + def.caseId + '?signature=private',
      }
    },
  }
  const create = () => new ReportTrial(api, db, () => false, env)
  return { api, env, db, log, results, create }
}
async function finish(batch: ReportTrial) {
  for (let i = 0; i < 1000 && batch.running; i++) await new Promise((r) => setImmediate(r))
  assert.equal(batch.message, '')
  assert.ok(!batch.running)
  return batch.view as Dict
}
for (const def of reportDefs)
  test('模拟报表 ' + def.caseId + ' → ' + def.linkId + ' ' + def.label, () => {
    const csv = sample(def.kind, def.market)
    const file = zipSync({ 'history.csv': csv })
    const a = parseReport(file, def.kind, def.market, range)
    assert.equal(a.rows, 1)
    assert.equal(a.valid, true)
    assert.equal(parseReport(sample(def.kind, def.market, true), def.kind, def.market, range).rows, 0)
    const src = new TextDecoder().decode(csv)
    const duplicate = strToU8(src + src.split('\n')[1])
    assert.equal(parseReport(duplicate, def.kind, def.market, range).duplicates, 1)
    assert.equal(parseReport(csv, def.kind, def.market, { ...range, startTime: endTime - 5 }).valid, false)
  })
test('六类申请一次、限速、处理中轮询、仅重新下载、脱敏及重启', async (t) => {
  const { db, api, create, log, results } = fixture()
  t.after(() => db.close())
  const calls = new Set<string>(),
    link = api.reportLink
  api.reportLink = async (name, id) => {
    if (!calls.has(name)) {
      calls.add(name)
      return { status: 'processing', downloadId: id, expirationTimestamp: -1, url: 'private' }
    }
    return link(name, id)
  }
  const trial = create()
  trial.start('A', 'run')
  assert.throws(() => trial.start('A', 'run'))
  const view = await finish(trial)
  assert.equal(log.length, 6)
  for (const [index, r] of log.entries()) {
    assert.deepEqual(r.args, range)
    if (index) assert.ok(r.clock - log[index - 1].clock >= 65000)
  }
  assert.ok(view.rows.every((r: Dict) => r.parsed.valid && r.checks === 2 && r.downloaded))
  assert.doesNotMatch(JSON.stringify(results), /888-|private|https:/)
  const restored = create()
  assert.throws(() => restored.start('A', 'run'))
  restored.start('A', 'fetch', 'CM-009')
  await finish(restored)
  restored.start('A', 'resume')
  await finish(restored)
  assert.equal(log.length, 6)
  api.account = 'B'
  assert.throws(() => restored.start('B', 'resume'))
  assert.equal(restored.view?.other, true)
})
test('按账户、窗口、市场和任务类型复用，过期才允许新申请', async (t) => {
  const { db, api, create, log } = fixture()
  t.after(() => db.close())
  const seed = (account: string, name: string, args: Dict, id: string) =>
    db.log(
      '操作',
      '',
      '',
      { account, name, args, result: { downloadId: id } },
      undefined,
      endTime - 2 * 86400000,
    )
  seed('B', reportDefs[1].request, range, 'foreign')
  seed('A', reportDefs[2].request, { ...range, endTime: endTime - 1 }, 'short')
  seed('A', reportDefs[0].request, range, 'valid')
  seed('A', reportDefs[4].request, range, 'expired')
  const old = api.reportLink
  api.reportLink = async (n, id) => (id === 'expired' ? { downloadId: id, isExpired: true } : old(n, id))
  const task = create()
  task.start('A', 'run')
  const v = await finish(task)
  assert.equal(v.used, 5)
  assert.equal(v.rows[0].reuse, true)
  assert.ok(log.every((r) => r.name !== reportDefs[0].request))
})
test('回执丢失禁止重发，重启只继续未执行项，查询无效文件不重申', async (t) => {
  const { db, api, create, log } = fixture()
  t.after(() => db.close())
  const invoke = api.invoke
  api.invoke = async (name, args) => {
    const result = await invoke(name, args)
    if (log.length === 1) throw Object.assign(Error('限流'), { code: 429 })
    return result
  }
  const a = create()
  a.start('A', 'run')
  await finish(a)
  assert.equal(log.length, 1)
  const b = create()
  b.start('A', 'resume')
  const v = await finish(b)
  assert.equal(log.length, 6)
  assert.match(v.rows[0].phase, /禁止重发/)
  api.reportLink = async (n, id) => ({ status: 'completed', downloadId: id, url: '' })
  b.start('A', 'fetch', 'UM-016')
  const state = await finish(b)
  assert.match(state.rows[1].note, /未提供文件/)
  assert.equal(log.length, 6)
})
test('不信任未知地址、跨域跳转、异常空包、错误文件或列变化', async () => {
  const signal = new AbortController().signal
  let calls = 0
  const redirect = async () => {
    calls++
    return new Response(null, { status: 302, headers: { location: 'https://notbinance.com/x' } })
  }
  await assert.rejects(fetchReport('https://www.binance.com/file', signal, redirect), /来源/)
  assert.equal(calls, 1)
  await assert.rejects(
    fetchReport(
      'https://www.binance.com/file',
      signal,
      async () => new Response('UID=42 signature=SECRET1\n' + 'x'.repeat(500) + ' end', { status: 403 }),
    ),
    (e) => String(e).endsWith('UID=42 signature=[已隐藏]\n' + 'x'.repeat(500) + ' end'),
  )
  await assert.rejects(fetchReport('http://binance.com/file', signal, redirect), /标准 HTTPS/)
  for (const text of ['', 'PKbad', '<html>login', 'a,b,c\n1,2,3'])
    assert.throws(() => parseReport(strToU8(text), 'Order', 'cm', range))
})
test('XLSX 共享字符串、内联文本及 Excel 日期数值', () => {
  const b = zipSync({
    'xl/sharedStrings.xml': strToU8('<sst><si><t>Time</t></si></sst>'),
    'xl/worksheets/sheet1.xml': strToU8(
      '<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="inlineStr"><is><t>Income</t></is></c><c><v>Type</v></c></row><row><c><v>' +
        (endTime / 86400000 + 25568) +
        '</v></c><c><v>-0.001</v></c><c><v>FEE</v></c></row></sheetData></worksheet>',
    ),
  })
  assert.equal(parseReport(b, 'Transaction', 'um', range).valid, true)
})

import { BinanceMcp } from '../src/host/mcp'
test('离线 MCP 传输层对六类签名链接保持完整，调用日志不泄露签名', async () => {
  const catalog = new NativeToolCatalog(
    tools.filter((t) => reportDefs.some((d) => d.link === t.name || d.request === t.name)),
  )
  const mcp = new BinanceMcp(
    { get: async () => null, save: async () => {}, erase: async () => {} },
    async () => {
      throw Error('离线禁止外部连接')
    },
  )
  const url = 'https://www.binance.com/demo?signature=fixture'
  let calls = 0
  Object.assign(mcp, {
    catalog,
    account: 'offline',
    grant: { until: Date.now() + 3600000 },
    conn: {
      callTool: async () => {
        calls++
        return { structuredContent: { data: { status: 'completed', url, downloadId: '123' } } }
      },
    },
  })
  for (const row of reportDefs) {
    const generic = await mcp.read(row.link, { downloadId: '123' })
    assert.equal(generic.url, url)
    assert.doesNotMatch(JSON.stringify([...mcp.recent]), /signature=fixture/)
  }
  assert.equal(calls, 6)
})
test('模拟网络响应通过真实下载器读取，未发送登录信息', async () => {
  const source = sample('Order', 'um')
  const payload = await fetchReport(
    'https://www.binance.com/file',
    new AbortController().signal,
    async (_url, init) => {
      assert.equal(init?.credentials, 'omit')
      assert.equal(init?.headers, undefined)
      return new Response(Buffer.from(source))
    },
  )
  assert.ok(parseReport(payload, 'Order', 'um', range).valid)
})
test('文件长期未就绪时暂停，已登记请求不会重复发送', async (t) => {
  const { db, create, api, log } = fixture()
  t.after(() => db.close())
  const original = api.reportLink
  api.reportLink = async (_name, id) => ({
    downloadId: id,
    status: 'processing',
    isExpired: 'null',
    expirationTimestamp: -1,
  })
  const trial = create()
  trial.start('A', 'run')
  const v = await finish(trial)
  assert.match(v.note, /暂停/)
  assert.equal(log.length, 6)
  assert.ok(v.rows.every((x: Dict) => x.checks > 1 && !x.downloaded))
  api.reportLink = original
  const next = create()
  next.start('A', 'resume')
  const result = await finish(next)
  assert.ok(result.rows.every((x: Dict) => x.done && x.parsed.valid))
  assert.equal(log.length, 6)
})
test('识别带签名的区域存储地址，拒绝无签名和来源不匹配，保留报错路径并隐藏签名', async () => {
  const payload = sample('Transaction', 'cm')
  const run = (url: string) =>
    fetchReport(url, new AbortController().signal, async () => new Response(Buffer.from(payload)))
  const query =
    '?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=test-only&X-Amz-Date=20261213T000000Z&X-Amz-Signature=' +
    '0'.repeat(64)
  const s3 = 'https://s3.ap-northeast-1.amazonaws.com/example-store/export.csv'
  for (const url of [
    s3,
    'https://example-store.s3-ap-northeast-1.amazonaws.com/export.csv',
    'https://example-store.s3.amazonaws.com/demo',
  ])
    assert.equal((await run(url + query)).length, payload.length)
  for (const url of [
    s3,
    'https://example.cloudfront.net/file',
    'https://binance.com.example.invalid/demo' + query,
    s3.replace('.com/', '.com.example.invalid/') + query,
  ]) {
    await assert.rejects(
      run(url),
      (e) =>
        /来源/.test(String(e)) &&
        String(e).includes(url.split('?')[0]) &&
        !String(e).includes('test-only') &&
        (!url.includes('?') || String(e).includes('X-Amz-Signature=[已隐藏]')),
    )
  }
})
test('只补下载模式跨重启复用已有编号，不触发剩余未申请的工具', async (t) => {
  const { db, api, env, create, log } = fixture()
  t.after(() => db.close())
  const download = env.download
  env.download = async () => {
    throw Error('模拟下载错误')
  }
  const original = api.invoke
  api.invoke = async (n, a) => {
    const r = await original(n, a)
    if (log.length === 2) throw Object.assign(Error('限流'), { code: 429 })
    return r
  }
  const trial = create()
  trial.start('A', 'run')
  await finish(trial)
  const retry = create()
  env.download = download
  retry.start('A', 'files')
  const v = await finish(retry)
  assert.equal(v.rows[0].parsed.valid, true)
  assert.equal(log.length, 2)
  assert.ok(!v.rows[2].tried)
  assert.throws(() => retry.start('A', 'files'))
})
test('补查失败不抹除既有阶段，补下载跳过五份已通过的文件', async (t) => {
  const { db, api, env, create, log, results } = fixture()
  t.after(() => db.close())
  const download = env.download
  env.download = async (url) => {
    if (url.includes('UM-015')) throw Error('模拟网络错误')
    return download(url)
  }
  const a = create()
  a.start('A', 'run')
  const first = await finish(a)
  assert.equal(first.rows.filter((x: Dict) => x.downloaded).length, 5)
  const link = api.reportLink
  api.reportLink = async () => {
    throw Error('模拟查询错误')
  }
  const b = create()
  b.start('A', 'files')
  const second = await finish(b)
  assert.equal(second.rows[0].phase, '查询未完成')
  assert.equal(second.rows[0].gotLink, true)
  assert.equal(second.rows[0].linkAt, first.rows[0].linkAt)
  assert.equal(second.rows[0].downloaded, undefined)
  assert.deepEqual(second.rows.slice(1), first.rows.slice(1))
  api.reportLink = link
  env.download = download
  b.start('A', 'files')
  const final = await finish(b)
  assert.equal(final.rows[0].checks, 3)
  assert.ok(final.rows.every((x: Dict) => x.parsed.valid && x.downloadedAt))
  assert.deepEqual(final.rows.slice(1), first.rows.slice(1))
  assert.equal(log.length, 6)
  assert.doesNotMatch(JSON.stringify(results), /888-|private|https:/)
})
test('半小时时区、带偏移的成交时间、非法日期与诊断脱敏', () => {
  const header = 'Date(UTC+05:30),Symbol,Order Id,Order Qty,Status\n'
  const check = (date: string) =>
    parseReport(strToU8(header + date + ',BTCUSDT,1,0.001,CANCELED'), 'Order', 'um', range)
  assert.ok(check('2026/10/5 5:30:00').valid)
  assert.equal(check('2026/10/5 5:30:01').outside, 1)
  assert.ok(check('2026-10-05T01:00:00.000000+01:00').valid)
  assert.equal(check('2026-09-31 12:12:12').invalid, 1)
  assert.equal(check('2026-10-05T00:00:00.001Z').outside, 1)
  assert.throws(
    () => parseReport(strToU8('Time,Symbol,privateColumn\n'), 'Order', 'um', range),
    (e) => /缺少数量/.test(String(e)) && !String(e).includes('privateColumn'),
  )
})
