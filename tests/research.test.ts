import test from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { zipSync, strToU8 } from 'fflate'
import { type Bar } from '../src/market/analysis'
import { structure, analyze, Engine, type Series } from '../src/research/engine'
import { example, builtins, modelConfig, strategyConfig, type Strategy } from '../src/research/rules'
import {
  History,
  archiveRows,
  initialSettings,
  source,
  keepSince,
  moveStore,
  step,
  day,
  floor,
} from '../src/research/history'
import { simulate, stats } from '../src/research/backtest'
import { Ledger, normalizeFill, reconstruct, type Fill } from '../src/research/ledger'
import { runWork, type Work } from '../src/research/tasks'
import { FillRecorder, fillWindow } from '../src/host/fillRecorder'
import { Research } from '../src/host/research'
import { Store } from '../src/host/store'
const start = Date.UTC(2025, 0)
function home(t: any) {
  const dir = mkdtempSync(join(tmpdir(), 'research-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function candle(
  i: number,
  close = 100,
  high = close + 0.25,
  low = close - 0.25,
  open = close,
  width = 900000,
): Bar {
  return {
    time: (start + i * width) / 1000,
    end: start + (i + 1) * width - 1,
    open,
    high,
    low,
    close,
    volume: 20,
    quote: 2000,
    buy: 1200,
  }
}
const series = (bars: Bar[]): Series => ({ bars, higher: bars, metrics: [], funding: [] })
test('结构只在右侧两根全部收盘后确认，收盘形成 BOS、反向 CHoCH 和订单块', () => {
  const bars = [1, 2, 5, 4, 3, 2, 3, 4, 6, 5, 4, 5, 6, 8, 7, 5, 3].map((x, i) =>
    candle(i, 100 + x, 100 + x + 0.2, 100 + x - 0.2, 100 + x + 0.1),
  )
  const a = structure(bars),
    partial = structure(bars, {}, bars[4].end)
  assert.equal(
    partial.events.some((e) => e.kind === 'H'),
    false,
  )
  assert.equal(a.events.find((e) => e.kind === 'H')!.origin, bars[2].time)
  assert.equal(a.events.find((e) => e.kind === 'H')!.confirmed, bars[4].end + 1)
  assert.equal(a.events.filter((e) => e.kind === 'bos').length, 1)
  assert.ok(a.events.some((e) => e.kind === 'choch' && e.direction === -1))
  assert.ok(a.zones.find((z) => z.kind === 'ob'))
  for (let n = 1; n < bars.length; n++) {
    const t = bars[n - 1].end + 1
    assert.deepEqual(
      structure(bars.slice(0, n)).events,
      a.events.filter((e) => e.confirmed <= t),
    )
  }
})
test('缺口按触及、回补和失效追踪。扫取不视为突破', () => {
  const bars = [
    candle(0),
    candle(1, 102),
    candle(2, 104),
    candle(3, 103),
    candle(4, 100),
    candle(5, 103, 105, 102),
  ]
  const a = structure(bars.slice(0, 3))
  assert.equal(a.zones[0].status, 'fresh')
  assert.equal(structure(bars.slice(0, 4)).zones[0].status, 'partial')
  assert.equal(structure(bars.slice(0, 5)).zones[0].status, 'invalid')
  const all = structure(bars)
  assert.ok(all.events.some((e) => e.kind === 'sweep' && e.direction === -1))
  assert.equal(
    all.events.some((e) => e.kind === 'bos'),
    false,
  )
  assert.equal(structure(bars, { gapBps: 9999 }).zones.length, 0)
})
test('评分按多空分解，缺少合约数据不伪造为零，禁止读取未收盘高周期', () => {
  const bars = Array.from({ length: 300 }, (_, i) => candle(i, 100 + i))
  const data = series(bars)
  const latest = bars.at(-1)!
  data.higher = [...bars, candle(300, 9000)]
  data.metrics = [
    { ts: latest.end - 599999, oi: 10, ratio: 1 },
    { ts: latest.end - 299999, oi: 11, ratio: 1.5 },
    { ts: latest.end + 1, oi: 999, ratio: 0.1 },
  ]
  data.funding = [{ ts: latest.end + 100, rate: 300 }]
  const a = analyze(data, builtins.composite, false)
  assert.equal(a.models.trend.long.score, 100)
  assert.equal(a.frame.values.oiValue, 11)
  assert.equal(a.frame.values.higherEnd, latest.end)
  assert.equal(a.models.capital.long.score, null)
  assert.equal(a.selected.short.score, null)
  const b = analyze(data, modelConfig({ weights: { ma: 3, macd: 1 } }), true)
  assert.equal(b.selected.long.parts[0].weight, 75)
  assert.ok(b.selected.long.score! > b.selected.short.score!)
  assert.equal(b.models.capital, undefined)
})
test('禁用模型脚本、重复分批参数以及超额退出比例', () => {
  assert.throws(() => modelConfig({ weights: { arbitrary: 1 } }))
  assert.throws(() =>
    strategyConfig({
      ...example,
      targets: [
        { r: 1, percent: 99 },
        { r: 2, percent: 10 },
      ],
    }),
  )
  assert.throws(() =>
    strategyConfig({
      ...example,
      adds: [
        { r: 1, percent: 5 },
        { r: 1, percent: 10 },
      ],
    }),
  )
  assert.throws(() => strategyConfig({ ...example, all: [], sequence: [] }))
})
const rule: Strategy = {
  ...example,
  all: [{ key: 'close', op: 'eq', value: 99 }],
  sequence: [],
  targets: [
    { r: 1, percent: 50 },
    { r: 2, percent: 50 },
  ],
  feeBps: 0,
  slippageBps: 0,
  trailPct: 0,
  breakEvenR: 0,
}
const bt = (bars: Bar[], r = rule) =>
  simulate(series(bars), r, start + 900000, start + bars.length * 900000, true)
test('权益曲线保留区间内最后一根，提前截止和正常末尾均不重复', () => {
  const bars = Array.from({ length: 1504 }, (_, i) => candle(i, i === 0 ? 99 : 100 + i / 1000))
  for (const count of [1502, 1503, 1504]) {
    const last = bars[count - 1]
    const a = simulate(series(bars), { ...rule, targets: [] }, start + 900000, last.end + 1, true)
    assert.deepEqual(a.curve.at(-1), { time: last.time * 1000, equity: a.summary.equity })
    assert.ok(a.curve.at(-2)!.time < a.curve.at(-1)!.time)
  }
})
test('评分按策略方向与 opposite 匹配，单根缺失评分仅跳过信号而不中断回测', (t) => {
  const step = Engine.prototype.step
  t.mock.method(Engine.prototype, 'step', function (this: Engine, b: Bar) {
    return { ...step.call(this, b), scores: { long: 70, short: null } }
  })
  const data = series([candle(0), candle(1)])
  const score = { key: 'score', op: 'gte' as const, value: 60 }
  const run = (v: Partial<Strategy>) =>
    simulate(data, { ...rule, all: [score], ...v }, start + 900000, start + 1800000, false)
  assert.equal(run({}).open?.side, 'long')
  assert.equal(run({ side: 'short', all: [{ ...score, opposite: true }] }).open?.side, 'short')
  assert.equal(run({ side: 'short' }).open, undefined)
  assert.equal(run({ side: 'both' }).open?.side, 'long')
})
test('资金费结算提前 2 毫秒仍覆盖日线和周线，保留真实时间且不引用未来或过期事件', (t) => {
  const h = new History(initialSettings(home(t)), [])
  t.after(() => h.close())
  const s = source({ market: 'um', symbol: 'BTCUSDT', kind: 'fundingRate' })
  for (const width of [day, 7 * day]) {
    const bar = candle(0, 100, 101, 99, 100, width)
    const end = bar.end + 1
    const ts = end - 8 * 3600000 - 2
    const f = { ts, rate: 0.0001 }
    h.write(s, [f])
    assert.deepEqual(h.gaps(s, ts, end), [])
    const values = (time: number) =>
      analyze(
        {
          ...series([bar]),
          funding: [
            { ...f, ts: time },
            { ts: end, rate: 10 },
          ],
        },
        builtins.capital,
        false,
      ).frame.values
    assert.equal(values(ts).funding, 0.01)
    assert.equal(values(ts).fundingTime, ts)
    assert.equal(values(ts - 60000).funding, null)
  }
})
test('下一根开仓、分批止盈、手续费与盈亏平统计', () => {
  const bars = [candle(0, 99), candle(1, 100), candle(2, 101), candle(3, 102)]
  const a = bt(bars)
  assert.equal(a.trades[0].start, bars[1].time * 1000)
  assert.equal(a.trades[0].legs.length, 3)
  assert.equal(a.summary.net, 15)
  assert.ok(bt(bars, { ...rule, feeBps: 5, slippageBps: 1 }).summary.net < 15)
  assert.equal(stats([{ net: 2 }, { net: 0 }, { net: -1 }, { net: 1 }]).winRate, 50)
  assert.equal(stats([]).winRate, null)
})
test('同根止盈止损冲突先查细周期，未解决按止损；移动止损下根生效', () => {
  const bars = [candle(0, 99), candle(1, 100, 103, 98)]
  const a = bt(bars)
  assert.equal(a.summary.net, -10)
  assert.equal(a.summary.ambiguous, 1)
  const small = Array.from({ length: 15 }, (_, i) =>
    candle(15 + i, 100, i === 2 ? 103 : 100, i === 9 ? 98 : 100, 100, 60000),
  )
  const b = simulate(
    series(bars),
    rule,
    start + 900000,
    start + 1800000,
    true,
    new Map([[start + 900000, small]]),
  )
  assert.equal(b.summary.net, 15)
  assert.equal(b.summary.ambiguous, 0)
  const c = bt([candle(0, 99), candle(1, 102, 103, 99.5, 100), candle(2, 101, 102, 101, 102)], {
    ...rule,
    trailPct: 1,
    targets: [],
  })
  assert.equal(c.trades[0].end, start + 1800000)
  assert.ok(c.summary.net > 0)
})
test('加仓、保本、未平仓和资金费分开计量', () => {
  const bars = [candle(0, 99), candle(1, 101, 101.5, 100, 100), candle(2, 100, 101, 99.5, 101)]
  const r = { ...rule, adds: [{ r: 0.5, percent: 50 }], breakEvenR: 1, targets: [] }
  const a = bt(bars, r)
  assert.equal(a.trades[0].legs[1].reason, '加仓')
  assert.equal(a.trades[0].legs[2].reason, '止损')
  assert.equal(a.summary.even, 1)
  const data = { ...series(bars), funding: [{ ts: start + 1800000, rate: 0.01, mark: 100 }] }
  const b = simulate(data, { ...rule, targets: [] }, start + 900000, start + 2700000, false)
  assert.equal(b.summary.funding, -10)
  assert.equal(b.summary.count, 0)
  assert.ok(b.open)
})
const spot = source({ market: 'spot', symbol: 'BTCUSDT', interval: '15m' })
test('归档校验、微秒与毫秒统一，去重、缺口修复、目录切换和清理隔离', (t) => {
  const dir = home(t),
    cfg = initialSettings(dir)
  const zip = zipSync({
    'a.csv': strToU8(
      [start * 1000, 100, 105, 95, 101, 4, (start + 900000) * 1000 - 1, 400, 8, 2, 200, 0].join(','),
    ),
  })
  const sha = createHash('sha256').update(zip).digest('hex')
  assert.throws(() => archiveRows(spot, zip, 'a'.repeat(64)))
  const rows = archiveRows(spot, zip, sha)
  assert.equal((rows[0] as Bar).end, start + 899999)
  const db = new History(cfg, [])
  db.write(spot, [...rows, ...rows, candle(2)])
  assert.deepEqual(db.gaps(spot, start, start + 2700000), [{ from: start + 900000, to: start + 1800000 }])
  db.write(spot, [candle(1)])
  assert.equal(db.inventory().rows[0].coverage, 100)
  db.close()
  const dest = join(dir, 'other')
  moveStore(cfg.dir, dest)
  const h = new History({ ...cfg, dir: dest }, [])
  assert.equal(h.read(spot, start, start + 2700000).length, 3)
  const ledger = new Ledger(dir)
  const v = ledger.save('model', '自定义', builtins.volume)
  ledger.saveReport('test', 'backtest', 'demo', { yes: true })
  h.purge(spot, Date.now())
  h.close()
  assert.equal(ledger.versions()[0].id, v.id)
  assert.equal(ledger.report('test')?.yes, true)
  ledger.close()
})
test('保存范围优先级、日周对齐及按需缓存', (t) => {
  const cfg = initialSettings(home(t))
  assert.equal(keepSince(spot, cfg, [], start), Date.UTC(2020, 0))
  const eth = { ...spot, symbol: 'SOLUSDT' }
  assert.equal(keepSince(eth, cfg, ['spot:SOLUSDT'], start), Date.UTC(2022, 0))
  assert.equal(keepSince(eth, cfg, [], start), start - 7 * day)
  cfg.policies = [{ match: { market: 'spot', interval: '15m' }, years: 1 }]
  assert.equal(keepSince(spot, cfg, [], start), Date.UTC(2024, 0))
  assert.equal(new Date(floor(start, '1w')).getUTCDay(), 1)
})
test('对话与侧栏共用同一份单币评分，周期取模型默认值并允许显式覆盖', async (t) => {
  const dir = home(t),
    cfg = initialSettings(dir)
  const db = new Ledger(dir)
  const config = { ...builtins.volume, interval: '1h', higher: '1d' }
  const model = db.save('model', '量价', config).id
  db.close()
  const h = new History(cfg, [])
  for (const interval of ['1h', '1d']) {
    const width = step(interval)
    h.write(
      { ...spot, interval },
      Array.from({ length: 480 }, (_, j) => candle(j - 480, 100, 101, 99, 100, width)),
    )
  }
  h.close()
  t.mock.method(globalThis, 'fetch', () => {
    throw Error('测试禁止外网')
  })
  const store = new Store(':memory:')
  const host = new Research(store, () => '', dir)
  t.after(async () => {
    await host.close()
    store.close()
  })
  const work = (op: string, v: any, id = 'read') =>
    runWork({ op, v, home: dir, id, cfg, watch: [], account: '' })
  t.mock.method(host, 'quick', work)
  const params = { market: 'spot', symbol: 'btcusdt', model, to: start }
  const last = (args: object = {}) => host.dispatch('market_score', { ...params, action: 'last', ...args })
  assert.equal((await work('score', params, 'first')).covered, 1)
  assert.equal((await last({ interval: '1h', higher: '1d', symbol: 'BTCUSDT' }))?.id, 'first')
  assert.equal((await last({ symbol: '  BtCuSdT ' }))?.id, 'first')
  assert.equal((await last())?.id, 'first')
  assert.equal(await last({ higher: '1h' }), null)
  assert.equal((await work('score', { ...params, higher: '1h' }, 'second')).covered, 1)
  assert.equal((await last({ higher: '1h' }))?.id, 'second')
  assert.equal((await last())?.id, 'first')
  assert.equal((await host.dispatch('research_job', { id: 'first' })).op, 'score')
  const stored = new Ledger(dir)
  const key = JSON.parse(String(stored.db.prepare('SELECT ref FROM reports WHERE id=?').get('first')!.ref))
  assert.deepEqual(key.slice(3, 7), ['BTCUSDT', '1h', '1d', model])
  key.splice(3, 3, 'bTcUsdt', '15m', '4h')
  stored.db.prepare('UPDATE reports SET ref=? WHERE id=?').run(JSON.stringify(key), 'first')
  stored.close()
  assert.equal((await last({ symbol: 'BTCUSDT', interval: '1h', higher: '1d' }))?.id, 'first')
  assert.equal(await last({ interval: '15m', higher: '4h' }), null)
  assert.equal(await last({ scope: 'watch', symbol: undefined }), null)
})
test('近期指标按窗口推进，缺点和空页只留下真实缺口，后续数据仍入库', async (t) => {
  const s = source({ market: 'um', symbol: 'BTCUSDT', kind: 'metrics' })
  const width = step('5m'),
    to = floor(Date.now(), '5m'),
    from = to - 1007 * width
  const requests: number[][] = []
  let repair = false
  const h = new History(initialSettings(home(t)), [], undefined, async (url) => {
    const u = new URL(String(url))
    const a = +u.searchParams.get('startTime')!,
      b = +u.searchParams.get('endTime')! + 1
    const oi = u.pathname.endsWith('openInterestHist')
    if (oi) requests.push([(a - from) / width, (b - from) / width])
    const rows = []
    for (let ts = a; ts < b; ts += width) {
      const i = (ts - from) / width
      if (!repair && ((i === 20 && !oi) || (i >= 500 && i < 1000))) continue
      rows.push(oi ? { timestamp: ts, sumOpenInterest: 10 } : { timestamp: ts, longShortRatio: 1 })
    }
    return Response.json(rows)
  })
  t.after(() => h.close())
  const gaps = await h.ensure(s, from, to)
  assert.deepEqual(requests, [
    [0, 500],
    [500, 1000],
    [1000, 1007],
  ])
  assert.deepEqual(gaps, [
    { from: from + 20 * width, to: from + 21 * width },
    { from: from + 500 * width, to: from + 1000 * width },
  ])
  assert.equal(h.read(s, to - 7 * width, to).length, 7)
  repair = true
  assert.deepEqual(await h.ensure(s, from, to), [])
  assert.deepEqual(requests.slice(3), [
    [20, 21],
    [500, 1000],
  ])
})
test('分页补齐后再次请求命中本地缓存', async (t) => {
  let called = 0
  const h = new History(initialSettings(home(t)), [], undefined, async (url) => {
    if (String(url).includes('.zip')) return new Response(null, { status: 404 })
    const u = new URL(String(url)),
      ts = +u.searchParams.get('startTime')!
    called++
    const a = Array.from({ length: Math.min(500, (start + 510 * 900000 - ts) / 900000) }, (_, i) => [
      ts + i * 900000,
      100,
      101,
      99,
      100,
      10,
      ts + (i + 1) * 900000 - 1,
      1000,
      8,
      5,
      500,
    ])
    return Response.json(a)
  })
  await h.ensure(spot, start, start + 510 * 900000)
  assert.equal(called, 2)
  assert.deepEqual(await h.ensure(spot, start, start + 510 * 900000), [])
  assert.equal(called, 2)
  h.close()
})
const fill = (id: number, side: 'BUY' | 'SELL', qty: number, realized = 0): Fill => ({
  id: String(id),
  orderId: '22',
  side,
  positionSide: 'BOTH',
  time: start + id * 1000,
  symbol: 'BTCUSDT',
  qty,
  price: 100,
  commission: 1,
  asset: 'USDT',
  realized,
})
test('只接受实际成交事件，排除委托受理、撤单、重复成交和跨授权记录', (t) => {
  const e = {
    e: 'ORDER_TRADE_UPDATE',
    o: { s: 'BTCUSDT', x: 'NEW', l: '0.5', L: 100, t: 1, i: 22, T: start, S: 'BUY' },
  }
  assert.equal(normalizeFill(e), undefined)
  e.o.x = 'CANCELED'
  assert.equal(normalizeFill(e), undefined)
  e.o.x = 'TRADE'
  assert.equal(normalizeFill(e)?.qty, 0.5)
  const db = new Ledger(home(t)),
    f = fill(1, 'BUY', 1)
  db.ingest('a', [f, f, fill(2, 'SELL', 1, 5)], [], { time: start + 3000, positions: [], from: start })
  assert.equal(db.pending('a').length, 2)
  assert.equal(db.pending('b').length, 0)
  const key = db.snapshotKey(f, [1])
  assert.equal(key, db.snapshotKey(fill(2, 'BUY', 1), [1]))
  assert.notEqual(key, db.snapshotKey(f, [2]))
  const version = db.save('strategy', 'demo', rule)
  const r = db.performance('a', {})
  assert.equal(r.trades[0].net, 3)
  assert.equal(r.unassigned, 1)
  assert.equal(r.summary.count, 1)
  assert.equal(r.summary.net, 3)
  assert.equal(r.attributedSummary.count, 0)
  assert.equal(r.versions[0].summary.count, 0)
  db.assign('a', r.trades[0].key, version.id)
  assert.equal(db.performance('a', {}).summary.net, 3)
  assert.equal(db.performance('a', {}).attributedSummary.count, 1)
  assert.equal(db.performance('a', {}).versions[0].summary.count, 1)
  db.assign('a', r.trades[0].key, '')
  assert.equal(db.performance('a', {}).summary.count, 1)
  assert.equal(db.performance('a', {}).attributedSummary.count, 0)
  assert.equal(db.performance('a', {}).versions[0].summary.count, 0)
  db.close()
})
test('实盘默认按 realizedPnl 直接汇总全部已平仓交易，传 version 时仅筛选对应策略', (t) => {
  const db = new Ledger(home(t))
  t.after(() => db.close())
  const a = db.save('strategy', 'A', rule).id,
    b = db.save('strategy', 'B', rule).id
  const rows = [5, -2, 500, 7].flatMap((pnl, i) => [
    fill(2 * i + 1, 'BUY', 1),
    fill(2 * i + 2, 'SELL', 1, pnl),
  ])
  rows[7].commission = null
  db.ingest('acct', rows, [], { from: start, time: start + 9000, positions: [] })
  const trades = db.performance('acct', {}).trades
  for (const [idx, version] of [
    [0, a],
    [2, b],
    [3, a],
  ] as const)
    db.assign('acct', trades[idx].key, version)
  const all = db.performance('acct', {})
  assert.deepEqual([all.total, all.unassigned, all.openCount], [4, 1, 0])
  assert.deepEqual([all.summary.count, all.summary.winRate, all.summary.net], [4, 75, 503])
  assert.equal(all.attributedSummary.count, 3)
  const byA = db.performance('acct', { version: a, offset: 1 })
  assert.deepEqual([byA.total, byA.trades.length, byA.unassigned, byA.openCount], [2, 1, 0, 0])
  assert.deepEqual([byA.summary.count, byA.summary.net, byA.summary.byQuote.USDT.net], [2, 9, 9])
  const byB = db.performance('acct', { version: b })
  assert.deepEqual([byB.total, byB.unassigned, byB.openCount, byB.summary.net], [1, 0, 0, -4])
  assert.equal(db.performance('acct', { version: 'absent' }).summary.count, 0)
})
test('反手按新旧仓拆分费用，资金费只归属拥有该仓位的交易', () => {
  const a = reconstruct(
    [
      fill(1, 'BUY', 1),
      fill(2, 'BUY', 1),
      fill(3, 'SELL', 1, 8),
      fill(4, 'SELL', 2, 4),
      fill(5, 'BUY', 1, -2),
    ],
    [{ symbol: 'BTCUSDT', time: start + 3500, id: 'a', asset: 'USDT', income: -1 }],
    { from: start, time: start + 6000, positions: [] },
  )
  assert.equal(a.length, 2)
  assert.equal(a[0].net, 7.5)
  assert.equal(a[1].net, -3.5)
  assert.equal(a[0].fees + a[1].fees, 5)
  assert.deepEqual(a[1].issues, [])
})
test('缺少期初锚点但含 realizedPnl 的平仓直接计入统计，BNB 等抵扣手续费单独汇总不剔除交易', () => {
  const r = reconstruct([{ ...fill(1, 'SELL', 2, 8), asset: 'BNB' }], [], {
    from: start,
    time: start + 5000,
    positions: [],
  })
  assert.equal(r.length, 1)
  assert.ok(r[0].end != null)
  assert.equal(r[0].net, 8)
  assert.deepEqual(r[0].extraFees, { BNB: 1 })
  assert.deepEqual(r[0].issues, [])
})
test('多次分段查询无重复，超密集毫秒提示异常', async () => {
  const rows = Array.from({ length: 1001 }, (_, i) => ({
    ...fill(i, 'BUY', 0.01),
    realizedPnl: 0,
    commissionAsset: 'USDT',
  }))
  assert.equal(
    (
      await fillWindow(
        async (a) => rows.filter((r) => r.time >= a.startTime && r.time <= a.endTime).slice(0, 1000),
        'BTCUSDT',
        start,
        start + 1001 * 1000,
      )
    ).length,
    1001,
  )
  await assert.rejects(
    fillWindow(async () => rows.slice(0, 1000), 'BTCUSDT', start, start + 1),
    /同毫秒/,
  )
})

test('成交快照冻结当时版本，同单合并且不读取未来高周期，清理行情后档案仍在', async (t) => {
  const dir = home(t),
    cfg = initialSettings(dir),
    h = new History(cfg, []),
    db = new Ledger(dir)
  t.mock.method(globalThis, 'fetch', () => {
    throw Error('测试禁止外网')
  })
  const strategy = { ...rule, all: [{ key: 'close', op: 'gt' as const, value: 90 }] }
  const before = db.save('strategy', '模拟', strategy)
  const after = db.save('strategy', '模拟', { ...strategy, size: 5 })
  db.db.prepare('UPDATE versions SET ts=? WHERE id=?').run(start - 10000, before.id)
  db.db.prepare('UPDATE versions SET ts=? WHERE id=?').run(start + 900000, after.id)
  const first = fill(1, 'BUY', 0.1),
    last = fill(2, 'BUY', 0.2)
  db.ingest('account', [first, last], [])
  const params = { market: 'um', symbol: 'BTCUSDT' }
  for (const interval of ['15m', '4h']) {
    const w = step(interval)
    h.write(
      source({ ...params, interval }),
      Array.from({ length: 502 }, (_, i) =>
        candle(i - 500, i === 500 ? 10000 : 100, i === 500 ? 10001 : 101, 99, 100, w),
      ),
    )
  }
  h.write(
    source({ ...params, kind: 'metrics' }),
    Array.from({ length: 700 }, (_, i) => i - 700).map((i) => ({
      ts: start + 300000 * i,
      oi: 1000 + i,
      ratio: 1.02,
    })),
  )
  h.write(
    source({ ...params, kind: 'fundingRate' }),
    Array.from({ length: 30 }, (_, i) => i - 30).map((i) => ({
      ts: start + 8 * 3600000 * i,
      rate: 0.0003,
      hours: 8,
    })),
  )
  const w: Work = { home: dir, cfg, op: 'capture', id: 'test', watch: [], v: {}, account: 'account' }
  const result = await runWork(w)
  assert.equal(result.pending, 0)
  const [a, b] = db.db.prepare('SELECT snap FROM fills ORDER BY ts').all()
  assert.ok(a.snap)
  assert.equal(a.snap, b.snap)
  const snap = db.snapshot('account', String(a.snap))
  assert.deepEqual(snap.versions, [before.id])
  assert.equal(snap.candidates[0].matched, true)
  assert.equal(snap.bar.close, 100)
  assert.equal(snap.values.higherEnd, start - 1)
  assert.equal(snap.asOf, start)
  assert.equal(db.snapshot('other', String(a.snap)), null)
  h.purge(source({ ...params, interval: '15m' }), Date.now())
  assert.equal(db.snapshot('account', String(a.snap)).bar.close, 100)
  h.close()
  db.close()
})
test('历史预估与建库解耦，缺失回测数据不会偷偷截短', async (t) => {
  const dir = home(t),
    cfg = initialSettings(dir)
  const w: Work = {
    home: dir,
    cfg,
    op: 'preview',
    id: 'sample',
    account: '',
    watch: [],
    v: { plans: [spot] },
  }
  const result = await runWork(w)
  assert.equal(result.requests.length, 1)
  assert.ok(result.requests[0].rows > 5 * 360 * 96)
  assert.equal((await runWork({ ...w, op: 'inventory' })).rows.length, 0)
  const h = new History(cfg, [], undefined, async (url) =>
    String(url).includes('.zip') ? new Response(null, { status: 404 }) : Response.json([]),
  )
  const { loadSeries } = await import('../src/research/tasks')
  await assert.rejects(loadSeries(h, spot, start, start + day, false, true), /没有可用的已收盘 K 线/)
  h.write(spot, [candle(0, 99), candle(2, 101)])
  const gapped = await loadSeries(h, spot, start, start + 3 * 900000, false, true)
  assert.equal(gapped.data.bars.length, 2)
  assert.ok(gapped.warnings.length > 0)
  h.close()
})
test('成交对账保留同步期间的新推送，失败后重试原有和新增币种', async (t) => {
  const db = new Store(':memory:')
  const reads: string[] = []
  let round = 0
  const api = {
    ready: true,
    account: 'test',
    read: async (name: string, args: any) => {
      if (name.endsWith('accountTradeList')) {
        reads.push(args.symbol)
        if (round === 0) recorder.accept([fill(2, 'BUY', 1), { ...fill(3, 'BUY', 1), symbol: 'ETHUSDT' }])
        if (round === 1) {
          recorder.accept([{ ...fill(4, 'BUY', 1), symbol: 'SOLUSDT' }])
          throw Error('暂不可用')
        }
      }
      return []
    },
  }
  const recorder = new FillRecorder(api as any, { quick: async () => 0 } as any, db, () => false)
  t.after(() => {
    recorder.stop()
    db.close()
  })
  recorder.start()
  recorder.accept([fill(1, 'BUY', 1)])
  await recorder.sync()
  assert.deepEqual(reads.splice(0), ['BTCUSDT'])
  round++
  await recorder.sync()
  assert.equal(recorder.state.error, '暂不可用')
  assert.deepEqual(reads.splice(0), ['BTCUSDT'])
  round++
  await recorder.sync()
  assert.deepEqual(reads.splice(0).sort(), ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])
  await recorder.sync()
  assert.deepEqual(reads, [])
})
test('后台快照排队或运行时可保存同目录计划，切换目录仍需空闲', async (t) => {
  const dir = home(t),
    db = new Store(':memory:')
  const host = new Research(db, () => 'acct', dir)
  t.after(async () => {
    await host.close()
    db.close()
  })
  // Keep the worker queue deterministic without starting a data download.
  t.mock.method(host as any, 'pump', () => {})
  host.captureAgain()
  const save = (changes: object) =>
    host.dispatch('researchSettings', { cfg: { ...host.config, ...changes } }, true)
  await save({ enabled: true, plans: [spot] })
  assert.deepEqual(host.config.plans, [spot])
  await assert.rejects(save({ dir: join(dir, 'moved') }), /暂停/)
  const { running, queue } = host as any
  running.add(queue.shift())
  await save({ enabled: false })
  assert.equal(host.config.enabled, false)
  await assert.rejects(save({ gib: -1 }), /容量/)
  await assert.rejects(save({ dir: join(dir, 'moved') }), /暂停/)
})
test('成交记录对账以只读结果为准，推送降级与断开授权不会调用交易', async (t) => {
  const db = new Store(':memory:')
  const calls: string[] = [],
    writes: any[] = []
  const api = {
    ready: true,
    account: 'acct',
    userStream: async () => {
      throw Error('unavailable')
    },
    read: async (name: string, args: any) => {
      calls.push(name)
      if (name.endsWith('getIncomeHistory'))
        return [{ symbol: 'BTCUSDT', incomeType: 'COMMISSION', time: Date.now() - 5000, tranId: 1000 }]
      if (name.endsWith('accountTradeList'))
        return [
          { ...fill(2, 'BUY', 1), time: args.endTime - 5000, realizedPnl: '0', commissionAsset: 'USDT' },
        ]
      return []
    },
  }
  const research = {
    quick: async (op: string, v: unknown) => {
      writes.push({ op, v })
    },
  }
  const recorder = new FillRecorder(api as any, research as any, db, () => false)
  t.after(() => {
    recorder.stop()
    db.close()
  })
  recorder.start()
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.ok(writes.some((w) => w.op === 'ingest' && w.v.fills[0]?.id === '2'))
  assert.ok(writes.some((w) => w.v.anchor))
  assert.ok(calls.every((x) => /position|accountTradeList|getIncomeHistory/i.test(x)))
  assert.equal(recorder.state.stream, false)
  const count = writes.length
  recorder.stop()
  recorder.accept([fill(4, 'BUY', 2)])
  await recorder.sync()
  assert.equal(writes.length, count)
})

test('超过32个条件、16档和200根仍可配置，同时保留条件格式检查', () => {
  const levels = Array.from({ length: 20 }, (_, i) => ({ r: i + 1, percent: 5 }))
  const all = Array.from({ length: 40 }, () => ({ key: 'close', op: 'eq' as const, value: 99, within: 300 }))
  const s = strategyConfig({ ...rule, interval: '1h', higher: '5m', all, targets: levels, adds: levels })
  assert.equal(s.all?.length, 40)
  assert.equal(s.adds?.length, 20)
  assert.throws(() => strategyConfig({ ...rule, all: [{ ...all[0], within: 1.5 }] }))
})
test('部分止盈后可按策略加仓，全平后不再加仓', () => {
  const bars = [candle(0, 99), candle(1, 100), candle(2, 101), candle(3, 103)]
  const a = bt(bars, {
    ...rule,
    adds: [
      { r: 1.5, percent: 50 },
      { r: 2.5, percent: 25 },
    ],
  })
  assert.deepEqual(
    a.trades[0].legs.map((l: any) => l.reason),
    ['开仓', '分批止盈', '加仓', '分批止盈'],
  )
  assert.ok(!a.open)
})
test('首次成交补录七天，手动跨百日分段，历史缺口保留至对应时段补齐', async (t) => {
  const db = new Store(':memory:')
  const reads: number[] = []
  let fail = true
  const api = {
    ready: true,
    account: 'acct',
    userStream: async () => {
      throw Error('unavailable')
    },
    read: async (name: string, args: any) => {
      if (name.endsWith('getIncomeHistory')) {
        reads.push(args.startTime)
        assert.ok(args.endTime - args.startTime < 7 * day)
        if (fail && args.startTime === start) throw Error('超出可查日期')
      }
      return []
    },
  }
  const recorder = new FillRecorder(api as any, { quick: async () => 0 } as any, db, () => false)
  t.after(() => {
    recorder.stop()
    db.close()
  })
  recorder.start()
  await recorder.sync()
  assert.ok(Math.abs(Date.now() - reads[0] - 7 * day) < 1000)
  await recorder.sync(undefined, { from: start, to: start + 101 * day })
  assert.equal(reads.length, 16)
  assert.equal(recorder.state.gaps.length, 1)
  await recorder.sync()
  assert.equal(recorder.state.gaps.length, 1)
  fail = false
  await recorder.sync(undefined, { from: start, to: start + 7 * day })
  assert.equal(recorder.state.gaps.length, 0)
})
test('策略可引用已保存自定义评分模型版本，后台同步进行时手动补录自动排队执行', async (t) => {
  const dir = home(t),
    cfg = initialSettings(dir),
    db = new Store(':memory:')
  const ledger = new Ledger(dir)
  const customModel = ledger.save('model', '自定义趋势', { weights: { ma: 60, macd: 40 } })
  ledger.close()
  const saved = await runWork({
    home: dir,
    cfg,
    op: 'library',
    id: 'save-strat',
    account: '',
    watch: [],
    v: {
      action: 'save',
      kind: 'strategy',
      name: '引用自定义模型策略',
      config: { ...rule, model: customModel.id },
    },
  })
  assert.equal(saved.config.model, customModel.id)

  let releaseFirst!: () => void
  const gate = new Promise<void>((r) => (releaseFirst = r))
  const windows: number[] = []
  const api = {
    ready: true,
    account: 'acct',
    userStream: async () => {
      throw Error('unavailable')
    },
    read: async (name: string, args: any) => {
      if (name.endsWith('getIncomeHistory')) {
        windows.push(args.startTime)
        if (windows.length === 1) await gate
      }
      return []
    },
  }
  const recorder = new FillRecorder(api as any, { quick: async () => 0 } as any, db, () => false)
  t.after(() => {
    recorder.stop()
    db.close()
  })
  recorder.start()
  const bg = recorder.sync()
  await new Promise((r) => setImmediate(r))
  const manual = recorder.sync(21)
  releaseFirst()
  await Promise.all([bg, manual])
  assert.equal(windows.length, 4)
})
