import { Decimal } from 'decimal.js'
import { check } from './rules'
import { roundToStep, type UmMarketQuote } from './autoGateway'
import type { MicrostructureSnapshot } from '../market/microstructure'
import type { Dict } from '../shared/model'

export type ExecEntryMode = 'LIMIT' | 'MARKET' | 'SMART_GTX' | 'ZONE_LADDER' | 'TRIGGER_BAND'
export type ExecCloseMode = 'MARKET' | 'LIMIT' | 'SMART_GTX'

export type CancelIfLeg = {
  markAbove?: number
  markBelow?: number
  lastAbove?: number
  lastBelow?: number
}

export type CrossCancelIfLeg = CancelIfLeg & {
  symbol: string
}

export type CancelIfPolicy = CancelIfLeg & {
  cross?: CrossCancelIfLeg[]
}

export type TriggerPolicy = {
  mode: 'SWEEP_RECLAIM' | 'BREAKOUT'
  armZone?: [number, number]
  triggerPrice: number
  priceSource: 'last' | 'mark'
  requireNonToxic: boolean
  armedVisited: boolean
  triggeredAt?: number
}

export type EntryBandPolicy = {
  worstPrice: number
  targetAvgPrice?: number
  execMode: 'SMART_GTX' | 'LIMIT_IOC' | 'LIMIT_GTC'
  chaseWaitSec: number
  maxChases: number
  iocFallback: boolean
}

export type ZoneSliceSpec = {
  price: number
  qty: string
}

export type ZoneLadderPolicy = {
  low: number
  high: number
  requestedSlices: number
  actualSlices: number
  skew: 'deep_heavy' | 'equal' | 'front_heavy' | 'target_avg'
  targetAvgPrice?: number
  weightedAvgPrice: number
  slices: ZoneSliceSpec[]
}

export type ToxicityShieldPolicy = {
  enabled: boolean
  vpinThreshold: number
  maxVelocityBps5s: number
  proximityBps: number
  cooldownSec: number
}

export type ChildEntryOrderRef = {
  clientOrderId: string
  orderId?: string
  price: number
  origQty: string
  status: string
}

export type ActiveSmartChaseState = {
  active: boolean
  worstPrice: number
  chaseWaitSec: number
  maxChases: number
  chasesDone: number
  lastChaseAt: number
  iocFallback: boolean
  postOnlyRetries: number
}

export type ActiveSmartCloseState = {
  active: boolean
  targetCloseQty: string
  worstPrice?: number
  chaseWaitSec: number
  maxChases: number
  chasesDone: number
  lastChaseAt: number
  deadlineAt: number
  marketFallback: boolean
  postOnlyRetries: number
}

export type PlanExecPolicy = {
  mode: ExecEntryMode
  cancelIf?: CancelIfPolicy
  trigger?: TriggerPolicy
  entryBand?: EntryBandPolicy
  zone?: ZoneLadderPolicy
  toxicityShield?: ToxicityShieldPolicy
  smartEntry?: ActiveSmartChaseState
  smartClose?: ActiveSmartCloseState
  childEntries?: ChildEntryOrderRef[]
  toxicityPaused?: boolean
  toxicityPausedAt?: number
  pausedSlices?: ZoneSliceSpec[]
}

export type PlanTcaMetrics = {
  execMode: ExecEntryMode
  decisionTs: number
  decisionMarkPrice: number
  decisionBidPrice: number
  decisionAskPrice: number
  decisionMidPrice: number
  decisionMicroprice: number | null
  decisionMicroSkewBps: number | null
  decisionOfiNorm1m: number | null
  decisionVpin: number | null
  targetEntryPrice: number | null
  worstAllowedPrice: number | null
  bestTouchPrice: number | null
  worstPreFillPrice: number | null
  missedBps: number | null
  reachedTpBeforeFill: boolean
  slicesRequested: number
  slicesPlaced: number
  slicesFilled: number
  chaseCount: number
  closeChaseCount: number
  toxicityPullCount: number
  toxicitySavedCancel: boolean
  firstFillAt: number | null
  fillMarkPriceAtEntry: number | null
  implementationShortfallBps: number | null
  makerFillQty?: number
  takerFillQty?: number
  markoutsBps: {
    s10?: number | null
    m1?: number | null
    m5?: number | null
    m15?: number | null
  }
}

export type LiveTickSnapshot = {
  markPrice?: number
  lastPrice?: number
  bidPrice?: number
  askPrice?: number
}

