import { requestLimits } from '../shared/requestLimits'
import { Decimal } from 'decimal.js'
import type { Store } from './store'
import type { Feeds } from '../market/feeds'
import type { RiskGuard } from './riskGuard'
import { ExchangeError } from './catalog'
import { check, contractConfig, rows, type Gateway } from './rules'
import { utc8DayKey, utc8DayStartMs } from './riskGuard'
import type { Dict } from '../shared/model'

export type UmPosition = {
  symbol: string
  side: 'LONG' | 'SHORT'
  qty: string
  entryPrice: number
  markPrice: number
  unrealizedPnl: number
  leverage: number
  mfeUsdt?: number
  maeUsdt?: number
}

export type UmOrderTradeFill = {
  tradeId: string
  qty: string
  price: string
  quoteQty: string
  realizedPnl: string
  feeUsdt: string
  hasExplicitPnl?: boolean
  isMaker?: boolean
}

export type UmOrder = {
  symbol: string
  orderId: string
  clientOrderId: string
  isAlgo: boolean
  side: 'BUY' | 'SELL'
  positionSide: 'BOTH' | 'LONG' | 'SHORT'
  type: string
  timeInForce?: string
  isMaker?: boolean
  status: 'NEW' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELED' | 'EXPIRED' | string
  origQty: string
  executedQty: string
  avgPrice: string
  price: string
  stopPrice: string
  reduceOnly: boolean
  updateTime: number
  cumQuote?: string
  feeUsdt?: string
  realizedPnl?: string
  fills?: UmOrderTradeFill[]
  posMfeUsdt?: number
  posMaeUsdt?: number
}

export type UmOrderEvent = {
  env: 'paper' | 'live'
  accountKey: string
  symbol: string
  orderId: string
  clientOrderId: string
  isAlgo: boolean
  side: 'BUY' | 'SELL'
  positionSide: 'BOTH' | 'LONG' | 'SHORT'
  orderType: string
  timeInForce?: string
  isMaker?: boolean
  status:
    | 'NEW'
    | 'PARTIALLY_FILLED'
    | 'FILLED'
    | 'CANCELED'
    | 'EXPIRED'
    | 'REJECTED'
    | 'TRIGGERING'
    | 'TRIGGERED'
    | 'FINISHED'
  origQty: string
  executedQty: string
  avgPrice: string
  price: string
  stopPrice: string
  reduceOnly: boolean
  realizedPnl: string
  feeUsdt: string
  eventTime: number
  tradeId?: string
  executionType?: string
  lastFilledQty?: string
  lastFilledPrice?: string
  cumQuote?: string
  hasExplicitPnl?: boolean
  posMfeUsdt?: number
  posMaeUsdt?: number
}

export type UmMarketQuote = {
  symbol: string
  quoteAsset?: string
  marginAsset?: string
  markPrice: number
  bidPrice: number
  askPrice: number
  lastPrice: number
  quoteTs: number
  fundingRate?: number
  nextFundingTime?: number
  oi?: number
  stepSize: string
  tickSize: string
  minQty: string
  minNotional: number
  rulesVerified?: boolean
}

export type UmAssetBalance = {
  asset: string
  walletBalance: number
  availableBalance: number
  crossWalletBalance?: number
  crossUnPnl?: number
  marginAvailable?: boolean
}

export type UmAccountSnapshot = {
  env: 'paper' | 'live'
  accountKey: string
  equityUsdt: number
  availableUsdt: number
  unrealizedPnlUsdt: number
  realizedTodayUsdt: number
  dailyNetPnlUsdt: number
  hedgeMode: boolean
  multiAssetsMargin?: boolean
  marginAsset?: string
  assets?: Record<string, UmAssetBalance>
  defaultLeverage: number
  positions: UmPosition[]
  openOrders: UmOrder[]
  openAlgoOrders: UmOrder[]
}

const ACCOUNT_READ_TIMEOUT_MS = 12_000
type SnapshotOptions = {
  includeDailyPnl?: boolean
  includeOpenOrders?: boolean
  urgent?: boolean
  requireAlgoOrders?: boolean
}
type ProtectionPositions = { positions: UmPosition[]; current: () => boolean }

export interface UmExecutionPort {
  readonly accountRevision?: number
  readonly orderRevision?: number
  getProtectionPositions?(symbol: string): Promise<ProtectionPositions>
  readonly env: 'paper' | 'live'
  accountKey(): string
  getMarketQuote(symbol: string): Promise<UmMarketQuote>
  getAccountSnapshot(symbol?: string, opts?: SnapshotOptions): Promise<UmAccountSnapshot>
  getSymbolLeverage(symbol: string): Promise<number>
  ensureLeverage(symbol: string, leverage: number): Promise<number>
  placeEntryOrder(req: {
    symbol: string
    side: 'BUY' | 'SELL'
    positionSide: 'BOTH' | 'LONG' | 'SHORT'
    type: 'LIMIT' | 'MARKET'
    quantity: string
    price?: string
    timeInForce?: 'GTC' | 'IOC' | 'FOK' | 'GTX'
    clientOrderId: string
  }): Promise<UmOrder>
  placeProtectionOrder(req: {
    symbol: string
    side: 'BUY' | 'SELL'
    positionSide: 'BOTH' | 'LONG' | 'SHORT'
    hedgeMode: boolean
    type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'
    triggerPrice: string
    quantity: string
    clientAlgoId: string
  }): Promise<UmOrder>
  placeReduceOrder(req: {
    symbol: string
    side: 'BUY' | 'SELL'
    positionSide: 'BOTH' | 'LONG' | 'SHORT'
    hedgeMode: boolean
    type: 'MARKET' | 'LIMIT'
    quantity: string
    price?: string
    timeInForce?: 'GTC' | 'IOC' | 'FOK' | 'GTX'
    clientOrderId: string
  }): Promise<UmOrder>
  queryOrder(req: {
    symbol: string
    clientOrderId?: string
    orderId?: string
    isAlgo?: boolean
  }): Promise<UmOrder | null>
  cancelOrder(req: {
    symbol: string
    clientOrderId?: string
    orderId?: string
    isAlgo?: boolean
  }): Promise<UmOrder>
}

export function roundToStep(value: number | string, step: string, mode: 'down' | 'nearest' = 'down'): string {
  const v = new Decimal(value)
  const s = new Decimal(step || '0.00001')
  if (!s.isFinite() || s.lte(0)) return v.toFixed()
  const units = mode === 'down' ? v.div(s).floor() : v.div(s).round()
  const decimals = Math.max(0, -Math.floor(Math.log10(s.toNumber())))
  return units.mul(s).toFixed(decimals > 12 ? 8 : decimals)
}

const REALIZED_INCOME_TYPES = new Set([
  'REALIZED_PNL',
  'COMMISSION',
  'FUNDING_FEE',
  'INSURANCE_CLEAR',
  'COMMISSION_REBATE',
  'API_REBATE',
  'FEE_RETURN',
])

export const USD_STABLE_MARGIN_ASSETS = new Set(['USDT', 'USDC', 'FDUSD', 'BFUSD', 'LDUSDT'])
export const USD_PEGGED_INCOME_ASSETS = new Set(['USDT', 'USDC', 'BNFCR', 'FDUSD', 'BFUSD', 'LDUSDT'])

export function inferUmMarginAsset(symbol: string, hint?: string): string {
  const h = String(hint || '').trim().toUpperCase()
  if (h) return h
  const baseSym = String(symbol || '').trim().toUpperCase().replace(/_\d+$/, '')
  for (const q of ['USDC', 'USDT', 'FDUSD', 'BFUSD']) {
    if (baseSym.endsWith(q) && baseSym.length > q.length) return q
  }
  return 'USDT'
}

