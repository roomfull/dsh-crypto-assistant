import { Decimal } from 'decimal.js'
import type { Store } from './store'
import { check } from './rules'
import type { Dict } from '../shared/model'

export type QuantAuthMode = 'manual' | 'paper' | 'live'

export type QuantAuthConfig = {
  mode: QuantAuthMode
  boundLiveUid: string
  paused: boolean
  symbolWhitelist: string[]
  maxLeverage: number
  maxRiskPerTradeUsdt: number
  maxSymbolExposureUsdt: number
  maxTotalExposureUsdt: number
  maxDailyLossUsdt: number
  cooldownMs: number
  maxDailyWakeups: number
  aiDecisionTimeoutSec: number
  workspacePath: string
}

export type AddRiskCheckInput = {
  envKey: string
  symbol: string
  side: 'LONG' | 'SHORT'
  hedgeMode: boolean
  currentOpenQty: string
  currentAvgEntryPrice: number
  addRefPrice: number
  addQty: string
  stopLossPrice: number
  takeProfitPrice?: number
  markPrice: number
  leverage: number
  quoteAgeMs: number
  existingPositions: { symbol: string; side: 'LONG' | 'SHORT'; qty: string; markPrice: number }[]
  openEntryOrders: { symbol: string; side: 'BUY' | 'SELL'; remainingQty: string; price: number }[]
  dailyNetPnlUsdt: number
  now?: number
}

const QUANT_AUTH_PREF_KEY = 'quantAuthConfig'

export function defaultQuantAuthConfig(): QuantAuthConfig {
  return {
    mode: 'manual',
    boundLiveUid: '',
    paused: false,
    symbolWhitelist: ['BTCUSDT', 'ETHUSDT'],
    maxLeverage: 5,
    maxRiskPerTradeUsdt: 25,
    maxSymbolExposureUsdt: 500,
    maxTotalExposureUsdt: 1000,
    maxDailyLossUsdt: 60,
    cooldownMs: 5000,
    // 0 = unlimited daily wakeups (cost control relies on event-driven hooks rather than throttling the Agent)
    maxDailyWakeups: 0,
    // Default 60s thinking window for AI to decide on unexpected post-fill risk breaches (0 = alert only, no auto-trim)
    aiDecisionTimeoutSec: 60,
    // Unbound by default so unconfigured instances and automated tests never pollute user directories
    workspacePath: '',
  }
}

export class AccountMutex {
  private queues = new Map<string, Promise<unknown>>()

  async run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = prev.then(() => gate, () => gate)
    this.queues.set(key, tail)
    await prev.catch(() => {})
    try {
      return await work()
    } finally {
      release()
      if (this.queues.get(key) === tail) this.queues.delete(key)
    }
  }
}

export type OpenRiskCheckInput = {
  envKey: string
  symbol: string
  side: 'LONG' | 'SHORT'
  hedgeMode: boolean
  entryRefPrice: number
  stopLossPrice: number
  takeProfitPrice?: number
  finalQty: string
  leverage: number
  quoteAgeMs: number
  existingPositions: { symbol: string; side: 'LONG' | 'SHORT'; qty: string; markPrice: number }[]
  openEntryOrders: { symbol: string; side: 'BUY' | 'SELL'; remainingQty: string; price: number }[]
  dailyNetPnlUsdt: number
  now?: number
}

export function utc8DayKey(ms = Date.now()): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)
}

export function utc8DayStartMs(ms = Date.now()): number {
  const dayStr = utc8DayKey(ms)
  return Date.parse(`${dayStr}T00:00:00.000Z`) - 8 * 3600_000
}

export class RiskGuard {
  readonly mutex = new AccountMutex()
  private lastOpenTime = new Map<string, number>()

  constructor(private readonly store: Store) {}

