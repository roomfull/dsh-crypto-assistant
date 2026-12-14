import React, { useState, useLayoutEffect, useRef } from 'react'
import { Minus, Plus, X, ChevronDown } from 'lucide-react'
import { msg, type Dict } from '../shared/model'
import { venueFor } from '../shared/orders'
import { api, type Context, fmt, Options, useData } from './shared'

type Estimate = { initial: string; amount: string; price?: string; targetOnly?: boolean }
type Props = {
  ctx: Context
  snap?: Dict
  trial: boolean
  multiple: number
  setTrial: (n: number) => void
  estimate?: (n: number) => Estimate | undefined
}

export function Principal({ calc, lev, snap }: { calc?: Estimate; lev: number; snap?: Dict }) {
  return (
    <div className="principal22" aria-live="polite">
      <div className="data21">
        <span>
          {calc?.targetOnly ? '理论本金' : '预计保证金'}
          {!calc?.targetOnly && '（本金）'}
        </span>
        <b>
          {calc
            ? '≈ ' +
              fmt(
                calc.initial,
                +calc.initial < 0.000001
                  ? 12
                  : snap?.venue === 'futures_coin' || +calc.initial < 0.01
                    ? 8
                    : 4,
              )
            : '—'}{' '}
          {snap?.marginAsset}
        </b>
      </div>
      <small>
        {calc
          ? fmt(calc.amount, 12) +
            ' ' +
            snap?.quote +
            ' ÷ ' +
            lev +
            '×' +
            (snap?.venue === 'futures_coin' ? ' ÷ ' + fmt(calc.price, 12) : '')
          : '仓位金额 ÷ ' + lev + '×' + (snap?.venue === 'futures_coin' ? ' ÷ 价格' : '')}
        {calc?.targetOnly ? ' · 未按步长折算' : ' · 未含手续费'}
      </small>
    </div>
  )
}

type Field = 'leverage' | 'marginType'
function Picker({
  settings,
  field,
  dismiss,
  review,
}: {
  settings: Props
  field: Field
  dismiss: () => void
  review: (value: string) => void
}) {
  const { ctx, snap, multiple, trial, estimate } = settings
  const { s, m } = ctx
  const lev = field === 'leverage'
  const [value, V] = useState(String(lev ? multiple || 20 : snap?.marginType || 'CROSSED'))
  const dialog = useRef<HTMLDialogElement>(null)
  const limits = useData(lev && !trial ? 'limits' : '', { market: m, symbol: s }, 0, ctx.rev)
  const loadedMax = Number(limits.data?.max)
  const hasLimits = Number.isSafeInteger(loadedMax) && loadedMax >= 1 && !limits.error
  const max = trial ? 150 : hasLimits ? loadedMax : 125
  const n = Number(value)
  const valid = lev
    ? /^\d+$/.test(value) && Number.isSafeInteger(n) && n >= 1 && n <= max
    : ['CROSSED', 'ISOLATED'].includes(value)
  const choices = [...new Set([1, 5, 10, 20, 50, 100, max])].filter((x) => x <= max)
  const allowed =
    valid &&
    (trial ||
      (lev ? !snap?.leverage || n !== multiple : !snap?.marginType || value !== snap.marginType))
  const pick = (num: number) => V(String(Math.min(max, Math.max(1, num))))
  const title = lev ? (trial ? '试算杠杆' : '调整杠杆') : '保证金模式'
  useLayoutEffect(() => {
    const node = dialog.current!
    const root = node.closest('.bna')!
    // A native dialog is in the top layer. Anchor it to the plugin, even in a wide host window.
    const place = () => {
      const box = root.getBoundingClientRect()
      const width = Math.min(box.width, window.innerWidth, 520)
      node.style.width = width + 'px'
      node.style.left =
        Math.max(0, Math.min(window.innerWidth - width, box.left + (box.width - width) / 2)) + 'px'
      node.style.bottom = Math.max(0, window.innerHeight - box.bottom) + 'px'
      node.style.maxHeight = Math.min(box.height, window.innerHeight) * 0.94 + 'px'
    }
    place()
    node.showModal()
    const observer = new ResizeObserver(place)
    observer.observe(root)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      node.close()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className="bnReview leverage22"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
      onClick={(e) => {
        if (e.target === dialog.current && e.clientY < dialog.current!.getBoundingClientRect().top) dismiss()
      }}
    >
      <div className="grip22" />
      <div className="between">
        <h3>{title}</h3>
        <button className="icon" aria-label="关闭设置面板" onClick={dismiss}>
          <X size={19} />
        </button>
      </div>
      <small>
        {s} ·{' '}
        {trial
          ? '仅本地试算，不修改账户'
          : lev
            ? '账户当前 ' + multiple + '×' + (valid ? ' → ' + n + '×' : '')
            : snap?.marginType === 'ISOLATED'
              ? '当前逐仓'
              : '当前全仓'}
      </small>
      {lev ? (
        <>
          <div className="stepper22">
            <button aria-label="减少杠杆" disabled={n <= 1} onClick={() => pick(n - 1)}>
              <Minus size={17} />
            </button>
            <div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                aria-label="杠杆倍数"
                value={value}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  if (/^\d*$/.test(e.target.value)) V(e.target.value)
                }}
              />
              ×
            </div>
            <button aria-label="增加杠杆" disabled={n >= max} onClick={() => pick(n + 1)}>
              <Plus size={17} />
            </button>
          </div>
          <input
            aria-label="选择杠杆"
            type="range"
            min="1"
            max={max}
            step="1"
            value={Math.max(1, Math.min(max, n || 1))}
            onChange={(e) => V(e.target.value)}
          />
          <div className="ticks22">
            {choices.map((x) => (
              <button key={x} aria-pressed={x === n} onClick={() => pick(x)}>
                {x}×
              </button>
            ))}
          </div>
          {!valid ? (
            <small className="neg">请输入 1 至 {max} 的整数倍数</small>
          ) : (
            estimate && <Principal snap={snap} lev={n} calc={estimate(n)} />
          )}
          <small>
            {trial
              ? '试算范围 1–150×，可用倍数以登录后交易所档位为准。'
              : hasLimits
                ? '按当前持仓和账户档位，最高可选 ' + max + '×。'
                : '可手动输入 1–125× 提交，实际可用上限由币安实盘校验。'}
          </small>
        </>
      ) : (
        <Options items={{ CROSSED: '全仓', ISOLATED: '逐仓' }} value={value} onChange={V} />
      )}
      {lev && !trial && (
        <small>
          {Object.entries(snap?.held ?? {})
            .map(([dir, p]: [string, any]) => (dir === 'LONG' ? '多仓 ' : '空仓 ') + p.qty + ' ' + snap?.unit)
            .join(' · ') || '当前无持仓'}
        </small>
      )}
      {!trial && (
        <small>
          {lev
            ? '变更会影响该合约的保证金要求。请核对倍数和已有仓位。'
            : '变更可能影响已有仓位和挂单的保证金要求。'}
        </small>
      )}
      <button
        className="apply22"
        disabled={!allowed}
        onClick={() => {
          if (allowed) review(value)
        }}
      >
        {trial ? '确认试算' : lev ? '确认调整' : '确认切换'}
      </button>
    </dialog>
  )
}

