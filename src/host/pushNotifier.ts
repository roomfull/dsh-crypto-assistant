import { Decimal } from 'decimal.js'
import type { Store } from './store'
import { inferUmMarginAsset } from './autoGateway'
import { sanitizeMessage } from './credentials'
import { check } from './rules'
import { msg, type Dict } from '../shared/model'

export type BarkPushEvents = {
  fillsAndClose: boolean
  riskAlerts: boolean
  orderHangCancel: boolean
  accountCashflow: boolean
  protectionMove: boolean
}

export type BarkPushConfig = {
  enabled: boolean
  endpoint: string
  group: string
  ttlSec: number | null
  includePaper: boolean
  events: BarkPushEvents
}

export type BarkPushPublicState = {
  enabled: boolean
  hasEndpoint: boolean
  endpointMasked: string
  group: string
  ttlSec: number | null
  includePaper: boolean
  events: BarkPushEvents
  sentCount: number
  lastSentAt: number
  lastError: string
}

export type PlanPushEvent =
  | {
      kind: 'entry_fill'
      env: 'paper' | 'live'
      planId: string
      role: 'ENTRY' | 'ADD'
      symbol: string
      side: 'LONG' | 'SHORT'
      leverage: number
      sliceQty: string
      slicePrice: number
      filledQty: string
      targetQty: string
      openQty: string
      avgEntryPrice: number
      stopLossPrice: number
      takeProfitPrice: number | null
    }
  | {
      kind: 'plan_close'
      env: 'paper' | 'live'
      planId: string
      didTerminalClose: boolean
      symbol: string
      side: 'LONG' | 'SHORT'
      leverage: number
      sliceQty: string
      sliceExitPrice: number
      filledQty: string
      closedQty: string
      remainingQty: string
      avgEntryPrice: number
      avgExitPrice: number
      realizedPnl: number
      feeUsdt: number
      closeReason: string
    }
  | {
      kind: 'risk_alert'
      env: 'paper' | 'live'
      symbol: string
      dedupeKey: string
      message: string
    }
  | {
      kind: 'order_hang_cancel'
      env: 'paper' | 'live'
      planId: string
      action: 'placed' | 'canceled'
      role: 'ENTRY' | 'ADD' | 'CLOSE'
      symbol: string
      side: 'LONG' | 'SHORT'
      leverage: number
      qty: string
      price: number | null
      stopLossPrice?: number
      takeProfitPrice?: number | null
      reason?: string
    }
  | {
      kind: 'protection_move'
      env: 'paper' | 'live'
      planId: string
      symbol: string
      side: 'LONG' | 'SHORT'
      openQty: string
      avgEntryPrice: number
      stopLossPrice: number
      takeProfitPrice: number | null
    }

export type AccountCashflowPushEvent = {
  accountKey: string
  reason: string
  eventTime: number
  asset: string
  balanceChange: string
  walletBalance: string
}

const BARK_PUSH_PREF_KEY = 'barkPushConfig'
const RESERVED_SEGMENTS = new Set(['push', 'ping', 'healthz', 'info', 'register'])

export function defaultBarkPushConfig(): BarkPushConfig {
  return {
    enabled: false,
    endpoint: '',
    group: 'dsh-quant',
    ttlSec: null,
    includePaper: false,
    events: {
      fillsAndClose: true,
      riskAlerts: true,
      orderHangCancel: false,
      accountCashflow: false,
      protectionMove: false,
    },
  }
}

function isAllowedHttpHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase()
  if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.local')) return true
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h)) return true
  return false
}

export type ParsedBarkEndpoint = {
  canonicalUrl: string
  deviceKey: string
}