  get config(): QuantAuthConfig {
    // Deliberately ignores legacy 'extraConfirmation' so upgrading from <=3.1.x always defaults to 'manual'.
    const saved = this.store.get<Partial<QuantAuthConfig> | null>(QUANT_AUTH_PREF_KEY, null)
    const base = defaultQuantAuthConfig()
    if (!saved || typeof saved !== 'object') return base
    const mode: QuantAuthMode =
      saved.mode === 'paper' || saved.mode === 'live' || saved.mode === 'manual' ? saved.mode : 'manual'
    return {
      mode,
      boundLiveUid: typeof saved.boundLiveUid === 'string' ? saved.boundLiveUid : '',
      paused: Boolean(saved.paused),
      symbolWhitelist: Array.isArray(saved.symbolWhitelist)
        ? saved.symbolWhitelist.map((s) => String(s).trim().toUpperCase()).filter(Boolean)
        : base.symbolWhitelist,
      maxLeverage: Number.isSafeInteger(saved.maxLeverage) && saved.maxLeverage! >= 1 ? saved.maxLeverage! : base.maxLeverage,
      maxRiskPerTradeUsdt:
        typeof saved.maxRiskPerTradeUsdt === 'number' && Number.isFinite(saved.maxRiskPerTradeUsdt) && saved.maxRiskPerTradeUsdt >= 0
          ? saved.maxRiskPerTradeUsdt
          : base.maxRiskPerTradeUsdt,
      maxSymbolExposureUsdt:
        typeof saved.maxSymbolExposureUsdt === 'number' && Number.isFinite(saved.maxSymbolExposureUsdt) && saved.maxSymbolExposureUsdt >= 0
          ? saved.maxSymbolExposureUsdt
          : base.maxSymbolExposureUsdt,
      maxTotalExposureUsdt:
        typeof saved.maxTotalExposureUsdt === 'number' && Number.isFinite(saved.maxTotalExposureUsdt) && saved.maxTotalExposureUsdt >= 0
          ? saved.maxTotalExposureUsdt
          : base.maxTotalExposureUsdt,
      maxDailyLossUsdt:
        typeof saved.maxDailyLossUsdt === 'number' && Number.isFinite(saved.maxDailyLossUsdt) && saved.maxDailyLossUsdt >= 0
          ? saved.maxDailyLossUsdt
          : base.maxDailyLossUsdt,
      cooldownMs:
        Number.isSafeInteger(saved.cooldownMs) && saved.cooldownMs! >= 0 ? saved.cooldownMs! : base.cooldownMs,
      maxDailyWakeups:
        Number.isSafeInteger(saved.maxDailyWakeups) && saved.maxDailyWakeups! >= 0
          ? saved.maxDailyWakeups!
          : base.maxDailyWakeups,
      aiDecisionTimeoutSec:
        Number.isSafeInteger(saved.aiDecisionTimeoutSec) &&
        saved.aiDecisionTimeoutSec! >= 0 &&
        saved.aiDecisionTimeoutSec! <= 600
          ? saved.aiDecisionTimeoutSec!
          : base.aiDecisionTimeoutSec,
      workspacePath: typeof saved.workspacePath === 'string' ? saved.workspacePath.trim() : base.workspacePath,
    }
  }

  updateFromPanel(patch: Dict, liveAccount: { connected: boolean; uid?: string }): QuantAuthConfig {
    check(patch && typeof patch === 'object' && !Array.isArray(patch), '风控配置格式无效')
    const cur = this.config
    const nextMode: QuantAuthMode =
      patch.mode !== undefined
        ? (() => {
            check(['manual', 'paper', 'live'].includes(String(patch.mode)), '交易授权模式无效')
            return patch.mode as QuantAuthMode
          })()
        : cur.mode

    let boundLiveUid = cur.boundLiveUid
    const activatingLive = nextMode === 'live' && (cur.mode !== 'live' || patch.rebindLive === true || !cur.boundLiveUid)
    if (activatingLive) {
      check(
        liveAccount.connected && typeof liveAccount.uid === 'string' && /^[1-9]\d*$/.test(liveAccount.uid),
        '开启 AI 实盘自主交易前，请先连接币安账户并完成真实 UID 核实',
      )
      boundLiveUid = liveAccount.uid
    } else if (nextMode === 'live') {
      // P0-7: Already in live mode — NEVER silently rebind boundLiveUid to a newly connected account!
      // Always allow setting paused=true (even when disconnected or UID mismatched),
      // but reject unpausing (paused=false) when disconnected or connected to a different UID.
      if (patch.paused === false) {
        check(
          liveAccount.connected && liveAccount.uid === cur.boundLiveUid,
          `当前连接账户（${liveAccount.uid || '未连接'}）与已绑定的实盘 UID（${cur.boundLiveUid}）不一致，无法恢复实盘开仓`,
        )
      }
    } else if (patch.unbindLive === true) {
      boundLiveUid = ''
    }

    const num = (v: unknown, fallback: number, label: string, min = 0, max = 1e9) => {
      if (v === undefined) return fallback
      const n = Number(v)
      check(Number.isFinite(n) && n >= min && n <= max, `${label} 须在 ${min} 至 ${max} 之间`)
      return n
    }

    const intNum = (v: unknown, fallback: number, label: string, min = 0, max = 125) => {
      if (v === undefined) return fallback
      const n = Number(v)
      check(Number.isSafeInteger(n) && n >= min && n <= max, `${label} 须为 ${min} 至 ${max} 的整数`)
      return n
    }

    const whitelist =
      patch.symbolWhitelist !== undefined
        ? (Array.isArray(patch.symbolWhitelist)
            ? patch.symbolWhitelist
            : String(patch.symbolWhitelist || '')
                .split(/[\s,;，；]+/)
          )
            .map((s: unknown) => String(s).trim().toUpperCase())
            .filter(Boolean)
        : cur.symbolWhitelist

    for (const sym of whitelist) {
      check(/^[A-Z0-9_]{4,24}$/.test(sym), `无效交易对白名单项: ${sym}`)
    }

    const updated: QuantAuthConfig = {
      mode: nextMode,
      boundLiveUid,
      paused: patch.paused !== undefined ? Boolean(patch.paused) : cur.paused,
      symbolWhitelist: [...new Set(whitelist)],
      maxLeverage: intNum(patch.maxLeverage, cur.maxLeverage, '最大杠杆', 1, 125),
      maxRiskPerTradeUsdt: num(patch.maxRiskPerTradeUsdt, cur.maxRiskPerTradeUsdt, '单笔最大止损风险'),
      maxSymbolExposureUsdt: num(patch.maxSymbolExposureUsdt, cur.maxSymbolExposureUsdt, '单币最大敞口'),
      maxTotalExposureUsdt: num(patch.maxTotalExposureUsdt, cur.maxTotalExposureUsdt, '账户总敞口上限'),
      maxDailyLossUsdt: num(patch.maxDailyLossUsdt, cur.maxDailyLossUsdt, '单日亏损熔断额'),
      cooldownMs: intNum(patch.cooldownMs, cur.cooldownMs, '开仓冷却毫秒', 0, 3600_000),
      maxDailyWakeups: intNum(patch.maxDailyWakeups, cur.maxDailyWakeups, '每日最大唤醒次数', 0, 100_000),
      aiDecisionTimeoutSec: intNum(patch.aiDecisionTimeoutSec, cur.aiDecisionTimeoutSec, 'AI 超限思考决断时限', 0, 600),
      workspacePath:
        patch.workspacePath !== undefined ? String(patch.workspacePath).trim() : cur.workspacePath,
    }
    this.store.set(QUANT_AUTH_PREF_KEY, updated)
    return updated
  }

