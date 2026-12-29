import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Store } from './store'
import { addColumns, migrateSchema } from './schema'
import type { Feeds } from '../market/feeds'
import type { MicrostructureSnapshot } from '../market/microstructure'
import { RiskGuard, utc8DayKey } from './riskGuard'
import type { TradePlanManager, PlanWakeNotice, TradePlanRecord } from './tradePlan'
import type { UmExecutionPort, UmOrderEvent } from './autoGateway'
import type { WorkspaceMirror } from './workspaceMirror'
import { PlanSubagentCoordinator, shouldRouteOutboxToLead } from './planSubagent'
import {
  analyzeCapitalDeps,
  hookQuoteNeeds,
  evaluateHookExpr,
  exprNeedsCapitalData,
  exprNeedsHigherBars,
  validateHookExpr,
  type HookExpr,
  type HookEvalInput,
} from './hookDsl'
import type { Funding, Metric } from '../research/engine'
import { check } from './rules'
import { period, periods, type Dict } from '../shared/model'

export type HookPriority = 'CRITICAL' | 'TRADE' | 'SIGNAL' | 'RESEARCH'

export type EntryZoneBounds = {
  low: number
  high: number
  mid: number
}

type IntelDirectiveBaseline = {
  run?: string
  id: string
  at: number
  trigger?: string
  outcome?: string | null
  scenarioWeights?: {
    bullish?: number
    bearish?: number
    range?: number
  }
  marketState?: string
  directionalBias?: string
  entryPermission?: string
  stance: string
  confidence: string
  verdict: string
  stanceDwellMinutes?: number
  primarySymbols: string[]
  watchSymbols?: string[]
  avoidSymbols: string[]
  invalidatedSymbols?: string[]
  cancelPendingSymbols?: string[]
  playbooks: Record<
    string,
    {
      tier: string
      newEntry?: string
      pendingEntry?: string
      thesisStatus?: string
      bias: string
      engine: string
      entryZone: string
      invalidZone?: string
      targetZone?: string
      rationale?: string
      zoneMid: number | null
      zoneLow?: number | null
      zoneHigh?: number | null
      sweepPrices?: number[]
      reclaimPrices?: number[]
      keyPrices?: number[]
    }
  >
}

export function extractEntryZoneBounds(entryZoneText: string, anchorPrice: number): EntryZoneBounds | null {
  const raw = String(entryZoneText || '').trim()
  if (!raw || raw === '—' || raw === '-') return null
  const withoutThousandsCommas = raw.replace(
    /(\d),(?=\d{3}(?:,\d{3})*(?:\.\d+)?(?:\D|$))/g,
    '$1',
  )
  const cleaned = withoutThousandsCommas
    .replace(/\b\d+(?:\.\d+)?\s*(?:m|min|h|hr|d|s|bp|bps|%)\b/gi, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:分钟|小时|倍|根|档)/g, ' ')

  const inAnchor = (n: number): boolean =>
    Number.isFinite(n) &&
    n > 0 &&
    (!(anchorPrice > 0) || (n >= anchorPrice * 0.5 && n <= anchorPrice * 1.5))

  const rawClauses = cleaned
    .split(/[；。;\n，,]+/)
    .map((c) => c.trim())
    .filter(Boolean)
  if (rawClauses.length === 0) return null

  type ParsedClause = {
    text: string
    dismissedObs: boolean
    avoided: boolean
    preferred: boolean
    retest: boolean
    ranges: Array<{ low: number; high: number }>
    nums: number[]
  }

  const parsed: ParsedClause[] = rawClauses.map((text) => {
    const avoided =
      /回避|禁追|禁做|空仓禁|撤销|不沿用|弃用|不再视作|不与新机会叠加|不再叠加/.test(text)
    const dismissedObs =
      !avoided &&
      (/\d.*(?:(?:只|仅)(?:作|供|为|是)?(?:观察|检查|检验|参考|预警)|观察线|观察位|检查点|是沿途|只是途中)/.test(
        text,
      ) ||
        /观察线|观察位|途中检查点|反弹检查点|是沿途压力|是沿途支撑|是第一道阻力|是第一道支撑/.test(text))
    const retest =
      /(?:再试|回试|二次反抽|回抽|反抽|回踩).*(?:失败|受阻|不过|不破|守住)|(?:再收回|再跌回|重返|重新跌回|再失)/.test(
        text,
      )
    const preferred =
      !avoided &&
      !dismissedObs &&
      !retest &&
      /首选|伏击|本轮反压带|本轮承接带|反抽带|独立候选|新卖区|新买区|扫入|进入|核心在|核心是/.test(text)
    const ranges: Array<{ low: number; high: number }> = []
    const rangeRe = /(\d+(?:\.\d+)?)\s*(?:[–—~∼～]|-(?=\s*\d))\s*(\d+(?:\.\d+)?)/g
    let m: RegExpExecArray | null
    while ((m = rangeRe.exec(text)) !== null) {
      const a = Number(m[1])
      const b = Number(m[2])
      if (inAnchor(a) && inAnchor(b)) {
        ranges.push({ low: Math.min(a, b), high: Math.max(a, b) })
      }
    }
    const numMatches = text.match(/\d+(?:\.\d+)?/g) || []
    const nums = numMatches.map(Number).filter(inAnchor)
    return { text, dismissedObs, avoided, preferred, retest, ranges, nums }
  })

  const active = parsed.filter((c) => !c.dismissedObs && !c.avoided)
  if (active.length === 0) return null

  const prefRanges = active.filter((c) => c.preferred).flatMap((c) => c.ranges)
  const nonRetestRanges = active.filter((c) => !c.retest).flatMap((c) => c.ranges)
  const allActiveRanges = active.flatMap((c) => c.ranges)
  const candidateRanges =
    prefRanges.length > 0 ? prefRanges : nonRetestRanges.length > 0 ? nonRetestRanges : allActiveRanges

  if (candidateRanges.length > 0) {
    const first = candidateRanges[0]
    for (let i = 1; i < candidateRanges.length; i++) {
      const cur = candidateRanges[i]
      // Disjoint competing ranges without an unambiguous preferred marker -> return null (UNKNOWN)
      const overlapsOrTouches = cur.low <= first.high && cur.high >= first.low
      if (!overlapsOrTouches) return null
    }
    const mid = Number(((first.low + first.high) / 2).toFixed(6))
    return { low: first.low, high: first.high, mid }
  }

  const prefNums = active.filter((c) => c.preferred).flatMap((c) => c.nums)
  const activeNums = prefNums.length > 0 ? prefNums : active.flatMap((c) => c.nums)
  if (activeNums.length === 0) return null
  if (activeNums.length === 1) {
    return { low: activeNums[0], high: activeNums[0], mid: activeNums[0] }
  }
  const low = Math.min(activeNums[0], activeNums[1])
  const high = Math.max(activeNums[0], activeNums[1])
  return { low, high, mid: Number(((low + high) / 2).toFixed(6)) }
}

export function extractEntryZoneMid(entryZoneText: string, anchorPrice: number): number | null {
  return extractEntryZoneBounds(entryZoneText, anchorPrice)?.mid ?? null
}

export type RoleTriggerPrices = {
  sweepPrices: number[]
  reclaimPrices: number[]
  keyPrices: number[]
}

function dedupeSortedPrices(nums: number[]): number[] {
  const sorted = [...nums].sort((a, b) => a - b)
  const deduped: number[] = []
  for (const n of sorted) {
    const prev = deduped[deduped.length - 1]
    if (prev == null || Math.abs(n - prev) / prev >= 0.00005) {
      deduped.push(n)
    }
  }
  return deduped.slice(0, 8)
}

export function extractRoleTriggerPrices(entryZoneText: string, anchorPrice: number): RoleTriggerPrices {
  const raw = String(entryZoneText || '').trim()
  if (!raw || raw === '—' || raw === '-') {
    return { sweepPrices: [], reclaimPrices: [], keyPrices: [] }
  }
  const withoutThousandsCommas = raw.replace(
    /(\d),(?=\d{3}(?:,\d{3})*(?:\.\d+)?(?:\D|$))/g,
    '$1',
  )
  const cleaned = withoutThousandsCommas
    .replace(/\b\d+(?:\.\d+)?\s*(?:m|min|h|hr|d|s|bp|bps|%)\b/gi, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:分钟|小时|倍|根|档)/g, ' ')

  const inAnchor = (n: number): boolean =>
    Number.isFinite(n) &&
    n > 0 &&
    (!(anchorPrice > 0) || (n >= anchorPrice * 0.5 && n <= anchorPrice * 1.5))

  const rawClauses = cleaned
    .split(/[；。;\n，,（）()]+/)
    .map((c) => c.trim())
    .filter(Boolean)
  const allNums: number[] = []
  const sweepNums: number[] = []
  const reclaimNums: number[] = []

  for (const text of rawClauses) {
    const avoided =
      /回避|禁追|禁做|空仓禁|撤销|不沿用|弃用|不再视作|不与新机会叠加|不再叠加/.test(text)
    const dismissedObs =
      !avoided &&
      (/\d.*(?:(?:只|仅)(?:作|供|为|是)?(?:观察|检查|检验|参考|预警)|观察线|观察位|检查点|是沿途|只是途中)/.test(
        text,
      ) ||
        /观察线|观察位|途中检查点|反弹检查点|是沿途压力|是沿途支撑|是第一道阻力|是第一道支撑/.test(text))
    if (avoided || dismissedObs) continue

    const numMatches = text.match(/\d+(?:\.\d+)?/g) || []
    for (const tok of numMatches) {
      const n = Number(tok)
      if (inAnchor(n)) allNums.push(n)
    }

    // 1) Explicit `必扫` tag before range masking (covers both point `必扫 46615` and narrow `必扫 46655–46670`)
    const explicitSweepRe = /必扫[^\d]{0,6}(\d+(?:\.\d+)?)(?:\s*(?:[–—~∼～]|-(?=\s*\d))\s*(\d+(?:\.\d+)?))?/g
    let m: RegExpExecArray | null
    while ((m = explicitSweepRe.exec(text)) !== null) {
      const a = Number(m[1])
      if (inAnchor(a)) sweepNums.push(a)
      if (m[2] != null) {
        const b = Number(m[2])
        if (inAnchor(b)) sweepNums.push(b)
      }
    }

    // 2) Mask `a–b` intervals so range-entry phrases like `扫入 46767.6–46849.3` are not confused with point sweep lines
    const withoutRanges = text.replace(
      /(\d+(?:\.\d+)?)\s*(?:[–—~∼～]|-(?=\s*\d))\s*(\d+(?:\.\d+)?)/g,
      ' __RANGE__ ',
    )

    const sweepPrefixRe =
      /(?:必扫|先扫(?:过|破|穿|至|到)?|扫(?:过|破|穿|高|低|盘|至|到)|刺破|假破|假突破|上扫|下扫|猎取)[^\d_]{0,8}(\d+(?:\.\d+)?)/g
    while ((m = sweepPrefixRe.exec(withoutRanges)) !== null) {
      const n = Number(m[1])
      if (inAnchor(n)) sweepNums.push(n)
    }
    const sweepSuffixRe =
      /(\d+(?:\.\d+)?)[^\d_]{0,6}(?:为(?:必)?扫(?:高|低|盘)?线|是(?:必)?扫(?:高|低|盘)?线|必扫线|扫高线|扫低线)/g
    while ((m = sweepSuffixRe.exec(withoutRanges)) !== null) {
      const n = Number(m[1])
      if (inAnchor(n)) sweepNums.push(n)
    }

    const reclaimPrefixRe =
      /(?:收回|跌回|重回|重返|跌破|突破|收在|失守|站回|站稳|收于|收复)[^\d_]{0,8}(\d+(?:\.\d+)?)/g
    while ((m = reclaimPrefixRe.exec(withoutRanges)) !== null) {
      const n = Number(m[1])
      if (inAnchor(n)) reclaimNums.push(n)
    }
    const reclaimSuffixRe =
      /(\d+(?:\.\d+)?)[^\d_]{0,6}(?:为收回线|是收回线|收回线|确认线)/g
    while ((m = reclaimSuffixRe.exec(withoutRanges)) !== null) {
      const n = Number(m[1])
      if (inAnchor(n)) reclaimNums.push(n)
    }
  }

  return {
    sweepPrices: dedupeSortedPrices(sweepNums),
    reclaimPrices: dedupeSortedPrices(reclaimNums),
    keyPrices: dedupeSortedPrices(allNums),
  }
}

export function extractActiveKeyPrices(entryZoneText: string, anchorPrice: number): number[] {
  return extractRoleTriggerPrices(entryZoneText, anchorPrice).keyPrices
}

function computeKeyPriceHausdorffBps(a?: number[], b?: number[]): number {
  if (!a?.length || !b?.length) return 0
  let maxMinBps = 0
  for (const x of a) {
    if (!(x > 0)) continue
    let best = Infinity
    for (const y of b) {
      const bps = (Math.abs(x - y) / x) * 10_000
      if (bps < best) best = bps
    }
    if (Number.isFinite(best) && best > maxMinBps) maxMinBps = best
  }
  for (const y of b) {
    if (!(y > 0)) continue
    let best = Infinity
    for (const x of a) {
      const bps = (Math.abs(y - x) / y) * 10_000
      if (bps < best) best = bps
    }
    if (Number.isFinite(best) && best > maxMinBps) maxMinBps = best
  }
  return maxMinBps
}
export type HookKind = 'order' | 'price' | 'indicator' | 'dsl'

export type HookEpisodeVerdict =
  | 'NOT_ENTERED'
  | 'IN_ZONE_WAITING_RECLAIM'
  | 'ABSORPTION_BEFORE_RECLAIM'
  | 'RECLAIMED_WITHOUT_PRIOR_ABSORPTION'
  | 'STREAM_GAP_OR_ORDER_UNKNOWN'
  | 'CANCELED_FIRST'

export type HookEpisodeSpec = {
  opportunityKey?: string
  side: 'LONG' | 'SHORT'
  sweepZone: [number, number]
  reclaimPrice: number
  worstPrice?: number
  cancelPrice?: number
  targetCancelPrice?: number
  priceSource?: 'last' | 'mark'
  maxTickGapMs?: number
}

export type HookEpisodeState = {
  opportunityKey?: string
  side: 'LONG' | 'SHORT'
  priceSource: 'last' | 'mark'
  sweepZone: [number, number]
  reclaimPrice: number
  worstPrice?: number
  cancelPrice?: number
  targetCancelPrice?: number
  cycleCount: number
  startedMidZone: boolean
  preEntryAbsorptionActive?: boolean
  enteredZoneAt: number | null
  enteredPrice: number | null
  zoneExtremePrice: number | null
  enteredTradeEpochAt: number
  streamBrokenDuringEpisode: boolean
  sameTickOrderAmbiguous: boolean
  inZoneAbsorptionConfirmed: boolean
  inZoneAbsorptionFirstAt: number | null
  inZoneAbsorptionLastAt: number | null
  reclaimedAt: number | null
  reclaimPriceObserved: number | null
  reclaimTradeEpochAt: number
  withinWorstAtReclaim: boolean | null
  postReclaimAbsorptionSeenAt: number | null
  exceededWorstAfterReclaimAt: number | null
  currentlyWithinWorst: boolean | null
  currentlyReclaimed: boolean
  canceledAt: number | null
  canceledPrice: number | null
  cancelReason: 'cancel_price' | 'target_before_entry' | null
  latestPrice: number | null
  latestPriceAt: number
  lastUpdatedAt: number
  verdict: HookEpisodeVerdict
}

export type HookEpisodeSample = {
  ts: number
  lastPrice?: number | null
  markPrice?: number | null
  lastPriceSource?: 'agg_trade' | 'ticker' | 'paper_quote' | 'mark_fallback'
  lastTradeTs?: number
  isInitialSeed?: boolean
  micro?: Pick<
    MicrostructureSnapshot,
    'live' | 'tradeStreamLive' | 'tradeEpochAt' | 'absorptionReady' | 'absorption'
  > | null
}

export type MicroAtTriggerSummary = {
  asOf: number
  live: boolean
  tradeStreamLive: boolean
  tradeEpochAt: number
  tradeWarmupSec: number
  epochSlotCount5m: number
  bidPrice: number | null
  askPrice: number | null
  spreadBps: number | null
  absorptionReady: boolean
  absorption: MicrostructureSnapshot['absorption']
  rawAbsorption5m: MicrostructureSnapshot['rawAbsorption5m']
  epochTakerBuyRatio5m: number | null
  epochDisplacementBps5m: number | null
  epochDrawdownFromHighBps5m: number | null
  epochBounceFromLowBps5m: number | null
  takerBuyRatio5m: number | null
  displacementBps5m: number
  sweepRejection15m: MicrostructureSnapshot['sweepRejection15m']
  high15mPrice: number | null
  low15mPrice: number | null
  drawdownFromHighBps15m: number | null
  bounceFromLowBps15m: number | null
  ofiNorm1m: number | null
  vpin: number | null
  flowToxicity: MicrostructureSnapshot['flowToxicity']
}

export function summarizeMicroAtTrigger(snap?: MicrostructureSnapshot | null): MicroAtTriggerSummary | null {
  if (!snap) return null
  return {
    asOf: snap.asOf,
    live: snap.live,
    tradeStreamLive: snap.tradeStreamLive,
    tradeEpochAt: snap.tradeEpochAt,
    tradeWarmupSec: snap.tradeWarmupSec,
    epochSlotCount5m: snap.epochSlotCount5m,
    bidPrice: snap.bidPrice,
    askPrice: snap.askPrice,
    spreadBps: snap.spreadBps,
    absorptionReady: snap.absorptionReady,
    absorption: snap.absorption,
    rawAbsorption5m: snap.rawAbsorption5m,
    epochTakerBuyRatio5m: snap.epochTakerBuyRatio5m,
    epochDisplacementBps5m: snap.epochDisplacementBps5m,
    epochDrawdownFromHighBps5m: snap.epochDrawdownFromHighBps5m,
    epochBounceFromLowBps5m: snap.epochBounceFromLowBps5m,
    takerBuyRatio5m: snap.takerBuyRatio5m,
    displacementBps5m: snap.displacementBps5m,
    sweepRejection15m: snap.sweepRejection15m,
    high15mPrice: snap.high15mPrice,
    low15mPrice: snap.low15mPrice,
    drawdownFromHighBps15m: snap.drawdownFromHighBps15m,
    bounceFromLowBps15m: snap.bounceFromLowBps15m,
    ofiNorm1m: snap.ofiNorm1m,
    vpin: snap.vpin,
    flowToxicity: snap.flowToxicity,
  }
}

export function validateEpisodeSpec(raw: unknown): HookEpisodeSpec {
  check(raw && typeof raw === 'object' && !Array.isArray(raw), 'episode 配置须为 JSON 对象')
  const d = raw as Dict
  const sideRaw = String(d.side || '').trim().toUpperCase()
  check(sideRaw === 'LONG' || sideRaw === 'SHORT', 'episode.side 须为 LONG 或 SHORT')
  const side = sideRaw as 'LONG' | 'SHORT'
  check(Array.isArray(d.sweepZone) && d.sweepZone.length === 2, 'episode.sweepZone 须为 [low, high] 二元数组')
  const z0 = Number(d.sweepZone[0])
  const z1 = Number(d.sweepZone[1])
  check(Number.isFinite(z0) && Number.isFinite(z1) && z0 > 0 && z1 > 0, 'episode.sweepZone 价格须为有限正数')
  const sweepZone: [number, number] = [Math.min(z0, z1), Math.max(z0, z1)]
  const reclaimPrice = Number(d.reclaimPrice)
  check(Number.isFinite(reclaimPrice) && reclaimPrice > 0, 'episode.reclaimPrice 须为有限正数')
  if (side === 'LONG') {
    check(reclaimPrice > sweepZone[0], 'LONG episode.reclaimPrice 须高于 sweepZone 下沿')
  } else {
    check(reclaimPrice < sweepZone[1], 'SHORT episode.reclaimPrice 须低于 sweepZone 上沿')
  }
  let worstPrice: number | undefined
  if (d.worstPrice != null) {
    worstPrice = Number(d.worstPrice)
    check(Number.isFinite(worstPrice) && worstPrice > 0, 'episode.worstPrice 须为有限正数')
    if (side === 'LONG') check(worstPrice >= reclaimPrice, 'LONG episode.worstPrice 不能低于 reclaimPrice')
    else check(worstPrice <= reclaimPrice, 'SHORT episode.worstPrice 不能高于 reclaimPrice')
  }
  let cancelPrice: number | undefined
  if (d.cancelPrice != null) {
    cancelPrice = Number(d.cancelPrice)
    check(Number.isFinite(cancelPrice) && cancelPrice > 0, 'episode.cancelPrice 须为有限正数')
    if (side === 'LONG') check(cancelPrice < reclaimPrice, 'LONG episode.cancelPrice 须低于 reclaimPrice')
    else check(cancelPrice > reclaimPrice, 'SHORT episode.cancelPrice 须高于 reclaimPrice')
  }
  let targetCancelPrice: number | undefined
  if (d.targetCancelPrice != null) {
    targetCancelPrice = Number(d.targetCancelPrice)
    check(Number.isFinite(targetCancelPrice) && targetCancelPrice > 0, 'episode.targetCancelPrice 须为有限正数')
    if (side === 'LONG') check(targetCancelPrice > reclaimPrice, 'LONG episode.targetCancelPrice 须高于 reclaimPrice')
    else check(targetCancelPrice < reclaimPrice, 'SHORT episode.targetCancelPrice 须低于 reclaimPrice')
  }
  const srcRaw = d.priceSource != null ? String(d.priceSource).trim().toLowerCase() : 'last'
  check(srcRaw === 'last' || srcRaw === 'mark', 'episode.priceSource 须为 last 或 mark')
  const priceSource = srcRaw as 'last' | 'mark'
  let maxTickGapMs: number | undefined
  if (d.maxTickGapMs != null) {
    maxTickGapMs = Number(d.maxTickGapMs)
    check(Number.isFinite(maxTickGapMs) && maxTickGapMs >= 1000, 'episode.maxTickGapMs 至少 1000 毫秒')
  }
  const opportunityKey =
    typeof d.opportunityKey === 'string' && d.opportunityKey.trim() ? d.opportunityKey.trim() : undefined
  return {
    ...(opportunityKey ? { opportunityKey } : {}),
    side,
    sweepZone,
    reclaimPrice,
    ...(worstPrice != null ? { worstPrice } : {}),
    ...(cancelPrice != null ? { cancelPrice } : {}),
    ...(targetCancelPrice != null ? { targetCancelPrice } : {}),
    priceSource,
    ...(maxTickGapMs != null ? { maxTickGapMs } : {}),
  }
}

export function createInitialEpisodeState(spec: HookEpisodeSpec, now = 0): HookEpisodeState {
  return {
    ...(spec.opportunityKey ? { opportunityKey: spec.opportunityKey } : {}),
    side: spec.side,
    priceSource: spec.priceSource === 'mark' ? 'mark' : 'last',
    sweepZone: [spec.sweepZone[0], spec.sweepZone[1]],
    reclaimPrice: spec.reclaimPrice,
    ...(spec.worstPrice != null ? { worstPrice: spec.worstPrice } : {}),
    ...(spec.cancelPrice != null ? { cancelPrice: spec.cancelPrice } : {}),
    ...(spec.targetCancelPrice != null ? { targetCancelPrice: spec.targetCancelPrice } : {}),
    cycleCount: 0,
    startedMidZone: false,
    preEntryAbsorptionActive: false,
    enteredZoneAt: null,
    enteredPrice: null,
    zoneExtremePrice: null,
    enteredTradeEpochAt: 0,
    streamBrokenDuringEpisode: false,
    sameTickOrderAmbiguous: false,
    inZoneAbsorptionConfirmed: false,
    inZoneAbsorptionFirstAt: null,
    inZoneAbsorptionLastAt: null,
    reclaimedAt: null,
    reclaimPriceObserved: null,
    reclaimTradeEpochAt: 0,
    withinWorstAtReclaim: null,
    postReclaimAbsorptionSeenAt: null,
    exceededWorstAfterReclaimAt: null,
    currentlyWithinWorst: null,
    currentlyReclaimed: false,
    canceledAt: null,
    canceledPrice: null,
    cancelReason: null,
    latestPrice: null,
    latestPriceAt: 0,
    lastUpdatedAt: now,
    verdict: 'NOT_ENTERED',
  }
}

