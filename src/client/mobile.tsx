import { testTools } from '../shared/orders'
import React, { useState, useEffect, useRef } from 'react'
import { Decimal } from 'decimal.js'
import { Star, ChevronDown, ChevronsUpDown, X } from 'lucide-react'
import { type Dict, msg, tradeSymbol } from '../shared/model'
import { venueFor, PositionSizer, exitParams, type SizeUnit } from '../shared/orders'
import { type Context, api, fmt, useData, Options, Wait, signed, tone, compact } from './shared'
import { useSubmit } from './cards'
import { ContractSettings, Principal } from './leverage'

function Favorite({ ctx, pair }: { ctx: Context; pair: string }) {
  const favorite = ctx.status.watch?.includes(ctx.m + ':' + pair)
  return (
    <button
      className="star"
      aria-pressed={!!favorite}
      aria-label={'自选 ' + pair}
      onClick={() => ctx.run(() => api('watch', { market: ctx.m, symbol: pair }))}
    >
      <Star size={16} fill={favorite ? '#edae21' : 'none'} color={favorite ? '#edae21' : 'currentColor'} />
    </button>
  )
}
export function PairList({ ctx, close }: { ctx: Context; close?: () => void }) {
  const { m, go, status, rev } = ctx
  const { data, error } = useData('pairs', { market: m }, 20000, rev)
  const [q, Q] = useState(''),
    [tab, T] = useState('all'),
    [asset, A] = useState('any'),
    [n, N] = useState(60)
  const recent: string[] = status.recent?.[m] || []
  const rows: Dict[] = (data || []).filter(
    (r: Dict) =>
      (r.symbol.includes(q) || r.base.includes(q)) &&
      (asset === 'any' || (asset === 'other' ? !['USDC', 'USDT'].includes(r.quote) : r.quote === asset)) &&
      (tab === 'fav'
        ? status.watch?.includes(m + ':' + r.symbol)
        : tab === 'recent'
          ? recent.includes(r.symbol)
          : true),
  )
  if (tab === 'recent') rows.sort((a, b) => recent.indexOf(a.symbol) - recent.indexOf(b.symbol))
  const choose = (s: string) =>
    ctx.run(async () => {
      const symbol = tradeSymbol(m, s)
      await api('choose', { symbol, market: m })
      close?.()
      go('交易', { symbol, name: ctx.nav.name || '' })
    })
  return (
    <div className="pairList">
      <div className="between">
        <b>选择交易对</b>
        {close && (
          <button aria-label="收起选择器" className="icon" onClick={close}>
            <X size={16} />
          </button>
        )}
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          if (q && (!data || data.some((r: Dict) => r.symbol === q))) void choose(q)
        }}
      >
        <input
          placeholder="搜索交易对、币种"
          aria-label="搜索完整交易对"
          value={q}
          onChange={(e) => {
            Q(e.target.value.toUpperCase().replace(/[\s/]/g, ''))
            T('all')
            A('any')
          }}
        />
      </form>
      <Options items={{ fav: '自选', recent: '最近', all: '全部', hot: '热门' }} value={tab} onChange={T} />
      {m !== 'cm' && (
        <Options
          items={{ any: '全部计价', USDT: 'USDT', USDC: 'USDC', other: '其他' }}
          value={asset}
          onChange={A}
        />
      )}
      <small>{tab === 'hot' ? '成交额前 20' : '按成交额排序'} · 最新价 / 24h</small>
      <Wait ready={data} error={error}>
        {rows.slice(0, tab === 'hot' ? 20 : n).map((r) => (
          <div key={r.symbol} className="pairline">
            <Favorite ctx={ctx} pair={r.symbol} />
            <button onClick={() => choose(r.symbol)}>
              <b>{r.symbol}</b>
              <span>{fmt(r.price)}</span>
              <span className={tone(r.change)}>{signed(r.change)}</span>
            </button>
          </div>
        ))}
        {!rows.length && <p>当前筛选没有交易对</p>}
        {tab !== 'hot' && rows.length > n && <button onClick={() => N(n + 80)}>更多交易对</button>}
      </Wait>
      {error && q && <button onClick={() => choose(q)}>手动核对 {q}</button>}
    </div>
  )
}