  setPaused(paused: boolean): QuantAuthConfig {
    const cur = this.config
    if (cur.paused === paused) return cur
    const updated: QuantAuthConfig = { ...cur, paused }
    this.store.set(QUANT_AUTH_PREF_KEY, updated)
    return updated
  }

  isDailyLossTriggered(dailyNetPnlUsdt: number): boolean {
    const cfg = this.config
    return cfg.maxDailyLossUsdt > 0 && dailyNetPnlUsdt <= -cfg.maxDailyLossUsdt
  }

  isCircuitBroken(dailyNetPnlUsdt: number, env: 'paper' | 'live' = 'live'): boolean {
    const cfg = this.config
    return cfg.paused || (env === 'live' && this.isDailyLossTriggered(dailyNetPnlUsdt))
  }

  validateOpenPlan(input: OpenRiskCheckInput): {
    plannedLossUsdt: number
    orderNotionalUsdt: number
    symbolExposureAfterUsdt: number
    totalExposureAfterUsdt: number
    advisoryWarning?: string
  } {
    const cfg = this.config
    const now = input.now ?? Date.now()
    check(cfg.mode !== 'manual', '当前处于「手动确认」模式，AI 自主交易已关闭')
    check(!cfg.paused, '硬风控已开启「紧急暂停」，当前禁止 AI 开新仓')

    const sym = input.symbol.trim().toUpperCase()
    check(/^[A-Z0-9_]+$/.test(sym), '无效交易对')
    if (cfg.symbolWhitelist.length > 0) {
      check(cfg.symbolWhitelist.includes(sym), `硬风控拦截：${sym} 不在允许自动交易的白名单内`)
    }

    check(
      Number.isFinite(input.entryRefPrice) &&
        input.entryRefPrice > 0 &&
        Number.isFinite(input.quoteAgeMs) &&
        input.quoteAgeMs >= 0 &&
        input.quoteAgeMs < 10_000,
      '硬风控拦截：实时行情或标记价缺失/已过期（超过 10 秒），拒绝开仓',
    )

    check(
      Number.isSafeInteger(input.leverage) && input.leverage >= 1 && input.leverage <= cfg.maxLeverage,
      `硬风控拦截：杠杆 ${input.leverage}× 超过上限 ${cfg.maxLeverage}×`,
    )

    // P0-2: One-way mode reverse position & reverse pending entry interception
    if (!input.hedgeMode) {
      const oppPos = input.existingPositions.find(
        (p) => p.symbol === sym && p.side !== input.side && new Decimal(p.qty || 0).abs().gt(0),
      )
      check(
        !oppPos,
        `硬风控拦截：单向持仓模式下 ${sym} 已持有反向 ${oppPos?.side} 仓位（${oppPos?.qty}），请先通过 close 平仓后再反向开仓`,
      )
      const oppOrderSide = input.side === 'LONG' ? 'SELL' : 'BUY'
      const oppEntry = input.openEntryOrders.find(
        (o) => o.symbol === sym && o.side === oppOrderSide && new Decimal(o.remainingQty || 0).abs().gt(0),
      )
      check(
        !oppEntry,
        `硬风控拦截：单向持仓模式下 ${sym} 存在未成交的反向开仓挂单，请先撤销后再开反向计划`,
      )
    }

    // Aligned A3: Live mode hard-locks new entries on daily loss circuit breaker; Paper mode allows continued cultivation with advisory warning + CRITICAL review wakeup!
    const isPaper = String(input.envKey || '').startsWith('paper:')
    let advisoryWarning: string | undefined
    if (this.isDailyLossTriggered(input.dailyNetPnlUsdt)) {
      if (!isPaper) {
        check(
          false,
          `硬风控熔断：当日累计净盈亏 ${input.dailyNetPnlUsdt.toFixed(2)} USDT 已触及亏损红线 -${cfg.maxDailyLossUsdt} USDT`,
        )
      } else {
        advisoryWarning = `[模拟盘日亏复盘提醒] 当日累计净盈亏 ${input.dailyNetPnlUsdt.toFixed(2)} USDT 已触及复盘阈值 -${cfg.maxDailyLossUsdt} USDT（模拟培养模式已放行，请先深度复盘亏损原因并谨慎控制仓位）`
      }
    }

    const coolKey = `${input.envKey}:${sym}:${input.side}`
    const prevTs = this.lastOpenTime.get(coolKey) ?? 0
    if (cfg.cooldownMs > 0) {
      check(now - prevTs >= cfg.cooldownMs, `硬风控拦截：${sym} 同方向开仓冷却中，请避免重复提交`)
    }

    const qty = new Decimal(input.finalQty)
    check(qty.isFinite() && qty.gt(0), '硬风控拦截：换算后下单数量必须大于 0')
    const entry = new Decimal(input.entryRefPrice)
    const sl = new Decimal(input.stopLossPrice)
    check(sl.isFinite() && sl.gt(0), '硬风控拦截：开仓计划必须附带有效的止损价 stopLossPrice')

    if (input.side === 'LONG') {
      check(sl.lt(entry), '硬风控拦截：多单止损价必须低于入场参考价')
      if (input.takeProfitPrice != null) {
        check(
          Number.isFinite(input.takeProfitPrice) && new Decimal(input.takeProfitPrice).gt(entry),
          '硬风控拦截：多单止盈价必须高于入场参考价',
        )
      }
    } else {
      check(sl.gt(entry), '硬风控拦截：空单止损价必须高于入场参考价')
      if (input.takeProfitPrice != null) {
        check(
          Number.isFinite(input.takeProfitPrice) && new Decimal(input.takeProfitPrice).lt(entry),
          '硬风控拦截：空单止盈价必须低于入场参考价',
        )
      }
    }

    const orderNotional = entry.mul(qty)
    const estRoundTripFee = entry.plus(sl).mul(qty).mul('0.0005')
    const plannedLoss = entry.minus(sl).abs().mul(qty).plus(estRoundTripFee)

    if (cfg.maxRiskPerTradeUsdt > 0) {
      check(
        plannedLoss.lte(cfg.maxRiskPerTradeUsdt),
        `硬风控拦截：单笔计划止损亏损（含预估手续费）为 ${plannedLoss.toFixed(2)} USDT，超过上限 ${cfg.maxRiskPerTradeUsdt} USDT`,
      )
    }

    let existingTotal = new Decimal(0)
    let existingSymbol = new Decimal(0)
    for (const p of input.existingPositions) {
      const pQty = new Decimal(p.qty || 0).abs()
      if (pQty.isZero()) continue
      const n = pQty.mul(p.markPrice > 0 ? p.markPrice : input.entryRefPrice)
      existingTotal = existingTotal.plus(n)
      if (p.symbol === sym) existingSymbol = existingSymbol.plus(n)
    }
    for (const o of input.openEntryOrders) {
      const oQty = new Decimal(o.remainingQty || 0).abs()
      if (oQty.isZero() || !(o.price > 0)) continue
      const n = oQty.mul(o.price)
      existingTotal = existingTotal.plus(n)
      if (o.symbol === sym) existingSymbol = existingSymbol.plus(n)
    }

    const symbolAfter = existingSymbol.plus(orderNotional)
    const totalAfter = existingTotal.plus(orderNotional)

    if (cfg.maxSymbolExposureUsdt > 0) {
      check(
        symbolAfter.lte(cfg.maxSymbolExposureUsdt),
        `硬风控拦截：${sym} 累计名义敞口（含持仓与未成交开仓单）将达 ${symbolAfter.toFixed(2)} USDT，超过单币上限 ${cfg.maxSymbolExposureUsdt} USDT`,
      )
    }
    if (cfg.maxTotalExposureUsdt > 0) {
      check(
        totalAfter.lte(cfg.maxTotalExposureUsdt),
        `硬风控拦截：账户总名义敞口（含全部持仓与未成交开仓单）将达 ${totalAfter.toFixed(2)} USDT，超过总上限 ${cfg.maxTotalExposureUsdt} USDT`,
      )
    }

    return {
      plannedLossUsdt: Number(plannedLoss.toFixed(4)),
      orderNotionalUsdt: Number(orderNotional.toFixed(4)),
      symbolExposureAfterUsdt: Number(symbolAfter.toFixed(4)),
      totalExposureAfterUsdt: Number(totalAfter.toFixed(4)),
      ...(advisoryWarning ? { advisoryWarning } : {}),
    }
  }