export function advanceHookEpisode(
  rawSpec: HookEpisodeSpec,
  prevState: HookEpisodeState | null | undefined,
  sample: HookEpisodeSample,
): HookEpisodeState {
  const spec = validateEpisodeSpec(rawSpec)
  const ts = Number.isFinite(sample.ts) && sample.ts > 0 ? sample.ts : Date.now()
  const st: HookEpisodeState = prevState
    ? {
        ...prevState,
        sweepZone: [spec.sweepZone[0], spec.sweepZone[1]],
        reclaimPrice: spec.reclaimPrice,
        priceSource: spec.priceSource === 'mark' ? 'mark' : 'last',
        ...(spec.opportunityKey ? { opportunityKey: spec.opportunityKey } : {}),
        ...(spec.worstPrice != null ? { worstPrice: spec.worstPrice } : {}),
        ...(spec.cancelPrice != null ? { cancelPrice: spec.cancelPrice } : {}),
        ...(spec.targetCancelPrice != null ? { targetCancelPrice: spec.targetCancelPrice } : {}),
      }
    : createInitialEpisodeState(spec, 0)

  const maxGap = spec.maxTickGapMs ?? 30_000
  const srcMode = st.priceSource
  let px: number | null = null
  if (srcMode === 'mark') {
    if (sample.markPrice != null && Number.isFinite(sample.markPrice) && sample.markPrice > 0) {
      px = Number(sample.markPrice)
    }
  } else {
    const freshTradeTsOk =
      sample.lastTradeTs == null || (sample.lastTradeTs > 0 && ts - sample.lastTradeTs < maxGap)
    if (
      sample.lastPrice != null &&
      Number.isFinite(sample.lastPrice) &&
      sample.lastPrice > 0 &&
      sample.lastPriceSource !== 'mark_fallback' &&
      freshTradeTsOk
    ) {
      px = Number(sample.lastPrice)
    }
  }

  // Terminal CANCELED_FIRST never resurrects on subsequent return into zone or reclaim
  if (st.verdict === 'CANCELED_FIRST' || st.canceledAt != null) {
    st.verdict = 'CANCELED_FIRST'
    if (px != null) {
      st.latestPrice = px
      st.latestPriceAt = ts
    }
    st.lastUpdatedAt = Math.max(st.lastUpdatedAt, ts)
    return st
  }

  const microStreamOk = Boolean(
    sample.micro?.live && sample.micro?.tradeStreamLive && Number(sample.micro?.tradeEpochAt ?? 0) > 0,
  )

  // Track continuity while inside an un-reclaimed episode
  if (st.enteredZoneAt != null && st.reclaimedAt == null) {
    if (
      px == null ||
      !microStreamOk ||
      (st.lastUpdatedAt > 0 && ts - st.lastUpdatedAt >= maxGap) ||
      (st.enteredTradeEpochAt > 0 && Number(sample.micro?.tradeEpochAt ?? 0) !== st.enteredTradeEpochAt)
    ) {
      st.streamBrokenDuringEpisode = true
    }
  }

  if (px == null) {
    st.lastUpdatedAt = Math.max(st.lastUpdatedAt, ts)
    return st
  }

  st.latestPrice = px
  st.latestPriceAt = ts

  const hitCancel =
    spec.cancelPrice != null && (spec.side === 'LONG' ? px <= spec.cancelPrice : px >= spec.cancelPrice)
  const hitTargetBeforeEntry =
    spec.targetCancelPrice != null &&
    st.reclaimedAt == null &&
    (spec.side === 'LONG' ? px >= spec.targetCancelPrice : px <= spec.targetCancelPrice)

  if (hitCancel || hitTargetBeforeEntry) {
    st.canceledAt = ts
    st.canceledPrice = px
    st.cancelReason = hitCancel ? 'cancel_price' : 'target_before_entry'
    st.currentlyReclaimed = false
    st.verdict = 'CANCELED_FIRST'
    st.lastUpdatedAt = Math.max(st.lastUpdatedAt, ts)
    return st
  }

  const targetAbs = spec.side === 'LONG' ? 'BULLISH_ABSORPTION' : 'BEARISH_ABSORPTION'
  const hasTargetAbsNow = Boolean(
    microStreamOk && sample.micro?.absorptionReady && sample.micro?.absorption === targetAbs,
  )
  const withinWorstNow =
    spec.worstPrice == null ? true : spec.side === 'LONG' ? px <= spec.worstPrice : px >= spec.worstPrice
  const isReclaimedNow = spec.side === 'LONG' ? px >= spec.reclaimPrice : px <= spec.reclaimPrice
  const inSweepPreReclaim =
    px >= spec.sweepZone[0] &&
    px <= spec.sweepZone[1] &&
    (spec.side === 'LONG' ? px < spec.reclaimPrice : px > spec.reclaimPrice)

  // Already reclaimed on current cycle
  if (st.reclaimedAt != null) {
    if (inSweepPreReclaim && st.verdict !== 'ABSORPTION_BEFORE_RECLAIM') {
      // Price re-entered sweep zone after an un-absorbed/unknown bounce without hitting cancelPrice -> clean new sweep cycle
      st.cycleCount += 1
      st.startedMidZone = false
      st.preEntryAbsorptionActive = hasTargetAbsNow
      st.enteredZoneAt = ts
      st.enteredPrice = px
      st.zoneExtremePrice = px
      st.enteredTradeEpochAt = microStreamOk ? Number(sample.micro!.tradeEpochAt) : 0
      st.streamBrokenDuringEpisode = !microStreamOk
      st.sameTickOrderAmbiguous = false
      st.inZoneAbsorptionConfirmed = false
      st.inZoneAbsorptionFirstAt = null
      st.inZoneAbsorptionLastAt = null
      st.reclaimedAt = null
      st.reclaimPriceObserved = null
      st.reclaimTradeEpochAt = 0
      st.withinWorstAtReclaim = null
      st.postReclaimAbsorptionSeenAt = null
      st.exceededWorstAfterReclaimAt = null
      st.verdict = 'IN_ZONE_WAITING_RECLAIM'
      // Never latch absorption on the exact entry tick (`ts === enteredZoneAt`) so pre-entry 5m rolling absorption cannot carry over!
      st.currentlyReclaimed = false
      st.currentlyWithinWorst = withinWorstNow
      st.lastUpdatedAt = Math.max(st.lastUpdatedAt, ts)
      return st
    }

    st.currentlyReclaimed = isReclaimedNow
    st.currentlyWithinWorst = withinWorstNow
    if (!withinWorstNow && st.exceededWorstAfterReclaimAt == null) {
      st.exceededWorstAfterReclaimAt = ts
    }
    if (hasTargetAbsNow && st.verdict !== 'ABSORPTION_BEFORE_RECLAIM' && st.postReclaimAbsorptionSeenAt == null) {
      st.postReclaimAbsorptionSeenAt = ts
    }
    st.lastUpdatedAt = Math.max(st.lastUpdatedAt, ts)
    return st
  }

  // Not yet entered sweepZone
  if (st.enteredZoneAt == null) {
    st.currentlyReclaimed = false
    st.currentlyWithinWorst = withinWorstNow
    if (!inSweepPreReclaim) {
      st.preEntryAbsorptionActive = hasTargetAbsNow
      st.lastUpdatedAt = Math.max(st.lastUpdatedAt, ts)
      return st
    }
    st.cycleCount = Math.max(1, st.cycleCount + 1)
    st.startedMidZone = Boolean(sample.isInitialSeed)
    st.preEntryAbsorptionActive = Boolean(st.preEntryAbsorptionActive || hasTargetAbsNow)
    st.enteredZoneAt = ts
    st.enteredPrice = px
    st.zoneExtremePrice = px
    st.enteredTradeEpochAt = microStreamOk ? Number(sample.micro!.tradeEpochAt) : 0
    st.streamBrokenDuringEpisode = !microStreamOk
    st.verdict = 'IN_ZONE_WAITING_RECLAIM'
    // Strict `enteredZoneAt < inZoneAbsorptionFirstAt < reclaimedAt`: never latch on the entry tick (`ts === enteredZoneAt`)!
    st.lastUpdatedAt = Math.max(st.lastUpdatedAt, ts)
    return st
  }

  // Currently in sweep episode waiting for reclaim
  st.zoneExtremePrice =
    st.zoneExtremePrice == null
      ? px
      : spec.side === 'LONG'
        ? Math.min(st.zoneExtremePrice, px)
        : Math.max(st.zoneExtremePrice, px)

  if (!isReclaimedNow) {
    const hasPostEntryTrade = sample.lastTradeTs == null || sample.lastTradeTs > st.enteredZoneAt
    if (
      !st.streamBrokenDuringEpisode &&
      hasTargetAbsNow &&
      ts > st.enteredZoneAt &&
      hasPostEntryTrade &&
      Number(sample.micro?.tradeEpochAt ?? 0) === st.enteredTradeEpochAt
    ) {
      st.inZoneAbsorptionConfirmed = true
      if (st.inZoneAbsorptionFirstAt == null) st.inZoneAbsorptionFirstAt = ts
      st.inZoneAbsorptionLastAt = ts
    }
    st.currentlyReclaimed = false
    st.currentlyWithinWorst = withinWorstNow
    st.lastUpdatedAt = Math.max(st.lastUpdatedAt, ts)
    return st
  }

  // Reclaim threshold crossed! Seal deterministic sequence verdict.
  st.reclaimedAt = ts
  st.reclaimPriceObserved = px
  st.reclaimTradeEpochAt = microStreamOk ? Number(sample.micro!.tradeEpochAt) : 0
  st.withinWorstAtReclaim = withinWorstNow
  st.currentlyWithinWorst = withinWorstNow
  st.currentlyReclaimed = true
  if (!withinWorstNow) {
    st.exceededWorstAfterReclaimAt = ts
  }

  const sameUnbrokenEpoch =
    !st.streamBrokenDuringEpisode &&
    microStreamOk &&
    st.enteredTradeEpochAt > 0 &&
    st.reclaimTradeEpochAt === st.enteredTradeEpochAt

  if (!sameUnbrokenEpoch) {
    st.verdict = 'STREAM_GAP_OR_ORDER_UNKNOWN'
  } else if (st.inZoneAbsorptionConfirmed && st.inZoneAbsorptionFirstAt != null) {
    if (st.inZoneAbsorptionFirstAt < ts) {
      st.verdict = 'ABSORPTION_BEFORE_RECLAIM'
    } else {
      st.sameTickOrderAmbiguous = true
      st.verdict = 'STREAM_GAP_OR_ORDER_UNKNOWN'
    }
  } else if (hasTargetAbsNow) {
    st.sameTickOrderAmbiguous = true
    st.verdict = 'STREAM_GAP_OR_ORDER_UNKNOWN'
  } else if (st.startedMidZone) {
    st.verdict = 'STREAM_GAP_OR_ORDER_UNKNOWN'
  } else {
    st.verdict = 'RECLAIMED_WITHOUT_PRIOR_ABSORPTION'
  }

  st.lastUpdatedAt = Math.max(st.lastUpdatedAt, ts)
  return st
}

export type QuantHookRecord = {
  id: string
  env: 'paper' | 'live'
  accountKey: string
  sessionId: string
  planId: string
  symbol: string
  interval: string
  kind: HookKind
  priority: HookPriority
  onBarClose: boolean
  once: boolean
  cooldownSec: number
  expiresAt: number | null
  prompt: string
  spec: Dict
  status: 'active' | 'paused' | 'triggered' | 'expired' | 'removed'
  pinnedKey: string
  lastBarTime: number
  lastQuotePrice: number | null
  lastTriggeredAt: number
  triggerCount: number
  lastEvalDetail: string
  episodeState?: HookEpisodeState | null
  createdAt: number
  updatedAt: number
}

export type OutboxItem = {
  id: string
  messageId: string
  env: 'paper' | 'live'
  accountKey: string
  sessionId: string
  planId: string
  priority: HookPriority
  summary: string
  payload: string
  status: 'pending' | 'delivering' | 'delivered' | 'paused_archived' | 'paused_env' | 'dead_letter'
  attempts: number
  nextRetryAt: number
  lastError: string
  createdAt: number
  deliveredAt: number | null
}

export type CallerIdentity = {
  rawSessionId: string
  rootSessionId: string
  isSubagent: boolean
  boundPlan: TradePlanRecord | null
}

export type SessionTokenTelemetry = {
  sessionId: string
  pressureTokens?: number
  contextWindow?: number
  totalTokens?: number
  ratioPct?: number
}

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj)
    for (const val of Object.values(obj as Record<string, unknown>)) deepFreeze(val)
  }
  return obj
}

export class HookEngine {
  private hostCtx: any = null
  private coalesceTimers = new Map<string, NodeJS.Timeout>()
  private coalesceBuckets = new Map<
    string,
    {
      env: 'paper' | 'live'
      accountKey: string
      sessionId: string
      priority: HookPriority
      summaries: string[]
      items: Dict[]
    }
  >()
  private readonly laneLocks = new Map<string, Promise<void>>()
  private readonly inFlightRowPromises = new Map<string, Promise<void>>()
  private readonly bootstrapTimers = new Map<string, NodeJS.Timeout>()
  private readonly lastEmptySignalWatchdogAt = new Map<string, number>()
  private readonly lastRunnerHealthSweepAt = new Map<string, number>()
  private readonly lastCheckedDirectiveStat = new Map<string, string>()
  private readonly lastCheckedOutboxStat = new Map<string, string>()
  private scheduleStoragePathOverride: string | null | undefined = undefined
  private cachedScheduledResearchSids: { sig: string; sids: string[] } = { sig: '', sids: [] }
  private stopped = false
  private ticking = false
  private activePins = new Map<string, string>()
  private episodeHooksBySymbol = new Map<string, Map<string, QuantHookRecord>>()
  private episodeLastPersistedAt = new Map<string, number>()
  private latestSessionTokens = new Map<string, SessionTokenTelemetry>()
  readonly subagents = new PlanSubagentCoordinator({
    getHostCtx: () => this.hostCtx,
    getPlan: (id) => this.plans?.getPlan?.(id) ?? null,
    setPlanManagerSession: (id, sid) => this.plans?.setPlanManagerSession?.(id, sid),
    hasPendingOutboxForPlan: (id, excludeId) => this.hasPendingOutboxForPlan(id, excludeId),
    expireHooksForPlan: (id, reason) => this.expireHooksForPlan(id, reason),
    resolveFallbackRootSessionId: (env, acc, sid) => this.resolveTargetSessionId(env, acc, sid),
  })

  constructor(
    private readonly store: Store,
    private readonly feeds: Feeds,
    private readonly risk: RiskGuard,
    private readonly plans: TradePlanManager,
    private readonly mirror: WorkspaceMirror,
    private readonly resolvePort: (env?: 'paper' | 'live') => UmExecutionPort,
    private readonly notifyDesktop?: (msg: string) => void,
    private readonly coalesceWindowMs = 3000,
    private readonly bootstrapGraceMs = 8000,
  ) {
    migrateSchema(this.store.db, 'hooks', `
      CREATE TABLE IF NOT EXISTS quant_hooks (
        id TEXT PRIMARY KEY,
        env TEXT NOT NULL,
        account_key TEXT NOT NULL,
        session_id TEXT NOT NULL,
        plan_id TEXT NOT NULL DEFAULT '',
        symbol TEXT NOT NULL,
        interval TEXT NOT NULL,
        kind TEXT NOT NULL,
        priority TEXT NOT NULL,
        on_bar_close INTEGER NOT NULL,
        once INTEGER NOT NULL,
        cooldown_sec INTEGER NOT NULL,
        expires_at INTEGER,
        prompt TEXT NOT NULL,
        spec TEXT NOT NULL,
        episode_state TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        pinned_key TEXT NOT NULL DEFAULT '',
        last_bar_time INTEGER NOT NULL DEFAULT 0,
        last_quote_price REAL,
        last_triggered_at INTEGER NOT NULL DEFAULT 0,
        trigger_count INTEGER NOT NULL DEFAULT 0,
        last_eval_detail TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quant_hooks_active ON quant_hooks(status, env, account_key);

      CREATE TABLE IF NOT EXISTS hook_outbox (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL DEFAULT '',
        env TEXT NOT NULL,
        account_key TEXT NOT NULL,
        session_id TEXT NOT NULL,
        plan_id TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload TEXT NOT NULL,
        items_json TEXT NOT NULL DEFAULT '[]',
        summaries_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at INTEGER NOT NULL,
        last_error TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        delivered_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_hook_outbox_pending ON hook_outbox(status, next_retry_at);

      CREATE TABLE IF NOT EXISTS hook_daily_budget (
        day_key TEXT PRIMARY KEY,
        signal_wakeups INTEGER NOT NULL DEFAULT 0
      );
    `, [
      (db) => {
        addColumns(db, 'hook_outbox', [
          "message_id TEXT NOT NULL DEFAULT ''",
          "items_json TEXT NOT NULL DEFAULT '[]'",
          "summaries_json TEXT NOT NULL DEFAULT '[]'",
        ])
      },
      (db) => {
        addColumns(db, 'quant_hooks', ["plan_id TEXT NOT NULL DEFAULT ''"])
        addColumns(db, 'hook_outbox', ["plan_id TEXT NOT NULL DEFAULT ''"])
        db.exec(`CREATE INDEX IF NOT EXISTS idx_quant_hooks_plan ON quant_hooks(plan_id, status)`)
        db.exec(`CREATE INDEX IF NOT EXISTS idx_hook_outbox_plan ON hook_outbox(plan_id, status)`)
      },
      (db) => {
        addColumns(db, 'quant_hooks', ["episode_state TEXT NOT NULL DEFAULT ''"])
      },
    ])

    this.store.db
      .prepare(`UPDATE hook_outbox SET status='pending' WHERE status='delivering'`)
      .run()
    this.restorePins()
  }

  bindHostContext(ctx: any) {
    this.hostCtx = ctx
    void this.processOutbox()
  }

  /**
   * Read non-blocking token telemetry for a Session via DSH native ctx.tokenMeter (never blocks wakeups).
   */
  private readSessionTokenTelemetry(sessionId: string, sessionObj?: any): SessionTokenTelemetry | null {
    if (!this.hostCtx || !sessionId) return null
    const meter = this.hostCtx.get?.('tokenMeter')
    if (!meter) return null
    try {
      const session =
        sessionObj ??
        this.hostCtx.get?.('agents')?.get?.(sessionId)?.session ??
        this.hostCtx.get?.('sessions')?.get?.(sessionId)
      if (!session) return this.latestSessionTokens.get(sessionId) ?? null
      const cp = meter.contextPressure?.(session)
      const measured = meter.measure?.(session)
      const pressureTokens =
        typeof cp?.pressureTokens === 'number'
          ? cp.pressureTokens
          : typeof measured?.totalTokens === 'number'
            ? measured.totalTokens
            : undefined
      const contextWindow = typeof cp?.contextWindow === 'number' ? cp.contextWindow : undefined
      const totalTokens = typeof measured?.totalTokens === 'number' ? measured.totalTokens : pressureTokens
      const ratioPct =
        pressureTokens != null && contextWindow && contextWindow > 0
          ? Number(((pressureTokens / contextWindow) * 100).toFixed(1))
          : undefined
      const info: SessionTokenTelemetry = {
        sessionId,
        ...(pressureTokens != null ? { pressureTokens } : {}),
        ...(contextWindow != null ? { contextWindow } : {}),
        ...(totalTokens != null ? { totalTokens } : {}),
        ...(ratioPct != null ? { ratioPct } : {}),
      }
      this.latestSessionTokens.set(sessionId, info)
      return info
    } catch {
      return this.latestSessionTokens.get(sessionId) ?? null
    }
  }

  getSessionTokenSummary(): SessionTokenTelemetry[] {
    const activeSessions = new Set<string>(
      this.listHooks({ status: 'active', limit: 30 })
        .map((h) => h.sessionId)
        .filter(Boolean),
    )
    for (const sid of this.latestSessionTokens.keys()) {
      if (sid) activeSessions.add(sid)
    }
    const out: SessionTokenTelemetry[] = []
    for (const sid of activeSessions) {
      const info = this.readSessionTokenTelemetry(sid)
      if (info) out.push(info)
    }
    return out
  }

  private rowToHook(r: any): QuantHookRecord {
    let episodeState: HookEpisodeState | null = null
    if (typeof r.episode_state === 'string' && r.episode_state.trim()) {
      try {
        episodeState = JSON.parse(r.episode_state) as HookEpisodeState
      } catch {}
    }
    return {
      id: String(r.id),
      env: r.env === 'live' ? 'live' : 'paper',
      accountKey: String(r.account_key),
      sessionId: String(r.session_id),
      planId: String(r.plan_id || ''),
      symbol: String(r.symbol),
      interval: String(r.interval || '15m'),
      kind: String(r.kind) as HookKind,
      priority: String(r.priority) as HookPriority,
      onBarClose: Boolean(r.on_bar_close),
      once: Boolean(r.once),
      cooldownSec: Number(r.cooldown_sec ?? 60),
      expiresAt: r.expires_at != null ? Number(r.expires_at) : null,
      prompt: String(r.prompt || ''),
      spec: JSON.parse(String(r.spec || '{}')),
      status: String(r.status) as QuantHookRecord['status'],
      pinnedKey: String(r.pinned_key || ''),
      lastBarTime: Number(r.last_bar_time ?? 0),
      lastQuotePrice: r.last_quote_price != null ? Number(r.last_quote_price) : null,
      lastTriggeredAt: Number(r.last_triggered_at ?? 0),
      triggerCount: Number(r.trigger_count ?? 0),
      lastEvalDetail: String(r.last_eval_detail || ''),
      ...(episodeState ? { episodeState } : {}),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }
  }

  private syncEpisodeCache(h: QuantHookRecord) {
    const sym = h.symbol.trim().toUpperCase()
    const hasEpisode = Boolean(h.status === 'active' && h.spec && typeof h.spec === 'object' && h.spec.episode)
    if (hasEpisode) {
      let byId = this.episodeHooksBySymbol.get(sym)
      if (!byId) {
        byId = new Map()
        this.episodeHooksBySymbol.set(sym, byId)
      }
      byId.set(h.id, h)
    } else {
      const byId = this.episodeHooksBySymbol.get(sym)
      if (byId) {
        byId.delete(h.id)
        if (byId.size === 0) this.episodeHooksBySymbol.delete(sym)
      }
      this.episodeLastPersistedAt.delete(h.id)
    }
  }

  private saveHook(h: QuantHookRecord) {
    h.updatedAt = Date.now()
    const epJson = h.episodeState ? JSON.stringify(h.episodeState) : ''
    this.store.db
      .prepare(
        `INSERT OR REPLACE INTO quant_hooks (
          id, env, account_key, session_id, plan_id, symbol, interval, kind, priority,
          on_bar_close, once, cooldown_sec, expires_at, prompt, spec, episode_state, status, pinned_key,
          last_bar_time, last_quote_price, last_triggered_at, trigger_count, last_eval_detail,
          created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?
        )`,
      )
      .run(
        h.id,
        h.env,
        h.accountKey,
        h.sessionId,
        h.planId || '',
        h.symbol,
        h.interval,
        h.kind,
        h.priority,
        h.onBarClose ? 1 : 0,
        h.once ? 1 : 0,
        h.cooldownSec,
        h.expiresAt,
        h.prompt,
        JSON.stringify(h.spec),
        epJson,
        h.status,
        h.pinnedKey || '',
        h.lastBarTime,
        h.lastQuotePrice,
        h.lastTriggeredAt,
        h.triggerCount,
        h.lastEvalDetail,
        h.createdAt,
        h.updatedAt,
      )
    this.syncEpisodeCache(h)
    if (h.episodeState) this.episodeLastPersistedAt.set(h.id, h.updatedAt)
  }

  resolveCallerIdentity(sessionId?: string, callerAgent?: any): CallerIdentity {
    // Always prioritize trusted host `callerAgent` identity over caller-supplied string parameters!
    const agentSessionId = String(callerAgent?.session?.id ?? callerAgent?.id ?? '').trim()
    const paramSessionId = String(sessionId || '').trim()
    const rawSessionId = agentSessionId || paramSessionId
    let boundPlan = rawSessionId ? (this.plans?.getPlanByManagerSession?.(rawSessionId) ?? null) : null
    if (!boundPlan && paramSessionId && paramSessionId !== rawSessionId) {
      boundPlan = this.plans?.getPlanByManagerSession?.(paramSessionId) ?? null
    }
    if (!boundPlan) {
      const pendingPlanId = this.subagents.resolvePendingPlanId(rawSessionId, callerAgent)
      if (pendingPlanId) boundPlan = this.plans?.getPlan?.(pendingPlanId) ?? null
    }
    const fromTree = this.subagents.resolveRootSessionFromAgent(callerAgent)
    const planLeadSid =
      boundPlan && boundPlan.sessionId && boundPlan.sessionId !== rawSessionId ? boundPlan.sessionId : ''
    const rootSessionId =
      fromTree?.rootSessionId ||
      (boundPlan ? planLeadSid || this.resolveTargetSessionId(boundPlan.env, boundPlan.accountKey) : rawSessionId)
    return {
      rawSessionId,
      rootSessionId,
      isSubagent: Boolean(boundPlan || fromTree?.isSubagent),
      boundPlan,
    }
  }

  handlePlanTerminal(plan: TradePlanRecord): void {
    this.clearBootstrapTimersForPlan(plan.planId)
    this.subagents.onPlanReachedTerminal(plan)
  }

  private clearBootstrapTimersForPlan(planId: string): void {
    const pid = String(planId || '').trim()
    if (!pid) return
    for (const key of [`${pid}:open`, `${pid}:protected`, `${pid}:runner`]) {
      const t = this.bootstrapTimers.get(key)
      if (t) {
        clearTimeout(t)
        this.bootstrapTimers.delete(key)
      }
    }
  }