function Book({ t, fill, snap }: { t?: Dict; fill: (p: string) => void; snap?: Dict }) {
  const [expanded, expand] = useState(false)
  const bids = t?.bids.slice(0, expanded ? undefined : 8) ?? [],
    asks = t?.asks.slice(0, expanded ? undefined : 8) ?? []
  const sum = (l: string[][]) => l.reduce((x, r) => x + Number(r[1]), 0)
  const total = sum(bids) + sum(asks),
    ratio = total ? (sum(bids) * 100) / total : 0
  const max = Math.max(...bids.concat(asks).map((r: any) => Number(r[1])))
  const rows = (l: string[][], side: string) =>
    l.map(([p, v]) => (
      <button className={'level ' + side} key={p} onClick={() => fill(p)}>
        <i style={{ width: (100 * Number(v)) / max + '%' }} />
        <span>{fmt(p)}</span>
        <span>{+v < 1000 ? fmt(v) : compact(v)}</span>
      </button>
    ))
  const left = t?.next ? Math.max(0, Math.floor((t.next - Date.now()) / 1000)) : 0
  return (
    <aside className="depth21">
      {snap?.venue !== 'spot' && (
        <>
          <small>资金费率 / 倒计时</small>
          <div>
            {t?.rate != null && t.rate !== '' ? fmt(+t.rate * 100, 5) + '%' : '—'} /{' '}
            {left
              ? [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60]
                  .map((n) => String(n).padStart(2, '0'))
                  .join(':')
              : '—'}
          </div>
        </>
      )}
      <div className="between">
        <small>
          价格
          <br />
          {snap?.quote}
        </small>
        <small>
          数量
          <br />
          {snap?.unit}
        </small>
      </div>
      {t ? (
        <>
          {rows(asks.reverse(), 'neg')}
          <div className="mid21">
            <strong className={tone(t.change)}>{fmt(t.last)}</strong>
            {t.mark != null && <small>标记 {fmt(t.mark)}</small>}
          </div>
          {rows(bids, 'pos')}
          {Math.max(t.bids.length, t.asks.length) > 8 && (
            <button type="button" className="sub" onClick={() => expand((v) => !v)}>
              {expanded ? '收起盘口' : '展开全部档位'}
            </button>
          )}
          <div className="between">
            <span className="pos">{fmt(ratio, 1)}%</span>
            <span className="neg">{fmt(100 - ratio, 1)}%</span>
          </div>
          <div className="ratio">
            <i style={{ width: ratio + '%' }} />
          </div>
          <small>买卖深度 · 各 {Math.min(bids.length, asks.length)} 档</small>
        </>
      ) : (
        <p>等待有效盘口</p>
      )}
    </aside>
  )
}

function inferSymbolQuote(sym: string, cm: boolean): string {
  if (cm) return 'USD'
  const base = String(sym || '').trim().toUpperCase().split('_')[0]
  return (
    ['USDC', 'USDT', 'FDUSD', 'BFUSD', 'BTC', 'ETH', 'BNB'].find((q) => base.endsWith(q) && base.length > q.length) ||
    'USDT'
  )
}

function compactAccountError(err?: string): string {
  if (!err) return ''
  if (/-1003|请求受限|限流保护冷却中|Too much request weight|Way too many requests/i.test(err)) {
    return '币安 MCP 通道当前请求权重受限 (-1003)，实时盘口正常，账户余额稍后自动恢复'
  }
  return err
}

