import { Decimal } from 'decimal.js'
import type { Store } from './store'
import { addColumns, atomic, migrateSchema } from './schema'
import type { Feeds } from '../market/feeds'
import { ExchangeError } from './catalog'
import { check } from './rules'
import { utc8DayKey } from './riskGuard'
import type { Dict } from '../shared/model'
import type {
  UmAccountSnapshot,
  UmExecutionPort,
  UmMarketQuote,
  UmOrder,
  UmOrderEvent,
  UmPosition,
} from './autoGateway'

export type QuoteProvider = (symbol: string) => Promise<UmMarketQuote> | UmMarketQuote

const DEFAULT_PAPER_CAPITAL = 10_000
const MAKER_FEE_RATE = new Decimal('0.0002') // 2 bps
const TAKER_FEE_RATE = new Decimal('0.0005') // 5 bps
const DEFAULT_SLIPPAGE_RATE = new Decimal('0.0002') // 2 bps market/stop impact slippage when using synthetic spread
const FUNDING_INTERVAL_MS = 8 * 3600_000 // Standard Binance 8h UTC funding interval (00:00, 08:00, 16:00 UTC)

type StoredPaperPos = {
  symbol: string
  side: 'LONG' | 'SHORT'
  qty: string
  entryPrice: number
  leverage: number
  mfeUsdt: number
  maeUsdt: number
  createdAt: number
  lastFundingTs: number
  updatedAt: number
}

type StoredPaperOrder = UmOrder & {
  createdAt: number
}

export class PaperUmGateway implements UmExecutionPort {
  readonly env = 'paper' as const
  onOrderEvent?: (ev: UmOrderEvent) => void
  onReset?: () => void
  private seq = 1000
  private resetEpoch = 0
  private activeTickPromise: Promise<void> | null = null
  private quoteOverride?: QuoteProvider
  private rulesCache = new Map<
    string,
    { until: number; stepSize: string; tickSize: string; minQty: string; minNotional: number; rulesVerified?: boolean }
  >()

  constructor(
    private readonly store: Store,
    private readonly feeds: Feeds,
    quoteOverride?: QuoteProvider,
  ) {
    this.quoteOverride = quoteOverride
    migrateSchema(this.store.db, 'paper_um', `
      CREATE TABLE IF NOT EXISTS paper_um_account (
        account_key TEXT PRIMARY KEY,
        balance_usdt REAL NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS paper_um_leverage (
        account_key TEXT NOT NULL,
        symbol TEXT NOT NULL,
        leverage INTEGER NOT NULL,
        PRIMARY KEY (account_key, symbol)
      );
      CREATE TABLE IF NOT EXISTS paper_um_positions (
        account_key TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        qty TEXT NOT NULL,
        entry_price REAL NOT NULL,
        leverage INTEGER NOT NULL,
        mfe_usdt REAL NOT NULL DEFAULT 0,
        mae_usdt REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_funding_ts INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (account_key, symbol)
      );
      CREATE TABLE IF NOT EXISTS paper_um_orders (
        account_key TEXT NOT NULL,
        order_id TEXT PRIMARY KEY,
        client_order_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        is_algo INTEGER NOT NULL,
        side TEXT NOT NULL,
        position_side TEXT NOT NULL,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        orig_qty TEXT NOT NULL,
        executed_qty TEXT NOT NULL,
        avg_price TEXT NOT NULL,
        price TEXT NOT NULL,
        stop_price TEXT NOT NULL,
        reduce_only INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        fee_usdt TEXT NOT NULL DEFAULT '0',
        realized_pnl TEXT NOT NULL DEFAULT '0'
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_paper_um_client_id ON paper_um_orders(account_key, client_order_id);
      CREATE TABLE IF NOT EXISTS paper_um_realized (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_key TEXT NOT NULL,
        symbol TEXT NOT NULL,
        day_key TEXT NOT NULL,
        realized_pnl REAL NOT NULL,
        fee_usdt REAL NOT NULL,
        ts INTEGER NOT NULL
      );
    `, [
      (db) => {
        const orders = new Set(db.prepare('PRAGMA table_info(paper_um_orders)').all().map((r) => r.name))
        if (orders.has('update_time')) {
          if (orders.has('updated_at')) throw new Error('paper_um_orders 同时存在 update_time 和 updated_at')
          db.exec('ALTER TABLE paper_um_orders RENAME COLUMN update_time TO updated_at')
        }
        addColumns(db, 'paper_um_orders', ["fee_usdt TEXT NOT NULL DEFAULT '0'", "realized_pnl TEXT NOT NULL DEFAULT '0'"])
        addColumns(db, 'paper_um_positions', ['last_funding_ts INTEGER NOT NULL DEFAULT 0'])
      },
      (db) => {
        const positions = db.prepare('PRAGMA table_info(paper_um_positions)').all()
        if (!positions.some((r) => r.name === 'created_at')) {
          db.exec('ALTER TABLE paper_um_positions ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0')
          // Legacy positions have no entry timestamp. Use their last recorded time
          // as a conservative funding anchor, leaving existing funding slots intact.
          db.exec('UPDATE paper_um_positions SET created_at=updated_at')
        }
      },
    ])
    const maxRow = this.store.db
      .prepare('SELECT COUNT(*) AS cnt FROM paper_um_orders')
      .get() as { cnt?: number } | undefined
    this.seq = 1000 + Number(maxRow?.cnt ?? 0) * 2
    this.ensureAccount()
  }