  /**
   * Pure AST check: detects whether an active `planId`-bound market/DSL hook can ONLY trigger
   * beyond the plan's hard `stopLossPrice` (or hard `takeProfitPrice` when explicitly set > 0).
   * Strictly excludes `kind === 'order'`, `any` (OR), `not`, `sequence`, `smc`, and non-price indicators (e.g. `rsi14 <= 30`).
   */
  isHookUnreachableBeyondProtection(hook: QuantHookRecord, plan: TradePlanRecord): string | null {
    if (!hook.planId || hook.planId !== plan.planId || hook.kind === 'order') return null
    if (plan.status !== 'PROTECTED') return null
    const openExposure = Number(plan.filledQty || 0) - Number(plan.closedQty || 0)
    if (!(openExposure > 1e-12)) return null

    const sl = Number(plan.stopLossPrice)
    const hasSl = Number.isFinite(sl) && sl > 0
    const tp = plan.takeProfitPrice != null ? Number(plan.takeProfitPrice) : NaN
    const hasTp = plan.takeProfitPrice != null && Number.isFinite(tp) && tp > 0
    if (!hasSl && !hasTp) return null

    let expr: HookExpr | null = null
    try {
      expr = this.specToExpr(hook.kind, hook.spec)
    } catch {
      return null
    }
    if (!expr || typeof expr !== 'object') return null

    const PURE_PRICE_FIELDS = new Set([
      'close',
      'open',
      'high',
      'low',
      'markPrice',
      'lastPrice',
      'bidPrice',
      'askPrice',
    ])

    const extractPurePriceLeaf = (node: any): { op: string; val: number } | null => {
      if (!node || typeof node !== 'object') return null
      if (
        node.any != null ||
        node.not != null ||
        node.all != null ||
        node.sequence != null ||
        node.smc != null
      ) {
        return null
      }
      const rawLeft = node.left ?? node.field
      if (typeof rawLeft === 'string') {
        if (!PURE_PRICE_FIELDS.has(rawLeft)) return null
      } else if (rawLeft && typeof rawLeft === 'object' && typeof rawLeft.field === 'string') {
        if (!PURE_PRICE_FIELDS.has(rawLeft.field)) return null
        if (
          (rawLeft.offset != null && rawLeft.offset !== 0) ||
          (rawLeft.mul != null && rawLeft.mul !== 1) ||
          (rawLeft.add != null && rawLeft.add !== 0)
        ) {
          return null
        }
      } else {
        return null
      }
      const op = String(node.op || '').trim()
      const rawRight = node.right ?? node.value
      if (typeof rawRight !== 'number' || !Number.isFinite(rawRight) || rawRight <= 0) return null
      return { op, val: rawRight }
    }

    const checkLeafUnreachable = (leaf: { op: string; val: number }): string | null => {
      const isDownOp = leaf.op === 'lt' || leaf.op === 'lte' || leaf.op === 'cross_below'
      const isUpOp = leaf.op === 'gt' || leaf.op === 'gte' || leaf.op === 'cross_above'
      if (plan.side === 'LONG') {
        if (hasSl && isDownOp && leaf.val <= sl) return 'expired:unreachable_beyond_stop_loss'
        if (hasTp && isUpOp && leaf.val >= tp) return 'expired:unreachable_beyond_take_profit'
      } else if (plan.side === 'SHORT') {
        if (hasSl && isUpOp && leaf.val >= sl) return 'expired:unreachable_beyond_stop_loss'
        if (hasTp && isDownOp && leaf.val <= tp) return 'expired:unreachable_beyond_take_profit'
      }
      return null
    }

    const e = expr as any
    if (e.any != null || e.not != null || e.sequence != null || e.smc != null) return null
    if (Array.isArray(e.all)) {
      for (const child of e.all) {
        const leaf = extractPurePriceLeaf(child)
        if (leaf) {
          const reason = checkLeafUnreachable(leaf)
          if (reason) return reason
        }
      }
      return null
    }
    const singleLeaf = extractPurePriceLeaf(e)
    return singleLeaf ? checkLeafUnreachable(singleLeaf) : null
  }

  scheduleRunnerHookHealthCheck(planId: string, delayMs = 16_000): void {
    const pid = String(planId || '').trim()
    if (!pid || this.stopped) return
    const key = `${pid}:runner`
    const existing = this.bootstrapTimers.get(key)
    if (existing) clearTimeout(existing)
    const waitMs = Math.max(50, delayMs)
    const timer = setTimeout(() => {
      this.bootstrapTimers.delete(key)
      this.pruneUnreachablePlanHooksAndBootstrapRunner(pid, Date.now())
    }, waitMs)
    timer.unref?.()
    this.bootstrapTimers.set(key, timer)
  }

  /**
   * Prunes unreachable dead hooks beyond `stopLossPrice` / `takeProfitPrice` for an open `PROTECTED` plan,
   * and wakes the 1:1 Plan Subagent AT MOST ONCE per `(planId, stopLossPrice)` watermark when zero active
   * bound hooks remain after a >=15s grace window.
   */
  pruneUnreachablePlanHooksAndBootstrapRunner(planId: string, now = Date.now()): boolean {
    const pid = String(planId || '').trim()
    if (!pid || this.stopped) return false
    const plan = this.plans?.getPlan?.(pid)
    if (!plan || plan.status !== 'PROTECTED') {
      if (!plan || ['CLOSED', 'CANCELED', 'REJECTED'].includes(plan.status)) {
        this.clearBootstrapTimersForPlan(pid)
      }
      return false
    }
    const openExposure = Number(plan.filledQty || 0) - Number(plan.closedQty || 0)
    if (!(openExposure > 1e-12)) return false

    const allEnvActive = this.listHooks({
      env: plan.env,
      accountKey: plan.accountKey,
      status: 'active',
    })
    const boundHooks = allEnvActive.filter(
      (h) => h.planId === pid || (h.kind === 'order' && String(h.spec?.planId || '').trim() === pid),
    )

    let prunedCount = 0
    for (const h of boundHooks) {
      const deadReason = this.isHookUnreachableBeyondProtection(h, plan)
      if (!deadReason) continue
      h.status = 'expired'
      h.lastEvalDetail = deadReason
      h.updatedAt = now
      this.ensurePinForHook(h)
      this.saveHook(h)
      prunedCount++
    }

    const remainingBound = boundHooks.filter((h) => h.status === 'active')
    if (remainingBound.length > 0) return false

    if (this.risk.config.mode === 'manual' || this.risk.config.paused) return false
    if (!this.hostCtx?.get?.('subagents')?.startActivation) return false
    const curCtx = this.currentEnvContext()
    if (plan.env !== curCtx.env || plan.accountKey !== curCtx.accountKey) return false
    if (!(Number(plan.stopLossPrice) > 0) || plan.marketSnapshot?.protectionPending) return false

    // >=15s grace window after plan creation / add fill / protection move to avoid colliding with in-progress turns
    const lastMutAt = Math.max(plan.createdAt || 0, plan.lastProtectedAt || 0, plan.lastExposureAddAt || 0)
    if (now - lastMutAt < 15_000) {
      if (prunedCount > 0) {
        this.scheduleRunnerHookHealthCheck(pid, Math.max(1000, 15_500 - (now - lastMutAt)))
      }
      return false
    }

    if (
      this.subagents.isPlanSubagentRunning(pid) ||
      this.isSessionBusy(plan.sessionId) ||
      this.hasPendingOutboxForPlan(pid)
    ) {
      return false
    }

    // Strict persisted idempotency watermark lock: at most ONE auto-wakeup per (planId, stopLossPrice)
    const slWatermarkKey = `runnerBootstrapSl:${pid}`
    const slToken = String(plan.stopLossPrice)
    if (this.store.get<string>(slWatermarkKey, '') === slToken) return false

    const planRootSid = String(plan.sessionId || '').trim() || this.resolveTargetSessionId(plan.env, plan.accountKey)
    if (!planRootSid && !plan.managerSessionId) return false

    this.store.set(slWatermarkKey, slToken)
    const remQtyStr = Number(openExposure.toFixed(8))
    this.enqueueWakeup({
      env: plan.env,
      accountKey: plan.accountKey,
      sessionId: planRootSid,
      planId: pid,
      priority: 'TRADE',
      summary: `[尾仓盯盘补哨] ${plan.symbol} ${plan.side} 止损已位于 ${plan.stopLossPrice} 且当前无有效在途 TRADE 哨兵，请核验余仓 ${remQtyStr} 并按当前生效管单规范补齐在途跟进/证伪 TRADE Hook`,
      detail: {
        event: 'PLAN_RUNNER_HOOK_BOOTSTRAP',
        planId: pid,
        symbol: plan.symbol,
        side: plan.side,
        status: plan.status,
        openQty: remQtyStr,
        avgEntryPrice: plan.avgEntryPrice,
        stopLossPrice: plan.stopLossPrice,
        takeProfitPrice: plan.takeProfitPrice,
        prunedDeadHooks: prunedCount,
      },
    })
    return true
  }

  /**
   * Ensures an active plan never goes unmonitored if Lead omitted `planId` hooks on `open`
   * or after an asynchronous resting order transitions into `PROTECTED` holding state.
   * Waits for `delayMs` (and defers while Lead is still finishing its active turn) before checking.
   */
  scheduleSubagentBootstrapCheck(planId: string, phase: 'open' | 'protected', delayMs = this.bootstrapGraceMs): void {
    const pid = String(planId || '').trim()
    if (!pid || this.stopped) return
    const key = `${pid}:${phase}`
    const existing = this.bootstrapTimers.get(key)
    if (existing) clearTimeout(existing)
    const waitMs = Math.max(20, delayMs)
    const timer = setTimeout(() => {
      this.bootstrapTimers.delete(key)
      this.runSubagentBootstrapCheck(pid, phase)
    }, waitMs)
    timer.unref?.()
    this.bootstrapTimers.set(key, timer)
  }

  runSubagentBootstrapCheck(planId: string, phase: 'open' | 'protected'): boolean {
    const pid = String(planId || '').trim()
    if (!pid || this.stopped) return false
    if (this.risk.config.mode === 'manual' || this.risk.config.paused) return false
    // Only dispatch subagent-exclusive bootstrap when host `subagents` service is mounted (never wake Lead as fallback!)
    if (!this.hostCtx?.get?.('subagents')?.startActivation) return false
    const plan = this.plans?.getPlan?.(pid)
    if (!plan || ['CLOSED', 'CANCELED', 'REJECTED', 'EMERGENCY_CLOSING'].includes(plan.status)) {
      this.clearBootstrapTimersForPlan(pid)
      return false
    }
    const curCtx = this.currentEnvContext()
    if (plan.env !== curCtx.env || plan.accountKey !== curCtx.accountKey) return false

    // If Lead or the Plan Subagent itself is currently mid-turn (e.g. reading SKILL.md / market data before calling `hook_manage`),
    // defer the check briefly so we never race against in-flight hook creation or double-steer an active first turn!
    const anchorTs = phase === 'protected' ? Math.max(plan.lastProtectedAt || 0, plan.createdAt) : plan.createdAt
    if (
      (this.isSessionBusy(plan.sessionId) || this.subagents.isPlanSubagentRunning(pid)) &&
      Date.now() - anchorTs < 60_000
    ) {
      this.scheduleSubagentBootstrapCheck(pid, phase, 3000)
      return false
    }

    if (this.hasPendingOutboxForPlan(pid)) return false

    const activePlanHooks = this.listHooks({
      env: plan.env,
      accountKey: plan.accountKey,
      status: 'active',
      planId: pid,
    })

    if (phase === 'open') {
      if (activePlanHooks.length > 0 || plan.managerSessionId) return false
      this.enqueueWakeup({
        env: plan.env,
        accountKey: plan.accountKey,
        sessionId: plan.sessionId,
        planId: pid,
        priority: 'TRADE',
        summary: `[在途盯盘自检] ${plan.symbol} ${plan.side} 计划已建立但尚无绑定管单哨兵，请立即核验挂单并布设在途 TRADE 监控`,
        detail: {
          event: 'PLAN_SUBAGENT_BOOTSTRAP',
          phase: 'open',
          planId: pid,
          symbol: plan.symbol,
          side: plan.side,
          status: plan.status,
          targetQty: plan.targetQty,
          filledQty: plan.filledQty,
          stopLossPrice: plan.stopLossPrice,
          takeProfitPrice: plan.takeProfitPrice,
        },
      })
      return true
    }

    // phase === 'protected': resting order asynchronously filled -> verify holding-phase `planId` TRADE hooks exist!
    // Anchor against immutable `firstFillAt` (falling back to `lastProtectedAt` only for legacy rows without tcaMetrics)
    // so subsequent ladder slice fills or V12 second-leg `add` fills refreshing `lastProtectedAt` NEVER falsely re-fire bootstrap!
    const holdingPhaseAnchorAt = plan.tcaMetrics?.firstFillAt || plan.lastProtectedAt
    const hasFreshHoldingHook = activePlanHooks.some(
      (h) => !holdingPhaseAnchorAt || h.createdAt >= holdingPhaseAnchorAt - 2000,
    )
    if (hasFreshHoldingHook) return false

    this.enqueueWakeup({
      env: plan.env,
      accountKey: plan.accountKey,
      sessionId: plan.sessionId,
      planId: pid,
      priority: 'TRADE',
      summary: `[持仓盯盘就位] ${plan.symbol} ${plan.side} 已成交受保 (${plan.filledQty} @ ${plan.avgEntryPrice}) 且当前无在途管单哨兵，请核验保护单并布设持仓 15m/1h 检查点与证伪 TRADE Hook`,
      detail: {
        event: 'PLAN_SUBAGENT_BOOTSTRAP',
        phase: 'protected',
        planId: pid,
        symbol: plan.symbol,
        side: plan.side,
        status: plan.status,
        filledQty: plan.filledQty,
        avgEntryPrice: plan.avgEntryPrice,
        stopLossPrice: plan.stopLossPrice,
        takeProfitPrice: plan.takeProfitPrice,
      },
    })
    return true
  }

  expireHooksForPlan(planId: string, reason = 'plan_terminal'): number {
    const pid = String(planId || '').trim()
    if (!pid) return 0
    let rows: any[] = []
    try {
      rows = this.store.db
        .prepare(`SELECT * FROM quant_hooks WHERE status IN ('active', 'paused') AND (plan_id=? OR kind='order')`)
        .all(pid) as any[]
    } catch {
      return 0
    }
    let expiredCount = 0
    for (const r of rows) {
      const h = this.rowToHook(r)
      const matchesPlan = h.planId === pid || (h.kind === 'order' && String(h.spec?.planId || '') === pid)
      if (!matchesPlan) continue
      h.status = 'expired'
      h.lastEvalDetail = reason
      this.ensurePinForHook(h)
      this.saveHook(h)
      expiredCount++
    }
    return expiredCount
  }

  hasPendingOutboxForPlan(planId: string, excludeOutboxId?: string): boolean {
    const pid = String(planId || '').trim()
    if (!pid) return false
    try {
      const row = excludeOutboxId
        ? this.store.db
            .prepare(
              `SELECT 1 AS x FROM hook_outbox WHERE plan_id=? AND status IN ('pending', 'delivering') AND id != ? LIMIT 1`,
            )
            .get(pid, excludeOutboxId)
        : this.store.db
            .prepare(`SELECT 1 AS x FROM hook_outbox WHERE plan_id=? AND status IN ('pending', 'delivering') LIMIT 1`)
            .get(pid)
      return Boolean((row as any)?.x)
    } catch {
      return false
    }
  }

  private needsKlinePin(kind: HookKind): boolean {
    return kind === 'indicator' || kind === 'dsl'
  }

  private ensurePinForHook(h: QuantHookRecord) {
    if (h.status === 'active' && this.needsKlinePin(h.kind)) {
      if (!this.activePins.has(h.id)) {
        try {
          const key = this.feeds.pinDetail('um', h.symbol, h.interval, false)
          this.activePins.set(h.id, key)
          h.pinnedKey = key
        } catch {}
      }
    } else {
      const existing = this.activePins.get(h.id)
      if (existing) {
        this.feeds.unpinDetail(existing)
        this.activePins.delete(h.id)
      }
    }
  }

  private restorePins() {
    const active = this.listHooks({ status: 'active' })
    for (const h of active) {
      this.ensurePinForHook(h)
      this.syncEpisodeCache(h)
    }
  }

  /**
   * Event-time sub-second episode observer driven directly by Binance WS ticks (`@aggTrade`, `@bookTicker`, `!markPrice`).
   * Strictly records ordered evidence (`episodeState`) in memory and persists milestone transitions to SQLite; NEVER places orders.
   */
  onRealtimeTick(ev: {
    market?: string
    symbol: string
    markPrice?: number
    lastPrice?: number
    bidPrice?: number
    askPrice?: number
    ts: number
  }): void {
    if (this.stopped || this.risk.config.mode === 'manual') return
    const sym = String(ev.symbol || '').trim().toUpperCase()
    if (!sym) return
    const byId = this.episodeHooksBySymbol.get(sym)
    if (!byId || byId.size === 0) return

    const { env, accountKey } = this.currentEnvContext()
    const ts = Number.isFinite(ev.ts) && ev.ts > 0 ? ev.ts : Date.now()
    const microSnap = this.feeds.micro?.snapshot?.('um', sym, ts)

    let lastPrice: number | null = null
    let lastPriceSource: HookEvalInput['quote']['lastPriceSource'] = 'mark_fallback'
    let lastTradeTs: number | undefined
    if (microSnap?.tradeStreamLive && microSnap.lastTradePrice != null && microSnap.lastTradePrice > 0) {
      lastPrice = microSnap.lastTradePrice
      lastPriceSource = 'agg_trade'
      lastTradeTs = microSnap.lastTradeTs
    } else {
      const feedItem = this.feeds.item?.('um', sym)
      const feedTs = Number(feedItem?.ts ?? 0)
      const feedPx = Number(feedItem?.price ?? 0)
      if (feedPx > 0 && feedTs > 0 && Math.abs(ts - feedTs) < 15_000) {
        lastPrice = feedPx
        lastPriceSource = 'ticker'
        lastTradeTs = feedTs
      }
    }

    const markItem = this.feeds.currentMark?.(sym)
    const markPrice =
      ev.markPrice != null && Number.isFinite(ev.markPrice) && ev.markPrice > 0
        ? ev.markPrice
        : Number(markItem?.markPrice ?? 0) > 0
          ? Number(markItem!.markPrice)
          : null

    for (const h of byId.values()) {
      if (h.status !== 'active' || h.env !== env || h.accountKey !== accountKey) continue
      if (h.expiresAt && ts >= h.expiresAt) continue
      const epSpec = h.spec?.episode as HookEpisodeSpec | undefined
      if (!epSpec) continue
      try {
        const prev = h.episodeState ?? null
        const next = advanceHookEpisode(epSpec, prev, {
          ts,
          lastPrice,
          markPrice,
          lastPriceSource,
          lastTradeTs,
          micro: microSnap,
        })
        h.episodeState = next
        if (next.enteredZoneAt != null && !next.currentlyReclaimed) {
          const trackLast = h.kind === 'price' ? Boolean(h.spec?.useLastPrice) : next.priceSource === 'last'
          const subSecPrev = trackLast ? lastPrice : markPrice
          if (subSecPrev != null && subSecPrev > 0) {
            h.lastQuotePrice = subSecPrev
          }
        }
        const milestoneChanged =
          !prev ||
          prev.verdict !== next.verdict ||
          prev.enteredZoneAt !== next.enteredZoneAt ||
          prev.inZoneAbsorptionConfirmed !== next.inZoneAbsorptionConfirmed ||
          prev.reclaimedAt !== next.reclaimedAt ||
          prev.canceledAt !== next.canceledAt ||
          prev.streamBrokenDuringEpisode !== next.streamBrokenDuringEpisode ||
          prev.sameTickOrderAmbiguous !== next.sameTickOrderAmbiguous ||
          prev.postReclaimAbsorptionSeenAt !== next.postReclaimAbsorptionSeenAt ||
          prev.exceededWorstAfterReclaimAt !== next.exceededWorstAfterReclaimAt ||
          prev.cycleCount !== next.cycleCount
        const lastSaved = this.episodeLastPersistedAt.get(h.id) ?? 0
        const heartbeatDue = next.enteredZoneAt != null && ts - lastSaved >= 5_000
        if (milestoneChanged || heartbeatDue) {
          this.store.db
            .prepare(
              `UPDATE quant_hooks SET episode_state=?, last_quote_price=?, updated_at=? WHERE id=? AND status='active'`,
            )
            .run(JSON.stringify(next), h.lastQuotePrice, ts, h.id)
          this.episodeLastPersistedAt.set(h.id, ts)
        }
      } catch {}
    }
  }

  private currentEnvContext(): { env: 'paper' | 'live'; accountKey: string } {
    const cfg = this.risk.config
    if (cfg.mode === 'live') {
      return { env: 'live', accountKey: 'live:uid:' + (cfg.boundLiveUid || 'unbound') }
    }
    return { env: 'paper', accountKey: 'paper:default' }
  }

  private specToExpr(kind: HookKind, spec: Dict): HookExpr | null {
    if (kind === 'order') return null
    if (kind === 'price') {
      const rule = String(spec.rule || 'above')
      const field = spec.useLastPrice ? 'lastPrice' : 'markPrice'
      if (rule === 'enter_zone' || rule === 'between') {
        const min = Number(spec.min ?? spec.low)
        const max = Number(spec.max ?? spec.high)
        return validateHookExpr({ field, op: 'between', value: [min, max] })
      }
      if (rule === 'leave_zone') {
        const min = Number(spec.min ?? spec.low)
        const max = Number(spec.max ?? spec.high)
        return validateHookExpr({ not: { field, op: 'between', value: [min, max] } })
      }
      const threshold = Number(spec.threshold ?? spec.price ?? spec.value)
      const op =
        rule === 'cross_above'
          ? 'cross_above'
          : rule === 'cross_below'
            ? 'cross_below'
            : rule === 'below' || rule === 'lte'
              ? 'lte'
              : 'gte'
      return validateHookExpr({ field, op, value: threshold })
    }
    if (kind === 'indicator' || kind === 'dsl') {
      if (Array.isArray(spec)) return validateHookExpr(spec)
      const { episode: _episode, ...rest } = spec
      const expr = rest.expr ?? rest.condition ?? rest
      return validateHookExpr(expr)
    }
    return null
  }

