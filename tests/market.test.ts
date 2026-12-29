import test from 'node:test'
import assert from 'node:assert/strict'
import { analysis, parseBars, mergeBars } from '../src/market/analysis'
import { movements, rank, Feeds, updateQuote } from '../src/market/feeds'
import { Store, csv } from '../src/host/store'
import { Alerts, matches } from '../src/host/alerts'
import { parseNews } from '../src/host/news'
import { newsKeyword, type Alert, type Dict } from '../src/shared/model'

test('均线与振荡指标均排除形成中的大幅波动', () => {
  const candles = parseBars(
    Array.from({ length: 251 }, (_, i) => [
      i * 60000,
      100 + i,
      102 + i,
      99 + i,
      i === 250 ? 10000 : 101 + i,
      10,
      i * 60000 + 59999,
      10,
      0,
      0,
      5,
    ]),
  )
  const out = analysis(candles, 250 * 60000 + 100)
  assert.equal(out.forming, 1)
  assert.equal(out.last?.close, 350)
  assert.equal(out.values.MA20, 340.5)
  assert.deepEqual(analysis(candles.slice(0, 250), Infinity).values, out.values)
  assert.ok(out.series.every((s) => !s.data.length || s.data.at(-1)!.time <= 249 * 60))
  // Monotonic upward trend must classify as trending up near top_20pct with concrete ATR stop buffer hints
  assert.equal(out.regime.trend.state, 'trending')
  assert.equal(out.regime.trend.direction, 'up')
  assert.ok((out.values['ADX(14)'] ?? 0) >= 25)
  assert.ok((out.values['CHOP(14)'] ?? 100) <= 38)
  assert.ok((out.values['NATR%(14)'] ?? 0) > 0)
  assert.equal(out.regime.box24.nearEdge, 'top_20pct')
  assert.ok((out.regime.volatility.stopBufferHint ?? 0) > 0)
  assert.ok(
    (out.regime.volatility.minSwingStopHint ?? 0) > (out.regime.volatility.stopBufferHint ?? 0),
  )

  // Breakout bar above prior 24-bar high must NOT expand prior box24 -> posPct > 100 & nearEdge === 'breakout_above'
  const breakoutCandles = parseBars(
    Array.from({ length: 40 }, (_, i) => {
      const isBreakout = i === 39
      const close = isBreakout ? 112 : 100 + (i % 3) * 0.5
      return [i * 60000, 100, isBreakout ? 113 : 102, 99, close, 100, i * 60000 + 59999, 1000, 0, 0, 50]
    }),
  )
  const brkOut = analysis(breakoutCandles, Infinity)
  assert.equal(brkOut.regime.box24.high, 102)
  assert.ok((brkOut.regime.box24.posPct ?? 0) > 100)
  assert.equal(brkOut.regime.box24.nearEdge, 'breakout_above')

  // Tight sinusoidal chop box must classify as ranging with high CHOP(14) >= 53
  const chopCandles = parseBars(
    Array.from({ length: 80 }, (_, i) => {
      const mid = 60 + Math.sin(i * 1.1) * 0.35
      return [i * 60000, mid, mid + 0.25, mid - 0.25, mid, 100, i * 60000 + 59999, 6000, 0, 0, 50]
    }),
  )
  const chopOut = analysis(chopCandles, Infinity)
  assert.equal(chopOut.regime.trend.state, 'ranging')
  assert.ok((chopOut.values['CHOP(14)'] ?? 0) >= 53)

  // True Schmitt Trigger Hysteresis Memory:
  // Series A and Series B share the EXACT SAME 15-bar tail geometry (CHOP(14) ~49 inside 46..53 deadband):
  // Series A (entering deadband from strong trend) retains 'trending', while Series B (entering from chop) retains 'ranging'!
  const fromTrend = parseBars(
    Array.from({ length: 70 }, (_, i) => {
      const base = i < 55 ? 100 + i * 1.0 : 155 + (i - 55) * 0.22 + Math.sin((i - 55) * 0.9) * 0.35
      return [i * 60000, base - 0.1, base + 0.45, base - 0.45, base, 100, i * 60000 + 59999, 1000, 0, 0, 50]
    }),
  )
  const fromTrendOut = analysis(fromTrend, Infinity)
  assert.ok(
    (fromTrendOut.values['CHOP(14)'] ?? 0) > 46 && (fromTrendOut.values['CHOP(14)'] ?? 100) < 53,
    'Expected CHOP deadband (46..53)',
  )
  assert.equal(fromTrendOut.regime.trend.state, 'trending', 'Cooling from trend into deadband must retain trending state')

  const fromRange = parseBars(
    Array.from({ length: 70 }, (_, i) => {
      const base = i < 55 ? 100 + Math.sin(i * 1.1) * 0.6 : 100 + (i - 55) * 0.22 + Math.sin((i - 55) * 0.9) * 0.35
      return [i * 60000, base - 0.1, base + 0.45, base - 0.45, base, 100, i * 60000 + 59999, 1000, 0, 0, 50]
    }),
  )
  const fromRangeOut = analysis(fromRange, Infinity)
  assert.ok(
    (fromRangeOut.values['ADX(14)'] ?? 0) > 19 &&
      (fromRangeOut.values['ADX(14)'] ?? 0) < 25 &&
      (fromRangeOut.values['CHOP(14)'] ?? 0) > 46 &&
      (fromRangeOut.values['CHOP(14)'] ?? 100) < 53,
    'Expected ADX & CHOP deadband',
  )
  assert.equal(fromRangeOut.regime.trend.state, 'ranging', 'Drifting from range into deadband must retain ranging state')
})
test('跨窗口滚动涨跌、放量、断档与预热期', () => {
  const bars = Array.from({ length: 30 }, (_, i) => ({
    ts: i * 60000,
    price: 100 + i,
    volume: i < 25 ? 10 : 20,
  }))
  const now = 30 * 60000
  const out = movements(bars, now)
  assert.equal(out.v5, 2)
  assert.equal(out.p15, (129 / 114 - 1) * 100)
  assert.equal(movements(bars.slice(22), now).v5, undefined)
  assert.equal(
    movements(
      bars.filter((_, i) => i !== 24),
      now,
    ).p5,
    undefined,
  )
  assert.deepEqual(movements(bars, now + 180000), {})
})
test('榜单按可用数据排序并保留覆盖率', () => {
  const rows = [
    { symbol: 'BTCUSDT', volume: 5, change: -5, p1: 5 },
    { symbol: 'AUSDT', volume: 10, change: 10, p1: -1 },
    { symbol: 'ETHUSDT', volume: 100, change: 3 },
  ]
  const top = rank(rows, { sort: 'p1' })
  assert.equal(top.covered, 2)
  assert.equal(top.total, 3)
  assert.equal(top.rows[0].p1, 5)
  assert.equal(rank(rows, { sort: 'change', asc: true }).rows[0].change, -5)
  assert.equal(rank(rows, { q: 'eth', minVolume: 80 }).total, 1)
})
test('前后台共享同一受限来源的冷却，不影响其他来源', async (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  let calls = 0
  const feed = new Feeds(db, async () => {
    calls++
    throw Object.assign(new Error('等待'), { status: 429, delay: 60 })
  })
  for (const path of ['a', 'b'])
    await assert.rejects(feed.get('https://example.com/' + path, 0, true), /等待|受限/)
  assert.equal(calls, 1)
  await assert.rejects(feed.get('https://example.com/c', 0, false), /受限/)
  assert.equal(calls, 1)
  await assert.rejects(feed.get('https://other.example.com/a', 0, false), /等待/)
  assert.equal(calls, 2)
})
test('价格提醒需穿越阈值，恢复时补报，15秒内大幅插针不二次触发，冷却期后退回另一侧才重新武装', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  db.alert({ action: 'add', rule: 'above', symbol: 'BTCUSDT', market: 'um', threshold: '105' })
  let clock = Date.now(),
    price = 109,
    lag = 0,
    count = 0
  const feed = { start: async () => {}, item: () => ({ price, ts: clock - lag }) } as unknown as Feeds
  const alerts = new Alerts(db, feed, () => count++)
  alerts.tick(clock)
  price = 103
  alerts.tick((clock += 2500))
  lag = 60000
  alerts.tick((clock += 2500))
  price = 111
  lag = 0
  alerts.tick((clock += 60000))
  assert.equal(count, 1)
  assert.match(db.records()[0].detail.text, /行情恢复/)
  // Within 15s cooldown, even a deep >0.1% wick (111 -> 100 -> 112) must NOT re-arm or fire again
  price = 100
  alerts.tick((clock += 5000))
  price = 112
  alerts.tick((clock += 5000))
  assert.equal(count, 1)
  // After >=15s cooldown, retreating below threshold re-arms and subsequent crossing fires
  price = 103
  alerts.tick((clock += 6000))
  price = 105
  alerts.tick((clock += 2500))
  alerts.tick((clock += 2500))
  assert.equal(count, 2)
  assert.equal(db.records().length, 2)
  const a = { rule: 'fall', threshold: 5 } as Alert
  assert.equal(matches(a, { p5: -6, ts: clock }, undefined, clock), true)
  assert.equal(matches({ ...a, rule: 'volume' }, { v5: 6, ts: clock - 60000 }, undefined, clock), false)
})
test('历史记录去重、按账户隔离、北京时间边界与 CSV 转义', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const ts = Date.parse('2026-12-12T00:00:00+08:00')
  const fill = { time: ts, symbol: 'BTCUSDT', side: '=x', id: 1, commission: '0.002' }
  for (const account of ['one', 'one', 'two']) db.saveHistory('成交', 'spot', [fill], account)
  assert.equal(db.records({ from: ts, symbol: 'btcusdt' }).length, 2)
  assert.equal(db.records({ to: ts }).length, 0)
  assert.match(csv(db.records()), /"'=x"/)
  assert.match(csv(db.records()), /2026-12-11T16:00:00/)
})
test('公告和快讯保留来源及日期，仅允许预期域名', () => {
  const title = '行情速递'
  const list = parseNews(
    JSON.stringify({
      data: { catalogs: [{ articles: [{ title, code: 'aaa', releaseDate: 1700000000000 }] }] },
    }),
    false,
  )
  assert.equal(list[0].source, '币安')
  const xml =
    '<rss><channel><item><title>快讯</title><link>https://www.panewslab.com/test</link><pubDate>Fri, 11 Dec 2026 01:00:00 GMT</pubDate></item></channel></rss>'
  assert.equal(parseNews(xml, true).length, 1)
  assert.equal(parseNews(xml.replace('panewslab', 'example'), true).length, 0)
})