export function parseBarkEndpoint(rawInput: unknown): ParsedBarkEndpoint {
  const raw = typeof rawInput === 'string' ? rawInput.trim() : ''
  check(raw.length > 0, '请填写 Bark 推送地址或设备密钥')
  check(!/[\r\n\0]/.test(raw), 'Bark 推送地址包含非法控制字符')

  // Support pasting bare device key directly
  if (/^[A-Za-z0-9_-]{16,64}$/.test(raw) && !RESERVED_SEGMENTS.has(raw.toLowerCase())) {
    return {
      canonicalUrl: `https://api.day.app/${raw}`,
      deviceKey: raw,
    }
  }

  // Support pasting a full curl command snippet containing a Bark URL
  const urlMatch = raw.match(/https?:\/\/[^\s"'<>]+/i)
  const candidate = urlMatch ? urlMatch[0] : raw

  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    throw Error('Bark 推送地址格式无效，请粘贴形如 https://api.day.app/你的密钥 的地址')
  }

  check(!url.username && !url.password && !url.hash && Boolean(url.hostname), 'Bark 推送地址不能包含账号口令或锚点')
  if (url.protocol === 'http:') {
    check(isAllowedHttpHost(url.hostname), '公网 Bark 推送地址必须使用 HTTPS 加密协议')
  } else {
    check(url.protocol === 'https:', 'Bark 推送地址仅支持 HTTPS（或局域网自建 HTTP）')
  }

  const segments = url.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
  check(segments.length >= 1, 'Bark 推送地址缺少设备密钥路径（如 https://api.day.app/你的密钥）')

  const isOfficialHost = url.hostname.toLowerCase() === 'api.day.app'
  let keyIndex = 0
  if (isOfficialHost) {
    keyIndex = 0
  } else {
    // Self-hosted Bark may sit at /<key>[/title/body] or /bark/<key>[/title/body]
    let working = [...segments]
    if (
      working.length >= 3 &&
      working.at(-2)?.toLowerCase() === 'title' &&
      working.at(-1)?.toLowerCase() === 'body'
    ) {
      working = working.slice(0, -2)
    }
    if (/^[A-Za-z0-9_-]{16,64}$/.test(working[0]) && !RESERVED_SEGMENTS.has(working[0].toLowerCase())) {
      keyIndex = 0
    } else {
      keyIndex = working.length - 1
    }
  }

  const deviceKey = segments[keyIndex] || ''
  check(
    /^[A-Za-z0-9_-]{12,128}$/.test(deviceKey) && !RESERVED_SEGMENTS.has(deviceKey.toLowerCase()),
    'Bark 推送地址未识别到有效设备密钥（不支持无密钥的 /push 裸端点）',
  )

  const keepSegments = segments.slice(0, keyIndex + 1)
  return {
    canonicalUrl: `${url.origin}/${keepSegments.join('/')}`,
    deviceKey,
  }
}

export function maskBarkEndpoint(endpoint: string): string {
  if (!endpoint) return ''
  try {
    const { canonicalUrl, deviceKey } = parseBarkEndpoint(endpoint)
    const maskedKey =
      deviceKey.length <= 8
        ? deviceKey.slice(0, 2) + '••••' + deviceKey.slice(-2)
        : deviceKey.slice(0, 4) + '••••' + deviceKey.slice(-4)
    const idx = canonicalUrl.lastIndexOf('/' + deviceKey)
    if (idx >= 0) {
      return canonicalUrl.slice(0, idx + 1) + maskedKey
    }
    return canonicalUrl.replace(deviceKey, maskedKey)
  } catch {
    return '[已配置]'
  }
}

function fmtNum(v: number | string | null | undefined, maxDecimals = 6): string {
  if (v == null || v === '') return '—'
  try {
    const d = new Decimal(v)
    if (!d.isFinite()) return '—'
    return d.toDecimalPlaces(maxDecimals, Decimal.ROUND_HALF_UP).toFixed()
  } catch {
    return String(v)
  }
}

function fmtSigned(v: number, decimals = 4): string {
  if (!Number.isFinite(v)) return '0'
  const rounded = new Decimal(v).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP)
  if (rounded.isZero()) return `+${(0).toFixed(decimals)}`
  const sign = rounded.gt(0) ? '+' : '-'
  return `${sign}${rounded.abs().toFixed(decimals)}`
}

function closeReasonLabel(reason: string, netPnl: number): string {
  const r = String(reason || '').toUpperCase()
  if (r.includes('TAKE_PROFIT')) return '🎯 止盈平仓'
  if (r.includes('STOP_LOSS')) return '🛡️ 止损平仓'
  if (r.includes('EMERGENCY')) return '🚨 紧急保护平仓'
  if (r.includes('WATCHDOG')) return '⚠️ 风控削峰平仓'
  if (r.includes('OPPOSITE_LATE_FILL')) return '🔄 反向冲销平仓'
  if (r.includes('RECONCILED') || r.includes('EXTERNAL')) return '📋 对账平仓结清'
  if (r.includes('ACTIVE')) return netPnl >= 0 ? '✅ 主动平仓' : '⚪ 主动平仓'
  return netPnl >= 0 ? '✅ 平仓结清' : '🛡️ 平仓结清'
}

type CoalescedEntryFill = {
  env: 'paper' | 'live'
  planId: string
  role: 'ENTRY' | 'ADD'
  symbol: string
  side: 'LONG' | 'SHORT'
  leverage: number
  accQty: Decimal
  accQuote: Decimal
  filledQty: string
  targetQty: string
  openQty: string
  avgEntryPrice: number
  stopLossPrice: number
  takeProfitPrice: number | null
  timer: NodeJS.Timeout
}

type CoalescedPartialClose = {
  env: 'paper' | 'live'
  planId: string
  symbol: string
  side: 'LONG' | 'SHORT'
  leverage: number
  accQty: Decimal
  accQuote: Decimal
  remainingQty: string
  avgEntryPrice: number
  realizedPnl: number
  feeUsdt: number
  timer: NodeJS.Timeout
}

