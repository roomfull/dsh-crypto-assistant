import React, { useEffect, useState } from 'react'
import { type Dict } from '../shared/model'
import { venues } from '../shared/orders'
import zh from './zh.json'
import { type Context, Wait, api, useData, time } from './shared'
export function toolMode(v: Dict): 'internal' | 'read' | 'write' | 'open' {
  if (v.internal) return 'internal'
  if (v.readOnly) return 'read'
  if (v.annotations?.readOnlyHint === false || v.annotations?.destructiveHint === true) return 'write'
  return 'open'
}
export const modeLabels: Record<string, string> = {
  read: '只读查询',
  write: '需确认写入',
  open: '原生工具',
  internal: '仅插件内部',
}
export const groups: Dict = {
  ...venues,
  margin: '杠杆',
  wallet: '钱包',
  analysis: '分析',
  convert: '闪兑',
  sub_account: '子账户',
}
export function caption(name: string) {
  const [group, k] = name.split('.')
  return [groups[group], Object.hasOwn(zh, k) ? (zh as Dict)[k] : k || name].filter(Boolean).join(' · ')
}
const titles: Dict = {
  symbol: '交易对',
  symbols: '交易对列表',
  side: '方向',
  type: '类型',
  price: '价格',
  quantity: '数量',
  timeInForce: '有效方式',
  quoteOrderQty: '计价金额',
  newClientOrderId: '客户订单编号',
  origClientOrderId: '原客户订单编号',
  orderId: '委托编号',
  recvWindow: '接收窗口（毫秒）',
  positionSide: '持仓方向',
  positionAmt: '仓位数量',
  reduceOnly: '只减仓',
  closePosition: '触发时全平',
  priceProtect: '价格保护',
  workingType: '触发价格源',
  triggerPrice: '触发价',
  stopPrice: '触发价',
  activationPrice: '激活价格',
  activatePrice: '激活价格',
  callbackRate: '回调比例',
  algoType: '条件类型',
  algoId: '条件单编号',
  clientAlgoId: '客户条件单编号',
  leverage: '杠杆倍数',
  marginType: '保证金模式',
  asset: '资产',
  amount: '金额',
  limit: '返回条数',
  startTime: '开始时间',
  endTime: '结束时间',
  interval: '周期',
  pair: '交易对',
  orderListId: '组合单编号',
  priceMatch: '价格匹配',
  newOrderRespType: '回报类型',
  strategyId: '策略编号',
  strategyType: '策略类型',
  icebergQty: '冰山可见数量',
  trailingDelta: '跟踪幅度',
  selfTradePreventionMode: '自成交保护',
  goodTillDate: '有效截止时间',
  quoteId: '报价编号',
  limitPrice: '限价',
  baseAsset: '基础资产',
  quoteAsset: '计价资产',
  baseAmount: '基础数量',
  quoteAmount: '计价数量',
  isIsolated: '是否逐仓',
  sideEffectType: '借还方式',
  fromAsset: '转出币种',
  toAsset: '转入币种',
  fromAmount: '转出数量',
  toAmount: '转入数量',
  walletType: '钱包类型',
  omitZeroBalances: '忽略零余额',
  aboveType: '上方订单类型',
  belowType: '下方订单类型',
  abovePrice: '上方委托价',
  belowPrice: '下方委托价',
  aboveStopPrice: '上方触发价',
  belowStopPrice: '下方触发价',
  workingSide: '主单方向',
  workingPrice: '主单价格',
  workingQuantity: '主单数量',
  workingTimeInForce: '主单有效期',
  pendingSide: '待生效方向',
  pendingQuantity: '待生效数量',
  pendingAboveType: '待生效上方类型',
  pendingBelowType: '待生效下方类型',
  pendingAboveStopPrice: '待生效上方触发价',
  pendingBelowStopPrice: '待生效下方触发价',
  pendingAbovePrice: '待生效上方价格',
  pendingBelowPrice: '待生效下方价格',
  fromSymbol: '转出交易对',
  toSymbol: '转入交易对',
}
export const enums: Dict = {
  BUY: '买入',
  SELL: '卖出',
  LIMIT: '限价',
  LIMIT_MAKER: '只挂单',
  MARKET: '市价',
  GTC: '持续有效',
  GTX: '只挂单',
  IOC: '立即成交并撤余量',
  FOK: '立即全部成交',
  GTD: '指定期限',
  STOP_LOSS: '止损市价',
  STOP_LOSS_LIMIT: '止损限价',
  STOP_MARKET: '止损市价',
  STOP: '止损限价',
  TAKE_PROFIT: '止盈',
  TAKE_PROFIT_MARKET: '止盈市价',
  TAKE_PROFIT_LIMIT: '止盈限价',
  TRAILING_STOP_MARKET: '跟踪止损',
  BOTH: '单向',
  LONG: '多仓',
  SHORT: '空仓',
  MARK_PRICE: '标记价',
  CONTRACT_PRICE: '最新价',
  ISOLATED: '逐仓',
  CROSSED: '全仓',
  true: '是',
  false: '否',
}
export function translated(k: string) {
  return Object.hasOwn(titles, k) ? titles[k] : k
}
export function Field({
  field,
  schema,
  value,
  update,
  required = false,
}: {
  field: string
  schema: Dict
  value: any
  update: (x: any) => void
  required?: boolean
}) {
  const options = schema.enum ?? (schema.type === 'boolean' ? [true, false] : undefined)
  const title = translated(field)
  const complex = ['array', 'object'].includes(schema.type) || (!schema.type && !options)
  const invalidJson = !!(value && typeof value === 'object' && value.__invalidJSON)
  const serialized = complex && !invalidJson ? (value === undefined ? '' : JSON.stringify(value, null, 2)) : null
  const [raw, setRaw] = useState(serialized ?? '')
  const [error, E] = useState('')
  useEffect(() => {
    if (serialized !== null) {
      setRaw(serialized)
      E('')
    }
  }, [serialized])
  const choices = Array.isArray(options) && options.every((v) => typeof v !== 'object')
  return (
    <label className="bnField" title={schema.description}>
      <span>
        {title}
        {required ? ' *' : ''} {title !== field && <small>{field}</small>}
      </span>
      {choices ? (
        <select
          aria-label={field}
          value={value === undefined ? '' : String(value)}
          onChange={(e) => update(options.find((v: any) => String(v) === e.target.value))}
        >
          <option value="">请选择</option>
          {options.map((x: any) => (
            <option key={String(x)} value={String(x)}>
              {Object.hasOwn(enums, String(x)) ? enums[x] + ' · ' : ''}
              {String(x)}
            </option>
          ))}
        </select>
      ) : complex ? (
        <textarea
          aria-label={field}
          rows={3}
          spellCheck={false}
          value={raw}
          placeholder={schema.type === 'array' ? 'JSON 数组' : 'JSON 值'}
          onChange={(e) => {
            const text = e.target.value
            setRaw(text)
            try {
              update(text.trim() ? JSON.parse(text) : undefined)
              E('')
            } catch {
              update({ __invalidJSON: true })
              E('请填写有效 JSON')
            }
          }}
        />
      ) : (
        <input
          aria-label={field}
          value={value ?? ''}
          inputMode={['integer', 'number'].includes(schema.type) ? 'decimal' : 'text'}
          autoComplete="off"
          placeholder={required ? '必填' : schema.type}
          onChange={(e) =>
            update(
              e.target.value === ''
                ? undefined
                : field === 'symbol'
                  ? e.target.value.toUpperCase()
                  : e.target.value,
            )
          }
        />
      )}
      {error && <span role="alert">{error}</span>}
    </label>
  )
}
export function Fields({
  schema,
  values,
  change,
  skip = [],
  primary = [],
}: {
  schema: Dict
  values: Dict
  change: (k: string, v: any) => void
  skip?: string[]
  primary?: string[]
}) {
  const keys = Object.keys(schema.properties ?? {}).filter((k) => !skip.includes(k))
  const must = schema.required ?? []
  const field = (k: string) => (
    <Field
      key={k}
      field={k}
      schema={schema.properties[k]}
      value={values[k]}
      required={must.includes(k)}
      update={(v) => change(k, v)}
    />
  )
  const top = keys.filter((k) => must.includes(k) || primary.includes(k))
  const optional = keys.filter((k) => !top.includes(k))
  return (
    <>
      {top.map(field)}
      {optional.length > 0 && (
        <details className="bnAdvanced" open={optional.some((k) => values[k] !== undefined) || undefined}>
          <summary>更多参数 · {optional.length}</summary>
          {optional.map(field)}
        </details>
      )}
    </>
  )
}
export function Directory({ ctx, pick }: { ctx: Context; pick: (name: string) => void }) {
  const [q, Q] = useState(''),
    [group, G] = useState(''),
    [mode, M] = useState(''),
    [n, N] = useState(30)
  const { status, run } = ctx
  const { data, error } = useData('catalog', {}, 0, status.revision)
  const list = (data ?? []).filter(
    (v: Dict) =>
      (!group || v.name.split('.')[0] === group) &&
      (!mode || toolMode(v) === mode) &&
      [v.name, caption(v.name), v.description].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <div className="bnStack">
      <div className="between">
        <b>MCP 原生工具 · {data?.length ?? '—'}</b>
        <button className="sub" disabled={status.syncing} onClick={() => run(() => api('refreshTools'))}>
          {status.syncing ? '更新中…' : '刷新目录'}
        </button>
      </div>
      <small>上次更新 {time(status.lastRefresh)} · 工具可见性与账户权限分别校验</small>
      <input
        type="search"
        placeholder="搜索中文用途、工具名或描述"
        value={q}
        onChange={(e) => Q(e.target.value)}
      />
      <div className="two">
        <select aria-label="业务分类" value={group} onChange={(e) => G(e.target.value)}>
          <option value="">全部分类</option>
          {Object.keys({
            ...groups,
            ...Object.fromEntries((data ?? []).map((t: Dict) => [t.name.split('.')[0], true])),
          }).map((k) => (
            <option value={k} key={k}>
              {groups[k] ?? k}
            </option>
          ))}
        </select>
        <select aria-label="权限筛选" value={mode} onChange={(e) => M(e.target.value)}>
          <option value="">所有类型</option>
          {Object.keys(modeLabels).map((k) => (
            <option value={k} key={k}>
              {modeLabels[k]}
            </option>
          ))}
        </select>
      </div>
      <Wait ready={data} error={error}>
        <small>{list.length} 项结果</small>
        {list.slice(0, n).map((v: Dict) => {
          const m = toolMode(v)
          return (
            <button key={v.name} className="bnTool" onClick={() => pick(v.name)}>
              <span>
                <b>{caption(v.name)}</b>
                <small>{v.name}</small>
              </span>
              <span className={'bnTag ' + m}>{modeLabels[m]}</span>
            </button>
          )
        })}
        {list.length > n && <button onClick={() => N(n + 40)}>显示更多</button>}
      </Wait>
    </div>
  )
}
export function Definition({ tool }: { tool: Dict; ctx?: Context }) {
  const m = toolMode(tool)
  return (
    <>
      <details className="bnAdvanced">
        <summary>官方说明与 Schema · {modeLabels[m]}</summary>
        <p>{tool.name}</p>
        <pre>{tool.description}</pre>
        <pre>{JSON.stringify(tool.inputSchema, null, 2)}</pre>
        {tool.last && (
          <small>
            最近调用 {time(tool.last.ts)} · {tool.last.status} · {tool.last.ms} ms
          </small>
        )}
      </details>
      {tool.internal && <div className="warn">用户数据流工具仅限插件内部使用。</div>}
    </>
  )
}
export function Interaction({ item, ctx }: { item: Dict; ctx: Context }) {
  const [form, F] = useState<Dict>({})
  const answer = (action: string) => ctx.run(() => api('answer', { id: item.id, action, content: form }))
  return (
    <div className="card bnStack" role="alert">
      <b>币安 MCP 需要额外验证</b>
      <p>{item.message}</p>
      {item.url ? (
        <a target="_blank" rel="noreferrer" href={item.url}>
          打开 {new URL(item.url).hostname} 进行验证
        </a>
      ) : (
        <Fields schema={item.schema} values={form} change={(k, v) => F({ ...form, [k]: v })} />
      )}
      <div className="two">
        <button onClick={() => answer('decline')}>拒绝</button>
        <button className="accent" onClick={() => answer('accept')}>
          {item.url ? '本人已完成验证' : '同意并提交'}
        </button>
      </div>
    </div>
  )
}
