import React, { useState } from 'react'
import { ChevronDown, Clock3, History, Pause, Play, Radar, Trash2 } from 'lucide-react'
import type { QuantHookRecord } from '../host/hooks'
import { api, time, type Context } from './shared'
import { hookLifetime, hookSummary } from './hookSummary'

type Props = {
  hooks?: QuantHookRecord[]
  historyCount?: number
  stale: boolean
  manual: boolean
  run: Context['run']
}

const labels = { active: '监控中', paused: '已暂停', triggered: '已触发', expired: '已过期', removed: '已移除' }

function HookCard({ h, run, stale, manual }: Pick<Props, 'run' | 'stale' | 'manual'> & { h: QuantHookRecord }) {
  const [expanded, setExpanded] = useState(false)
  const { title, detail } = hookSummary(h)
  const active = h.status === 'active'
  const life = hookLifetime(h, Date.now())
  const label = manual && active ? '手动模式' : labels[h.status]
  const action = (name: 'pause' | 'resume' | 'remove') => run(() => api('hook_manage', { action: name, id: h.id }))
  return (
    <article className="hookCard" aria-label={h.symbol + ' ' + title}>
      <div className="between">
        <div className="row">
          <b>{h.symbol}</b>
          <span className="hookKind">
            {h.kind === 'order' ? '订单' : h.kind === 'price' ? '价格' : h.interval}
          </span>
          <span className="hookKind">{h.planId ? '管单' : '主哨'}</span>
        </div>
        <span className="hookBadge" data-status={active && manual ? 'paused' : h.status}>
          {label}
        </span>
      </div>
      <div className="hookRule">
        <strong>{title}</strong>
        <div>{detail}</div>
      </div>
      <div className="hookMeta">
        <span>
          <Clock3 size={13} aria-hidden />
          {h.once ? '单次触发' : '持续监控'}
        </span>
        {life && <span>{life}</span>}
        <span>已触发 {h.triggerCount} 次</span>
      </div>
      {h.lastTriggeredAt > 0 && <div className="hookLast">最近触发 {time(h.lastTriggeredAt, true)}</div>}
      <div className="between hookActions">
        <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          详细信息 <ChevronDown size={14} aria-hidden />
        </button>
        <div className="row">
          {active && (
            <button disabled={stale} onClick={() => action('pause')}>
              <Pause size={13} />
              暂停
            </button>
          )}
          {h.status === 'paused' && (
            <button disabled={stale} onClick={() => action('resume')}>
              <Play size={13} />
              恢复
            </button>
          )}
          <button disabled={stale} onClick={() => action('remove')}>
            <Trash2 size={13} />
            移除
          </button>
        </div>
      </div>
      {expanded && (
        <div className="hookDetail">
          <b>唤醒提示词</b>
          <div>{h.prompt || '—'}</div>
          <b>原始条件 · {h.kind.toUpperCase()}</b>
          <pre>{JSON.stringify(h.spec, null, 2)}</pre>
          <b>最近求值</b>
          <div>{h.lastEvalDetail || '暂无记录'}</div>
          <dl>
            <dt>创建时间</dt>
            <dd>{time(h.createdAt, true)}</dd>
            <dt>到期时间</dt>
            <dd>{h.expiresAt ? time(h.expiresAt, true) : '未设置'}</dd>
            <dt>优先级</dt>
            <dd>{h.priority}</dd>
            <dt>冷却时间</dt>
            <dd>{h.cooldownSec} 秒</dd>
            <dt>Hook ID</dt>
            <dd>{h.id}</dd>
            {h.planId && (
              <>
                <dt>绑定计划</dt>
                <dd>{h.planId}</dd>
              </>
            )}
            <dt>所属会话</dt>
            <dd>{h.sessionId || '未绑定'}</dd>
          </dl>
        </div>
      )}
    </article>
  )
}

export function HookList({ hooks, historyCount, ...props }: Props) {
  if (!hooks) return <small>正在读取盯盘监控…</small>
  const active = hooks.filter((h) => h.status === 'active')
  const paused = hooks.filter((h) => h.status === 'paused')
  const history = hooks.filter((h) => h.status === 'triggered' || h.status === 'expired')
  const total = historyCount ?? history.length
  const card = (h: QuantHookRecord) => <HookCard key={h.id} h={h} {...props} />
  return (
    <section className="hookList" aria-label="AI 盯盘监控">
      <div className="between hookHeading">
        <b className="row">
          <Radar size={17} aria-hidden />
          AI 盯盘监控
        </b>
        <span>{props.manual ? '手动模式' : active.length + ' 个运行中'}</span>
      </div>
      {props.stale && (
        <div className="warn" role="alert">
          刷新失败，以下为上次的监控记录，状态可能已过期。
        </div>
      )}
      {active.length ? active.map(card) : <small className="quiet">暂无运行中的监控</small>}
      <div className="hookGroups">
        <details>
          <summary>
            <Pause size={14} aria-hidden />
            已暂停<span>{paused.length}</span>
            <ChevronDown size={15} />
          </summary>
          {paused.length ? paused.map(card) : <small>暂无暂停记录</small>}
        </details>
        <details>
          <summary>
            <History size={15} aria-hidden />
            历史记录<span>{total}</span>
            <ChevronDown size={15} />
          </summary>
          {total > history.length && (
            <small>
              显示最近 {history.length} 条，共 {total} 条
            </small>
          )}
          {history.length ? history.map(card) : <small>暂无已触发或过期记录</small>}
        </details>
      </div>
    </section>
  )
}