export type PushNotifierOptions = {
  fetchImpl?: typeof fetch
  coalesceMs?: number
  retryDelayMs?: number
  timeoutMs?: number
}

export class PushNotifier {
  private readonly fetchFn: typeof fetch
  private readonly coalesceMs: number
  private readonly retryDelayMs: number
  private readonly timeoutMs: number

  private entryBuckets = new Map<string, CoalescedEntryFill>()
  private partialCloseBuckets = new Map<string, CoalescedPartialClose>()
  private terminalCloseBuckets = new Map<
    string,
    { ev: Extract<PlanPushEvent, { kind: 'plan_close' }>; timer: NodeJS.Timeout }
  >()
  private retryTimers = new Set<NodeJS.Timeout>()
  private inFlightControllers = new Set<AbortController>()
  private closedPlanKeys = new Set<string>()
  private recentDedupe = new Map<string, number>()

  private sentCount = 0
  private lastSentAt = 0
  private lastError = ''
  private stopped = false

  constructor(
    private readonly store: Store,
    opts: PushNotifierOptions = {},
  ) {
    this.fetchFn = opts.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.coalesceMs = opts.coalesceMs ?? 2500
    this.retryDelayMs = opts.retryDelayMs ?? 1500
    this.timeoutMs = opts.timeoutMs ?? 8000
  }

  get config(): BarkPushConfig {
    const base = defaultBarkPushConfig()
    const saved = this.store.get<Partial<BarkPushConfig> | null>(BARK_PUSH_PREF_KEY, null)
    if (!saved || typeof saved !== 'object') return base

    let endpoint = ''
    if (typeof saved.endpoint === 'string' && saved.endpoint.trim()) {
      try {
        endpoint = parseBarkEndpoint(saved.endpoint).canonicalUrl
      } catch {
        endpoint = ''
      }
    }

    const group =
      typeof saved.group === 'string' && saved.group.trim()
        ? saved.group.trim().slice(0, 64)
        : base.group
    const ttlSec =
      typeof saved.ttlSec === 'number' && Number.isSafeInteger(saved.ttlSec) && saved.ttlSec > 0
        ? saved.ttlSec
        : null
    const ev: Partial<BarkPushEvents> =
      saved.events && typeof saved.events === 'object' ? saved.events : {}

    return {
      enabled: Boolean(saved.enabled) && Boolean(endpoint),
      endpoint,
      group,
      ttlSec,
      includePaper: Boolean(saved.includePaper),
      events: {
        fillsAndClose: typeof ev.fillsAndClose === 'boolean' ? ev.fillsAndClose : base.events.fillsAndClose,
        riskAlerts: typeof ev.riskAlerts === 'boolean' ? ev.riskAlerts : base.events.riskAlerts,
        orderHangCancel:
          typeof ev.orderHangCancel === 'boolean' ? ev.orderHangCancel : base.events.orderHangCancel,
        accountCashflow:
          typeof ev.accountCashflow === 'boolean' ? ev.accountCashflow : base.events.accountCashflow,
        protectionMove:
          typeof ev.protectionMove === 'boolean' ? ev.protectionMove : base.events.protectionMove,
      },
    }
  }

  publicState(): BarkPushPublicState {
    const cfg = this.config
    return {
      enabled: cfg.enabled,
      hasEndpoint: Boolean(cfg.endpoint),
      endpointMasked: maskBarkEndpoint(cfg.endpoint),
      group: cfg.group,
      ttlSec: cfg.ttlSec,
      includePaper: cfg.includePaper,
      events: cfg.events,
      sentCount: this.sentCount,
      lastSentAt: this.lastSentAt,
      lastError: this.lastError,
    }
  }