export function resolveOrderCommissionUsdt(
  commissionRaw: unknown,
  assetRaw: unknown,
  resolveUsdPrice?: (asset: string) => number,
): string {
  let amt: Decimal
  try {
    amt = new Decimal(
      typeof commissionRaw === 'number' || typeof commissionRaw === 'string'
        ? commissionRaw
        : String(commissionRaw ?? 0),
    )
  } catch {
    return '0'
  }
  if (!amt.isFinite() || amt.isZero()) return '0'
  const asset = String(assetRaw || 'USDT').trim().toUpperCase()
  if (USD_PEGGED_INCOME_ASSETS.has(asset)) return amt.toFixed()
  if (asset === 'BNB') {
    const px = Number(resolveUsdPrice?.('BNB') ?? 0)
    if (Number.isFinite(px) && px > 0) {
      return amt.mul(px).toFixed(8).replace(/\.?0+$/, '') || '0'
    }
  }
  return '0'
}

/**
 * Strictly restricted U-margined Perpetual Live Gateway.
 * Fail-closed on account/order/income/book snapshot queries and queries exact target symbol leverage via symbolConfiguration.
 */
export class LiveUmGateway implements UmExecutionPort {
  readonly env = 'live' as const
  private rulesCache = new Map<
    string,
    {
      until: number
      quoteAsset: string
      marginAsset: string
      stepSize: string
      tickSize: string
      minQty: string
      minNotional: number
      rulesVerified?: boolean
    }
  >()
  private feedsRulesFlight: Promise<Dict[]> | null = null
  private mcpRulesFlight: Promise<Dict[]> | null = null
  private incomeFlights = new Map<string, { task: Promise<number>; timeout: number }>()
  private incomeCache: { key: string; until: number; value: number } | null = null
  private posModeCache: { uid: string; hedgeMode: boolean; until: number } | null = null
  private multiAssetCache: { uid: string; multiAssetsMargin: boolean; until: number } | null = null
  private lastKnownMultiAssets = new Map<string, boolean>()
  accountRevision = 0
  orderRevision = 0
  // Only in-flight single-symbol checks. Never reuse a completed position for a new check.
  private protectionChecks = new Map<string, { task?: Promise<ProtectionPositions> }>()
  private modeRevision = 0
  private reads = new Map<string, { task: Promise<any>; timeout: number; mode: boolean }>()
  private snapshotInFlight = new Map<string, Promise<UmAccountSnapshot>>()

  constructor(
    private readonly api: Gateway & { ready?: boolean },
    private readonly store: Store,
    private readonly feeds: Feeds,
    private readonly risk: RiskGuard,
  ) {}

  invalidateAccount(symbols?: string[], ordersChanged = true) {
    if (ordersChanged) this.orderRevision++
    if (symbols?.length) {
      for (const symbol of symbols) this.protectionChecks.delete(symbol)
    } else this.protectionChecks.clear()
    this.accountRevision++
    this.snapshotInFlight.clear()
    for (const [key, read] of this.reads) if (!read.mode) this.reads.delete(key)
  }

  invalidateIncomeCache(symbols?: string[], ordersChanged = true) {
    this.invalidateAccount(symbols, ordersChanged)
    this.incomeCache = null
    this.incomeFlights.clear()
  }

  invalidateCaches() {
    this.invalidateIncomeCache()
    this.modeRevision++
    this.reads.clear()
    this.posModeCache = null
    this.multiAssetCache = null
  }

  setCachedMultiAssetsMode(uid: string, multiAssetsMargin: boolean) {
    if (!uid) return
    this.lastKnownMultiAssets.set(uid, multiAssetsMargin)
    this.multiAssetCache = { uid, multiAssetsMargin, until: Date.now() + 300_000 }
  }

  private isKnownMultiAssetsMode(uid: string, now = Date.now()): boolean {
    if (this.multiAssetCache && this.multiAssetCache.uid === uid && this.multiAssetCache.until > now) {
      return this.multiAssetCache.multiAssetsMargin
    }
    return this.lastKnownMultiAssets.get(uid) === true
  }

