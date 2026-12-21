import type { QuantHookRecord } from '../host/hooks'
import type { Dict } from '../shared/model'

const units: Record<string, string> = { m: '分钟', h: '小时', d: '天', w: '周' }
const comparisons: Record<string, string> = {
  gt: '高于',
  gte: '不低于',
  lt: '低于',
  lte: '不高于',
  eq: '等于',
  cross_above: '向上突破',
  cross_below: '向下跌破',
}
const priceOps: Record<string, string> = {
  above: 'gte',
  below: 'lte',
  lte: 'lte',
  cross_above: 'cross_above',
  cross_below: 'cross_below',
}
const fields: Record<string, string> = {
  close: '收盘价',
  lastPrice: '最新价',
  markPrice: '标记价',
  volumeRatio: '量比',
  macdHist: 'MACD 柱',
}
const orderEvents: Record<string, string> = {
  filled: '全部成交',
  partially_filled: '部分成交',
  canceled: '撤销或过期',
  any: '任意状态变化',
}
const number = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 15 })
const numeric = (x: unknown) =>
  (typeof x === 'number' || (typeof x === 'string' && x.trim() !== '')) && Number.isFinite(Number(x))
const only = (x: Dict, keys: string[]) => Object.keys(x).every((k) => keys.includes(k))

// Recognize just the adjacent-bar reversal. A standalone MACD direction or
// a sequence with additional filters is not equivalent to a sign change.
function macdFlip(x: Dict) {
  const steps = x.sequence
  if (
    !Array.isArray(steps) ||
    steps.length !== 2 ||
    !only(x, ['interval', 'higher', 'model', 'side', 'all', 'sequence'])
  )
    return false
  if (
    x.all &&
    (!Array.isArray(x.all) || x.all.length !== 1 || x.all[0]?.key !== 'macd' || !only(x.all[0], ['key']))
  )
    return false
  return steps.every(
    (step, i) =>
      step?.key === 'macd' &&
      only(step, ['key', 'opposite', 'within', 'withinBars']) &&
      (step.withinBars ?? step.within) === 1 &&
      Boolean(step.opposite) === (i === 0),
  )
}

export function hookSummary(h: Pick<QuantHookRecord, 'kind' | 'spec' | 'interval' | 'onBarClose'>) {
  const s = h.spec
  const span = h.interval.replace(/^(\d+)([mhdw])$/, (_, n, unit) => n + ' ' + units[unit])
  const cadence = h.onBarClose ? span + '收盘检查' : '盘中检查'
  const fallback = { title: '自定义组合条件', detail: cadence + '，展开查看原始条件' }
  if (!s || typeof s !== 'object') return fallback
  if (h.kind === 'order') {
    const events = Array.isArray(s.events) ? s.events : Array.isArray(s.on) ? s.on : [s.event || 'filled']
    const labels = events.map((k: unknown) => {
      const key = String(k).toLowerCase()
      return Object.hasOwn(orderEvents, key) ? orderEvents[key] : undefined
    })
    return {
      title: '监听订单事件',
      detail: labels.length && labels.every(Boolean) ? labels.join('、') : '展开查看事件条件',
    }
  }
  if (h.kind === 'price') {
    const field = s.useLastPrice ? '最新价' : '标记价'
    const rule = s.rule || 'above'
    if (['leave_zone', 'enter_zone', 'between'].includes(rule)) {
      const lo = s.min ?? s.low,
        hi = s.max ?? s.high
      if (!numeric(lo) || !numeric(hi)) return fallback
      const min = number.format(lo),
        max = number.format(hi)
      return rule === 'leave_zone'
        ? { title: '价格离开指定区间', detail: field + '低于 ' + min + ' 或高于 ' + max }
        : { title: '价格进入指定区间', detail: field + '在 ' + min + ' 至 ' + max + ' 之间' }
    }
    const value = s.threshold ?? s.price ?? s.value
    const op = comparisons[priceOps[rule]]
    return op && numeric(value) ? { title: '价格提醒', detail: field + op + ' ' + number.format(value) } : fallback
  }
  const rawExprSpec = s.episode !== undefined ? Object.fromEntries(Object.entries(s).filter(([k]) => k !== 'episode')) : s
  const x = rawExprSpec.expr ?? rawExprSpec.condition ?? rawExprSpec
  if (!x || typeof x !== 'object' || Array.isArray(x)) return fallback
  if (macdFlip(x)) {
    const direction = x.side === 'long' ? '由负转正' : x.side === 'short' ? '由正转负' : '正负切换'
    return { title: 'MACD 动能翻向', detail: cadence + ' · MACD 柱' + direction }
  }
  if (!only(x, ['left', 'field', 'key', 'op', 'value', 'right'])) return fallback
  if (['left', 'field', 'key'].filter((k) => k in x).length !== 1 || ('right' in x && 'value' in x))
    return fallback
  const left = x.left ?? x.field ?? x.key,
    right = x.right ?? x.value
  if (
    typeof left !== 'string' ||
    !Object.hasOwn(fields, left) ||
    !Object.hasOwn(comparisons, x.op) ||
    typeof right !== 'number' ||
    !Number.isFinite(right)
  )
    return fallback
  if (h.onBarClose && left === 'close' && x.op === 'gt' && right === 0)
    return { title: '全局行情复查', detail: '每 ' + span + '收盘检查' }
  return {
    title: left === 'close' ? 'K 线价格提醒' : '指标提醒',
    detail: (h.onBarClose ? span : '盘中') + fields[left] + comparisons[x.op] + ' ' + number.format(right),
  }
}

export function hookLifetime(h: Pick<QuantHookRecord, 'status' | 'expiresAt'>, now: number) {
  if (h.status === 'triggered' || h.status === 'expired') return ''
  if (!h.expiresAt) return '长期有效'
  const seconds = Math.ceil((h.expiresAt - now) / 1000)
  if (seconds <= 0) return '有效期已过'
  if (seconds < 60) return '剩余 ' + seconds + ' 秒'
  if (seconds < 3600) return '剩余 ' + Math.ceil(seconds / 60) + ' 分钟'
  return '剩余 ' + Math.floor(seconds / 3600) + ' 小时 ' + Math.floor((seconds % 3600) / 60) + ' 分钟'
}