  setQuoteProvider(fn?: QuoteProvider) {
    this.quoteOverride = fn
  }

  accountKey(): string {
    return 'paper:default'
  }

  private ensureAccount(initial = DEFAULT_PAPER_CAPITAL) {
    const now = Date.now()
    this.store.db
      .prepare('INSERT OR IGNORE INTO paper_um_account VALUES (?, ?, ?, ?)')
      .run(this.accountKey(), initial, now, now)
  }

  reset(initialUsdt = DEFAULT_PAPER_CAPITAL) {
    check(Number.isFinite(initialUsdt) && initialUsdt >= 10 && initialUsdt <= 1e8, '模拟本金须在 10 至 1亿 USDT 之间')
    this.resetEpoch++
    const k = this.accountKey()
    const now = Date.now()
    this.store.db.exec('BEGIN')
    try {
      this.store.db.prepare('DELETE FROM paper_um_positions WHERE account_key=?').run(k)
      this.store.db.prepare('DELETE FROM paper_um_orders WHERE account_key=?').run(k)
      this.store.db.prepare('DELETE FROM paper_um_realized WHERE account_key=?').run(k)
      this.store.db.prepare('INSERT OR REPLACE INTO paper_um_account VALUES (?, ?, ?, ?)').run(k, initialUsdt, now, now)
      this.store.db.exec('COMMIT')
    } catch (e) {
      this.store.db.exec('ROLLBACK')
      throw e
    }
    // P1-10: Synchronously notify TradePlanManager / HookEngine to abort any open paper plans & order hooks!
    try {
      this.onReset?.()
    } catch {}
    return this.getAccountSnapshot()
  }

  private buildPaperRuleEntry(sym: string, item: Dict | undefined, doneAt: number) {
    const filters: Dict[] = Array.isArray(item?.filters) ? item!.filters : []
    const lot = filters.find((f) => f.filterType === 'LOT_SIZE')
    const priceF = filters.find((f) => f.filterType === 'PRICE_FILTER')
    const notionalF = filters.find((f) => f.filterType === 'MIN_NOTIONAL' || f.filterType === 'NOTIONAL')
    const fallbackStep = sym.startsWith('BTC') || sym.startsWith('ETH') ? '0.001' : '0.01'
    const fallbackTick = sym.startsWith('BTC') ? '0.1' : '0.01'
    const hasAuthenticLot = Number(lot?.stepSize) > 0 && Number(lot?.minQty) > 0
    return {
      until: doneAt + (hasAuthenticLot ? 1_800_000 : 15_000),
      stepSize: hasAuthenticLot ? String(lot!.stepSize) : String(lot?.stepSize || fallbackStep),
      minQty: hasAuthenticLot ? String(lot!.minQty) : String(lot?.minQty || lot?.stepSize || fallbackStep),
      tickSize: String(priceF?.tickSize || fallbackTick),
      minNotional: Number(notionalF?.notional ?? notionalF?.minNotional ?? 5),
      rulesVerified: hasAuthenticLot,
    }
  }

  private async symbolRules(sym: string) {
    const now = Date.now()
    const cached = this.rulesCache.get(sym)
    if (cached && cached.until > now) return cached
    let symbols: Dict[] = []
    try {
      const res = await this.feeds.info('um', true)
      if (Array.isArray(res)) symbols = res
    } catch {}
    const doneAt = Date.now()
    for (const raw of symbols) {
      const s = typeof raw?.symbol === 'string' ? raw.symbol.trim().toUpperCase() : ''
      if (!s) continue
      const parsed = this.buildPaperRuleEntry(s, raw, doneAt)
      if (parsed.rulesVerified) this.rulesCache.set(s, parsed)
    }
    const hit = this.rulesCache.get(sym)
    if (hit && hit.until > doneAt) return hit
    const item = symbols.find((x) => x.symbol === sym)
    const entry = this.buildPaperRuleEntry(sym, item, doneAt)
    this.rulesCache.set(sym, entry)
    return entry
  }