  updateFromPanel(patch: Dict): BarkPushPublicState {
    check(patch && typeof patch === 'object' && !Array.isArray(patch), '推送配置格式无效')
    const cur = this.config

    let nextEndpoint = cur.endpoint
    if (patch.clearEndpoint === true) {
      nextEndpoint = ''
    } else if (typeof patch.endpoint === 'string' && patch.endpoint.trim()) {
      nextEndpoint = parseBarkEndpoint(patch.endpoint).canonicalUrl
    }

    const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled
    if (nextEnabled && !nextEndpoint) {
      throw Error('开启 Bark 推送前，请先填写有效的 Bark 推送地址或设备密钥')
    }

    let nextGroup = cur.group
    if (patch.group !== undefined) {
      const g = String(patch.group ?? '').trim()
      check(!/[\r\n\0]/.test(g) && g.length <= 64, 'Bark 分组名称长度需在 64 字符以内')
      nextGroup = g || 'dsh-quant'
    }

    let nextTtl: number | null = cur.ttlSec
    if (patch.ttlSec !== undefined) {
      if (patch.ttlSec === null || patch.ttlSec === '' || patch.ttlSec === 0 || patch.ttlSec === '0') {
        nextTtl = null
      } else {
        const n = Number(patch.ttlSec)
        check(Number.isSafeInteger(n) && n >= 1 && n <= 31_536_000, '保留时间 ttl 须为 1 ~ 31536000 的整数秒，或留空永久保留')
        nextTtl = n
      }
    }

    const patchEv: Dict = patch.events && typeof patch.events === 'object' ? patch.events : {}
    const nextConfig: BarkPushConfig = {
      enabled: nextEnabled && Boolean(nextEndpoint),
      endpoint: nextEndpoint,
      group: nextGroup,
      ttlSec: nextTtl,
      includePaper: patch.includePaper !== undefined ? Boolean(patch.includePaper) : cur.includePaper,
      events: {
        fillsAndClose:
          patchEv.fillsAndClose !== undefined ? Boolean(patchEv.fillsAndClose) : cur.events.fillsAndClose,
        riskAlerts: patchEv.riskAlerts !== undefined ? Boolean(patchEv.riskAlerts) : cur.events.riskAlerts,
        orderHangCancel:
          patchEv.orderHangCancel !== undefined
            ? Boolean(patchEv.orderHangCancel)
            : cur.events.orderHangCancel,
        accountCashflow:
          patchEv.accountCashflow !== undefined
            ? Boolean(patchEv.accountCashflow)
            : cur.events.accountCashflow,
        protectionMove:
          patchEv.protectionMove !== undefined
            ? Boolean(patchEv.protectionMove)
            : cur.events.protectionMove,
      },
    }

    this.store.set(BARK_PUSH_PREF_KEY, nextConfig)
    if (!nextConfig.endpoint) {
      this.lastError = ''
    }
    return this.publicState()
  }

  async sendTestPush(override?: Dict): Promise<BarkPushPublicState> {
    const cur = this.config
    const rawEndpoint =
      typeof override?.endpoint === 'string' && override.endpoint.trim()
        ? override.endpoint.trim()
        : cur.endpoint
    check(rawEndpoint, '请先填写 Bark 推送地址后再发送测试通知')
    const parsed = parseBarkEndpoint(rawEndpoint)
    const group =
      typeof override?.group === 'string' && override.group.trim()
        ? override.group.trim().slice(0, 64)
        : cur.group
    let ttlSec = cur.ttlSec
    if (override?.ttlSec !== undefined) {
      if (override.ttlSec === null || override.ttlSec === '' || Number(override.ttlSec) === 0) {
        ttlSec = null
      } else {
        const n = Number(override.ttlSec)
        check(Number.isSafeInteger(n) && n >= 1 && n <= 31_536_000, '保留时间 ttl 须为正整数秒或留空')
        ttlSec = n
      }
    }

    const nowStr = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    await this.deliverOnce(
      parsed,
      {
        title: '🔔 DSH 币圈助手 · 推送连通测试',
        body: `Bark 实时通知通道已就绪 (${nowStr})\n分组: ${group}${ttlSec ? ` · TTL: ${ttlSec}s` : ' · 历史长期保留'}`,
        group,
        ttlSec,
      },
      true,
    )
    return this.publicState()
  }

  private clearClosedMarkersForPlan(planId: string): void {
    if (!planId) return
    const pendingTerm = this.terminalCloseBuckets.get(planId)
    if (pendingTerm) {
      clearTimeout(pendingTerm.timer)
      this.terminalCloseBuckets.delete(planId)
    }
    const prefix = planId + ':'
    for (const k of [...this.closedPlanKeys]) {
      if (k === planId || k.startsWith(prefix)) {
        this.closedPlanKeys.delete(k)
      }
    }
  }

  private hasClosedMarkerForPlan(planId: string, closedQty?: string): boolean {
    if (closedQty !== undefined) {
      return this.closedPlanKeys.has(`${planId}:${closedQty}`)
    }
    const prefix = planId + ':'
    for (const k of this.closedPlanKeys) {
      if (k === planId || k.startsWith(prefix)) return true
    }
    return false
  }