  recordOpenCommitted(envKey: string, symbol: string, side: 'LONG' | 'SHORT', now = Date.now()) {
    this.lastOpenTime.set(`${envKey}:${symbol.trim().toUpperCase()}:${side}`, now)
  }

  /**
   * Aligned A2: Hard-risk validation for in-plan scale-in (`action: "add"`).
   * Validates pause/circuit-breaker, <10s quote freshness, symbol & total exposure caps, and
   * combined net planned loss of (existing open position + new add leg) at stopLossPrice <= maxRiskPerTradeUsdt.
   */
  validateAddPlan(input: AddRiskCheckInput): {
    plannedLossUsdt: number
    orderNotionalUsdt: number
    symbolExposureAfterUsdt: number
    totalExposureAfterUsdt: number
    advisoryWarning?: string
  } {
    const cfg = this.config
    const now = input.now ?? Date.now()
    check(cfg.mode !== 'manual', '当前处于「手动确认」模式，AI 自主交易已关闭')
    check(!cfg.paused, '硬风控已开启「紧急暂停」，当前禁止 AI 加仓')

    const sym = input.symbol.trim().toUpperCase()
    check(/^[A-Z0-9_]+$/.test(sym), '无效交易对')
    if (cfg.symbolWhitelist.length > 0) {
      check(cfg.symbolWhitelist.includes(sym), `硬风控拦截：${sym} 不在允许自动交易的白名单内`)
    }

    check(
      Number.isFinite(input.addRefPrice) &&
        input.addRefPrice > 0 &&
        Number.isFinite(input.markPrice) &&
        input.markPrice > 0 &&
        Number.isFinite(input.quoteAgeMs) &&
        input.quoteAgeMs >= 0 &&
        input.quoteAgeMs < 10_000,
      '硬风控拦截：实时行情或标记价缺失/已过期（超过 10 秒），拒绝加仓',
    )

    check(
      Number.isSafeInteger(input.leverage) && input.leverage >= 1 && input.leverage <= cfg.maxLeverage,
      `硬风控拦截：杠杆 ${input.leverage}× 超过上限 ${cfg.maxLeverage}×`,
    )

    const isPaper = String(input.envKey || '').startsWith('paper:')
    let advisoryWarning: string | undefined
    if (this.isDailyLossTriggered(input.dailyNetPnlUsdt)) {
      if (!isPaper) {
        check(
          false,
          `硬风控熔断：当日累计净盈亏 ${input.dailyNetPnlUsdt.toFixed(2)} USDT 已触及亏损红线 -${cfg.maxDailyLossUsdt} USDT，禁止加仓`,
        )
      } else {
        advisoryWarning = `[模拟盘日亏复盘提醒] 当日累计净盈亏 ${input.dailyNetPnlUsdt.toFixed(2)} USDT 已触及复盘阈值 -${cfg.maxDailyLossUsdt} USDT（模拟培养模式已放行加仓，请结合复盘审慎评估风险）`
      }
    }

    const coolKey = `${input.envKey}:${sym}:${input.side}`
    const prevTs = this.lastOpenTime.get(coolKey) ?? 0
    if (cfg.cooldownMs > 0) {
      check(now - prevTs >= cfg.cooldownMs, `硬风控拦截：${sym} 同方向加仓冷却中，请避免重复提交`)
    }

    const curQty = Decimal.max(0, new Decimal(input.currentOpenQty || '0'))
    const addQty = new Decimal(input.addQty || '0')
    check(addQty.isFinite() && addQty.gt(0), '硬风控拦截：加仓数量必须大于 0')

    const addEntry = new Decimal(input.addRefPrice)
    const curAvg = input.currentAvgEntryPrice > 0 ? new Decimal(input.currentAvgEntryPrice) : addEntry
    const sl = new Decimal(input.stopLossPrice)
    check(sl.isFinite() && sl.gt(0), '硬风控拦截：加仓必须保持有效的止损价 stopLossPrice')

    if (input.side === 'LONG') {
      check(sl.lt(input.markPrice) && sl.lt(addEntry), '硬风控拦截：多单止损价必须低于当前标记价及加仓参考价')
      if (input.takeProfitPrice != null) {
        check(
          Number.isFinite(input.takeProfitPrice) && new Decimal(input.takeProfitPrice).gt(input.markPrice),
          '硬风控拦截：多单止盈价必须高于当前标记价',
        )
      }
    } else {
      check(sl.gt(input.markPrice) && sl.gt(addEntry), '硬风控拦截：空单止损价必须高于当前标记价及加仓参考价')
      if (input.takeProfitPrice != null) {
        check(
          Number.isFinite(input.takeProfitPrice) && new Decimal(input.takeProfitPrice).lt(input.markPrice),
          '硬风控拦截：空单止盈价必须低于当前标记价',
        )
      }
    }

    const totalQtyAfter = curQty.plus(addQty)
    const combinedAvgEntry = curQty.mul(curAvg).plus(addQty.mul(addEntry)).div(totalQtyAfter)
    const rawLossAtSl = (input.side === 'LONG' ? combinedAvgEntry.minus(sl) : sl.minus(combinedAvgEntry)).mul(totalQtyAfter)
    const estFees = addEntry.mul(addQty).mul('0.0005').plus(sl.mul(totalQtyAfter).mul('0.0005'))
    const combinedPlannedLoss = Decimal.max(0, rawLossAtSl.plus(estFees))

    if (cfg.maxRiskPerTradeUsdt > 0) {
      check(
        combinedPlannedLoss.lte(cfg.maxRiskPerTradeUsdt),
        `硬风控拦截：加仓后计划合并净止损亏损（含预估手续费）将达 ${combinedPlannedLoss.toFixed(2)} USDT，超过单笔风险上限 ${cfg.maxRiskPerTradeUsdt} USDT（请先上移止损锁盈或减小加仓量）`,
      )
    }

    const orderNotional = addEntry.mul(addQty)
    let existingTotal = new Decimal(0)
    let existingSymbol = new Decimal(0)
    for (const p of input.existingPositions) {
      const pQty = new Decimal(p.qty || 0).abs()
      if (pQty.isZero()) continue
      const n = pQty.mul(p.markPrice > 0 ? p.markPrice : input.markPrice)
      existingTotal = existingTotal.plus(n)
      if (p.symbol === sym) existingSymbol = existingSymbol.plus(n)
    }
    for (const o of input.openEntryOrders) {
      const oQty = new Decimal(o.remainingQty || 0).abs()
      if (oQty.isZero() || !(o.price > 0)) continue
      const n = oQty.mul(o.price)
      existingTotal = existingTotal.plus(n)
      if (o.symbol === sym) existingSymbol = existingSymbol.plus(n)
    }

    const symbolAfter = existingSymbol.plus(orderNotional)
    const totalAfter = existingTotal.plus(orderNotional)

    if (cfg.maxSymbolExposureUsdt > 0) {
      check(
        symbolAfter.lte(cfg.maxSymbolExposureUsdt),
        `硬风控拦截：加仓后 ${sym} 累计名义敞口将达 ${symbolAfter.toFixed(2)} USDT，超过单币上限 ${cfg.maxSymbolExposureUsdt} USDT`,
      )
    }
    if (cfg.maxTotalExposureUsdt > 0) {
      check(
        totalAfter.lte(cfg.maxTotalExposureUsdt),
        `硬风控拦截：加仓后账户总名义敞口将达 ${totalAfter.toFixed(2)} USDT，超过总上限 ${cfg.maxTotalExposureUsdt} USDT`,
      )
    }

    return {
      plannedLossUsdt: Number(combinedPlannedLoss.toFixed(4)),
      orderNotionalUsdt: Number(orderNotional.toFixed(4)),
      symbolExposureAfterUsdt: Number(symbolAfter.toFixed(4)),
      totalExposureAfterUsdt: Number(totalAfter.toFixed(4)),
      ...(advisoryWarning ? { advisoryWarning } : {}),
    }
  }