function posFinite(v: unknown, label: string): number | undefined {
  if (v == null || v === '') return undefined
  const n = Number(v)
  check(Number.isFinite(n) && n > 0, `${label} 必须为大于 0 的有限数值`)
  return n
}

export function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as T
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as T
    } catch {}
  }
  return fallback
}

export function normalizeCancelIfPolicy(raw: unknown, selfSymbol: string): CancelIfPolicy | undefined {
  if (raw == null) return undefined
  check(typeof raw === 'object' && !Array.isArray(raw), 'cancelIf 必须为对象')
  const d = raw as Dict
  const markAbove = posFinite(d.markAbove, 'cancelIf.markAbove')
  const markBelow = posFinite(d.markBelow, 'cancelIf.markBelow')
  const lastAbove = posFinite(d.lastAbove, 'cancelIf.lastAbove')
  const lastBelow = posFinite(d.lastBelow, 'cancelIf.lastBelow')
  if (markAbove != null && markBelow != null) {
    check(markBelow < markAbove, 'cancelIf.markBelow 必须小于 cancelIf.markAbove')
  }
  if (lastAbove != null && lastBelow != null) {
    check(lastBelow < lastAbove, 'cancelIf.lastBelow 必须小于 cancelIf.lastAbove')
  }
  let cross: CrossCancelIfLeg[] | undefined
  if (d.cross != null) {
    const rawList = Array.isArray(d.cross) ? d.cross : [d.cross]
    check(rawList.length <= 6, 'cancelIf.cross 跨币条件最多支持 6 条')
    cross = []
    for (const item of rawList) {
      check(item && typeof item === 'object' && !Array.isArray(item), 'cancelIf.cross 元素须为对象')
      const sym = String((item as Dict).symbol || '').trim().toUpperCase()
      check(/^[A-Z0-9_]{4,24}$/.test(sym), `cancelIf.cross.symbol 无效: ${sym}`)
      const cma = posFinite((item as Dict).markAbove, `cancelIf.cross(${sym}).markAbove`)
      const cmb = posFinite((item as Dict).markBelow, `cancelIf.cross(${sym}).markBelow`)
      const cla = posFinite((item as Dict).lastAbove, `cancelIf.cross(${sym}).lastAbove`)
      const clb = posFinite((item as Dict).lastBelow, `cancelIf.cross(${sym}).lastBelow`)
      check(
        cma != null || cmb != null || cla != null || clb != null,
        `cancelIf.cross(${sym}) 至少需指定一个价格阈值`,
      )
      if (cma != null && cmb != null) check(cmb < cma, `cancelIf.cross(${sym}) markBelow 须小于 markAbove`)
      if (cla != null && clb != null) check(clb < cla, `cancelIf.cross(${sym}) lastBelow 须小于 lastAbove`)
      cross.push({
        symbol: sym,
        ...(cma != null ? { markAbove: cma } : {}),
        ...(cmb != null ? { markBelow: cmb } : {}),
        ...(cla != null ? { lastAbove: cla } : {}),
        ...(clb != null ? { lastBelow: clb } : {}),
      })
    }
  }
  const hasAny =
    markAbove != null || markBelow != null || lastAbove != null || lastBelow != null || Boolean(cross?.length)
  if (!hasAny) return undefined
  return {
    ...(markAbove != null ? { markAbove } : {}),
    ...(markBelow != null ? { markBelow } : {}),
    ...(lastAbove != null ? { lastAbove } : {}),
    ...(lastBelow != null ? { lastBelow } : {}),
    ...(cross?.length ? { cross } : {}),
  }
}