  private async buildEvalInput(
    env: 'paper' | 'live',
    accountKey: string,
    symbol: string,
    interval: string,
    prevQuotePrice?: number | null,
    exprForHigher?: HookExpr | null,
    evalNow = Date.now(),
    onClose = false,
  ): Promise<{
    evalInput: HookEvalInput
    latestClosedBarTime: number
    latestClosedBarEnd: number
    microSnap: MicrostructureSnapshot | undefined
    microAtTrigger: MicroAtTriggerSummary | null
  }> {
    const sym = symbol.trim().toUpperCase()
    const needs = exprForHigher ? hookQuoteNeeds(exprForHigher) : { book: true, bars: true, price: true }
    let microSnap = this.feeds.micro?.snapshot?.('um', sym, evalNow)
    const hasLiveMicroBbo = (snap?: MicrostructureSnapshot) =>
      Boolean(
        snap?.live &&
          snap.bidPrice != null &&
          snap.bidPrice > 0 &&
          snap.askPrice != null &&
          snap.askPrice >= snap.bidPrice,
      )
    let quote: HookEvalInput['quote'] = {
      lastPrice: 0,
      markPrice: 0,
      bidPrice: 0,
      askPrice: 0,
      bookSource: 'mark_fallback',
      lastPriceSource: 'mark_fallback',
      change24h: 0,
      fundingRate: undefined,
      oi: undefined,
    }
    try {
      if (env === 'paper') {
        const port = this.resolvePort('paper')
        const q = await port.getMarketQuote(sym)
        microSnap = this.feeds.micro?.snapshot?.('um', sym, evalNow) ?? microSnap
        const feedItem = this.feeds.item('um', sym)
        const markItem = this.feeds.currentMark(sym)
        const rawFunding =
          q.fundingRate ?? (markItem?.lastFundingRate != null ? Number(markItem.lastFundingRate) : undefined)
        const useMicroBbo =
          hasLiveMicroBbo(microSnap) &&
          (!(q.bidPrice > 0 && q.askPrice >= q.bidPrice) ||
            (q.bidPrice === q.markPrice && q.askPrice === q.markPrice))
        const bidPrice = useMicroBbo ? microSnap!.bidPrice! : q.bidPrice
        const askPrice = useMicroBbo ? microSnap!.askPrice! : q.askPrice
        const bookSource: HookEvalInput['quote']['bookSource'] = useMicroBbo
          ? 'live_bbo'
          : bidPrice > 0 && askPrice >= bidPrice && (bidPrice !== q.markPrice || askPrice !== q.markPrice)
            ? hasLiveMicroBbo(microSnap) && microSnap!.bidPrice === bidPrice && microSnap!.askPrice === askPrice
              ? 'live_bbo'
              : 'rest_bbo'
            : 'mark_fallback'
        const hasAggLast = Boolean(
          microSnap?.tradeStreamLive && microSnap.lastTradePrice != null && microSnap.lastTradePrice > 0,
        )
        const lastPriceSource: HookEvalInput['quote']['lastPriceSource'] =
          q.lastPrice > 0
            ? hasAggLast && microSnap!.lastTradePrice === q.lastPrice
              ? 'agg_trade'
              : 'paper_quote'
            : hasAggLast
              ? 'agg_trade'
              : 'mark_fallback'
        const resolvedLast = q.lastPrice > 0 ? q.lastPrice : hasAggLast ? microSnap!.lastTradePrice! : q.markPrice
        quote = {
          lastPrice: resolvedLast,
          markPrice: q.markPrice,
          bidPrice,
          askPrice,
          bookSource,
          lastPriceSource,
          ...(hasAggLast
            ? { lastTradeTs: microSnap!.lastTradeTs }
            : q.quoteTs && q.quoteTs > 0
              ? { lastTradeTs: q.quoteTs }
              : {}),
          ...(markItem?.time ? { markTs: Number(markItem.time) } : q.quoteTs ? { markTs: q.quoteTs } : {}),
          change24h: Number(feedItem?.change ?? 0),
          fundingRate: rawFunding != null && Number.isFinite(rawFunding) ? Number(rawFunding) : undefined,
          oi: q.oi ?? (feedItem?.oi != null ? Number(feedItem.oi) : undefined),
        }
      } else {
        // Live Hook evaluation uses zero-MCP direct public market streams so active monitoring never burns MCP rate-limit weight.
        await this.feeds.start('um').catch(() => {})
        microSnap = this.feeds.micro?.snapshot?.('um', sym, evalNow) ?? microSnap
        const feedItem = this.feeds.item('um', sym)
        const markItem = this.feeds.currentMark(sym)
        const liveBboOk = hasLiveMicroBbo(microSnap)
        const tapeBook = !liveBboOk ? this.feeds.peekTapeBook?.('um', sym) : undefined
        const tapeBboOk = Boolean(
          tapeBook && Number(tapeBook.bidPrice) > 0 && Number(tapeBook.askPrice) >= Number(tapeBook.bidPrice),
        )
        const needRestBook =
          !liveBboOk && !tapeBboOk && (needs.book || (needs.price && !(markItem?.markPrice || feedItem?.price)))
        const restBook = needRestBook
          ? await this.feeds
              .get(
                'https://fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=' + encodeURIComponent(sym),
                1500,
                true,
              )
              .catch(() => null)
          : null
        const restBboOk = Boolean(
          restBook && Number(restBook.bidPrice) > 0 && Number(restBook.askPrice) >= Number(restBook.bidPrice),
        )
        const fallbackBid = liveBboOk
          ? microSnap!.bidPrice!
          : tapeBboOk
            ? Number(tapeBook!.bidPrice)
            : restBboOk
              ? Number(restBook!.bidPrice)
              : 0
        const markPrice = Number(markItem?.markPrice ?? microSnap?.lastTradePrice ?? feedItem?.price ?? fallbackBid ?? 0)
        const hasAggLast = Boolean(
          microSnap?.tradeStreamLive && microSnap.lastTradePrice != null && microSnap.lastTradePrice > 0,
        )
        const tickerPx = Number(feedItem?.price ?? 0)
        const tickerTs = Number(feedItem?.ts ?? 0)
        let lastPrice = markPrice
        let lastPriceSource: HookEvalInput['quote']['lastPriceSource'] = 'mark_fallback'
        let lastTradeTs: number | undefined
        if (hasAggLast && (microSnap!.lastTradeTs >= tickerTs || !(tickerPx > 0))) {
          lastPrice = microSnap!.lastTradePrice!
          lastPriceSource = 'agg_trade'
          lastTradeTs = microSnap!.lastTradeTs
        } else if (tickerPx > 0) {
          lastPrice = tickerPx
          lastPriceSource = 'ticker'
          lastTradeTs = tickerTs > 0 ? tickerTs : microSnap?.lastTradeTs || undefined
        }
        const bidPrice = liveBboOk
          ? microSnap!.bidPrice!
          : tapeBboOk
            ? Number(tapeBook!.bidPrice)
            : restBboOk
              ? Number(restBook!.bidPrice)
              : markPrice
        const askPrice = liveBboOk
          ? microSnap!.askPrice!
          : tapeBboOk
            ? Number(tapeBook!.askPrice)
            : restBboOk
              ? Number(restBook!.askPrice)
              : markPrice
        const bookSource: HookEvalInput['quote']['bookSource'] =
          liveBboOk || tapeBboOk ? 'live_bbo' : restBboOk ? 'rest_bbo' : 'mark_fallback'
        const rawFunding = markItem?.lastFundingRate != null ? Number(markItem.lastFundingRate) : undefined
        quote = {
          lastPrice,
          markPrice,
          bidPrice,
          askPrice,
          bookSource,
          lastPriceSource,
          ...(lastTradeTs ? { lastTradeTs } : {}),
          ...(markItem?.time ? { markTs: Number(markItem.time) } : {}),
          change24h: Number(feedItem?.change ?? 0),
          fundingRate: rawFunding != null && Number.isFinite(rawFunding) ? rawFunding : undefined,
          oi: feedItem?.oi != null ? Number(feedItem.oi) : undefined,
        }
      }
    } catch {
      const t = this.feeds.item('um', sym)
      const m = this.feeds.currentMark(sym)
      const px = Number(m?.markPrice ?? t?.price ?? 0)
      const rawFunding = m?.lastFundingRate != null ? Number(m.lastFundingRate) : undefined
      quote = {
        lastPrice: Number(t?.price ?? px),
        markPrice: px,
        bidPrice: px,
        askPrice: px,
        bookSource: 'mark_fallback',
        lastPriceSource: Number(t?.price ?? 0) > 0 ? 'ticker' : 'mark_fallback',
        change24h: Number(t?.change ?? 0),
        fundingRate: rawFunding != null && Number.isFinite(rawFunding) ? rawFunding : undefined,
        oi: t?.oi != null ? Number(t.oi) : undefined,
      }
    }
    if (microSnap && microSnap.live) {
      quote.microprice = microSnap.depthMicroprice ?? microSnap.microprice
      quote.microSkewBps = microSnap.microSkewBps
      quote.ofiNorm1m = microSnap.ofiNorm1m
      quote.ofiNorm5m = microSnap.ofiNorm5m
      quote.vwap1h = microSnap.vwap1h
      quote.vwap1hDistBps = microSnap.vwap1hDistBps
      if (microSnap.tradeStreamLive) {
        quote.takerBuyRatio1m = microSnap.takerBuyRatio1m
        quote.takerBuyRatio5m = microSnap.takerBuyRatio5m
        quote.vpin = microSnap.vpin
        quote.drawdownFromHighBps15m = microSnap.drawdownFromHighBps15m
        quote.bounceFromLowBps15m = microSnap.bounceFromLowBps15m
      }
    }

    let closedBars: HookEvalInput['closedBars'] = []
    let higherBars: HookEvalInput['higherBars'] = undefined
    let metrics: Metric[] | undefined = undefined
    let funding: Funding[] | undefined = undefined
    try {
      const chart =
        needs.bars || onClose
          ? await this.feeds.chart({ market: 'um', symbol, interval, stream: true })
          : { bars: [] }
      const now = evalNow
      closedBars = (chart.bars || []).filter((b) => b.end < now && !b.forming)
      const higherIv = exprForHigher ? exprNeedsHigherBars(exprForHigher, interval) : null
      if (higherIv) {
        if (period(higherIv) === interval) {
          higherBars = closedBars
        } else {
          const hChart = await this.feeds
            .chart({ market: 'um', symbol, interval: period(higherIv), stream: false })
            .catch(() => null)
          if (hChart?.bars) {
            higherBars = hChart.bars.filter((b) => b.end < now && !b.forming)
          }
        }
      }
      // Aligned A1 & R6-16: On-demand cached 5m derivatives metrics (OI + long/short ratio) & settled fundingRate series
      // fetched selectively by actual expression dependencies and merged over timestamp UNION so an OI outage never drops ratio!
      if (exprForHigher && exprNeedsCapitalData(exprForHigher)) {
        const capDeps = analyzeCapitalDeps(exprForHigher)
        const encSym = encodeURIComponent(symbol)
        const lastEnd = closedBars.at(-1)?.end ?? 0
        const derivTtl = lastEnd > 0 && now - lastEnd < 90_000 ? 10_000 : 60_000
        const fundingTtl = lastEnd > 0 && now - lastEnd < 90_000 ? 15_000 : 300_000
        const needOiEndpoint = capDeps.needsOiChange || capDeps.needsOiValue
        const needRatioEndpoint = capDeps.needsRatio
        const [oiRaw, ratioRaw, fundingRaw] = await Promise.all([
          needOiEndpoint
            ? this.feeds
                .get(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${encSym}&period=5m&limit=60`, derivTtl, true)
                .catch(() => null)
            : Promise.resolve(null),
          needRatioEndpoint
            ? this.feeds
                .get(
                  `https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${encSym}&period=5m&limit=60`,
                  derivTtl,
                  true,
                )
                .catch(() => null)
            : Promise.resolve(null),
          capDeps.needsFunding
            ? this.feeds
                .get(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${encSym}&limit=10`, fundingTtl, true)
                .catch(() => null)
            : Promise.resolve(null),
        ])
        if (Array.isArray(oiRaw) || Array.isArray(ratioRaw)) {
          const byTs = new Map<number, Metric>()
          if (Array.isArray(oiRaw)) {
            for (const r of oiRaw) {
              const ts = Number(r?.timestamp)
              const oiVal = Number(r?.sumOpenInterest)
              if (Number.isFinite(ts) && Number.isFinite(oiVal) && oiVal >= 0) {
                const cur = byTs.get(ts) ?? { ts, oi: null, ratio: null }
                cur.oi = oiVal
                byTs.set(ts, cur)
              }
            }
          }
          if (Array.isArray(ratioRaw)) {
            for (const r of ratioRaw) {
              const ts = Number(r?.timestamp)
              const val = Number(r?.longShortRatio)
              if (Number.isFinite(ts) && Number.isFinite(val) && val > 0) {
                const cur = byTs.get(ts) ?? { ts, oi: null, ratio: null }
                cur.ratio = val
                byTs.set(ts, cur)
              }
            }
          }
          const joined = Array.from(byTs.values()).sort((a, b) => a.ts - b.ts)
          if (joined.length > 0) metrics = joined
        }
        if (Array.isArray(fundingRaw)) {
          const parsedFunding: Funding[] = []
          for (const r of fundingRaw) {
            const ts = Number(r?.fundingTime)
            const rate = Number(r?.fundingRate)
            if (Number.isFinite(ts) && Number.isFinite(rate)) {
              parsedFunding.push({
                ts,
                rate,
                ...(Number(r?.markPrice) > 0 ? { mark: Number(r.markPrice) } : {}),
              })
            }
          }
          parsedFunding.sort((a, b) => a.ts - b.ts)
          if (parsedFunding.length > 0) funding = parsedFunding
        }
      }
    } catch {}

    let position: HookEvalInput['position'] = null
    let unfilledAgeSec = 0
    try {
      const now = Date.now()
      const activePlans = this.plans.listPlans({ env, accountKey, symbol, activeOnly: true })
      for (const p of activePlans) {
        if (Number(p.filledQty) < Number(p.targetQty)) {
          const age = Math.max(0, (now - p.createdAt) / 1000)
          if (age > unfilledAgeSec) unfilledAgeSec = age
        }
      }
      const protectedPlan = activePlans.find((p) => Number(p.filledQty) > Number(p.closedQty))
      if (protectedPlan) {
        const netQty = Math.max(0, Number(protectedPlan.filledQty) - Number(protectedPlan.closedQty))
        const mark = quote.markPrice || protectedPlan.avgEntryPrice
        const upnl =
          protectedPlan.side === 'LONG'
            ? (mark - protectedPlan.avgEntryPrice) * netQty
            : (protectedPlan.avgEntryPrice - mark) * netQty
        const initRisk = Math.abs(protectedPlan.avgEntryPrice - protectedPlan.stopLossPrice) * netQty
        position = {
          side: protectedPlan.side,
          qty: netQty,
          entryPrice: protectedPlan.avgEntryPrice,
          unrealizedPnl: upnl,
          initialRiskUsdt: initRisk > 0 ? initRisk : undefined,
          mfeUsdt: Math.max(protectedPlan.mfeUsdt, upnl),
          maeUsdt: Math.min(protectedPlan.maeUsdt, upnl),
        }
      }
    } catch {}

    return {
      evalInput: {
        symbol,
        quote,
        closedBars,
        ...(higherBars ? { higherBars } : {}),
        ...(metrics ? { metrics } : {}),
        ...(funding ? { funding } : {}),
        prevQuotePrice: prevQuotePrice ?? undefined,
        unfilledAgeSec,
        position,
      },
      latestClosedBarTime: closedBars.at(-1)?.time ?? 0,
      latestClosedBarEnd: closedBars.at(-1)?.end ?? 0,
      microSnap,
      microAtTrigger: summarizeMicroAtTrigger(microSnap),
    }
  }

  setScheduleStoragePath(path: string | null | undefined): void {
    this.scheduleStoragePathOverride = path
    this.cachedScheduledResearchSids = { sig: '', sids: [] }
  }