  validateModifyProtection(args: {
    env?: 'paper' | 'live'
    side: 'LONG' | 'SHORT'
    entryPrice: number
    riskQty: string
    openQty?: string
    openEntryPrice?: number
    pendingQty?: string
    pendingEntryPrice?: number
    currentStopLoss: number
    newStopLoss?: number
    newTakeProfit?: number
    markPrice: number
    dailyNetPnlUsdt: number
  }): { advisoryWarning?: string } {
    check(args.markPrice > 0, '无法获取有效标记价以校验新保护位')
    const cfg = this.config
    const effEnv = args.env ?? 'live'
    const restricted = this.isCircuitBroken(args.dailyNetPnlUsdt, effEnv)
    let advisoryWarning: string | undefined
    if (effEnv === 'paper' && this.isDailyLossTriggered(args.dailyNetPnlUsdt)) {
      advisoryWarning = `[模拟盘日亏复盘提醒] 当日累计净盈亏 ${args.dailyNetPnlUsdt.toFixed(2)} USDT 已触及复盘阈值 -${cfg.maxDailyLossUsdt} USDT`
    }
    if (args.newStopLoss != null) {
      check(Number.isFinite(args.newStopLoss) && args.newStopLoss > 0, '新止损价无效')
      if (args.side === 'LONG') {
        check(args.newStopLoss < args.markPrice, '多单新止损价必须低于当前标记价，否则将立即触发')
        if (restricted) {
          check(
            args.newStopLoss >= args.currentStopLoss,
            '硬风控拦截：暂停或日亏熔断期间仅允许上移收紧多单止损，禁止放宽风险',
          )
        }
      } else {
        check(args.newStopLoss > args.markPrice, '空单新止损价必须高于当前标记价，否则将立即触发')
        if (restricted) {
          check(
            args.newStopLoss <= args.currentStopLoss,
            '硬风控拦截：暂停或日亏熔断期间仅允许下移收紧空单止损，禁止放宽风险',
          )
        }
      }

      // P0-5 & R5-04: Enforce single-trade maxRiskPerTradeUsdt across BOTH current open cost basis AND any working pending entry/add leg!
      const openQ =
        args.openQty != null ? Decimal.max(0, new Decimal(args.openQty)) : Decimal.max(0, new Decimal(args.riskQty || 0))
      const openPx =
        args.openEntryPrice != null && args.openEntryPrice > 0
          ? new Decimal(args.openEntryPrice)
          : new Decimal(args.entryPrice || 0)
      const pendQ = args.pendingQty != null ? Decimal.max(0, new Decimal(args.pendingQty)) : new Decimal(0)
      const pendPx =
        args.pendingEntryPrice != null && args.pendingEntryPrice > 0 ? new Decimal(args.pendingEntryPrice) : openPx
      const totalQty = openQ.plus(pendQ)

      if (cfg.maxRiskPerTradeUsdt > 0 && totalQty.gt(0) && (openPx.gt(0) || pendPx.gt(0))) {
        const combEntry = openQ.mul(openPx).plus(pendQ.mul(pendPx)).div(totalQty)
        const sl = new Decimal(args.newStopLoss)
        const lossPerUnit = args.side === 'LONG' ? combEntry.minus(sl) : sl.minus(combEntry)
        if (lossPerUnit.gt(0)) {
          const estRoundTripFee = openQ.mul(openPx).plus(pendQ.mul(pendPx)).plus(sl.mul(totalQty)).mul('0.0005')
          const plannedLoss = lossPerUnit.mul(totalQty).plus(estRoundTripFee)
          check(
            plannedLoss.lte(cfg.maxRiskPerTradeUsdt),
            `硬风控拦截：修改后单笔计划止损亏损（含在途挂单与预估手续费）将达 ${plannedLoss.toFixed(2)} USDT，超过上限 ${cfg.maxRiskPerTradeUsdt} USDT`,
          )
        }
      }
    }
    if (args.newTakeProfit != null) {
      check(Number.isFinite(args.newTakeProfit) && args.newTakeProfit > 0, '新止盈价无效')
      if (args.side === 'LONG') check(args.newTakeProfit > args.markPrice, '多单止盈价必须高于当前标记价')
      else check(args.newTakeProfit < args.markPrice, '空单止盈价必须低于当前标记价')
    }
    return advisoryWarning ? { advisoryWarning } : {}
  }