test('资讯保留 USDT 关键词，行情默认 USDT，子串和自选可匹配全部计价', async (t) => {
  assert.equal(newsKeyword(' usdt '), 'USDT')
  assert.equal(newsKeyword('btcusdt'), 'BTC')
  const db = new Store(':memory:')
  t.after(() => db.close())
  const symbols = [
    'BTCUSDC',
    'BTCFDUSD',
    ...Array.from({ length: 315 }, (_, i) => 'A' + i + 'USDT'),
    'BTCUSDT',
  ].map((symbol) => ({
    symbol,
    status: 'TRADING',
    quoteAsset: symbol.endsWith('USDT') ? 'USDT' : symbol.slice(3),
  }))
  const feed = new Feeds(db, async (url) =>
    url.endsWith('/exchangeInfo')
      ? { symbols }
      : symbols.map((r, i) => ({ ...r, lastPrice: 10, closeTime: Date.now(), quoteVolume: 1000 + i })),
  )
  t.mock.method(feed, 'start', async () => {})
  const list = async (v: Dict) => (await feed.overview({ market: 'spot', ...v })).rows.map((r) => r.symbol)
  assert.equal((await list({})).length, 316)
  assert.equal((await list({ quote: 'all' })).length, 318)
  assert.deepEqual(await list({ q: 'btcu' }), ['BTCUSDT', 'BTCUSDC'])
  assert.deepEqual(await list({ q: 'USDC' }), ['BTCUSDC'])
  assert.deepEqual(await list({ q: 'fdusd' }), ['BTCFDUSD'])
  db.set('watch', ['spot:BTCFDUSD'])
  assert.deepEqual(await list({ favorites: true }), ['BTCFDUSD'])
})
test('交割合约标记价接受零结算时间，忽略错币种、过时或无效事件', () => {
  const events = new Map<string, any>(),
    pair = 'BTCUSD_261225'
  const good = { s: pair, e: 'markPriceUpdate', p: '108', T: 0, E: 500 }
  updateQuote(events, pair, good)
  for (const patch of [{ s: 'ETHUSD_PERP' }, { e: '24hrTicker' }, { E: 499 }, { p: '0' }, { p: 'Infinity' }])
    updateQuote(events, pair, { ...good, p: '99', ...patch })
  assert.equal(events.get('mark').markPrice, '108')
  assert.equal(events.get('mark').nextFundingTime, 0)
})
test('重叠历史与实时 K 线按时间合并，实时值优先', () => {
  const bar = (t: number, p: number) => [t * 1000, p, p, p, p, 10, t * 1000 + 999]
  const result = mergeBars(
    parseBars([bar(2, 2), bar(1, 1), bar(1, 3)]),
    parseBars([bar(4, 4), bar(2, 7.2e-7)]),
  )
  assert.deepEqual(
    result.map((r) => [r.time, r.close]),
    [
      [1, 3],
      [2, 7.2e-7],
      [4, 4],
    ],
  )
})
test('本地记录按时间和 ID 续页，同毫秒超过 300 条仍完整，任务按账户隔离', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  for (let i = 0; i < 342; i++)
    db.log('智能平仓', 'um', 'BTCUSDT', { account: i === 16 ? 'b' : 'a' }, String(i), 123)
  const rows: Dict[] = []
  let before: Dict | undefined
  do {
    const page = db.recordPage({ before, kind: '智能平仓' }, 'a')
    rows.push(...page.rows)
    before = page.next
  } while (before)
  assert.equal(rows.length, 341)
  assert.equal(new Set(rows.map((r) => r.id)).size, 341)
  assert.ok(rows.every((r) => r.detail.account === 'a'))
  assert.equal(db.records().length, 342)
  assert.ok(db.hasTaskHistory('b'))
  assert.equal(db.hasTaskHistory('c'), false)
})
test('衍生品接口支持可选 period 与整数化钳制 limit，未传参默认保持 5m×24', async (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const seenUrls: string[] = []
  const feed = new Feeds(db, async (url) => {
    seenUrls.push(url)
    if (url.includes('/premiumIndex')) return { markPrice: '47000', lastFundingRate: '0.0001' }
    if (url.includes('/openInterest?')) return { openInterest: '115000' }
    if (url.includes('/ticker/price')) return { price: '47000' }
    return []
  })
  t.mock.method(feed, 'start', async () => {})
  t.mock.method(feed, 'stop', () => {})

  const defOut = await feed.derivatives({ symbol: 'BTCUSDC' })
  assert.equal(defOut.period, '5m')
  assert.equal(defOut.limit, 24)
  assert.ok(seenUrls.some((u) => u.includes('/futures/data/openInterestHist?symbol=BTCUSDC&period=5m&limit=24')))
  assert.ok(seenUrls.some((u) => u.includes('/futures/data/topLongShortPositionRatio?symbol=BTCUSDC&period=5m&limit=24')))

  seenUrls.length = 0
  const customOut = await feed.derivatives({ symbol: 'BTCUSDT', period: '1h', limit: 25.9 })
  assert.equal(customOut.period, '1h')
  assert.equal(customOut.limit, 25)
  assert.ok(seenUrls.some((u) => u.includes('/futures/data/openInterestHist?symbol=BTCUSDT&period=1h&limit=25')))

  seenUrls.length = 0
  const fallbackOut = await feed.derivatives({ symbol: 'ETHUSDT', period: 'invalid', limit: -5 })
  assert.equal(fallbackOut.period, '5m')
  assert.equal(fallbackOut.limit, 4)
  assert.ok(seenUrls.some((u) => u.includes('/futures/data/openInterestHist?symbol=ETHUSDT&period=5m&limit=4')))
})