  async getMarketQuote(symbol: string): Promise<UmMarketQuote> {
    const sym = symbol.trim().toUpperCase()
    if (this.quoteOverride) return await this.quoteOverride(sym)
    await this.feeds.start('um').catch(() => {})
    const rules = await this.symbolRules(sym)
    const liveBbo = this.feeds.micro?.peekBbo?.('um', sym, 10_000) ?? this.feeds.peekTapeBook?.('um', sym)
    const bookTick =
      liveBbo && Number(liveBbo.bidPrice) > 0 && Number(liveBbo.askPrice) >= Number(liveBbo.bidPrice)
        ? { bidPrice: liveBbo.bidPrice, askPrice: liveBbo.askPrice, time: (liveBbo as any).ts ?? Date.now() }
        : await this.feeds
            .get('https://fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=' + encodeURIComponent(sym), 1500, true)
            .catch(() => null)
    const ticker = this.feeds.item('um', sym)
    const mark = this.feeds.currentMark(sym)
    const markPrice = Number(mark?.markPrice ?? ticker?.price ?? bookTick?.bidPrice ?? 0)
    const lastPrice = Number(ticker?.price ?? markPrice)
    const realBid = Number(bookTick?.bidPrice ?? 0)
    const realAsk = Number(bookTick?.askPrice ?? 0)
    const bidPrice = realBid > 0 ? realBid : markPrice > 0 ? markPrice : 0
    const askPrice = realAsk > 0 ? realAsk : markPrice > 0 ? markPrice : 0
    const quoteTs = Number(bookTick?.time ?? mark?.time ?? ticker?.ts ?? 0)
    const fundingRate = mark?.lastFundingRate != null ? Number(mark.lastFundingRate) : undefined
    const nextFundingTime = mark?.nextFundingTime != null ? Number(mark.nextFundingTime) : undefined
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

  private getBalance(): number {
    this.ensureAccount()
    const row = this.store.db
      .prepare('SELECT balance_usdt FROM paper_um_account WHERE account_key=?')
      .get(this.accountKey()) as { balance_usdt: number } | undefined
    return Number(row?.balance_usdt ?? DEFAULT_PAPER_CAPITAL)
  }

  private addBalance(delta: number) {
    this.store.db
      .prepare('UPDATE paper_um_account SET balance_usdt = balance_usdt + ?, updated_at = ? WHERE account_key=?')
      .run(delta, Date.now(), this.accountKey())
  }

  private getSymbolLeverageSync(symbol: string): number {
    const row = this.store.db
      .prepare('SELECT leverage FROM paper_um_leverage WHERE account_key=? AND symbol=?')
      .get(this.accountKey(), symbol.trim().toUpperCase()) as { leverage: number } | undefined
    return Number(row?.leverage ?? 3)
  }

  async getSymbolLeverage(symbol: string): Promise<number> {
    return this.getSymbolLeverageSync(symbol)
  }

  async ensureLeverage(symbol: string, leverage: number): Promise<number> {
    const sym = symbol.trim().toUpperCase()
    check(Number.isSafeInteger(leverage) && leverage >= 1 && leverage <= 125, '无效模拟杠杆倍数')
    this.store.db
      .prepare('INSERT OR REPLACE INTO paper_um_leverage VALUES (?, ?, ?)')
      .run(this.accountKey(), sym, leverage)
    this.store.db
      .prepare('UPDATE paper_um_positions SET leverage=? WHERE account_key=? AND symbol=?')
      .run(leverage, this.accountKey(), sym)
    return leverage
  }

  private loadPositions(): StoredPaperPos[] {
    return this.store.db
      .prepare('SELECT * FROM paper_um_positions WHERE account_key=?')
      .all(this.accountKey())
      .map((r: any) => ({
        symbol: String(r.symbol),
        side: r.side === 'SHORT' ? 'SHORT' : 'LONG',
        qty: String(r.qty),
        entryPrice: Number(r.entry_price),
        leverage: Number(r.leverage),
        mfeUsdt: Number(r.mfe_usdt ?? 0),
        maeUsdt: Number(r.mae_usdt ?? 0),
        createdAt: Number(r.created_at),
        lastFundingTs: Number(r.last_funding_ts ?? 0),
        updatedAt: Number(r.updated_at),
      }))
  }

  private rowToOrder(r: any): StoredPaperOrder {
    return {
      symbol: String(r.symbol),
      orderId: String(r.order_id),
      clientOrderId: String(r.client_order_id),
      isAlgo: Boolean(r.is_algo),
      side: r.side === 'SELL' ? 'SELL' : 'BUY',
      positionSide: (['LONG', 'SHORT'].includes(r.position_side) ? r.position_side : 'BOTH') as 'BOTH' | 'LONG' | 'SHORT',
      type: String(r.type),
      status: String(r.status),
      origQty: String(r.orig_qty),
      executedQty: String(r.executed_qty),
      avgPrice: String(r.avg_price),
      price: String(r.price),
      stopPrice: String(r.stop_price),
      reduceOnly: Boolean(r.reduce_only),
      createdAt: Number(r.created_at),
      updateTime: Number(r.updated_at),
      ...(r.fee_usdt != null ? { feeUsdt: String(r.fee_usdt) } : {}),
      ...(r.realized_pnl != null ? { realizedPnl: String(r.realized_pnl) } : {}),
    }
  }

  private saveOrder(o: StoredPaperOrder) {
    this.store.db
      .prepare(
        `INSERT OR REPLACE INTO paper_um_orders (
           account_key, order_id, client_order_id, symbol, is_algo, side, position_side,
           type, status, orig_qty, executed_qty, avg_price, price, stop_price,
           reduce_only, created_at, updated_at, fee_usdt, realized_pnl
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        this.accountKey(),
        o.orderId,
        o.clientOrderId,
        o.symbol,
        o.isAlgo ? 1 : 0,
        o.side,
        o.positionSide,
        o.type,
        o.status,
        o.origQty,
        o.executedQty,
        o.avgPrice,
        o.price,
        o.stopPrice,
        o.reduceOnly ? 1 : 0,
        o.createdAt,
        o.updateTime,
        o.feeUsdt ?? '0',
        o.realizedPnl ?? '0',
      )
  }

  async getAccountSnapshot(
    symbol?: string,
    _opts?: { includeDailyPnl?: boolean; includeOpenOrders?: boolean },
  ): Promise<UmAccountSnapshot> {
    const symFilter = symbol ? symbol.trim().toUpperCase() : ''
    const balance = this.getBalance()
    const rawPos = this.loadPositions()
    const positions: UmPosition[] = []
    let unrealizedPnlUsdt = 0
    let usedMargin = 0

    for (const p of rawPos) {
      const q = await this.getMarketQuote(p.symbol).catch(() => null)
      const mark = q && q.markPrice > 0 ? q.markPrice : p.entryPrice
      const qtyDec = new Decimal(p.qty)
      const diff = p.side === 'LONG' ? new Decimal(mark).minus(p.entryPrice) : new Decimal(p.entryPrice).minus(mark)
      const upnl = Number(diff.mul(qtyDec).toFixed(6))
      const mfe = Math.max(p.mfeUsdt, upnl)
      const mae = Math.min(p.maeUsdt, upnl)
      if (mfe !== p.mfeUsdt || mae !== p.maeUsdt) {
        this.store.db
          .prepare('UPDATE paper_um_positions SET mfe_usdt=?, mae_usdt=? WHERE account_key=? AND symbol=?')
          .run(mfe, mae, this.accountKey(), p.symbol)
      }
      unrealizedPnlUsdt += upnl
      usedMargin += qtyDec.mul(mark).div(Math.max(1, p.leverage)).toNumber()
      if (!symFilter || p.symbol === symFilter) {
        positions.push({
          symbol: p.symbol,
          side: p.side,
          qty: p.qty,
          entryPrice: p.entryPrice,
          markPrice: mark,
          unrealizedPnl: upnl,
          leverage: p.leverage,
          mfeUsdt: mfe,
          maeUsdt: mae,
        })
      }
    }

    const allOpenRows = this.store.db
      .prepare(
        `SELECT * FROM paper_um_orders WHERE account_key=? AND status IN ('NEW','PARTIALLY_FILLED') ORDER BY created_at ASC`,
      )
      .all(this.accountKey())
      .map((r) => this.rowToOrder(r))

    // Account for initial margin reserved by open non-reduceOnly entry orders!
    for (const o of allOpenRows) {
      if (o.reduceOnly || o.isAlgo) continue
      const rem = Decimal.max(0, new Decimal(o.origQty).minus(o.executedQty))
      const px = Number(o.price)
      if (rem.gt(0) && px > 0) {
        const lev = this.getSymbolLeverageSync(o.symbol)
        usedMargin += rem.mul(px).div(Math.max(1, lev)).toNumber()
      }
    }

    const openRows = symFilter ? allOpenRows.filter((o) => o.symbol === symFilter) : allOpenRows

    const dayKey = utc8DayKey()
    const rRow = this.store.db
      .prepare('SELECT COALESCE(SUM(realized_pnl - fee_usdt), 0) AS net FROM paper_um_realized WHERE account_key=? AND day_key=?')
      .get(this.accountKey(), dayKey) as { net?: number } | undefined
    const realizedTodayUsdt = Number(rRow?.net ?? 0)
    const equityUsdt = balance + unrealizedPnlUsdt
    const availableUsdt = Math.max(0, equityUsdt - usedMargin)

    return {
      env: 'paper',
      accountKey: this.accountKey(),
      equityUsdt,
      availableUsdt,
      unrealizedPnlUsdt,
      realizedTodayUsdt,
      dailyNetPnlUsdt: realizedTodayUsdt + unrealizedPnlUsdt,
      hedgeMode: false,
      multiAssetsMargin: true,
      assets: {
        USDT: {
          asset: 'USDT',
          walletBalance: balance,
          availableBalance: availableUsdt,
        },
      },
      defaultLeverage: symFilter ? this.getSymbolLeverageSync(symFilter) : 3,
      positions,
      openOrders: openRows.filter((o) => !o.isAlgo),
      openAlgoOrders: openRows.filter((o) => o.isAlgo),
    }
  }

  private emit(
    order: StoredPaperOrder,
    status: UmOrderEvent['status'],
    realizedPnl = '0',
    feeUsdt = '0',
    posMfeUsdt?: number,
    posMaeUsdt?: number,
  ) {
    this.onOrderEvent?.({
      env: 'paper',
      accountKey: this.accountKey(),
      symbol: order.symbol,
      orderId: order.orderId,
      clientOrderId: order.clientOrderId,
      isAlgo: order.isAlgo,
      side: order.side,
      positionSide: order.positionSide,
      orderType: order.type,
      ...(order.timeInForce ? { timeInForce: order.timeInForce } : {}),
      ...(typeof order.isMaker === 'boolean' ? { isMaker: order.isMaker } : {}),
      status,
      origQty: order.origQty,
      executedQty: order.executedQty,
      avgPrice: order.avgPrice,
      price: order.price,
      stopPrice: order.stopPrice,
      reduceOnly: order.reduceOnly,
      realizedPnl,
      feeUsdt,
      eventTime: order.updateTime,
      ...(posMfeUsdt != null ? { posMfeUsdt } : {}),
      ...(posMaeUsdt != null ? { posMaeUsdt } : {}),
    })
  }

  /**
   * IV-3: Apply 2 bps market/stop impact slippage ON TOP OF top-of-book bid/ask (whether real L1 bookTicker or mark fallback).
   */
  private marketImpactPrice(side: 'BUY' | 'SELL', quote: UmMarketQuote): number {
    const base = side === 'BUY' ? (quote.askPrice || quote.markPrice) : (quote.bidPrice || quote.markPrice)
    if (!(base > 0)) return 0
    const slipped =
      side === 'BUY'
        ? new Decimal(base).mul(new Decimal(1).plus(DEFAULT_SLIPPAGE_RATE))
        : new Decimal(base).mul(new Decimal(1).minus(DEFAULT_SLIPPAGE_RATE))
    return Number(slipped.toFixed(6))
  }

  private applyFill(
    order: StoredPaperOrder,
    fillPrice: number,
    isMaker: boolean,
    requireActiveInDb = false,
  ) {
    // Commit the order claim, position, balance and realized ledger together.
    // A failed write leaves resting orders eligible for the next tick.
    const notify = atomic(this.store.db, () => this.persistFill(order, fillPrice, isMaker, requireActiveInDb))
    notify?.()
  }

  private persistFill(
    order: StoredPaperOrder,
    fillPrice: number,
    isMaker: boolean,
    requireActiveInDb: boolean,
  ): (() => void) | undefined {
    const qty = new Decimal(order.origQty).minus(order.executedQty)
    if (qty.lte(0)) return
    const k = this.accountKey()
    const now = Date.now()
    if (requireActiveInDb) {
      // P1-1: Atomic SQLite claim prevents duplicate fills or resurrecting deleted orders after reset()!
      const claimed = this.store.db
        .prepare(
          `UPDATE paper_um_orders SET status='FILLING', updated_at=?
           WHERE account_key=? AND order_id=? AND status IN ('NEW','PARTIALLY_FILLED')`,
        )
        .run(now, k, order.orderId)
      if (Number(claimed.changes ?? 0) === 0) return
    }
    const feeRate = isMaker ? MAKER_FEE_RATE : TAKER_FEE_RATE
    let fee = qty.mul(fillPrice).mul(feeRate)
    const existingRow = this.store.db
      .prepare('SELECT * FROM paper_um_positions WHERE account_key=? AND symbol=?')
      .get(k, order.symbol) as any

    const orderDir: 'LONG' | 'SHORT' = order.side === 'BUY' ? 'LONG' : 'SHORT'
    let realized = new Decimal(0)
    let capturedMfe: number | undefined
    let capturedMae: number | undefined
    const lev = this.getSymbolLeverageSync(order.symbol)
    const initFundingAnchor = Math.floor(now / FUNDING_INTERVAL_MS) * FUNDING_INTERVAL_MS

    if (!existingRow) {
      if (order.reduceOnly) {
        order.status = 'EXPIRED'
        order.updateTime = now
        this.saveOrder(order)
        return () => this.emit(order, 'EXPIRED', '0', '0')
      }
      this.store.db
        .prepare(
          'INSERT INTO paper_um_positions (account_key, symbol, side, qty, entry_price, leverage, mfe_usdt, mae_usdt, created_at, last_funding_ts, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)',
        )
        .run(k, order.symbol, orderDir, qty.toFixed(), fillPrice, lev, now, initFundingAnchor, now)
    } else {
      const posSide: 'LONG' | 'SHORT' = existingRow.side === 'SHORT' ? 'SHORT' : 'LONG'
      const posQty = new Decimal(existingRow.qty)
      const posEntry = new Decimal(existingRow.entry_price)

      if (posSide === orderDir) {
        if (order.reduceOnly) {
          order.status = 'EXPIRED'
          order.updateTime = now
          this.saveOrder(order)
          return () => this.emit(order, 'EXPIRED', '0', '0')
        }
        const totalQty = posQty.plus(qty)
        const nextEntry = posQty.mul(posEntry).plus(qty.mul(fillPrice)).div(totalQty)
        this.store.db
          .prepare('UPDATE paper_um_positions SET qty=?, entry_price=?, updated_at=? WHERE account_key=? AND symbol=?')
          .run(totalQty.toFixed(), nextEntry.toNumber(), now, k, order.symbol)
      } else {
        const closedQty = Decimal.min(posQty, qty)
        const execActual = order.reduceOnly ? closedQty : qty
        fee = execActual.mul(fillPrice).mul(feeRate)
        const pnlPerUnit = posSide === 'LONG' ? new Decimal(fillPrice).minus(posEntry) : posEntry.minus(fillPrice)
        realized = pnlPerUnit.mul(closedQty)

        // IV-2: Capture peak MFE / MAE of the position BEFORE reducing or deleting paper_um_positions!
        const fullPosUpnlAtExit = Number(pnlPerUnit.mul(posQty).toFixed(6))
        capturedMfe = Math.max(Number(existingRow.mfe_usdt ?? 0), fullPosUpnlAtExit)
        capturedMae = Math.min(Number(existingRow.mae_usdt ?? 0), fullPosUpnlAtExit)

        const remPos = posQty.minus(closedQty)
        const leftoverOrder = order.reduceOnly ? new Decimal(0) : qty.minus(closedQty)

        if (remPos.gt(0)) {
          this.store.db
            .prepare('UPDATE paper_um_positions SET qty=?, mfe_usdt=?, mae_usdt=?, updated_at=? WHERE account_key=? AND symbol=?')
            .run(remPos.toFixed(), capturedMfe, capturedMae, now, k, order.symbol)
        } else if (leftoverOrder.gt(0)) {
          this.store.db
            .prepare(
              'UPDATE paper_um_positions SET side=?, qty=?, entry_price=?, mfe_usdt=0, mae_usdt=0, created_at=?, last_funding_ts=?, updated_at=? WHERE account_key=? AND symbol=?',
            )
            .run(orderDir, leftoverOrder.toFixed(), fillPrice, now, initFundingAnchor, now, k, order.symbol)
        } else {
          this.store.db.prepare('DELETE FROM paper_um_positions WHERE account_key=? AND symbol=?').run(k, order.symbol)
        }
        order.executedQty = execActual.toFixed()
      }
    }

    if (order.status !== 'EXPIRED') {
      if (new Decimal(order.executedQty).lte(0)) order.executedQty = qty.toFixed()
      order.avgPrice = String(fillPrice)
      order.status = 'FILLED'
      order.isMaker = isMaker
      order.updateTime = now
      order.feeUsdt = new Decimal(order.feeUsdt || '0').plus(fee).toFixed(6)
      order.realizedPnl = new Decimal(order.realizedPnl || '0').plus(realized).toFixed(6)
      if (capturedMfe != null) order.posMfeUsdt = capturedMfe
      if (capturedMae != null) order.posMaeUsdt = capturedMae
      this.saveOrder(order)
      const netDelta = realized.minus(fee).toNumber()
      this.addBalance(netDelta)
      this.store.db
        .prepare('INSERT INTO paper_um_realized (account_key, symbol, day_key, realized_pnl, fee_usdt, ts) VALUES (?, ?, ?, ?, ?, ?)')
        .run(k, order.symbol, utc8DayKey(now), realized.toNumber(), fee.toNumber(), now)
      return () => this.emit(order, 'FILLED', realized.toFixed(6), fee.toFixed(6), capturedMfe, capturedMae)
    }
  }

  /**
   * 8-hour perpetual funding fee settlement (00:00, 08:00, 16:00 UTC boundaries).
   */
  private settleFundingForPosition(p: StoredPaperPos, q: UmMarketQuote, now: number) {
    if (q.fundingRate == null || !Number.isFinite(q.fundingRate) || !(q.markPrice > 0)) return
    const currentSlot = Math.floor(now / FUNDING_INTERVAL_MS) * FUNDING_INTERVAL_MS
    const anchor = p.lastFundingTs > 0 ? p.lastFundingTs : Math.floor((p.createdAt || now) / FUNDING_INTERVAL_MS) * FUNDING_INTERVAL_MS
    if (currentSlot <= anchor) return

    const k = this.accountKey()
    const notional = new Decimal(p.qty).mul(q.markPrice)
    const charge = p.side === 'LONG' ? notional.mul(q.fundingRate) : notional.mul(-q.fundingRate)
    const fundingPnl = charge.neg().toNumber()

    this.store.db
      .prepare('UPDATE paper_um_positions SET last_funding_ts=?, updated_at=? WHERE account_key=? AND symbol=?')
      .run(currentSlot, now, k, p.symbol)
    if (fundingPnl !== 0) {
      this.addBalance(fundingPnl)
      this.store.db
        .prepare('INSERT INTO paper_um_realized (account_key, symbol, day_key, realized_pnl, fee_usdt, ts) VALUES (?, ?, ?, ?, 0, ?)')
        .run(k, p.symbol, utc8DayKey(now), fundingPnl, currentSlot)
    }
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
    const startEpoch = this.resetEpoch
    const sym = req.symbol.trim().toUpperCase()
    const existing = await this.queryOrder({ symbol: sym, clientOrderId: req.clientOrderId })
    check(!existing, '重复的 clientOrderId: ' + req.clientOrderId)
    const quote = await this.getMarketQuote(sym)
    check(this.resetEpoch === startEpoch, '模拟账户在委托处理期间已重置，已取消旧开仓委托')
    check(quote.markPrice > 0, '模拟盘缺少实时行情数据')

    // IV-1: Margin & available balance check (-2019 Margin is insufficient)
    const snap = await this.getAccountSnapshot(sym)
    check(this.resetEpoch === startEpoch, '模拟账户在委托处理期间已重置，已取消旧开仓委托')
    const lev = this.getSymbolLeverageSync(sym)
    const refPx =
      req.type === 'LIMIT'
        ? Number(req.price)
        : req.side === 'BUY'
          ? (quote.askPrice || quote.markPrice)
          : (quote.bidPrice || quote.markPrice)
    check(Number.isFinite(refPx) && refPx > 0, '委托参考价无效')
    const orderNotional = new Decimal(req.quantity).mul(refPx)
    const requiredMargin = orderNotional.div(Math.max(1, lev)).plus(orderNotional.mul(TAKER_FEE_RATE)).toNumber()
    if (snap.availableUsdt < requiredMargin) {
      throw new ExchangeError('-2019', 'Margin is insufficient.', true)
    }

    const now = Date.now()
    const order: StoredPaperOrder = {
      symbol: sym,
      orderId: String(++this.seq),
      clientOrderId: req.clientOrderId,
      isAlgo: false,
      side: req.side,
      positionSide: 'BOTH',
      type: req.type,
      ...(req.timeInForce ? { timeInForce: req.timeInForce } : {}),
      status: 'NEW',
      origQty: req.quantity,
      executedQty: '0',
      avgPrice: '0',
      price: req.price ?? '0',
      stopPrice: '0',
      reduceOnly: false,
      createdAt: now,
      updateTime: now,
    }

    if (req.type === 'MARKET') {
      const fillPx = this.marketImpactPrice(req.side, quote)
      this.applyFill(order, fillPx, false)
      return order
    }

    const limitPx = Number(req.price)
    check(Number.isFinite(limitPx) && limitPx > 0, '限价单价格无效')
    const crosses = req.side === 'BUY' ? (quote.askPrice || quote.markPrice) <= limitPx : (quote.bidPrice || quote.markPrice) >= limitPx
    if (crosses && req.timeInForce === 'GTX') {
      throw new ExchangeError('-5022', 'Due to the order could not be executed as maker, the Post Only order will be rejected.', true)
    }
    if (!crosses && (req.timeInForce === 'IOC' || req.timeInForce === 'FOK')) {
      // P1-11: IOC / FOK limit orders that cannot fill immediately MUST expire immediately!
      order.status = 'EXPIRED'
      order.executedQty = '0'
      this.saveOrder(order)
      this.emit(order, 'EXPIRED', '0', '0')
      return order
    }
    if (crosses) {
      const fillPx = req.side === 'BUY' ? Math.min(limitPx, quote.askPrice || limitPx) : Math.max(limitPx, quote.bidPrice || limitPx)
      this.applyFill(order, fillPx, false)
    } else {
      this.saveOrder(order)
      this.emit(order, 'NEW')
    }
    return order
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
    const startEpoch = this.resetEpoch
    const sym = req.symbol.trim().toUpperCase()
    const quote = await this.getMarketQuote(sym)
    check(this.resetEpoch === startEpoch, '模拟账户在委托处理期间已重置，已取消旧保护单')
    check(quote.markPrice > 0, '模拟盘缺少有效标记价')
    const trig = Number(req.triggerPrice)
    check(Number.isFinite(trig) && trig > 0, '触发价无效')

    // Match Binance -2021 immediate-trigger behavior on MARK_PRICE
    const wouldTrigger =
      req.type === 'STOP_MARKET'
        ? req.side === 'SELL'
          ? quote.markPrice <= trig
          : quote.markPrice >= trig
        : req.side === 'SELL'
          ? quote.markPrice >= trig
          : quote.markPrice <= trig

    if (wouldTrigger) {
      throw new ExchangeError('-2021', 'Order would immediately trigger.', true)
    }

    const now = Date.now()
    const order: StoredPaperOrder = {
      symbol: sym,
      orderId: 'algo_' + ++this.seq,
      clientOrderId: req.clientAlgoId,
      isAlgo: true,
      side: req.side,
      positionSide: 'BOTH',
      type: req.type,
      status: 'NEW',
      origQty: req.quantity,
      executedQty: '0',
      avgPrice: '0',
      price: '0',
      stopPrice: req.triggerPrice,
      reduceOnly: true,
      createdAt: now,
      updateTime: now,
    }
    this.saveOrder(order)
    this.emit(order, 'NEW')
    return order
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
    const startEpoch = this.resetEpoch
    const sym = req.symbol.trim().toUpperCase()
    const quote = await this.getMarketQuote(sym)
    check(this.resetEpoch === startEpoch, '模拟账户在委托处理期间已重置，已取消旧平仓单')
    check(quote.markPrice > 0, '模拟盘缺少实时行情')
    const now = Date.now()
    const order: StoredPaperOrder = {
      symbol: sym,
      orderId: String(++this.seq),
      clientOrderId: req.clientOrderId,
      isAlgo: false,
      side: req.side,
      positionSide: 'BOTH',
      type: req.type,
      ...(req.timeInForce ? { timeInForce: req.timeInForce } : {}),
      status: 'NEW',
      origQty: req.quantity,
      executedQty: '0',
      avgPrice: '0',
      price: req.price ?? '0',
      stopPrice: '0',
      reduceOnly: true,
      createdAt: now,
      updateTime: now,
    }
    if (req.type === 'MARKET') {
      const fillPx = this.marketImpactPrice(req.side, quote)
      this.applyFill(order, fillPx, false)
    } else {
      const limitPx = Number(req.price)
      check(Number.isFinite(limitPx) && limitPx > 0, '限价平仓价格无效')
      const crosses = req.side === 'BUY' ? (quote.askPrice || quote.markPrice) <= limitPx : (quote.bidPrice || quote.markPrice) >= limitPx
      if (crosses && req.timeInForce === 'GTX') {
        throw new ExchangeError(
          '-5022',
          'Due to the order could not be executed as maker, the Post Only order will be rejected.',
          true,
        )
      }
      if (!crosses && (req.timeInForce === 'IOC' || req.timeInForce === 'FOK')) {
        order.status = 'EXPIRED'
        order.executedQty = '0'
        this.saveOrder(order)
        this.emit(order, 'EXPIRED', '0', '0')
        return order
      }
      if (crosses) {
        const fillPx = req.side === 'BUY' ? Math.min(limitPx, quote.askPrice || limitPx) : Math.max(limitPx, quote.bidPrice || limitPx)
        this.applyFill(order, fillPx, false)
      } else {
        this.saveOrder(order)
        this.emit(order, 'NEW')
      }
    }
    return order
  }

  async queryOrder(req: {
    symbol: string
    clientOrderId?: string
    orderId?: string
    isAlgo?: boolean
  }): Promise<UmOrder | null> {
    const k = this.accountKey()
    const row = req.clientOrderId
      ? this.store.db.prepare('SELECT * FROM paper_um_orders WHERE account_key=? AND client_order_id=?').get(k, req.clientOrderId)
      : req.orderId
        ? this.store.db.prepare('SELECT * FROM paper_um_orders WHERE account_key=? AND order_id=?').get(k, req.orderId)
        : null
    return row ? this.rowToOrder(row) : null
  }

  async cancelOrder(req: {
    symbol: string
    clientOrderId?: string
    orderId?: string
    isAlgo?: boolean
  }): Promise<UmOrder> {
    const existing = await this.queryOrder(req)
    if (!existing) throw new ExchangeError('-2011', 'Unknown order sent.', true)
    if (!['NEW', 'PARTIALLY_FILLED'].includes(existing.status)) return existing
    const updated: StoredPaperOrder = {
      ...(existing as StoredPaperOrder),
      status: 'CANCELED',
      updateTime: Date.now(),
    }
    this.saveOrder(updated)
    this.emit(updated, 'CANCELED')
    return updated
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.activeTickPromise) return this.activeTickPromise
    const run = this.runTickInternal(now).finally(() => {
      if (this.activeTickPromise === run) this.activeTickPromise = null
    })
    this.activeTickPromise = run
    return run
  }

  private async runTickInternal(now: number): Promise<void> {
    const startEpoch = this.resetEpoch
    const k = this.accountKey()
    const openRows = this.store.db
      .prepare(`SELECT * FROM paper_um_orders WHERE account_key=? AND status IN ('NEW','PARTIALLY_FILLED') ORDER BY created_at ASC`)
      .all(k)
      .map((r) => this.rowToOrder(r))

    const posList = this.loadPositions()
    const symbols = new Set<string>([...openRows.map((o) => o.symbol), ...posList.map((p) => p.symbol)])
    if (!symbols.size) return

    const quotes = new Map<string, UmMarketQuote>()
    for (const sym of symbols) {
      const q = await this.getMarketQuote(sym).catch(() => null)
      if (this.resetEpoch !== startEpoch) return
      if (q && q.markPrice > 0 && Math.abs(now - q.quoteTs) <= 30_000) quotes.set(sym, q)
    }
    if (this.resetEpoch !== startEpoch) return

    const freshPositions = this.loadPositions()
    for (const p of freshPositions) {
      if (this.resetEpoch !== startEpoch) return
      const q = quotes.get(p.symbol)
      if (!q) continue
      this.settleFundingForPosition(p, q, now)
      const qtyDec = new Decimal(p.qty)
      const diff = p.side === 'LONG' ? new Decimal(q.markPrice).minus(p.entryPrice) : new Decimal(p.entryPrice).minus(q.markPrice)
      const upnl = Number(diff.mul(qtyDec).toFixed(6))
      const mfe = Math.max(p.mfeUsdt, upnl)
      const mae = Math.min(p.maeUsdt, upnl)
      if (mfe !== p.mfeUsdt || mae !== p.maeUsdt) {
        this.store.db
          .prepare('UPDATE paper_um_positions SET mfe_usdt=?, mae_usdt=? WHERE account_key=? AND symbol=?')
          .run(mfe, mae, k, p.symbol)
      }
    }

    for (const o of openRows) {
      if (this.resetEpoch !== startEpoch) return
      const q = quotes.get(o.symbol)
      if (!q) continue
      if (!o.isAlgo && o.type === 'LIMIT') {
        const px = Number(o.price)
        const ref = o.side === 'BUY' ? (q.askPrice || q.lastPrice || q.markPrice) : (q.bidPrice || q.lastPrice || q.markPrice)
        const hit = o.side === 'BUY' ? ref <= px : ref >= px
        if (hit) this.applyFill(o, px, true, true)
      } else if (o.isAlgo && (o.type === 'STOP_MARKET' || o.type === 'TAKE_PROFIT_MARKET')) {
        const trig = Number(o.stopPrice)
        const hit =
          o.type === 'STOP_MARKET'
            ? o.side === 'SELL'
              ? q.markPrice <= trig
              : q.markPrice >= trig
            : o.side === 'SELL'
              ? q.markPrice >= trig
              : q.markPrice <= trig
        if (hit) {
          const fillPx = this.marketImpactPrice(o.side, q)
          this.applyFill(o, fillPx, false, true)
        }
      }
    }
  }
}
