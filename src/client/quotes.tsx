import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  createChart,
  LineSeries,
  CandlestickSeries,
  HistogramSeries,
  createSeriesMarkers,
  LineStyle,
  ColorType,
  type UTCTimestamp,
} from 'lightweight-charts'
import { Decimal } from 'decimal.js'
import { analysis, mergeBars, type Bar } from '../market/analysis'
import { structure } from '../research/engine'
import { muteFormingBars } from './formColors'
import { periods, type Dict } from '../shared/model'
import {
  type Context,
  fmt,
  compact,
  time,
  tone,
  signed,
  api,
  useData,
  Wait,
  Options,
  KV,
  problems,
} from './shared'
export function priceFormat(bars: Bar[]) {
  let precision = 2
  for (const { open, high, low, close } of bars) {
    for (const price of [open, high, low, close])
      precision = Math.max(precision, new Decimal(price).decimalPlaces())
  }
  return { type: 'price' as const, precision, minMove: 10 ** -precision }
}
export function Plot({
  smc,
  layers = ['structure', 'ob', 'fvg', 'sweep'],
  bars,
  sub,
  over,
  levels,
  positions,
  orders,
  trades,
}: {
  smc?: ReturnType<typeof structure>
  layers?: string[]
  bars: Bar[]
  sub: string
  over: string[]
  levels: boolean
  positions: Dict[]
  orders: Dict[]
  trades: Dict[]
}) {
  const box = useRef<HTMLDivElement>(null),
    values = useRef<any>(null)
  const a = useMemo(() => analysis(bars), [bars])
  const format = useMemo(() => priceFormat(bars), [bars])
  const cursor = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = box.current!,
      css = getComputedStyle(el)
    const color = (k: string) => css.getPropertyValue('--' + k).trim()
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: color('dim'),
        fontSize: 11,
        attributionLogo: true,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: color('line') } },
      rightPriceScale: { borderVisible: false },
      timeScale: { timeVisible: true, borderColor: color('line'), rightOffset: 3 },
      localization: { timeFormatter: (t: any) => time(+t * 1000, true) },
    })
    const main = chart.addSeries(CandlestickSeries, {
      upColor: color('green'),
      downColor: color('red'),
      borderVisible: false,
      wickUpColor: color('green'),
      wickDownColor: color('red'),
    })
    const series = new Map()
    for (const line of a.series) {
      if (line.pane === 'price' ? !over.some((k) => line.id.startsWith(k)) : line.pane !== sub) continue
      const c = chart.addSeries(
        (line.type === 'histogram' ? HistogramSeries : LineSeries) as any,
        { ...line.options, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false },
        line.pane === 'price' ? 0 : 1,
      )
      series.set(line.id, c)
    }
    chart.panes()[1]?.setStretchFactor(0.35)
    const markers = createSeriesMarkers(main, [])
    chart.subscribeCrosshairMove((p) => {
      const c = p.seriesData.get(main) as Bar | undefined
      if (cursor.current)
        cursor.current.textContent = c
          ? '开 ' + fmt(c.open) + '　高 ' + fmt(c.high) + '　低 ' + fmt(c.low) + '　收 ' + fmt(c.close)
          : ''
    })
    values.current = { main, chart, series, markers, lines: [], first: true }
    return () => {
      chart.remove()
      values.current = null
    }
  }, [sub, over.join()])
  useEffect(() => {
    const { chart, main, series, markers, lines, first } = values.current
    const range = chart.timeScale().getVisibleRange()
    if (values.current.precision !== format.precision) {
      main.applyOptions({ priceFormat: format })
      values.current.precision = format.precision
    }
    main.setData(muteFormingBars(bars, a.forming))
    for (const l of a.series) series.get(l.id)?.setData(l.data)
    for (const l of lines) main.removePriceLine(l)
    lines.length = 0
    function line(price: number, title: string, color: string) {
      if (price > 0)
        lines.push(
          main.createPriceLine({
            price,
            title,
            color,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
          }),
        )
    }
    if (levels) for (const l of a.levels) line(l.price, l.label, l.kind === 'support' ? '#159b79' : '#d86a58')
    for (const p of positions) line(+p.entryPrice, '持仓', '#d39d22')
    for (const o of orders) line(+o.triggerPrice, '触发', '#be78c6')
    const labels = (smc?.events ?? [])
      .filter(
        (e) =>
          layers.includes(e.kind === 'sweep' ? 'sweep' : 'structure') &&
          !['fvg', 'ob', 'touchFvg', 'touchOb'].includes(e.kind),
      )
      .map((e) => ({
        time: e.time as UTCTimestamp,
        position: e.direction === 1 ? 'aboveBar' : 'belowBar',
        color: e.direction === 1 ? '#159b79' : '#d86a58',
        shape: 'circle',
        text: ({ bos: 'BOS', choch: 'CHoCH', sweep: '扫取', break: '初破' } as Dict)[e.kind] || e.kind,
      }))
    markers.setMarkers(
      [
        ...labels,
        ...trades.flatMap((t) => {
          const b = bars.find((b) => b.time * 1000 <= t.time && b.end >= t.time)
          const buy = t.side === 'BUY' || t.isBuyer === true
          return b
            ? [
                {
                  time: b.time as UTCTimestamp,
                  position: buy ? 'belowBar' : 'aboveBar',
                  color: buy ? '#159b79' : '#d86a58',
                  shape: buy ? 'arrowUp' : 'arrowDown',
                },
              ]
            : []
        }),
      ].sort((a, b) => a.time - b.time),
    )
    if (first) {
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 64), to: bars.length + 3 })
      values.current.first = false
    } else if (range && values.current.oldStart !== bars[0].time) chart.timeScale().setVisibleRange(range)
    values.current.oldStart = bars[0].time
  }, [a, positions, orders, trades, levels, sub, over.join(), smc, layers.join()])
  useEffect(() => {
    if (!smc) return
    const { chart, main } = values.current
    const zs = smc.zones.filter((z) => layers.includes(z.kind))
    const view = {
      zOrder: () => 'bottom',
      renderer: () => ({
        draw(target: any) {
          target.useMediaCoordinateSpace(({ context: c, mediaSize }: any) => {
            const coord = (t: number) => chart.timeScale().timeToCoordinate(t)
            const drawn: number[] = []
            for (const z of [...zs].reverse()) {
              const x = coord(z.confirmed / 1000 - (bars[0].end + 1 - bars[0].time * 1000) / 1000)
              const end = z.until ? coord(z.until) : mediaSize.width
              const top = main.priceToCoordinate(z.high),
                bottom = main.priceToCoordinate(z.low)
              if (x == null || end == null || top == null || bottom == null || end < 0 || x > mediaSize.width)
                continue
              const rgb = z.direction === 1 ? '19,160,121' : '216,101,71'
              c.fillStyle = 'rgba(' + rgb + ',' + (z.until ? 0.05 : 0.14) + ')'
              c.fillRect(x, top, end - x, Math.max(bottom - top, 1))
              if (
                !z.until &&
                end - x > 26 &&
                drawn.length < 5 &&
                drawn.every((y) => Math.abs(y - top) > 13)
              ) {
                drawn.push(top)
                c.fillStyle = 'rgb(' + rgb + ')'
                c.font = '10px sans-serif'
                c.fillText(z.kind.toUpperCase(), Math.max(x, 0) + 3, top + 10)
              }
            }
          })
        },
      }),
    }
    const primitive = { paneViews: () => [view] }
    main.attachPrimitive(primitive)
    return () => {
      if (values.current?.main === main) main.detachPrimitive(primitive)
    }
  }, [smc, layers.join(), bars, sub, over.join()])
  return (
    <>
      <small className="cursor" ref={cursor} />
      <div ref={box} className="chart" />
      <div className="legend">
        {a.series
          .filter((l) => (l.pane === 'price' ? over.some((k) => l.id.startsWith(k)) : l.pane === sub))
          .map((l) => (
            <span key={l.id}>
              {l.label} <b>{fmt(a.values[l.label!], 4)}</b>
            </span>
          ))}
      </div>
    </>
  )
}
function Book({ m, s, rev }: Context) {
  const [expanded, expand] = useState(false)
  const { data: d, error } = useData('market_orderbook', { market: m, symbol: s }, 1000, rev)
  const max = Math.max(...(d ? [...d.asks, ...d.bids].map((x) => +x[1]) : [1]))
  return (
    <Wait error={error} ready={d}>
      {d && (
        <>
          <div className="between">
            <b>{d.live ? '实时深度' : '深度快照'}</b>
            <small>
              {time(d.asOf)} · 价差 {fmt(d.spread)}
            </small>
          </div>
          <div className="two">
            {['bids', 'asks'].map((k, j) => (
              <div key={k}>
                <small>{j ? '卖盘' : '买盘'} · 数量</small>
                {d[k].slice(0, expanded ? undefined : 10).map(([p, q]: number[]) => (
                  <div className={'depth ' + (j ? 'neg' : 'pos')} key={p}>
                    <i style={{ width: (q / max) * 100 + '%' }} />
                    <span>{fmt(p)}</span>
                    <span>{fmt(q, 5)}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
          {Math.max(d.asks.length, d.bids.length) > 10 && (
            <button onClick={() => expand((v) => !v)}>{expanded ? '收起盘口' : '展开全部档位'}</button>
          )}
          <div className="between">
            <b>最近 {d.trades.length} 笔</b>
            <span className="pos">主动买 {fmt(d.buys)}</span>
            <span className="neg">卖 {fmt(d.sells)}</span>
          </div>
          {d.trades.map((r: Dict) => (
            <div className="between" key={r.id}>
              <small>{time(r.time)}</small>
              <span className={r.isBuyerMaker ? 'neg' : 'pos'}>{fmt(r.price)}</span>
              <span>{fmt(r.qty)}</span>
            </div>
          ))}
        </>
      )}
    </Wait>
  )
}
function Derivatives({ s, rev }: Context) {
  const { data: d, error } = useData('market_derivatives', { symbol: s }, 15000, rev)
  const last = (k: string) => d?.[k]?.at(-1) ?? {}
  return (
    <Wait error={error || problems(d)} ready={d}>
      {d && (
        <>
          <KV
            values={{
              标记价: fmt(d.premium?.markPrice),
              指数价: fmt(d.premium?.indexPrice),
              资金费率: d.premium ? fmt(d.premium.lastFundingRate * 100, 5) + '%' : '—',
              下次结算: time(d.premium?.nextFundingTime, true),
              当前持仓量: compact(d.oi?.openInterest),
              期现基差: signed(d.basis),
              全市场多空比: fmt(last('global').longShortRatio, 4),
              大户账户比: fmt(last('accounts').longShortRatio, 4),
              大户持仓比: fmt(last('positions').longShortRatio, 4),
              主动买卖比: fmt(last('taker').buySellRatio, 4),
            }}
          />
          <h3>历史持仓 · 5 分钟</h3>
          <div className="between">
            <small>时间</small>
            <small>持仓数量</small>
            <small>名义价值</small>
          </div>
          {d.oiHist
            ?.slice()
            .reverse()
            .map((r: Dict) => (
              <div className="between" key={r.timestamp}>
                <small>{time(r.timestamp)}</small>
                {compact(r.sumOpenInterest)}
                <span>{compact(r.sumOpenInterestValue)}</span>
              </div>
            ))}
          <h3>资金费率</h3>
          {d.funding
            ?.slice()
            .reverse()
            .map((r: Dict) => (
              <div className="between" key={r.fundingTime}>
                <small>{time(r.fundingTime, true)}</small>
                <span>{fmt(r.fundingRate * 100, 5)}%</span>
              </div>
            ))}
        </>
      )}
    </Wait>
  )
}
function Candles(ctx: Context & { i: string; mark: boolean }) {
  const { m, s, i, mark, rev, run, go, status } = ctx
  const req = { symbol: s, interval: i, market: m, mark }
  const { data: d, error } = useData('chart', req, 2300, rev)
  const loading = useRef(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [older, extend] = useState<Bar[]>([]),
    [over, O] = useState(['ma']),
    [sub, S] = useState(mark ? 'macd' : 'volume'),
    [levels, L] = useState(false),
    [show, A] = useState(false)
  const { data: account } = useData(
    show && m === 'um' ? 'account_overview' : '',
    { market: m, symbol: s },
    25000,
  )
  const { data: orders } = useData(
    show && m === 'um' ? 'account_orders' : '',
    { market: m, symbol: s, kind: 'algoOpen' },
    25000,
  )
  const { data: fills } = useData(
    show ? 'account_orders' : '',
    { market: m, symbol: s, kind: 'fills' },
    25000,
  )
  const bars = useMemo(() => mergeBars(older, d?.bars ?? []), [older, d])
  // Once history has been requested, retain the bars that roll out of the live window.
  useEffect(() => {
    if (older.length && d?.bars?.length && older.at(-1)!.time < d.bars.at(-1).time)
      extend((prev) => mergeBars(prev, d.bars))
  }, [older, d])
  const [layers, setLayers] = useState<string[]>([])
  const smc = useMemo(() => (layers.length ? structure(bars) : undefined), [bars, !!layers.length])
  const last = bars.at(-1),
    prev = bars.at(-2)
  const delta = prev && last ? (last.close / prev.close - 1) * 100 : null
  return (
    <Wait ready={last} error={error}>
      {last && (
        <>
          <div className="between">
            <div>
              <span className="big">{fmt(last.close)}</span> <b className={tone(delta)}>{signed(delta)}</b>
            </div>
            <small>
              {d.live ? '实时流' : '快照'} · {last.end >= Date.now() ? '形成中' : '已收盘'}
            </small>
          </div>
          <div className="row tags">
            {[
              ['ma', 'MA'],
              ['ema', 'EMA'],
              ['bb', 'BOLL'],
            ].map(([k, label]) => (
              <button
                key={k}
                aria-pressed={over.includes(k)}
                onClick={() => O(over.includes(k) ? over.filter((x) => x !== k) : [...over, k])}
              >
                {label}
              </button>
            ))}
            <button aria-pressed={levels} onClick={() => L(!levels)}>
              支撑压力
            </button>
            {status.connected && (
              <button aria-pressed={show} onClick={() => A(!show)}>
                我的交易
              </button>
            )}
          </div>
          {!mark && (
            <div className="row tags">
              {Object.entries({ structure: 'BOS / CHoCH', fvg: 'FVG', ob: 'OB', sweep: '流动性扫取' }).map(
                ([key, label]) => (
                  <button
                    key={key}
                    aria-pressed={layers.includes(key)}
                    onClick={() =>
                      setLayers(layers.includes(key) ? layers.filter((x) => x !== key) : [...layers, key])
                    }
                  >
                    {label}
                  </button>
                ),
              )}
              <button onClick={() => go('策略研究', { tab: 'smc', interval: i })}>结构详情</button>
            </div>
          )}
          <Plot
            smc={smc}
            layers={layers}
            bars={bars}
            sub={sub}
            over={over}
            levels={levels}
            positions={show ? account?.positions?.filter((p: Dict) => p.symbol === s) || [] : []}
            orders={show ? orders?.algoOpen?.filter((p: Dict) => p.symbol === s) || [] : []}
            trades={show ? fills?.fills?.filter((p: Dict) => p.symbol === s) || [] : []}
          />
          <Options
            value={sub}
            items={{
              ...(!mark ? { volume: '量' } : {}),
              macd: 'MACD',
              rsi: 'RSI',
              kdj: 'KDJ',
              atr: 'ATR',
              off: '无',
            }}
            onChange={S}
          />
          <small>指标仅用已收盘 K 线 · 图轴 UTC · 最新柱 {time(last.time * 1000, true)}（北京）</small>
          {show && <small>{[account, orders, fills].map(problems).filter(Boolean).join(' · ')}</small>}
          <div className="row">
            <button
              disabled={loadingHistory}
              onClick={() => {
                if (loading.current) return
                loading.current = true
                setLoadingHistory(true)
                void run(async () => {
                  try {
                    const first = bars[0].time
                    const old = await api('chart', { ...req, end: first * 1000 - 1 })
                    extend(
                      mergeBars(
                        old.bars.filter((b: Bar) => b.time < first),
                        bars,
                      ),
                    )
                  } finally {
                    loading.current = false
                    setLoadingHistory(false)
                  }
                })
              }}
            >
              {loadingHistory ? '正在加载历史…' : '加载历史'}
            </button>
            <button onClick={() => go('提醒')}>提醒</button>
            <button className="accent" onClick={() => go('交易')}>
              拟单
            </button>
          </div>
        </>
      )}
    </Wait>
  )
}
function LiveFutures({ s }: Context) {
  const { data } = useData('live_um', { symbol: s }, 2300)
  const mark = data?.mark
  if (!mark) return null
  return (
    <>
      <div className="between">
        <b>{s} · 公开推送</b>
        <small>{time(mark.time)}</small>
      </div>
      <KV
        values={{
          最新价: fmt(data.ticker?.price),
          标记价: fmt(mark.markPrice),
          指数价: fmt(mark.indexPrice),
          资金费率: mark.lastFundingRate ? fmt(+mark.lastFundingRate * 100, 5) + '%' : '—',
        }}
      />
    </>
  )
}
export function Quotes(ctx: Context) {
  const [i, I] = useState(ctx.nav.interval),
    [tab, T] = useState(ctx.nav.tab || 'chart')
  useEffect(() => I(ctx.nav.interval), [ctx.nav.interval])
  return (
    <>
      <Options
        items={{
          chart: 'K 线',
          book: '盘口成交',
          ...(ctx.m === 'um' ? { mark: '标记价格', futures: '合约数据' } : {}),
        }}
        value={tab}
        onChange={T}
      />
      {ctx.m === 'um' && tab !== 'futures' && <LiveFutures {...ctx} />}
      {tab === 'book' ? (
        <Book {...ctx} />
      ) : tab === 'futures' ? (
        <Derivatives {...ctx} />
      ) : (
        <>
          <Options
            value={i}
            items={Object.fromEntries(Object.keys(periods).map((k) => [k, k]))}
            onChange={I}
          />
          <Candles {...ctx} i={i} mark={tab === 'mark'} key={[ctx.m, ctx.s, i, tab].join('/')} />
        </>
      )}
    </>
  )
}