  handlePlanEvent(ev: PlanPushEvent): void {
    if (this.stopped) return
    if (ev.kind === 'entry_fill') {
      // A revived plan receiving a late fill must never have its subsequent second close swallowed!
      this.clearClosedMarkersForPlan(ev.planId)
    }
    const cfg = this.config
    if (!cfg.enabled || !cfg.endpoint) return
    if (ev.env === 'paper' && !cfg.includePaper) return

    switch (ev.kind) {
      case 'entry_fill': {
        if (!cfg.events.fillsAndClose) return
        this.enqueueEntryFill(ev)
        return
      }
      case 'plan_close': {
        if (!cfg.events.fillsAndClose) return
        this.enqueuePlanClose(ev)
        return
      }
      case 'risk_alert': {
        if (!cfg.events.riskAlerts) return
        const key = `risk:${ev.env}:${ev.dedupeKey}`
        if (this.isDuplicateWithin(key, 60_000)) return
        const prefix = ev.env === 'paper' ? '[模拟] ' : ''
        const symTag = ev.symbol && ev.symbol !== 'ACCOUNT' ? ` · ${ev.symbol}` : ''
        this.dispatchAsync(`${prefix}🚨 风控告警${symTag}`, ev.message)
        return
      }
      case 'order_hang_cancel': {
        if (!cfg.events.orderHangCancel) return
        const prefix = ev.env === 'paper' ? '[模拟] ' : ''
        const unit = inferUmMarginAsset(ev.symbol)
        const dirText = ev.side === 'LONG' ? '多' : '空'
        const roleLabel = ev.role === 'ADD' ? `加${dirText}` : ev.role === 'CLOSE' ? `平${dirText}` : `开${dirText}`
        if (ev.action === 'placed') {
          const pxStr = ev.price != null && ev.price > 0 ? fmtNum(ev.price, 6) : '市价'
          const protLine =
            ev.stopLossPrice != null
              ? `\n保护: 止损 ${fmtNum(ev.stopLossPrice, 6)}${ev.takeProfitPrice != null ? ` / 止盈 ${fmtNum(ev.takeProfitPrice, 6)}` : ''}`
              : ''
          const notionalStr =
            ev.price != null && ev.price > 0
              ? ` (约 ${new Decimal(ev.qty).mul(ev.price).toFixed(2)} ${unit})`
              : ''
          this.dispatchAsync(
            `${prefix}📌 委托已挂出 · ${ev.symbol}`,
            `动作: ${roleLabel} (${ev.side} ${ev.leverage}×)\n委托: ${fmtNum(ev.qty, 6)} @ ${pxStr}${notionalStr}${protLine}`,
          )
        } else {
          const pxStr = ev.price != null && ev.price > 0 ? ` @ ${fmtNum(ev.price, 6)}` : ''
          this.dispatchAsync(
            `${prefix}🗑️ 委托已撤销 · ${ev.symbol}`,
            `动作: ${roleLabel}未成部分撤单\n数量: ${fmtNum(ev.qty, 6)}${pxStr}${ev.reason ? `\n原因: ${ev.reason}` : ''}`,
          )
        }
        return
      }
      case 'protection_move': {
        if (!cfg.events.protectionMove) return
        const prefix = ev.env === 'paper' ? '[模拟] ' : ''
        this.dispatchAsync(
          `${prefix}🔒 保护位已更新 · ${ev.symbol}`,
          `持仓: ${fmtNum(ev.openQty, 6)} (${ev.side}) · 均价 ${fmtNum(ev.avgEntryPrice, 6)}\n新保护: 止损 ${fmtNum(ev.stopLossPrice, 6)}${ev.takeProfitPrice != null ? ` / 止盈 ${fmtNum(ev.takeProfitPrice, 6)}` : ''}`,
        )
        return
      }
    }
  }

  handleAccountCashflow(ev: AccountCashflowPushEvent): void {
    if (this.stopped) return
    const cfg = this.config
    if (!cfg.enabled || !cfg.endpoint || !cfg.events.accountCashflow) return
    const reason = String(ev.reason || '').toUpperCase()
    if (!reason || reason === 'ORDER' || reason === 'ACCOUNT_CONFIG_UPDATE' || reason === 'MULTI_ASSETS_MODE_CHANGE') {
      return
    }
    let delta: Decimal
    try {
      delta = new Decimal(ev.balanceChange || '0')
    } catch {
      return
    }
    if (!delta.isFinite() || delta.isZero()) return

    const dedupeKey = `cash:${ev.accountKey}:${reason}:${ev.asset}:${ev.eventTime}:${delta.toFixed()}`
    if (this.isDuplicateWithin(dedupeKey, 600_000)) return

    const signed = (delta.gt(0) ? '+' : '') + fmtNum(delta.toFixed(), 6)
    const label =
      reason === 'FUNDING_FEE'
        ? '💸 资金费结算'
        : reason.includes('TRANSFER') || reason.includes('DEPOSIT')
          ? delta.gt(0)
            ? '💰 资金划转入账'
            : '📤 资金划转转出'
          : reason.includes('WITHDRAW')
            ? '📤 资金提现'
            : `💳 账户资金变动`

    this.dispatchAsync(
      `${label} · ${signed} ${ev.asset}`,
      `类型: ${reason}\n变动: ${signed} ${ev.asset}\n钱包余额: ${fmtNum(ev.walletBalance, 4)} ${ev.asset}`,
    )
  }