export function ContractSettings(settings: Props) {
  const { ctx, snap, trial, multiple, setTrial } = settings
  const { m, s, status } = ctx
  const [field, setField] = useState<Field>()
  const [adjusting, setAdjusting] = useState(false)
  const submitting = useRef(false)
  const busy = adjusting
  const dismiss = () => setField(undefined)
  const adjust = async (key: Field, value: string, snapshot?: Dict) => {
    if (submitting.current) return
    submitting.current = true
    setAdjusting(true)
    const lev = key === 'leverage'
    const label = lev ? '杠杆' : '保证金模式'
    if (lev) setTrial(multiple)
    ctx.flash('')
    try {
      const d = await api(lev ? 'adjustLeverage' : 'adjustMargin', {
        market: m,
        symbol: s,
        account: status.account,
        [key]: lev ? Number(value) : value,
        preview: snapshot
          ? { from: lev ? multiple : snapshot.marginType, hedge: snapshot.hedge, held: snapshot.held }
          : undefined,
      })
      if (d.status === '设置已核实') {
        if (lev) setTrial(Number(value))
        ctx.flash(
          s + ' ' + label + '已调整为 ' + (lev ? value + '×' : value === 'ISOLATED' ? '逐仓' : '全仓'),
        )
      } else {
        const old = lev
          ? multiple + '×'
          : snapshot?.marginType === 'ISOLATED'
            ? '逐仓'
            : snapshot?.marginType === 'CROSSED'
              ? '全仓'
              : '原模式'
        ctx.flash(
          s +
            ' ' +
            label +
            '修改失败 · ' +
            (d.status === '已拒绝' ? d.error : '未收到确认，原值 ' + old + (d.error ? ' · ' + d.error : '')),
        )
      }
    } catch (e) {
      ctx.flash(s + ' ' + label + '修改失败 · ' + msg(e))
    } finally {
      submitting.current = false
      setAdjusting(false)
      void ctx.run(async () => {})
    }
  }
  const review = (value: string) => {
    if (!field) return
    dismiss()
    if (trial) {
      if (field === 'leverage') setTrial(Number(value))
      return
    }
    if (!status.connected) return
    void adjust(field, value, snap)
  }
  const open = (key: Field) => {
    setField(key)
  }
  return (
    <>
      <div className="ctrl21 contract22">
        <button disabled={trial || busy} onClick={() => open('marginType')}>
          {snap?.marginType === 'ISOLATED' ? '逐仓' : snap?.marginType === 'CROSSED' ? '全仓' : '仓位模式'}
          {!trial && <ChevronDown size={12} />}
        </button>
        <button
          className="multiple22"
          aria-haspopup="dialog"
          aria-label={(trial ? '试算杠杆 ' : '调整杠杆 ') + multiple + '×'}
          disabled={busy}
          onClick={() => open('leverage')}
        >
          {trial ? '试算 ' : ''}
          {multiple}×<ChevronDown size={13} />
        </button>
        <span title="资产模式，只读">
          {m === 'cm'
            ? '币本位'
            : snap?.multi === true
              ? '联合'
              : snap?.multi === false
                ? '单资产'
                : '模式 —'}
        </span>
      </div>
      {field && <Picker settings={settings} field={field} review={review} dismiss={dismiss} />}
      {adjusting && <small role="status">正在更新合约设置…</small>}
    </>
  )
}