  exceedsMergedHardRisk(args: {
    symbol: string
    side: 'LONG' | 'SHORT'
    mergedOpenQty: string
    mergedAvgEntryPrice: number
    pendingQty?: string
    pendingEntryPrice?: number
    stopLossPrice: number
    markPrice: number
    otherSymbolExposureUsdt?: number
  }): { exceeded: boolean; reason: string } {
    const cfg = this.config
    const openQ = Decimal.max(0, new Decimal(args.mergedOpenQty || '0'))
    const pendQ = Decimal.max(0, new Decimal(args.pendingQty || '0'))
    const totQ = openQ.plus(pendQ)
    if (totQ.lte(0)) return { exceeded: false, reason: '' }

    const openPx = new Decimal(args.mergedAvgEntryPrice > 0 ? args.mergedAvgEntryPrice : args.markPrice)
    const pendPx = new Decimal(args.pendingEntryPrice && args.pendingEntryPrice > 0 ? args.pendingEntryPrice : openPx)
    const combEntry = openQ.mul(openPx).plus(pendQ.mul(pendPx)).div(totQ)
    const sl = new Decimal(args.stopLossPrice)
    const lossPerUnit = args.side === 'LONG' ? combEntry.minus(sl) : sl.minus(combEntry)
    if (cfg.maxRiskPerTradeUsdt > 0 && lossPerUnit.gt(0)) {
      const estFees = openQ.mul(openPx).plus(pendQ.mul(pendPx)).plus(sl.mul(totQ)).mul('0.0005')
      const plannedLoss = lossPerUnit.mul(totQ).plus(estFees)
      if (plannedLoss.gt(cfg.maxRiskPerTradeUsdt)) {
        return {
          exceeded: true,
          reason: `合并后单笔止损风险 ${plannedLoss.toFixed(2)} USDT 超过上限 ${cfg.maxRiskPerTradeUsdt} USDT`,
        }
      }
    }

    const refMark = new Decimal(args.markPrice > 0 ? args.markPrice : args.mergedAvgEntryPrice)
    const symNotional = openQ.mul(refMark).plus(pendQ.mul(pendPx))
    if (cfg.maxSymbolExposureUsdt > 0 && symNotional.gt(cfg.maxSymbolExposureUsdt)) {
      return {
        exceeded: true,
        reason: `合并后 ${args.symbol} 敞口 ${symNotional.toFixed(2)} USDT 超过单币上限 ${cfg.maxSymbolExposureUsdt} USDT`,
      }
    }
    const totNotional = symNotional.plus(args.otherSymbolExposureUsdt || 0)
    if (cfg.maxTotalExposureUsdt > 0 && totNotional.gt(cfg.maxTotalExposureUsdt)) {
      return {
        exceeded: true,
        reason: `合并后总敞口 ${totNotional.toFixed(2)} USDT 超过总上限 ${cfg.maxTotalExposureUsdt} USDT`,
      }
    }
    return { exceeded: false, reason: '' }
  }