export function evaluateCancelIfGuard(
  policy: CancelIfPolicy | undefined,
  selfSymbol: string,
  selfTick: LiveTickSnapshot,
  getCrossTick: (symbol: string) => LiveTickSnapshot | undefined,
): { triggered: boolean; reason?: string; hitTargetLike?: boolean } {
  if (!policy) return { triggered: false }
  const mk = Number(selfTick.markPrice ?? 0)
  const lp = Number(selfTick.lastPrice ?? mk)
  if (policy.markAbove != null && mk > 0 && mk >= policy.markAbove) {
    return {
      triggered: true,
      reason: `AUTO_CANCEL_GUARD: ${selfSymbol} markPrice ${mk} >= ${policy.markAbove}`,
      hitTargetLike: true,
    }
  }
  if (policy.markBelow != null && mk > 0 && mk <= policy.markBelow) {
    return {
      triggered: true,
      reason: `AUTO_CANCEL_GUARD: ${selfSymbol} markPrice ${mk} <= ${policy.markBelow}`,
      hitTargetLike: true,
    }
  }
  if (policy.lastAbove != null && lp > 0 && lp >= policy.lastAbove) {
    return {
      triggered: true,
      reason: `AUTO_CANCEL_GUARD: ${selfSymbol} lastPrice ${lp} >= ${policy.lastAbove}`,
      hitTargetLike: true,
    }
  }
  if (policy.lastBelow != null && lp > 0 && lp <= policy.lastBelow) {
    return {
      triggered: true,
      reason: `AUTO_CANCEL_GUARD: ${selfSymbol} lastPrice ${lp} <= ${policy.lastBelow}`,
      hitTargetLike: true,
    }
  }
  if (policy.cross?.length) {
    for (const c of policy.cross) {
      const ct = c.symbol === selfSymbol ? selfTick : getCrossTick(c.symbol)
      if (!ct) continue
      const cmk = Number(ct.markPrice ?? 0)
      const clp = Number(ct.lastPrice ?? cmk)
      if (c.markAbove != null && cmk > 0 && cmk >= c.markAbove) {
        return {
          triggered: true,
          reason: `AUTO_CANCEL_CROSS_GUARD: ${c.symbol} markPrice ${cmk} >= ${c.markAbove}`,
        }
      }
      if (c.markBelow != null && cmk > 0 && cmk <= c.markBelow) {
        return {
          triggered: true,
          reason: `AUTO_CANCEL_CROSS_GUARD: ${c.symbol} markPrice ${cmk} <= ${c.markBelow}`,
        }
      }
      if (c.lastAbove != null && clp > 0 && clp >= c.lastAbove) {
        return {
          triggered: true,
          reason: `AUTO_CANCEL_CROSS_GUARD: ${c.symbol} lastPrice ${clp} >= ${c.lastAbove}`,
        }
      }
      if (c.lastBelow != null && clp > 0 && clp <= c.lastBelow) {
        return {
          triggered: true,
          reason: `AUTO_CANCEL_CROSS_GUARD: ${c.symbol} lastPrice ${clp} <= ${c.lastBelow}`,
        }
      }
    }
  }
  return { triggered: false }
}

function computeZoneWeights(
  k: number,
  skew: 'deep_heavy' | 'equal' | 'front_heavy' | 'target_avg',
  pricesShallowToDeep: number[],
  targetAvgPrice?: number,
): number[] {
  if (k <= 1) return [1]
  if (skew === 'equal') return Array.from({ length: k }, () => 1 / k)
  if (skew === 'front_heavy') {
    const raw = Array.from({ length: k }, (_, i) => k - i + 0.5)
    const s = raw.reduce((a, b) => a + b, 0)
    return raw.map((x) => x / s)
  }
  if (skew === 'target_avg' && targetAvgPrice != null && Number.isFinite(targetAvgPrice) && targetAvgPrice > 0) {
    // Solve 2-parameter linear tilt w_i = max(0.12, 1/k + slope * (i - mid)) matching targetAvgPrice
    const midIdx = (k - 1) / 2
    let bestWeights = Array.from({ length: k }, () => 1 / k)
    let bestDiff = Infinity
    for (let s = -1.5; s <= 1.5; s += 0.02) {
      const raw = Array.from({ length: k }, (_, i) => Math.max(0.12, 1 + s * (i - midIdx)))
      const sum = raw.reduce((a, b) => a + b, 0)
      const norm = raw.map((x) => x / sum)
      const avg = norm.reduce((acc, w, idx) => acc + w * pricesShallowToDeep[idx], 0)
      const diff = Math.abs(avg - targetAvgPrice)
      if (diff < bestDiff) {
        bestDiff = diff
        bestWeights = norm
      }
    }
    return bestWeights
  }
  // Default: deep_heavy (e.g. k=2 -> ~[0.375, 0.625], k=3 -> ~[0.22, 0.33, 0.45], k=4 -> ~[0.16, 0.22, 0.28, 0.34])
  const raw = Array.from({ length: k }, (_, i) => i + 1.5)
  const s = raw.reduce((a, b) => a + b, 0)
  return raw.map((x) => x / s)
}

