import React, { useState, useEffect, useRef } from 'react'
import { Decimal } from 'decimal.js'
import { defaults, type Dict, msg } from '../shared/model'
import {
  marketFor,
  finishWindowMs,
  cancelTool,
  smartDefaults,
  PositionSizer,
  venueFor,
  truthy,
  type SmartOptions,
} from '../shared/orders'
import { type Context, api, KV, fmt, time, useData, useRecords } from './shared'
import { caption, enums, Interaction } from './fields'

export function Receipt({ draft: d }: { draft: Dict }) {
  const kind = d.kind ?? d.policy
  const a = d.args || {},
    r = d.result || {},
    p = d.details || {}
  const amount =
    p.amount ??
    (+a.quantity > 0 && +a.price > 0 && !d.name.startsWith('futures_coin')
      ? new Decimal(a.price).mul(a.quantity).toFixed()
      : undefined)
  const values: Dict = {
    交易对: a.symbol,
    方向: enums[a.side],
    类型: enums[a.type] ?? a.type,
    持仓方向: enums[a.positionSide],
    委托价格: a.price,
    数量: a.quantity,
    计价金额: a.quoteOrderQty,
    名义金额: amount ? amount + ' ' + (p.quote || '计价币') : undefined,
    参考价: p.reference,
    标记价: p.mark,
    触发价: a.triggerPrice ?? a.stopPrice,
    有效方式: a.timeInForce,
    可用余额: p.free != null ? p.free + ' ' + p.asset : undefined,
    当前可平: p.available,
    仓位数量: p.position?.qty,
    入场价: p.position?.entry,
    预计初始保证金: p.initial != null ? fmt(p.initial, 12) + ' ' + (p.asset ?? '') : undefined,
    杠杆: p.leverage ?? p.position?.leverage,
    保证金模式: p.marginType ?? p.position?.margin,
    交易所编号: r.orderId ?? r.algoId ?? r.orderListId ?? a.orderId ?? a.algoId,
    已成交: r.executedQty,
  }
  return (
    <>
      <div className="between">
        <b>{d.smart ? '智能平仓' : caption(d.name)}</b>
        <span className="bnTag">{d.status}</span>
      </div>
      <small>
        Agentic · {d.account?.slice(-8)}　{d.name}
      </small>
      <KV values={Object.fromEntries(Object.entries(values).filter(([, v]) => v != null))} />
      {p.previousConfig && (
        <div className="warn">
          合约设置已变化 · 原杠杆 {p.previousConfig.leverage ?? '—'}× · 原模式{' '}
          {!p.previousConfig.marginType ? '—' : p.previousConfig.marginType === 'ISOLATED' ? '逐仓' : '全仓'}
          。请核对最新设置和数量。
        </div>
      )}
      {p.partialClose && (
        <div className="warn">挂单占用部分仓位，本次只平可用的 {a.quantity}，已有挂单保留。</div>
      )}
      {p.warnings?.map((w: string) => (
        <div key={w} className="warn">
          {w}
        </div>
      ))}
      {p.change && (
        <div className="warn">
          {p.change.key === 'leverage' ? '杠杆' : '保证金模式'} {p.change.from} → {p.change.to}
          。修改会影响该合约的已有仓位和后续委托，可能改变保证金要求。
          {Object.entries(p.change.positions).map(([dir, x]: [string, any]) => (
            <div key={dir}>
              {dir} · {x.qty}
            </div>
          ))}
        </div>
      )}
      {d.sizing && (
        <small>
          输入
          {
            ({ margin: '初始保证金', quote: '名义金额', quantity: '数量', percent: '比例 %' } as Dict)[
              d.sizing.unit
            ]
          }{' '}
          {d.sizing.value} {d.sizing.unit === 'margin' ? p.asset : d.sizing.unit === 'quote' ? p.quote : ''}
        </small>
      )}
      {p.stopEstimate && <small>止损市价腿按触发价估算，实际成交可能有滑点。</small>}
      {p.workingStatus && <small>主单状态 {p.workingStatus} · 组合单结果未确认</small>}
      {p.test && <div className="warn">官方测试单 · 不进入撮合，不产生真实订单。</div>}
      {d.smart && (
        <div className="warn">
          仅本方向 · 跟随盘口自动撤挂，每轮 {d.smart.wait} 秒，最多追价 {d.smart.chases} 次，总时限{' '}
          {d.smart.timeout} 秒。
          {d.smart.marketFinish
            ? `授权到限后剩余转市价，最晚在追价截止后 ${finishWindowMs / 1000} 秒内提交，可能发生滑点。`
            : '到限撤销剩单，不转市价。'}
        </div>
      )}
      {(truthy(a.closePosition) || truthy(a.reduceOnly)) && (
        <small>{truthy(a.closePosition) ? '触发时全平该方向，包含之后新增的仓位' : '只减仓'}</small>
      )}
      {kind === 'write' && (
        <div className="warn">
          {/All|Multiple|deleteOpenOrders/.test(d.name)
            ? '批量操作会影响多笔委托，请核对范围。'
            : '请逐项核实操作对象和影响范围。'}
        </div>
      )}
      <details
        open={
          kind === 'write' ||
          kind === 'cancel' ||
          !a.symbol ||
          Object.keys(a).some(
            (k) =>
              ![
                'symbol',
                'price',
                'side',
                'type',
                'timeInForce',
                'quantity',
                'newClientOrderId',
                'positionSide',
              ].includes(k),
          )
        }
      >
        <summary>原生参数</summary>
        <pre>{JSON.stringify(a, null, 2)}</pre>
      </details>
      {d.error && <p className="warn">{d.error}</p>}
      {d.result != null && (
        <details>
          <summary>币安回执</summary>
          <pre>{JSON.stringify(d.result, null, 2)}</pre>
        </details>
      )}
    </>
  )
}
function Review({
  result,
  close,
  confirm,
  busy,
}: {
  result: Dict
  close: () => void
  confirm: () => void
  busy: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => {
      el.close()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className="bnReview"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="bnStack">
        <h3>请核对本次操作</h3>
        {result.refreshed && <b className="warn">已更新校验结果，请重新核对。</b>}
        <Receipt draft={result.draft} />
        <div className="two">
          <button onClick={close} disabled={busy}>
            返回
          </button>
          <button className="accent" disabled={busy} onClick={confirm}>
            {busy
              ? '正在核对…'
              : result.draft.details?.test
                ? '确认发送测试单'
                : result.draft.smart
                  ? '授权并启动'
                  : '确认提交'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
export function useSubmit(onResult: (d: Dict) => void) {
  const [review, R] = useState<Dict>(),
    [busy, B] = useState(false),
    [error, E] = useState('')
  const lock = useRef(false)
  const send = async (get: () => Promise<Dict>, nonce?: string) => {
    if (lock.current) return
    lock.current = true
    B(true)
    E('')
    if (nonce) R(undefined)
    try {
      const d = await get()
      const res = await api('confirm', { id: d.id, nonce, expectReview: d.extra })
      if (res.review) R(res)
      else {
        R(undefined)
        onResult(res.draft)
      }
    } catch (e) {
      R(undefined)
      E(msg(e))
    } finally {
      B(false)
      lock.current = false
    }
  }
  const panel = (
    <>
      {review && (
        <Review
          result={review}
          busy={busy}
          close={() => R(undefined)}
          confirm={() => send(async () => review.draft, review.review.nonce)}
        />
      )}
      {error && (
        <div className="warn" role="alert">
          {error}
        </div>
      )}
      {busy && <small role="status">正在与币安核对，请勿重复操作…</small>}
    </>
  )
  return { busy, send, panel }
}
export async function nativeDraft(account: string, name: string, args: Dict, replace?: string) {
  return api('draft', { name, account, args, replace })
}
export function CancelButton({
  row,
  venue,
  account,
  refresh,
}: {
  row: Dict
  venue: string
  account: string
  refresh: (result: Dict) => void
}) {
  const [result, R] = useState<Dict>()
  const { busy, panel, send } = useSubmit((d) => {
    R(d)
    refresh(d)
  })
  const args =
    row.algoId != null
      ? { algoId: row.algoId }
      : {
          symbol: row.symbol,
          orderId: row.orderId,
          ...(venue === 'margin' && row.isIsolated != null
            ? { isIsolated: String(row.isIsolated).toUpperCase() }
            : {}),
        }
  return (
    <>
      {result ? (
        <small>
          {result.status} {result.error}
        </small>
      ) : (
        <button
          disabled={busy}
          onClick={() =>
            send(() =>
              nativeDraft(account, row.algoId != null ? venue + '.cancelAlgoOrder' : cancelTool(venue), args),
            )
          }
        >
          撤销此单
        </button>
      )}
      {panel}
    </>
  )
}
export function OrderCard({
  id,
  edit,
  watch,
}: {
  id: string
  edit: (v: Dict) => void
  watch?: (pending: boolean) => void
}) {
  const [rev, F] = useState(0),
    [poll, P] = useState(true),
    [error, E] = useState('')
  const { data: d, error: failed } = useData('getDraft', { id }, poll ? 4500 : 0, rev)
  const update = () => F((v) => v + 1)
  const { busy, panel, send } = useSubmit(update)
  useEffect(() => {
    if (busy) watch?.(true)
    return () => {
      if (busy) watch?.(false)
    }
  }, [busy, watch])
  const pending = d?.status === '待本人确认'
  const kind = d?.kind ?? d?.policy
  const refresh = async () => {
    try {
      await api('checkOrder', { id })
      update()
    } catch (e) {
      E(msg(e))
    }
  }
  useEffect(() => {
    if (d && !pending) P(false)
  }, [d?.status])
  if (!d && failed)
    return (
      <div className="row">
        <small>{failed}</small>
        <button className="sub" onClick={update}>
          重试读取
        </button>
      </div>
    )
  if (!d) return <small>正在读取订单…</small>
  return (
    <div className="card bnStack">
      <Receipt draft={d} />
      {failed && <small className="warn">{failed} · 显示上次订单状态</small>}
      {pending && kind === 'order' && d.extra === false && (
        <small>二次确认已关闭，点击提交会发送真实委托。</small>
      )}
      {pending && (
        <div className="row">
          <button disabled={busy} onClick={() => edit(d)}>
            修改
          </button>
          <button
            disabled={busy}
            onClick={async () => {
              try {
                await api('discard', { id })
                update()
              } catch (e) {
                E(msg(e))
              }
            }}
          >
            放弃
          </button>
          <button className="accent" disabled={busy} onClick={() => send(async () => d)}>
            {kind === 'cancel' ? '确认撤单' : '提交'}
          </button>
        </div>
      )}
      {!pending && kind === 'order' && (['结果未确认', '待核实'].includes(d.status) || d.result) && (
        <div className="row">
          <button onClick={refresh}>回查状态</button>
          {d.result &&
            !d.name.startsWith('convert.') &&
            (d.result.orderId != null || d.result.algoId != null) &&
            ['NEW', 'PARTIALLY_FILLED'].includes(d.status) && (
              <CancelButton
                row={d.result}
                venue={d.name.split('.')[0]}
                account={d.account}
                refresh={refresh}
              />
            )}
        </div>
      )}
      {panel}
      {error && <small>{error}</small>}
    </div>
  )
}
export function Ratio({
  value,
  change,
  disabled = false,
}: {
  value: number
  change: (n: number) => void
  disabled?: boolean
}) {
  return (
    <div className="bnRatio">
      <input
        aria-label="仓位比例"
        type="range"
        min={0}
        max={100}
        value={value}
        disabled={disabled}
        onChange={(e) => change(+e.target.value)}
      />
      <div className="between">
        {[25, 50, 75, 100].map((n) => (
          <button
            type="button"
            className="sub"
            key={n}
            disabled={disabled}
            aria-pressed={n === value}
            onClick={() => change(n)}
          >
            {n}%
          </button>
        ))}
      </div>
    </div>
  )
}
export function CloseActions({ ctx, row }: { ctx: Context; row: Dict }) {
  const [smart, S] = useState(false),
    [ratio, P] = useState(100),
    [qty, Q] = useState(''),
    [result, R] = useState<Dict>()
  const [options, O] = useState<SmartOptions>({
    ...smartDefaults,
    ...ctx.status.smartPrefs,
    marketFinish: false,
  })
  const venue = venueFor(ctx.m),
    side = +row.positionAmt > 0 ? 'LONG' : 'SHORT',
    symbol = row.symbol
  const { busy, send, panel } = useSubmit((d) => {
    R(d)
    S(false)
    O((o) => ({ ...o, marketFinish: false }))
    void ctx.run(async () => {})
  })
  const { data, error } = useData('snapshot', { venue, symbol }, smart ? 5000 : 0, ctx.rev)
  const basis =
    data &&
    data.account === ctx.status.account &&
    data.symbol === row.symbol &&
    PositionSizer.basis(data, { side: side === 'LONG' ? 'SELL' : 'BUY' }, true)
  const size = basis ? PositionSizer.size(basis, ratio) : undefined
  const start = (smart: boolean) =>
    send(async () => ({
      ...(await api('closeDraft', {
        account: ctx.status.account,
        symbol,
        side,
        venue,
        ...(smart ? { options, quantity: qty || size?.quantity } : {}),
      })),
      extra: ctx.status.extra,
    }))
  const open = (protect: boolean) =>
    ctx.go('交易', { symbol, intent: protect ? 'protect' : 'reduce', side, entry: row.entryPrice })
  return (
    <>
      <div className="two">
        <button onClick={() => open(true)}>止盈止损</button>
        <button onClick={() => open(false)}>普通平仓</button>
        <button
          onClick={() => {
            O((o) => ({ ...o, marketFinish: false }))
            S(!smart)
          }}
          aria-pressed={smart}
        >
          智能平仓
        </button>
        <button className="bnRed" disabled={busy} onClick={() => start(false)}>
          {basis && +basis.available < Math.abs(+row.positionAmt)
            ? '市价平可用 ' + basis.available + ' ' + basis.unit
            : '市价全平'}
        </button>
      </div>
      {smart && (
        <div className="bnStack">
          <b>智能平仓 · {enums[side]} · Post Only</b>
          <small>
            可平 {basis?.available ?? '—'} {basis?.unit} · {side === 'LONG' ? '卖一' : '买一'}{' '}
            {side === 'LONG' ? data?.ask : data?.bid}
          </small>
          <label>
            平仓数量
            <input
              inputMode="decimal"
              value={qty || size?.quantity || ''}
              onChange={(e) => {
                P(0)
                Q(e.target.value)
              }}
            />
          </label>
          <Ratio
            value={ratio}
            disabled={!basis}
            change={(n) => {
              P(n)
              Q('')
            }}
          />
          <div className="bnTriple">
            {(
              [
                ['wait', '每轮秒数'],
                ['chases', '最多追价'],
                ['timeout', '总时限（秒）'],
              ] as const
            ).map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  type="number"
                  min={k === 'chases' ? 0 : 1}
                  value={options[k]}
                  onChange={(e) => O({ ...options, [k]: Number(e.target.value) })}
                />
              </label>
            ))}
          </div>
          <label className="bnSwitch">
            <input
              type="checkbox"
              checked={options.marketFinish}
              onChange={(e) => O({ ...options, marketFinish: e.target.checked })}
            />
            到限后撤单，剩余转市价（追价截止后最多 {finishWindowMs / 1000} 秒）
          </label>
          <small>启动即授权本次自动撤挂。切换页面仍会继续，异常退出可能留下挂单。</small>
          {error && <div className="warn">{error}</div>}
          <button
            className="accent"
            disabled={busy || !basis || !+(qty || size?.quantity || 0)}
            onClick={() => start(true)}
          >
            启动智能平仓
          </button>
        </div>
      )}
      {panel}
      {result && <Receipt draft={result} />}
    </>
  )
}
export function Tasks({ ctx }: { ctx: Context }) {
  const [history, H] = useState(false)
  const { data, error, more } = useRecords(history ? 'taskHistory' : '', {}, ctx.rev)
  const tasks: Dict[] = [...(ctx.status.tasks ?? [])]
  const known = new Set(tasks.map((t) => t.id))
  if (history)
    for (const r of data ?? []) {
      if (known.has(r.id)) continue
      const { active, live, ...entry } = r.detail
      tasks.push({ ...entry, status: active || live ? '历史任务中断，请核查交易所委托' : entry.status })
    }
  if (!tasks.length && !ctx.status.hasTaskHistory) return null
  return (
    <>
      <div className="between">
        <b>智能平仓 · {tasks.filter((t) => t.active).length} 运行中</b>
        <button className="sub" onClick={() => H(!history)}>
          {history ? '收起' : '查看历史'}
        </button>
      </div>
      {tasks
        .filter((t) => t.active || t.live || history)
        .map((t) => (
          <div className="card bnStack" key={t.id}>
            <div className="between">
              <b>
                {t.symbol} · {enums[t.side]}
              </b>
              <small>{time(t.lastUpdate)}</small>
            </div>
            <small>
              {t.status} · 追价 {t.chases}/{t.options.chases}
            </small>
            <progress max={+t.target} value={+t.done} />
            <KV
              values={{ 已成交: t.done, 剩余: t.remaining, 挂单价格: t.live?.price, 当前委托: t.live?.id }}
            />
            {t.error && <p className="warn">{t.error}</p>}
            {t.active ? (
              <button onClick={() => ctx.run(() => api('stopTask', { id: t.id }))}>
                停止并撤销本任务挂单
              </button>
            ) : t.live ? (
              <div className="row">
                <button onClick={() => ctx.run(() => api('checkTask', { id: t.id }))}>回查剩余委托</button>
                <button className="sub" onClick={() => ctx.run(() => api('dismissTask', { id: t.id }))}>
                  清除提示
                </button>
              </div>
            ) : null}
          </div>
        ))}
      {history && (
        <>
          {error && <small>{error}</small>}
          {more}
        </>
      )}
    </>
  )
}
export function ChatCards({ ids, open }: { ids: string[]; open: (q: string) => void }) {
  const [needsStatus, watch] = useState(false)
  const { data } = useData(needsStatus ? 'status' : '', {}, 2000)
  const [error, E] = useState('')
  return (
    <div className="bnStack">
      {data?.interaction && (
        <Interaction
          key={data.interaction.id}
          item={data.interaction}
          ctx={
            {
              run: async (fn) => {
                try {
                  await fn()
                } catch (e) {
                  E(msg(e))
                }
              },
            } as Context
          }
        />
      )}
      {error && <small>{error}</small>}
      {ids.map((id) => (
        <OrderCard
          id={id}
          key={id}
          watch={watch}
          edit={(d) => {
            const target = marketFor(d.name.split('.')[0])
            const market = Object.hasOwn(defaults, target) ? target : 'um'
            open(
              new URLSearchParams({
                page: '交易',
                id,
                edit: '1',
                market,
                symbol: d.args.symbol || defaults[market],
              }).toString(),
            )
          }}
        />
      ))}
    </div>
  )
}