  /**
   * Computes the maximum compliant open quantity `safeQty` that strictly satisfies
   * `maxRiskPerTradeUsdt` (including round-trip 5bps fee estimate), `maxSymbolExposureUsdt`, and `maxTotalExposureUsdt`,
   * rounded down to `stepSize` while respecting `minQty` (avoiding un-closeable dust).
   */
  computeMaxSafeOpenQty(args: {
    side: 'LONG' | 'SHORT'
    currentQty: string
    avgEntryPrice: number
    stopLossPrice: number
    markPrice: number
    otherSymbolExposureUsdt?: number
    stepSize: string
    minQty: string
  }): { safeQty: string; trimQty: string; flattenAll: boolean } {
    const curQ = Decimal.max(0, new Decimal(args.currentQty || '0'))
    if (curQ.lte(0)) return { safeQty: '0', trimQty: '0', flattenAll: false }

    const cfg = this.config
    const avgPx = new Decimal(args.avgEntryPrice > 0 ? args.avgEntryPrice : args.markPrice)
    const sl = new Decimal(args.stopLossPrice)
    const mark = new Decimal(args.markPrice > 0 ? args.markPrice : args.avgEntryPrice)
    let maxQ = curQ

    const lossPerUnit = args.side === 'LONG' ? avgPx.minus(sl) : sl.minus(avgPx)
    if (cfg.maxRiskPerTradeUsdt > 0 && lossPerUnit.gt(0)) {
      const perUnitWithFee = lossPerUnit.plus(avgPx.plus(sl).mul('0.0005'))
      if (perUnitWithFee.gt(0)) {
        maxQ = Decimal.min(maxQ, new Decimal(cfg.maxRiskPerTradeUsdt).div(perUnitWithFee))
      }
    }
    if (cfg.maxSymbolExposureUsdt > 0 && mark.gt(0)) {
      maxQ = Decimal.min(maxQ, new Decimal(cfg.maxSymbolExposureUsdt).div(mark))
    }
    if (cfg.maxTotalExposureUsdt > 0 && mark.gt(0)) {
      const availTot = Decimal.max(0, new Decimal(cfg.maxTotalExposureUsdt).minus(args.otherSymbolExposureUsdt || 0))
      maxQ = Decimal.min(maxQ, availTot.div(mark))
    }

    const step = new Decimal(args.stepSize && Number(args.stepSize) > 0 ? args.stepSize : '0.00000001')
    const minQ = new Decimal(args.minQty && Number(args.minQty) > 0 ? args.minQty : step)
    const flooredSafe = Decimal.max(0, maxQ.div(step).floor().mul(step))
    if (flooredSafe.gte(curQ)) {
      return { safeQty: curQ.toFixed(), trimQty: '0', flattenAll: false }
    }
    if (flooredSafe.lt(minQ)) {
      return { safeQty: '0', trimQty: curQ.toFixed(), flattenAll: true }
    }
    const rawTrim = curQ.minus(flooredSafe)
    const ceiledTrim = rawTrim.div(step).ceil().mul(step)
    const effTrim = Decimal.max(minQ, ceiledTrim)
    const remAfter = curQ.minus(effTrim)
    if (remAfter.lt(minQ)) {
      return { safeQty: '0', trimQty: curQ.toFixed(), flattenAll: true }
    }
    return { safeQty: remAfter.toFixed(), trimQty: effTrim.toFixed(), flattenAll: false }
  }
}