export function previewZoneWeightedAvgPrice(params: {
  side: 'LONG' | 'SHORT'
  low: number
  high: number
  slices?: number
  skew?: string
  targetAvgPrice?: number
  tickSize: string
}): number {
  const { side, low, high, tickSize } = params
  check(Number.isFinite(low) && Number.isFinite(high) && low > 0 && high > low, 'entryZone 需满足 0 < low < high')
  const reqSlices = params.slices != null ? Math.floor(Number(params.slices)) : 3
  check(reqSlices >= 1 && reqSlices <= 4, 'entryZone.slices 须在 1..4 之间')
  const skewRaw = String(params.skew || (params.targetAvgPrice ? 'target_avg' : 'deep_heavy')).trim()
  const skew: ZoneLadderPolicy['skew'] = ['deep_heavy', 'equal', 'front_heavy', 'target_avg'].includes(skewRaw)
    ? (skewRaw as ZoneLadderPolicy['skew'])
    : 'deep_heavy'

  for (let k = reqSlices; k >= 2; k--) {
    const rawLevels: number[] = []
    for (let i = 0; i < k; i++) {
      const ratio = i / (k - 1)
      const rawPx = side === 'LONG' ? high - ratio * (high - low) : low + ratio * (high - low)
      const rounded = Number(roundToStep(rawPx, tickSize, 'nearest'))
      if (!rawLevels.includes(rounded)) rawLevels.push(rounded)
    }
    if (rawLevels.length < k) continue
    const weights = computeZoneWeights(k, skew, rawLevels, params.targetAvgPrice)
    const avg = weights.reduce((acc, w, idx) => acc + w * rawLevels[idx], 0)
    return Number(avg.toFixed(8))
  }

  const singleTarget =
    params.targetAvgPrice && params.targetAvgPrice >= low && params.targetAvgPrice <= high
      ? params.targetAvgPrice
      : (low + high) / 2
  return Number(roundToStep(singleTarget, tickSize, 'nearest'))
}

export function buildZoneLadderSlices(params: {
  side: 'LONG' | 'SHORT'
  low: number
  high: number
  slices?: number
  skew?: string
  targetAvgPrice?: number
  totalQty: string
  tickSize: string
  stepSize: string
  minQty: string
  minNotional: number
}): ZoneLadderPolicy {
  const { side, low, high, totalQty, tickSize, stepSize, minQty, minNotional } = params
  check(Number.isFinite(low) && Number.isFinite(high) && low > 0 && high > low, 'entryZone 需满足 0 < low < high')
  const reqSlices = params.slices != null ? Math.floor(Number(params.slices)) : 3
  check(reqSlices >= 1 && reqSlices <= 4, 'entryZone.slices 须在 1..4 之间')
  const skewRaw = String(params.skew || (params.targetAvgPrice ? 'target_avg' : 'deep_heavy')).trim()
  const skew: ZoneLadderPolicy['skew'] = ['deep_heavy', 'equal', 'front_heavy', 'target_avg'].includes(skewRaw)
    ? (skewRaw as ZoneLadderPolicy['skew'])
    : 'deep_heavy'
  const totalDec = new Decimal(totalQty)
  const minQtyDec = new Decimal(minQty || '0.00001')
  const minNotionalDec = new Decimal(minNotional || 5)

  for (let k = reqSlices; k >= 1; k--) {
    if (k === 1) {
      const singleTarget =
        params.targetAvgPrice && params.targetAvgPrice >= low && params.targetAvgPrice <= high
          ? params.targetAvgPrice
          : (low + high) / 2
      const px = Number(roundToStep(singleTarget, tickSize, 'nearest'))
      check(
        totalDec.gte(minQtyDec) && totalDec.mul(px).gte(minNotionalDec),
        `区间单合并为 1 档后名义金额仍低于最小限制 ${minNotional}`,
      )
      return {
        low,
        high,
        requestedSlices: reqSlices,
        actualSlices: 1,
        skew,
        ...(params.targetAvgPrice ? { targetAvgPrice: params.targetAvgPrice } : {}),
        weightedAvgPrice: px,
        slices: [{ price: px, qty: totalQty }],
      }
    }

    const rawLevels: number[] = []
    for (let i = 0; i < k; i++) {
      const ratio = i / (k - 1)
      const rawPx = side === 'LONG' ? high - ratio * (high - low) : low + ratio * (high - low)
      const rounded = Number(roundToStep(rawPx, tickSize, 'nearest'))
      if (!rawLevels.includes(rounded)) rawLevels.push(rounded)
    }
    if (rawLevels.length < k) continue

    const weights = computeZoneWeights(k, skew, rawLevels, params.targetAvgPrice)
    const qtys: Decimal[] = []
    let allocated = new Decimal(0)
    for (let i = 0; i < k; i++) {
      const sliceRaw = skew === 'equal' ? totalDec.div(k) : totalDec.mul(weights[i])
      const qStr = roundToStep(sliceRaw.toFixed(), stepSize, 'down')
      const qDec = new Decimal(qStr)
      qtys.push(qDec)
      allocated = allocated.plus(qDec)
    }
    const rem = totalDec.minus(allocated)
    if (rem.gt(0)) {
      // Allocate remainder to deepest slice (index k - 1) to keep average entry favorable
      qtys[k - 1] = qtys[k - 1].plus(rem)
    }

    const allValid = qtys.every((q, idx) => q.gte(minQtyDec) && q.mul(rawLevels[idx]).gte(minNotionalDec))
    if (!allValid) continue

    const slices: ZoneSliceSpec[] = rawLevels.map((price, idx) => ({
      price,
      qty: roundToStep(qtys[idx].toFixed(), stepSize, 'down'),
    }))
    const sumQuote = slices.reduce((acc, s) => acc.plus(new Decimal(s.qty).mul(s.price)), new Decimal(0))
    const weightedAvgPrice = Number(sumQuote.div(totalDec).toFixed(8))

    return {
      low,
      high,
      requestedSlices: reqSlices,
      actualSlices: k,
      skew,
      ...(params.targetAvgPrice ? { targetAvgPrice: params.targetAvgPrice } : {}),
      weightedAvgPrice,
      slices,
    }
  }

  throw Error('无法生成合法的 entryZone 梯队分档')
}