  // Only coalesce identical pending reads. A caller with a shorter deadline
  // can stop waiting without aborting a shared request or starting a second one.
  private readAccount(uid: string, name: string, args: Dict, timeout: number) {
    const prefix = uid + ':' + name + ':' + (args.symbol ?? '') + ':'
    const key = prefix + timeout
    // A longer caller must not inherit a shorter request's remaining deadline.
    const existing =
      this.reads.get(key) ??
      (timeout < ACCOUNT_READ_TIMEOUT_MS ? this.reads.get(prefix + ACCOUNT_READ_TIMEOUT_MS) : undefined)
    if (existing) {
      requestLimits(this.store).count('merged')
      if (existing.timeout <= timeout) return existing.task
      let timer: ReturnType<typeof setTimeout>
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('账户核验超时')), timeout)
      })
      return Promise.race([existing.task, deadline]).finally(() => clearTimeout(timer))
    }
    const task = this.api.read('futures_usds.' + name, args, timeout)
    this.reads.set(key, { task, timeout, mode: name.endsWith('Mode') })
    const clear = () => {
      if (this.reads.get(key)?.task === task) this.reads.delete(key)
    }
    task.then(clear, clear)
    return task
  }

  private async getCachedMultiAssetsMode(uid: string, urgent = false): Promise<boolean> {
    const now = Date.now()
    if (this.multiAssetCache && this.multiAssetCache.uid === uid && this.multiAssetCache.until > now) {
      return this.multiAssetCache.multiAssetsMargin
    }
    if (!this.api.catalog.entries.has('futures_usds.getCurrentMultiAssetsMode')) {
      return this.lastKnownMultiAssets.get(uid) ?? false
    }
    const revision = this.modeRevision
    const res = await this.readAccount(
      uid,
      'getCurrentMultiAssetsMode',
      {},
      urgent ? 5000 : ACCOUNT_READ_TIMEOUT_MS,
    ).catch(() => undefined)
    check(this.modeRevision === revision, '账户模式已变化')
    if (res && [true, false, 'true', 'false'].includes(res.multiAssetsMargin)) {
      const multiAssetsMargin = String(res.multiAssetsMargin) === 'true'
      this.lastKnownMultiAssets.set(uid, multiAssetsMargin)
      this.multiAssetCache = { uid, multiAssetsMargin, until: now + 300_000 }
      return multiAssetsMargin
    }
    // Never cache transient timeouts / errors as false for 5 minutes; fall back to last verified mode (or false) and retry next snapshot.
    return this.lastKnownMultiAssets.get(uid) ?? false
  }

  private async resolveAssetUsdPrice(asset: string): Promise<number> {
    const a = asset.trim().toUpperCase()
    if (USD_PEGGED_INCOME_ASSETS.has(a)) return 1
    for (const pair of [`${a}USDT`, `${a}USDC`]) {
      const mk = Number(this.feeds.currentMark(pair)?.markPrice ?? 0)
      if (Number.isFinite(mk) && mk > 0) return mk
      const umTick = Number(this.feeds.item('um', pair)?.price ?? 0)
      if (Number.isFinite(umTick) && umTick > 0) return umTick
      const spotTick = Number(this.feeds.item('spot', pair)?.price ?? 0)
      if (Number.isFinite(spotTick) && spotTick > 0) return spotTick
    }
    for (const pair of [`${a}USDT`, `${a}USDC`]) {
      if (this.api.catalog.entries.has('futures_usds.markPrice')) {
        const mkRes = await this.api.read('futures_usds.markPrice', { symbol: pair }, 4000).catch(() => null)
        const item = Array.isArray(mkRes) ? mkRes.find((x) => x.symbol === pair) : mkRes
        const px = Number(item?.markPrice ?? 0)
        if (Number.isFinite(px) && px > 0) return px
      }
      if (this.api.catalog.entries.has('futures_usds.symbolPriceTicker')) {
        const tkRes = await this.api.read('futures_usds.symbolPriceTicker', { symbol: pair }, 4000).catch(() => null)
        const item = Array.isArray(tkRes) ? tkRes.find((x) => x.symbol === pair) : tkRes
        const px = Number(item?.price ?? 0)
        if (Number.isFinite(px) && px > 0) return px
      }
    }
    return 0
  }

  async smartHedgeMode() {
    const account = this.api.account
    check(account, '账户未连接')
    return this.getCachedHedgeMode(this.store.uid(account) || 'account:' + account, 6000)
  }

  private async getCachedHedgeMode(uid: string, timeout: number): Promise<boolean> {
    const now = Date.now()
    if (this.posModeCache && this.posModeCache.uid === uid && this.posModeCache.until > now) {
      return this.posModeCache.hedgeMode
    }
    const revision = this.modeRevision
    const modeRes = await this.readAccount(uid, 'getCurrentPositionMode', {}, timeout)
    check(this.modeRevision === revision, '账户模式已变化')
    check(
      modeRes && [true, false, 'true', 'false'].includes(modeRes.dualSidePosition),
      '无法核实账户持仓模式（单向/双向），已拒绝实盘操作',
    )
    const hedgeMode = String(modeRes.dualSidePosition) === 'true'
    this.posModeCache = { uid, hedgeMode, until: now + 300_000 }
    return hedgeMode
  }

  /**
   * P0-4 Defense-in-Depth:
   * - Opening NEW entries (requireLiveMode = true) strictly requires cfg.mode === 'live'.
   * - Managing/protecting/closing/reconciling EXISTING plans (requireLiveMode = false) validates boundLiveUid
   *   ownership so protective orders and emergency closes are never locked out during mode recovery.
   */
  private assertAuthorized(requireLiveMode = false): { account: string; uid: string } {
    const cfg = this.risk.config
    if (requireLiveMode) {
      check(cfg.mode === 'live', '当前未开启 AI 实盘自主交易模式')
    }
    check(this.api.account && this.api.writable, '币安实盘 MCP 未连接或不可写')
    const uid = this.store.uid(this.api.account)
    check(uid && cfg.boundLiveUid && uid === cfg.boundLiveUid, '当前登录账户 UID 与已授权绑定的实盘 UID 不一致，已自动冻结实盘操作')
    return { account: this.api.account, uid }
  }

  accountKey(): string {
    const uid = this.api.account ? this.store.uid(this.api.account) : ''
    return 'live:uid:' + (uid || this.risk.config.boundLiveUid || 'unbound')
  }

  private buildSymbolRuleEntry(sym: string, item: Dict | undefined, doneAt: number) {
    const filters: Dict[] = Array.isArray(item?.filters) ? item!.filters : []
    const lot = filters.find((f) => f.filterType === 'LOT_SIZE')
    const priceF = filters.find((f) => f.filterType === 'PRICE_FILTER')
    const notionalF = filters.find((f) => f.filterType === 'MIN_NOTIONAL' || f.filterType === 'NOTIONAL')
    const hasAuthenticLot = Number(lot?.stepSize) > 0 && Number(lot?.minQty) > 0
    const quoteAsset = inferUmMarginAsset(sym, item?.quoteAsset)
    const marginAsset = inferUmMarginAsset(sym, item?.marginAsset ?? item?.quoteAsset)
    return {
      until: doneAt + (hasAuthenticLot ? 1_800_000 : 5_000),
      quoteAsset,
      marginAsset,
      stepSize: hasAuthenticLot ? String(lot!.stepSize) : String(lot?.stepSize || '0.001'),
      minQty: hasAuthenticLot ? String(lot!.minQty) : '0',
      tickSize: String(priceF?.tickSize || '0.1'),
      minNotional: Number(notionalF?.notional ?? notionalF?.minNotional ?? 5),
      rulesVerified: hasAuthenticLot,
    }
  }

  private cacheAuthenticSymbolRules(symbols: Dict[], doneAt: number) {
    for (const raw of symbols) {
      const s = typeof raw?.symbol === 'string' ? raw.symbol.trim().toUpperCase() : ''
      if (!s) continue
      const entry = this.buildSymbolRuleEntry(s, raw, doneAt)
      if (entry.rulesVerified) this.rulesCache.set(s, entry)
    }
  }

  private async symbolRules(sym: string) {
    const now = Date.now()
    const cached = this.rulesCache.get(sym)
    if (cached && cached.until > now) return cached
    const staleVerified = cached?.rulesVerified ? cached : undefined

    if (!this.feedsRulesFlight) {
      const task = this.feeds
        .info('um', true)
        .then((res) => (Array.isArray(res) ? res : []))
        .catch(() => [] as Dict[])
        .finally(() => {
          if (this.feedsRulesFlight === task) this.feedsRulesFlight = null
        })
      this.feedsRulesFlight = task
    }
    const feedSymbols = await this.feedsRulesFlight
    if (feedSymbols.length > 0) {
      const feedDoneAt = Date.now()
      this.cacheAuthenticSymbolRules(feedSymbols, feedDoneAt)
      const hit = this.rulesCache.get(sym)
      if (hit && hit.until > feedDoneAt) return hit
    }

    if (!this.mcpRulesFlight) {
      const task = this.api
        .read('futures_usds.exchangeInformation', {}, 6_000)
        .then((info) => (Array.isArray(info?.symbols) ? (info.symbols as Dict[]) : []))
        .finally(() => {
          if (this.mcpRulesFlight === task) this.mcpRulesFlight = null
        })
      this.mcpRulesFlight = task
    }
    let mcpSymbols: Dict[] = []
    try {
      mcpSymbols = await this.mcpRulesFlight
    } catch {
      mcpSymbols = []
    }

    const doneAt = Date.now()
    if (mcpSymbols.length > 0) {
      this.cacheAuthenticSymbolRules(mcpSymbols, doneAt)
      const hit = this.rulesCache.get(sym)
      if (hit && hit.until > doneAt) return hit
    }

    if (staleVerified) {
      const refreshed = { ...staleVerified, until: doneAt + 60_000 }
      this.rulesCache.set(sym, refreshed)
      return refreshed
    }

    const item = mcpSymbols.find((x) => x?.symbol === sym) ?? feedSymbols.find((x) => x?.symbol === sym)
    const entry = this.buildSymbolRuleEntry(sym, item, doneAt)
    this.rulesCache.set(sym, entry)
    return entry
  }

  /**
   * P1-3: Fail-closed live quote & top-of-book fetch.
   * Requires real bid/ask from symbolOrderBookTicker (fallback orderBook) and real markPrice with fresh timestamp (<10s).
   * Never silently substitutes markPrice when orderbook fetch fails!
   */
  async getMarketQuote(symbol: string): Promise<UmMarketQuote> {
    this.assertAuthorized(false)
    const sym = symbol.trim().toUpperCase()
    void this.feeds.start('um').catch(() => {})

    // Resolve static contract rules BEFORE sampling live orderbook & markPrice so metadata fetches never age quoteTs.
    const rules = await this.symbolRules(sym)

    const fetchBook = async (): Promise<{ bidPrice: number; askPrice: number; time: number }> => {
      if (this.api.catalog.entries.has('futures_usds.symbolOrderBookTicker')) {
        try {
          const bt = await this.api.read('futures_usds.symbolOrderBookTicker', { symbol: sym }, 5000)
          const item = Array.isArray(bt) ? bt.find((x) => x.symbol === sym) : bt
          const bid = Number(item?.bidPrice ?? 0)
          const ask = Number(item?.askPrice ?? 0)
          if (bid > 0 && ask > 0) {
            return { bidPrice: bid, askPrice: ask, time: Number(item?.time ?? item?.T ?? item?.E ?? 0) }
          }
        } catch (err) {
          if (!this.api.catalog.entries.has('futures_usds.orderBook')) throw err
        }
      }
      if (this.api.catalog.entries.has('futures_usds.orderBook')) {
        const ob = await this.api.read('futures_usds.orderBook', { symbol: sym, limit: 5 }, 5000)
        const bid = Number(ob?.bids?.[0]?.[0] ?? 0)
        const ask = Number(ob?.asks?.[0]?.[0] ?? 0)
        check(bid > 0 && ask > 0, `无法获取 ${sym} 实时买卖盘口报价`)
        return { bidPrice: bid, askPrice: ask, time: Number(ob?.T ?? ob?.E ?? ob?.time ?? 0) }
      }
      throw Error(`MCP 目录缺少 ${sym} 盘口查询工具`)
    }

    const quoteStart = Date.now()
    const liveMark = this.feeds.currentMark(sym)
    const freshLiveMark =
      liveMark && Number(liveMark.time) > 0 && Math.abs(quoteStart - Number(liveMark.time)) < 3_500 ? liveMark : null

    const [book, markResp] = await Promise.all([
      fetchBook(),
      freshLiveMark
        ? Promise.resolve(freshLiveMark)
        : this.api.read('futures_usds.markPrice', { symbol: sym }, 5000),
    ])

    const ticker = this.feeds.item('um', sym)
    const rawMarkItem = Array.isArray(markResp) ? markResp.find((x) => x.symbol === sym) : markResp
    const rawMarkTs = Number(rawMarkItem?.time ?? rawMarkItem?.E ?? 0)
    const postBookLiveMark = this.feeds.currentMark(sym)
    const markItem =
      rawMarkTs > 0 &&
      postBookLiveMark &&
      Number(postBookLiveMark.markPrice) > 0 &&
      Number(postBookLiveMark.time) > rawMarkTs &&
      Math.abs(Date.now() - Number(postBookLiveMark.time)) < 3_500
        ? postBookLiveMark
        : rawMarkItem
    const markPrice = Number(markItem?.markPrice ?? 0)
    check(markPrice > 0, `无法获取 ${sym} 实时标记价`)
    const bidPrice = book.bidPrice
    const askPrice = book.askPrice
    const lastPrice = Number(ticker?.price ?? markPrice)
    const markTs = Number(markItem?.time ?? markItem?.E ?? 0)
    // P0-8d: Never fabricate Date.now() when upstream responses lack an authentic exchange timestamp!
    const quoteTs =
      markTs > 0 && book.time > 0 ? Math.min(markTs, book.time) : markTs > 0 ? markTs : book.time > 0 ? book.time : 0
    const fundingRate = markItem?.lastFundingRate != null ? Number(markItem.lastFundingRate) : undefined
    const nextFundingTime = markItem?.nextFundingTime != null ? Number(markItem.nextFundingTime) : undefined
    const oi = ticker?.oi != null ? Number(ticker.oi) : undefined

    return {
      symbol: sym,
      quoteAsset: rules.quoteAsset,
      marginAsset: rules.marginAsset,
      markPrice,
      bidPrice,
      askPrice,
      lastPrice,
      quoteTs,
      fundingRate,
      nextFundingTime,
      oi,
      stepSize: rules.stepSize,
      tickSize: rules.tickSize,
      minQty: rules.minQty,
      minNotional: rules.minNotional,
      rulesVerified: rules.rulesVerified,
    }
  }

  private normalizeOrder(r: Dict, isAlgo = false): UmOrder {
    const algo = isAlgo || r.algoId != null || r.clientAlgoId != null
    const executedQty = String(algo ? (r.actualQty ?? r.executedQty ?? '0') : (r.executedQty ?? r.cumQty ?? '0'))
    let avgPrice = String(algo ? (r.actualPrice ?? r.avgPrice ?? '0') : (r.avgPrice ?? '0'))
    const cumQuoteRaw = r.cumQuote != null ? String(r.cumQuote) : undefined
    if (!(Number(avgPrice) > 0) && Number(executedQty) > 0 && cumQuoteRaw != null && Number(cumQuoteRaw) > 0) {
      try {
        const execDec = new Decimal(executedQty)
        const quoteDec = new Decimal(cumQuoteRaw)
        if (execDec.gt(0) && quoteDec.gt(0)) {
          avgPrice = quoteDec.div(execDec).toFixed(8)
        }
      } catch {}
    }
    return {
      symbol: String(r.symbol || ''),
      orderId: String(algo ? (r.algoId ?? r.orderId ?? '') : (r.orderId ?? '')),
      clientOrderId: String(algo ? (r.clientAlgoId ?? r.clientOrderId ?? '') : (r.clientOrderId ?? '')),
      isAlgo: algo,
      side: String(r.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
      positionSide: (['LONG', 'SHORT'].includes(String(r.positionSide || '').toUpperCase())
        ? String(r.positionSide).toUpperCase()
        : 'BOTH') as 'BOTH' | 'LONG' | 'SHORT',
      type: String(r.type ?? r.orderType ?? ''),
      ...(r.timeInForce != null ? { timeInForce: String(r.timeInForce).toUpperCase() } : {}),
      ...(typeof r.isMaker === 'boolean' ? { isMaker: r.isMaker } : {}),
      status: String(r.algoStatus ?? r.status ?? r.orderStatus ?? 'NEW').toUpperCase(),
      origQty: String(r.quantity ?? r.origQty ?? '0'),
      executedQty,
      avgPrice,
      price: String(r.price ?? '0'),
      stopPrice: String(r.triggerPrice ?? r.stopPrice ?? '0'),
      reduceOnly:
        r.reduceOnly === true ||
        String(r.reduceOnly).toLowerCase() === 'true' ||
        r.closePosition === true ||
        String(r.closePosition).toLowerCase() === 'true',
      updateTime: Number(r.updateTime ?? r.bookTime ?? r.time ?? Date.now()),
      ...(cumQuoteRaw != null && Number(cumQuoteRaw) > 0 ? { cumQuote: cumQuoteRaw } : {}),
      ...(r.feeUsdt != null ? { feeUsdt: String(r.feeUsdt) } : {}),
      ...(r.realizedPnl != null ? { realizedPnl: String(r.realizedPnl) } : {}),
      ...(Array.isArray(r.fills) ? { fills: r.fills as UmOrderTradeFill[] } : {}),
    }
  }

  /**
   * Fail-closed target symbol real leverage query (P0-1):
   * Primary source: futures_usds.symbolConfiguration; fallback: target symbol row in positionInformationV3.
   */
  async getSymbolLeverage(symbol: string): Promise<number> {
    this.assertAuthorized(false)
    const sym = symbol.trim().toUpperCase()
    if (this.api.catalog.entries.has('futures_usds.symbolConfiguration')) {
      const cfg = await contractConfig(this.api, 'futures_usds', sym, 5000)
      if (Number.isSafeInteger(cfg.leverage) && cfg.leverage! > 0) return cfg.leverage!
    }
    const posRes = await this.api.read('futures_usds.positionInformationV3', { symbol: sym }, 5000)
    const matched = rows(posRes, ['positions']).find((r) => r.symbol === sym && Number.isSafeInteger(Number(r.leverage)) && Number(r.leverage) > 0)
    check(matched, `无法核实 ${sym} 在交易所的真实杠杆倍数，已拒绝实盘操作`)
    return Number(matched.leverage)
  }

  /**
   * P1-2 (Aligned A2): Whole-account real daily trading PnL from Binance getIncomeHistory (UTC+8 trading day).
   * Sums REALIZED_PNL + COMMISSION + FUNDING_FEE + rebates/insurance in USDT while strictly excluding transfers.
   * Cached for 30s and invalidated on fills and account changes. Fail-closed on RPC error!
   */
  private fetchExchangeDailyRealizedUsdt(uid: string, timeout = ACCOUNT_READ_TIMEOUT_MS) {
    const prefix = uid + ':' + utc8DayKey() + ':'
    const key = prefix + timeout
    const existing =
      this.incomeFlights.get(key) ??
      (timeout < ACCOUNT_READ_TIMEOUT_MS
        ? this.incomeFlights.get(prefix + ACCOUNT_READ_TIMEOUT_MS)
        : undefined)
    if (existing) {
      requestLimits(this.store).count('merged')
      if (existing.timeout <= timeout) return existing.task
      let timer: ReturnType<typeof setTimeout>
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('账户核验超时')), timeout)
      })
      return Promise.race([existing.task, deadline]).finally(() => clearTimeout(timer))
    }
    const task = this.readDailyIncome(uid, timeout)
    this.incomeFlights.set(key, { task, timeout })
    const clear = () => {
      if (this.incomeFlights.get(key)?.task === task) this.incomeFlights.delete(key)
    }
    task.then(clear, clear)
    return task
  }
  private async readDailyIncome(uid: string, timeout = ACCOUNT_READ_TIMEOUT_MS): Promise<number> {
    const now = Date.now()
    const revision = this.accountRevision
    const dayKey = utc8DayKey(now)
    const cacheKey = `${uid}:${dayKey}`
    if (this.incomeCache && this.incomeCache.key === cacheKey && this.incomeCache.until > now) {
      return this.incomeCache.value
    }

    check(
      this.api.catalog.entries.has('futures_usds.getIncomeHistory'),
      '当前 MCP 目录缺少 futures_usds.getIncomeHistory 真实日损益核验工具，已拒绝实盘风险放行',
    )

    const dayStart = utc8DayStartMs(now)
    let cursorStart = dayStart
    const seenTranIds = new Set<string>()
    let sum = new Decimal(0)
    let bnbSum = new Decimal(0)

    for (let page = 1; page <= 12; page++) {
      const res = await this.api.read(
        'futures_usds.getIncomeHistory',
        { startTime: cursorStart, limit: 1000 },
        timeout,
      )
      const list = Array.isArray(res) ? res : rows(res, ['incomes', 'rows', 'data'])
      let maxTsInBatch = cursorStart
      for (const item of list) {
        const tranKey = item?.tranId != null ? `${item.tranId}:${item.incomeType || ''}` : ''
        if (tranKey) {
          if (seenTranIds.has(tranKey)) continue
          seenTranIds.add(tranKey)
        }
        const t = Number(item?.time ?? dayStart)
        if (t > maxTsInBatch) maxTsInBatch = t
        const kind = String(item?.incomeType || '').toUpperCase()
        if (!REALIZED_INCOME_TYPES.has(kind)) continue
        if (t < dayStart) continue
        const val = new Decimal(item?.income ?? 0)
        if (!val.isFinite() || val.isZero()) continue
        const asset = String(item?.asset || 'USDT').trim().toUpperCase()
        if (USD_PEGGED_INCOME_ASSETS.has(asset)) {
          sum = sum.plus(val)
        } else if (asset === 'BNB') {
          bnbSum = bnbSum.plus(val)
        }
      }
      if (list.length < 1000) break
      check(page < 12, '当日交易所资金流水条数超过 12,000 条风控核验上限，已触发实盘保护拦截')
      cursorStart = maxTsInBatch > cursorStart ? maxTsInBatch : cursorStart + 1
    }

    if (!bnbSum.isZero()) {
      const bnbUsd = await this.resolveAssetUsdPrice('BNB')
      if (bnbUsd > 0) {
        sum = sum.plus(bnbSum.mul(bnbUsd))
      } else {
        check(
          bnbSum.gte(0),
          '当日存在 BNB 计价合约手续费或亏损流水，但无法获取 BNB 实时价格折算 USD 日损益，已触发实盘风控保护',
        )
      }
    }

    const realized = Number(sum.toFixed(6))
    if (this.accountRevision === revision)
      this.incomeCache = { key: cacheKey, until: now + 30_000, value: realized }
    return realized
  }

  private computeLocalRealizedToday(accountKey: string, dayKey = utc8DayKey()): number {
    try {
      const row = this.store.db
        .prepare(
          `SELECT COALESCE(SUM(realized_pnl - fee_usdt), 0) AS net FROM quant_plans WHERE account_key=? AND closed_day=?`,
        )
        .get(accountKey, dayKey) as { net?: number } | undefined
      return Number(row?.net ?? 0)
    } catch {
      return 0
    }
  }

  async getProtectionPositions(symbol: string): Promise<ProtectionPositions> {
    const { account, uid } = this.assertAuthorized()
    const sym = symbol.trim().toUpperCase()
    let guard = this.protectionChecks.get(sym)
    if (!guard) {
      guard = {}
      this.protectionChecks.set(sym, guard)
    }
    if (guard.task) {
      requestLimits(this.store).count('merged')
      return guard.task
    }
    const current = () =>
      this.protectionChecks.get(sym) === guard &&
      this.api.account === account &&
      this.store.uid(account) === uid &&
      this.risk.config.boundLiveUid === uid
    const task = this.readAccount(uid, 'positionInformationV3', { symbol: sym }, 6000).then((raw) => {
      check(current(), '仓位已更新，请重新核验')
      check(
        rows(raw, ['positions']).every(
          (p) => p.symbol === sym && p.positionAmt != null && new Decimal(p.positionAmt).isFinite(),
        ),
        '无法核实当前交易对仓位',
      )
      return { positions: this.parsePositions(raw, sym).positions, current }
    })
    guard.task = task
    const clear = () => {
      if (guard.task === task) guard.task = undefined
    }
    task.then(clear, clear)
    return task
  }

  private parsePositions(posRes: unknown, sym?: string) {
    const rawPos = rows(posRes, ['positions'])
    const positions: UmPosition[] = []
    const levBySymbol = new Map<string, number>()
    let unrealizedPnlUsdt = 0
    let usedInitialMargin = 0
    let targetSymbolLeverage = 0
    for (const p of rawPos) {
      const pSym = String(p.symbol || '')
      const pLev = Number(p.leverage ?? 1)
      if (pSym && Number.isSafeInteger(pLev) && pLev > 0) {
        levBySymbol.set(pSym, pLev)
        if (sym && pSym === sym) targetSymbolLeverage = pLev
      }
      const amt = new Decimal(p.positionAmt ?? 0)
      if (!amt.isFinite() || amt.isZero()) continue
      const side = amt.gt(0) ? 'LONG' : 'SHORT'
      const upnl = Number(p.unRealizedProfit ?? 0)
      const entryPx = Number(p.entryPrice ?? 0)
      const markPx = Number(p.markPrice ?? entryPx ?? 0)
      unrealizedPnlUsdt += upnl
      const explicitInitMargin = Number(p.initialMargin ?? p.positionInitialMargin ?? NaN)
      if (Number.isFinite(explicitInitMargin) && explicitInitMargin > 0) {
        usedInitialMargin += explicitInitMargin
      } else if (markPx > 0) {
        usedInitialMargin += amt
          .abs()
          .mul(markPx)
          .div(Math.max(1, Number.isFinite(pLev) && pLev > 0 ? pLev : 1))
          .toNumber()
      }
      positions.push({
        symbol: pSym,
        side,
        qty: amt.abs().toFixed(),
        entryPrice: entryPx,
        markPrice: markPx,
        unrealizedPnl: upnl,
        leverage: Number.isFinite(pLev) && pLev > 0 ? pLev : 1,
      })
    }
    return { positions, levBySymbol, unrealizedPnlUsdt, targetSymbolLeverage, usedInitialMargin }
  }

  /**
   * Fail-closed account, position mode, open-order, and real daily income snapshot (P0-2, P0-5b & P1-2).
   * When `opts?.includeDailyPnl === false` (used strictly for existing position protection & reconciliation),
   * skips `getIncomeHistory` so temporary income-endpoint throttling never blocks re-attaching stop-losses.
   */
  getAccountSnapshot(symbol?: string, opts?: SnapshotOptions): Promise<UmAccountSnapshot> {
    let uid: string
    const account = this.api.account
    try {
      uid = this.assertAuthorized(false).uid
    } catch (e) {
      return Promise.reject(e)
    }
    if (opts?.requireAlgoOrders && !this.api.catalog.entries.has('futures_usds.currentAllAlgoOpenOrders'))
      return Promise.reject(Error('无法核实实盘条件挂单'))
    const sym = symbol ? symbol.trim().toUpperCase() : undefined
    const includeDailyPnl = opts?.includeDailyPnl !== false
    const includeOpenOrders = opts?.includeOpenOrders !== false
    const revision = this.accountRevision
    const timeout = opts?.urgent ? 6000 : ACCOUNT_READ_TIMEOUT_MS
    const flightKey = `${timeout}:${uid}:${sym || '*'}:${includeDailyPnl ? 1 : 0}:${includeOpenOrders ? 1 : 0}`
    const existingFlight = this.snapshotInFlight.get(flightKey)
    if (existingFlight) {
      requestLimits(this.store).count('merged')
      return existingFlight
    }

    const task = (async (): Promise<UmAccountSnapshot> => {
      const symArgs = sym ? { symbol: sym } : {}
      const hasAcctInfoTool = this.api.catalog.entries.has('futures_usds.accountInformationV3')
      const prefetchAcctInfo = hasAcctInfoTool && this.isKnownMultiAssetsMode(uid)
      const [
        hedgeMode,
        multiAssetsMargin,
        balancesRes,
        posRes,
        openRes,
        algoRes,
        realizedTodayUsdt,
        preAcctInfo,
      ] = await Promise.all([
        this.getCachedHedgeMode(uid, timeout),
        this.getCachedMultiAssetsMode(uid, opts?.urgent),
        this.readAccount(uid, 'futuresAccountBalanceV3', {}, timeout),
        this.readAccount(uid, 'positionInformationV3', symArgs, timeout),
        includeOpenOrders
          ? this.readAccount(uid, 'currentAllOpenOrders', symArgs, timeout)
          : Promise.resolve([]),
        includeOpenOrders && this.api.catalog.entries.has('futures_usds.currentAllAlgoOpenOrders')
          ? this.readAccount(uid, 'currentAllAlgoOpenOrders', symArgs, timeout)
          : Promise.resolve([]),
        includeDailyPnl ? this.fetchExchangeDailyRealizedUsdt(uid, timeout) : Promise.resolve(0),
        prefetchAcctInfo
          ? this.readAccount(uid, 'accountInformationV3', {}, 6000).catch(() => null)
          : Promise.resolve(null),
      ])

      const balances = rows(balancesRes, ['balances', 'assets'])
      const assets: Record<string, UmAssetBalance> = {}
      let totalStableWallet = new Decimal(0)
      let disjointSingleAvail = new Decimal(0)
      let multiStableAvail = new Decimal(0)
      let matchedKnownStable = false

      for (const b of balances) {
        const asset = String(b?.asset || 'USDT').trim().toUpperCase()
        const wbRaw = Number(b?.balance ?? b?.walletBalance ?? 0)
        const wb = Number.isFinite(wbRaw) ? wbRaw : 0
        const abRaw = Number(b?.availableBalance ?? b?.free ?? wb)
        const ab = Number.isFinite(abRaw) ? abRaw : 0
        const marginAvail = b?.marginAvailable == null ? undefined : String(b.marginAvailable) !== 'false'
        if (asset === 'USDT' || asset === 'USDC' || wb !== 0 || ab !== 0) {
          assets[asset] = {
            asset,
            walletBalance: wb,
            availableBalance: ab,
            ...(b?.crossWalletBalance != null && Number.isFinite(Number(b.crossWalletBalance))
              ? { crossWalletBalance: Number(b.crossWalletBalance) }
              : {}),
            ...(b?.crossUnPnl != null && Number.isFinite(Number(b.crossUnPnl))
              ? { crossUnPnl: Number(b.crossUnPnl) }
              : {}),
            ...(marginAvail !== undefined ? { marginAvailable: marginAvail } : {}),
          }
        }
        if (USD_PEGGED_INCOME_ASSETS.has(asset)) {
          matchedKnownStable = true
          totalStableWallet = totalStableWallet.plus(wb)
          if (marginAvail !== false) {
            multiStableAvail = multiStableAvail.plus(ab)
          }
        }
        if (USD_STABLE_MARGIN_ASSETS.has(asset)) {
          matchedKnownStable = true
          disjointSingleAvail = disjointSingleAvail.plus(ab)
        }
      }

      const fallbackRow = balances[0] ?? {}
      const walletBalance = matchedKnownStable
        ? Number(totalStableWallet.toFixed(8))
        : Number(fallbackRow.balance ?? fallbackRow.walletBalance ?? 0)

      let acctInfo: Dict | null = null
      if (multiAssetsMargin && hasAcctInfoTool) {
        const rawAcct = prefetchAcctInfo
          ? preAcctInfo
          : await this.readAccount(uid, 'accountInformationV3', {}, 6000).catch(() => null)
        if (rawAcct && typeof rawAcct === 'object' && !Array.isArray(rawAcct)) {
          acctInfo = rawAcct as Dict
        }
      }

      const {
        positions,
        levBySymbol,
        unrealizedPnlUsdt,
        targetSymbolLeverage,
        usedInitialMargin: positionMargin,
      } = this.parsePositions(posRes, sym)
      let usedInitialMargin = positionMargin
      const openOrders = includeOpenOrders
        ? rows(openRes, ['orders']).map((o) => this.normalizeOrder(o, false))
        : []
      const openAlgoOrders = includeOpenOrders
        ? rows(algoRes, ['orders']).map((o) => this.normalizeOrder(o, true))
        : []
      const fallbackLev = targetSymbolLeverage || Math.min(3, this.risk.config.maxLeverage)
      for (const o of openOrders) {
        if (o.reduceOnly || o.isAlgo) continue
        const rem = Decimal.max(0, new Decimal(o.origQty || 0).minus(o.executedQty || 0))
        const px = Number(o.price ?? 0)
        if (rem.gt(0) && Number.isFinite(px) && px > 0) {
          const ordLev = levBySymbol.get(o.symbol) ?? fallbackLev
          usedInitialMargin += rem.mul(px).div(Math.max(1, ordLev)).toNumber()
        }
      }

      const targetMarginAsset = sym ? inferUmMarginAsset(sym, this.rulesCache.get(sym)?.marginAsset) : undefined
      let equityUsdt = walletBalance + unrealizedPnlUsdt
      let availableUsdt: number
      if (multiAssetsMargin) {
        if (acctInfo?.totalMarginBalance != null && Number.isFinite(Number(acctInfo.totalMarginBalance))) {
          equityUsdt = Number(acctInfo.totalMarginBalance)
        }
        if (acctInfo?.availableBalance != null && Number.isFinite(Number(acctInfo.availableBalance))) {
          availableUsdt = Number(acctInfo.availableBalance)
        } else {
          const baseAvail = matchedKnownStable
            ? Number(multiStableAvail.toFixed(8))
            : Number(fallbackRow.availableBalance ?? fallbackRow.free ?? walletBalance)
          const netFreeEquity = Math.max(0, equityUsdt - usedInitialMargin)
          availableUsdt = Math.min(baseAvail, netFreeEquity)
        }
      } else if (targetMarginAsset) {
        availableUsdt = matchedKnownStable
          ? (assets[targetMarginAsset]?.availableBalance ?? 0)
          : Number(fallbackRow.availableBalance ?? fallbackRow.free ?? walletBalance)
      } else {
        availableUsdt = matchedKnownStable
          ? Number(disjointSingleAvail.toFixed(8))
          : Number(fallbackRow.availableBalance ?? fallbackRow.free ?? walletBalance)
      }
      check(
        this.accountRevision === revision &&
          this.api.account === account &&
          this.accountKey() === 'live:uid:' + uid,
        '账户已更新，请重新核验',
      )
      const dailyNetPnlUsdt = realizedTodayUsdt + unrealizedPnlUsdt

      return {
        env: 'live',
        accountKey: 'live:uid:' + uid,
        equityUsdt,
        availableUsdt,
        unrealizedPnlUsdt,
        realizedTodayUsdt,
        dailyNetPnlUsdt,
        hedgeMode,
        multiAssetsMargin,
        ...(targetMarginAsset ? { marginAsset: targetMarginAsset } : {}),
        assets,
        defaultLeverage: targetSymbolLeverage || Math.min(3, this.risk.config.maxLeverage),
        positions,
        openOrders,
        openAlgoOrders,
      }
    })()
    const clearFlight = () => {
      if (this.snapshotInFlight.get(flightKey) === task) {
        this.snapshotInFlight.delete(flightKey)
      }
    }
    task.then(clearFlight, clearFlight)

    this.snapshotInFlight.set(flightKey, task)
    return task
  }

  async ensureLeverage(symbol: string, leverage: number): Promise<number> {
    const { account } = this.assertAuthorized(true)
    const sym = symbol.trim().toUpperCase()
    check(
      Number.isSafeInteger(leverage) && leverage >= 1 && leverage <= this.risk.config.maxLeverage,
      `目标杠杆 ${leverage}× 超过硬风控上限 ${this.risk.config.maxLeverage}×`,
    )
    check(this.api.catalog.entries.has('futures_usds.changeInitialLeverage'), '当前 MCP 目录缺少 changeInitialLeverage 工具')
    await this.api.invoke('futures_usds.changeInitialLeverage', { symbol: sym, leverage }, { account, autonomous: true })
    const verified = await this.getSymbolLeverage(sym)
    check(verified === leverage, `调整 ${sym} 杠杆未获确认（当前仍为 ${verified}×）`)
    return verified
  }

  private async hydrateFilledOrderMetrics(symbol: string, ord: UmOrder): Promise<UmOrder> {
    if (!(Number(ord.executedQty) > 0) || Number(ord.avgPrice) > 0) return ord
    const sym = symbol.trim().toUpperCase()
    const isRateLimited = () => Boolean((this.api as any).isRateLimited?.(Date.now(), 'futures_usds'))
    let cur = ord

    const reqExec = Decimal.max(0, new Decimal(cur.executedQty || '0'))

    if (
      cur.orderId &&
      /^\d+$/.test(cur.orderId) &&
      this.api.catalog.entries.has('futures_usds.accountTradeList') &&
      !isRateLimited()
    ) {
      try {
        const raw = await this.api.read(
          'futures_usds.accountTradeList',
          { symbol: sym, orderId: Number(cur.orderId), limit: 1000 },
          3500,
        )
        const list = (Array.isArray(raw) ? raw : rows(raw, ['trades', 'rows', 'data'])).filter(
          (t) => String(t?.orderId ?? '') === cur.orderId,
        )
        if (list.length > 0) {
          let bnbUsd = 0
          if (list.some((t) => String(t?.commissionAsset || '').trim().toUpperCase() === 'BNB')) {
            bnbUsd = await this.resolveAssetUsdPrice('BNB').catch(() => 0)
          }
          const seenIds = new Set<string>()
          let totQty = new Decimal(0)
          let totQuote = new Decimal(0)
          let totPnl = new Decimal(0)
          let totFee = new Decimal(0)
          const fills: UmOrderTradeFill[] = []
          for (const item of list) {
            const tid = String(item?.id ?? item?.tradeId ?? '').trim()
            if (tid) {
              if (seenIds.has(tid)) continue
              seenIds.add(tid)
            }
            const q = new Decimal(String(item?.qty ?? '0'))
            const px = new Decimal(String(item?.price ?? '0'))
            if (!q.isFinite() || q.lte(0) || !px.isFinite() || px.lte(0)) continue
            const rawQuote = Number(item?.quoteQty) > 0 ? new Decimal(String(item.quoteQty)) : px.mul(q)
            const rp = new Decimal(String(item?.realizedPnl ?? '0'))
            const feeStr = resolveOrderCommissionUsdt(
              item?.commission,
              item?.commissionAsset,
              (asset) => (asset === 'BNB' ? bnbUsd : 0),
            )
            const feeDec = new Decimal(feeStr || '0')
            totQty = totQty.plus(q)
            totQuote = totQuote.plus(rawQuote)
            if (rp.isFinite()) totPnl = totPnl.plus(rp)
            if (feeDec.isFinite()) totFee = totFee.plus(feeDec)
            if (tid) {
              fills.push({
                tradeId: tid,
                qty: q.toFixed(),
                price: px.toFixed(),
                quoteQty: rawQuote.toFixed(8),
                realizedPnl: rp.isFinite() ? rp.toFixed(8) : '0',
                feeUsdt: feeDec.isFinite() ? feeDec.toFixed(8) : '0',
                ...(item?.realizedPnl != null ? { hasExplicitPnl: true } : {}),
                ...(typeof item?.maker === 'boolean' ? { isMaker: item.maker } : {}),
              })
            }
          }
          // Strictly require complete trade-slice coverage (`totQty >= cur.executedQty`) before adopting `totQuote`;
          // otherwise (>1000 micro-fills truncated or transient trade-indexer lag) fall through to order-level `queryOrder` or WS self-heal!
          if (totQty.gt(0) && totQuote.gt(0) && totQty.gte(reqExec)) {
            cur = {
              ...cur,
              executedQty: totQty.toFixed(),
              avgPrice: totQuote.div(totQty).toFixed(8),
              cumQuote: totQuote.toFixed(8),
              realizedPnl: totPnl.toFixed(8),
              feeUsdt: totFee.toFixed(8),
              ...(fills.length > 0 ? { fills } : {}),
            }
          }
        }
      } catch {}
    }

    if (!(Number(cur.avgPrice) > 0) && !isRateLimited()) {
      try {
        const q = await this.queryOrder({
          symbol: sym,
          orderId: cur.orderId || undefined,
          clientOrderId: cur.clientOrderId || undefined,
          isAlgo: cur.isAlgo,
        })
        const qExec = q ? Decimal.max(0, new Decimal(q.executedQty || '0')) : new Decimal(0)
        if (q && Number(q.avgPrice) > 0 && qExec.gte(reqExec)) {
          cur = {
            ...cur,
            status: q.status || cur.status,
            executedQty: qExec.toFixed(),
            avgPrice: q.avgPrice,
            ...(q.cumQuote ? { cumQuote: q.cumQuote } : {}),
          }
        }
      } catch {}
    }

    return cur
  }

  async placeEntryOrder(req: {
    symbol: string
    side: 'BUY' | 'SELL'
    positionSide: 'BOTH' | 'LONG' | 'SHORT'
    type: 'LIMIT' | 'MARKET'
    quantity: string
    price?: string
    timeInForce?: 'GTC' | 'IOC' | 'FOK' | 'GTX'
    clientOrderId: string
  }): Promise<UmOrder> {
    const { account } = this.assertAuthorized(true)
    const args: Dict = {
      symbol: req.symbol,
      side: req.side,
      positionSide: req.positionSide,
      type: req.type,
      quantity: Number(req.quantity),
      newClientOrderId: req.clientOrderId,
      newOrderRespType: 'RESULT',
    }
    if (req.type === 'LIMIT') {
      check(req.price != null && Number(req.price) > 0, '限价单缺少有效委托价')
      args.price = Number(req.price)
      args.timeInForce = req.timeInForce || 'GTC'
    }
    const ack = await this.api.invoke('futures_usds.newOrder', args, { account, autonomous: true })
    this.invalidateIncomeCache([req.symbol])
    const normalized = this.normalizeOrder(
      {
        ...args,
        ...ack,
        clientOrderId: ack?.clientOrderId ?? req.clientOrderId,
        ...(Number(ack?.executedQty) > 0 && String(args.timeInForce || '').toUpperCase() !== 'GTX'
          ? { isMaker: false }
          : {}),
      },
      false,
    )
    return this.hydrateFilledOrderMetrics(req.symbol, normalized)
  }

  async placeProtectionOrder(req: {
    symbol: string
    side: 'BUY' | 'SELL'
    positionSide: 'BOTH' | 'LONG' | 'SHORT'
    hedgeMode: boolean
    type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'
    triggerPrice: string
    quantity: string
    clientAlgoId: string
  }): Promise<UmOrder> {
    const { account } = this.assertAuthorized(false)
    if (this.api.catalog.entries.has('futures_usds.newAlgoOrder')) {
      const args: Dict = {
        algoType: 'CONDITIONAL',
        symbol: req.symbol,
        side: req.side,
        positionSide: req.hedgeMode ? req.positionSide : 'BOTH',
        type: req.type,
        triggerPrice: Number(req.triggerPrice),
        quantity: Number(req.quantity),
        workingType: 'MARK_PRICE',
        clientAlgoId: req.clientAlgoId,
        newOrderRespType: 'RESULT',
      }
      if (!req.hedgeMode) args.reduceOnly = 'true'
      const ack = await this.api.invoke('futures_usds.newAlgoOrder', args, { account, autonomous: true })
      this.invalidateAccount([req.symbol])
      return this.normalizeOrder(
        { ...args, ...ack, clientAlgoId: ack?.clientAlgoId ?? req.clientAlgoId },
        true,
      )
    }
    throw new ExchangeError('UNSUPPORTED', '当前 MCP 目录未提供 futures_usds.newAlgoOrder 条件保护接口', true)
  }

  async placeReduceOrder(req: {
    symbol: string
    side: 'BUY' | 'SELL'
    positionSide: 'BOTH' | 'LONG' | 'SHORT'
    hedgeMode: boolean
    type: 'MARKET' | 'LIMIT'
    quantity: string
    price?: string
    timeInForce?: 'GTC' | 'IOC' | 'FOK' | 'GTX'
    clientOrderId: string
  }): Promise<UmOrder> {
    const { account } = this.assertAuthorized(false)
    const args: Dict = {
      symbol: req.symbol,
      side: req.side,
      positionSide: req.hedgeMode ? req.positionSide : 'BOTH',
      type: req.type,
      quantity: Number(req.quantity),
      newClientOrderId: req.clientOrderId,
      newOrderRespType: 'RESULT',
    }
    if (!req.hedgeMode) args.reduceOnly = 'true'
    if (req.type === 'LIMIT') {
      check(req.price != null && Number(req.price) > 0, '限价平仓缺少有效价格')
      args.price = Number(req.price)
      args.timeInForce = req.timeInForce || 'GTC'
    }
    const ack = await this.api.invoke('futures_usds.newOrder', args, { account, autonomous: true })
    this.invalidateIncomeCache([req.symbol])
    const normalized = this.normalizeOrder(
      {
        ...args,
        ...ack,
        clientOrderId: ack?.clientOrderId ?? req.clientOrderId,
        ...(Number(ack?.executedQty) > 0 && String(args.timeInForce || '').toUpperCase() !== 'GTX'
          ? { isMaker: false }
          : {}),
      },
      false,
    )
    return this.hydrateFilledOrderMetrics(req.symbol, normalized)
  }

  async queryOrder(req: {
    symbol: string
    clientOrderId?: string
    orderId?: string
    isAlgo?: boolean
  }): Promise<UmOrder | null> {
    this.assertAuthorized(false)
    try {
      if (req.isAlgo) {
        const qArgs: Dict = req.orderId && /^\d+$/.test(req.orderId)
          ? { algoId: Number(req.orderId) }
          : { clientAlgoId: req.clientOrderId }
        const r = await this.api.read('futures_usds.queryAlgoOrder', qArgs, 6000)
        return r ? this.normalizeOrder(r, true) : null
      }
      const qArgs: Dict = { symbol: req.symbol }
      if (req.orderId && /^\d+$/.test(req.orderId)) qArgs.orderId = Number(req.orderId)
      else if (req.clientOrderId) qArgs.origClientOrderId = req.clientOrderId
      const r = await this.api.read('futures_usds.queryOrder', qArgs, 6000)
      return r ? this.normalizeOrder(r, false) : null
    } catch (e) {
      // P0-7e: Only treat genuine "order not found" exchange codes (-2013, -2011) as null;
      // auth/permission/signature errors (-2015, -1022, etc.) MUST throw so we never misdiagnose a live SL as missing!
      if (e instanceof ExchangeError && e.definite) {
        const code = String(e.code || '')
        if (code === '-2013' || code === '-2011' || /order does not exist|unknown order/i.test(e.message)) {
          return null
        }
      }
      throw e
    }
  }

  async cancelOrder(req: {
    symbol: string
    clientOrderId?: string
    orderId?: string
    isAlgo?: boolean
  }): Promise<UmOrder> {
    const { account } = this.assertAuthorized(false)
    if (req.isAlgo) {
      const cArgs: Dict = req.orderId && /^\d+$/.test(req.orderId)
        ? { algoId: Number(req.orderId) }
        : { clientAlgoId: req.clientOrderId }
      const r = await this.api.invoke('futures_usds.cancelAlgoOrder', cArgs, { account, autonomous: true })
      this.invalidateAccount([req.symbol])
      return this.normalizeOrder({ symbol: req.symbol, ...r, algoStatus: r?.algoStatus ?? 'CANCELED' }, true)
    }
    const cArgs: Dict = { symbol: req.symbol }
    if (req.orderId && /^\d+$/.test(req.orderId)) cArgs.orderId = Number(req.orderId)
    else if (req.clientOrderId) cArgs.origClientOrderId = req.clientOrderId
    const r = await this.api.invoke('futures_usds.cancelOrder', cArgs, { account, autonomous: true })
    this.invalidateAccount([req.symbol])
    return this.normalizeOrder({ symbol: req.symbol, ...r, status: r?.status ?? 'CANCELED' }, false)
  }
}