  private readScheduledResearchSessions(): string[] {
    if (this.scheduleStoragePathOverride === null) return []
    const schedPath =
      typeof this.scheduleStoragePathOverride === 'string'
        ? this.scheduleStoragePathOverride
        : join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'storages', 'schedule.json')
    try {
      const st = statSync(schedPath)
      const sig = `${schedPath}:${st.mtimeMs}:${st.size}`
      if (this.cachedScheduledResearchSids.sig === sig) {
        return this.cachedScheduledResearchSids.sids
      }
      const parsed = JSON.parse(readFileSync(schedPath, 'utf8'))
      const tasks = parsed?.tables?.tasks
      const sids = new Set<string>()
      const nonTradingScheduleRe =
        /market-outlook|publish_outlook|align_flows|quant-intel|市场走势推演|市场推演官|全局战略研报|全景(?:情报|市场研究)|quant-review|独立复盘/i
      if (tasks && typeof tasks === 'object') {
        for (const task of Object.values(tasks) as any[]) {
          if (!task || typeof task !== 'object') continue
          if (String(task.status || '').trim().toLowerCase() === 'paused') continue
          const rec = task.record
          const text = `${String(rec?.title || '')}\n${String(rec?.prompt || '')}`
          if (!nonTradingScheduleRe.test(text)) continue
          const targetSid = String(task.target?.sessionId || '').trim()
          const lastDeliveredSid = String(task.lastDelivery?.targetSessionId || '').trim()
          if (targetSid) sids.add(targetSid)
          if (lastDeliveredSid) sids.add(lastDeliveredSid)
        }
      }
      const list = [...sids]
      this.cachedScheduledResearchSids = { sig, sids: list }
      return list
    } catch {
      return []
    }
  }

  private rememberResearchSession(sessionId?: string | null): void {
    const sid = String(sessionId || '').trim()
    if (!sid) return
    try {
      const existing = this.store.get<string[]>('researchOnlySessions', [])
      const list = Array.isArray(existing) ? existing.map((x) => String(x || '').trim()).filter(Boolean) : []
      if (!list.includes(sid)) {
        const next = [...list.slice(-49), sid]
        this.store.set('researchOnlySessions', next)
      }
    } catch {}
  }

  private collectResearchOnlySessions(): Set<string> {
    const out = new Set<string>()
    try {
      const candidates = new Set<string>()
      const researchRows = this.store.db
        .prepare(`SELECT DISTINCT session_id FROM quant_hooks WHERE priority='RESEARCH' AND session_id != ''`)
        .all() as { session_id?: string }[]
      for (const r of researchRows) {
        const sid = String(r.session_id || '').trim()
        if (sid) candidates.add(sid)
      }
      const remembered = this.store.get<string[]>('researchOnlySessions', [])
      if (Array.isArray(remembered)) {
        for (const s of remembered) {
          const sid = String(s || '').trim()
          if (sid) candidates.add(sid)
        }
      }
      for (const sid of this.readScheduledResearchSessions()) {
        if (sid) candidates.add(sid)
      }
      const titleRe = /市场走势推演|市场推演官|全局战略研报|全景(?:情报|市场研究)|独立复盘/i
      const agentsMap = this.hostCtx?.get?.('agents')
      if (agentsMap && typeof agentsMap.entries === 'function') {
        for (const [k, ag] of agentsMap.entries()) {
          const sid = String(ag?.session?.id ?? ag?.id ?? k ?? '').trim()
          const title = String(ag?.session?.title ?? ag?.title ?? '').trim()
          if (sid && title && titleRe.test(title)) candidates.add(sid)
        }
      }
      const sessionsMap = this.hostCtx?.get?.('sessions')
      if (sessionsMap && typeof sessionsMap.entries === 'function') {
        for (const [k, sess] of sessionsMap.entries()) {
          const sid = String(sess?.id ?? k ?? '').trim()
          const title = String(sess?.title ?? '').trim()
          if (sid && title && titleRe.test(title)) candidates.add(sid)
        }
      }
      if (candidates.size === 0) return out
      const nonResearchHooks = this.store.db
        .prepare(`SELECT DISTINCT session_id FROM quant_hooks WHERE priority != 'RESEARCH' AND session_id != ''`)
        .all() as { session_id?: string }[]
      const planRows = this.store.db
        .prepare(`SELECT DISTINCT session_id FROM quant_plans WHERE session_id != ''`)
        .all() as { session_id?: string }[]
      const ctx = this.currentEnvContext()
      const tradingSids = new Set<string>(
        [
          ...nonResearchHooks.map((r) => String(r.session_id || '').trim()),
          ...planRows.map((r) => String(r.session_id || '').trim()),
          this.store.get<string>(`lastActiveSession:${ctx.env}:${ctx.accountKey}`, '').trim(),
          this.store.get<string>('lastActiveSession:any', '').trim(),
        ].filter(Boolean),
      )
      for (const sid of candidates) {
        if (sid && !tradingSids.has(sid)) out.add(sid)
      }
    } catch {}
    return out
  }

  isResearchOnlySession(sessionId?: string | null): boolean {
    const sid = String(sessionId || '').trim()
    if (!sid) return false
    return this.collectResearchOnlySessions().has(sid)
  }

  private isTradingSession(sessionId?: string | null, env?: string, accountKey?: string): boolean {
    const sid = String(sessionId || '').trim()
    if (!sid) return false
    const ctx = env && accountKey ? { env, accountKey } : this.currentEnvContext()
    if (
      sid === this.store.get<string>(`lastActiveSession:${ctx.env}:${ctx.accountKey}`, '').trim() ||
      sid === this.store.get<string>('lastActiveSession:any', '').trim()
    ) {
      return true
    }
    try {
      const hasPlan = this.store.db
        .prepare(`SELECT 1 FROM quant_plans WHERE session_id=? LIMIT 1`)
        .get(sid)
      if (hasPlan) return true
      const hasTradeHook = this.store.db
        .prepare(`SELECT 1 FROM quant_hooks WHERE session_id=? AND priority != 'RESEARCH' LIMIT 1`)
        .get(sid)
      if (hasTradeHook) return true
    } catch {}
    return false
  }

  async manage(v: Dict, sessionFromAgent?: string, callerAgent?: any): Promise<any> {
    const action = String(v.action || 'list').trim()
    // Authenticate caller strictly from trusted host session/agent; NEVER let untrusted `v.sessionId` spoof identity!
    const trustedHostSession = String(sessionFromAgent ?? callerAgent?.session?.id ?? callerAgent?.id ?? '').trim()
    const isAgentCall = Boolean(trustedHostSession)
    const caller = this.resolveCallerIdentity(trustedHostSession || String(v.sessionId || '').trim(), callerAgent)
    const reqPriorityUpper = String(v.priority || '').trim().toUpperCase()
    const existingTargetHook = ['pause', 'resume', 'remove'].includes(action)
      ? this.getHook(String(v.id || ''))
      : null
    const callerTitle = String(callerAgent?.session?.title ?? callerAgent?.title ?? '').trim()
    const hasResearchTitleOrPrompt =
      isAgentCall &&
      !this.isTradingSession(caller.rootSessionId) &&
      (/市场走势推演|市场推演官|全局战略研报|全景(?:情报|市场研究)|独立复盘/i.test(callerTitle) ||
        (action === 'create' && /(?:market-outlook|publish_outlook|align_flows)/i.test(String(v.prompt || ''))))
    if (isAgentCall && reqPriorityUpper === 'RESEARCH' && caller.rootSessionId && !this.isTradingSession(caller.rootSessionId)) {
      this.rememberResearchSession(caller.rootSessionId)
    }
    const callerIsResearchOnly =
      isAgentCall && (this.isResearchOnlySession(caller.rootSessionId) || hasResearchTitleOrPrompt)
    const isResearchScopedAction =
      reqPriorityUpper === 'RESEARCH' || existingTargetHook?.priority === 'RESEARCH' || callerIsResearchOnly
    if (!['list', 'get', 'dry_run'].includes(action) && !isResearchScopedAction) {
      if (!caller.isSubagent && caller.rootSessionId) {
        this.noteActiveSession(caller.rootSessionId)
      } else if (caller.isSubagent && caller.rootSessionId && !this.store.get<string>('lastActiveSession:any', '')) {
        this.noteActiveSession(caller.rootSessionId)
      }
    }
    if (action === 'list') {
      const { env, accountKey } = v.allEnvs ? { env: undefined, accountKey: undefined } : this.currentEnvContext()
      return {
        currentMode: this.risk.config.mode,
        hooks: this.listHooks({
          env,
          accountKey,
          status: v.status ? String(v.status) : undefined,
          symbol: v.symbol ? String(v.symbol) : undefined,
          priority: v.priority ? String(v.priority) : undefined,
          planId: v.planId !== undefined ? String(v.planId) : undefined,
        }),
        outboxPending: this.listOutbox({ status: 'pending', limit: 20 }).length,
        sessionTokens: this.getSessionTokenSummary(),
      }
    }

    if (action === 'get') {
      const h = this.getHook(String(v.id || ''))
      check(h, '未找到指定 Hook')
      return h
    }

    if (action === 'dry_run') {
      const kind = String(v.kind || 'dsl') as HookKind
      check(['price', 'indicator', 'dsl'].includes(kind), 'dry_run 仅适用于 price / indicator / dsl 条件')
      const sym = String(v.symbol || 'BTCUSDT').trim().toUpperCase()
      const iv = period(v.interval || '15m')
      const rawSpec: Dict = Array.isArray(v.spec)
        ? { all: v.spec }
        : (v.spec && typeof v.spec === 'object' ? { ...(v.spec as Dict) } : { ...v })
      if (v.episode !== undefined && rawSpec.episode === undefined) {
        rawSpec.episode = v.episode
      }
      const normalizedEpisode = rawSpec.episode !== undefined ? validateEpisodeSpec(rawSpec.episode) : undefined
      if (normalizedEpisode) rawSpec.episode = normalizedEpisode
      const expr = this.specToExpr(kind, rawSpec)!
      const { env, accountKey } = this.currentEnvContext()
      const evalNow = Date.now()
      const { evalInput, latestClosedBarTime, microSnap, microAtTrigger } = await this.buildEvalInput(
        env,
        accountKey,
        sym,
        iv,
        null,
        expr,
        evalNow,
        kind === 'price' ? Boolean(v.onBarClose) : v.onBarClose !== false,
      )
      const res = evaluateHookExpr(expr, evalInput)
      const previewEpisode = normalizedEpisode
        ? advanceHookEpisode(normalizedEpisode, null, {
            ts: evalNow,
            lastPrice: evalInput.quote.lastPrice,
            markPrice: evalInput.quote.markPrice,
            lastPriceSource: evalInput.quote.lastPriceSource,
            lastTradeTs: evalInput.quote.lastTradeTs,
            isInitialSeed: true,
            micro: microSnap,
          })
        : undefined
      return {
        valid: true,
        symbol: sym,
        interval: iv,
        latestClosedBarTime,
        quote: evalInput.quote,
        ...(microAtTrigger ? { microAtTrigger } : {}),
        ...(previewEpisode ? { episodeEvidence: previewEpisode } : {}),
        matchedNow: res.hit,
        details: res.details,
      }
    }

    if (action === 'create') {
      const { env, accountKey } = this.currentEnvContext()
      if (callerIsResearchOnly && reqPriorityUpper !== 'RESEARCH') {
        throw Error('权限拦截：独立推演官会话创建 Hook 必须显式指定 priority="RESEARCH"（严禁误创建交易哨兵）')
      }
      const kind = String(v.kind || 'price') as HookKind
      check(['order', 'price', 'indicator', 'dsl'].includes(kind), 'kind 须为 order / price / indicator / dsl')
      if (reqPriorityUpper === 'RESEARCH') {
        check(kind !== 'order', 'RESEARCH 类型 Hook 仅供推演官监控全局行情分水岭，不支持 order 订单事件')
        check(
          !String(v.planId ?? '').trim() && !caller.boundPlan,
          '权限拦截：RESEARCH 类型 Hook 严禁绑定在途交易计划 planId',
        )
      }
      const sym = String(v.symbol || 'BTCUSDT').trim().toUpperCase()
      if (caller.boundPlan) {
        check(
          sym === caller.boundPlan.symbol,
          `权限拦截：专属管单子代理仅允许创建绑定合约 ${caller.boundPlan.symbol} 的 Hook（拒绝越权创建 ${sym}）`,
        )
      }
      const iv = period(v.interval || '15m')
      const sessionId =
        caller.isSubagent || caller.boundPlan
          ? caller.rootSessionId
          : String(v.sessionId || caller.rootSessionId || '').trim()
      const prompt = String(v.prompt || '').trim()
      check(prompt.length > 0, '创建唤醒 Hook 必须填写唤醒时的行动备忘 prompt')
      const spec: Dict = Array.isArray(v.spec)
        ? { all: v.spec }
        : (v.spec && typeof v.spec === 'object' ? { ...(v.spec as Dict) } : {})
      if (v.episode !== undefined && spec.episode === undefined) {
        spec.episode = v.episode
      }
      const normalizedEpisode = spec.episode !== undefined ? validateEpisodeSpec(spec.episode) : undefined
      if (normalizedEpisode) {
        check(kind !== 'order', 'order 类型 Hook 不支持绑定 episode 行情序列取证')
        spec.episode = normalizedEpisode
      }

      let dryRunResult: Dict = { valid: true }
      let initialBarTime = 0
      let initialQuotePx: number | null = null
      let initialEpisodeState: HookEpisodeState | null = null

      if (kind !== 'order') {
        const expr = this.specToExpr(kind, spec)!
        const createNow = Date.now()
        const { evalInput, latestClosedBarTime, microSnap, microAtTrigger } = await this.buildEvalInput(
          env,
          accountKey,
          sym,
          iv,
          null,
          expr,
          createNow,
          kind === 'price' ? Boolean(v.onBarClose) : v.onBarClose !== false,
        )
        const evaluated = evaluateHookExpr(expr, evalInput)
        if (normalizedEpisode) {
          initialEpisodeState = advanceHookEpisode(normalizedEpisode, null, {
            ts: createNow,
            lastPrice: evalInput.quote.lastPrice,
            markPrice: evalInput.quote.markPrice,
            lastPriceSource: evalInput.quote.lastPriceSource,
            lastTradeTs: evalInput.quote.lastTradeTs,
            isInitialSeed: true,
            micro: microSnap,
          })
        }
        dryRunResult = {
          matchedNow: evaluated.hit,
          details: evaluated.details,
          quote: evalInput.quote,
          ...(microAtTrigger ? { microAtTrigger } : {}),
          ...(initialEpisodeState ? { episodeEvidence: initialEpisodeState } : {}),
        }
        initialBarTime = v.onBarClose !== false && kind !== 'price' ? latestClosedBarTime : 0
        const useLastForPrev = kind === 'price' && Boolean(spec.useLastPrice)
        const seedPrevPx = useLastForPrev ? evalInput.quote.lastPrice : evalInput.quote.markPrice
        initialQuotePx = seedPrevPx > 0 ? seedPrevPx : null
      } else {
        check(
          spec.orderId || spec.clientOrderId || spec.planId || v.planId || sym,
          'order 类型 Hook 需指定 planId / orderId / clientOrderId 或 symbol',
        )
        if (spec.planId) {
          const plan = this.plans?.getPlan?.(String(spec.planId))
          check(plan && plan.env === env && plan.accountKey === accountKey, `未找到当前环境下的交易计划: ${String(spec.planId)}`)
          check(
            !['CLOSED', 'CANCELED', 'REJECTED'].includes(plan.status),
            `交易计划 ${plan.planId} 已处于终态 (${plan.status})，禁止再绑定在途订单 Hook；如需空仓监控请改用 SIGNAL Hook 并省略 planId`,
          )
          check(
            plan.symbol === sym,
            `Hook 合约 ${sym} 与交易计划 ${plan.planId} (${plan.symbol}) 不一致`,
          )
        }
      }

      const liveBoundPlan = caller.boundPlan ? (this.plans?.getPlan?.(caller.boundPlan.planId) ?? caller.boundPlan) : null
      const boundPlanIsTerminal = Boolean(
        liveBoundPlan && ['CLOSED', 'CANCELED', 'REJECTED'].includes(liveBoundPlan.status),
      )

      const priority: HookPriority =
        kind === 'order'
          ? 'TRADE'
          : ['CRITICAL', 'TRADE', 'SIGNAL', 'RESEARCH'].includes(String(v.priority || '').toUpperCase())
            ? (String(v.priority).toUpperCase() as HookPriority)
            : liveBoundPlan && !boundPlanIsTerminal
              ? 'TRADE'
              : 'SIGNAL'

      let resolvedPlanId = ''
      if (v.planId !== undefined) {
        const explicitPlanId = String(v.planId ?? '').trim()
        if (explicitPlanId) {
          const targetPlan = this.plans?.getPlan?.(explicitPlanId)
          check(
            targetPlan && targetPlan.env === env && targetPlan.accountKey === accountKey,
            `未找到当前环境下的交易计划: ${explicitPlanId}`,
          )
          check(
            !['CLOSED', 'CANCELED', 'REJECTED'].includes(targetPlan.status),
            `交易计划 ${explicitPlanId} 已处于终态 (${targetPlan.status})，禁止再绑定在途管单 Hook；如需空仓监控请省略 planId`,
          )
          check(
            targetPlan.symbol === sym,
            `Hook 合约 ${sym} 与交易计划 ${explicitPlanId} (${targetPlan.symbol}) 不一致`,
          )
          if (caller.boundPlan) {
            check(
              explicitPlanId === caller.boundPlan.planId,
              `权限拦截：专属管单子代理仅允许绑定本计划 ${caller.boundPlan.planId}（拒绝越权绑定 ${explicitPlanId}）`,
            )
          }
          resolvedPlanId = explicitPlanId
        }
      } else if (kind === 'order' && spec.planId) {
        const specPlanId = String(spec.planId).trim()
        if (caller.boundPlan) {
          check(
            specPlanId === caller.boundPlan.planId,
            `权限拦截：专属管单子代理仅允许监听本计划 ${caller.boundPlan.planId} 的订单`,
          )
        }
        resolvedPlanId = specPlanId
      } else if (liveBoundPlan) {
        resolvedPlanId = boundPlanIsTerminal ? '' : liveBoundPlan.planId
      } else if (priority === 'TRADE') {
        const activeOnSym = this.plans?.listPlans?.({ env, accountKey, symbol: sym, activeOnly: true }) ?? []
        if (activeOnSym.length === 1) {
          resolvedPlanId = activeOnSym[0].planId
        }
      }

      const expiresSec = v.expiresInSec != null ? Number(v.expiresInSec) : null
      if (expiresSec != null) check(Number.isFinite(expiresSec) && expiresSec >= 10, 'expiresInSec 至少 10 秒')

      const now = Date.now()
      const record: QuantHookRecord = {
        id: 'hk_' + randomUUID().replaceAll('-', '').slice(0, 14),
        env,
        accountKey,
        sessionId,
        planId: resolvedPlanId,
        symbol: sym,
        interval: iv,
        kind,
        priority,
        onBarClose: kind === 'price' || kind === 'order' ? Boolean(v.onBarClose) : v.onBarClose !== false,
        once: v.once !== false,
        cooldownSec: Math.max(5, Number(v.cooldownSec ?? 60)),
        expiresAt: expiresSec != null ? now + Math.floor(expiresSec * 1000) : null,
        prompt,
        spec,
        status: 'active',
        pinnedKey: '',
        lastBarTime: initialBarTime,
        lastQuotePrice: initialQuotePx,
        lastTriggeredAt: 0,
        triggerCount: 0,
        lastEvalDetail: dryRunResult.details ? dryRunResult.details.join('; ') : '',
        ...(initialEpisodeState ? { episodeState: initialEpisodeState } : {}),
        createdAt: now,
        updatedAt: now,
      }
      this.ensurePinForHook(record)
      this.saveHook(record)
      return { hook: record, dryRun: dryRunResult }
    }

    if (action === 'pause' || action === 'resume' || action === 'remove') {
      const h = existingTargetHook ?? this.getHook(String(v.id || ''))
      check(h, '未找到指定 Hook')
      if (isAgentCall) {
        if (callerIsResearchOnly && h.priority !== 'RESEARCH') {
          throw Error(
            `权限拦截：独立推演官会话仅允许管理 priority="RESEARCH" 分水岭哨兵（拒绝操作 ${h.priority} 哨兵 ${h.id}）`,
          )
        }
        if (h.priority === 'RESEARCH') {
          if (caller.boundPlan) {
            throw Error(`权限拦截：专属管单子代理禁止操作独立推演官 RESEARCH 哨兵 (${h.id})`)
          }
          const archivedRaw = this.hostCtx?.get?.('workspaceRegistry')?.archivedSessionIds
          const archived = new Set<string>(Array.isArray(archivedRaw) ? archivedRaw.map(String).filter(Boolean) : [])
          const ownerLive = Boolean(h.sessionId && !archived.has(h.sessionId))
          if (
            ownerLive &&
            caller.rootSessionId &&
            caller.rootSessionId !== h.sessionId &&
            this.isTradingSession(caller.rootSessionId, h.env, h.accountKey)
          ) {
            throw Error(
              `权限拦截：Hook ${h.id} 为独立推演官专属 RESEARCH 分水岭哨兵，主交易员请传 priority="SIGNAL" 过滤并仅操作交易哨兵`,
            )
          }
        }
      }
      if (caller.boundPlan) {
        check(
          h.symbol === caller.boundPlan.symbol,
          `权限拦截：专属管单子代理仅允许操作绑定合约 ${caller.boundPlan.symbol} 的 Hook（拒绝越权操作 ${h.symbol}）`,
        )
        check(
          !h.planId || h.planId === caller.boundPlan.planId,
          `权限拦截：专属管单子代理仅允许操作本计划 ${caller.boundPlan.planId} 的 Hook`,
        )
      }
      if (action === 'resume') {
        const boundPid = h.planId || (h.kind === 'order' && h.spec?.planId ? String(h.spec.planId).trim() : '')
        if (boundPid) {
          const boundPlan = this.plans?.getPlan?.(boundPid)
          check(
            boundPlan && !['CLOSED', 'CANCELED', 'REJECTED'].includes(boundPlan.status),
            `关联交易计划 ${boundPid} 已处于终态 (${boundPlan?.status || 'NOT_FOUND'})，禁止恢复已失效的在途管单 Hook`,
          )
        }
      }
      h.status = action === 'pause' ? 'paused' : action === 'resume' ? 'active' : 'removed'
      this.ensurePinForHook(h)
      this.saveHook(h)
      return h
    }

    throw Error('未知 hook_manage 操作: ' + action)
  }

  getHook(id: string): QuantHookRecord | null {
    const r = this.store.db.prepare('SELECT * FROM quant_hooks WHERE id=?').get(id)
    return r ? this.rowToHook(r) : null
  }

  // Only the sidebar limits history. Older active and paused hooks must stay manageable.
  panelHooks(env: 'paper' | 'live', accountKey: string) {
    const current = this.store.db.prepare(
      `SELECT * FROM quant_hooks WHERE env=? AND account_key=? AND status IN ('active','paused')
       ORDER BY created_at DESC, id DESC`,
    ).all(env, accountKey)
    // Count on the existing index without buffering every historical prompt and spec.
    const ended = "env=? AND account_key=? AND status IN ('triggered','expired')"
    const history = this.store.db.prepare(
      `SELECT * FROM quant_hooks WHERE ${ended} ORDER BY updated_at DESC, id DESC LIMIT 30`,
    ).all(env, accountKey)
    const count = this.store.db.prepare(`SELECT COUNT(*) AS total FROM quant_hooks WHERE ${ended}`).get(env, accountKey)
    return {
      hooks: [...current, ...history].map((r) => this.rowToHook(r)),
      hookHistoryCount: Number(count?.total ?? 0),
    }
  }

  listHooks(
    filter: {
      env?: string
      accountKey?: string
      status?: string
      symbol?: string
      priority?: string
      planId?: string
      limit?: number
    } = {},
  ): QuantHookRecord[] {
    const clauses: string[] = []
    const params: any[] = []
    if (filter.env) {
      clauses.push('env=?')
      params.push(filter.env)
    }
    if (filter.accountKey) {
      clauses.push('account_key=?')
      params.push(filter.accountKey)
    }
    if (filter.status) {
      clauses.push('status=?')
      params.push(filter.status)
    } else {
      clauses.push(`status != 'removed'`)
    }
    if (filter.symbol) {
      clauses.push('symbol=?')
      params.push(filter.symbol.trim().toUpperCase())
    }
    if (filter.priority) {
      clauses.push('priority=?')
      params.push(filter.priority.trim().toUpperCase())
    }
    if (filter.planId !== undefined) {
      clauses.push('plan_id=?')
      params.push(String(filter.planId))
    }
    const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''
    const limit = filter.limit ?? 100
    return this.store.db
      .prepare(`SELECT * FROM quant_hooks ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit)
      .map((r) => this.rowToHook(r))
  }

  listOutbox(filter: { status?: string; planId?: string; limit?: number } = {}): OutboxItem[] {
    const limit = filter.limit ?? 50
    const clauses: string[] = []
    const params: any[] = []
    if (filter.status) {
      clauses.push('status=?')
      params.push(filter.status)
    }
    if (filter.planId !== undefined) {
      clauses.push('plan_id=?')
      params.push(String(filter.planId))
    }
    const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''
    const rows = this.store.db
      .prepare(`SELECT * FROM hook_outbox ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit)
    return rows.map((r: any) => ({
      id: String(r.id),
      messageId: String(r.message_id || ''),
      env: r.env === 'live' ? 'live' : 'paper',
      accountKey: String(r.account_key),
      sessionId: String(r.session_id),
      planId: String(r.plan_id || ''),
      priority: String(r.priority) as HookPriority,
      summary: String(r.summary),
      payload: String(r.payload),
      status: String(r.status) as OutboxItem['status'],
      attempts: Number(r.attempts),
      nextRetryAt: Number(r.next_retry_at),
      lastError: String(r.last_error || ''),
      createdAt: Number(r.created_at),
      deliveredAt: r.delivered_at != null ? Number(r.delivered_at) : null,
    }))
  }

  expirePaperOrderHooksOnReset(): number {
    const active = this.listHooks({ env: 'paper', accountKey: 'paper:default', status: 'active' }).filter(
      (h) => h.kind === 'order',
    )
    for (const h of active) {
      h.status = 'expired'
      h.lastEvalDetail = 'paper_account_reset'
      this.ensurePinForHook(h)
      this.saveHook(h)
    }
    return active.length
  }

  private orderPoll?: Promise<void>
  pollActiveOrderHooks(): Promise<void> {
    if (!this.orderPoll)
      this.orderPoll = this.pollOrders().finally(() => {
        this.orderPoll = undefined
      })
    return this.orderPoll
  }
  private async pollOrders(): Promise<void> {
    const seen = new Set<string>()
    if (this.risk.config.mode === 'manual') return
    const { env, accountKey } = this.currentEnvContext()
    let port: UmExecutionPort
    try {
      port = this.resolvePort(env)
    } catch {
      return
    }
    const orderHooks = this.listHooks({ env, accountKey, status: 'active' }).filter((h) => h.kind === 'order')
    for (const h of orderHooks) {
      const s = h.spec
      const orderHookPlanId = h.planId || (s.planId ? String(s.planId) : '')
      const targets: Array<{ symbol: string; clientOrderId?: string; orderId?: string; isAlgo?: boolean }> = []
      if (orderHookPlanId) {
        const plan = this.plans?.getPlan?.(orderHookPlanId)
        if (plan) {
          if (plan.entryClientId) targets.push({ symbol: plan.symbol, clientOrderId: plan.entryClientId, orderId: plan.entryOrderId || undefined, isAlgo: false })
          if (plan.slClientId) targets.push({ symbol: plan.symbol, clientOrderId: plan.slClientId, orderId: plan.slOrderId || undefined, isAlgo: true })
          if (plan.tpClientId) targets.push({ symbol: plan.symbol, clientOrderId: plan.tpClientId, orderId: plan.tpOrderId || undefined, isAlgo: true })
          if (plan.closeClientId) targets.push({ symbol: plan.symbol, clientOrderId: plan.closeClientId, orderId: plan.closeOrderId || undefined, isAlgo: false })
          const trackedOrders = this.plans?.listPlanOrders?.(orderHookPlanId) ?? []
          for (const tr of trackedOrders) {
            const isAlgo = tr.role === 'SL' || tr.role === 'TP'
            targets.push({
              symbol: tr.symbol || plan.symbol,
              clientOrderId: tr.clientOrderId,
              orderId: tr.orderId || undefined,
              isAlgo,
            })
          }
        }
      } else if (s.clientOrderId || s.orderId) {
        targets.push({
          symbol: h.symbol,
          clientOrderId: s.clientOrderId ? String(s.clientOrderId) : undefined,
          orderId: s.orderId ? String(s.orderId) : undefined,
          isAlgo: Boolean(s.isAlgo),
        })
      }
      for (const t of targets) {
        const prefix = [env, accountKey, t.symbol, Boolean(t.isAlgo)].join(':')
        const ids = [
          t.orderId && prefix + ':id:' + t.orderId,
          t.clientOrderId && prefix + ':client:' + t.clientOrderId,
        ]
        if (ids.some((id) => id && seen.has(id))) continue
        for (const id of ids) if (id) seen.add(id)
        const ord = await port.queryOrder(t).catch(() => null)
        if (ord?.clientOrderId) seen.add(prefix + ':client:' + ord.clientOrderId)
        if (ord?.orderId) seen.add(prefix + ':id:' + ord.orderId)
        if (!ord || ord.status === 'NEW') continue
        this.handleOrderEvent({
          env,
          accountKey,
          symbol: ord.symbol,
          orderId: ord.orderId,
          clientOrderId: ord.clientOrderId,
          isAlgo: ord.isAlgo,
          side: ord.side,
          positionSide: ord.positionSide,
          orderType: ord.type,
          status: ord.status as UmOrderEvent['status'],
          origQty: ord.origQty,
          executedQty: ord.executedQty,
          avgPrice: ord.avgPrice,
          price: ord.price,
          stopPrice: ord.stopPrice,
          reduceOnly: ord.reduceOnly,
          realizedPnl: ord.realizedPnl ?? '0',
          feeUsdt: ord.feeUsdt ?? '0',
          eventTime: ord.updateTime,
        })
      }
    }
  }

  handleOrderEvent(ev: UmOrderEvent) {
    // P1-5: Never fire order hooks across deactivated environments or while in manual mode!
    if (this.risk.config.mode === 'manual') return
    const curCtx = this.currentEnvContext()
    if (ev.env !== curCtx.env || ev.accountKey !== curCtx.accountKey) return

    const activeOrderHooks = this.listHooks({
      env: ev.env,
      accountKey: ev.accountKey,
      status: 'active',
      symbol: ev.symbol,
    }).filter((h) => h.kind === 'order')
    const now = Date.now()
    for (const h of activeOrderHooks) {
      const s = h.spec
      const orderHookPlanId = h.planId || (s.planId ? String(s.planId) : '')
      if (s.orderId && String(s.orderId) !== ev.orderId) continue
      if (s.clientOrderId && String(s.clientOrderId) !== ev.clientOrderId) continue
      if (orderHookPlanId) {
        const plan = this.plans?.getPlan?.(orderHookPlanId)
        if (!plan) continue
        const trackedOrders = this.plans?.listPlanOrders?.(orderHookPlanId) ?? []
        const ownedClientIds = new Set<string>(
          [
            plan.entryClientId,
            plan.slClientId,
            plan.tpClientId,
            plan.closeClientId,
            ...(plan.execPolicy?.childEntries?.map((c) => c.clientOrderId) ?? []),
            ...trackedOrders.map((tr) => tr.clientOrderId),
          ].filter(Boolean),
        )
        const ownedOrderIds = new Set<string>(
          [
            plan.entryOrderId,
            plan.slOrderId,
            plan.tpOrderId,
            plan.closeOrderId,
            ...(plan.execPolicy?.childEntries?.map((c) => c.orderId || '') ?? []),
            ...trackedOrders.map((tr) => tr.orderId),
          ].filter(Boolean),
        )
        const matchCid = Boolean(ev.clientOrderId && ownedClientIds.has(ev.clientOrderId))
        const matchOid = Boolean(ev.orderId && ownedOrderIds.has(ev.orderId))
        if (!matchCid && !matchOid) continue
      }

      const rawEvents = Array.isArray(s.events) ? s.events : Array.isArray(s.on) ? s.on : [s.event || 'filled']
      const events: string[] = rawEvents.map((x: unknown) => String(x).toLowerCase())
      const st = ev.status.toLowerCase()
      const matched =
        (events.includes('filled') && st === 'filled') ||
        (events.includes('partially_filled') && st === 'partially_filled') ||
        (events.includes('canceled') && (st === 'canceled' || st === 'expired')) ||
        events.includes('any')
      if (!matched) continue
      const sameOrderRecent = ev.orderId ? h.lastEvalDetail.startsWith(`order ${ev.orderId} `) : true
      if (!h.once && sameOrderRecent && now - h.lastTriggeredAt < h.cooldownSec * 1000) continue

      if (h.once) {
        // P1-7: Atomic SQLite claim so concurrent events can never trigger a one-shot hook twice!
        const claimed = this.store.db
          .prepare(`UPDATE quant_hooks SET status='triggered', updated_at=? WHERE id=? AND status='active'`)
          .run(now, h.id)
        if (Number(claimed.changes ?? 0) === 0) continue
        h.status = 'triggered'
        this.ensurePinForHook(h)
      }
      h.lastTriggeredAt = now
      h.triggerCount += 1
      h.lastEvalDetail = `order ${ev.orderId} (${ev.clientOrderId}) -> ${ev.status} @ ${ev.avgPrice || ev.price}`
      this.saveHook(h)

      this.enqueueWakeup({
        env: h.env,
        accountKey: h.accountKey,
        sessionId: h.sessionId,
        planId: orderHookPlanId,
        priority: 'TRADE',
        summary: `[订单 Hook] ${ev.symbol} ${ev.side} ${ev.status} · 数量 ${ev.executedQty}/${ev.origQty}`,
        detail: {
          hookId: h.id,
          ...(orderHookPlanId ? { planId: orderHookPlanId } : {}),
          prompt: h.prompt,
          orderEvent: ev,
        },
      })
    }
  }

  enqueuePlanNotice(notice: PlanWakeNotice) {
    const noticePlanId = notice.detail?.planId ? String(notice.detail.planId) : ''
    this.enqueueWakeup({
      env: notice.env,
      accountKey: notice.accountKey,
      sessionId: notice.sessionId,
      planId: noticePlanId,
      priority: notice.priority,
      summary: notice.summary,
      detail: notice.detail,
    })
  }

  /**
   * Aligned A3 policy:
   * Default maxDailyWakeups === 0 means UNLIMITED (never restrict Agent wakeup count or throttle on TokenMeter!).
   * Only enforces a count cap if the user explicitly configured maxDailyWakeups > 0 in Settings.
   */
  private checkAndConsumeDailyBudget(priority: HookPriority): boolean {
    if (priority === 'CRITICAL' || priority === 'TRADE') return true
    const maxDaily = this.risk.config.maxDailyWakeups
    if (maxDaily <= 0) return true
    const dayKey = utc8DayKey()
    const row = this.store.db.prepare('SELECT signal_wakeups FROM hook_daily_budget WHERE day_key=?').get(dayKey) as
      | { signal_wakeups: number }
      | undefined
    const used = Number(row?.signal_wakeups ?? 0)
    if (used >= maxDaily) return false
    this.store.db
      .prepare(
        `INSERT INTO hook_daily_budget (day_key, signal_wakeups) VALUES (?, 1)
         ON CONFLICT(day_key) DO UPDATE SET signal_wakeups = signal_wakeups + 1`,
      )
      .run(dayKey)
    return true
  }

  private formatOutboxPayload(env: 'paper' | 'live', priority: HookPriority, summary: string, items: Dict[], ts: number): string {
    return [
      `[QUANT_HOOK_WAKEUP] 环境=${env.toUpperCase()} | 优先级=${priority} | 时间=${new Date(ts).toISOString()}`,
      `摘要: ${summary}`,
      `触发事件明细(JSON):`,
      JSON.stringify(items, null, 2),
      `请优先核实紧急与在途交易责任；若属重复通知或盘面无实质新变化可直接结束休眠，有明确判断或行动时再执行并按需调整 hook_manage。`,
    ].join('\n')
  }

  private extractOutboxItemsFromText(text: string): Dict[] | null {
    const startMarker = '触发事件明细(JSON):\n'
    const endMarker = '\n请优先核实紧急与在途交易责任'
    const sIdx = text.indexOf(startMarker)
    if (sIdx < 0) return null
    const jsonStart = sIdx + startMarker.length
    const eIdx = text.indexOf(endMarker, jsonStart)
    const rawJson = (eIdx >= 0 ? text.slice(jsonStart, eIdx) : text.slice(jsonStart)).trim()
    try {
      const parsed = JSON.parse(rawJson)
      return Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  /**
   * P1-8: Durable-first wakeup enqueueing.
   * Every wakeup (CRITICAL, TRADE, SIGNAL, RESEARCH) is persisted to SQLite `hook_outbox` IMMEDIATELY at 0ms
   * so process shutdowns or crashes during a coalesce window never lose an event.
   * Rapid non-CRITICAL events within `coalesceWindowMs` merge durably into the pending SQLite row.
   */
  noteActiveSession(sessionId?: string, env?: 'paper' | 'live', accountKey?: string) {
    const sid = String(sessionId || '').trim()
    if (!sid) return
    // Defense-in-depth: never let a plan Subagent childSessionId or a dedicated RESEARCH strategist session overwrite Lead!
    if (this.plans?.getPlanByManagerSession?.(sid) || this.isResearchOnlySession(sid)) return
    const ctx = env && accountKey ? { env, accountKey } : this.currentEnvContext()
    this.store.set(`lastActiveSession:${ctx.env}:${ctx.accountKey}`, sid)
    this.store.set('lastActiveSession:any', sid)
    try {
      let outboxTouched = Number(
        this.store.db
          .prepare(
            `UPDATE hook_outbox SET session_id=? WHERE status='pending' AND session_id='' AND env=? AND account_key=?`,
          )
          .run(sid, ctx.env, ctx.accountKey).changes ?? 0,
      )

      // Shift handoff: when a live (non-archived) Lead session comes on duty, take over ONLY running `active` non-RESEARCH hooks
      // (leaving historical `paused` hooks and strategist `RESEARCH` hooks untouched!), active trade plans, and fresh `pending` or high-priority
      // (`CRITICAL` / `TRADE`) `paused_archived` wakeups — never resurrecting stale archived `SIGNAL` / `RESEARCH` rows!
      const archivedRaw = this.hostCtx?.get?.('workspaceRegistry')?.archivedSessionIds
      const archived = new Set<string>(Array.isArray(archivedRaw) ? archivedRaw.map(String).filter(Boolean) : [])
      if (archived.size > 0 && !archived.has(sid)) {
        const now = Date.now()
        const updHooks = this.store.db.prepare(
          `UPDATE quant_hooks
           SET session_id=?, updated_at=?
           WHERE env=? AND account_key=? AND session_id=? AND status='active' AND priority != 'RESEARCH'`,
        )
        const updOutbox = this.store.db.prepare(
          `UPDATE hook_outbox
           SET session_id=?, status='pending', last_error=''
           WHERE env=? AND account_key=? AND session_id=?
             AND (status='pending' OR (status='paused_archived' AND priority IN ('CRITICAL', 'TRADE')))`,
        )
        for (const archSid of archived) {
          if (archSid === sid) continue
          updHooks.run(sid, now, ctx.env, ctx.accountKey, archSid)
          outboxTouched += Number(updOutbox.run(sid, ctx.env, ctx.accountKey, archSid).changes ?? 0)
        }
        const activePlans = this.plans?.listPlans?.({ env: ctx.env, accountKey: ctx.accountKey, activeOnly: true }) ?? []
        for (const p of activePlans) {
          if (p.sessionId && archived.has(p.sessionId)) {
            this.plans?.setPlanLeadSession?.(p.planId, sid)
          }
        }
      }

      if (outboxTouched > 0) {
        void this.processOutbox()
      }
    } catch {}
  }

  resolveTargetSessionId(env: 'paper' | 'live', accountKey: string, explicitSessionId?: string): string {
    const archivedRaw = this.hostCtx?.get?.('workspaceRegistry')?.archivedSessionIds
    const archived = new Set<string>(Array.isArray(archivedRaw) ? archivedRaw.map(String) : [])
    const researchOnly = this.collectResearchOnlySessions()
    const isUsable = (s?: string | null): s is string =>
      Boolean(s && s.trim() && !archived.has(s.trim()) && !researchOnly.has(s.trim()))

    if (isUsable(explicitSessionId)) return explicitSessionId.trim()

    try {
      const activePlanRows = this.store.db
        .prepare(
          `SELECT session_id FROM quant_plans
           WHERE env=? AND account_key=? AND session_id != '' AND status NOT IN ('CLOSED','CANCELED','REJECTED')
           ORDER BY updated_at DESC LIMIT 10`,
        )
        .all(env, accountKey) as { session_id?: string }[]
      for (const r of activePlanRows) {
        if (isUsable(r.session_id)) return r.session_id.trim()
      }
    } catch {}

    try {
      const activeHookRows = this.store.db
        .prepare(
          `SELECT session_id FROM quant_hooks
           WHERE env=? AND account_key=? AND session_id != '' AND status='active' AND priority != 'RESEARCH'
           ORDER BY updated_at DESC LIMIT 10`,
        )
        .all(env, accountKey) as { session_id?: string }[]
      for (const r of activeHookRows) {
        if (isUsable(r.session_id)) return r.session_id.trim()
      }
    } catch {}

    const lastEnvSid = this.store.get<string>(`lastActiveSession:${env}:${accountKey}`, '')
    if (isUsable(lastEnvSid)) return lastEnvSid.trim()

    try {
      const recentPlanRows = this.store.db
        .prepare(
          `SELECT session_id FROM quant_plans
           WHERE env=? AND account_key=? AND session_id != ''
           ORDER BY updated_at DESC LIMIT 10`,
        )
        .all(env, accountKey) as { session_id?: string }[]
      for (const r of recentPlanRows) {
        if (isUsable(r.session_id)) return r.session_id.trim()
      }
    } catch {}

    try {
      const recentHookRows = this.store.db
        .prepare(
          `SELECT session_id FROM quant_hooks
           WHERE env=? AND account_key=? AND session_id != '' AND priority != 'RESEARCH'
           ORDER BY updated_at DESC LIMIT 10`,
        )
        .all(env, accountKey) as { session_id?: string }[]
      for (const r of recentHookRows) {
        if (isUsable(r.session_id)) return r.session_id.trim()
      }
    } catch {}

    const lastAnySid = this.store.get<string>('lastActiveSession:any', '')
    if (isUsable(lastAnySid)) return lastAnySid.trim()

    const tokenSids = [...this.latestSessionTokens.keys()].reverse()
    for (const sid of tokenSids) {
      if (isUsable(sid)) return sid.trim()
    }

    try {
      const agentsMap = this.hostCtx?.get?.('agents')
      if (agentsMap && typeof agentsMap.keys === 'function') {
        for (const sid of agentsMap.keys()) {
          const s = String(sid || '')
          if (isUsable(s)) return s.trim()
        }
      }
      const sessionsMap = this.hostCtx?.get?.('sessions')
      if (sessionsMap && typeof sessionsMap.keys === 'function') {
        for (const sid of sessionsMap.keys()) {
          const s = String(sid || '')
          if (isUsable(s)) return s.trim()
        }
      }
    } catch {}

    return ''
  }

  private isSessionBusy(sessionId: string): boolean {
    if (!sessionId || !this.hostCtx) return false
    const agent = this.hostCtx.get?.('agents')?.get?.(sessionId)
    return Boolean(agent && typeof agent.status === 'string' && agent.status !== 'idle')
  }

  enqueueWakeup(args: {
    env: 'paper' | 'live'
    accountKey: string
    sessionId: string
    planId?: string
    priority: HookPriority
    summary: string
    detail: Dict
  }) {
    const now = Date.now()
    const explicitSid = String(args.sessionId || '').trim()
    const targetSessionId = explicitSid
      ? explicitSid
      : args.priority === 'CRITICAL'
        ? this.resolveTargetSessionId(args.env, args.accountKey)
        : ''
    const rawPlanId = String(args.planId ?? args.detail?.planId ?? '').trim()
    const outboxPlanId =
      rawPlanId && !shouldRouteOutboxToLead(rawPlanId, args.priority, [args.detail]) ? rawPlanId : ''
    if (args.priority === 'CRITICAL') {
      this.notifyDesktop?.(args.summary)
      this.insertOutboxRow(
        args.env,
        args.accountKey,
        targetSessionId,
        outboxPlanId,
        args.priority,
        [args.summary],
        [args.detail],
        now,
        now,
      )
      if (targetSessionId) void this.processOutbox(now)
      return
    }

    const rank: Record<HookPriority, number> = { CRITICAL: 4, TRADE: 3, SIGNAL: 2, RESEARCH: 1 }
    const effectiveWindowMs =
      outboxPlanId !== '' || args.priority === 'TRADE'
        ? Math.min(this.coalesceWindowMs, 250)
        : this.coalesceWindowMs
    const deferBusy =
      outboxPlanId === '' &&
      (args.priority === 'SIGNAL' || args.priority === 'RESEARCH') &&
      this.isSessionBusy(targetSessionId)
    if ((effectiveWindowMs > 0 || deferBusy) && targetSessionId) {
      const pending = deferBusy
        ? (this.store.db
            .prepare(
              `SELECT * FROM hook_outbox
               WHERE status='pending' AND attempts=0 AND env=? AND account_key=? AND session_id=? AND plan_id=''
                 AND priority IN ('SIGNAL', 'RESEARCH')
               ORDER BY created_at DESC LIMIT 1`,
            )
            .get(args.env, args.accountKey, targetSessionId) as any)
        : (this.store.db
            .prepare(
              `SELECT * FROM hook_outbox
               WHERE status='pending' AND attempts=0 AND env=? AND account_key=? AND session_id=? AND plan_id=? AND next_retry_at > ?
               ORDER BY created_at DESC LIMIT 1`,
            )
            .get(args.env, args.accountKey, targetSessionId, outboxPlanId, now) as any)
      if (pending) {
        let summaries: string[] = []
        let items: Dict[] = []
        try {
          summaries = JSON.parse(String(pending.summaries_json || '[]'))
        } catch {}
        if (!summaries.length && pending.summary) summaries = [String(pending.summary)]
        try {
          items = JSON.parse(String(pending.items_json || '[]'))
        } catch {}
        const incomingEv = String(args.detail?.event || '')
        const incomingPid = String(args.detail?.planId || '')
        const replaceIdx =
          incomingEv === 'PLAN_PROTECTED' && incomingPid
            ? items.findIndex(
                (it) => String(it?.event || '') === 'PLAN_PROTECTED' && String(it?.planId || '') === incomingPid,
              )
            : -1
        if (replaceIdx >= 0) {
          items[replaceIdx] = args.detail
          if (replaceIdx < summaries.length) summaries[replaceIdx] = args.summary
          else summaries.push(args.summary)
        } else {
          summaries.push(args.summary)
          items.push(args.detail)
        }
        const prevPrio = String(pending.priority || 'SIGNAL') as HookPriority
        const nextPrio: HookPriority = rank[args.priority] > rank[prevPrio] ? args.priority : prevPrio
        const mergedSummary =
          summaries.length === 1 ? summaries[0] : `${summaries[0]} 等 ${summaries.length} 项事件触发`
        const payload = this.formatOutboxPayload(args.env, nextPrio, mergedSummary, items, Number(pending.created_at || now))
        this.store.db
          .prepare(
            `UPDATE hook_outbox SET priority=?, summary=?, payload=?, items_json=?, summaries_json=? WHERE id=?`,
          )
          .run(
            nextPrio,
            mergedSummary.slice(0, 120),
            payload,
            JSON.stringify(items),
            JSON.stringify(summaries),
            String(pending.id),
          )
        this.syncMirroredOutboxRow(String(pending.id))
        return
      }
    }

    if (!this.checkAndConsumeDailyBudget(args.priority)) return

    const deliverAt = effectiveWindowMs > 0 && targetSessionId ? now + effectiveWindowMs : now
    this.insertOutboxRow(
      args.env,
      args.accountKey,
      targetSessionId,
      outboxPlanId,
      args.priority,
      [args.summary],
      [args.detail],
      now,
      deliverAt,
    )

    if (!targetSessionId) return
    if (effectiveWindowMs <= 0) {
      void this.processOutbox(now)
      return
    }
    const bucketKey = `${args.env}:${args.accountKey}:${targetSessionId}:${outboxPlanId}`
    if (!this.coalesceTimers.has(bucketKey)) {
      const timer = setTimeout(() => {
        this.coalesceTimers.delete(bucketKey)
        void this.processOutbox(Date.now())
      }, effectiveWindowMs)
      timer.unref?.()
      this.coalesceTimers.set(bucketKey, timer)
    }
  }

  private insertOutboxRow(
    env: 'paper' | 'live',
    accountKey: string,
    sessionId: string,
    planId: string,
    priority: HookPriority,
    summaries: string[],
    items: Dict[],
    now: number,
    nextRetryAt: number,
  ) {
    const id = 'ob_' + randomUUID().replaceAll('-', '').slice(0, 16)
    const messageId = randomUUID()
    const summary = summaries.length === 1 ? summaries[0] : `${summaries[0]} 等 ${summaries.length} 项事件触发`
    const payload = this.formatOutboxPayload(env, priority, summary, items, now)
    // Keep CRITICAL alerts pending even when sessionId is temporarily '' on cold boot so they bind & deliver once a session attaches;
    // non-CRITICAL headless calls without a sessionId remain recorded as delivered without hijacking unrelated hooks.
    const initialStatus = sessionId || priority === 'CRITICAL' ? 'pending' : 'delivered'
    const deliveredAt = initialStatus === 'delivered' ? now : null
    this.store.db
      .prepare(
        `INSERT INTO hook_outbox (id, message_id, env, account_key, session_id, plan_id, priority, summary, payload, items_json, summaries_json, status, attempts, next_retry_at, last_error, created_at, delivered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, '', ?, ?)`,
      )
      .run(
        id,
        messageId,
        env,
        accountKey,
        sessionId,
        planId || '',
        priority,
        summary.slice(0, 120),
        payload,
        JSON.stringify(items),
        JSON.stringify(summaries),
        initialStatus,
        nextRetryAt,
        now,
        deliveredAt,
      )
    this.mirror.appendJsonl('wakeups.jsonl', {
      id,
      messageId,
      env,
      planId: planId || undefined,
      priority,
      summary: summary.slice(0, 120),
      status: initialStatus,
      createdAt: now,
      deliveredAt,
    })
  }

  private syncMirroredOutboxRow(id: string) {
    try {
      const row = this.store.db
        .prepare(
          `SELECT id, message_id, env, priority, summary, status, created_at, delivered_at FROM hook_outbox WHERE id=?`,
        )
        .get(id) as Dict | undefined
      if (row) this.mirror.syncWakeupRow(row)
    } catch {}
  }

  async tick(now = Date.now()): Promise<void> {
    // P1-7: Non-reentrant tick mutex prevents overlapping evaluations from double-firing hooks!
    if (this.ticking) return
    this.ticking = true
    try {
      const cfg = this.risk.config
      if (cfg.mode !== 'manual') {
        const { env, accountKey } = this.currentEnvContext()
        const activeHooks = this.listHooks({ env, accountKey, status: 'active' })
        let lastExpiredRootSignalSession = ''
        for (const h of activeHooks) {
          if (h.expiresAt && now >= h.expiresAt) {
            const wasRootSignal = !h.planId && h.priority === 'SIGNAL'
            h.status = 'expired'
            this.ensurePinForHook(h)
            this.saveHook(h)
            if (wasRootSignal) lastExpiredRootSignalSession = h.sessionId || lastExpiredRootSignalSession || 'any'
            continue
          }
          if (h.kind === 'order') continue
          if (!h.once && h.lastTriggeredAt > 0 && now - h.lastTriggeredAt < h.cooldownSec * 1000) continue

          try {
            // lastBarTime is the OPEN timestamp of the last evaluated closed candle.
            // Pending capital data leaves it unchanged, so 90s catch-up remains eligible.
            if (
              h.onBarClose &&
              h.lastBarTime &&
              now < (h.lastBarTime + 2 * periods[period(h.interval)]) * 1000
            )
              continue
            const expr = this.specToExpr(h.kind, h.spec)
            if (!expr) continue
            const preCachedHook = this.episodeHooksBySymbol.get(h.symbol.trim().toUpperCase())?.get(h.id)
            const initialPrevQuote = preCachedHook?.lastQuotePrice ?? h.lastQuotePrice
            const { evalInput, latestClosedBarTime, latestClosedBarEnd, microSnap, microAtTrigger } =
              await this.buildEvalInput(
                h.env,
                h.accountKey,
                h.symbol,
                h.interval,
                initialPrevQuote,
                expr,
                now,
                h.onBarClose,
              )
            // Section V #7: Re-fetch hook after async network I/O so a removed/paused hook is NEVER resurrected!
            const latest = this.getHook(h.id)
            if (!latest || latest.status !== 'active') continue
            const cachedHook = this.episodeHooksBySymbol.get(latest.symbol.trim().toUpperCase())?.get(latest.id)
            const cachedEp = cachedHook?.episodeState
            let fresherRealtimeInZone = false
            if (cachedEp && (!latest.episodeState || cachedEp.lastUpdatedAt >= latest.episodeState.lastUpdatedAt)) {
              latest.episodeState = cachedEp
              if (cachedHook?.lastQuotePrice != null && cachedEp.enteredZoneAt != null) {
                latest.lastQuotePrice = cachedHook.lastQuotePrice
              }
              if (cachedEp.lastUpdatedAt > now && cachedEp.enteredZoneAt != null && !cachedEp.currentlyReclaimed) {
                fresherRealtimeInZone = true
              }
            }
            evalInput.prevQuotePrice = latest.lastQuotePrice ?? undefined
            if (latest.spec?.episode && (!latest.episodeState || now > latest.episodeState.lastUpdatedAt)) {
              try {
                latest.episodeState = advanceHookEpisode(
                  latest.spec.episode as HookEpisodeSpec,
                  latest.episodeState ?? null,
                  {
                    ts: now,
                    lastPrice: evalInput.quote.lastPrice,
                    markPrice: evalInput.quote.markPrice,
                    lastPriceSource: evalInput.quote.lastPriceSource,
                    lastTradeTs: evalInput.quote.lastTradeTs,
                    micro: microSnap,
                  },
                )
              } catch {}
            }
            const useLastForPrev = latest.kind === 'price' && Boolean(latest.spec?.useLastPrice)
            const nextPrevPx = useLastForPrev ? evalInput.quote.lastPrice : evalInput.quote.markPrice
            if (nextPrevPx > 0 && !fresherRealtimeInZone) latest.lastQuotePrice = nextPrevPx

            if (latest.onBarClose) {
              if (!latestClosedBarTime || latestClosedBarTime <= latest.lastBarTime) {
                this.saveHook(latest)
                continue
              }
            }

            const res = evaluateHookExpr(expr, evalInput)
            latest.lastEvalDetail = res.details.slice(0, 6).join('; ')

            // R5-10 & Aligned A2: Within 90s of bar close, wait for the exact latest 5m derivatives bucket (`expectedMetricTs`)
            // before either triggering or advancing lastBarTime; once >= 90s elapses, fall back to Engine's <10m tolerance!
            if (
              latest.onBarClose &&
              res.pendingCapitalData &&
              latestClosedBarEnd > 0 &&
              now - latestClosedBarEnd < 90_000
            ) {
              const encSym = encodeURIComponent(latest.symbol)
              this.feeds.evictCache(`openInterestHist?symbol=${encSym}`)
              this.feeds.evictCache(`globalLongShortAccountRatio?symbol=${encSym}`)
              this.feeds.evictCache(`fundingRate?symbol=${encSym}`)
              latest.lastEvalDetail = 'pending_derivatives(<90s): ' + latest.lastEvalDetail
              this.saveHook(latest)
              continue
            }

            if (latest.onBarClose) {
              latest.lastBarTime = latestClosedBarTime
            }

            if (res.hit) {
              if (latest.once) {
                const claimed = this.store.db
                  .prepare(`UPDATE quant_hooks SET status='triggered', updated_at=? WHERE id=? AND status='active'`)
                  .run(now, latest.id)
                if (Number(claimed.changes ?? 0) === 0) continue
                latest.status = 'triggered'
                this.ensurePinForHook(latest)
              }
              latest.lastTriggeredAt = now
              latest.triggerCount += 1
              this.saveHook(latest)
              this.enqueueWakeup({
                env: latest.env,
                accountKey: latest.accountKey,
                sessionId: latest.sessionId,
                planId: latest.planId,
                priority: latest.priority,
                summary: `[行情 Hook] ${latest.symbol} (${latest.interval}) 条件命中 · 标记价 ${evalInput.quote.markPrice}`,
                detail: {
                  hookId: latest.id,
                  ...(latest.planId ? { planId: latest.planId } : {}),
                  kind: latest.kind,
                  symbol: latest.symbol,
                  interval: latest.interval,
                  prompt: latest.prompt,
                  quote: evalInput.quote,
                  ...(microAtTrigger ? { microAtTrigger } : {}),
                  ...(latest.episodeState ? { episodeEvidence: latest.episodeState } : {}),
                  evalDetails: res.details,
                },
              })
            } else {
              this.saveHook(latest)
            }
          } catch (e) {
            const latestErr = this.getHook(h.id)
            if (latestErr && latestErr.status === 'active') {
              latestErr.lastEvalDetail = 'eval_error: ' + String((e as Error).message || e)
              this.saveHook(latestErr)
            }
          }
        }

        // Anti-coma empty-SIGNAL watchdog: if the LAST active root SIGNAL hook just expired naturally while autonomous
        // trading is unpaused AND not all whitelisted symbols are already occupied by active plans,
        // emit a 30m-debounced SIGNAL patrol wakeup so the Lead trader never goes permanently blind!
        if (lastExpiredRootSignalSession && !cfg.paused) {
          const remainingRootSignals = this.listHooks({ env, accountKey, status: 'active' }).filter(
            (x) => !x.planId && x.priority === 'SIGNAL',
          )
          const activePlans = this.plans?.listPlans?.({ env, accountKey, activeOnly: true }) ?? []
          const activeSymbols = new Set(activePlans.map((p) => p.symbol))
          const whitelist = Array.isArray(cfg.symbolWhitelist) ? cfg.symbolWhitelist.filter(Boolean) : []
          const allWhitelistedOccupied =
            whitelist.length > 0 && whitelist.every((sym) => activeSymbols.has(sym))
          if (remainingRootSignals.length === 0 && !allWhitelistedOccupied) {
            const wdKey = `${env}:${accountKey}`
            const lastWdAt = this.lastEmptySignalWatchdogAt.get(wdKey) ?? 0
            if (now - lastWdAt >= 30 * 60_000) {
              const targetSid = this.resolveTargetSessionId(
                env,
                accountKey,
                lastExpiredRootSignalSession === 'any' ? undefined : lastExpiredRootSignalSession,
              )
              if (targetSid) {
                this.lastEmptySignalWatchdogAt.set(wdKey, now)
                this.enqueueWakeup({
                  env,
                  accountKey,
                  sessionId: targetSid,
                  planId: '',
                  priority: 'SIGNAL',
                  summary: '[哨兵到期巡检] 当前空仓 SIGNAL 监控哨兵已全部到期归零，请结合最新简报与盘面刷新低噪监控',
                  detail: {
                    event: 'HOOK_WATCHDOG_EMPTY',
                    env,
                    remainingActiveSignals: 0,
                  },
                })
              }
            }
          }
        }

        if (!cfg.paused) {
          this.drainWorkspaceWakeupOutbox(now, env, accountKey)
          this.checkWorkspaceIntelDirective(now, env, accountKey)
          const sweepKey = `${env}:${accountKey}`
          const lastSweep = this.lastRunnerHealthSweepAt.get(sweepKey) ?? 0
          if (now - lastSweep >= 30_000) {
            this.lastRunnerHealthSweepAt.set(sweepKey, now)
            const protectedPlans = (this.plans?.listPlans?.({ env, accountKey, activeOnly: true }) ?? []).filter(
              (p) => p.status === 'PROTECTED',
            )
            for (const p of protectedPlans) {
              this.pruneUnreachablePlanHooksAndBootstrapRunner(p.planId, now)
            }
          }
        }
      }

      await this.processOutbox(now)
    } finally {
      this.ticking = false
    }
  }

  /**
   * Schema-free generic wakeup mailman: consumes `<workspacePath>/intel/.wakeup_outbox.jsonl` envelopes
   * emitted by workspace tooling (`tools/intel_tool.py publish`), routing `lead`, `lead_if_exposed`, and
   * directional `open_plans` wakeups without coupling the plugin to report schemas or prose regexes.
   */
  drainWorkspaceWakeupOutbox(now: number, env: 'paper' | 'live', accountKey: string): boolean {
    const wsPath = String(this.risk.config.workspacePath || '').trim()
    if (!wsPath || this.stopped) return false
    const outboxPath = join(wsPath, 'intel', '.wakeup_outbox.jsonl')
    let st: ReturnType<typeof statSync>
    try {
      st = statSync(outboxPath)
    } catch {
      return false
    }
    const cacheKey = `${env}:${accountKey}`
    const statSig = `${outboxPath}:${st.ino}:${st.mtimeMs}:${st.size}`
    if (this.lastCheckedOutboxStat.get(cacheKey) === statSig) return false
    this.lastCheckedOutboxStat.set(cacheKey, statSig)

    let rawText = ''
    try {
      rawText = readFileSync(outboxPath, 'utf8')
    } catch {
      return false
    }
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    if (lines.length === 0) return false

    const MAX_SEEN_OUTBOX_IDS = 1000
    const seenIdsKey = `seenWakeupOutboxIds:${env}:${accountKey}`
    const seenPlanIdsKey = `seenPlanWakeupOutboxIds:${env}:${accountKey}`
    const seenIdsList = [...(this.store.get<string[]>(seenIdsKey, []) ?? [])]
    const seenSet = new Set<string>(seenIdsList)
    const seenPlanList = [...(this.store.get<string[]>(seenPlanIdsKey, []) ?? [])]
    const seenPlanSet = new Set<string>(seenPlanList)
    let dirtySeen = false
    let dirtyPlanSeen = false
    const markEventSeen = (id: string) => {
      if (!seenSet.has(id)) {
        seenSet.add(id)
        seenIdsList.push(id)
        dirtySeen = true
      }
    }
    const markPlanEventSeen = (key: string) => {
      if (!seenPlanSet.has(key)) {
        seenPlanSet.add(key)
        seenPlanList.push(key)
        dirtyPlanSeen = true
      }
    }

    // Frozen read-only legacy upgrade watermarks from v3.3.6 (never mutated once workspace_outbox is active)
    const legacyLeadToken = this.store.get<string>(`lastSeenIntelReportId:${env}:${accountKey}`, '')
    const legacyNotifiedReportId =
      this.store.get<IntelDirectiveBaseline | null>(`lastIntelDirective:${env}:${accountKey}`, null)?.id ?? ''

    const activePlans = this.plans?.listPlans?.({ env, accountKey, activeOnly: true }) ?? []
    const openPlans: typeof activePlans = []
    const openPositionSymsSet = new Set<string>()
    const workingEntrySymsSet = new Set<string>()
    for (const p of activePlans) {
      const netOpen = Number(p.filledQty || 0) - Number(p.closedQty || 0)
      if (netOpen > 1e-12) {
        openPlans.push(p)
        openPositionSymsSet.add(p.symbol)
      }
      if (
        p.status === 'ARMED' ||
        p.status === 'ENTRY_WORKING' ||
        Number(p.entryBaseOpenQty || 0) > 1e-12
      ) {
        workingEntrySymsSet.add(p.symbol)
      }
    }
    const rootSignalSymsSet = new Set<string>(
      this.listHooks({ env, accountKey, status: 'active' })
        .filter((x) => !x.planId && x.priority === 'SIGNAL')
        .map((x) => x.symbol),
    )
    const openPositionSymbols = Array.from(openPositionSymsSet).sort()
    const workingEntryPlanSymbols = Array.from(workingEntrySymsSet).sort()
    const hasSubagentHost = Boolean(this.hostCtx?.get?.('subagents')?.startActivation)

    let dispatched = false
    let deferred = false

    for (const line of lines) {
      let envlp: any
      try {
        envlp = JSON.parse(line)
      } catch {
        continue
      }
      if (!envlp || typeof envlp !== 'object') continue
      const envField = String(envlp.env || '').trim().toLowerCase()
      if (envField && envField !== env) continue

      const eventId = String(envlp.eventId || '').trim()
      if (!eventId || seenSet.has(eventId)) continue

      const expiresAt = Number(envlp.expiresAt || 0)
      if (expiresAt > 0 && now >= expiresAt) {
        markEventSeen(eventId)
        continue
      }

      const target = String(envlp.target || '').trim()
      const dedupeToken = String(envlp.dedupeToken || '').trim()
      const rawPriority = String(envlp.priority || '').trim().toUpperCase()
      const priority: HookPriority =
        rawPriority === 'CRITICAL' ||
        rawPriority === 'TRADE' ||
        rawPriority === 'RESEARCH' ||
        rawPriority === 'SIGNAL'
          ? (rawPriority as HookPriority)
          : target === 'open_plans'
            ? 'TRADE'
            : 'SIGNAL'
      const summary = String(envlp.summary || '[工作区事件唤醒]').trim()
      const payload: Dict =
        envlp.payload && typeof envlp.payload === 'object' ? { ...(envlp.payload as Dict) } : {}
      const reportIdFromPayload = String(payload.reportId || '').trim()
      const alreadyDeliveredLeadLegacy = Boolean(
        (dedupeToken && legacyLeadToken && dedupeToken === legacyLeadToken) ||
          (reportIdFromPayload && legacyNotifiedReportId && reportIdFromPayload === legacyNotifiedReportId),
      )

      if (target === 'lead') {
        if (alreadyDeliveredLeadLegacy) {
          markEventSeen(eventId)
          continue
        }
        const targetSid = this.resolveTargetSessionId(env, accountKey)
        if (!targetSid) {
          deferred = true
          continue
        }
        this.enqueueWakeup({
          env,
          accountKey,
          sessionId: targetSid,
          planId: '',
          priority,
          summary,
          detail: {
            ...payload,
            openPositionSymbols,
            workingEntryPlanSymbols,
          },
        })
        markEventSeen(eventId)
        dispatched = true
      } else if (target === 'lead_if_exposed') {
        if (alreadyDeliveredLeadLegacy) {
          markEventSeen(eventId)
          continue
        }
        const matchedReasons: string[] = []
        let isExposed = false
        if (Array.isArray(envlp.exposureRules) && envlp.exposureRules.length > 0) {
          for (const rule of envlp.exposureRules) {
            if (!rule || typeof rule !== 'object') continue
            const ruleSyms: string[] = Array.isArray(rule.symbols)
              ? rule.symbols.map((s: any) => String(s || '').trim().toUpperCase()).filter(Boolean)
              : []
            const modes: string[] =
              Array.isArray(rule.match) && rule.match.length > 0
                ? rule.match.map((m: any) => String(m || '').trim())
                : ['active_signals', 'working_entries', 'open_positions']
            const hit = ruleSyms.some(
              (s) =>
                (modes.includes('active_signals') && rootSignalSymsSet.has(s)) ||
                (modes.includes('working_entries') && workingEntrySymsSet.has(s)) ||
                (modes.includes('open_positions') && openPositionSymsSet.has(s)),
            )
            if (hit) {
              isExposed = true
              const rStr = String(rule.reason || '').trim()
              if (rStr) matchedReasons.push(rStr)
            }
          }
        } else {
          const fallbackSyms: string[] = Array.isArray(envlp.symbols)
            ? envlp.symbols.map((s: any) => String(s || '').trim().toUpperCase()).filter(Boolean)
            : []
          isExposed = fallbackSyms.some(
            (s) => rootSignalSymsSet.has(s) || workingEntrySymsSet.has(s) || openPositionSymsSet.has(s),
          )
        }

        if (!isExposed) {
          markEventSeen(eventId)
          continue
        }
        const targetSid = this.resolveTargetSessionId(env, accountKey)
        if (!targetSid) {
          deferred = true
          continue
        }
        this.enqueueWakeup({
          env,
          accountKey,
          sessionId: targetSid,
          planId: '',
          priority,
          summary,
          detail: {
            ...payload,
            ...(matchedReasons.length > 0 ? { reasons: matchedReasons } : {}),
            openPositionSymbols,
            workingEntryPlanSymbols,
          },
        })
        markEventSeen(eventId)
        dispatched = true
      } else if (target === 'open_plans') {
        const filterSyms: string[] = Array.isArray(envlp.symbols)
          ? envlp.symbols.map((s: any) => String(s || '').trim().toUpperCase()).filter(Boolean)
          : []
        const filterSides: string[] = Array.isArray(envlp.sides)
          ? envlp.sides.map((s: any) => String(s || '').trim().toUpperCase()).filter(Boolean)
          : []
        const matchingPlans = openPlans.filter(
          (p) =>
            (filterSyms.length === 0 || filterSyms.includes(p.symbol)) &&
            (filterSides.length === 0 || filterSides.includes(p.side)),
        )
        if (matchingPlans.length === 0) {
          markEventSeen(eventId)
          continue
        }
        if (!this.hostCtx) {
          deferred = true
          continue
        }
        if (!hasSubagentHost) {
          markEventSeen(eventId)
          continue
        }
        let planDeferred = false
        for (const p of matchingPlans) {
          const planEventKey = `${p.planId}::${eventId}`
          if (seenPlanSet.has(planEventKey)) continue
          const legacyPlanToken = this.store.get<string>(`lastPlanIntelSeen:${p.planId}`, '')
          if (dedupeToken && legacyPlanToken && legacyPlanToken === dedupeToken) {
            markPlanEventSeen(planEventKey)
            continue
          }
          const planRootSid = String(p.sessionId || '').trim() || this.resolveTargetSessionId(env, accountKey)
          if (!planRootSid && !p.managerSessionId) {
            planDeferred = true
            continue
          }
          const netOpenPos = Number(p.filledQty || 0) - Number(p.closedQty || 0)
          this.enqueueWakeup({
            env,
            accountKey,
            sessionId: planRootSid,
            planId: p.planId,
            priority,
            summary,
            detail: {
              ...payload,
              planId: p.planId,
              symbol: p.symbol,
              side: p.side,
              openQty: Number(netOpenPos.toFixed(8)),
              avgEntryPrice: p.avgEntryPrice,
              stopLossPrice: p.stopLossPrice,
              takeProfitPrice: p.takeProfitPrice,
            },
          })
          markPlanEventSeen(planEventKey)
          dispatched = true
        }
        if (planDeferred) {
          deferred = true
        } else {
          markEventSeen(eventId)
        }
      } else {
        markEventSeen(eventId)
      }
    }

    if (dirtySeen) {
      this.store.set(seenIdsKey, seenIdsList.slice(-MAX_SEEN_OUTBOX_IDS))
    }
    if (dirtyPlanSeen) {
      this.store.set(seenPlanIdsKey, seenPlanList.slice(-MAX_SEEN_OUTBOX_IDS))
    }
    if (deferred) {
      this.lastCheckedOutboxStat.delete(cacheKey)
    }
    return dispatched
  }

  /**
   * Monitors `<workspacePath>/intel/.latest_directive.json` written by Global Strategist (`cognition/bridge.py publish`).
   * Emits a `SIGNAL` (`INTEL_DIRECTIVE_SHIFT`) wakeup to the Lead trader ONLY when the strategic framework undergoes
   * a substantive change (stance flip, primary target change, active SIGNAL coin newly marked AVOID, or >=35bps zone shift),
   * remaining completely silent (0 tokens) when the hourly report maintains the same directional thesis.
   */
  checkWorkspaceIntelDirective(now: number, env: 'paper' | 'live', accountKey: string): boolean {
    const wsPath = String(this.risk.config.workspacePath || '').trim()
    if (!wsPath || this.stopped) return false
    const sidecarPath = join(wsPath, 'intel', '.latest_directive.json')
    let st: ReturnType<typeof statSync>
    try {
      st = statSync(sidecarPath)
    } catch {
      return false
    }
    const cacheKey = `${env}:${accountKey}`
    const statSig = `${sidecarPath}:${st.ino}:${st.mtimeMs}:${st.size}`
    if (this.lastCheckedDirectiveStat.get(cacheKey) === statSig) return false
    this.lastCheckedDirectiveStat.set(cacheKey, statSig)

    let rawObj: any
    try {
      rawObj = JSON.parse(readFileSync(sidecarPath, 'utf8'))
    } catch {
      return false
    }
    if (String(rawObj?.wakeupManagedBy || '').trim() === 'workspace_outbox') {
      // Zero-side-effect bypass: never touch `lastSeenIntelReportId` when wakeup policy is managed by workspace_outbox.
      return false
    }
    const run = String(rawObj?.run || '').trim()
    const reportId = String(rawObj?.id || '').trim()
    const stance = String(rawObj?.stance || '').trim().toUpperCase()
    const at = Number(rawObj?.at || 0)
    const until = Number(rawObj?.until || 0)
    if (!reportId || !stance) return false
    if (until > 0 && now >= until) return false

    const anchors = rawObj?.anchors && typeof rawObj.anchors === 'object' ? (rawObj.anchors as Dict) : {}
    const rawPbs = rawObj?.playbooks && typeof rawObj.playbooks === 'object' ? (rawObj.playbooks as Dict) : {}
    const playbooks: IntelDirectiveBaseline['playbooks'] = {}
    const derivedPrimary: string[] = []
    const derivedWatch: string[] = []
    const derivedAvoid: string[] = []
    const derivedInvalidated: string[] = []
    const derivedCancelPending: string[] = []
    for (const [sym, pbRaw] of Object.entries(rawPbs)) {
      if (!pbRaw || typeof pbRaw !== 'object') continue
      const pb = pbRaw as Dict
      const tier = String(pb.tier || '').trim().toUpperCase()
      const bias = String(pb.bias || '').trim().toUpperCase()
      const engine = String(pb.engine || '').trim().toUpperCase()
      const newEntry = String(pb.newEntry || 'UNKNOWN').trim().toUpperCase()
      const pendingEntry = String(pb.pendingEntry || 'UNKNOWN').trim().toUpperCase()
      const rawThesis = String(pb.thesisStatus || '').trim().toUpperCase()
      const legacyInFlight = String(pb.inFlight || '').trim().toUpperCase()
      const thesisStatus =
        rawThesis || (legacyInFlight === 'THESIS_BROKEN' ? 'INVALIDATED' : 'UNKNOWN')
      const entryZone = String(pb.entryZone || '').trim()
      const invalidZone = String(pb.invalidZone || '').trim()
      const targetZone = String(pb.targetZone || '').trim()
      const rationale = String(pb.rationale || '').trim()
      const anchorPx = Number(anchors[sym] || 0)
      const bounds = extractEntryZoneBounds(entryZone, anchorPx)
      const rolePrices = extractRoleTriggerPrices(entryZone, anchorPx)
      playbooks[sym] = {
        tier,
        newEntry,
        pendingEntry,
        thesisStatus,
        bias,
        engine,
        entryZone,
        invalidZone,
        targetZone,
        rationale,
        zoneMid: bounds?.mid ?? null,
        zoneLow: bounds?.low ?? null,
        zoneHigh: bounds?.high ?? null,
        sweepPrices: rolePrices.sweepPrices,
        reclaimPrices: rolePrices.reclaimPrices,
        keyPrices: rolePrices.keyPrices,
      }
      if (tier === 'PRIMARY') derivedPrimary.push(sym)
      else if (tier === 'WATCH') derivedWatch.push(sym)
      else if (tier === 'AVOID') derivedAvoid.push(sym)
      if (thesisStatus === 'INVALIDATED') derivedInvalidated.push(sym)
      if (pendingEntry === 'CANCEL') derivedCancelPending.push(sym)
    }

    const primarySymbols = (
      Array.isArray(rawObj?.primarySymbols) ? rawObj.primarySymbols.map(String) : derivedPrimary
    )
      .filter(Boolean)
      .sort()
    const avoidSymbols = (
      Array.isArray(rawObj?.avoidSymbols) ? rawObj.avoidSymbols.map(String) : derivedAvoid
    )
      .filter(Boolean)
      .sort()
    const watchSymbols: string[] = (
      Array.isArray(rawObj?.watchSymbols) ? rawObj.watchSymbols.map(String) : derivedWatch
    )
      .filter((s: string) => Boolean(s) && !primarySymbols.includes(s) && !avoidSymbols.includes(s))
      .sort()
    const invalidatedSymbols = (
      Array.isArray(rawObj?.invalidatedSymbols)
        ? rawObj.invalidatedSymbols.map(String)
        : Array.isArray(rawObj?.thesisBrokenSymbols)
          ? rawObj.thesisBrokenSymbols.map(String)
          : derivedInvalidated
    )
      .filter(Boolean)
      .sort()
    const cancelPendingSymbols = (
      Array.isArray(rawObj?.cancelPendingSymbols)
        ? rawObj.cancelPendingSymbols.map(String)
        : derivedCancelPending
    )
      .filter(Boolean)
      .sort()

    const marketState = String(rawObj?.marketState || 'UNKNOWN').trim().toUpperCase()
    const directionalBias = String(
      rawObj?.directionalBias || (stance === 'BULLISH' || stance === 'BEARISH' ? stance : 'NEUTRAL'),
    )
      .trim()
      .toUpperCase()
    const entryPermission = String(rawObj?.entryPermission || 'UNKNOWN').trim().toUpperCase()
    const stanceDwellMinutes =
      typeof rawObj?.stanceDwellMinutes === 'number' && Number.isFinite(rawObj.stanceDwellMinutes)
        ? rawObj.stanceDwellMinutes
        : undefined

    const rawSw = rawObj?.scenarioWeights
    const scenarioWeights =
      rawSw && typeof rawSw === 'object'
        ? {
            ...(Number.isFinite(Number(rawSw.bullish)) ? { bullish: Number(rawSw.bullish) } : {}),
            ...(Number.isFinite(Number(rawSw.bearish)) ? { bearish: Number(rawSw.bearish) } : {}),
            ...(Number.isFinite(Number(rawSw.range)) ? { range: Number(rawSw.range) } : {}),
          }
        : undefined
    const trigger = rawObj?.trigger ? String(rawObj.trigger).trim().toUpperCase() : undefined
    const outcome =
      rawObj?.outcome != null && String(rawObj.outcome).trim() !== ''
        ? String(rawObj.outcome).trim().toUpperCase()
        : null

    const nextBaseline: IntelDirectiveBaseline = {
      run,
      id: reportId,
      at,
      trigger,
      outcome,
      ...(scenarioWeights ? { scenarioWeights } : {}),
      marketState,
      directionalBias,
      entryPermission,
      stance,
      confidence: String(rawObj?.confidence || 'MEDIUM').trim().toUpperCase(),
      verdict: String(rawObj?.verdict || '').trim().slice(0, 300),
      stanceDwellMinutes,
      primarySymbols,
      watchSymbols,
      avoidSymbols,
      invalidatedSymbols,
      cancelPendingSymbols,
      playbooks,
    }

    const activePlans = this.plans?.listPlans?.({ env, accountKey, activeOnly: true }) ?? []
    const openPositionSymsSet = new Set<string>()
    const workingEntrySymsSet = new Set<string>()
    for (const p of activePlans) {
      const netOpenPos = Number(p.filledQty || 0) - Number(p.closedQty || 0)
      if (netOpenPos > 1e-12) openPositionSymsSet.add(p.symbol)
      if (
        p.status === 'ARMED' ||
        p.status === 'ENTRY_WORKING' ||
        Number(p.entryBaseOpenQty || 0) > 1e-12
      ) {
        workingEntrySymsSet.add(p.symbol)
      }
    }

    const storeKey = `lastIntelDirective:${env}:${accountKey}`
    const seenBaselineKey = `lastSeenIntelBaseline:${env}:${accountKey}`
    const seenKey = `lastSeenIntelReportId:${env}:${accountKey}`
    const rawNotifiedPrev = this.store.get<IntelDirectiveBaseline | null>(storeKey, null)
    const rawSeenPrev = this.store.get<IntelDirectiveBaseline | null>(seenBaselineKey, null)
    const lastSeenToken = this.store.get<string>(seenKey, '')
    const seenToken = run ? `${run}::${reportId}` : reportId
    const hasPriorBaseline = Boolean(rawNotifiedPrev || rawSeenPrev)
    const prevRun = rawSeenPrev?.run ?? rawNotifiedPrev?.run ?? ''
    const runSwitched = hasPriorBaseline && Boolean(run || prevRun) && run !== prevRun
    if (
      !runSwitched &&
      (lastSeenToken === seenToken || (rawNotifiedPrev && rawNotifiedPrev.id === reportId))
    ) {
      return false
    }

    const prev = runSwitched ? null : rawNotifiedPrev
    const rosterPrev = runSwitched ? null : (rawSeenPrev ?? rawNotifiedPrev)

    const reasons: string[] = []
    if (!prev || !rosterPrev) {
      const eligibleFirstWake = runSwitched
        ? until > 0
          ? now < until
          : at > 0 && now - at <= 270 * 60_000
        : at > 0 && now - at <= 10 * 60_000
      if (eligibleFirstWake) {
        reasons.push(
          runSwitched && run
            ? `切换新隔离期(${run})首份全局战略剧本 (${stance})`
            : `首次发布全局战略剧本 (${stance})`,
        )
      }
    } else {
      if (rosterPrev.stance !== nextBaseline.stance) {
        reasons.push(`全局姿态切换 ${rosterPrev.stance} → ${nextBaseline.stance}`)
      }
      if (
        rosterPrev.directionalBias &&
        nextBaseline.directionalBias &&
        rosterPrev.directionalBias !== 'UNKNOWN' &&
        nextBaseline.directionalBias !== 'UNKNOWN' &&
        rosterPrev.directionalBias !== nextBaseline.directionalBias
      ) {
        reasons.push(`全局方向偏向切换 ${rosterPrev.directionalBias} → ${nextBaseline.directionalBias}`)
      }
      if (
        rosterPrev.entryPermission &&
        nextBaseline.entryPermission &&
        rosterPrev.entryPermission !== 'UNKNOWN' &&
        nextBaseline.entryPermission !== 'UNKNOWN' &&
        rosterPrev.entryPermission !== nextBaseline.entryPermission
      ) {
        reasons.push(`全局入场许可切换 ${rosterPrev.entryPermission} → ${nextBaseline.entryPermission}`)
      }
      if (rosterPrev.primarySymbols.join(',') !== nextBaseline.primarySymbols.join(',')) {
        reasons.push(
          `首选主攻切换 [${rosterPrev.primarySymbols.join(',') || '无'}] → [${nextBaseline.primarySymbols.join(',') || '无'}]`,
        )
      }
      const prevWatchList = (rosterPrev.watchSymbols ?? []).filter(
        (s: string) => !rosterPrev.primarySymbols.includes(s) && !rosterPrev.avoidSymbols.includes(s),
      )
      const newlyAddedWatch = watchSymbols.filter(
        (s: string) => !prevWatchList.includes(s) && !rosterPrev.primarySymbols.includes(s),
      )
      if (newlyAddedWatch.length > 0) {
        reasons.push(`新增次选观察标的: ${newlyAddedWatch.join(',')}`)
      }
      const rootSignalSyms = new Set(
        this.listHooks({ env, accountKey, status: 'active' })
          .filter((x) => !x.planId && x.priority === 'SIGNAL')
          .map((x) => x.symbol),
      )
      const newlyAvoidedActiveSignals = nextBaseline.avoidSymbols.filter(
        (s) => rootSignalSyms.has(s) && !rosterPrev.avoidSymbols.includes(s),
      )
      if (newlyAvoidedActiveSignals.length > 0) {
        reasons.push(`现有哨兵标的转入禁做避雷: ${newlyAvoidedActiveSignals.join(',')}`)
      }
      const newlyAvoidedWorkingEntries = nextBaseline.avoidSymbols.filter(
        (s) => workingEntrySymsSet.has(s) && !rosterPrev.avoidSymbols.includes(s),
      )
      if (newlyAvoidedWorkingEntries.length > 0) {
        reasons.push(`在途未成挂单标的转入禁做避雷: ${newlyAvoidedWorkingEntries.join(',')}`)
      }
      const prevInvalid = rosterPrev.invalidatedSymbols ?? []
      const newlyInvalidatedOpenPositions = (nextBaseline.invalidatedSymbols ?? []).filter(
        (s) => openPositionSymsSet.has(s) && !prevInvalid.includes(s),
      )
      if (newlyInvalidatedOpenPositions.length > 0) {
        reasons.push(`在途持仓主线已收盘证伪(INVALIDATED): ${newlyInvalidatedOpenPositions.join(',')}`)
      }
      const prevCancelPending = rosterPrev.cancelPendingSymbols ?? []
      const newlyCanceledWorkingEntries = (nextBaseline.cancelPendingSymbols ?? []).filter(
        (s) => workingEntrySymsSet.has(s) && !prevCancelPending.includes(s),
      )
      if (newlyCanceledWorkingEntries.length > 0) {
        reasons.push(`在途未成挂单建议撤除(pendingEntry=CANCEL): ${newlyCanceledWorkingEntries.join(',')}`)
      }
      const newlyReviewWorkingEntries = Array.from(workingEntrySymsSet)
        .filter((s) => {
          const prevPe = String(rosterPrev.playbooks?.[s]?.pendingEntry || 'UNKNOWN').toUpperCase()
          const nextPe = String(nextBaseline.playbooks?.[s]?.pendingEntry || 'UNKNOWN').toUpperCase()
          return nextPe === 'REVIEW' && prevPe !== 'REVIEW' && prevPe !== 'CANCEL'
        })
        .sort()
      if (newlyReviewWorkingEntries.length > 0) {
        reasons.push(`在途未成挂单需复核(pendingEntry=REVIEW): ${newlyReviewWorkingEntries.join(',')}`)
      }

      const checkPlaybookShift = (sym: string, roleLabel: '主攻' | '次选') => {
        const cat0 = rosterPrev.playbooks?.[sym]
        const num0 = prev.playbooks?.[sym] ?? cat0
        const p1 = nextBaseline.playbooks?.[sym]
        if (!cat0 || !num0 || !p1) return
        if (cat0.bias !== p1.bias) {
          reasons.push(`${sym} ${roleLabel}方向切换 ${cat0.bias} → ${p1.bias}`)
          return
        }
        if (cat0.engine !== p1.engine) {
          reasons.push(`${sym} 推荐战术切换 ${cat0.engine} → ${p1.engine}`)
          return
        }
        if (
          cat0.newEntry &&
          p1.newEntry &&
          cat0.newEntry !== 'UNKNOWN' &&
          p1.newEntry !== 'UNKNOWN' &&
          cat0.newEntry !== p1.newEntry
        ) {
          reasons.push(`${sym} ${roleLabel}新仓许可切换 ${cat0.newEntry} → ${p1.newEntry}`)
          return
        }
        const midDrift =
          num0.zoneMid != null && p1.zoneMid != null && num0.zoneMid > 0
            ? (Math.abs(p1.zoneMid - num0.zoneMid) / num0.zoneMid) * 10_000
            : 0
        const lowDrift =
          num0.zoneLow != null && p1.zoneLow != null && num0.zoneLow > 0
            ? (Math.abs(p1.zoneLow - num0.zoneLow) / num0.zoneLow) * 10_000
            : 0
        const highDrift =
          num0.zoneHigh != null && p1.zoneHigh != null && num0.zoneHigh > 0
            ? (Math.abs(p1.zoneHigh - num0.zoneHigh) / num0.zoneHigh) * 10_000
            : 0
        const maxDrift = Math.max(midDrift, lowDrift, highDrift)
        if (maxDrift >= 20) {
          const fromLabel =
            num0.zoneLow != null && num0.zoneHigh != null && num0.zoneLow !== num0.zoneHigh
              ? `${num0.zoneLow}–${num0.zoneHigh}`
              : String(num0.zoneMid)
          const toLabel =
            p1.zoneLow != null && p1.zoneHigh != null && p1.zoneLow !== p1.zoneHigh
              ? `${p1.zoneLow}–${p1.zoneHigh}`
              : String(p1.zoneMid)
          reasons.push(`${sym} 伏击价格带位移 ${Math.round(maxDrift)}bps (${fromLabel} → ${toLabel})`)
          return
        }
        const sweepDrift = computeKeyPriceHausdorffBps(num0.sweepPrices, p1.sweepPrices)
        if (sweepDrift >= 20) {
          reasons.push(
            `${sym} 必扫触发线位移 ${Math.round(sweepDrift)}bps ([${(num0.sweepPrices ?? []).join(',')}] → [${(p1.sweepPrices ?? []).join(',')}])`,
          )
          return
        }
        const reclaimDrift = computeKeyPriceHausdorffBps(num0.reclaimPrices, p1.reclaimPrices)
        if (reclaimDrift >= 20) {
          reasons.push(
            `${sym} 收回确认线位移 ${Math.round(reclaimDrift)}bps ([${(num0.reclaimPrices ?? []).join(',')}] → [${(p1.reclaimPrices ?? []).join(',')}])`,
          )
          return
        }
        const keyPriceDrift = computeKeyPriceHausdorffBps(num0.keyPrices, p1.keyPrices)
        if (keyPriceDrift >= 20) {
          reasons.push(
            `${sym} 关键触发价位移 ${Math.round(keyPriceDrift)}bps ([${(num0.keyPrices ?? []).join(',')}] → [${(p1.keyPrices ?? []).join(',')}])`,
          )
        }
      }

      for (const sym of nextBaseline.primarySymbols) {
        if (!rosterPrev.primarySymbols.includes(sym)) continue
        checkPlaybookShift(sym, '主攻')
      }
      for (const sym of watchSymbols) {
        if (!prevWatchList.includes(sym) && !rosterPrev.primarySymbols.includes(sym)) continue
        checkPlaybookShift(sym, '次选')
      }
    }

    // Independent pre-early-return routing for open-position Plan Subagents (`PLAN_INTEL_DIRECTIVE_UPDATE`):
    // Always compares against `rosterPrev` (never `rawNotifiedPrev`) and dedupes per `(planId, seenToken)`
    // so `UPDATE_VIEW` target shifts or open-position `invalidZone` moves reach the 1:1 Plan Subagent even when
    // Lead's `reasons.length === 0`, without ever double-firing on retries or subsequent unchanged reports!
    let dispatchedPlanIntel = false
    const hasSubagentHost = Boolean(this.hostCtx?.get?.('subagents')?.startActivation)
    if (!runSwitched && rosterPrev && hasSubagentHost) {
      for (const p of activePlans) {
        const netOpenPos = Number(p.filledQty || 0) - Number(p.closedQty || 0)
        if (!(netOpenPos > 1e-12)) continue
        const planSeenKey = `lastPlanIntelSeen:${p.planId}`
        if (this.store.get<string>(planSeenKey, '') === seenToken) continue
        const prevPb = rosterPrev.playbooks?.[p.symbol]
        const nextPb = nextBaseline.playbooks?.[p.symbol]
        if (!prevPb || !nextPb) continue

        const planShiftReasons: string[] = []
        if (nextPb.thesisStatus === 'INVALIDATED' && prevPb.thesisStatus !== 'INVALIDATED') {
          planShiftReasons.push(`${p.symbol} 研报主线证伪 (thesisStatus=INVALIDATED)`)
        } else if (
          nextPb.thesisStatus === 'WEAKENING' &&
          prevPb.thesisStatus !== 'WEAKENING' &&
          prevPb.thesisStatus !== 'INVALIDATED'
        ) {
          planShiftReasons.push(`${p.symbol} 研报动能转弱 (thesisStatus=WEAKENING)`)
        }
        if (prevPb.bias && nextPb.bias && prevPb.bias !== nextPb.bias) {
          planShiftReasons.push(`${p.symbol} 研报方向切换 ${prevPb.bias} → ${nextPb.bias}`)
        }
        if (prevPb.newEntry === 'ALLOW' && (nextPb.newEntry === 'WAIT' || nextPb.newEntry === 'BLOCK')) {
          planShiftReasons.push(`${p.symbol} 研报撤回开仓许可 (${prevPb.newEntry} → ${nextPb.newEntry})`)
        } else if (
          nextBaseline.outcome === 'WITHDRAW' &&
          nextBaseline.trigger !== 'TARGET_HIT' &&
          (rosterPrev.outcome !== 'WITHDRAW' || rosterPrev.trigger === 'TARGET_HIT') &&
          (nextPb.newEntry === 'WAIT' || nextPb.newEntry === 'BLOCK')
        ) {
          planShiftReasons.push(
            `${p.symbol} 研报转为非目标命中退潮型撤回许可 (trigger=${nextBaseline.trigger || 'UNKNOWN'}, outcome=WITHDRAW)`,
          )
        }
        const prevInv = String(prevPb.invalidZone || '').trim()
        const nextInv = String(nextPb.invalidZone || '').trim()
        if (nextInv && prevInv !== nextInv) {
          planShiftReasons.push(`${p.symbol} 研报认错防守线更新: ${nextInv}`)
        }
        const prevTgt = String(prevPb.targetZone || '').trim()
        const nextTgt = String(nextPb.targetZone || '').trim()
        if (nextTgt && prevTgt !== nextTgt) {
          planShiftReasons.push(`${p.symbol} 研报目标路径更新: ${nextTgt}`)
        }
        const sideWeightKey = p.side === 'LONG' ? 'bullish' : 'bearish'
        const prevSideW = rosterPrev.scenarioWeights?.[sideWeightKey]
        const nextSideW = nextBaseline.scenarioWeights?.[sideWeightKey]
        if (prevSideW != null && nextSideW != null) {
          if (prevSideW >= 42 && nextSideW < 42) {
            planShiftReasons.push(`同向主剧本权重跌破 42% (${prevSideW}% → ${nextSideW}%)`)
          } else if (prevSideW >= 45 && nextSideW < 45) {
            planShiftReasons.push(`同向主剧本权重跌破 45% (${prevSideW}% → ${nextSideW}%)`)
          } else if (prevSideW >= 50 && nextSideW < 50) {
            planShiftReasons.push(`同向主剧本权重跌破 50% (${prevSideW}% → ${nextSideW}%)`)
          } else if (prevSideW - nextSideW >= 8) {
            planShiftReasons.push(`同向主剧本权重显著回落 (${prevSideW}% → ${nextSideW}%)`)
          }
        }
        if (planShiftReasons.length === 0) continue

        const planRootSid = String(p.sessionId || '').trim() || this.resolveTargetSessionId(env, accountKey)
        if (!planRootSid && !p.managerSessionId) continue

        this.store.set(planSeenKey, seenToken)
        this.enqueueWakeup({
          env,
          accountKey,
          sessionId: planRootSid,
          planId: p.planId,
          priority: 'TRADE',
          summary: `[持仓研报更新] ${p.symbol} ${p.side} · ${planShiftReasons[0]}`,
          detail: {
            event: 'PLAN_INTEL_DIRECTIVE_UPDATE',
            reportId,
            trigger: nextBaseline.trigger ?? null,
            outcome: nextBaseline.outcome ?? null,
            scenarioWeights: nextBaseline.scenarioWeights ?? null,
            prevScenarioWeights: rosterPrev.scenarioWeights ?? null,
            planId: p.planId,
            symbol: p.symbol,
            side: p.side,
            openQty: Number(netOpenPos.toFixed(8)),
            avgEntryPrice: p.avgEntryPrice,
            stopLossPrice: p.stopLossPrice,
            takeProfitPrice: p.takeProfitPrice,
            directionalBias: nextBaseline.directionalBias,
            stance: nextBaseline.stance,
            confidence: nextBaseline.confidence,
            verdict: nextBaseline.verdict,
            reasons: planShiftReasons,
            prevPlaybook: prevPb,
            nextPlaybook: nextPb,
          },
        })
        dispatchedPlanIntel = true
      }
    }

    if (reasons.length === 0) {
      // Always advance `seenBaselineKey` (roster memory) and `seenKey`, while keeping `storeKey` (`lastIntelDirective`)
      // anchored at the last notified numeric zone so cumulative <20bp drifts still wake Lead AND WATCH->AVOID->WATCH wakes on return!
      this.store.set(seenKey, seenToken)
      this.store.set(seenBaselineKey, nextBaseline)
      if (!prev) {
        this.store.set(storeKey, nextBaseline)
      }
      return dispatchedPlanIntel
    }

    const targetSid = this.resolveTargetSessionId(env, accountKey)
    if (!targetSid) {
      // Defer both baseline and seenKey persistence until a Lead session attaches so the shift notice is retried
      this.lastCheckedDirectiveStat.delete(cacheKey)
      return false
    }

    const openPositionSymbols = Array.from(openPositionSymsSet).sort()
    const workingEntryPlanSymbols = Array.from(workingEntrySymsSet).sort()
    const allActivePlanSymbols = Array.from(new Set([...openPositionSymbols, ...workingEntryPlanSymbols])).sort()
    const inFlightProtectedSymbols = openPositionSymbols.filter(
      (s) => !(nextBaseline.invalidatedSymbols ?? []).includes(s),
    )

    this.store.set(storeKey, nextBaseline)
    this.store.set(seenBaselineKey, nextBaseline)
    this.store.set(seenKey, seenToken)
    this.enqueueWakeup({
      env,
      accountKey,
      sessionId: targetSid,
      planId: '',
      priority: 'SIGNAL',
      summary: `[全局判断切换] ${nextBaseline.stance}(${nextBaseline.confidence}) · 主攻[${nextBaseline.primarySymbols.join(',') || '观望'}] · ${reasons[0]}`,
      detail: {
        event: 'INTEL_DIRECTIVE_SHIFT',
        reportId,
        marketState: nextBaseline.marketState,
        directionalBias: nextBaseline.directionalBias,
        entryPermission: nextBaseline.entryPermission,
        stance: nextBaseline.stance,
        confidence: nextBaseline.confidence,
        stanceDwellMinutes: nextBaseline.stanceDwellMinutes,
        primarySymbols: nextBaseline.primarySymbols,
        avoidSymbols: nextBaseline.avoidSymbols,
        invalidatedSymbols: nextBaseline.invalidatedSymbols ?? [],
        cancelPendingSymbols: nextBaseline.cancelPendingSymbols ?? [],
        openPositionSymbols,
        workingEntryPlanSymbols,
        inFlightProtectedSymbols,
        riskSeparationGuide:
          'newEntry/AVOID 仅约束新开仓；workingEntryPlanSymbols（0成交预埋单或未成剩余梯队子单）可按 pendingEntry 及时复核撤单；openPositionSymbols（已有实际成交持仓）严禁单纯因 newEntry 降级盲目砍仓，按 activePlanPlaybooks 中的 thesisStatus 与原论点五阶段逻辑管理。',
        reasons,
        verdict: nextBaseline.verdict,
        primaryPlaybooks: Object.fromEntries(
          nextBaseline.primarySymbols
            .filter((s) => Boolean(nextBaseline.playbooks[s]))
            .map((s) => [s, nextBaseline.playbooks[s]]),
        ),
        activePlanPlaybooks: Object.fromEntries(
          allActivePlanSymbols
            .filter((s) => Boolean(nextBaseline.playbooks[s]))
            .map((s) => [s, nextBaseline.playbooks[s]]),
        ),
      },
    })
    return true
  }

  /**
   * P1-2: Prevent pending non-CRITICAL wakeups from a previous environment (e.g. Paper) from waking the session
   * after the user switches authorization mode (e.g. to Live or Manual).
   */
  pauseInactiveEnvOutbox(activeMode: 'manual' | 'paper' | 'live', activeAccountKey?: string): number {
    for (const [bucketKey, timer] of this.coalesceTimers.entries()) {
      if (activeMode === 'manual' || !bucketKey.startsWith(`${activeMode}:${activeAccountKey ?? ''}`)) {
        clearTimeout(timer)
        this.coalesceTimers.delete(bucketKey)
      }
    }
    if (activeMode === 'manual') {
      const res = this.store.db
        .prepare(
          `UPDATE hook_outbox
           SET status='paused_env', last_error='已切换至手动确认模式，挂起原环境待发送唤醒'
           WHERE status='pending' AND priority != 'CRITICAL'`,
        )
        .run()
      return Number(res.changes ?? 0)
    }
    const res = this.store.db
      .prepare(
        `UPDATE hook_outbox
         SET status='paused_env', last_error='交易环境已切换，挂起非当前环境待发送唤醒'
         WHERE status='pending' AND priority != 'CRITICAL'
           AND (env != ? OR (? != '' AND account_key != ?))`,
      )
      .run(activeMode, activeAccountKey || '', activeAccountKey || '')
    return Number(res.changes ?? 0)
  }

  private runInLane(laneKey: string, work: () => Promise<void>): Promise<void> {
    const prev = this.laneLocks.get(laneKey) ?? Promise.resolve()
    const tracked: Promise<void> = prev
      .catch(() => {})
      .then(() => (this.stopped ? undefined : work()))
      .finally(() => {
        if (this.laneLocks.get(laneKey) === tracked) {
          this.laneLocks.delete(laneKey)
        }
      })
    this.laneLocks.set(laneKey, tracked)
    return tracked
  }

  private async deliverSingleOutboxRow(row: any): Promise<void> {
    if (this.stopped || !this.hostCtx) return
    const id = String(row.id)
    // Re-verify row is still pending in SQLite in case environment switched while queued in lane
    let freshRow: any
    try {
      freshRow = this.store.db.prepare(`SELECT * FROM hook_outbox WHERE id=?`).get(id)
    } catch {
      return
    }
    if (!freshRow || freshRow.status !== 'pending') return
    row = freshRow

    const rowEnv = row.env === 'live' ? 'live' : 'paper'
    const rowAccountKey = String(row.account_key || '')
    let sessionId = String(row.session_id || '')
    if (!sessionId) {
      sessionId = this.resolveTargetSessionId(rowEnv, rowAccountKey)
      if (!sessionId) return
      this.store.db.prepare(`UPDATE hook_outbox SET session_id=? WHERE id=?`).run(sessionId, id)
    }

    // P1-2: Never deliver non-CRITICAL notifications across a switched/inactive trading environment!
    const rowPrio = String(row.priority || 'SIGNAL') as HookPriority
    const curMode = this.risk.config.mode
    const expectedAccKey =
      curMode === 'live' ? 'live:uid:' + (this.risk.config.boundLiveUid || 'unbound') : 'paper:default'
    if (
      rowPrio !== 'CRITICAL' &&
      (curMode === 'manual' || rowEnv !== curMode || rowAccountKey !== expectedAccKey)
    ) {
      this.store.db
        .prepare(
          `UPDATE hook_outbox SET status='paused_env', last_error='交易环境已切换，取消跨环境唤醒投递' WHERE id=?`,
        )
        .run(id)
      this.syncMirroredOutboxRow(id)
      return
    }

    const archivedIds: string[] = this.hostCtx.get?.('workspaceRegistry')?.archivedSessionIds ?? []
    if (Array.isArray(archivedIds) && archivedIds.includes(sessionId)) {
      if (rowPrio === 'CRITICAL' || rowPrio === 'TRADE') {
        const fallbackSid = this.resolveTargetSessionId(rowEnv, rowAccountKey)
        if (fallbackSid && !archivedIds.includes(fallbackSid)) {
          sessionId = fallbackSid
          this.store.db.prepare(`UPDATE hook_outbox SET session_id=? WHERE id=?`).run(sessionId, id)
          let migPlanId = String(row.plan_id || '').trim()
          if (!migPlanId) {
            try {
              const arr = JSON.parse(String(row.items_json || '[]'))
              if (Array.isArray(arr) && arr[0]?.planId) migPlanId = String(arr[0].planId).trim()
            } catch {}
          }
          if (migPlanId) {
            this.plans?.setPlanLeadSession?.(migPlanId, sessionId)
          }
        } else {
          this.store.db
            .prepare(`UPDATE hook_outbox SET status='paused_archived', last_error='目标会话已归档' WHERE id=?`)
            .run(id)
          this.syncMirroredOutboxRow(id)
          return
        }
      } else {
        this.store.db
          .prepare(`UPDATE hook_outbox SET status='paused_archived', last_error='目标会话已归档' WHERE id=?`)
          .run(id)
        this.syncMirroredOutboxRow(id)
        return
      }
    }

    let messageId = String(row.message_id || '')
    if (!messageId) {
      messageId = randomUUID()
      this.store.db.prepare(`UPDATE hook_outbox SET message_id=? WHERE id=?`).run(messageId, id)
    }

    const rowPlanId = String(row.plan_id || '').trim()
    let parsedItems: Dict[] = []
    try {
      const raw = JSON.parse(String(row.items_json || '[]'))
      if (Array.isArray(raw)) parsedItems = raw
    } catch {}

    try {
      // Per-plan 1:1 resident Subagent direct routing (0 cross-plan queueing, 0 Lead wakeup tokens!)
      if (rowPlanId && !shouldRouteOutboxToLead(rowPlanId, rowPrio, parsedItems)) {
        this.store.db.prepare(`UPDATE hook_outbox SET status='delivering' WHERE id=?`).run(id)
        try {
          const subRes = await this.subagents.deliverOutboxToPlanSubagent({
            outboxId: id,
            messageId,
            planId: rowPlanId,
            env: rowEnv,
            accountKey: rowAccountKey,
            sessionId,
            priority: rowPrio,
            summary: String(row.summary || ''),
            payload: String(row.payload),
            items: parsedItems,
          })
          if (subRes.delivered) {
            if (this.stopped) return
            const deliveredAt = Date.now()
            this.store.db
              .prepare(`UPDATE hook_outbox SET status='delivered', delivered_at=?, last_error='' WHERE id=?`)
              .run(deliveredAt, id)
            this.syncMirroredOutboxRow(id)
            return
          }
          // `subRes.delivered === false` (no host subagents service or plan missing) -> fall through to Lead delivery!
        } catch (subErr) {
          // For CRITICAL risk windows or repeated subagent delivery failure, fall back to Lead immediately so urgent trade duties never stall!
          if (rowPrio !== 'CRITICAL' && Number(row.attempts ?? 0) < 1) {
            throw subErr
          }
        }
      }

      let agent = this.hostCtx.get?.('agents')?.get?.(sessionId)
      if (!agent) {
        const controller = this.hostCtx.get?.('sessionController')
        if (!controller?.resolveAgent) {
          throw Error('宿主未挂载 sessionController 或 agents 服务')
        }
        const resolved = await controller.resolveAgent(sessionId)
        if (!resolved || 'error' in resolved || !resolved.agent) {
          throw Error(String(resolved?.error?.message ?? resolved?.error ?? '恢复目标会话失败'))
        }
        agent = resolved.agent
      }

      // Graded busy-session deferral: keep low-priority SIGNAL/RESEARCH queued & coalescing while the session is mid-turn,
      // while CRITICAL and TRADE penetrate immediately with zero delay.
      if (
        (rowPrio === 'SIGNAL' || rowPrio === 'RESEARCH') &&
        typeof agent?.status === 'string' &&
        agent.status !== 'idle'
      ) {
        this.store.db.prepare(`UPDATE hook_outbox SET status='pending' WHERE id=?`).run(id)
        return
      }

      this.store.db.prepare(`UPDATE hook_outbox SET status='delivering' WHERE id=?`).run(id)

      // Non-blocking DSH TokenMeter telemetry soft hint (never drops or throttles wakeups!)
      const tok = this.readSessionTokenTelemetry(sessionId, agent.session)
      let finalText = String(row.payload)
      if (tok && (tok.pressureTokens != null || tok.totalTokens != null)) {
        const used = tok.pressureTokens ?? tok.totalTokens ?? 0
        const winPart = tok.contextWindow ? ` / ${tok.contextWindow} (${tok.ratioPct ?? '?'}%)` : ''
        const softHint =
          tok.ratioPct != null && tok.ratioPct >= 75
            ? ' · 软提示：当前会话上下文占用较高，空闲时可考虑 /compact 压缩上下文'
            : ''
        finalText += `\n[会话上下文遥测] ~${used} Tokens${winPart}${softHint}`
      }

      const message = deepFreeze({
        id: messageId,
        role: 'user',
        content: [{ type: 'text', text: finalText }],
        source: {
          kind: 'crypto-hook',
          form: 'notice',
          summary: String(row.summary).slice(0, 120),
        },
      })

      // Idempotent inbox check (prevents duplicate queueing when a previous attempt queued into memory but flush() returned false)
      const inboxNextTurn: readonly any[] = agent.inbox?.nextTurn ?? agent.inbox?.['next-turn'] ?? []
      const inboxNextStep: readonly any[] = agent.inbox?.nextStep ?? agent.inbox?.['next-step'] ?? []
      const alreadyInInbox =
        inboxNextTurn.some((m) => m?.id === messageId) || inboxNextStep.some((m) => m?.id === messageId)

      if (alreadyInInbox) {
        if (agent.status === 'idle' && typeof agent.inbox?.remove === 'function') {
          agent.inbox.remove(messageId)
          agent.followup(message)
        }
      } else {
        // Busy-turn ZONE_LADDER slice coalescing in DSH host inbox:
        // DSH `inbox.claim('next-turn')` pops 1 message per turn. If Lead is currently mid-turn (`status !== 'idle'`)
        // and `inbox.nextTurn` already holds an unclaimed `PLAN_PROTECTED` message for this exact `planId`,
        // replace it in-place via DSH native `agent.inbox.replace` with the latest cumulative `filledQty` & `avgEntryPrice`
        // so 3 staggered ladder fills (e.g. 0s / 5s / 35s) collapse into 1 post-turn wakeup instead of 3 separate 170k-token turns!
        let replacedQueuedProtected = false
        const incomingProtPlanId =
          parsedItems.length === 1 && String(parsedItems[0]?.event || '') === 'PLAN_PROTECTED'
            ? String(parsedItems[0]?.planId || '').trim()
            : ''
        if (
          incomingProtPlanId &&
          typeof agent?.status === 'string' &&
          agent.status !== 'idle' &&
          typeof agent.inbox?.replace === 'function'
        ) {
          for (let i = inboxNextTurn.length - 1; i >= 0; i--) {
            const qMsg = inboxNextTurn[i]
            if (!qMsg?.id || qMsg.id === messageId || qMsg?.source?.kind !== 'crypto-hook') continue
            const qItems = this.extractOutboxItemsFromText(String(qMsg?.content?.[0]?.text || ''))
            if (
              qItems &&
              qItems.length === 1 &&
              String(qItems[0]?.event || '') === 'PLAN_PROTECTED' &&
              String(qItems[0]?.planId || '').trim() === incomingProtPlanId
            ) {
              if (agent.inbox.replace(qMsg.id, message) === true) {
                replacedQueuedProtected = true
              }
              break
            }
          }
        }
        if (!replacedQueuedProtected) {
          agent.followup(message)
        }
      }

      // P1-6: Fail-closed persistence confirmation whenever agent.session exists!
      const sessionsSvc = this.hostCtx.get?.('sessions')
      if (agent.session) {
        if (!sessionsSvc || typeof sessionsSvc.flush !== 'function') {
          throw Error('宿主未提供 sessions.flush 持久化确认服务')
        }
        const flushed = await sessionsSvc.flush(agent.session)
        if (flushed !== true) throw Error('Session 持久化未确认落盘 (flush=false / 未返回严格 true)')
      }

      if (this.stopped) return
      const deliveredAt = Date.now()
      this.store.db
        .prepare(`UPDATE hook_outbox SET status='delivered', delivered_at=?, last_error='' WHERE id=?`)
        .run(deliveredAt, id)
      this.syncMirroredOutboxRow(id)
    } catch (err) {
      if (this.stopped) return
      const attempts = Number(row.attempts ?? 0) + 1
      const errText = String((err as Error).message || err).slice(0, 300)
      try {
        if (attempts >= 12) {
          this.store.db
            .prepare(`UPDATE hook_outbox SET status='dead_letter', attempts=?, last_error=? WHERE id=?`)
            .run(attempts, errText, id)
          this.syncMirroredOutboxRow(id)
        } else {
          const backoffMs = Math.min(60_000, 1500 * 2 ** Math.min(6, attempts - 1))
          this.store.db
            .prepare(`UPDATE hook_outbox SET status='pending', attempts=?, next_retry_at=?, last_error=? WHERE id=?`)
            .run(attempts, Date.now() + backoffMs, errText, id)
        }
      } catch {}
    }
  }

  async processOutbox(now = Date.now()): Promise<void> {
    if (!this.hostCtx || this.stopped) return

    for (let pass = 0; pass < 2; pass++) {
      if (!this.hostCtx || this.stopped) return
      let due: any[] = []
      try {
        due = this.store.db
          .prepare(
            `SELECT * FROM hook_outbox
             WHERE status='pending' AND next_retry_at <= ?
             ORDER BY CASE priority WHEN 'CRITICAL' THEN 0 WHEN 'TRADE' THEN 1 WHEN 'SIGNAL' THEN 2 ELSE 3 END ASC, created_at ASC
             LIMIT 20`,
          )
          .all(now) as any[]
      } catch {
        return
      }

      const hasSubagentHost = Boolean(this.hostCtx?.get?.('subagents')?.startActivation)
      const newlyScheduled: Promise<void>[] = []
      for (const row of due) {
        const id = String(row.id)
        if (this.inFlightRowPromises.has(id)) continue
        const pid = String(row.plan_id || '').trim()
        const laneKey = hasSubagentHost && pid ? `plan:${pid}` : `lead:${String(row.session_id || '')}`
        const task = this.runInLane(laneKey, () => this.deliverSingleOutboxRow(row)).finally(() => {
          this.inFlightRowPromises.delete(id)
        })
        this.inFlightRowPromises.set(id, task)
        newlyScheduled.push(task)
      }

      const activePromises = [...this.inFlightRowPromises.values()]
      if (!activePromises.length) return
      const hadPreExisting = activePromises.length > newlyScheduled.length
      await Promise.all(activePromises)
      if (!hadPreExisting) return
    }
  }

  shutdown() {
    this.stopped = true
    this.subagents.shutdown()
    for (const t of this.bootstrapTimers.values()) clearTimeout(t)
    this.bootstrapTimers.clear()
    for (const t of this.coalesceTimers.values()) clearTimeout(t)
    this.coalesceTimers.clear()
    for (const key of this.activePins.values()) {
      try {
        this.feeds.unpinDetail(key)
      } catch {}
    }
    this.activePins.clear()
    this.episodeHooksBySymbol.clear()
    this.episodeLastPersistedAt.clear()
  }
}
