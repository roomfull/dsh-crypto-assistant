import React, { useState, useEffect } from 'react'
import { route, msg, type Dict, type Market } from '../shared/model'
export type Context = {
  m: Market | 'cm'
  s: string
  status: Dict
  statusError?: string
  go: (page: string, options?: Dict) => void
  nav: Dict
  run: (fn: () => Promise<any>, label?: string) => Promise<void>
  rev: number
  trialInput?: React.MutableRefObject<Dict | undefined>
  flash: (text: string) => void
}
import pkg from '../../package.json'
export async function api(op: string, args: Dict = {}) {
  const res = await fetch(route, {
    method: 'POST',
    headers: { 'X-DSH-Crypto': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, args }),
    cache: 'no-store',
  })
  if (!res.headers.get('content-type')?.includes('application/json')) {
    if (res.status === 401 || res.status === 403)
      throw Error('DSH 未能验证本机连接，请重新打开 DSH。此步骤无需登录币安。')
    if (res.status === 404 || res.status === 405)
      throw Error('DSH 未加载币圈助手接口，请完整退出并重新打开 DSH。')
    throw Error('币圈助手后台响应异常（HTTP ' + res.status + '），请稍后刷新。')
  }
  const body = await res.json()
  if (body.error) throw Error(body.error)
  if (op === 'status' && body.value?.version !== pkg.version)
    throw Error('币圈助手前后台版本不一致。请保存工作，完全退出 DeepSeek Harness，再重新打开。')
  return body.value
}
export function useData(op: string, args: Dict = {}, interval = 0, rev = 0) {
  const key = JSON.stringify([op, args])
  const [state, set] = useState<{ key: string; data?: any; error?: string }>({ key: '' })
  useEffect(() => {
    let stopped = false,
      timer: number
    const load = async () => {
      if (!op) return
      let nextDelay = interval
      try {
        const data = await api(op, args)
        if (!stopped) set({ key, data })
      } catch (e) {
        const errText = msg(e)
        const isRateLimit = /-1003|限流|请求受限|Too many requests/i.test(errText)
        if (isRateLimit && interval) nextDelay = Math.max(interval * 3, 45000)
        if (!stopped)
          set((old) => ({
            key,
            error: errText,
            data: old.key === key && (!op.startsWith('account_') || isRateLimit) ? old.data : undefined,
          }))
      }
      if (!stopped && interval) timer = window.setTimeout(load, nextDelay)
    }
    void load()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [key, interval, rev])
  return state.key === key ? state : { key, data: undefined, error: '' }
}
export function useRecords(op: string, filter: Dict, rev: number) {
  const key = JSON.stringify([op, filter, rev])
  const [history, setHistory] = useState<{ key: string; rows: Dict[]; next?: Dict }>()
  const [busy, setBusy] = useState(false)
  const [failure, fail] = useState('')
  const extra = history?.key === key ? history : undefined
  const { data: first, error } = useData(extra ? '' : op, filter, 10000, rev)
  const page = extra ?? first
  useEffect(() => {
    setHistory(undefined)
    fail('')
  }, [key])
  const load = async () => {
    if (!page?.next || busy) return
    setBusy(true)
    fail('')
    try {
      const next = await api(op, { ...filter, before: page.next })
      setHistory({ key, rows: [...page.rows, ...next.rows], next: next.next })
    } catch (e) {
      fail(msg(e))
    } finally {
      setBusy(false)
    }
  }
  const more = page?.next && (
    <button className="sub" disabled={busy} onClick={load}>
      {busy ? '加载中…' : '加载更多记录'}
    </button>
  )
  return { data: page?.rows as Dict[] | undefined, error: failure || error, more }
}
export function fmt(n: any, d = 8) {
  if (n === undefined || n === null || n === '' || !Number.isFinite(+n)) return '—'
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: d })
}
export function compact(n: any) {
  if (n == null || !Number.isFinite(+n)) return '—'
  const a = Math.abs(n)
  return a >= 1e8 ? fmt(n / 1e8, 2) + ' 亿' : a >= 1e4 ? fmt(n / 1e4, 1) + ' 万' : fmt(n, 2)
}
export const signed = (v: number | null, suffix = '%') =>
  v == null ? '—' : (v > 0 ? '+' : '') + fmt(v, 2) + suffix
export const tone = (v: number | null) => (v == null ? '' : v > 0 ? 'pos' : v < 0 ? 'neg' : '')
export const time = (n: any, full = false) =>
  !n
    ? '—'
    : new Date(Number(n)).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        ...(full ? { month: '2-digit', day: '2-digit' } : {}),
        hourCycle: 'h23',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
export function Wait({
  error,
  ready,
  children,
}: {
  error?: string
  ready?: any
  children?: React.ReactNode
}) {
  return (
    <>
      {error ? (
        <p className="warn">
          {error}
          {ready ? ' · 显示上次数据' : ''}
        </p>
      ) : !ready ? (
        <div className="quiet">正在同步…</div>
      ) : null}
      {ready ? children : null}
    </>
  )
}
export function Options({
  value,
  items,
  onChange,
  disabled = false,
}: {
  disabled?: boolean
  value: string
  items: Record<string, string>
  onChange: (s: string) => void
}) {
  return (
    <div className="options">
      {Object.entries(items).map(([k, label]) => (
        <button key={k} disabled={disabled} aria-pressed={value === k} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  )
}
export function KV({ values }: { values: Dict }) {
  return (
    <div className="kv">
      {Object.entries(values).map(([k, v]) => (
        <div key={k}>
          <small>{k}</small>
          <strong>{v ?? '—'}</strong>
        </div>
      ))}
    </div>
  )
}
export const problems = (v: Dict) => [...new Set(Object.values(v?.errors || {}))].join(' · ')
export function Login({ go }: Context) {
  return (
    <div className="empty">
      <strong>连接 Agentic 子账户</strong>
      <p>完成币安官方授权后，可查看资金、仓位与订单。主账户不参与交易。</p>
      <button className="accent" onClick={() => go('设置')}>
        打开连接设置
      </button>
    </div>
  )
}