export function normalizeToxicityShield(
  raw: unknown,
  defaultEnabled: boolean,
): ToxicityShieldPolicy | undefined {
  if (raw === false) return undefined
  if (raw == null) {
    return defaultEnabled
      ? {
          enabled: true,
          vpinThreshold: 0.72,
          maxVelocityBps5s: 35,
          proximityBps: 45,
          cooldownSec: 15,
        }
      : undefined
  }
  if (raw === true) {
    return {
      enabled: true,
      vpinThreshold: 0.72,
      maxVelocityBps5s: 35,
      proximityBps: 45,
      cooldownSec: 15,
    }
  }
  check(typeof raw === 'object' && !Array.isArray(raw), 'toxicityShield 须为布尔值或配置对象')
  const d = raw as Dict
  if (d.enabled === false) return undefined
  const vpinThreshold = d.vpinThreshold != null ? Number(d.vpinThreshold) : 0.72
  const maxVelocityBps5s = d.maxVelocityBps5s != null ? Number(d.maxVelocityBps5s) : 35
  const proximityBps = d.proximityBps != null ? Number(d.proximityBps) : 45
  const cooldownSec = d.cooldownSec != null ? Math.floor(Number(d.cooldownSec)) : 15
  check(vpinThreshold >= 0.4 && vpinThreshold <= 0.99, 'toxicityShield.vpinThreshold 须在 0.4..0.99 之间')
  check(maxVelocityBps5s >= 8 && maxVelocityBps5s <= 500, 'toxicityShield.maxVelocityBps5s 须在 8..500 之间')
  check(proximityBps >= 5 && proximityBps <= 300, 'toxicityShield.proximityBps 须在 5..300 之间')
  check(cooldownSec >= 3 && cooldownSec <= 300, 'toxicityShield.cooldownSec 须在 3..300 秒之间')
  return {
    enabled: true,
    vpinThreshold,
    maxVelocityBps5s,
    proximityBps,
    cooldownSec,
  }
}

/**
 * Evaluates whether a Trigger-Armed (`ARMED`) plan has satisfied its two-stage or breakout activation condition.
 */
