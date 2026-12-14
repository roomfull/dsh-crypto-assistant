import { testTools } from '../shared/orders'
import React, { useState, useEffect, useRef } from 'react'
import { MobileTicket } from './mobile'
import { Account } from './trading'
import { Decimal as D } from 'decimal.js'
import { type Dict, msg } from '../shared/model'
import {
  venueFor,
  venues,
  PositionSizer,
  exitParams,
  isExit,
  decimalInput,
  isSingleCancel,
  isOrderTool,
  truthy,
} from '../shared/orders'
import { type Context, api, KV, fmt, time, useData, Wait, Login, Options } from './shared'
import { Directory, Definition, Fields, Field, caption, enums } from './fields'
import { OrderCard, Ratio, useSubmit } from './cards'

const primary = [
  'workingTimeInForce',
  'pendingAboveTimeInForce',
  'pendingBelowTimeInForce',
  'aboveTimeInForce',
  'belowTimeInForce',
  'symbol',
  'asset',
  'type',
  'amount',
  'side',
  'quantity',
  'quoteOrderQty',
  'price',
  'triggerPrice',
  'stopPrice',
  'workingType',
  'positionSide',
  'timeInForce',
  'closePosition',
  'reduceOnly',
  'interval',
  'orderId',
  'algoId',
  'startTime',
  'endTime',
  'limit',
  'abovePrice',
  'belowPrice',
  'aboveStopPrice',
  'belowStopPrice',
  'pendingAboveStopPrice',
  'pendingBelowStopPrice',
  'pendingBelowType',
  'pendingAbovePrice',
  'pendingBelowPrice',
]
const common = /^(spot|futures_coin|futures_usds)\.(newOrder|newAlgoOrder)$/
function initial(ctx: Context, t: Dict) {
  const p = t.inputSchema.properties ?? {}
  const a: Dict = p.symbol ? { symbol: ctx.s } : {}
  if (!common.test(t.name)) return a
  const protect =
    (ctx.nav.intent === 'protect' && t.name.startsWith('futures_coin.')) || t.name.endsWith('.newAlgoOrder')
  const side = ctx.nav.side === 'LONG' ? 'SELL' : 'BUY'
  return {
    ...a,
    side,
    type: protect ? 'STOP_MARKET' : 'LIMIT',
    ...(protect ? {} : { timeInForce: 'GTC' }),
    ...(p.algoType ? { algoType: 'CONDITIONAL' } : {}),
  }
}
function Trigger({
  ctx,
  field,
  values,
  snap,
  change,
}: {
  ctx: Context
  field: string
  values: Dict
  snap: Dict
  change: (k: string, v: any) => void
}) {
  const [pct, P] = useState('')
  const entry = ctx.nav.entry
  if (!(decimalInput(entry) && decimalInput(snap?.tick))) return null
  const sign = (values.side === 'SELL' ? 1 : -1) * (String(values.type).startsWith('TAKE') ? 1 : -1)
  return (
    <label>
      距离入场价的变动（%，不含杠杆）
      <div className="row">
        <input inputMode="decimal" placeholder="例如 5" value={pct} onChange={(e) => P(e.target.value)} />
        <button
          type="button"
          disabled={!decimalInput(pct)}
          onClick={() => {
            const price = new D(entry)
              .times(new D(pct).mul(sign).div(100).plus(1))
              .div(snap.tick)
              .round()
              .mul(snap.tick)
            if (price.gt(0)) change(field, price.toFixed())
          }}
        >
          换算触发价
        </button>
      </div>
    </label>
  )
}
export function SchemaForm({
  ctx,
  tool,
  previous,
  done,
}: {
  ctx: Context
  tool: Dict
  previous?: Dict
  done: (id: string) => void
}) {
  const name = tool.name
  const venue = name.split('.')[0],
    spot = venue === 'spot',
    pro = common.test(name),
    scheme = tool.inputSchema,
    props = scheme.properties ?? {}
  const [a, A] = useState<Dict>(() => previous?.args ?? initial(ctx, tool))
  const replacement = useRef<string | undefined>(previous?.id)
  const [ratio, P] = useState(0),
    [result, R] = useState<any>(),
    [err, E] = useState(''),
    [loading, L] = useState(false)
  const [closing, C] = useState(
    !!(
      ctx.nav.intent === 'reduce' ||
      ctx.nav.intent === 'protect' ||
      name.endsWith('.newAlgoOrder') ||
      (previous && isExit(a))
    ),
  )
  const [pair, S] = useState(a.symbol)
  useEffect(() => {
    const id = setTimeout(() => S(a.symbol), 350)
    return () => clearTimeout(id)
  }, [a.symbol])
  const blocked = !!tool.internal
  const isCancel = isSingleCancel(name)
  const isOrder = isOrderTool(name)
  const isExplicitWrite =
    isCancel ||
    isOrder ||
    tool.annotations?.readOnlyHint === false ||
    tool.annotations?.destructiveHint === true
  const read = !!tool.readOnly && !isExplicitWrite
  const dualAction = !blocked && !read && !isExplicitWrite
  const active = pro && !blocked && !read && pair && pair === a.symbol
  const { data: raw, error } = useData(active ? 'snapshot' : '', { venue, symbol: pair }, 10000, ctx.rev)
  const snap = active && raw?.symbol === a.symbol && raw.account === ctx.status.account ? raw : undefined
  const hedge = snap?.hedge
  const nativeSide = (side: string, close: boolean) => {
    if (spot) return { side }
    const dir = side === 'BUY' ? (close ? 'SHORT' : 'LONG') : close ? 'LONG' : 'SHORT'
    return close
      ? {
          ...exitParams(dir, !!hedge),
          ...(hedge || truthy(a.closePosition) ? { reduceOnly: undefined } : {}),
        }
      : { side, positionSide: hedge ? dir : 'BOTH', reduceOnly: undefined, closePosition: undefined }
  }
  useEffect(() => {
    if (!spot && pro && hedge != null && !previous) A((old) => ({ ...old, ...nativeSide(old.side, closing) }))
  }, [hedge, closing])
  const change = (key: string, value: any) => {
    P(0)
    E('')
    A((prev) => {
      const next: Dict = { ...prev, [key]: value }
      if (key === 'symbol' && value !== prev.symbol && pro) {
        for (const field of [
          'quantity',
          'price',
          'quoteOrderQty',
          'triggerPrice',
          'stopPrice',
          'activationPrice',
          'activatePrice',
          'closePosition',
          'icebergQty',
        ])
          delete next[field]
        if (closing && !spot && hedge === false) next.reduceOnly = 'true'
      }
      if (key === 'type' && pro) {
        for (const k of [
          'stopPrice',
          'triggerPrice',
          'trailingDelta',
          'price',
          'timeInForce',
          'priceMatch',
          'closePosition',
          'activationPrice',
          'activatePrice',
          'callbackRate',
          'quoteOrderQty',
        ])
          delete next[k]
        if (
          ['LIMIT', 'STOP', 'TAKE_PROFIT_LIMIT', 'STOP_LOSS_LIMIT'].includes(value) ||
          (value === 'TAKE_PROFIT' && !spot)
        )
          next.timeInForce = 'GTC'
        if (!spot && closing && hedge === false) next.reduceOnly = 'true'
      }
      if (key === 'quantity' && value != null) delete next.quoteOrderQty
      if (key === 'quoteOrderQty' && value != null) delete next.quantity
      if (key === 'closePosition' && pro) {
        if (truthy(value)) {
          delete next.quantity
          delete next.reduceOnly
        } else if (closing && hedge === false) next.reduceOnly = 'true'
      }
      return next
    })
  }
  const { busy, send, panel } = useSubmit((d) => done(d.id))
  const field = (k: string) => {
    let schema = props[k]
    if (!schema) return null
    if (k === 'type' && venue === 'futures_usds' && Array.isArray(schema.enum))
      schema = {
        ...schema,
        enum: schema.enum.filter((type: string) =>
          name.endsWith('.newAlgoOrder') ? /STOP|TAKE_PROFIT/.test(type) : !/STOP|TAKE_PROFIT/.test(type),
        ),
      }
    if (k === 'closePosition' && !schema.enum) schema = { ...schema, enum: ['true', 'false'] }
    return (
      <Field
        key={k}
        field={k}
        schema={schema}
        value={a[k]}
        required={scheme.required?.includes(k)}
        update={(v) => change(k, v)}
      />
    )
  }
  const trigger = props.triggerPrice ? 'triggerPrice' : 'stopPrice'
  const condition = /STOP|TAKE_PROFIT/.test(a.type ?? '') && a.type !== 'TRAILING_STOP_MARKET'
  const price =
    ['LIMIT', 'LIMIT_MAKER', 'STOP', 'TAKE_PROFIT_LIMIT', 'STOP_LOSS_LIMIT'].includes(a.type) ||
    (a.type === 'TAKE_PROFIT' && !spot)
  const skip = pro
    ? [
        'symbol',
        'side',
        'type',
        'timeInForce',
        'price',
        'quantity',
        'quoteOrderQty',
        'triggerPrice',
        'stopPrice',
        'closePosition',
        'reduceOnly',
        'positionSide',
        'algoType',
      ]
    : []
  const closeAll = truthy(a.closePosition)
  const basis = snap && a.side && PositionSizer.basis(snap, a, closing)
  const setRatio = (n: number) => {
    if (!basis) return
    const size = PositionSizer.size(basis, n)
    change(
      spot && a.side === 'BUY' && a.type === 'MARKET' ? 'quoteOrderQty' : 'quantity',
      n ? size.quantity : undefined,
    )
    P(n)
  }
  const valid = !JSON.stringify(a).includes('"__invalidJSON"')
  const requestQuery = async () => {
    if (blocked || !valid || busy || loading) return
    E('')
    L(true)
    R(undefined)
    try {
      R(await api('readTool', { name, args: a }))
    } catch (e) {
      E(msg(e))
    } finally {
      L(false)
    }
  }
  const requestWrite = async () => {
    if (blocked || !valid || busy || loading) return
    E('')
    await send(async () => {
      const draft = await api('draft', {
        name,
        args:
          ratio && ['LIMIT', 'MARKET'].includes(a.type) && name.endsWith('.newOrder')
            ? { ...a, quantity: undefined, quoteOrderQty: undefined }
            : a,
        sizing:
          ratio && ['LIMIT', 'MARKET'].includes(a.type) && name.endsWith('.newOrder')
            ? {
                unit: 'percent',
                value: String(ratio),
                leverage: snap?.leverage,
                marginType: snap?.marginType,
              }
            : undefined,
        config: !spot && pro && snap ? { leverage: snap.leverage, marginType: snap.marginType } : undefined,
        account: ctx.status.account,
        replace: replacement.current,
      })
      replacement.current = draft.id
      return { ...draft, extra: ctx.status.extra }
    })
  }
  const text = read
    ? '查询'
    : isCancel
      ? '撤销此单'
      : isOrder
        ? pro
          ? (spot ? '' : closing ? '平仓 · ' : '开仓 · ') + (enums[a.side] || '提交') + ' ' + a.symbol
          : '提交订单'
        : '生成确认提交'
  return (
    <div className="bnStack">
      <div className="between">
        <b>{caption(name)}</b>
        <small>{name}</small>
      </div>
      {blocked && <Definition tool={tool} ctx={ctx} />}
      {!blocked && (
        <>
          {pro && (
            <>
              {field('symbol')}
              {snap && (
                <div className="bnTape">
                  {(['bid', 'ask'] as const).map((key) => (
                    <button
                      className={key === 'bid' ? 'bnGreen' : 'bnRed'}
                      key={key}
                      disabled={!price}
                      onClick={() => change('price', snap[key])}
                    >
                      <small>{key === 'bid' ? '买一' : '卖一'}</small>
                      <b>{fmt(snap[key])}</b>
                    </button>
                  ))}
                </div>
              )}
              {error && <small role="alert">{error}。可手填，提交前重新校验。</small>}
              {!spot && (
                <div className="between">
                  <Options
                    items={{ open: '开仓', close: '平仓' }}
                    value={closing ? 'close' : 'open'}
                    onChange={(v) => {
                      C(v === 'close')
                      P(0)
                      A({ ...a, ...nativeSide(a.side, v === 'close'), quantity: undefined })
                    }}
                  />
                  <small>{hedge == null ? '未读到持仓模式（按当前参数直发）' : hedge ? '双向持仓' : '单向持仓'}</small>
                </div>
              )}
              <div className="two">
                {['BUY', 'SELL'].map((side) => (
                  <button
                    key={side}
                    className={'bnSide ' + (side === 'BUY' ? 'bnGreen' : 'bnRed')}
                    aria-pressed={side === a.side}
                    onClick={() => {
                      P(0)
                      A({ ...a, ...nativeSide(side, closing), quantity: undefined, quoteOrderQty: undefined })
                    }}
                  >
                    {spot
                      ? enums[side]
                      : closing
                        ? side === 'BUY'
                          ? '买入平空'
                          : '卖出平多'
                        : side === 'BUY'
                          ? '买入开多'
                          : '卖出开空'}
                  </button>
                ))}
              </div>
              {snap &&
                (spot ? (
                  <KV
                    values={{
                      [snap.base + ' 可用']: fmt(snap.freeBase),
                      [snap.quote + ' 可用']: fmt(snap.freeQuote),
                    }}
                  />
                ) : (
                  <KV
                    values={
                      closing
                        ? {
                            ['可平多 · ' + snap.unit]: snap.closable.LONG,
                            ['可平空 · ' + snap.unit]: snap.closable.SHORT,
                          }
                        : {
                            ['可开多 · ' + snap.unit]: snap.maxOpen.LONG,
                            ['可开空 · ' + snap.unit]: snap.maxOpen.SHORT,
                          }
                    }
                  />
                ))}
              {field('type')}
              {venue === 'futures_usds' && name.endsWith('.newOrder') && condition && (
                <p className="warn">U 本位条件单请切换到「止盈止损」原生工具。</p>
              )}
              {condition && (
                <>
                  {field(trigger)}
                  <Trigger ctx={ctx} values={a} snap={snap} field={trigger} change={change} />
                  {!spot &&
                    closing &&
                    ['STOP_MARKET', 'TAKE_PROFIT_MARKET'].includes(a.type) &&
                    field('closePosition')}
                </>
              )}
              {price && (
                <div className="two">
                  {field('price')}
                  {a.type !== 'LIMIT_MAKER' && field('timeInForce')}
                </div>
              )}
              {!closeAll ? (
                <>
                  {field('quantity')}
                  {spot && a.type === 'MARKET' && field('quoteOrderQty')}
                  <Ratio value={ratio} disabled={!basis || !+basis.available} change={setRatio} />
                  <small>
                    {basis
                      ? (ratio ? ratio + '% · ' : '') +
                        basis.source +
                        ' ' +
                        fmt(basis.available) +
                        ' ' +
                        basis.unit
                      : '没有可靠的比例基数，请手动填写数量。'}
                  </small>
                  {decimalInput(a.price) && decimalInput(a.quantity) && venue !== 'futures_coin' && (
                    <div className="between">
                      <small>预计名义金额</small>
                      <b>
                        {fmt(new D(a.price).mul(a.quantity).toFixed())} {snap?.quote}
                      </b>
                    </div>
                  )}
                </>
              ) : (
                <p className="warn">触发时将平掉该方向当时的全部仓位，包括后续新增部分。</p>
              )}
              {!spot && (
                <small>
                  positionSide {a.positionSide || '—'} · reduceOnly {a.reduceOnly ?? '未发送'}{' '}
                  {a.algoType || ''}
                </small>
              )}
            </>
          )}
          <Fields
            schema={scheme}
            values={a}
            change={change}
            skip={skip}
            primary={
              pro
                ? ['workingType', 'activationPrice', 'activatePrice', 'callbackRate'].filter((k) =>
                    condition ? k === 'workingType' : a.type === 'TRAILING_STOP_MARKET',
                  )
                : primary
            }
          />
          {name.includes('orderList') && (
            <p>原生组合订单由交易所管理。请逐项核对主单和待生效订单，主单部分成交不代表保护单已生效。</p>
          )}
          {snap && <small>账户更新于 {new Date(snap.ts).toLocaleTimeString()}</small>}
          {!spot && !closing && !hedge && snap?.held?.[a.side === 'SELL' ? 'LONG' : 'SHORT'] && (
            <div className="warn">反向委托成交可能减仓、平仓或反向开仓。</div>
          )}
          {dualAction ? (
            <div className="two">
              <button disabled={!valid || busy || loading} onClick={requestQuery}>
                {loading ? '查询中…' : '直接查询'}
              </button>
              <button className="accent" disabled={!valid || busy || loading} onClick={requestWrite}>
                生成确认提交
              </button>
            </div>
          ) : (
            <button
              className={'accent bnSubmit ' + (pro && a.side === 'SELL' ? 'sell' : '')}
              disabled={!valid || busy || loading}
              onClick={read ? requestQuery : requestWrite}
            >
              {loading ? '查询中…' : text}
            </button>
          )}
          {!read && (
            <small>
              {isCancel
                ? '单击撤销该笔委托'
                : isOrder && !ctx.status.extra
                  ? '二次确认已关闭，点击将直接提交。'
                  : '提交前将在插件内复核。'}
            </small>
          )}
          {err && (
            <p role="alert" className="warn">
              {err}
            </p>
          )}
          {panel}
          <details>
            <summary>待发送原生参数</summary>
            <pre>{JSON.stringify(a, null, 2)}</pre>
          </details>
          <Definition tool={tool} ctx={ctx} />
          {result !== undefined && (
            <details open>
              <summary>原生查询结果</summary>
              {name.endsWith('DownloadLinkById') &&
                typeof result?.url === 'string' &&
                /^https:\/\//i.test(result.url) && (
                  <div className="row">
                    <a href={result.url} target="_blank" rel="noreferrer">
                      下载报表
                    </a>
                    <button
                      onClick={() => ctx.run(() => navigator.clipboard.writeText(result.url), '链接已复制')}
                    >
                      复制链接
                    </button>
                  </div>
                )}
              <pre>{JSON.stringify(result, null, 2)}</pre>
            </details>
          )}
        </>
      )}
    </div>
  )
}
export function Trade(ctx: Context) {
  const { status, nav, m, go } = ctx
  const v = venueFor(m),
    protect = nav.intent === 'protect'
  const [name, N] = useState(
    nav.name || (v === 'futures_usds' && protect ? v + '.newAlgoOrder' : v + '.newOrder'),
  )
  const [advanced, A] = useState(false)
  const [directory, B] = useState(!!nav.directory)
  const [id, I] = useState(nav.id || '')
  const [edit, E] = useState(!!nav.edit)
  const prev = useData(id && edit ? 'getDraft' : '', { id }, 0)
  const target = edit && id ? prev.data?.name : name
  const { data: t, error } = useData(
    status.connected && target && !directory ? 'schema' : '',
    { name: target },
    0,
    status.revision,
  )
  const pick = (next: string) => {
    A(false)
    if (protect) {
      go('交易', { name: next })
      return
    }
    const prefix = next.split('.')[0]
    if (Object.hasOwn(venues, prefix) && prefix !== v) {
      ctx.go('交易', {
        market: prefix === 'spot' ? 'spot' : prefix === 'futures_coin' ? 'cm' : 'um',
        name: next,
      })
      return
    }
    I('')
    E(false)
    B(false)
    N(next)
  }
  if (!status.connected) {
    if (!status.version || id || directory || protect || nav.name || nav.intent) return <Login {...ctx} />
    return (
      <>
        <div className="between">
          <small>公开行情试算 · 未连接账户</small>
          <button className="sub" onClick={() => go('设置')}>
            连接账户
          </button>
        </div>
        <MobileTicket ctx={ctx} tool={{ name: 'public' }} done={() => {}} pick={() => {}} />
      </>
    )
  }
  const choices: Dict = {
    [v + '.newOrder']: '普通下单',
    ...(v === 'spot'
      ? {
          'spot.orderListOco': 'OCO',
          'spot.orderListOtoco': 'OTOCO',
          'spot.orderTest': '测试单',
          'spot.sorOrderTest': 'SOR 测试单',
        }
      : v === 'futures_usds'
        ? { 'futures_usds.newAlgoOrder': '止盈止损', 'futures_usds.testOrder': '测试单' }
        : {}),
  }
  const simple = !advanced && !protect && !id && !directory && [v + '.newOrder', ...testTools].includes(name)
  if (simple)
    return (
      <>
        {(!t || t.internal) && (
          <small>{error || (t ? '当前授权未提供该交易工具。' : '正在同步下单工具…')}</small>
        )}
        <MobileTicket
          key={name}
          ctx={ctx}
          tool={t && !t.internal ? t : { name, preview: true }}
          done={I}
          pick={pick}
        />
        <details className="advanced21">
          <summary>高级 · 原生工具与测试单</summary>
          <Options items={choices} value={name} onChange={pick} />
          <div className="row">
            <button onClick={() => B(true)}>原生工具 · {status.count}</button>
            <button onClick={() => A(true)}>完整参数</button>
          </div>
        </details>
        <Account {...ctx} inline />
      </>
    )
  return (
    <>
      <div className="between">
        <b>{directory ? '工具目录' : venues[v] + '交易'}</b>
        <button
          className="sub"
          onClick={() => {
            B(!directory)
            I('')
            E(false)
          }}
        >
          {directory ? '返回交易' : '原生工具 · ' + status.count}
        </button>
      </div>
      {directory ? (
        <Directory ctx={ctx} pick={pick} />
      ) : (
        <>
          {!edit && <Options items={choices} value={name} onChange={pick} />}
          {id && !edit ? (
            <>
              <OrderCard id={id} edit={() => E(true)} />
              <button onClick={() => pick(name)}>新建操作</button>
            </>
          ) : (
            <Wait ready={t} error={prev.error || error}>
              {t && (
                <SchemaForm
                  key={[target, id, nav.intent].join('/')}
                  ctx={ctx}
                  tool={t}
                  previous={prev.data}
                  done={(id) => {
                    I(id)
                    E(false)
                  }}
                />
              )}
            </Wait>
          )}
        </>
      )}
    </>
  )
}