export function MobileTicket({
  ctx,
  tool,
  done,
  pick,
}: {
  ctx: Context
  tool: Dict
  done: (id: string) => void
  pick: (name: string) => void
}) {
  const { s, m, status, rev, nav } = ctx,
    venue = venueFor(m),
    spot = m === 'spot',
    cm = m === 'cm',
    test = testTools.includes(tool.name)
  const offline = !status.connected
  const init = nav.intent === 'reduce' && !test
  const ref = ctx.trialInput
  const prior = ref?.current
  const restore =
    !offline && !spot && !init && !test && prior?.venue === venue && prior.symbol === s ? prior : undefined
  const [pairs, P] = useState(false),
    [trialLev, setTrialLev] = useState(5),
    [depth, B] = useState(true),
    [close, C] = useState(init),
    [side, S] = useState(init && nav.side === 'LONG' ? 'SELL' : 'BUY'),
    [type, Y] = useState('LIMIT'),
    [price, F] = useState<string>(),
    [tif, I] = useState('GTC'),
    [unit, U] = useState<SizeUnit | 'percent'>(
      restore?.unit ?? (spot ? 'quote' : init ? 'quantity' : 'margin'),
    ),
    [value, V] = useState<string>(restore?.value ?? ''),
    [pct, R] = useState(0),
    [protect, H] = useState(false),
    [result, Z] = useState('')
  useEffect(() => {
    if (ref) ref.current = offline && !spot && value ? { venue, symbol: s, unit, value } : undefined
  }, [offline, venue, s, unit, value])
  const state = useData(offline ? 'publicRules' : 'snapshot', { venue, market: m, symbol: s }, spot ? 30000 : 18000, rev)
  const quotes = useData('tape', { market: m, symbol: s }, 1000, rev)
  const raw = state.data
  const valid = (d?: Dict) => d?.symbol === s && d.venue === venue
  const primary = valid(raw) && raw.account === status.account ? raw : undefined
  const fallback = useData(
    !offline && !primary && (state.error || raw) ? 'publicRules' : '',
    { venue, market: m, symbol: s },
    spot ? 30000 : 18000,
    rev,
  )
  const snap = primary ?? (valid(fallback.data) ? fallback.data : undefined)
  const trial = !spot && offline
  const multiple = trial
    ? trialLev
    : Number.isSafeInteger(primary?.leverage) && primary.leverage >= 1
      ? primary.leverage
      : trialLev
  const canSubmit = !offline && !tool.preview
  const t = quotes.data?.symbol === s ? quotes.data : undefined
  const ask = t?.asks?.[0]?.[0],
    bid = t?.bids?.[0]?.[0],
    best = side === 'BUY' ? ask : bid
  useEffect(() => {
    if (best && +best > 0 && price === undefined) F(new Decimal(best).toFixed())
  }, [best, price])
  const { send, panel, busy } = useSubmit((d) => {
    if (test) {
      Z(d.error || '官方测试单 · ' + d.status)
      return
    }
    done(d.id)
  })
  const fill = (p: string) => {
    if (!(+p > 0)) return
    Z('')
    F(new Decimal(p).toFixed())
    Y('LIMIT')
    R(0)
  }
  const reset = (u: SizeUnit | 'percent') => {
    V('')
    R(0)
    U(u)
    Z('')
  }
  const mode = (c: boolean, buy: boolean) => {
    C(c)
    S(buy ? 'BUY' : 'SELL')
    reset(spot ? (buy ? 'quote' : 'quantity') : c ? 'quantity' : 'margin')
  }
  const market = type === 'MARKET'
  const args = (dir: string): Dict => ({
    symbol: s,
    type,
    ...(market ? {} : { price, timeInForce: tif }),
    ...(spot
      ? { side: dir }
      : close
        ? exitParams(dir === 'SELL' ? 'LONG' : 'SHORT', snap?.hedge)
        : { side: dir, positionSide: snap?.hedge ? (dir === 'BUY' ? 'LONG' : 'SHORT') : 'BOTH' }),
  })
  const basis = {
    ...snap,
    ...(ask ? { ask } : {}),
    ...(bid ? { bid } : {}),
    leverage: multiple,
  }
  const realUnit = unit === 'percent' ? 'quantity' : unit
  function proportional(dir: string, n: number) {
    try {
      return PositionSizer.inputFromPercent(basis, args(dir), realUnit, n)
    } catch {
      return undefined
    }
  }
  const available = spot
    ? side === 'BUY'
      ? snap?.freeQuote
      : snap?.freeBase
    : close
      ? snap?.closable?.[side === 'SELL' ? 'LONG' : 'SHORT']
      : snap?.freeMargin
  const coin = spot ? (side === 'BUY' ? snap?.quote : snap?.base) : close ? snap?.unit : snap?.marginAsset
  const inferredQuote = inferSymbolQuote(s, cm)
  const quoteLabel = snap?.quote || inferredQuote
  const unitLabel = snap?.unit || (cm ? '张' : '')
  const marginLabel = snap?.marginAsset || inferredQuote
  const units: Dict = {
    ...(!spot && !close ? { margin: '初始保证金 · ' + marginLabel } : {}),
    quote:
      (spot ? (side === 'BUY' ? '支付金额' : '预计获得') : cm ? '合约面值' : '仓位金额') +
      ' · ' +
      quoteLabel,
    quantity: (cm ? '合约张数' : '数量') + (unitLabel ? ' · ' + unitLabel : ''),
    ...(close ? { percent: '可平比例 · %' } : {}),
  }
  const estimate = (dir: string, customValue = value, customPct = pct) => {
    const amount = unit === 'percent' ? proportional(dir, +customValue) : customValue
    try {
      if (!snap) {
        if (unit === 'quantity' && +customValue > 0 && (market || (price && +price > 0))) {
          const notional = !market && price ? new Decimal(price).mul(customValue).toFixed() : undefined
          return {
            size: {
              quantity: customValue,
              amount: notional,
              target: notional,
              minimum: undefined,
              warning: undefined,
              initial: undefined,
            },
            sizing: undefined,
          }
        }
        throw Error('等待交易规则与行情')
      }
      if (!amount || +amount <= 0) throw Error('请核对可用数量')
      const sizing = {
        value: customPct ? String(customPct) : unit === 'percent' ? customValue : amount,
        unit: customPct || unit === 'percent' ? ('percent' as const) : realUnit,
        leverage: multiple,
        marginType: snap.marginType,
      }
      const size = PositionSizer.convert(basis, args(dir), sizing)
      return { size, sizing }
    } catch (e) {
      return { error: msg(e) }
    }
  }
  const { size, error } = estimate(side)
  const marginAt = (leverage: number) =>
    snap && (!market || t || snap.ask || snap.bid)
      ? PositionSizer.previewInitial({ ...basis, leverage }, args(side), { unit: realUnit, value })
      : undefined
  const canSlide = canSubmit && Number(proportional(side, 100)) > 0
  const slide = (n: number) => {
    R(n)
    V(unit === 'percent' ? String(n) : proportional(side, n) || '')
  }
  const action = (dir: string) => {
    if (!canSubmit || busy) return
    let nextValue = value
    let nextPct = pct
    if (dir !== side && pct && unit !== 'percent') {
      const converted = proportional(dir, pct)
      if (converted) nextValue = converted
      else nextPct = 0
      V(nextValue)
      R(nextPct)
    }
    S(dir)
    Z('')
    const { size, sizing, error: estErr } = estimate(dir, nextValue, nextPct)
    if (!size) {
      if (estErr) Z(estErr)
      return
    }
    const orderArgs = sizing ? args(dir) : { ...args(dir), quantity: size.quantity }
    const get = async () => ({
      ...(await api('draft', {
        name: tool.name,
        account: status.account,
        args: orderArgs,
        ...(sizing ? { sizing: { ...sizing, expectedQty: size.quantity } } : {}),
      })),
      extra: status.extra,
    })
    void send(get)
  }
  const dual = !spot && !test
  const button = (dir: string, label: string, hint: string) => {
    const converted = dir !== side && pct && unit !== 'percent' ? proportional(dir, pct) : undefined
    const nextVal = dir !== side && pct && unit !== 'percent' ? (converted ?? value) : value
    const nextPct = dir !== side && pct && unit !== 'percent' && !converted ? 0 : pct
    const other = estimate(dir, nextVal, nextPct)
    const disabled = !canSubmit || busy || !nextVal || !other.size
    return (
      <button
        className={'order21 ' + (dir === 'BUY' ? 'buy21' : 'sell21')}
        disabled={disabled}
        key={dir}
        onClick={() => action(dir)}
      >
        <b>{test ? '复核官方测试单' : label}</b>
        {!test && hint && <span>{hint}</span>}
      </button>
    )
  }
  return (
    <>
      <div className="between">
        <div className="pairTitle">
          <button onClick={() => P(!pairs)} aria-expanded={pairs}>
            {s}
            {!spot && <small>{!cm || s.endsWith('PERP') ? '永续' : '交割'}</small>}
            <ChevronDown size={15} />
          </button>
          <Favorite ctx={ctx} pair={s} />
        </div>
        <div className="row">
          <span className={tone(t?.change)}>{signed(t?.change)}</span>
          <button className="icon" onClick={() => B(!depth)} aria-label="展开或收起盘口">
            <ChevronsUpDown size={16} />
          </button>
        </div>
      </div>
      {pairs && (
        <PairList
          ctx={{ ...ctx, nav: { ...ctx.nav, name: test ? tool.name : undefined } }}
          close={() => P(false)}
        />
      )}
      {test && <div className="warn">官方测试单 · {tool.name} · 不进入撮合</div>}
      {!t && <small>{compactAccountError(quotes.error) || '正在读取盘口…'}</small>}
      {(primary || t) && (
        <small>
          {primary && '账户 ' + new Date(primary.ts).toLocaleTimeString()}
          {t && (primary ? ' · ' : '') + '盘口 ' + new Date(t.ts).toLocaleTimeString()}
          {quotes.error
            ? ' · 盘口更新失败，显示上次数据'
            : primary?.staleAccountNotice
              ? ' · ' + primary.staleAccountNotice
              : state.error && primary
                ? ' · 余额更新受限，显示上次数据'
                : ''}
        </small>
      )}
      <div className={'sheet21 ' + (depth ? '' : 'fold21')}>
        <div className="left21">
          {offline && !spot ? (
            <div className="options">
              <button aria-pressed="true">开仓</button>
              <button disabled title="连接后查看可平仓位">
                平仓
              </button>
            </div>
          ) : (
            <Options
              value={spot ? side : close ? 'close' : 'open'}
              items={spot ? { BUY: '买入', SELL: '卖出' } : { open: '开仓', close: '平仓' }}
              onChange={(x) => mode(x === 'close', x === 'BUY' || x === 'open')}
            />
          )}
          {!spot && (
            <ContractSettings
              key={[trial, multiple, snap?.marginType].join('/')}
              ctx={ctx}
              snap={snap}
              trial={trial}
              multiple={multiple}
              setTrial={setTrialLev}
              estimate={close ? undefined : marginAt}
            />
          )}
          {!spot && !offline && !primary?.leverage && (
            <small>
              {compactAccountError(state.error) ||
                '未读取到账户杠杆，暂按 ' + multiple + '× 换算，可点击上方调整实盘杠杆'}
            </small>
          )}
          {spot && !offline && !primary && state.error && <small>{compactAccountError(state.error)}</small>}
          {dual && (
            <Options
              value={side}
              items={close ? { SELL: '平多', BUY: '平空' } : { BUY: '做多', SELL: '做空' }}
              onChange={(dir) => {
                S(dir)
                if (pct && unit !== 'percent') {
                  const converted = proportional(dir, pct)
                  if (converted) V(converted)
                  else R(0)
                }
              }}
            />
          )}
          <select
            aria-label="委托类型"
            value={type}
            onChange={(e) => {
              Z('')
              Y(e.target.value)
              R(0)
            }}
          >
            <option value="LIMIT">限价单</option>
            <option value="MARKET">市价单</option>
          </select>
          {!market ? (
            <div className="price21">
              <label>
                <small>价格 {snap?.quote}</small>
                <input
                  inputMode="decimal"
                  aria-label="委托价格"
                  value={price ?? ''}
                  onChange={(e) => {
                    F(e.target.value)
                    Z('')
                    R(0)
                  }}
                />
              </label>
              <button disabled={!best} onClick={() => fill(best)}>
                最优价
              </button>
            </div>
          ) : (
            <small>按当前对手价估算，实际成交价可能变化。</small>
          )}
          <Wait
            ready={snap || !offline}
            error={(!snap && compactAccountError(fallback.error || state.error || (raw ? '账户快照已过期' : ''))) || ''}
          >
            <label className="amount21">
              <select aria-label="下单单位" value={unit} onChange={(e) => reset(e.target.value as any)}>
                {Object.entries(units).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <input
                aria-label="下单金额或数量"
                inputMode="decimal"
                placeholder="0.00"
                value={value}
                onChange={(e) => {
                  V(e.target.value)
                  R(0)
                  Z('')
                }}
              />
            </label>
            {!spot && !close && <Principal snap={snap} lev={multiple} calc={marginAt(multiple)} />}
            {!offline && (
              <>
                <div className="slider21">
                  <input
                    aria-label="下单比例"
                    disabled={!canSlide}
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={pct}
                    onChange={(e) => slide(+e.target.value)}
                  />
                  <div className="between">
                    {[25, 50, 75, 100].map((n) => (
                      <button key={n} disabled={!canSlide} aria-pressed={pct === n} onClick={() => slide(n)}>
                        {n}%
                      </button>
                    ))}
                  </div>
                </div>
                <div className="data21">
                  <span>{close ? '可平' : '可用'}</span>
                  <b>
                    {fmt(available)} {coin}
                  </b>
                </div>
                {!canSlide && (
                  <small>
                    {close ? '无可靠可平量' : spot ? '无可用余额或价格' : '未取得可靠可开量，可手填金额'}
                  </small>
                )}
              </>
            )}
            <div className="between">
              {!test && !offline && (
                <button className="sub" onClick={() => H(!protect)}>
                  止盈 / 止损 ▾
                </button>
              )}
              {!market && (
                <select aria-label="有效方式" value={tif} onChange={(e) => I(e.target.value)}>
                  {['GTC', 'IOC', 'FOK'].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              )}
            </div>
            {protect && (
              <div className="setting21">
                {spot ? (
                  <>
                    <button onClick={() => pick('spot.orderListOtoco')}>组合下单 OTOCO</button>
                    <button onClick={() => pick('spot.orderListOco')}>双向保护 OCO</button>
                  </>
                ) : (
                  <>
                    <small>保护单需有可平持仓，单独确认。请在条件单中核实状态。</small>
                    <button
                      onClick={() =>
                        ctx.go('交易', {
                          intent: 'protect',
                          side: (close ? side === 'SELL' : side === 'BUY') ? 'LONG' : 'SHORT',
                        })
                      }
                    >
                      设置独立保护单
                    </button>
                  </>
                )}
              </div>
            )}
            <div className="calc21">
              {cm && <small>每张面值 {snap?.contractSize} USD</small>}
              {size ? (
                <>
                  {[
                    [spot ? '目标金额' : '目标仓位', size.target, snap?.quote],
                    [market ? '估计金额' : '实际委托', size.amount, snap?.quote],
                    ['预计数量', size.quantity, snap?.unit],
                  ].map(([k, x, u]) => (
                    <div className="data21" key={k}>
                      <span>{k}</span>
                      <b>
                        {fmt(x, 12)} {u}
                      </b>
                    </div>
                  ))}
                  {size.minimum && <small>最低需 {size.minimum} · 未含手续费</small>}
                  {size.warning && <small className="warn">{size.warning}</small>}
                  {!spot && !close && snap?.freeMargin == null && (
                    <small className="warn">未获取到可用保证金</small>
                  )}
                  {!spot && !close && size.initial != null && +size.initial > +snap?.freeMargin && (
                    <small className="warn">预计保证金不足</small>
                  )}
                  {!spot && close && Number(size.quantity) > +available && (
                    <small className="warn">超过可平数量 {available}</small>
                  )}
                  {!spot &&
                    !close &&
                    Number(size.quantity) > +snap?.maxOpen?.[side === 'BUY' ? 'LONG' : 'SHORT'] && (
                      <small className="warn">
                        最大可开 {snap?.maxOpen?.[side === 'BUY' ? 'LONG' : 'SHORT']}
                      </small>
                    )}
                  {spot && Number(side === 'BUY' ? size.amount : size.quantity) > +available && (
                    <small className="warn">预计可用余额不足</small>
                  )}
                </>
              ) : value && error ? (
                <small className="neg">{error}</small>
              ) : (
                <small>
                  最小数量 {fmt(snap?.minQty)} {snap?.unit}
                  {snap?.minNotional && !close ? ' · 最低 ' + fmt(snap.minNotional) + ' ' + snap.quote : ''}
                </small>
              )}
            </div>
            {!spot && !close && !snap?.hedge && (snap?.held?.LONG || snap?.held?.SHORT) && (
              <small className="warn">单向持仓 · 反向委托可能减仓、平仓或反向开仓。</small>
            )}
            {offline ? (
              <button className="accent" onClick={() => ctx.go('设置')}>
                连接账户后交易
              </button>
            ) : dual ? (
              <>
                {button(close ? 'SELL' : 'BUY', close ? '平多' : '开多', close ? '卖出' : '看涨')}
                {button(close ? 'BUY' : 'SELL', close ? '平空' : '开空', close ? '买入' : '看跌')}
              </>
            ) : (
              button(side, side === 'BUY' ? '买入' : '卖出', s)
            )}
            {result && <small role="status">{result}</small>}
            {panel}
          </Wait>
        </div>
        {depth && <Book t={t} snap={snap} fill={fill} />}
      </div>
    </>
  )
}