export function evaluateTriggerActivation(
  side: 'LONG' | 'SHORT',
  trigger: TriggerPolicy,
  band: EntryBandPolicy,
  tick: LiveTickSnapshot,
  micro?: MicrostructureSnapshot | null,
): { armedVisitedChanged: boolean; shouldFire: boolean; gapExceededWorst?: boolean } {
  const px =
    trigger.priceSource === 'mark'
      ? Number(tick.markPrice || tick.lastPrice || 0)
      : Number(tick.lastPrice || tick.markPrice || 0)
  if (!(px > 0)) return { armedVisitedChanged: false, shouldFire: false }

  let armedVisitedChanged = false
  if (trigger.mode === 'SWEEP_RECLAIM') {
    if (!trigger.armedVisited) {
      if (trigger.armZone) {
        const [zLow, zHigh] = trigger.armZone
        const visited = side === 'LONG' ? px <= zHigh && px >= zLow : px >= zLow && px <= zHigh
        if (visited) {
          trigger.armedVisited = true
          armedVisitedChanged = true
        }
      } else {
        const visited = side === 'LONG' ? px < trigger.triggerPrice : px > trigger.triggerPrice
        if (visited) {
          trigger.armedVisited = true
          armedVisitedChanged = true
        }
      }
      // Cannot fire on the very same tick before reclaiming back across triggerPrice
      return { armedVisitedChanged, shouldFire: false }
    }
  }

  const crossed = side === 'LONG' ? px >= trigger.triggerPrice : px <= trigger.triggerPrice
  if (!crossed) return { armedVisitedChanged, shouldFire: false }

  // Respect non-toxic filter if requested
  if (trigger.requireNonToxic && micro) {
    if (side === 'LONG' && micro.flowToxicity === 'TOXIC_DUMP') {
      return { armedVisitedChanged, shouldFire: false }
    }
    if (side === 'SHORT' && micro.flowToxicity === 'TOXIC_SQUEEZE') {
      return { armedVisitedChanged, shouldFire: false }
    }
  }

  const beyondWorst = side === 'LONG' ? px > band.worstPrice : px < band.worstPrice
  return {
    armedVisitedChanged,
    shouldFire: true,
    gapExceededWorst: beyondWorst,
  }
}

/**
 * Computes the optimal passive Post-Only (`GTX`) price for `SMART_GTX` entry or exit chasing,
 * strictly clamped to `worstPrice` (if provided) and rounded to `tickSize`.
 */
export function computeSmartGtxPrice(params: {
  orderSide: 'BUY' | 'SELL'
  quote: { bidPrice: number; askPrice: number; markPrice: number; tickSize: string }
  worstPrice?: number
}): number {
  const { orderSide, quote, worstPrice } = params
  const tickNum = Number(quote.tickSize || '0.01')
  const rawBid = quote.bidPrice > 0 ? quote.bidPrice : quote.markPrice
  const rawAsk = quote.askPrice > 0 ? quote.askPrice : quote.markPrice

  let target: number
  if (orderSide === 'BUY') {
    // Passive maker BUY sits at best bid (strictly below ask if spread >= 1 tick)
    target = rawAsk > rawBid ? rawBid : Math.max(tickNum, rawAsk - tickNum)
    if (worstPrice != null && worstPrice > 0) {
      target = Math.min(target, worstPrice)
    }
    return Number(roundToStep(target, quote.tickSize, 'down'))
  } else {
    // Passive maker SELL sits at best ask (strictly above bid if spread >= 1 tick)
    target = rawAsk > rawBid ? rawAsk : rawBid + tickNum
    if (worstPrice != null && worstPrice > 0) {
      target = Math.max(target, worstPrice)
    }
    const down = Number(roundToStep(target, quote.tickSize, 'down'))
    return down < target - 1e-12 ? Number(roundToStep(target + tickNum, quote.tickSize, 'down')) : down
  }
}

/**
 * Evaluates VPIN / short-burst flow toxicity shield for resting passive entry orders.
 */
export function evaluateToxicityShieldAction(params: {
  side: 'LONG' | 'SHORT'
  shield: ToxicityShieldPolicy | undefined
  isPaused: boolean
  pausedAt?: number
  shallowestWorkingPrice?: number | null
  tick: LiveTickSnapshot
  micro: MicrostructureSnapshot | null | undefined
  now: number
}): 'PULL' | 'RESUME' | 'NONE' {
  const { side, shield, isPaused, pausedAt, shallowestWorkingPrice, tick, micro, now } = params
  if (!shield?.enabled || !micro) return 'NONE'
  const refPx = Number(tick.lastPrice || tick.markPrice || micro.midPrice || 0)
  if (!(refPx > 0)) return 'NONE'

  const adverseVelocity =
    side === 'LONG' ? micro.velocityBps5s <= -shield.maxVelocityBps5s : micro.velocityBps5s >= shield.maxVelocityBps5s
  const adverseVpin =
    micro.vpin != null &&
    micro.vpin >= shield.vpinThreshold &&
    (side === 'LONG'
      ? (micro.takerBuyRatio1m ?? 0.5) < 0.38 && micro.velocityBps5s <= -10
      : (micro.takerBuyRatio1m ?? 0.5) > 0.62 && micro.velocityBps5s >= 10)
  const adverseState =
    (side === 'LONG' && micro.flowToxicity === 'TOXIC_DUMP') ||
    (side === 'SHORT' && micro.flowToxicity === 'TOXIC_SQUEEZE') ||
    adverseVelocity ||
    adverseVpin

  if (!isPaused) {
    if (!adverseState || !shallowestWorkingPrice || shallowestWorkingPrice <= 0) return 'NONE'
    const distBps = (Math.abs(refPx - shallowestWorkingPrice) / shallowestWorkingPrice) * 10_000
    if (distBps <= shield.proximityBps) {
      return 'PULL'
    }
    return 'NONE'
  }

  // Currently paused due to toxicity: wait at least cooldownSec AND confirm toxicity subsided
  const elapsedSec = ((now - (pausedAt || 0)) / 1000)
  if (elapsedSec < shield.cooldownSec) return 'NONE'
  if (adverseState) return 'NONE'
  const skewStabilized =
    micro.microSkewBps == null || (side === 'LONG' ? micro.microSkewBps >= -1.5 : micro.microSkewBps <= 1.5)
  return skewStabilized ? 'RESUME' : 'NONE'
}