  private enqueueEntryFill(ev: Extract<PlanPushEvent, { kind: 'entry_fill' }>) {
    this.clearClosedMarkersForPlan(ev.planId)
    let sliceDec: Decimal
    try {
      sliceDec = new Decimal(ev.sliceQty || '0')
    } catch {
      return
    }
    if (!sliceDec.isFinite() || sliceDec.lte(0)) return

    const bucketKey = `${ev.planId}:${ev.role}`
    const existing = this.entryBuckets.get(bucketKey)
    const sliceQuote = sliceDec.mul(ev.slicePrice > 0 ? ev.slicePrice : ev.avgEntryPrice)

    if (existing) {
      clearTimeout(existing.timer)
      existing.accQty = existing.accQty.plus(sliceDec)
      existing.accQuote = existing.accQuote.plus(sliceQuote)
      existing.filledQty = ev.filledQty
      existing.targetQty = ev.targetQty
      existing.openQty = ev.openQty
      existing.avgEntryPrice = ev.avgEntryPrice
      existing.stopLossPrice = ev.stopLossPrice
      existing.takeProfitPrice = ev.takeProfitPrice
    } else {
      const placeholderTimer = setTimeout(() => {}, 0)
      clearTimeout(placeholderTimer)
      this.entryBuckets.set(bucketKey, {
        env: ev.env,
        planId: ev.planId,
        role: ev.role,
        symbol: ev.symbol,
        side: ev.side,
        leverage: ev.leverage,
        accQty: sliceDec,
        accQuote: sliceQuote,
        filledQty: ev.filledQty,
        targetQty: ev.targetQty,
        openQty: ev.openQty,
        avgEntryPrice: ev.avgEntryPrice,
        stopLossPrice: ev.stopLossPrice,
        takeProfitPrice: ev.takeProfitPrice,
        timer: placeholderTimer,
      })
    }

    const bucket = this.entryBuckets.get(bucketKey)!
    const isFull =
      new Decimal(bucket.targetQty || '0').gt(0) &&
      new Decimal(bucket.filledQty || '0').gte(bucket.targetQty)

    if (isFull || this.coalesceMs <= 0) {
      this.flushEntryBucket(bucketKey)
    } else {
      const t = setTimeout(() => this.flushEntryBucket(bucketKey), this.coalesceMs)
      t.unref?.()
      bucket.timer = t
    }
  }

  private flushEntryBucket(bucketKey: string) {
    const b = this.entryBuckets.get(bucketKey)
    if (!b) return
    clearTimeout(b.timer)
    this.entryBuckets.delete(bucketKey)

    const prefix = b.env === 'paper' ? '[模拟] ' : ''
    const unit = inferUmMarginAsset(b.symbol)
    const sliceAvg = b.accQty.gt(0) ? b.accQuote.div(b.accQty).toNumber() : b.avgEntryPrice
    const notional = b.accQuote.toFixed(2)
    const isPartial =
      new Decimal(b.targetQty || '0').gt(0) && new Decimal(b.filledQty || '0').lt(b.targetQty)
    const actionLabel =
      b.role === 'ADD'
        ? b.side === 'LONG'
          ? '🟢 加多成交'
          : '🔴 加空成交'
        : b.side === 'LONG'
          ? '🟢 开多成交'
          : '🔴 开空成交'

    const title = `${prefix}${actionLabel}${isPartial ? ' (部分)' : ''} · ${b.symbol}`
    const body =
      `成交: ${fmtNum(b.accQty.toFixed(), 6)} @ ${fmtNum(sliceAvg, 6)} (名义 ${notional} ${unit}, ${b.leverage}×)\n` +
      `持仓: ${fmtNum(b.openQty, 6)} · 均价 ${fmtNum(b.avgEntryPrice, 6)}\n` +
      `保护: 止损 ${fmtNum(b.stopLossPrice, 6)}${b.takeProfitPrice != null ? ` / 止盈 ${fmtNum(b.takeProfitPrice, 6)}` : ''}`

    this.dispatchAsync(title, body)
  }

