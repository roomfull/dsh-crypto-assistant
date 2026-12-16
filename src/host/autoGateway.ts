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

export type UmOrder = {
  symbol: string
  orderId: string
  clientOrderId: string
  isAlgo: boolean
  side: 'BUY' | 'SELL'
  positionSide: 'BOTH' | 'LONG' | 'SHORT'
  type: string
  status: 'NEW' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELED' | 'EXPIRED' | string
  origQty: string
  executedQty: string
  avgPrice: string
  price: string
  stopPrice: string
  reduceOnly: boolean
  updateTime: number
  feeUsdt?: string
  realizedPnl?: string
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
  posMfeUsdt?: number
  posMaeUsdt?: number
}

export type UmMarketQuote = {
  symbol: string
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

export type UmAccountSnapshot = {
  env: 'paper' | 'live'
  accountKey: string
  equityUsdt: number
  availableUsdt: number
  unrealizedPnlUsdt: number
  realizedTodayUsdt: number
  dailyNetPnlUsdt: number
  hedgeMode: boolean
  defaultLeverage: number
  positions: UmPosition[]
  openOrders: UmOrder[]
  openAlgoOrders: UmOrder[]
}

export interface UmExecutionPort {
  readonly env: 'paper' | 'live'
  accountKey(): string
  getMarketQuote(symbol: string): Promise<UmMarketQuote>
  getAccountSnapshot(
    symbol?: string,
    opts?: { includeDailyPnl?: boolean; includeOpenOrders?: boolean },
  ): Promise<UmAccountSnapshot>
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

/**
 * Strictly restricted U-margined Perpetual Live Gateway.
 * Fail-closed on account/order/income/book snapshot queries and queries exact target symbol leverage via symbolConfiguration.
 */
export class LiveUmGateway implements UmExecutionPort {
  readonly env = 'live' as const
  private rulesCache = new Map<
    string,
    { until: number; stepSize: string; tickSize: string; minQty: string; minNotional: number; rulesVerified?: boolean }
  >()
  private incomeCache: { key: string; until: number; value: number } | null = null
  private posModeCache: { uid: string; hedgeMode: boolean; until: number } | null = null
  private snapshotInFlight = new Map<string, Promise<UmAccountSnapshot>>()

  constructor(
    private readonly api: Gateway & { ready?: boolean },
    private readonly store: Store,
    private readonly feeds: Feeds,
    private readonly risk: RiskGuard,
  ) {}

  invalidateIncomeCache() {
    this.incomeCache = null
  }

  invalidateCaches() {
    this.incomeCache = null
    this.posModeCache = null
  }

  private async getCachedHedgeMode(uid: string): Promise<boolean> {
    const now = Date.now()
    if (this.posModeCache && this.posModeCache.uid === uid && this.posModeCache.until > now) {
      return this.posModeCache.hedgeMode
    }
    const modeRes = await this.api.read('futures_usds.getCurrentPositionMode', {}, 6000)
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

  private async symbolRules(sym: string) {
    const now = Date.now()
    const cached = this.rulesCache.get(sym)
    if (cached && cached.until > now) return cached
    let symbols: Dict[] = []
    try {
      const info = await this.api.read('futures_usds.exchangeInformation', {})
      symbols = Array.isArray(info?.symbols) ? info.symbols : []
    } catch {
      symbols = await this.feeds.info('um', true).catch(() => [])
    }
    const item = symbols.find((x) => x.symbol === sym)
    const filters: Dict[] = Array.isArray(item?.filters) ? item!.filters : []
    const lot = filters.find((f) => f.filterType === 'LOT_SIZE')
    const priceF = filters.find((f) => f.filterType === 'PRICE_FILTER')
    const notionalF = filters.find((f) => f.filterType === 'MIN_NOTIONAL' || f.filterType === 'NOTIONAL')
    const hasAuthenticLot = Number(lot?.stepSize) > 0 && Number(lot?.minQty) > 0
    const entry = {
      until: now + (hasAuthenticLot ? 600_000 : 5_000),
      stepSize: hasAuthenticLot ? String(lot!.stepSize) : String(lot?.stepSize || '0.001'),
      minQty: hasAuthenticLot ? String(lot!.minQty) : '0',
      tickSize: String(priceF?.tickSize || '0.1'),
      minNotional: Number(notionalF?.notional ?? notionalF?.minNotional ?? 5),
      rulesVerified: hasAuthenticLot,
    }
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
    const now = Date.now()
    void this.feeds.start('um').catch(() => {})
    const liveMark = this.feeds.currentMark(sym)
    const freshLiveMark = liveMark && Number(liveMark.time) > 0 && Math.abs(now - Number(liveMark.time)) < 8_000 ? liveMark : null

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

    const [rules, book, markResp] = await Promise.all([
      this.symbolRules(sym),
      fetchBook(),
      freshLiveMark
        ? Promise.resolve(freshLiveMark)
        : this.api.read('futures_usds.markPrice', { symbol: sym }, 5000),
    ])

    const ticker = this.feeds.item('um', sym)
    const markItem = Array.isArray(markResp) ? markResp.find((x) => x.symbol === sym) : markResp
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
      status: String(r.algoStatus ?? r.status ?? r.orderStatus ?? 'NEW').toUpperCase(),
      origQty: String(r.quantity ?? r.origQty ?? '0'),
      executedQty: String(algo ? (r.actualQty ?? r.executedQty ?? '0') : (r.executedQty ?? '0')),
      avgPrice: String(algo ? (r.actualPrice ?? r.avgPrice ?? '0') : (r.avgPrice ?? '0')),
      price: String(r.price ?? '0'),
      stopPrice: String(r.triggerPrice ?? r.stopPrice ?? '0'),
      reduceOnly:
        r.reduceOnly === true ||
        String(r.reduceOnly).toLowerCase() === 'true' ||
        r.closePosition === true ||
        String(r.closePosition).toLowerCase() === 'true',
      updateTime: Number(r.updateTime ?? r.bookTime ?? r.time ?? Date.now()),
      ...(r.feeUsdt != null ? { feeUsdt: String(r.feeUsdt) } : {}),
      ...(r.realizedPnl != null ? { realizedPnl: String(r.realizedPnl) } : {}),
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
   * Cached for 30s and invalidated immediately on any live order event. Fail-closed on RPC error!
   */
  private async fetchExchangeDailyRealizedUsdt(uid: string): Promise<number> {
    const now = Date.now()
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

    for (let page = 1; page <= 12; page++) {
      const res = await this.api.read(
        'futures_usds.getIncomeHistory',
        { startTime: cursorStart, limit: 1000 },
        6000,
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
        const asset = String(item?.asset || 'USDT').toUpperCase()
        if (asset !== 'USDT') continue
        const kind = String(item?.incomeType || '').toUpperCase()
        if (!REALIZED_INCOME_TYPES.has(kind)) continue
        if (t < dayStart) continue
        const val = new Decimal(item?.income ?? 0)
        if (val.isFinite()) sum = sum.plus(val)
      }
      if (list.length < 1000) break
      check(page < 12, '当日交易所资金流水条数超过 12,000 条风控核验上限，已触发实盘保护拦截')
      cursorStart = maxTsInBatch > cursorStart ? maxTsInBatch : cursorStart + 1
    }

    const realized = Number(sum.toFixed(6))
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

  /**
   * Fail-closed account, position mode, open-order, and real daily income snapshot (P0-2, P0-5b & P1-2).
   * When `opts?.includeDailyPnl === false` (used strictly for existing position protection & reconciliation),
   * skips `getIncomeHistory` so temporary income-endpoint throttling never blocks re-attaching stop-losses.
   */
  getAccountSnapshot(
    symbol?: string,
    opts?: { includeDailyPnl?: boolean; includeOpenOrders?: boolean },
  ): Promise<UmAccountSnapshot> {
    let uid: string
    try {
      uid = this.assertAuthorized(false).uid
    } catch (e) {
      return Promise.reject(e)
    }
    const sym = symbol ? symbol.trim().toUpperCase() : undefined
    const includeDailyPnl = opts?.includeDailyPnl !== false
    const includeOpenOrders = opts?.includeOpenOrders !== false
    const flightKey = `${uid}:${sym || '*'}:${includeDailyPnl ? 1 : 0}:${includeOpenOrders ? 1 : 0}`
    const existingFlight = this.snapshotInFlight.get(flightKey)
    if (existingFlight) return existingFlight

    const task = (async (): Promise<UmAccountSnapshot> => {
      const symArgs = sym ? { symbol: sym } : {}
      const [hedgeMode, balancesRes, posRes, openRes, algoRes, realizedTodayUsdt] = await Promise.all([
        this.getCachedHedgeMode(uid),
        this.api.read('futures_usds.futuresAccountBalanceV3', {}, 6000),
        this.api.read('futures_usds.positionInformationV3', symArgs, 6000),
        includeOpenOrders ? this.api.read('futures_usds.currentAllOpenOrders', symArgs, 6000) : Promise.resolve([]),
        includeOpenOrders && this.api.catalog.entries.has('futures_usds.currentAllAlgoOpenOrders')
          ? this.api.read('futures_usds.currentAllAlgoOpenOrders', symArgs, 6000)
          : Promise.resolve([]),
        includeDailyPnl ? this.fetchExchangeDailyRealizedUsdt(uid) : Promise.resolve(0),
      ])

      const balances = rows(balancesRes, ['balances', 'assets'])
      const usdtRow = balances.find((b) => b.asset === 'USDT') ?? balances[0] ?? {}
      const walletBalance = Number(usdtRow.balance ?? usdtRow.walletBalance ?? 0)
      const availableUsdt = Number(usdtRow.availableBalance ?? usdtRow.free ?? walletBalance)

      const rawPos = rows(posRes, ['positions'])
      const positions: UmPosition[] = []
      let unrealizedPnlUsdt = 0
      let targetSymbolLeverage = 0
      for (const p of rawPos) {
        if (sym && p.symbol === sym && Number.isSafeInteger(Number(p.leverage)) && Number(p.leverage) > 0) {
          targetSymbolLeverage = Number(p.leverage)
        }
        const amt = new Decimal(p.positionAmt ?? 0)
        if (!amt.isFinite() || amt.isZero()) continue
        const side = amt.gt(0) ? 'LONG' : 'SHORT'
        const upnl = Number(p.unRealizedProfit ?? 0)
        unrealizedPnlUsdt += upnl
        positions.push({
          symbol: String(p.symbol),
          side,
          qty: amt.abs().toFixed(),
          entryPrice: Number(p.entryPrice ?? 0),
          markPrice: Number(p.markPrice ?? p.entryPrice ?? 0),
          unrealizedPnl: upnl,
          leverage: Number(p.leverage ?? 1),
        })
      }

      const openOrders = includeOpenOrders ? rows(openRes, ['orders']).map((o) => this.normalizeOrder(o, false)) : []
      const openAlgoOrders = includeOpenOrders ? rows(algoRes, ['orders']).map((o) => this.normalizeOrder(o, true)) : []

      const equityUsdt = walletBalance + unrealizedPnlUsdt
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
    this.invalidateIncomeCache()
    return this.normalizeOrder({ ...args, ...ack, clientOrderId: ack?.clientOrderId ?? req.clientOrderId }, false)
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
      return this.normalizeOrder({ ...args, ...ack, clientAlgoId: ack?.clientAlgoId ?? req.clientAlgoId }, true)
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
      args.timeInForce = 'GTC'
    }
    const ack = await this.api.invoke('futures_usds.newOrder', args, { account, autonomous: true })
    this.invalidateIncomeCache()
    return this.normalizeOrder({ ...args, ...ack, clientOrderId: ack?.clientOrderId ?? req.clientOrderId }, false)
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
      return this.normalizeOrder({ symbol: req.symbol, ...r, algoStatus: r?.algoStatus ?? 'CANCELED' }, true)
    }
    const cArgs: Dict = { symbol: req.symbol }
    if (req.orderId && /^\d+$/.test(req.orderId)) cArgs.orderId = Number(req.orderId)
    else if (req.clientOrderId) cArgs.origClientOrderId = req.clientOrderId
    const r = await this.api.invoke('futures_usds.cancelOrder', cArgs, { account, autonomous: true })
    return this.normalizeOrder({ symbol: req.symbol, ...r, status: r?.status ?? 'CANCELED' }, false)
  }
}