export function createInitialTcaMetrics(params: {
  execMode: ExecEntryMode
  now: number
  quote: UmMarketQuote
  micro?: MicrostructureSnapshot | null
  targetEntryPrice: number | null
  worstAllowedPrice: number | null
  slicesRequested: number
  slicesPlaced: number
}): PlanTcaMetrics {
  const { execMode, now, quote, micro, targetEntryPrice, worstAllowedPrice, slicesRequested, slicesPlaced } = params
  const bid = quote.bidPrice > 0 ? quote.bidPrice : quote.markPrice
  const ask = quote.askPrice > 0 ? quote.askPrice : quote.markPrice
  const mid = (bid + ask) / 2
  return {
    execMode,
    decisionTs: now,
    decisionMarkPrice: quote.markPrice,
    decisionBidPrice: bid,
    decisionAskPrice: ask,
    decisionMidPrice: Number(mid.toFixed(8)),
    decisionMicroprice: micro?.depthMicroprice ?? micro?.microprice ?? null,
    decisionMicroSkewBps: micro?.microSkewBps ?? null,
    decisionOfiNorm1m: micro?.ofiNorm1m ?? null,
    decisionVpin: micro?.vpin ?? null,
    targetEntryPrice,
    worstAllowedPrice,
    bestTouchPrice: quote.lastPrice > 0 ? quote.lastPrice : quote.markPrice,
    worstPreFillPrice: quote.lastPrice > 0 ? quote.lastPrice : quote.markPrice,
    missedBps: null,
    reachedTpBeforeFill: false,
    slicesRequested,
    slicesPlaced,
    slicesFilled: 0,
    chaseCount: 0,
    closeChaseCount: 0,
    toxicityPullCount: 0,
    toxicitySavedCancel: false,
    firstFillAt: null,
    fillMarkPriceAtEntry: null,
    implementationShortfallBps: null,
    makerFillQty: 0,
    takerFillQty: 0,
    markoutsBps: {},
  }
}

export function recordTcaMakerTakerFill(tca: PlanTcaMetrics, deltaQty: number, isMaker: boolean): void {
  if (!Number.isFinite(deltaQty) || deltaQty <= 0) return
  if (isMaker) {
    tca.makerFillQty = Number(((tca.makerFillQty || 0) + deltaQty).toFixed(8))
  } else {
    tca.takerFillQty = Number(((tca.takerFillQty || 0) + deltaQty).toFixed(8))
  }
}