  private enqueuePlanClose(ev: Extract<PlanPushEvent, { kind: 'plan_close' }>) {
    if (ev.didTerminalClose) {
      // Flush any pending entry fill bucket first so open notification never arrives after close
      for (const key of [...this.entryBuckets.keys()]) {
        if (key.startsWith(ev.planId + ':')) this.flushEntryBucket(key)
      }
      // Supersede any pending partial-close bucket so rapid multi-slice full close sends 1 clean settlement push
      const pendingPartial = this.partialCloseBuckets.get(ev.planId)
      if (pendingPartial) {
        clearTimeout(pendingPartial.timer)
        this.partialCloseBuckets.delete(ev.planId)
      }

      if (this.hasClosedMarkerForPlan(ev.planId, ev.closedQty)) return

      const existingTerm = this.terminalCloseBuckets.get(ev.planId)
      if (existingTerm) {
        clearTimeout(existingTerm.timer)
        existingTerm.ev = ev
      } else {
        const placeholderTimer = setTimeout(() => {}, 0)
        clearTimeout(placeholderTimer)
        this.terminalCloseBuckets.set(ev.planId, { ev, timer: placeholderTimer })
      }

      if (ev.env === 'paper' || this.coalesceMs <= 0) {
        this.flushTerminalCloseBucket(ev.planId)
      } else {
        const bucket = this.terminalCloseBuckets.get(ev.planId)!
        const settleDelayMs = Math.min(this.coalesceMs, 800)
        const t = setTimeout(() => this.flushTerminalCloseBucket(ev.planId), settleDelayMs)
        t.unref?.()
        bucket.timer = t
      }
      return
    }

    // Partial close while position remains open
    let sliceDec: Decimal
    try {
      sliceDec = new Decimal(ev.sliceQty || '0')
    } catch {
      return
    }
    if (
      !sliceDec.isFinite() ||
      sliceDec.lte(0) ||
      this.hasClosedMarkerForPlan(ev.planId, ev.closedQty) ||
      this.terminalCloseBuckets.has(ev.planId)
    ) {
      return
    }

    const sliceQuote = sliceDec.mul(ev.sliceExitPrice > 0 ? ev.sliceExitPrice : ev.avgExitPrice)
    const existing = this.partialCloseBuckets.get(ev.planId)
    if (existing) {
      clearTimeout(existing.timer)
      existing.accQty = existing.accQty.plus(sliceDec)
      existing.accQuote = existing.accQuote.plus(sliceQuote)
      existing.remainingQty = ev.remainingQty
      existing.avgEntryPrice = ev.avgEntryPrice
      existing.realizedPnl = ev.realizedPnl
      existing.feeUsdt = ev.feeUsdt
    } else {
      const placeholderTimer = setTimeout(() => {}, 0)
      clearTimeout(placeholderTimer)
      this.partialCloseBuckets.set(ev.planId, {
        env: ev.env,
        planId: ev.planId,
        symbol: ev.symbol,
        side: ev.side,
        leverage: ev.leverage,
        accQty: sliceDec,
        accQuote: sliceQuote,
        remainingQty: ev.remainingQty,
        avgEntryPrice: ev.avgEntryPrice,
        realizedPnl: ev.realizedPnl,
        feeUsdt: ev.feeUsdt,
        timer: placeholderTimer,
      })
    }

    const bucket = this.partialCloseBuckets.get(ev.planId)!
    if (this.coalesceMs <= 0) {
      this.flushPartialCloseBucket(ev.planId)
    } else {
      const t = setTimeout(() => this.flushPartialCloseBucket(ev.planId), this.coalesceMs)
      t.unref?.()
      bucket.timer = t
    }
  }

  private flushTerminalCloseBucket(planId: string) {
    const b = this.terminalCloseBuckets.get(planId)
    if (!b) return
    clearTimeout(b.timer)
    this.terminalCloseBuckets.delete(planId)

    const ev = b.ev
    const closeDedupeKey = `${ev.planId}:${ev.closedQty}`
    if (this.hasClosedMarkerForPlan(ev.planId, ev.closedQty)) return
    this.closedPlanKeys.add(closeDedupeKey)
    if (this.closedPlanKeys.size > 600) {
      const oldest = this.closedPlanKeys.values().next().value
      if (oldest) this.closedPlanKeys.delete(oldest)
    }

    const prefix = ev.env === 'paper' ? '[模拟] ' : ''
    const unit = inferUmMarginAsset(ev.symbol)
    const netPnl = ev.realizedPnl - ev.feeUsdt
    const label = closeReasonLabel(ev.closeReason, netPnl)
    const dirText = ev.side === 'LONG' ? '多' : '空'

    const title = `${prefix}${label} · ${ev.symbol} (${fmtSigned(netPnl, 2)} ${unit})`
    const body =
      `方向: ${dirText} (${ev.side} ${ev.leverage}×) · 结清 ${fmtNum(ev.filledQty, 6)}\n` +
      `均价: 开 ${fmtNum(ev.avgEntryPrice, 6)} → 平 ${fmtNum(ev.avgExitPrice, 6)}\n` +
      `净盈亏: ${fmtSigned(netPnl, 4)} ${unit} (毛 ${fmtSigned(ev.realizedPnl, 4)} / 费 ${ev.feeUsdt.toFixed(4)})`

    this.dispatchAsync(title, body)
  }