export function updatePreFillTcaOnTick(
  tca: PlanTcaMetrics,
  side: 'LONG' | 'SHORT',
  takeProfitPrice: number | null,
  tick: LiveTickSnapshot,
): boolean {
  const px = Number(tick.lastPrice || tick.markPrice || 0)
  const mk = Number(tick.markPrice || px)
  if (!(px > 0)) return false
  let dirty = false

  if (side === 'LONG') {
    if (tca.bestTouchPrice == null || px < tca.bestTouchPrice) {
      tca.bestTouchPrice = px
      dirty = true
    }
    if (tca.worstPreFillPrice == null || px > tca.worstPreFillPrice) {
      tca.worstPreFillPrice = px
      dirty = true
    }
    if (takeProfitPrice != null && takeProfitPrice > 0 && (px >= takeProfitPrice || mk >= takeProfitPrice)) {
      if (!tca.reachedTpBeforeFill) {
        tca.reachedTpBeforeFill = true
        dirty = true
      }
    }
  } else {
    if (tca.bestTouchPrice == null || px > tca.bestTouchPrice) {
      tca.bestTouchPrice = px
      dirty = true
    }
    if (tca.worstPreFillPrice == null || px < tca.worstPreFillPrice) {
      tca.worstPreFillPrice = px
      dirty = true
    }
    if (takeProfitPrice != null && takeProfitPrice > 0 && (px <= takeProfitPrice || mk <= takeProfitPrice)) {
      if (!tca.reachedTpBeforeFill) {
        tca.reachedTpBeforeFill = true
        dirty = true
      }
    }
  }

  if (tca.targetEntryPrice != null && tca.targetEntryPrice > 0 && tca.bestTouchPrice != null) {
    const rawMiss =
      side === 'LONG'
        ? ((tca.bestTouchPrice - tca.targetEntryPrice) / tca.targetEntryPrice) * 10_000
        : ((tca.targetEntryPrice - tca.bestTouchPrice) / tca.targetEntryPrice) * 10_000
    const clamped = Math.max(0, Math.round(rawMiss * 100) / 100)
    if (tca.missedBps !== clamped) {
      tca.missedBps = clamped
      dirty = true
    }
  }
  return dirty
}

export function updateFillTcaMetrics(
  tca: PlanTcaMetrics,
  side: 'LONG' | 'SHORT',
  avgEntryPrice: number,
  currentMarkPrice: number,
  slicesFilledCount: number,
  now: number,
): void {
  if (!(avgEntryPrice > 0)) return
  if (!tca.firstFillAt) {
    tca.firstFillAt = now
    if (currentMarkPrice > 0) tca.fillMarkPriceAtEntry = currentMarkPrice
  }
  tca.slicesFilled = Math.max(tca.slicesFilled || 0, slicesFilledCount)
  if (tca.decisionMidPrice > 0) {
    const isBps =
      side === 'LONG'
        ? ((avgEntryPrice - tca.decisionMidPrice) / tca.decisionMidPrice) * 10_000
        : ((tca.decisionMidPrice - avgEntryPrice) / tca.decisionMidPrice) * 10_000
    tca.implementationShortfallBps = Math.round(isBps * 100) / 100
  }
}

// Non-overlapping [targetMs, maxLagMs] sampling windows so delayed ticks never duplicate the same price across +10s and +1m
export const MARKOUT_HORIZONS: ReadonlyArray<readonly [keyof PlanTcaMetrics['markoutsBps'], number, number]> = [
  ['s10', 10_000, 20_000], // [10s, 30s]
  ['m1', 60_000, 45_000], // [60s, 105s]
  ['m5', 300_000, 90_000], // [5m, 6m30s]
  ['m15', 900_000, 180_000], // [15m, 18m]
]

export function isPostFillMarkoutDue(tca: PlanTcaMetrics | null | undefined, now: number): boolean {
  if (!tca?.firstFillAt) return false
  const elapsedMs = now - tca.firstFillAt
  const m = tca.markoutsBps || {}
  return MARKOUT_HORIZONS.some(
    ([k, targetMs, maxLagMs]) => m[k] == null && elapsedMs >= targetMs && elapsedMs <= targetMs + maxLagMs,
  )
}

export function samplePostFillMarkouts(
  tca: PlanTcaMetrics,
  side: 'LONG' | 'SHORT',
  avgEntryPrice: number,
  currentMarkPrice: number,
  now: number,
): { updated: boolean; allDone: boolean } {
  if (!tca.firstFillAt || !(avgEntryPrice > 0) || !(currentMarkPrice > 0)) {
    return { updated: false, allDone: false }
  }
  const elapsedMs = now - tca.firstFillAt
  tca.markoutsBps ??= {}
  let updated = false
  let allDone = true
  for (const [k, targetMs, maxLagMs] of MARKOUT_HORIZONS) {
    if (tca.markoutsBps[k] != null) continue
    if (elapsedMs >= targetMs && elapsedMs <= targetMs + maxLagMs) {
      const bps =
        side === 'LONG'
          ? ((currentMarkPrice - avgEntryPrice) / avgEntryPrice) * 10_000
          : ((avgEntryPrice - currentMarkPrice) / avgEntryPrice) * 10_000
      tca.markoutsBps[k] = Math.round(bps * 100) / 100
      updated = true
    } else if (elapsedMs < targetMs) {
      allDone = false
    }
  }
  return { updated, allDone }
}