  private flushPartialCloseBucket(planId: string) {
    const b = this.partialCloseBuckets.get(planId)
    if (!b) return
    clearTimeout(b.timer)
    this.partialCloseBuckets.delete(planId)

    const prefix = b.env === 'paper' ? '[模拟] ' : ''
    const unit = inferUmMarginAsset(b.symbol)
    const slicePx = b.accQty.gt(0) ? b.accQuote.div(b.accQty).toNumber() : 0
    const cumNet = b.realizedPnl - b.feeUsdt

    const title = `${prefix}✂️ 分批减仓 · ${b.symbol}`
    const body =
      `减仓: ${fmtNum(b.accQty.toFixed(), 6)} @ ${fmtNum(slicePx, 6)} · 剩余持仓 ${fmtNum(b.remainingQty, 6)}\n` +
      `开仓均价: ${fmtNum(b.avgEntryPrice, 6)} · 累计净盈亏 ${fmtSigned(cumNet, 4)} ${unit}`

    this.dispatchAsync(title, body)
  }

  private isDuplicateWithin(key: string, windowMs: number): boolean {
    const now = Date.now()
    for (const [k, ts] of this.recentDedupe) {
      if (now - ts > 600_000) this.recentDedupe.delete(k)
    }
    const prev = this.recentDedupe.get(key)
    if (prev != null && now - prev < windowMs) return true
    this.recentDedupe.set(key, now)
    return false
  }

  private dispatchAsync(title: string, body: string): void {
    const cfg = this.config
    if (!cfg.enabled || !cfg.endpoint || this.stopped) return
    let parsed: ParsedBarkEndpoint
    try {
      parsed = parseBarkEndpoint(cfg.endpoint)
    } catch {
      return
    }
    const payload = {
      title,
      body,
      group: cfg.group,
      ttlSec: cfg.ttlSec,
    }
    void this.deliverWithRetry(parsed, payload).catch(() => {})
  }

  private async deliverWithRetry(
    parsed: ParsedBarkEndpoint,
    payload: { title: string; body: string; group: string; ttlSec: number | null },
  ): Promise<void> {
    try {
      await this.deliverOnce(parsed, payload, false)
    } catch (firstErr) {
      if (this.stopped) return
      const retryable = !(firstErr as any)?.definite4xx
      if (!retryable) return
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          this.retryTimers.delete(t)
          resolve()
        }, this.retryDelayMs)
        t.unref?.()
        this.retryTimers.add(t)
      })
      if (this.stopped) return
      await this.deliverOnce(parsed, payload, false).catch(() => {})
    }
  }

  private async deliverOnce(
    parsed: ParsedBarkEndpoint,
    payload: { title: string; body: string; group: string; ttlSec: number | null },
    throwOnError: boolean,
  ): Promise<void> {
    const ctrl = new AbortController()
    this.inFlightControllers.add(ctrl)
    const timeout = setTimeout(() => ctrl.abort(Error('Bark 请求超时')), this.timeoutMs)
    timeout.unref?.()

    try {
      const reqBody: Dict = {
        title: payload.title,
        body: payload.body,
        group: payload.group || 'dsh-quant',
        isArchive: '1',
      }
      if (payload.ttlSec != null && payload.ttlSec > 0) {
        reqBody.ttl = payload.ttlSec
      }

      const res = await this.fetchFn(parsed.canonicalUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          accept: 'application/json',
        },
        body: JSON.stringify(reqBody),
        signal: ctrl.signal,
      })

      let respJson: Dict | null = null
      try {
        respJson = (await res.json()) as Dict
      } catch {}

      const barkCode = respJson?.code != null ? Number(respJson.code) : res.status
      if (!res.ok || (Number.isFinite(barkCode) && barkCode !== 200)) {
        const detail = respJson?.message ? String(respJson.message) : `HTTP ${res.status}`
        const err = new Error(`Bark 推送失败 (${barkCode}) · ${detail}`) as Error & { definite4xx?: boolean }
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          err.definite4xx = true
        }
        throw err
      }

      this.sentCount++
      this.lastSentAt = Date.now()
      this.lastError = ''
    } catch (e) {
      const safeErr = sanitizeMessage(msg(e), [parsed.deviceKey, parsed.canonicalUrl], true)
      this.lastError = safeErr
      if (throwOnError) {
        const wrapped = new Error(safeErr) as Error & { definite4xx?: boolean }
        wrapped.definite4xx = (e as any)?.definite4xx
        throw wrapped
      }
      throw e
    } finally {
      clearTimeout(timeout)
      this.inFlightControllers.delete(ctrl)
    }
  }

  shutdown(): void {
    this.stopped = true
    for (const b of this.entryBuckets.values()) clearTimeout(b.timer)
    this.entryBuckets.clear()
    for (const b of this.partialCloseBuckets.values()) clearTimeout(b.timer)
    this.partialCloseBuckets.clear()
    for (const b of this.terminalCloseBuckets.values()) clearTimeout(b.timer)
    this.terminalCloseBuckets.clear()
    for (const t of this.retryTimers) clearTimeout(t)
    this.retryTimers.clear()
    for (const c of this.inFlightControllers) {
      try {
        c.abort()
      } catch {}
    }
    this.inFlightControllers.clear()
  }
}
