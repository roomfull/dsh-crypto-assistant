import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { Decimal } from 'decimal.js'
import type { Store } from './store'
import { addColumns, migrateSchema } from './schema'
import { RiskGuard, utc8DayKey } from './riskGuard'
import { ExchangeError, sanitizeMessage } from './catalog'
import { check } from './rules'
import {
  inferUmMarginAsset,
  roundToStep,
  USD_STABLE_MARGIN_ASSETS,
  type UmAccountSnapshot,
  type UmExecutionPort,
  type UmMarketQuote,
  type UmOrder,
  type UmOrderEvent,
  type UmOrderTradeFill,
} from './autoGateway'
import type { WorkspaceMirror } from './workspaceMirror'
import type { PlanPushEvent } from './pushNotifier'
import type { MicrostructureSnapshot } from '../market/microstructure'
import {
  buildZoneLadderSlices,
  computeSmartGtxPrice,
  createInitialTcaMetrics,
  evaluateCancelIfGuard,
  evaluateToxicityShieldAction,
  evaluateTriggerActivation,
  isPostFillMarkoutDue,
  normalizeCancelIfPolicy,
  normalizeToxicityShield,
  parseJsonSafe,
  previewZoneWeightedAvgPrice,
  recordTcaMakerTakerFill,
  samplePostFillMarkouts,
  updateFillTcaMetrics,
  updatePreFillTcaOnTick,
  type ChildEntryOrderRef,
  type EntryBandPolicy,
  type ExecEntryMode,
  type LiveTickSnapshot,
  type PlanExecPolicy,
  type PlanTcaMetrics,
  type TriggerPolicy,
  type ZoneLadderPolicy,
} from './algoExecution'
import type { Dict } from '../shared/model'

export type PlanStatus =
  | 'REGISTERED'
  | 'ARMED'
  | 'ENTRY_WORKING'
  | 'RECONCILING'
  | 'PROTECTING'
  | 'PROTECTED'
  | 'EMERGENCY_CLOSING'
  | 'CLOSED'
  | 'CANCELED'
  | 'REJECTED'

export type PendingCancelOrderRef = {
  clientOrderId: string
  orderId?: string
  isAlgo: boolean
}

export type TradePlanRecord = {
  planId: string
  env: 'paper' | 'live'
  accountKey: string
  sessionId: string
  managerSessionId: string
  symbol: string
  side: 'LONG' | 'SHORT'
  leverage: number
  hedgeMode: boolean
  status: PlanStatus
  entryType: 'LIMIT' | 'MARKET'
  entryPrice: number | null
  targetQty: string
  filledQty: string
  closedQty: string
  closedQuote?: string
  avgEntryPrice: number
  avgExitPrice: number
  stopLossPrice: number
  takeProfitPrice: number | null
  entryClientId: string
  entryOrderId: string
  entryBaseFilledQty: string
  entryBaseOpenQty: string
  entryBaseAvgPrice: number
  entryOrderExecQty: string
  entryOrderAvgPrice: number
  entryOrderFeeUsdt: number
  slClientId: string
  slOrderId: string
  slCoveredQty: string
  tpClientId: string
  tpOrderId: string
  tpCoveredQty: string
  closeClientId: string
  closeOrderId: string
  closeFilledQty: string
  closeBaseClosedQty: string
  closeBaseAvgExitPrice: number
  closeFeeUsdt: number
  pendingCancelOrders: PendingCancelOrderRef[]
  reconcileMisses: number
  unfilledTimeoutSec: number
  expiresAt: number | null
  wakeOnFill: boolean
  strategyId: string
  strategyVersion: string
  strategyHash: string
  memoryHash: string
  modelId: string
  thesis: string
  marketSnapshot: Dict
  realizedPnl: number
  feeUsdt: number
  mfeUsdt: number
  maeUsdt: number
  closeReason: string
  closedDay: string
  closedAt: number | null
  lastError: string
  lastProtectedAt: number
  lastExposureAddAt: number
  riskDecisionDeadlineAt: number
  riskBreachReason: string
  costVerifyPending: boolean
  execPolicy?: PlanExecPolicy
  tcaMetrics?: PlanTcaMetrics
  riskAdvisory?: string
  createdAt: number
  updatedAt: number
}

export type PlanOrderRole = 'ENTRY' | 'ADD' | 'CLOSE' | 'TRIM' | 'EMG' | 'SL' | 'TP'

export type PlanOrderRow = {
  accountKey: string
  clientOrderId: string
  orderId: string
  planId: string
  symbol: string
  role: PlanOrderRole
  side: 'BUY' | 'SELL'
  origQty: string
  execQty: string
  cumQuote: string
  feeUsdt: number
  feeExact: string
  nettedQty: string
  priceVerified: boolean
  entryAnchorPrice: number
  creditedQty: string
  creditedPnl: number
  explicitPnlSum: number
  explicitPnlQty: string
  fillQuoteSum: string
  fillQuoteQty: string
  status: string
  createdAt: number
  updatedAt: number
}

type PendingHandoffRow = {
  handoffId: string
  env: 'paper' | 'live'
  accountKey: string
  symbol: string
  sourcePlanId: string
  clientOrderId: string
  side: 'LONG' | 'SHORT'
  deltaQty: string
  sliceAvgPrice: number
  feeUsdt: number
  state: 'PENDING' | 'APPLIED' | 'CANCELED'
  createdAt: number
  updatedAt: number
}

export type PlanWakeNotice = {
  env: 'paper' | 'live'
  accountKey: string
  sessionId: string
  priority: 'CRITICAL' | 'TRADE'
  summary: string
  detail: Dict
}

export type ActivePlansBlockerCounts = {
  total: number
  holdingPlans: number
  unfilledEntryOrders: number
  activeStopOrders: number
  reconcilingOrders: number
}

const TERMINAL_PLAN_STATES = new Set<PlanStatus>(['CLOSED', 'CANCELED', 'REJECTED'])
const INVALID_PROTECTION_STATES = new Set(['CANCELED', 'EXPIRED', 'REJECTED'])
const IN_FLIGHT_ALGO_STATES = new Set(['TRIGGERING', 'TRIGGERED'])
const PROTECTION_SETTLE_GRACE_MS = 15_000
const RECONCILE_NOT_FOUND_GRACE_MS = 15_000
const makeClientId = (prefix: string) => prefix + randomUUID().replaceAll('-', '').slice(0, 28)

function isMcpExtraVerificationError(err: unknown): boolean {
  if (!err) return false
  const e = err as any
  if (e?.mcpCode === -32042 || e?.code === -32042 || e?.code === '-32042') return true
  return /-32042|额外验证/.test(String(e?.message || err))
}

function isUnknownOrderError(err: unknown): boolean {
  if (!err) return false
  const code = String((err as any)?.code ?? '')
  if (code === '-2011' || code === '-2013') return true
  const m = String((err as Error)?.message || err)
  return /-2011|-2013|Unknown order|Order does not exist|Order not found|找不到该订单|订单不存在/i.test(m)
}

export class TradePlanManager {
  private planLocks = new Map<string, Promise<unknown>>()
  private handoffLocks = new Map<string, Promise<unknown>>()
  private heldHandoffLockCtx = new AsyncLocalStorage<Set<string>>()
  private envReconcilePromises = new Map<string, Promise<{ env: string; checked: number; plans: TradePlanRecord[] }>>()
  private seenEmptySnapRefs = new WeakSet<object>()
  private emptySnapCounts = new Map<string, number>()
  private lastLiveDailyLossCheckAt = 0
  private lastLiveUnownedScanAt = 0
  private lastLivePlanPatrolAt = new Map<string, number>()
  private ticking = false

  private streamConnected?: boolean
  private patrolRound = 0
  private patrol?: {
    account: string
    revision?: number
    at: number
    until: number
    round: number
    reusedOrders: boolean
    task: Promise<UmAccountSnapshot | null>
  }
  private patrolOrders?: Pick<UmAccountSnapshot, 'openOrders' | 'openAlgoOrders'> & {
    account: string; revision: number; at: number
  }
  private dirtySymbols = new Map<string, boolean>() // true if an order event needs reconciliation
  private changedAccount = ''
  private accountRiskDirty = false
  private dailyDirty = false
  private dailyRetryAt = 0
  private microProvider?: (symbol: string, now?: number) => MicrostructureSnapshot | null
  private liveTicks = new Map<string, LiveTickSnapshot & { ts: number }>()
  private algoStepping = new Set<string>()
  private activeAlgoWatchCache: { at: number; plans: TradePlanRecord[] } = { at: 0, plans: [] }
  private lastPreFillTcaSaveAt = new Map<string, number>()

  setMicrostructureProvider(fn?: (symbol: string, now?: number) => MicrostructureSnapshot | null) {
    this.microProvider = fn
  }

  getLatestTick(symbol: string): (LiveTickSnapshot & { ts: number }) | undefined {
    return this.liveTicks.get(String(symbol || '').trim().toUpperCase())
  }

  private recordQuoteIntoTickCache(symbol: string, quote: { markPrice?: number; lastPrice?: number; bidPrice?: number; askPrice?: number }, ts = Date.now()) {
    const sym = String(symbol || '').trim().toUpperCase()
    if (!sym) return
    const prev = this.liveTicks.get(sym)
    this.liveTicks.set(sym, {
      markPrice: quote.markPrice && quote.markPrice > 0 ? quote.markPrice : prev?.markPrice,
      lastPrice: quote.lastPrice && quote.lastPrice > 0 ? quote.lastPrice : prev?.lastPrice,
      bidPrice: quote.bidPrice && quote.bidPrice > 0 ? quote.bidPrice : prev?.bidPrice,
      askPrice: quote.askPrice && quote.askPrice > 0 ? quote.askPrice : prev?.askPrice,
      ts,
    })
  }

  onRealtimeQuoteTick(symbol: string, tick: LiveTickSnapshot, now = Date.now()): void {
    if (this.store.closed) return
    const sym = String(symbol || '').trim().toUpperCase()
    if (!sym) return
    this.recordQuoteIntoTickCache(sym, tick, now)

    if (now - this.activeAlgoWatchCache.at > 1000) {
      try {
        this.activeAlgoWatchCache = {
          at: now,
          plans: this.listPlans({ activeOnly: true, limit: 100 }),
        }
      } catch {
        return
      }
    }
    for (const p of this.activeAlgoWatchCache.plans) {
      if (TERMINAL_PLAN_STATES.has(p.status) || p.status === 'EMERGENCY_CLOSING') continue
      const watchesCross = Boolean(p.execPolicy?.cancelIf?.cross?.some((c) => c.symbol === sym))
      if (p.symbol === sym || watchesCross) {
        void this.stepSinglePlanAlgo(p.planId, now, true).catch(() => {})
      }
    }
  }

  setStreamConnected(connected: boolean) {
    if (connected !== this.streamConnected) {
      this.patrol = undefined
      this.patrolOrders = undefined
    }
    this.streamConnected = connected
  }

  notifyLiveStreamActivity(event: { accountKey: string; symbols: string[]; reason: string; orderEvent?: boolean }) {
    if (this.changedAccount !== event.accountKey) {
      this.dirtySymbols.clear()
      this.dailyRetryAt = 0
      if (this.changedAccount) this.patrolOrders = undefined
    }
    this.changedAccount = event.accountKey
    this.patrol = undefined
    this.accountRiskDirty = true
    if ((!event.orderEvent && event.reason !== 'ACCOUNT_CONFIG_UPDATE') || event.reason === 'TRADE') this.dailyDirty = true
    if (event.orderEvent || !event.symbols.length || event.reason === 'MULTI_ASSETS_MODE_CHANGE')
      this.patrolOrders = undefined
    for (const symbol of event.symbols)
      this.dirtySymbols.set(symbol, Boolean(event.orderEvent || this.dirtySymbols.get(symbol)))
    if (!event.symbols.length || event.reason === 'MULTI_ASSETS_MODE_CHANGE') {
      this.dirtySymbols.set('*', true)
      this.lastLiveUnownedScanAt = 0
    }
  }

  // Only passive monitoring may reuse a snapshot between ticks. Entry, close,
  // protection and watchdog checks always request their own current state.
  private patrolSnapshot(port: UmExecutionPort) {
    const now = Date.now(),
      account = port.accountKey(),
      prev = this.patrol
    const ttl = this.streamConnected ? 30_000 : 15_000
    if (
      prev &&
      prev.account === account &&
      prev.revision === port.accountRevision &&
      now >= prev.at &&
      now < prev.until
    )
      return prev
    const orders = this.patrolOrders
    const orderRevision = port.orderRevision
    const reuse = this.streamConnected && orders?.account === account && orders.revision === orderRevision &&
      now >= orders.at && now < orders.at + ttl ? orders : undefined
    const task = port
      .getAccountSnapshot(undefined, { includeDailyPnl: false, includeOpenOrders: !reuse, urgent: true })
      .then((snap) => {
        if (reuse) return { ...snap, openOrders: reuse.openOrders, openAlgoOrders: reuse.openAlgoOrders }
        if (this.streamConnected && orderRevision !== undefined && port.orderRevision === orderRevision &&
          this.patrol === current && snap.accountKey === account) {
          this.patrolOrders = { account, at: now, revision: orderRevision,
            openOrders: snap.openOrders, openAlgoOrders: snap.openAlgoOrders }
        }
        return snap
      })
      .catch(() => null)
    const current = {
      account,
      revision: port.accountRevision,
      at: now,
      until: (reuse?.at ?? now) + ttl,
      reusedOrders: Boolean(reuse),
      round: this.patrolRound,
      task,
    }
    // Don't cache a failed read for an entire patrol period.
    void task.then((snap) => {
      if (!snap && this.patrol === current) current.until = Date.now() + 2500
    })
    this.patrol = current
    return current
  }

  private readonly emittedTerminalWakePlans = new Set<string>()
  private readonly inSyncLeadOpenPlans = new Set<string>()
  onWakeNotice?: (notice: PlanWakeNotice) => void
  onPlanTerminal?: (plan: TradePlanRecord) => void
  onPlanLifecycleBootstrap?: (plan: TradePlanRecord, phase: 'open' | 'protected') => void
  onPlanProtectionModified?: (plan: TradePlanRecord) => void
  onAlert?: (text: string) => void
  onPushEvent?: (ev: PlanPushEvent) => void

  private emitTerminalWakeupOnce(
    p: TradePlanRecord,
    notice: Omit<PlanWakeNotice, 'env' | 'accountKey' | 'sessionId'>,
  ): void {
    if (!TERMINAL_PLAN_STATES.has(p.status)) return
    if (this.emittedTerminalWakePlans.has(p.planId)) return
    this.emittedTerminalWakePlans.add(p.planId)
    this.onWakeNotice?.({
      env: p.env,
      accountKey: p.accountKey,
      sessionId: p.sessionId,
      ...notice,
    })
  }

  private emitActiveCloseOrPartialWakeup(
    p: TradePlanRecord,
    deltaQty: string,
    exitPrice: number,
    closedTerminal: boolean,
    reason: string,
  ): void {
    if (closedTerminal && TERMINAL_PLAN_STATES.has(p.status)) {
      const effPx = p.avgExitPrice > 0 ? p.avgExitPrice : exitPrice
      const netPnl = Number((p.realizedPnl - p.feeUsdt).toFixed(2))
      const evName = reason === 'RECONCILED_POSITION_FLAT' ? 'PLAN_RECONCILED_CLOSED' : 'PLAN_ACTIVE_CLOSE_FILLED'
      this.emitTerminalWakeupOnce(p, {
        priority: 'TRADE',
        summary: `${p.symbol} ${p.side} 仓位已平仓结清 (${p.closeReason || reason}) @ ${effPx} · 净盈亏 ${netPnl.toFixed(2)} USDT`,
        detail: {
          event: evName,
          planId: p.planId,
          symbol: p.symbol,
          side: p.side,
          closeReason: p.closeReason || reason,
          exitPrice: effPx,
          realizedPnl: p.realizedPnl,
          feeUsdt: p.feeUsdt,
          mfeUsdt: p.mfeUsdt,
          maeUsdt: p.maeUsdt,
          strategyId: p.strategyId,
          strategyVersion: p.strategyVersion,
        },
      })
      return
    }
    if (!TERMINAL_PLAN_STATES.has(p.status) && new Decimal(deltaQty || '0').gt(0)) {
      const remQty = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty)).toFixed()
      this.onWakeNotice?.({
        env: p.env,
        accountKey: p.accountKey,
        sessionId: p.sessionId,
        priority: 'TRADE',
        summary: `${p.symbol} ${p.side} 分批减仓成交 ${deltaQty} @ ${exitPrice} · 剩余持仓 ${remQty}`,
        detail: {
          event: 'PLAN_PARTIAL_CLOSE_FILLED',
          planId: p.planId,
          symbol: p.symbol,
          side: p.side,
          closedSliceQty: deltaQty,
          sliceExitPrice: exitPrice,
          remainingQty: remQty,
          stopLossPrice: p.stopLossPrice,
          strategyId: p.strategyId,
          strategyVersion: p.strategyVersion,
        },
      })
    }
  }

  private emitEntryFillPush(p: TradePlanRecord, role: 'ENTRY' | 'ADD', sliceQty: string, slicePrice: number) {
    if (!this.onPushEvent) return
    try {
      const openQty = Decimal.max(0, new Decimal(p.filledQty || '0').minus(p.closedQty || '0')).toFixed()
      this.onPushEvent({
        kind: 'entry_fill',
        env: p.env,
        planId: p.planId,
        role,
        symbol: p.symbol,
        side: p.side,
        leverage: p.leverage,
        sliceQty,
        slicePrice,
        filledQty: p.filledQty,
        targetQty: p.targetQty,
        openQty,
        avgEntryPrice: p.avgEntryPrice,
        stopLossPrice: p.stopLossPrice,
        takeProfitPrice: p.takeProfitPrice,
      })
    } catch {}
  }

  private emitClosePush(p: TradePlanRecord, sliceQty: string, sliceExitPrice: number, didTerminalClose: boolean) {
    if (!this.onPushEvent) return
    try {
      const remainingQty = Decimal.max(0, new Decimal(p.filledQty || '0').minus(p.closedQty || '0')).toFixed()
      this.onPushEvent({
        kind: 'plan_close',
        env: p.env,
        planId: p.planId,
        didTerminalClose,
        symbol: p.symbol,
        side: p.side,
        leverage: p.leverage,
        sliceQty,
        sliceExitPrice,
        filledQty: p.filledQty,
        closedQty: p.closedQty,
        remainingQty,
        avgEntryPrice: p.avgEntryPrice,
        avgExitPrice: p.avgExitPrice,
        realizedPnl: p.realizedPnl,
        feeUsdt: p.feeUsdt,
        closeReason: p.closeReason,
      })
    } catch {}
  }

  private emitRiskAlertPush(env: 'paper' | 'live', symbol: string, dedupeKey: string, message: string) {
    if (!this.onPushEvent || !message) return
    try {
      this.onPushEvent({
        kind: 'risk_alert',
        env,
        symbol,
        dedupeKey,
        message,
      })
    } catch {}
  }

  private emitOrderHangCancelPush(
    p: TradePlanRecord,
    action: 'placed' | 'canceled',
    role: 'ENTRY' | 'ADD' | 'CLOSE',
    qty: string,
    price: number | null,
    reason?: string,
  ) {
    if (!this.onPushEvent) return
    try {
      this.onPushEvent({
        kind: 'order_hang_cancel',
        env: p.env,
        planId: p.planId,
        action,
        role,
        symbol: p.symbol,
        side: p.side,
        leverage: p.leverage,
        qty,
        price,
        stopLossPrice: p.stopLossPrice,
        takeProfitPrice: p.takeProfitPrice,
        ...(reason ? { reason } : {}),
      })
    } catch {}
  }

  constructor(
    private readonly store: Store,
    private readonly risk: RiskGuard,
    private readonly mirror: WorkspaceMirror,
    private readonly resolvePort: (env?: 'paper' | 'live') => UmExecutionPort,
  ) {
    migrateSchema(this.store.db, 'plans', `
      CREATE TABLE IF NOT EXISTS quant_plans (
        plan_id TEXT PRIMARY KEY,
        env TEXT NOT NULL,
        account_key TEXT NOT NULL,
        session_id TEXT NOT NULL,
        manager_session_id TEXT NOT NULL DEFAULT '',
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        leverage INTEGER NOT NULL,
        hedge_mode INTEGER NOT NULL,
        status TEXT NOT NULL,
        entry_type TEXT NOT NULL,
        entry_price REAL,
        target_qty TEXT NOT NULL,
        filled_qty TEXT NOT NULL DEFAULT '0',
        closed_qty TEXT NOT NULL DEFAULT '0',
        closed_quote TEXT NOT NULL DEFAULT '0',
        avg_entry_price REAL NOT NULL DEFAULT 0,
        avg_exit_price REAL NOT NULL DEFAULT 0,
        stop_loss_price REAL NOT NULL,
        take_profit_price REAL,
        entry_client_id TEXT UNIQUE NOT NULL,
        entry_order_id TEXT NOT NULL DEFAULT '',
        entry_base_filled_qty TEXT NOT NULL DEFAULT '0',
        entry_base_open_qty TEXT NOT NULL DEFAULT '0',
        entry_base_avg_price REAL NOT NULL DEFAULT 0,
        entry_order_exec_qty TEXT NOT NULL DEFAULT '0',
        entry_order_avg_price REAL NOT NULL DEFAULT 0,
        entry_order_fee_usdt REAL NOT NULL DEFAULT 0,
        sl_client_id TEXT NOT NULL DEFAULT '',
        sl_order_id TEXT NOT NULL DEFAULT '',
        sl_covered_qty TEXT NOT NULL DEFAULT '0',
        tp_client_id TEXT NOT NULL DEFAULT '',
        tp_order_id TEXT NOT NULL DEFAULT '',
        tp_covered_qty TEXT NOT NULL DEFAULT '0',
        close_client_id TEXT NOT NULL DEFAULT '',
        close_order_id TEXT NOT NULL DEFAULT '',
        close_filled_qty TEXT NOT NULL DEFAULT '0',
        close_base_closed_qty TEXT NOT NULL DEFAULT '0',
        close_base_avg_exit_price REAL NOT NULL DEFAULT 0,
        close_fee_usdt REAL NOT NULL DEFAULT 0,
        pending_cancel_orders TEXT NOT NULL DEFAULT '[]',
        reconcile_misses INTEGER NOT NULL DEFAULT 0,
        unfilled_timeout_sec INTEGER NOT NULL DEFAULT 1800,
        expires_at INTEGER,
        wake_on_fill INTEGER NOT NULL DEFAULT 1,
        strategy_id TEXT NOT NULL,
        strategy_version TEXT NOT NULL,
        strategy_hash TEXT NOT NULL,
        memory_hash TEXT NOT NULL,
        model_id TEXT NOT NULL,
        thesis TEXT NOT NULL,
        market_snapshot TEXT NOT NULL,
        realized_pnl REAL NOT NULL DEFAULT 0,
        fee_usdt REAL NOT NULL DEFAULT 0,
        mfe_usdt REAL NOT NULL DEFAULT 0,
        mae_usdt REAL NOT NULL DEFAULT 0,
        close_reason TEXT NOT NULL DEFAULT '',
        closed_day TEXT NOT NULL DEFAULT '',
        closed_at INTEGER,
        last_error TEXT NOT NULL DEFAULT '',
        last_protected_at INTEGER NOT NULL DEFAULT 0,
        last_exposure_add_at INTEGER NOT NULL DEFAULT 0,
        risk_decision_deadline_at INTEGER NOT NULL DEFAULT 0,
        risk_breach_reason TEXT NOT NULL DEFAULT '',
        cost_verify_pending INTEGER NOT NULL DEFAULT 0,
        exec_policy TEXT NOT NULL DEFAULT '{}',
        tca_metrics TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quant_plans_env_status ON quant_plans(env, account_key, status);
      CREATE INDEX IF NOT EXISTS idx_quant_plans_entry_cid ON quant_plans(entry_client_id);

      CREATE TABLE IF NOT EXISTS quant_plan_orders (
        account_key TEXT NOT NULL,
        client_order_id TEXT NOT NULL,
        order_id TEXT NOT NULL DEFAULT '',
        plan_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        role TEXT NOT NULL,
        side TEXT NOT NULL,
        orig_qty TEXT NOT NULL DEFAULT '0',
        exec_qty TEXT NOT NULL DEFAULT '0',
        cum_quote TEXT NOT NULL DEFAULT '0',
        fee_usdt REAL NOT NULL DEFAULT 0,
        fee_exact TEXT NOT NULL DEFAULT '0',
        netted_qty TEXT NOT NULL DEFAULT '0',
        price_verified INTEGER NOT NULL DEFAULT 1,
        entry_anchor_price REAL NOT NULL DEFAULT 0,
        credited_qty TEXT NOT NULL DEFAULT '0',
        credited_pnl REAL NOT NULL DEFAULT 0,
        explicit_pnl_sum REAL NOT NULL DEFAULT 0,
        explicit_pnl_qty TEXT NOT NULL DEFAULT '0',
        fill_quote_sum TEXT NOT NULL DEFAULT '0',
        fill_quote_qty TEXT NOT NULL DEFAULT '0',
        status TEXT NOT NULL DEFAULT 'NEW',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (account_key, client_order_id)
      );
      CREATE INDEX IF NOT EXISTS idx_quant_plan_orders_oid ON quant_plan_orders(account_key, symbol, order_id);
      CREATE INDEX IF NOT EXISTS idx_quant_plan_orders_plan ON quant_plan_orders(plan_id);

      CREATE TABLE IF NOT EXISTS quant_plan_handoffs (
        handoff_id TEXT PRIMARY KEY,
        env TEXT NOT NULL,
        account_key TEXT NOT NULL,
        symbol TEXT NOT NULL,
        source_plan_id TEXT NOT NULL,
        client_order_id TEXT NOT NULL,
        side TEXT NOT NULL,
        delta_qty TEXT NOT NULL,
        slice_avg_price REAL NOT NULL,
        fee_usdt REAL NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'PENDING',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quant_plan_handoffs_state ON quant_plan_handoffs(env, account_key, state);

      CREATE TABLE IF NOT EXISTS quant_foreign_positions (
        account_key TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        qty TEXT NOT NULL,
        alerted_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (account_key, symbol, side)
      );

      CREATE TABLE IF NOT EXISTS quant_seen_order_events (
        dedup_key TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        ts INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS quant_decisions (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        env TEXT NOT NULL,
        account_key TEXT NOT NULL,
        session_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        decision TEXT NOT NULL,
        strategy_id TEXT NOT NULL,
        strategy_version TEXT NOT NULL,
        strategy_hash TEXT NOT NULL,
        memory_hash TEXT NOT NULL,
        model_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        plan_id TEXT NOT NULL DEFAULT '',
        market_snapshot TEXT NOT NULL,
        ts INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS quant_experiments (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        strategy_id TEXT NOT NULL,
        base_version TEXT NOT NULL,
        candidate_version TEXT NOT NULL,
        strategy_hash TEXT NOT NULL DEFAULT '',
        memory_hash TEXT NOT NULL DEFAULT '',
        hypothesis TEXT NOT NULL,
        in_sample_metrics TEXT NOT NULL,
        out_of_sample_metrics TEXT NOT NULL,
        paper_metrics TEXT NOT NULL,
        verdict TEXT NOT NULL,
        notes TEXT NOT NULL,
        model_id TEXT NOT NULL,
        ts INTEGER NOT NULL
      );
    `, [
      (db) => {
        addColumns(db, 'quant_plans', [
          "entry_base_filled_qty TEXT NOT NULL DEFAULT '0'",
          "entry_base_open_qty TEXT NOT NULL DEFAULT '0'",
          'entry_base_avg_price REAL NOT NULL DEFAULT 0',
          "entry_order_exec_qty TEXT NOT NULL DEFAULT '0'",
          'entry_order_avg_price REAL NOT NULL DEFAULT 0',
          'entry_order_fee_usdt REAL NOT NULL DEFAULT 0',
          "tp_covered_qty TEXT NOT NULL DEFAULT '0'",
          "close_client_id TEXT NOT NULL DEFAULT ''",
          "close_order_id TEXT NOT NULL DEFAULT ''",
          "close_filled_qty TEXT NOT NULL DEFAULT '0'",
          "close_base_closed_qty TEXT NOT NULL DEFAULT '0'",
          'close_base_avg_exit_price REAL NOT NULL DEFAULT 0',
          'close_fee_usdt REAL NOT NULL DEFAULT 0',
          "pending_cancel_orders TEXT NOT NULL DEFAULT '[]'",
          'reconcile_misses INTEGER NOT NULL DEFAULT 0',
          'closed_at INTEGER',
          'last_protected_at INTEGER NOT NULL DEFAULT 0',
          'last_exposure_add_at INTEGER NOT NULL DEFAULT 0',
          'risk_decision_deadline_at INTEGER NOT NULL DEFAULT 0',
          "risk_breach_reason TEXT NOT NULL DEFAULT ''",
          'cost_verify_pending INTEGER NOT NULL DEFAULT 0',
        ])
        addColumns(db, 'quant_experiments', [
          "strategy_hash TEXT NOT NULL DEFAULT ''",
          "memory_hash TEXT NOT NULL DEFAULT ''",
        ])
      },
      (db) => {
        addColumns(db, 'quant_plans', ["manager_session_id TEXT NOT NULL DEFAULT ''"])
        db.exec(`CREATE INDEX IF NOT EXISTS idx_quant_plans_mgr_sid ON quant_plans(manager_session_id)`)
      },
      (db) => {
        addColumns(db, 'quant_plans', ["closed_quote TEXT NOT NULL DEFAULT '0'"])
        addColumns(db, 'quant_plan_orders', [
          "fee_exact TEXT NOT NULL DEFAULT '0'",
          'price_verified INTEGER NOT NULL DEFAULT 1',
          'entry_anchor_price REAL NOT NULL DEFAULT 0',
          "credited_qty TEXT NOT NULL DEFAULT '0'",
          'credited_pnl REAL NOT NULL DEFAULT 0',
          'explicit_pnl_sum REAL NOT NULL DEFAULT 0',
          "explicit_pnl_qty TEXT NOT NULL DEFAULT '0'",
          "fill_quote_sum TEXT NOT NULL DEFAULT '0'",
          "fill_quote_qty TEXT NOT NULL DEFAULT '0'",
        ])
        db.exec(`
          UPDATE quant_plans
          SET closed_quote = printf('%.8f', CAST(closed_qty AS REAL) * avg_exit_price)
          WHERE CAST(closed_qty AS REAL) > 0 AND (closed_quote = '0' OR closed_quote = '');
          UPDATE quant_plan_orders
          SET fee_exact = printf('%.8f', fee_usdt)
          WHERE fee_usdt > 0 AND (fee_exact = '0' OR fee_exact = '');
          UPDATE quant_plan_orders
          SET cum_quote = printf(
                '%.8f',
                CAST(exec_qty AS REAL) * COALESCE((SELECT avg_exit_price FROM quant_plans WHERE quant_plans.plan_id = quant_plan_orders.plan_id), 0)
              )
          WHERE role IN ('CLOSE', 'TRIM', 'EMG', 'SL', 'TP')
            AND CAST(exec_qty AS REAL) > 0
            AND (cum_quote = '0' OR cum_quote = '')
            AND COALESCE((SELECT avg_exit_price FROM quant_plans WHERE quant_plans.plan_id = quant_plan_orders.plan_id), 0) > 0;
          UPDATE quant_plan_orders
          SET credited_qty = exec_qty,
              entry_anchor_price = COALESCE((SELECT avg_entry_price FROM quant_plans WHERE quant_plans.plan_id = quant_plan_orders.plan_id), 0),
              credited_pnl = CASE
                WHEN CAST(cum_quote AS REAL) > 0
                  AND COALESCE((SELECT avg_entry_price FROM quant_plans WHERE quant_plans.plan_id = quant_plan_orders.plan_id), 0) > 0
                THEN ROUND(
                  CASE
                    WHEN side = 'SELL' THEN
                      CAST(cum_quote AS REAL) - CAST(exec_qty AS REAL) * (SELECT avg_entry_price FROM quant_plans WHERE quant_plans.plan_id = quant_plan_orders.plan_id)
                    ELSE
                      CAST(exec_qty AS REAL) * (SELECT avg_entry_price FROM quant_plans WHERE quant_plans.plan_id = quant_plan_orders.plan_id) - CAST(cum_quote AS REAL)
                  END,
                  6
                )
                ELSE 0
              END
          WHERE role IN ('CLOSE', 'TRIM', 'EMG', 'SL', 'TP')
            AND CAST(exec_qty AS REAL) > 0
            AND (credited_qty = '0' OR credited_qty = '');
        `)
      },
      (db) => {
        addColumns(db, 'quant_plans', [
          "exec_policy TEXT NOT NULL DEFAULT '{}'",
          "tca_metrics TEXT NOT NULL DEFAULT '{}'",
        ])
      },
    ])
    this.migrateExistingPlansToOrderTable()
  }

  private migrateExistingPlansToOrderTable() {
    try {
      const rows = this.store.db.prepare('SELECT * FROM quant_plans').all() as any[]
      if (!rows.length) return
      const ins = this.store.db.prepare(
        `INSERT OR IGNORE INTO quant_plan_orders (
           account_key, client_order_id, order_id, plan_id, symbol, role, side,
           orig_qty, exec_qty, cum_quote, fee_usdt, fee_exact, netted_qty,
           entry_anchor_price, credited_qty, credited_pnl, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '0', ?, ?, ?, ?, ?, ?)`,
      )
      this.store.db.exec('BEGIN')
      try {
        for (const r of rows) {
          const acc = String(r.account_key || '')
          const pid = String(r.plan_id || '')
          const sym = String(r.symbol || '')
          const pSide = r.side === 'SHORT' ? 'SHORT' : 'LONG'
          const entrySide = pSide === 'LONG' ? 'BUY' : 'SELL'
          const exitSide = pSide === 'LONG' ? 'SELL' : 'BUY'
          const created = Number(r.created_at || Date.now())
          const updated = Number(r.updated_at || created)
          const planEntryAvg = Number(r.avg_entry_price || 0)

          const ecid = String(r.entry_client_id || '')
          if (ecid) {
            const baseFilled = Decimal.max(0, new Decimal(r.entry_base_filled_qty || '0'))
            const totFilled = Decimal.max(0, new Decimal(r.filled_qty || '0'))
            const recOrdExec = Decimal.max(0, new Decimal(r.entry_order_exec_qty || '0'))
            const execQ = recOrdExec.gt(0) ? recOrdExec : Decimal.max(0, totFilled.minus(baseFilled))
            const avgPx = Number(r.entry_order_avg_price || 0) > 0 ? Number(r.entry_order_avg_price) : planEntryAvg
            const origQ = Decimal.max(execQ, Decimal.max(0, new Decimal(r.target_qty || '0').minus(baseFilled)))
            const cumQ = avgPx > 0 ? execQ.mul(avgPx).toFixed(8) : '0'
            const role: PlanOrderRole = baseFilled.gt(0) ? 'ADD' : 'ENTRY'
            const ordSt = execQ.gte(origQ) && origQ.gt(0) ? 'FILLED' : r.status === 'REJECTED' ? 'REJECTED' : 'NEW'
            const eFee = Number(r.entry_order_fee_usdt || 0)
            ins.run(
              acc,
              ecid,
              String(r.entry_order_id || ''),
              pid,
              sym,
              role,
              entrySide,
              origQ.toFixed(),
              execQ.toFixed(),
              cumQ,
              eFee,
              eFee > 0 ? eFee.toFixed(8) : '0',
              0,
              '0',
              0,
              ordSt,
              created,
              updated,
            )
          }
          const ccid = String(r.close_client_id || '')
          if (ccid) {
            const cExec = Decimal.max(0, new Decimal(r.close_filled_qty || '0'))
            const cPx = Number(r.avg_exit_price || 0)
            const cCum = cPx > 0 ? cExec.mul(cPx) : new Decimal(0)
            const cFee = Number(r.close_fee_usdt || 0)
            const cPnl =
              cExec.gt(0) && cCum.gt(0) && planEntryAvg > 0
                ? Number(
                    (exitSide === 'SELL'
                      ? cCum.minus(cExec.mul(planEntryAvg))
                      : cExec.mul(planEntryAvg).minus(cCum)
                    ).toFixed(6),
                  )
                : 0
            ins.run(
              acc,
              ccid,
              String(r.close_order_id || ''),
              pid,
              sym,
              'CLOSE',
              exitSide,
              cExec.toFixed(),
              cExec.toFixed(),
              cCum.gt(0) ? cCum.toFixed(8) : '0',
              cFee,
              cFee > 0 ? cFee.toFixed(8) : '0',
              cExec.gt(0) ? planEntryAvg : 0,
              cExec.toFixed(),
              cPnl,
              'NEW',
              created,
              updated,
            )
          }
          const slCid = String(r.sl_client_id || '')
          if (slCid) {
            ins.run(
              acc,
              slCid,
              String(r.sl_order_id || ''),
              pid,
              sym,
              'SL',
              exitSide,
              String(r.sl_covered_qty || '0'),
              '0',
              '0',
              0,
              '0',
              0,
              '0',
              0,
              'NEW',
              created,
              updated,
            )
          }
          const tpCid = String(r.tp_client_id || '')
          if (tpCid) {
            ins.run(
              acc,
              tpCid,
              String(r.tp_order_id || ''),
              pid,
              sym,
              'TP',
              exitSide,
              String(r.tp_covered_qty || '0'),
              '0',
              '0',
              0,
              '0',
              0,
              '0',
              0,
              'NEW',
              created,
              updated,
            )
          }
        }
        this.store.db.exec('COMMIT')
      } catch (e) {
        this.store.db.exec('ROLLBACK')
        throw e
      }
    } catch (error) {
      throw new Error(`quant_plan_orders 历史委托回填失败，${String(error)}`, { cause: error })
    }
  }

  private withHandoffLock<T>(accountKey: string, symbol: string, fn: () => Promise<T>): Promise<T> {
    const key = `${accountKey}:${symbol.trim().toUpperCase()}`
    const inherited = this.heldHandoffLockCtx.getStore()
    if (inherited?.has(key)) {
      return fn()
    }
    const prev = this.handoffLocks.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    const tail = prev.then(() => gate, () => gate)
    this.handoffLocks.set(key, tail)
    return prev
      .catch(() => {})
      .then(() => {
        const nextSet = new Set(inherited ?? [])
        nextSet.add(key)
        return this.heldHandoffLockCtx.run(nextSet, fn)
      })
      .finally(() => {
        release()
        if (this.handoffLocks.get(key) === tail) this.handoffLocks.delete(key)
      })
  }

  private withPlanLock<T>(planId: string, fn: () => Promise<T>): Promise<T> {
    // Strictly non-reentrant per-plan FIFO mutex (all ensureProtection / retryEmergencyClose calls execute outside planLock,
    // so synchronous onOrderEvent callbacks fired inside gateway calls always queue behind the active critical section!).
    const prev = this.planLocks.get(planId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    const tail = prev.then(() => gate, () => gate)
    this.planLocks.set(planId, tail)
    return prev
      .catch(() => {})
      .then(() => fn())
      .finally(() => {
        release()
        if (this.planLocks.get(planId) === tail) this.planLocks.delete(planId)
      })
  }

  private rowToPlan(r: any): TradePlanRecord {
    return {
      planId: String(r.plan_id),
      env: r.env === 'live' ? 'live' : 'paper',
      accountKey: String(r.account_key),
      sessionId: String(r.session_id || ''),
      managerSessionId: String(r.manager_session_id || ''),
      symbol: String(r.symbol),
      side: r.side === 'SHORT' ? 'SHORT' : 'LONG',
      leverage: Number(r.leverage),
      hedgeMode: Boolean(r.hedge_mode),
      status: String(r.status) as PlanStatus,
      entryType: r.entry_type === 'MARKET' ? 'MARKET' : 'LIMIT',
      entryPrice: r.entry_price != null ? Number(r.entry_price) : null,
      targetQty: String(r.target_qty),
      filledQty: String(r.filled_qty),
      closedQty: String(r.closed_qty ?? '0'),
      closedQuote:
        r.closed_quote != null && Number(r.closed_quote) > 0
          ? String(r.closed_quote)
          : Number(r.closed_qty ?? 0) > 0 && Number(r.avg_exit_price ?? 0) > 0
            ? new Decimal(String(r.closed_qty)).mul(Number(r.avg_exit_price)).toFixed(8)
            : '0',
      avgEntryPrice: Number(r.avg_entry_price ?? 0),
      avgExitPrice: Number(r.avg_exit_price ?? 0),
      stopLossPrice: Number(r.stop_loss_price),
      takeProfitPrice: r.take_profit_price != null ? Number(r.take_profit_price) : null,
      entryClientId: String(r.entry_client_id),
      entryOrderId: String(r.entry_order_id || ''),
      entryBaseFilledQty: String(r.entry_base_filled_qty || '0'),
      entryBaseOpenQty: String(r.entry_base_open_qty || '0'),
      entryBaseAvgPrice: Number(r.entry_base_avg_price ?? 0),
      entryOrderExecQty: String(r.entry_order_exec_qty || '0'),
      entryOrderAvgPrice: Number(r.entry_order_avg_price ?? 0),
      entryOrderFeeUsdt: Number(r.entry_order_fee_usdt ?? 0),
      slClientId: String(r.sl_client_id || ''),
      slOrderId: String(r.sl_order_id || ''),
      slCoveredQty: String(r.sl_covered_qty || '0'),
      tpClientId: String(r.tp_client_id || ''),
      tpOrderId: String(r.tp_order_id || ''),
      tpCoveredQty: String(r.tp_covered_qty || '0'),
      closeClientId: String(r.close_client_id || ''),
      closeOrderId: String(r.close_order_id || ''),
      closeFilledQty: String(r.close_filled_qty || '0'),
      closeBaseClosedQty: String(r.close_base_closed_qty || '0'),
      closeBaseAvgExitPrice: Number(r.close_base_avg_exit_price ?? 0),
      closeFeeUsdt: Number(r.close_fee_usdt ?? 0),
      pendingCancelOrders: (() => {
        try {
          const parsed = JSON.parse(String(r.pending_cancel_orders || '[]'))
          return Array.isArray(parsed) ? parsed : []
        } catch {
          return []
        }
      })(),
      reconcileMisses: Number(r.reconcile_misses ?? 0),
      unfilledTimeoutSec: Number(r.unfilled_timeout_sec ?? 1800),
      expiresAt: r.expires_at != null ? Number(r.expires_at) : null,
      wakeOnFill: Boolean(r.wake_on_fill),
      strategyId: String(r.strategy_id),
      strategyVersion: String(r.strategy_version),
      strategyHash: String(r.strategy_hash),
      memoryHash: String(r.memory_hash),
      modelId: String(r.model_id),
      thesis: String(r.thesis),
      marketSnapshot: JSON.parse(String(r.market_snapshot || '{}')),
      realizedPnl: Number(r.realized_pnl ?? 0),
      feeUsdt: Number(r.fee_usdt ?? 0),
      mfeUsdt: Number(r.mfe_usdt ?? 0),
      maeUsdt: Number(r.mae_usdt ?? 0),
      closeReason: String(r.close_reason || ''),
      closedDay: String(r.closed_day || ''),
      closedAt: r.closed_at != null ? Number(r.closed_at) : null,
      lastError: String(r.last_error || ''),
      lastProtectedAt: Number(r.last_protected_at ?? 0),
      lastExposureAddAt: Number(r.last_exposure_add_at ?? 0),
      riskDecisionDeadlineAt: Number(r.risk_decision_deadline_at ?? 0),
      riskBreachReason: String(r.risk_breach_reason || ''),
      costVerifyPending: Boolean(r.cost_verify_pending),
      ...(() => {
        const ep = parseJsonSafe<Dict>(r.exec_policy, {})
        return Object.keys(ep).length > 0 ? { execPolicy: ep as PlanExecPolicy } : {}
      })(),
      ...(() => {
        const tm = parseJsonSafe<Dict>(r.tca_metrics, {})
        return Object.keys(tm).length > 0 ? { tcaMetrics: tm as PlanTcaMetrics } : {}
      })(),
      ...(r.market_snapshot && (() => {
        try {
          const ms = JSON.parse(String(r.market_snapshot))
          return typeof ms?.riskAdvisory === 'string' && ms.riskAdvisory ? { riskAdvisory: ms.riskAdvisory } : {}
        } catch {
          return {}
        }
      })()),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }
  }

  private savePlan(p: TradePlanRecord) {
    this.activeAlgoWatchCache.at = 0
    const isTerminal = TERMINAL_PLAN_STATES.has(p.status)
    if (isTerminal) delete p.marketSnapshot.protectionPending
    p.updatedAt = Date.now()
    // `manager_session_id` is exclusively mutated via `setPlanManagerSession()` after creation so stale in-memory
    // plan snapshots held across async exchange `await` calls can NEVER clobber or rewind a bound childSessionId!
    const existingMgr = this.store.db
      .prepare('SELECT manager_session_id FROM quant_plans WHERE plan_id=?')
      .get(p.planId) as { manager_session_id?: string } | undefined
    if (existingMgr !== undefined) {
      p.managerSessionId = String(existingMgr.manager_session_id || '')
    }
    this.store.db
      .prepare(
        `INSERT INTO quant_plans (
          plan_id, env, account_key, session_id, manager_session_id, symbol, side, leverage, hedge_mode, status, entry_type,
          entry_price, target_qty, filled_qty, closed_qty, closed_quote, avg_entry_price, avg_exit_price, stop_loss_price, take_profit_price, entry_client_id, entry_order_id,
          entry_base_filled_qty, entry_base_open_qty, entry_base_avg_price, entry_order_exec_qty, entry_order_avg_price, entry_order_fee_usdt,
          sl_client_id, sl_order_id, sl_covered_qty, tp_client_id, tp_order_id, tp_covered_qty, close_client_id, close_order_id, close_filled_qty, close_base_closed_qty, close_base_avg_exit_price, close_fee_usdt, pending_cancel_orders, reconcile_misses, unfilled_timeout_sec, expires_at,
          wake_on_fill, strategy_id, strategy_version, strategy_hash, memory_hash, model_id, thesis, market_snapshot, realized_pnl, fee_usdt,
          mfe_usdt, mae_usdt, close_reason, closed_day, closed_at, last_error, last_protected_at, last_exposure_add_at,
          risk_decision_deadline_at, risk_breach_reason, cost_verify_pending, exec_policy, tca_metrics, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?
        )
        ON CONFLICT(plan_id) DO UPDATE SET
          env=excluded.env,
          account_key=excluded.account_key,
          session_id=excluded.session_id,
          symbol=excluded.symbol,
          side=excluded.side,
          leverage=excluded.leverage,
          hedge_mode=excluded.hedge_mode,
          status=excluded.status,
          entry_type=excluded.entry_type,
          entry_price=excluded.entry_price,
          target_qty=excluded.target_qty,
          filled_qty=excluded.filled_qty,
          closed_qty=excluded.closed_qty,
          closed_quote=excluded.closed_quote,
          avg_entry_price=excluded.avg_entry_price,
          avg_exit_price=excluded.avg_exit_price,
          stop_loss_price=excluded.stop_loss_price,
          take_profit_price=excluded.take_profit_price,
          entry_client_id=excluded.entry_client_id,
          entry_order_id=excluded.entry_order_id,
          entry_base_filled_qty=excluded.entry_base_filled_qty,
          entry_base_open_qty=excluded.entry_base_open_qty,
          entry_base_avg_price=excluded.entry_base_avg_price,
          entry_order_exec_qty=excluded.entry_order_exec_qty,
          entry_order_avg_price=excluded.entry_order_avg_price,
          entry_order_fee_usdt=excluded.entry_order_fee_usdt,
          sl_client_id=excluded.sl_client_id,
          sl_order_id=excluded.sl_order_id,
          sl_covered_qty=excluded.sl_covered_qty,
          tp_client_id=excluded.tp_client_id,
          tp_order_id=excluded.tp_order_id,
          tp_covered_qty=excluded.tp_covered_qty,
          close_client_id=excluded.close_client_id,
          close_order_id=excluded.close_order_id,
          close_filled_qty=excluded.close_filled_qty,
          close_base_closed_qty=excluded.close_base_closed_qty,
          close_base_avg_exit_price=excluded.close_base_avg_exit_price,
          close_fee_usdt=excluded.close_fee_usdt,
          pending_cancel_orders=excluded.pending_cancel_orders,
          reconcile_misses=excluded.reconcile_misses,
          unfilled_timeout_sec=excluded.unfilled_timeout_sec,
          expires_at=excluded.expires_at,
          wake_on_fill=excluded.wake_on_fill,
          strategy_id=excluded.strategy_id,
          strategy_version=excluded.strategy_version,
          strategy_hash=excluded.strategy_hash,
          memory_hash=excluded.memory_hash,
          model_id=excluded.model_id,
          thesis=excluded.thesis,
          market_snapshot=excluded.market_snapshot,
          realized_pnl=excluded.realized_pnl,
          fee_usdt=excluded.fee_usdt,
          mfe_usdt=excluded.mfe_usdt,
          mae_usdt=excluded.mae_usdt,
          close_reason=excluded.close_reason,
          closed_day=excluded.closed_day,
          closed_at=excluded.closed_at,
          last_error=excluded.last_error,
          last_protected_at=excluded.last_protected_at,
          last_exposure_add_at=excluded.last_exposure_add_at,
          risk_decision_deadline_at=excluded.risk_decision_deadline_at,
          risk_breach_reason=excluded.risk_breach_reason,
          cost_verify_pending=excluded.cost_verify_pending,
          exec_policy=excluded.exec_policy,
          tca_metrics=excluded.tca_metrics,
          created_at=excluded.created_at,
          updated_at=excluded.updated_at`,
      )
      .run(
        p.planId,
        p.env,
        p.accountKey,
        p.sessionId,
        p.managerSessionId || '',
        p.symbol,
        p.side,
        p.leverage,
        p.hedgeMode ? 1 : 0,
        p.status,
        p.entryType,
        p.entryPrice,
        p.targetQty,
        p.filledQty,
        p.closedQty,
        p.closedQuote != null && Number(p.closedQuote) > 0
          ? p.closedQuote
          : new Decimal(p.closedQty || '0').mul(p.avgExitPrice || 0).toFixed(8),
        p.avgEntryPrice,
        p.avgExitPrice,
        p.stopLossPrice,
        p.takeProfitPrice,
        p.entryClientId,
        p.entryOrderId,
        p.entryBaseFilledQty,
        p.entryBaseOpenQty,
        p.entryBaseAvgPrice,
        p.entryOrderExecQty,
        p.entryOrderAvgPrice,
        p.entryOrderFeeUsdt,
        p.slClientId,
        p.slOrderId,
        p.slCoveredQty,
        p.tpClientId,
        p.tpOrderId,
        p.tpCoveredQty,
        p.closeClientId,
        p.closeOrderId,
        p.closeFilledQty,
        p.closeBaseClosedQty,
        p.closeBaseAvgExitPrice,
        p.closeFeeUsdt,
        JSON.stringify(p.pendingCancelOrders || []),
        p.reconcileMisses,
        p.unfilledTimeoutSec,
        p.expiresAt,
        p.wakeOnFill ? 1 : 0,
        p.strategyId,
        p.strategyVersion,
        p.strategyHash,
        p.memoryHash,
        p.modelId,
        p.thesis,
        JSON.stringify(p.marketSnapshot),
        p.realizedPnl,
        p.feeUsdt,
        p.mfeUsdt,
        p.maeUsdt,
        p.closeReason,
        p.closedDay,
        p.closedAt,
        p.lastError,
        p.lastProtectedAt,
        p.lastExposureAddAt,
        p.riskDecisionDeadlineAt || 0,
        p.riskBreachReason || '',
        p.costVerifyPending ? 1 : 0,
        JSON.stringify(p.execPolicy ?? {}),
        JSON.stringify(p.tcaMetrics ?? {}),
        p.createdAt,
        p.updatedAt,
      )
    if (isTerminal) {
      try {
        this.onPlanTerminal?.({ ...p })
      } catch {}
    } else {
      this.emittedTerminalWakePlans.delete(p.planId)
    }
  }

  setPlanLeadSession(planId: string, sessionId: string): void {
    const pid = String(planId || '').trim()
    const sid = String(sessionId || '').trim()
    if (!pid || !sid) return
    this.store.db
      .prepare('UPDATE quant_plans SET session_id=?, updated_at=? WHERE plan_id=?')
      .run(sid, Date.now(), pid)
  }

  listPlanOrders(planId: string): PlanOrderRow[] {
    const pid = String(planId || '').trim()
    if (!pid) return []
    return this.store.db
      .prepare('SELECT * FROM quant_plan_orders WHERE plan_id=? ORDER BY created_at ASC')
      .all(pid)
      .map((r) => this.rowToPlanOrder(r))
  }

  setPlanManagerSession(planId: string, managerSessionId: string): void {
    const pid = String(planId || '').trim()
    if (!pid) return
    this.store.db
      .prepare('UPDATE quant_plans SET manager_session_id=?, updated_at=? WHERE plan_id=?')
      .run(String(managerSessionId || '').trim(), Date.now(), pid)
  }

  getPlanByManagerSession(managerSessionId: string): TradePlanRecord | null {
    const sid = String(managerSessionId || '').trim()
    if (!sid) return null
    const r = this.store.db
      .prepare('SELECT * FROM quant_plans WHERE manager_session_id=? ORDER BY created_at DESC LIMIT 1')
      .get(sid)
    return r ? this.rowToPlan(r) : null
  }

  getPlan(planId: string): TradePlanRecord | null {
    const r = this.store.db.prepare('SELECT * FROM quant_plans WHERE plan_id=?').get(planId)
    return r ? this.rowToPlan(r) : null
  }

  listPlans(
    filter: {
      env?: 'paper' | 'live'
      accountKey?: string
      activeOnly?: boolean
      symbol?: string
      closedAfter?: number
      closedAfterPlanId?: string
      limit?: number
    } = {},
  ): TradePlanRecord[] {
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
    if (filter.symbol) {
      clauses.push('symbol=?')
      params.push(filter.symbol.trim().toUpperCase())
    }
    if (filter.activeOnly) {
      clauses.push(`status NOT IN ('CLOSED','CANCELED','REJECTED')`)
    }
    if (filter.closedAfter != null && Number.isFinite(filter.closedAfter)) {
      const ca = Number(filter.closedAfter)
      if (filter.closedAfterPlanId) {
        clauses.push(`closed_at IS NOT NULL AND (closed_at > ? OR (closed_at = ? AND plan_id > ?))`)
        params.push(ca, ca, String(filter.closedAfterPlanId))
      } else {
        clauses.push(`closed_at IS NOT NULL AND closed_at > ?`)
        params.push(ca)
      }
    }
    const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''
    const defaultLimit = filter.activeOnly ? 500 : 50
    const limit = filter.limit && filter.limit > 0 ? filter.limit : defaultLimit
    const orderBy = filter.closedAfter != null ? 'ORDER BY closed_at ASC, plan_id ASC' : 'ORDER BY created_at DESC, plan_id DESC'
    return this.store.db
      .prepare(`SELECT * FROM quant_plans ${where} ${orderBy} LIMIT ?`)
      .all(...params, limit)
      .map((r) => this.rowToPlan(r))
  }

  /**
   * P0-4 (Aligned A1): Summarize unfinished plans for strong mode-switch blocking dialog.
   */
  getUnfinishedPlanSummary(env: 'paper' | 'live', accountKey: string): ActivePlansBlockerCounts {
    const active = this.listPlans({ env, accountKey, activeOnly: true, limit: 200 })
    let holdingPlans = 0
    let unfilledEntryOrders = 0
    let activeStopOrders = 0
    let reconcilingOrders = 0
    for (const p of active) {
      const openExp = new Decimal(p.filledQty || '0').minus(p.closedQty || '0')
      if (openExp.gt(0)) holdingPlans++
      if (
        p.entryType === 'LIMIT' &&
        new Decimal(p.filledQty || '0').lt(p.targetQty || '0') &&
        ['REGISTERED', 'ARMED', 'ENTRY_WORKING', 'PROTECTING', 'PROTECTED'].includes(p.status)
      ) {
        unfilledEntryOrders++
      }
      if (p.slOrderId && new Decimal(p.slCoveredQty || '0').gt(0)) {
        activeStopOrders++
      }
      if (p.status === 'REGISTERED' || p.status === 'RECONCILING' || p.status === 'EMERGENCY_CLOSING') {
        reconcilingOrders++
      }
    }
    const pendingHandoffRow = this.store.db
      .prepare(`SELECT COUNT(*) AS cnt FROM quant_plan_handoffs WHERE env=? AND account_key=? AND state='PENDING'`)
      .get(env, accountKey) as { cnt?: number } | undefined
    const pendingHandoffs = Number(pendingHandoffRow?.cnt ?? 0)
    reconcilingOrders += pendingHandoffs
    return {
      total: active.length + pendingHandoffs,
      holdingPlans,
      unfilledEntryOrders,
      activeStopOrders,
      reconcilingOrders,
    }
  }

  /**
   * P1-10: Cleanly cancel any active paper plans when the paper account is reset.
   */
  abortPaperPlansOnReset(): number {
    const active = this.listPlans({ env: 'paper', accountKey: 'paper:default', activeOnly: true, limit: 500 })
    const now = Date.now()
    for (const p of active) {
      p.status = 'CANCELED'
      p.closeReason = 'PAPER_ACCOUNT_RESET'
      p.closedDay = utc8DayKey(now)
      p.closedAt = now
      p.riskDecisionDeadlineAt = 0
      p.riskBreachReason = ''
      this.savePlan(p)
      this.mirror.appendJsonl('trades.jsonl', p)
    }
    this.store.db
      .prepare(`UPDATE quant_plan_handoffs SET state='CANCELED', updated_at=? WHERE env='paper' AND account_key='paper:default' AND state='PENDING'`)
      .run(now)
    this.store.db.prepare(`DELETE FROM quant_foreign_positions WHERE account_key='paper:default'`).run()
    this.store.db.prepare(`DELETE FROM quant_plan_orders WHERE account_key='paper:default'`).run()
    this.emptySnapCounts.clear()
    return active.length
  }

  private registerPlanOrder(args: {
    accountKey: string
    clientOrderId: string
    orderId?: string
    planId: string
    symbol: string
    role: PlanOrderRole
    side: 'BUY' | 'SELL'
    origQty: string
    status?: string
  }) {
    if (!args.clientOrderId) return
    const now = Date.now()
    this.store.db
      .prepare(
        `INSERT OR IGNORE INTO quant_plan_orders (
           account_key, client_order_id, order_id, plan_id, symbol, role, side,
           orig_qty, exec_qty, cum_quote, fee_usdt, netted_qty, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '0', '0', 0, '0', ?, ?, ?)`,
      )
      .run(
        args.accountKey,
        args.clientOrderId,
        args.orderId || '',
        args.planId,
        args.symbol.trim().toUpperCase(),
        args.role,
        args.side,
        args.origQty,
        args.status || 'NEW',
        now,
        now,
      )
    if (args.orderId) {
      this.store.db
        .prepare(`UPDATE quant_plan_orders SET order_id=?, updated_at=? WHERE account_key=? AND client_order_id=? AND order_id=''`)
        .run(args.orderId, now, args.accountKey, args.clientOrderId)
    }
  }

  private rowToPlanOrder(r: any): PlanOrderRow {
    const feeUsdt = Number(r.fee_usdt ?? 0)
    return {
      accountKey: String(r.account_key),
      clientOrderId: String(r.client_order_id),
      orderId: String(r.order_id || ''),
      planId: String(r.plan_id),
      symbol: String(r.symbol),
      role: String(r.role) as PlanOrderRole,
      side: r.side === 'SELL' ? 'SELL' : 'BUY',
      origQty: String(r.orig_qty || '0'),
      execQty: String(r.exec_qty || '0'),
      cumQuote: String(r.cum_quote || '0'),
      feeUsdt,
      feeExact:
        r.fee_exact != null && String(r.fee_exact) !== '' && Number(r.fee_exact) > 0
          ? String(r.fee_exact)
          : feeUsdt > 0
            ? feeUsdt.toFixed(8)
            : '0',
      nettedQty: String(r.netted_qty || '0'),
      priceVerified: r.price_verified == null ? true : Boolean(r.price_verified),
      entryAnchorPrice: Number(r.entry_anchor_price ?? 0),
      creditedQty: String(r.credited_qty || '0'),
      creditedPnl: Number(r.credited_pnl ?? 0),
      explicitPnlSum: Number(r.explicit_pnl_sum ?? 0),
      explicitPnlQty: String(r.explicit_pnl_qty || '0'),
      fillQuoteSum: String(r.fill_quote_sum || '0'),
      fillQuoteQty: String(r.fill_quote_qty || '0'),
      status: String(r.status || 'NEW'),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }
  }

  private resolveMonotonicOrderStatus(
    prevRaw: string | undefined,
    incomingRaw: string | undefined,
    nextExec: Decimal,
    origQtyRaw?: string | number,
  ): string {
    const prev = String(prevRaw || '').trim().toUpperCase()
    const inc = String(incomingRaw || '').trim().toUpperCase()
    let orig = new Decimal(0)
    try {
      const o = new Decimal(String(origQtyRaw ?? '0'))
      if (o.isFinite() && o.gt(0)) orig = o
    } catch {}

    // 1) Top absorbing terminal state: once FILLED (or executedQty reaches positive origQty), NEVER regress!
    if (prev === 'FILLED' || inc === 'FILLED' || (orig.gt(0) && nextExec.gte(orig))) {
      return 'FILLED'
    }

    // 2) Terminal non-full states: never regress back to working states or NOT_FOUND!
    const TERMINAL_NON_FILLED = new Set(['CANCELED', 'EXPIRED', 'REJECTED', 'FINISHED'])
    if (TERMINAL_NON_FILLED.has(prev)) {
      return prev
    }
    if (TERMINAL_NON_FILLED.has(inc)) {
      return inc
    }

    // 3) Partial fill watermark: once executedQty > 0 while non-terminal, never regress to NEW / TRIGGERED / PENDING_SUBMIT / NOT_FOUND!
    if (nextExec.gt(0)) {
      return 'PARTIALLY_FILLED'
    }

    // 4) Zero-fill missing order confirmation
    if (inc === 'NOT_FOUND') {
      return 'NOT_FOUND'
    }

    // 5) Monotonic working progression: PENDING_SUBMIT (0) < NEW (1) < TRIGGERING (2) < TRIGGERED (3)
    const rank = (s: string): number => {
      if (s === 'TRIGGERED') return 3
      if (s === 'TRIGGERING') return 2
      if (s === 'NEW') return 1
      if (s === 'PENDING_SUBMIT') return 0
      return -1
    }
    const prevRank = rank(prev)
    const incRank = rank(inc)
    if (incRank >= prevRank && incRank >= 0) return inc
    if (prevRank >= 0) return prev
    return inc || prev || 'NEW'
  }

  private updatePlanOrderStatusMonotonic(
    accountKey: string,
    clientOrderId: string,
    incomingStatus: string,
    orderId?: string,
  ): string {
    const cid = String(clientOrderId || '').trim()
    if (!cid) return String(incomingStatus || '').trim().toUpperCase()
    const raw = this.store.db
      .prepare(
        `SELECT status, exec_qty, orig_qty FROM quant_plan_orders WHERE account_key=? AND client_order_id=? LIMIT 1`,
      )
      .get(accountKey, cid) as { status?: string; exec_qty?: string; orig_qty?: string } | undefined
    if (!raw) return String(incomingStatus || '').trim().toUpperCase()
    const execDec = Decimal.max(0, new Decimal(String(raw.exec_qty || '0')))
    const nextSt = this.resolveMonotonicOrderStatus(raw.status, incomingStatus, execDec, raw.orig_qty)
    const oid = String(orderId || '').trim()
    this.store.db
      .prepare(
        `UPDATE quant_plan_orders
         SET order_id = CASE WHEN ? != '' THEN ? ELSE order_id END,
             status = ?,
             updated_at = ?
         WHERE account_key = ? AND client_order_id = ?`,
      )
      .run(oid, oid, nextSt, Date.now(), accountKey, cid)
    return nextSt
  }

  private findPlanOrder(accountKey: string, symbol: string, clientOrderId?: string, orderId?: string): PlanOrderRow | null {
    const cid = String(clientOrderId || '').trim()
    const oid = String(orderId || '').trim()
    const sym = symbol.trim().toUpperCase()
    if (cid) {
      const r = this.store.db
        .prepare(`SELECT * FROM quant_plan_orders WHERE account_key=? AND client_order_id=? LIMIT 1`)
        .get(accountKey, cid)
      if (r) return this.rowToPlanOrder(r)
    }
    if (oid) {
      const r = this.store.db
        .prepare(`SELECT * FROM quant_plan_orders WHERE account_key=? AND symbol=? AND order_id=? ORDER BY created_at DESC LIMIT 1`)
        .get(accountKey, sym, oid)
      if (r) return this.rowToPlanOrder(r)
    }
    return null
  }

  hasForeignPosition(accountKey: string, symbol: string): { side: string; qty: string } | null {
    const r = this.store.db
      .prepare(`SELECT side, qty FROM quant_foreign_positions WHERE account_key=? AND symbol=? LIMIT 1`)
      .get(accountKey, symbol.trim().toUpperCase()) as { side?: string; qty?: string } | undefined
    return r?.side && r?.qty ? { side: r.side, qty: r.qty } : null
  }

  private hasPendingHandoffOnSymbol(accountKey: string, symbol: string): boolean {
    const r = this.store.db
      .prepare(`SELECT handoff_id FROM quant_plan_handoffs WHERE account_key=? AND symbol=? AND state='PENDING' LIMIT 1`)
      .get(accountKey, symbol.trim().toUpperCase())
    return Boolean(r)
  }

  private emitDailyLossReviewWakeupIfNeeded(
    env: 'paper' | 'live',
    accountKey: string,
    sessionId: string,
    symbol: string,
    dailyNetPnlUsdt: number,
  ) {
    if (!this.risk.isDailyLossTriggered(dailyNetPnlUsdt)) return
    const dayKey = utc8DayKey()
    const prefKey = `dailyLossReviewNotified:${accountKey}:${dayKey}`
    if (this.store.get<boolean>(prefKey, false)) return
    this.store.set(prefKey, true)
    const cap = this.risk.config.maxDailyLossUsdt
    const msg =
      env === 'live'
        ? `[日亏熔断与强制复盘] 实盘当日累计净盈亏 ${dailyNetPnlUsdt.toFixed(2)} USDT 已触及红线 -${cap} USDT，已锁死今日新开/加仓权限，请立即复盘今日亏损原因并更新工作区记忆`
        : `[模拟盘日亏复盘唤醒] 模拟盘当日累计净盈亏 ${dailyNetPnlUsdt.toFixed(2)} USDT 已触及复盘阈值 -${cap} USDT（模拟培养模式未锁盘，请立即复盘亏损交易、检验策略假设后再决定后续操作）`
    this.onAlert?.(msg)
    this.emitRiskAlertPush(env, symbol, `daily_loss:${dayKey}`, msg)
    this.onWakeNotice?.({
      env,
      accountKey,
      sessionId,
      priority: 'CRITICAL',
      summary: msg,
      detail: {
        event: 'DAILY_LOSS_REVIEW_REQUIRED',
        env,
        symbol,
        dailyNetPnlUsdt: Number(dailyNetPnlUsdt.toFixed(4)),
        maxDailyLossUsdt: cap,
        hardLocked: env === 'live',
        dayKey,
      },
    })
  }

  isProtectedStopOrder(clientOrderId?: string, orderId?: string): boolean {
    if (!clientOrderId && !orderId) return false
    const row = this.store.db
      .prepare(
        `SELECT plan_id FROM quant_plans
         WHERE status IN ('PROTECTING','PROTECTED')
           AND CAST(filled_qty AS REAL) > CAST(closed_qty AS REAL)
           AND ((? != '' AND sl_client_id = ?) OR (? != '' AND sl_order_id = ?))
         LIMIT 1`,
      )
      .get(clientOrderId || '', clientOrderId || '', orderId || '', orderId || '')
    return Boolean(row)
  }

  private syncExcursionFromOrderOrSnap(
    p: TradePlanRecord,
    orderOrEv?: { posMfeUsdt?: number; posMaeUsdt?: number } | null,
    snap?: Pick<UmAccountSnapshot, 'positions'> | null,
  ) {
    if (orderOrEv?.posMfeUsdt != null && Number.isFinite(orderOrEv.posMfeUsdt)) {
      p.mfeUsdt = Math.max(p.mfeUsdt, orderOrEv.posMfeUsdt)
    }
    if (orderOrEv?.posMaeUsdt != null && Number.isFinite(orderOrEv.posMaeUsdt)) {
      p.maeUsdt = Math.min(p.maeUsdt, orderOrEv.posMaeUsdt)
    }
    const openExp = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
    if (snap && openExp.gt(0)) {
      const pos = snap.positions.find((x) => x.symbol === p.symbol && x.side === p.side)
      if (pos) {
        if (pos.mfeUsdt != null && Number.isFinite(pos.mfeUsdt)) p.mfeUsdt = Math.max(p.mfeUsdt, pos.mfeUsdt)
        if (pos.maeUsdt != null && Number.isFinite(pos.maeUsdt)) p.maeUsdt = Math.min(p.maeUsdt, pos.maeUsdt)
        if (p.avgEntryPrice > 0 && pos.markPrice > 0) {
          const diff =
            p.side === 'LONG'
              ? new Decimal(pos.markPrice).minus(p.avgEntryPrice)
              : new Decimal(p.avgEntryPrice).minus(pos.markPrice)
          const upnl = Number(diff.mul(openExp).toFixed(6))
          p.mfeUsdt = Math.max(p.mfeUsdt, upnl)
          p.maeUsdt = Math.min(p.maeUsdt, upnl)
        }
      }
    }
  }

  private handleMcpExtraVerification(
    err: unknown,
    env: 'paper' | 'live',
    accountKey: string,
    sessionId: string,
    symbol: string,
    planId?: string,
  ) {
    if (!isMcpExtraVerificationError(err)) return
    this.risk.setPaused(true)
    const alertText = `[安全冻结] ${symbol} 触发币安 MCP 额外验证 (-32042)，已自动暂停 AI 新开仓，请在完成验证后手动恢复`
    this.onAlert?.(alertText)
    this.emitRiskAlertPush(env, symbol, `mcp_32042:${symbol}`, alertText)
    this.onWakeNotice?.({
      env,
      accountKey,
      sessionId,
      priority: 'CRITICAL',
      summary: alertText,
      detail: {
        event: 'MCP_EXTRA_VERIFICATION_REQUIRED',
        code: -32042,
        symbol,
        ...(planId ? { planId } : {}),
        error: sanitizeMessage(String((err as Error)?.message || err)),
      },
    })
  }

  private recordDecisionInternal(args: {
    env: 'paper' | 'live'
    accountKey: string
    sessionId: string
    symbol: string
    decision: string
    strategyId: string
    strategyVersion: string
    strategyHash: string
    memoryHash: string
    modelId: string
    reason: string
    planId?: string
    marketSnapshot: Dict
  }) {
    const ts = Date.now()
    const res = this.store.db
      .prepare(
        `INSERT INTO quant_decisions
         (env, account_key, session_id, symbol, decision, strategy_id, strategy_version, strategy_hash, memory_hash, model_id, reason, plan_id, market_snapshot, ts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        args.env,
        args.accountKey,
        args.sessionId,
        args.symbol,
        args.decision,
        args.strategyId,
        args.strategyVersion,
        args.strategyHash,
        args.memoryHash,
        args.modelId,
        args.reason,
        args.planId || '',
        JSON.stringify(args.marketSnapshot),
        ts,
      )
    const seq = Number(res.lastInsertRowid)
    const payload = { seq, ...args, planId: args.planId || '', ts }
    this.mirror.appendJsonl('decisions.jsonl', payload)
    return payload
  }

  async logDecision(
    input: Dict,
    meta: { sessionId?: string; modelId?: string } = {},
  ) {
    const cfg = this.risk.config
    const env: 'paper' | 'live' = cfg.mode === 'live' ? 'live' : 'paper'
    const accountKey = env === 'live' ? 'live:uid:' + (cfg.boundLiveUid || 'unbound') : 'paper:default'
    const symbol = String(input.symbol || 'BTCUSDT').trim().toUpperCase()
    const decision = String(input.decision || 'skip').trim().toLowerCase()
    check(
      ['skip', 'watch', 'cancel_plan', 'early_exit', 'add', 'partial_close', 'note'].includes(decision),
      'decision 须为 skip / watch / cancel_plan / early_exit / add / partial_close / note',
    )
    const reason = String(input.reason ?? input.thesis ?? '').trim()
    check(reason.length > 0, '记录决策必须填写具体原因 reason')
    const strategyId = String(input.strategyId || 'manual-observation').trim()
    const strategyVersion = String(input.strategyVersion || 'v1').trim()
    const strategyHash = this.mirror.computeStrategyHash(strategyId, strategyVersion, false)
    const memoryHash = this.mirror.computeMemoryHash()
    const modelId = meta.modelId || String(input.modelId || 'unknown')
    let marketSnapshot: Dict = input.marketSnapshot && typeof input.marketSnapshot === 'object' ? input.marketSnapshot : {}
    if (!Object.keys(marketSnapshot).length) {
      try {
        const q = await this.resolvePort('paper').getMarketQuote(symbol)
        marketSnapshot = { markPrice: q.markPrice, bidPrice: q.bidPrice, askPrice: q.askPrice, quoteTs: q.quoteTs }
      } catch {}
    }
    return this.recordDecisionInternal({
      env,
      accountKey,
      sessionId: meta.sessionId || '',
      symbol,
      decision,
      strategyId,
      strategyVersion,
      strategyHash,
      memoryHash,
      modelId,
      reason,
      ...(input.planId ? { planId: String(input.planId).trim() } : {}),
      marketSnapshot,
    })
  }

  logExperiment(input: Dict, meta: { modelId?: string } = {}) {
    const strategyId = String(input.strategyId || '').trim()
    const candidateVersion = String(input.candidateVersion || '').trim()
    const hypothesis = String(input.hypothesis || '').trim()
    const verdict = String(input.verdict || '').trim()
    check(strategyId && candidateVersion && hypothesis && verdict, '记录策略实验必须包含 strategyId, candidateVersion, hypothesis 与 verdict')
    const baseVersion = String(input.baseVersion || 'none').trim()
    const strategyHash = this.mirror.computeStrategyHash(strategyId, candidateVersion, false)
    const memoryHash = this.mirror.computeMemoryHash()
    const inSample = JSON.stringify(input.inSampleMetrics ?? {})
    const outSample = JSON.stringify(input.outOfSampleMetrics ?? {})
    const paperMetrics = JSON.stringify(input.paperMetrics ?? {})
    const notes = String(input.notes || '')
    const modelId = meta.modelId || String(input.modelId || 'unknown')
    const ts = Date.now()
    const res = this.store.db
      .prepare(
        `INSERT INTO quant_experiments
         (strategy_id, base_version, candidate_version, strategy_hash, memory_hash, hypothesis, in_sample_metrics, out_of_sample_metrics, paper_metrics, verdict, notes, model_id, ts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        strategyId,
        baseVersion,
        candidateVersion,
        strategyHash,
        memoryHash,
        hypothesis,
        inSample,
        outSample,
        paperMetrics,
        verdict,
        notes,
        modelId,
        ts,
      )
    const row = {
      seq: Number(res.lastInsertRowid),
      strategyId,
      baseVersion,
      candidateVersion,
      strategyHash,
      memoryHash,
      hypothesis,
      inSampleMetrics: input.inSampleMetrics ?? {},
      outOfSampleMetrics: input.outOfSampleMetrics ?? {},
      paperMetrics: input.paperMetrics ?? {},
      verdict,
      notes,
      modelId,
      ts,
    }
    this.mirror.appendJsonl('experiments.jsonl', row)
    return row
  }

  listDecisions(args: { afterSeq?: number; symbol?: string; limit?: number } = {}) {
    const after = Number(args.afterSeq ?? 0)
    const sym = args.symbol ? args.symbol.trim().toUpperCase() : ''
    const limit = Math.min(200, Math.max(1, Number(args.limit ?? 50)))
    return this.store.db
      .prepare(
        `SELECT * FROM quant_decisions WHERE seq > ? AND (? = '' OR symbol = ?) ORDER BY seq ASC LIMIT ?`,
      )
      .all(after, sym, sym, limit)
      .map((r: any) => ({ ...r, market_snapshot: JSON.parse(String(r.market_snapshot || '{}')) }))
  }

  listExperiments(args: { afterSeq?: number; strategyId?: string; limit?: number } = {}) {
    const after = Number(args.afterSeq ?? 0)
    const sid = args.strategyId ? String(args.strategyId).trim() : ''
    const limit = Math.min(200, Math.max(1, Number(args.limit ?? 50)))
    return this.store.db
      .prepare(
        `SELECT * FROM quant_experiments WHERE seq > ? AND (? = '' OR strategy_id = ?) ORDER BY seq ASC LIMIT ?`,
      )
      .all(after, sid, sid, limit)
      .map((r: any) => ({
        ...r,
        in_sample_metrics: JSON.parse(String(r.in_sample_metrics || '{}')),
        out_of_sample_metrics: JSON.parse(String(r.out_of_sample_metrics || '{}')),
        paper_metrics: JSON.parse(String(r.paper_metrics || '{}')),
      }))
  }

  private collectAccountExposureContext(
    localActivePlans: TradePlanRecord[],
    snap: UmAccountSnapshot,
    targetSymbol: string,
    targetQuoteMark: number,
  ) {
    const seenClientIds = new Set<string>()
    const openEntryOrders: { symbol: string; side: 'BUY' | 'SELL'; remainingQty: string; price: number }[] = []

    for (const o of snap.openOrders) {
      if (o.clientOrderId) seenClientIds.add(o.clientOrderId)
      if (o.reduceOnly) continue
      const rem = Decimal.max(0, new Decimal(o.origQty || 0).minus(o.executedQty || 0))
      if (rem.lte(0)) continue
      const refPx =
        Number(o.price) > 0
          ? Number(o.price)
          : Number(o.stopPrice) > 0
            ? Number(o.stopPrice)
            : o.symbol === targetSymbol
              ? targetQuoteMark
              : Number(snap.positions.find((p) => p.symbol === o.symbol)?.markPrice || 0)
      if (refPx > 0) {
        openEntryOrders.push({ symbol: o.symbol, side: o.side, remainingQty: rem.toFixed(), price: refPx })
      }
    }

    for (const ao of snap.openAlgoOrders) {
      if (ao.clientOrderId) seenClientIds.add(ao.clientOrderId)
      if (ao.reduceOnly) continue
      const rem = Decimal.max(0, new Decimal(ao.origQty || 0).minus(ao.executedQty || 0))
      if (rem.lte(0)) continue
      const refPx =
        Number(ao.price) > 0
          ? Number(ao.price)
          : Number(ao.stopPrice) > 0
            ? Number(ao.stopPrice)
            : ao.symbol === targetSymbol
              ? targetQuoteMark
              : Number(snap.positions.find((p) => p.symbol === ao.symbol)?.markPrice || 0)
      if (refPx > 0) {
        openEntryOrders.push({ symbol: ao.symbol, side: ao.side, remainingQty: rem.toFixed(), price: refPx })
      }
    }

    // P0-6 & P0-7c: Include remaining unfilled entry/add quantity across ALL active states (including ARMED / PROTECTING / PROTECTED partial limit fills)!
    for (const lp of localActivePlans) {
      if (!['REGISTERED', 'ARMED', 'RECONCILING', 'ENTRY_WORKING', 'PROTECTING', 'PROTECTED'].includes(lp.status)) continue
      const allTrackedEntryCids = [
        lp.entryClientId,
        ...(lp.execPolicy?.childEntries?.map((c) => c.clientOrderId) ?? []),
      ].filter(Boolean)
      // Count any remaining quantity not already accounted for by snap.openOrders
      let snapCoveredRem = new Decimal(0)
      for (const o of snap.openOrders) {
        if (o.clientOrderId && allTrackedEntryCids.includes(o.clientOrderId) && !o.reduceOnly) {
          snapCoveredRem = snapCoveredRem.plus(Decimal.max(0, new Decimal(o.origQty || 0).minus(o.executedQty || 0)))
        }
      }
      const totalPlanRem = Decimal.max(0, new Decimal(lp.targetQty || 0).minus(lp.filledQty || 0))
      const rem = Decimal.max(0, totalPlanRem.minus(snapCoveredRem))
      if (rem.lte(0)) continue
      const refPx =
        lp.execPolicy?.entryBand?.worstPrice && lp.execPolicy.entryBand.worstPrice > 0
          ? lp.execPolicy.entryBand.worstPrice
          : lp.execPolicy?.zone?.weightedAvgPrice && lp.execPolicy.zone.weightedAvgPrice > 0
            ? lp.execPolicy.zone.weightedAvgPrice
            : lp.entryPrice && lp.entryPrice > 0
              ? lp.entryPrice
              : Number(lp.marketSnapshot?.markPrice || (lp.symbol === targetSymbol ? targetQuoteMark : 0))
      if (refPx > 0) {
        openEntryOrders.push({
          symbol: lp.symbol,
          side: lp.side === 'LONG' ? 'BUY' : 'SELL',
          remainingQty: rem.toFixed(),
          price: refPx,
        })
      }
    }

    // P0-8a: Bridge REST position propagation lag so filled exposure not yet reflected in snap.positions is always reserved!
    const effectiveExistingPositions = snap.positions.map((x) => ({ ...x }))
    const localHeldByKey = new Map<
      string,
      { symbol: string; side: 'LONG' | 'SHORT'; qty: Decimal; refPrice: number; leverage: number }
    >()
    for (const lp of localActivePlans) {
      const netHeld = Decimal.max(0, new Decimal(lp.filledQty || '0').minus(lp.closedQty || '0'))
      if (netHeld.lte(0)) continue
      const key = `${lp.symbol}:${lp.side}`
      const refPx =
        lp.avgEntryPrice > 0
          ? lp.avgEntryPrice
          : lp.entryPrice && lp.entryPrice > 0
            ? lp.entryPrice
            : Number(lp.marketSnapshot?.markPrice || (lp.symbol === targetSymbol ? targetQuoteMark : 0))
      const prev = localHeldByKey.get(key)
      if (prev) {
        prev.qty = prev.qty.plus(netHeld)
      } else {
        localHeldByKey.set(key, {
          symbol: lp.symbol,
          side: lp.side,
          qty: netHeld,
          refPrice: refPx,
          leverage: lp.leverage,
        })
      }
    }
    for (const loc of localHeldByKey.values()) {
      const existingIdx = effectiveExistingPositions.findIndex((ep) => ep.symbol === loc.symbol && ep.side === loc.side)
      if (existingIdx >= 0) {
        const snapQty = new Decimal(effectiveExistingPositions[existingIdx].qty || '0').abs()
        if (loc.qty.gt(snapQty)) {
          effectiveExistingPositions[existingIdx] = {
            ...effectiveExistingPositions[existingIdx],
            qty: loc.qty.toFixed(),
          }
        }
      } else if (loc.refPrice > 0) {
        effectiveExistingPositions.push({
          symbol: loc.symbol,
          side: loc.side,
          qty: loc.qty.toFixed(),
          entryPrice: loc.refPrice,
          markPrice: loc.symbol === targetSymbol ? targetQuoteMark : loc.refPrice,
          unrealizedPnl: 0,
          leverage: loc.leverage,
        })
      }
    }

    return { openEntryOrders, effectiveExistingPositions }
  }

  private async computeOtherSymbolExposureUsdt(
    port: UmExecutionPort,
    envKey: string,
    targetSymbol: string,
    targetSide: 'LONG' | 'SHORT',
    fallbackMarkPrice: number,
    patrolSnapshot?: Promise<UmAccountSnapshot|null>,
  ): Promise<{
    otherExposureUsdt: number
    liveMarkPrice: number
    freshDataOk: boolean
    snap: UmAccountSnapshot | null
    quote: Awaited<ReturnType<UmExecutionPort['getMarketQuote']>> | null
  }> {
    const [snap, quote] = await Promise.all([
      patrolSnapshot ??
        port.getAccountSnapshot(undefined, { includeDailyPnl: false, urgent: true }).catch(() => null),
      port.getMarketQuote(targetSymbol).catch(() => null),
    ])
    const nowMs = Date.now()
    const quoteAgeMs =
      quote && Number.isFinite(quote.quoteTs) && quote.quoteTs > 0
        ? Math.max(0, nowMs - quote.quoteTs)
        : Number.POSITIVE_INFINITY
    const hasFreshQuote = Boolean(quote && quote.markPrice > 0 && quoteAgeMs < 10_000)
    const liveMarkPrice = hasFreshQuote ? quote!.markPrice : fallbackMarkPrice
    const localActivePlans = this.listPlans({ env: port.env, accountKey: envKey, activeOnly: true, limit: 200 })
    if (!snap) {
      let localOther = new Decimal(0)
      for (const lp of localActivePlans) {
        if (lp.symbol === targetSymbol && lp.side === targetSide) continue
        const qty = Decimal.max(
          0,
          Decimal.max(new Decimal(lp.targetQty || '0'), new Decimal(lp.filledQty || '0')).minus(lp.closedQty || '0'),
        )
        const px = lp.avgEntryPrice > 0 ? lp.avgEntryPrice : Number(lp.entryPrice || lp.marketSnapshot?.markPrice || 0)
        if (qty.gt(0) && px > 0) localOther = localOther.plus(qty.mul(px))
      }
      return { otherExposureUsdt: localOther.toNumber(), liveMarkPrice, freshDataOk: false, snap: null, quote }
    }
    const { openEntryOrders, effectiveExistingPositions } = this.collectAccountExposureContext(
      localActivePlans,
      snap,
      targetSymbol,
      liveMarkPrice,
    )
    let other = new Decimal(0)
    for (const pos of effectiveExistingPositions) {
      if (pos.symbol === targetSymbol && pos.side === targetSide) continue
      const qty = new Decimal(pos.qty || '0').abs()
      const px = pos.markPrice > 0 ? pos.markPrice : pos.entryPrice
      if (qty.gt(0) && px > 0) other = other.plus(qty.mul(px))
    }
    for (const ord of openEntryOrders) {
      if (ord.symbol === targetSymbol) continue
      const rem = Decimal.max(0, new Decimal(ord.remainingQty || '0'))
      const px = Number(ord.price || 0)
      if (rem.gt(0) && px > 0) other = other.plus(rem.mul(px))
    }
    return {
      otherExposureUsdt: other.toNumber(),
      liveMarkPrice,
      freshDataOk: Boolean(snap && hasFreshQuote),
      snap,
      quote,
    }
  }

  private computeEntryOrderSlice(
    p: TradePlanRecord,
    orderExecRaw: string | number | undefined,
    orderAvgRaw: string | number | undefined,
  ): { delta: Decimal; sliceAvgPx: number; orderExec: Decimal; orderCumAvg: number; nextTotalFilled: Decimal } {
    const orderExec = Decimal.max(0, new Decimal(orderExecRaw || '0'))
    const baseFilled = Decimal.max(0, new Decimal(p.entryBaseFilledQty || '0'))
    const nextTotalFilled = baseFilled.plus(orderExec)
    const prevTotalFilled = Decimal.max(0, new Decimal(p.filledQty || '0'))
    const delta = Decimal.max(0, nextTotalFilled.minus(prevTotalFilled))
    const fallbackPx = p.entryPrice || p.avgEntryPrice || 0
    const orderCumAvg = Number(orderAvgRaw) > 0 ? Number(orderAvgRaw) : (p.entryOrderAvgPrice || fallbackPx)
    if (delta.lte(0)) {
      return { delta: new Decimal(0), sliceAvgPx: orderCumAvg, orderExec, orderCumAvg, nextTotalFilled }
    }
    const recordedOrderExec = new Decimal(p.entryOrderExecQty || '0')
    const prevOrderExec = recordedOrderExec.gt(0)
      ? recordedOrderExec
      : Decimal.max(0, prevTotalFilled.minus(baseFilled))
    const prevOrderAvg = p.entryOrderAvgPrice > 0 ? p.entryOrderAvgPrice : (p.avgEntryPrice || orderCumAvg)
    const prevNotional = prevOrderExec.mul(prevOrderAvg)
    const nextNotional = orderExec.mul(orderCumAvg)
    const sliceNotional = Decimal.max(0, nextNotional.minus(prevNotional))
    const sliceAvgPx = sliceNotional.gt(0) ? Number(sliceNotional.div(delta).toFixed(8)) : orderCumAvg
    return { delta, sliceAvgPx, orderExec, orderCumAvg, nextTotalFilled }
  }

  private claimLiveTradeSlice(
    planId: string,
    args: {
      env: 'paper' | 'live'
      accountKey: string
      symbol: string
      orderId?: string
      clientOrderId?: string
      tradeId?: string
      status?: string
      executedQty?: string
      lastFilledQty?: string
      lastFilledPrice?: string
      sliceQuoteQty?: string
      feeUsdt?: string | number
      realizedPnl?: string | number
      hasExplicitPnl?: boolean
    },
  ): {
    claimed: boolean
    feeDec: Decimal
    pnlDec: Decimal
    pnlQtyDec: Decimal
    quoteDec: Decimal
    quoteQtyDec: Decimal
  } {
    const zero = {
      claimed: false,
      feeDec: new Decimal(0),
      pnlDec: new Decimal(0),
      pnlQtyDec: new Decimal(0),
      quoteDec: new Decimal(0),
      quoteQtyDec: new Decimal(0),
    }
    if (args.env !== 'live') return zero
    let feeDec = new Decimal(0)
    let pnlDec = new Decimal(0)
    let qtyDec = new Decimal(0)
    let pxDec = new Decimal(0)
    let explicitQuoteDec = new Decimal(0)
    try {
      const f = new Decimal(String(args.feeUsdt ?? '0'))
      if (f.isFinite() && f.gt(0)) feeDec = f
    } catch {}
    try {
      const rp = new Decimal(String(args.realizedPnl ?? '0'))
      if (rp.isFinite()) pnlDec = rp
    } catch {}
    try {
      const q = new Decimal(String(args.lastFilledQty ?? '0'))
      if (q.isFinite() && q.gt(0)) qtyDec = q
    } catch {}
    try {
      const px = new Decimal(String(args.lastFilledPrice ?? '0'))
      if (px.isFinite() && px.gt(0)) pxDec = px
    } catch {}
    try {
      const sq = new Decimal(String(args.sliceQuoteQty ?? '0'))
      if (sq.isFinite() && sq.gt(0)) explicitQuoteDec = sq
    } catch {}
    const tid = args.tradeId != null ? String(args.tradeId).trim() : ''
    const sliceQuote =
      tid && qtyDec.gt(0)
        ? explicitQuoteDec.gt(0)
          ? explicitQuoteDec
          : pxDec.gt(0)
            ? qtyDec.mul(pxDec)
            : new Decimal(0)
        : new Decimal(0)
    if (!tid && feeDec.lte(0) && pnlDec.isZero()) return zero
    const sym = String(args.symbol || '').trim().toUpperCase()
    const ordKey = String(args.orderId || args.clientOrderId || '').trim()
    const fillKey = tid
      ? `t:${tid}`
      : pnlDec.isZero()
        ? `${args.status || ''}:${args.executedQty || '0'}:${feeDec.toFixed(8)}`
        : `${args.status || ''}:${args.executedQty || '0'}:${feeDec.toFixed(8)}:${pnlDec.toFixed(8)}`
    const dedupKey = `${args.env}:${args.accountKey}:${sym}:${ordKey}:${fillKey}`
    const res = this.store.db
      .prepare('INSERT OR IGNORE INTO quant_seen_order_events (dedup_key, plan_id, ts) VALUES (?, ?, ?)')
      .run(dedupKey, planId, Date.now())
    if (Number(res.changes ?? 0) <= 0) return zero
    return {
      claimed: true,
      feeDec,
      pnlDec,
      pnlQtyDec: !pnlDec.isZero() || Boolean(args.hasExplicitPnl && tid) ? qtyDec : new Decimal(0),
      quoteDec: sliceQuote,
      quoteQtyDec: sliceQuote.gt(0) ? qtyDec : new Decimal(0),
    }
  }

  private claimLiveEventFee(planId: string, ev: UmOrderEvent): number {
    const res = this.claimLiveTradeSlice(planId, {
      env: ev.env,
      accountKey: ev.accountKey,
      symbol: ev.symbol,
      orderId: ev.orderId,
      clientOrderId: ev.clientOrderId,
      tradeId: ev.tradeId,
      status: ev.status,
      executedQty: ev.executedQty,
      lastFilledQty: ev.lastFilledQty,
      lastFilledPrice: ev.lastFilledPrice,
      feeUsdt: ev.feeUsdt,
      realizedPnl: ev.realizedPnl,
      hasExplicitPnl: ev.hasExplicitPnl,
    })
    return res.claimed ? res.feeDec.toNumber() : 0
  }

  private enqueuePendingCancel(p: TradePlanRecord, ref: PendingCancelOrderRef) {
    if (!ref.clientOrderId && !ref.orderId) return
    if (
      !p.pendingCancelOrders.some(
        (x) =>
          (ref.clientOrderId && x.clientOrderId === ref.clientOrderId) ||
          (ref.orderId && x.orderId === ref.orderId),
      )
    ) {
      p.pendingCancelOrders.push(ref)
    }
  }

  private async cancelAndTrackProtection(
    p: TradePlanRecord,
    port: UmExecutionPort,
    req: { clientOrderId?: string; orderId?: string; isAlgo: boolean },
  ): Promise<boolean> {
    if (!req.clientOrderId && !req.orderId) return true
    const res = await this.cancelOrderVerified(
      port,
      {
        symbol: p.symbol,
        clientOrderId: req.clientOrderId || undefined,
        orderId: req.orderId || undefined,
        isAlgo: req.isAlgo,
      },
      p,
    )
    if (!res.ok) {
      this.enqueuePendingCancel(p, {
        clientOrderId: req.clientOrderId || '',
        orderId: req.orderId || undefined,
        isAlgo: req.isAlgo,
      })
      return false
    }
    return true
  }

  private async drainPendingCancels(p: TradePlanRecord, port: UmExecutionPort): Promise<boolean> {
    if (!p.pendingCancelOrders?.length) return true
    const remaining: PendingCancelOrderRef[] = []
    for (const item of p.pendingCancelOrders) {
      const res = await this.cancelOrderVerified(
        port,
        {
          symbol: p.symbol,
          clientOrderId: item.clientOrderId || undefined,
          orderId: item.orderId || undefined,
          isAlgo: item.isAlgo,
        },
        p,
      )
      if (!res.ok) remaining.push(item)
    }
    p.pendingCancelOrders = remaining
    return remaining.length === 0
  }

  private syncEntryOrderProgress(
    p: TradePlanRecord,
    orderExecQtyRaw: string | number | undefined,
    orderAvgPxRaw: string | number | undefined,
    clientOrderIdOverride?: string,
  ): boolean {
    const cid = String(clientOrderIdOverride || p.entryClientId || '').trim()
    const rawOrderExec = Decimal.max(0, new Decimal(orderExecQtyRaw || '0'))
    const existingRow = cid ? this.findPlanOrder(p.accountKey, p.symbol, cid) : null
    const prevOrdExec = existingRow
      ? Decimal.max(0, new Decimal(existingRow.execQty || '0'))
      : Decimal.max(0, new Decimal(p.entryOrderExecQty || '0'))
    if (!rawOrderExec.gt(prevOrdExec)) return false

    const sliceDelta = rawOrderExec.minus(prevOrdExec)
    const fallbackPx = p.entryPrice || p.avgEntryPrice || 0
    const orderCumAvg = Number(orderAvgPxRaw) > 0 ? Number(orderAvgPxRaw) : fallbackPx
    const prevCumQuote = existingRow
      ? Decimal.max(0, new Decimal(existingRow.cumQuote || '0'))
      : prevOrdExec.mul(p.entryOrderAvgPrice > 0 ? p.entryOrderAvgPrice : (p.avgEntryPrice || orderCumAvg))
    const nextCumQuote = Decimal.max(prevCumQuote, rawOrderExec.mul(orderCumAvg))
    const sliceNotional = Decimal.max(0, nextCumQuote.minus(prevCumQuote))
    const sliceAvgPx = sliceNotional.gt(0) ? Number(sliceNotional.div(sliceDelta).toFixed(8)) : orderCumAvg

    // Markovian open-exposure cost weighting: weights ONLY current remaining open exposure + new incremental slice!
    const curOpen = Decimal.max(0, new Decimal(p.filledQty || '0').minus(p.closedQty || '0'))
    const nextOpen = curOpen.plus(sliceDelta)
    if (sliceAvgPx > 0 && nextOpen.gt(0)) {
      const comb = curOpen.mul(p.avgEntryPrice > 0 ? p.avgEntryPrice : sliceAvgPx).plus(sliceDelta.mul(sliceAvgPx))
      p.avgEntryPrice = Number(comb.div(nextOpen).toFixed(8))
    }
    p.filledQty = Decimal.max(0, new Decimal(p.filledQty || '0')).plus(sliceDelta).toFixed()
    if (new Decimal(p.filledQty).gt(p.targetQty || '0')) {
      p.targetQty = p.filledQty
    }
    if (!clientOrderIdOverride || clientOrderIdOverride === p.entryClientId) {
      p.entryOrderExecQty = rawOrderExec.toFixed()
      if (orderCumAvg > 0) p.entryOrderAvgPrice = orderCumAvg
    }
    p.lastExposureAddAt = Date.now()
    this.emptySnapCounts.delete(p.planId)

    if (cid) {
      const now = Date.now()
      if (!existingRow) {
        this.registerPlanOrder({
          accountKey: p.accountKey,
          clientOrderId: cid,
          orderId: p.entryOrderId || undefined,
          planId: p.planId,
          symbol: p.symbol,
          role: 'ENTRY',
          side: p.side === 'LONG' ? 'BUY' : 'SELL',
          origQty: p.targetQty,
        })
      }
      const nextSyncSt = this.resolveMonotonicOrderStatus(
        existingRow?.status,
        undefined,
        rawOrderExec,
        existingRow?.origQty || p.targetQty,
      )
      this.store.db
        .prepare(
          `UPDATE quant_plan_orders SET exec_qty=?, cum_quote=?, status=?, updated_at=? WHERE account_key=? AND client_order_id=?`,
        )
        .run(rawOrderExec.toFixed(), nextCumQuote.toFixed(8), nextSyncSt, now, p.accountKey, cid)
    }
    const role: 'ENTRY' | 'ADD' = existingRow?.role === 'ADD' ? 'ADD' : 'ENTRY'
    this.emitEntryFillPush(p, role, sliceDelta.toFixed(), sliceAvgPx)
    return true
  }

  private assertLiveSingleAssetMarginSufficient(
    snap: UmAccountSnapshot,
    symbol: string,
    marginAssetHint: string | undefined,
    requiredMargin: Decimal,
  ) {
    if (snap.env !== 'live' || snap.multiAssetsMargin !== false || !snap.assets) return
    const assetKeys = Object.keys(snap.assets)
    if (!assetKeys.length) return
    const marginAsset = inferUmMarginAsset(symbol, marginAssetHint)
    const avail = Number(snap.assets[marginAsset]?.availableBalance ?? 0)
    if (new Decimal(avail).plus('0.000001').gte(requiredMargin)) return
    const otherStables = Object.values(snap.assets)
      .filter((a) => a.asset !== marginAsset && USD_STABLE_MARGIN_ASSETS.has(a.asset) && a.availableBalance > 0.01)
      .map((a) => `${a.availableBalance.toFixed(2)} ${a.asset}`)
    const otherHint = otherStables.length
      ? `；当前账户另有可用 ${otherStables.join('、')}，请改用对应结算合约（如 *USDC）或在币安开启联合保证金模式`
      : ''
    check(
      false,
      `单资产保证金预检拦截：${symbol} 需使用 ${marginAsset} 作为保证金（本次预计初始保证金 ${requiredMargin.toFixed(2)} ${marginAsset}，当前可用 ${avail.toFixed(2)} ${marginAsset}${otherHint}）`,
    )
  }

  private async refreshQuoteIfAgedByBatch(
    port: UmExecutionPort,
    symbol: string,
    quote: UmMarketQuote,
    batchStartedAt: number,
  ): Promise<{ quote: UmMarketQuote; now: number; quoteAgeMs: number }> {
    let curQuote = quote
    let now = Date.now()
    let quoteAgeMs = curQuote.quoteTs > 0 ? Math.max(0, now - curQuote.quoteTs) : 999_999
    if (
      curQuote.quoteTs > 0 &&
      quoteAgeMs >= 8_500 &&
      now - batchStartedAt >= 1_000 &&
      batchStartedAt - curQuote.quoteTs < 10_000
    ) {
      curQuote = await port.getMarketQuote(symbol)
      now = Date.now()
      quoteAgeMs = curQuote.quoteTs > 0 ? Math.max(0, now - curQuote.quoteTs) : 999_999
    }
    return { quote: curQuote, now, quoteAgeMs }
  }

  async openPlan(
    input: Dict,
    meta: { sessionId?: string; modelId?: string } = {},
  ): Promise<TradePlanRecord> {
    const cfg = this.risk.config
    check(cfg.mode !== 'manual', '当前处于「手动确认」模式，AI 自主交易未开启（请在侧栏设置中切换至 Paper 或 Live 模式）')
    const port = this.resolvePort()
    check(cfg.mode === port.env, '当前交易授权模式与执行通道不一致')
    const envKey = port.accountKey()
    const symbol = String(input.symbol || '').trim().toUpperCase()
    check(symbol, '必须指定完整 U 本位交易对 symbol，例如 BTCUSDT')
    const side = String(input.side || '').trim().toUpperCase() as 'LONG' | 'SHORT'
    check(side === 'LONG' || side === 'SHORT', 'side 须为 LONG 或 SHORT')
    const hasTrigger = input.trigger != null && typeof input.trigger === 'object' && !Array.isArray(input.trigger)
    const hasZone = input.entryZone != null && typeof input.entryZone === 'object' && !Array.isArray(input.entryZone)
    check(!(hasTrigger && hasZone), 'trigger 动态触发与 entryZone 区间梯队不可同时混传')
    const rawExecMode = String(input.execMode || '').trim().toUpperCase()
    check(
      ['', 'LIMIT', 'MARKET', 'SMART_GTX', 'ZONE_LADDER', 'TRIGGER_BAND'].includes(rawExecMode),
      'execMode 仅支持 LIMIT / MARKET / SMART_GTX / ZONE_LADDER / TRIGGER_BAND',
    )
    const effectiveExecMode: ExecEntryMode = hasTrigger
      ? 'TRIGGER_BAND'
      : hasZone || rawExecMode === 'ZONE_LADDER'
        ? 'ZONE_LADDER'
        : rawExecMode === 'SMART_GTX'
          ? 'SMART_GTX'
          : rawExecMode === 'MARKET'
            ? 'MARKET'
            : rawExecMode === 'LIMIT'
              ? 'LIMIT'
              : (String(input.entryType || (input.entryPrice != null ? 'LIMIT' : 'MARKET'))
                  .trim()
                  .toUpperCase() as 'LIMIT' | 'MARKET')
    const entryType: 'LIMIT' | 'MARKET' = effectiveExecMode === 'MARKET' ? 'MARKET' : 'LIMIT'
    if (!hasTrigger && !hasZone && rawExecMode === '') {
      const checkEt = String(input.entryType || (input.entryPrice != null ? 'LIMIT' : 'MARKET'))
        .trim()
        .toUpperCase()
      check(checkEt === 'LIMIT' || checkEt === 'MARKET', 'entryType 须为 LIMIT 或 MARKET')
    }
    const cancelIfPolicy = normalizeCancelIfPolicy(input.cancelIf, symbol)

    const stopLossNum = Number(input.stopLossPrice)
    check(Number.isFinite(stopLossNum) && stopLossNum > 0, '开仓计划必须指定有效的止损价 stopLossPrice')
    const takeProfitNum =
      input.takeProfitPrice != null && input.takeProfitPrice !== '' ? Number(input.takeProfitPrice) : null
    if (takeProfitNum != null) check(Number.isFinite(takeProfitNum) && takeProfitNum > 0, 'takeProfitPrice 无效')

    const strategyId = String(input.strategyId || '').trim()
    const strategyVersion = String(input.strategyVersion || 'v1').trim()
    const thesis = String(input.thesis || '').trim()
    check(strategyId && thesis, '开仓计划必须传入 strategyId 与入场/失效依据 thesis')
    // IV-2 & Aligned A3: Live mode strictly requires a bound workspace + real versioned strategy file on disk (file:SHA256);
    // Paper mode checks file existence when a strategies/ registry exists, while allowing unbound flexible testing.
    const strategyHash = this.mirror.computeStrategyHash(strategyId, strategyVersion, {
      strictIfRegistryExists: true,
      requireRealFile: port.env === 'live',
    })
    const memoryHash = this.mirror.computeMemoryHash()
    const modelId = meta.modelId || String(input.modelId || 'unknown')
    const sessionId = String(input.sessionId ?? meta.sessionId ?? '')

    return this.risk.mutex.run(envKey, async () => {
      const openBatchStartedAt = Date.now()
      let [quote, snap, actualLeverage] = await Promise.all([
        port.getMarketQuote(symbol),
        port.getAccountSnapshot(undefined, { urgent: true }),
        port.getSymbolLeverage(symbol),
      ])
      let now: number
      let quoteAgeMs: number
      ;({ quote, now, quoteAgeMs } = await this.refreshQuoteIfAgedByBatch(
        port,
        symbol,
        quote,
        openBatchStartedAt,
      ))

      const assertNoConflictingSymbolState = (curSnap: UmAccountSnapshot, activePlansList: TradePlanRecord[]) => {
        const foreignPos = this.hasForeignPosition(envKey, symbol)
        check(
          !foreignPos,
          `硬风控拦截：${symbol} 检测到无本地计划归属的外部/人工持仓 (${foreignPos?.side} ${foreignPos?.qty})，已自动安全隔离并冻结该合约 AI 新开仓`,
        )
        check(
          !this.hasPendingHandoffOnSymbol(envKey, symbol),
          `硬风控拦截：${symbol} 存在尚未完成入账对账的迟到成交移交任务，请稍后重试`,
        )
        const conflict = activePlansList.find((lp) => lp.symbol === symbol && (!curSnap.hedgeMode || lp.side === side))
        check(
          !conflict,
          `硬风控拦截：${symbol} 当前已存在未结清交易计划 ${conflict?.planId}（状态 ${conflict?.status}）。同币种同方向仅允许 1 笔活跃计划，请在该计划上使用 action="add" 加仓、"modify_protection" 调整保护或 "close" 减仓/平仓`,
        )
        const hasOrphan =
          curSnap.openOrders.some((o) => o.symbol === symbol && /^dsh/i.test(String(o.clientOrderId || ''))) ||
          curSnap.openAlgoOrders.some((o) => o.symbol === symbol && /^dsh/i.test(String(o.clientOrderId || '')))
        check(
          !hasOrphan,
          `硬风控拦截：${symbol} 在交易所仍存在未清理完毕的 dsh* 自主委托挂单，请等待撤单完成或清理后再开新计划`,
        )
      }

      // P0-6 & Aligned A2: Single unfinished plan per (symbol, side) [or per symbol in one-way mode] + residual dsh* order guard!
      let localActivePlans = this.listPlans({ env: port.env, accountKey: envKey, activeOnly: true, limit: 200 })
      assertNoConflictingSymbolState(snap, localActivePlans)

      const hasLocalUnresolvedOnSymbol = localActivePlans.some(
        (lp) =>
          lp.symbol === symbol &&
          (['REGISTERED', 'RECONCILING', 'EMERGENCY_CLOSING'].includes(lp.status) ||
            new Decimal(lp.filledQty).minus(lp.closedQty).gt(0)),
      )

      const hasSymbolPosOrOrder =
        snap.positions.some((p) => p.symbol === symbol && new Decimal(p.qty || 0).abs().gt(0)) ||
        snap.openOrders.some((o) => o.symbol === symbol) ||
        snap.openAlgoOrders.some((o) => o.symbol === symbol) ||
        hasLocalUnresolvedOnSymbol

      const curCfg = this.risk.config
      let desiredLev: number
      let needUpdateLeverage = false
      if (input.leverage != null) {
        desiredLev = Number(input.leverage)
        check(
          Number.isSafeInteger(desiredLev) && desiredLev >= 1 && desiredLev <= curCfg.maxLeverage,
          `硬风控拦截：请求杠杆 ${desiredLev}× 超过上限 ${curCfg.maxLeverage}×`,
        )
        if (desiredLev !== actualLeverage) {
          check(
            !hasSymbolPosOrOrder,
            `硬风控拦截：${symbol} 当前已有持仓或活跃挂单（杠杆 ${actualLeverage}×），拒绝在开仓计划中临时变更杠杆以防影响现有保证金`,
          )
          needUpdateLeverage = true
        }
      } else if (actualLeverage <= curCfg.maxLeverage) {
        desiredLev = actualLeverage
      } else {
        if (hasSymbolPosOrOrder) {
          const reason = `硬风控拦截：${symbol} 交易所当前真实杠杆为 ${actualLeverage}×（高于上限 ${curCfg.maxLeverage}×），且该合约已有持仓或挂单，已拒绝开仓以防误改现有仓位保证金`
          this.recordDecisionInternal({
            env: port.env,
            accountKey: envKey,
            sessionId,
            symbol,
            decision: 'risk_rejected',
            strategyId,
            strategyVersion,
            strategyHash,
            memoryHash,
            modelId,
            reason,
            marketSnapshot: { markPrice: quote.markPrice, actualLeverage },
          })
          throw Error(reason)
        }
        desiredLev = curCfg.maxLeverage
        needUpdateLeverage = true
      }

      const entryOrderSide: 'BUY' | 'SELL' = side === 'LONG' ? 'BUY' : 'SELL'
      this.recordQuoteIntoTickCache(symbol, quote, now)
      const formattedSlPrice = Number(roundToStep(stopLossNum, quote.tickSize, 'nearest'))
      const formattedTpPrice = takeProfitNum != null ? Number(roundToStep(takeProfitNum, quote.tickSize, 'nearest')) : null

      // Resolve execution mode geometry: sizingPrice (for riskUsdt/quoteUsdt conversion) vs worstRiskPrice (for RiskGuard hard ceiling)
      let triggerPolicy: TriggerPolicy | undefined
      let entryBandPolicy: EntryBandPolicy | undefined
      let rawZoneInput: Dict | undefined
      let smartWorstPrice: number | undefined
      let sizingRefPrice: number
      let worstRiskRefPrice: number

      if (effectiveExecMode === 'TRIGGER_BAND') {
        check(hasTrigger, 'TRIGGER_BAND 模式必须提供 trigger 配置对象')
        const trRaw = input.trigger as Dict
        const trMode = String(trRaw.mode || (trRaw.armZone ? 'SWEEP_RECLAIM' : 'BREAKOUT'))
          .trim()
          .toUpperCase() as 'SWEEP_RECLAIM' | 'BREAKOUT'
        check(trMode === 'SWEEP_RECLAIM' || trMode === 'BREAKOUT', 'trigger.mode 须为 SWEEP_RECLAIM 或 BREAKOUT')
        const trigPxRaw = Number(trRaw.triggerPrice)
        check(Number.isFinite(trigPxRaw) && trigPxRaw > 0, 'trigger.triggerPrice 必须为正数')
        const trigPx = Number(roundToStep(trigPxRaw, quote.tickSize, 'nearest'))
        let armZone: [number, number] | undefined
        if (trRaw.armZone != null) {
          check(
            Array.isArray(trRaw.armZone) &&
              trRaw.armZone.length === 2 &&
              Number(trRaw.armZone[0]) > 0 &&
              Number(trRaw.armZone[1]) >= Number(trRaw.armZone[0]),
            'trigger.armZone 须为 [low, high] 正数区间',
          )
          armZone = [
            Number(roundToStep(Number(trRaw.armZone[0]), quote.tickSize, 'nearest')),
            Number(roundToStep(Number(trRaw.armZone[1]), quote.tickSize, 'nearest')),
          ]
        }
        const bandRaw =
          input.entryBand && typeof input.entryBand === 'object' && !Array.isArray(input.entryBand)
            ? (input.entryBand as Dict)
            : {}
        const worstRaw = Number(bandRaw.worstPrice ?? input.worstPrice ?? input.entryPrice ?? trigPx)
        check(Number.isFinite(worstRaw) && worstRaw > 0, 'Trigger 动态建仓必须指定有效的 worstPrice（最差可接受成交价）')
        const worstPx = Number(roundToStep(worstRaw, quote.tickSize, 'nearest'))
        const targetAvgRaw = bandRaw.targetAvgPrice != null ? Number(bandRaw.targetAvgPrice) : undefined
        const targetAvgPx =
          targetAvgRaw != null && Number.isFinite(targetAvgRaw) && targetAvgRaw > 0
            ? Number(roundToStep(targetAvgRaw, quote.tickSize, 'nearest'))
            : undefined

        if (side === 'LONG') {
          check(formattedSlPrice < trigPx && trigPx <= worstPx, '做多 Trigger 须满足 stopLossPrice < triggerPrice <= worstPrice')
          if (armZone) check(formattedSlPrice < armZone[0] && armZone[1] <= trigPx, '做多 armZone 须位于 (stopLossPrice, triggerPrice] 之间')
          if (formattedTpPrice != null) check(worstPx < formattedTpPrice, '做多 worstPrice 须低于 takeProfitPrice')
        } else {
          check(formattedSlPrice > trigPx && trigPx >= worstPx, '做空 Trigger 须满足 worstPrice <= triggerPrice < stopLossPrice')
          if (armZone) check(trigPx <= armZone[0] && armZone[1] < formattedSlPrice, '做空 armZone 须位于 [triggerPrice, stopLossPrice) 之间')
          if (formattedTpPrice != null) check(worstPx > formattedTpPrice, '做空 worstPrice 须高于 takeProfitPrice')
        }

        const bandExecRaw = String(bandRaw.execMode || 'SMART_GTX').trim().toUpperCase()
        check(
          ['SMART_GTX', 'LIMIT_IOC', 'LIMIT_GTC'].includes(bandExecRaw),
          'entryBand.execMode 须为 SMART_GTX / LIMIT_IOC / LIMIT_GTC',
        )
        triggerPolicy = {
          mode: trMode,
          ...(armZone ? { armZone } : {}),
          triggerPrice: trigPx,
          priceSource: trRaw.priceSource === 'mark' ? 'mark' : 'last',
          requireNonToxic: trRaw.requireNonToxic !== false,
          armedVisited: trMode === 'BREAKOUT',
        }
        entryBandPolicy = {
          worstPrice: worstPx,
          ...(targetAvgPx ? { targetAvgPrice: targetAvgPx } : {}),
          execMode: bandExecRaw as EntryBandPolicy['execMode'],
          chaseWaitSec: Math.max(1, Math.min(60, Math.floor(Number(bandRaw.chaseWaitSec ?? input.chaseWaitSec ?? 3)))),
          maxChases: Math.max(0, Math.min(30, Math.floor(Number(bandRaw.maxChases ?? input.maxChases ?? 5)))),
          iocFallback: Boolean(bandRaw.iocFallback ?? input.iocFallback ?? false),
        }
        // Size conservatively at worstPx when riskUsdt is given so worst-case fill never breaches maxRiskPerTradeUsdt
        sizingRefPrice = input.riskUsdt != null ? worstPx : (targetAvgPx ?? trigPx)
        worstRiskRefPrice = worstPx
      } else if (effectiveExecMode === 'ZONE_LADDER') {
        check(hasZone, 'ZONE_LADDER 模式必须提供 entryZone 对象 { low, high }')
        rawZoneInput = input.entryZone as Dict
        const zLow = Number(rawZoneInput.low)
        const zHigh = Number(rawZoneInput.high)
        check(Number.isFinite(zLow) && Number.isFinite(zHigh) && zLow > 0 && zHigh > zLow, 'entryZone 须满足 0 < low < high')
        if (side === 'LONG') {
          check(formattedSlPrice < zLow, '做多 entryZone.low 必须高于 stopLossPrice')
          if (formattedTpPrice != null) check(zHigh < formattedTpPrice, '做多 entryZone.high 必须低于 takeProfitPrice')
        } else {
          check(zHigh < formattedSlPrice, '做空 entryZone.high 必须低于 stopLossPrice')
          if (formattedTpPrice != null) check(zLow > formattedTpPrice, '做空 entryZone.low 必须高于 takeProfitPrice')
        }
        const zTarget =
          rawZoneInput.targetAvgPrice != null &&
          Number(rawZoneInput.targetAvgPrice) >= zLow &&
          Number(rawZoneInput.targetAvgPrice) <= zHigh
            ? Number(rawZoneInput.targetAvgPrice)
            : undefined
        // Pre-calculate the exact ladder weighted average price BEFORE sizing from riskUsdt / quoteUsdt / marginUsdt
        // so front_heavy / deep_heavy skews never over-size risk and trigger false RiskGuard rejections.
        sizingRefPrice = previewZoneWeightedAvgPrice({
          side,
          low: zLow,
          high: zHigh,
          slices: rawZoneInput.slices != null ? Number(rawZoneInput.slices) : undefined,
          skew: rawZoneInput.skew != null ? String(rawZoneInput.skew) : undefined,
          targetAvgPrice: zTarget,
          tickSize: quote.tickSize,
        })
        worstRiskRefPrice = sizingRefPrice
      } else if (effectiveExecMode === 'SMART_GTX') {
        const defaultWorst =
          entryOrderSide === 'BUY' ? (quote.askPrice || quote.markPrice) : (quote.bidPrice || quote.markPrice)
        const wRaw = Number(input.worstPrice ?? input.entryPrice ?? defaultWorst)
        check(Number.isFinite(wRaw) && wRaw > 0, 'SMART_GTX 模式缺少有效 worstPrice 或 entryPrice')
        smartWorstPrice = Number(roundToStep(wRaw, quote.tickSize, 'nearest'))
        if (side === 'LONG') {
          check(formattedSlPrice < smartWorstPrice, '做多 worstPrice 必须高于 stopLossPrice')
          if (formattedTpPrice != null) check(smartWorstPrice < formattedTpPrice, '做多 worstPrice 必须低于 takeProfitPrice')
        } else {
          check(smartWorstPrice < formattedSlPrice, '做空 worstPrice 必须低于 stopLossPrice')
          if (formattedTpPrice != null) check(smartWorstPrice > formattedTpPrice, '做空 worstPrice 必须高于 takeProfitPrice')
        }
        sizingRefPrice = smartWorstPrice
        worstRiskRefPrice = smartWorstPrice
      } else {
        const rawEntryPrice =
          entryType === 'LIMIT'
            ? Number(input.entryPrice)
            : entryOrderSide === 'BUY'
              ? (quote.askPrice || quote.markPrice)
              : (quote.bidPrice || quote.markPrice)
        check(Number.isFinite(rawEntryPrice) && rawEntryPrice > 0, '缺少有效委托价格或市场参考价')
        sizingRefPrice = entryType === 'LIMIT' ? Number(roundToStep(rawEntryPrice, quote.tickSize, 'nearest')) : rawEntryPrice
        worstRiskRefPrice = sizingRefPrice
      }

      const formattedEntryPrice = sizingRefPrice

      const computeSizedQty = (refPx: number, riskRefPx: number): string => {
        let q: Decimal
        if (input.quantity != null) {
          q = new Decimal(input.quantity)
        } else if (input.quoteUsdt != null) {
          q = new Decimal(input.quoteUsdt).div(refPx)
        } else if (input.marginUsdt != null) {
          q = new Decimal(input.marginUsdt).mul(desiredLev).div(refPx)
        } else if (input.riskUsdt != null) {
          const rawDist = new Decimal(riskRefPx).minus(formattedSlPrice).abs()
          check(rawDist.gt(0), '入场价与止损价距离为零，无法按风险换算数量')
          const estFeePerUnit = new Decimal(riskRefPx).plus(formattedSlPrice).mul('0.0005')
          q = new Decimal(input.riskUsdt).div(rawDist.plus(estFeePerUnit))
        } else {
          throw Error('请提供 quantity、quoteUsdt、marginUsdt 或 riskUsdt 之一')
        }
        return roundToStep(q.toFixed(), quote.stepSize, 'down')
      }

      let finalQty = computeSizedQty(sizingRefPrice, worstRiskRefPrice)
      check(new Decimal(finalQty).gte(quote.minQty || '0.00001'), `换算后数量 ${finalQty} 小于最小下单量 ${quote.minQty}`)
      const quoteUnit = quote.quoteAsset || inferUmMarginAsset(symbol)

      let zonePolicy: ZoneLadderPolicy | undefined
      if (effectiveExecMode === 'ZONE_LADDER' && rawZoneInput) {
        const buildZoneForQty = (totQ: string) =>
          buildZoneLadderSlices({
            side,
            low: Number(rawZoneInput!.low),
            high: Number(rawZoneInput!.high),
            slices: rawZoneInput!.slices != null ? Number(rawZoneInput!.slices) : undefined,
            skew: rawZoneInput!.skew != null ? String(rawZoneInput!.skew) : undefined,
            targetAvgPrice: rawZoneInput!.targetAvgPrice != null ? Number(rawZoneInput!.targetAvgPrice) : undefined,
            totalQty: totQ,
            tickSize: quote.tickSize,
            stepSize: quote.stepSize,
            minQty: quote.minQty || '0.00001',
            minNotional: quote.minNotional || 5,
          })
        zonePolicy = buildZoneForQty(finalQty)
        // If minNotional slice degradation or step rounding shifted weightedAvgPrice against SL when sizing by riskUsdt,
        // re-solve finalQty once against the actual weightedAvgPrice so plannedLossUsdt never exceeds riskUsdt.
        if (input.quantity == null && Math.abs(zonePolicy.weightedAvgPrice - worstRiskRefPrice) > 1e-8) {
          const resizedQty = computeSizedQty(zonePolicy.weightedAvgPrice, zonePolicy.weightedAvgPrice)
          if (resizedQty !== finalQty && new Decimal(resizedQty).gte(quote.minQty || '0.00001')) {
            finalQty = resizedQty
            zonePolicy = buildZoneForQty(finalQty)
          }
        }
        worstRiskRefPrice = zonePolicy.weightedAvgPrice
      }

      check(
        new Decimal(finalQty).mul(worstRiskRefPrice).gte(quote.minNotional || 5),
        `名义金额不足最小限制 ${quote.minNotional} ${quoteUnit}`,
      )

      let { openEntryOrders, effectiveExistingPositions } = this.collectAccountExposureContext(
        localActivePlans,
        snap,
        symbol,
        quote.markPrice,
      )

      const runRiskValidation = (checkNow: number, ageMs: number, entryRefPx: number) => {
        if (this.risk.isDailyLossTriggered(snap.dailyNetPnlUsdt)) {
          this.emitDailyLossReviewWakeupIfNeeded(port.env, envKey, sessionId, symbol, snap.dailyNetPnlUsdt)
        }
        try {
          const out = this.risk.validateOpenPlan({
            envKey,
            symbol,
            side,
            hedgeMode: snap.hedgeMode,
            entryRefPrice: entryRefPx,
            stopLossPrice: formattedSlPrice,
            takeProfitPrice: formattedTpPrice ?? undefined,
            finalQty,
            leverage: desiredLev,
            quoteAgeMs: ageMs,
            existingPositions: effectiveExistingPositions,
            openEntryOrders,
            dailyNetPnlUsdt: snap.dailyNetPnlUsdt,
            now: checkNow,
          })
          this.assertLiveSingleAssetMarginSufficient(
            snap,
            symbol,
            quote.marginAsset,
            new Decimal(finalQty).mul(entryRefPx).div(Math.max(1, desiredLev)),
          )
          return out
        } catch (e) {
          this.recordDecisionInternal({
            env: port.env,
            accountKey: envKey,
            sessionId,
            symbol,
            decision: 'risk_rejected',
            strategyId,
            strategyVersion,
            strategyHash,
            memoryHash,
            modelId,
            reason: sanitizeMessage(String((e as Error).message || e)),
            marketSnapshot: { markPrice: quote.markPrice, bidPrice: quote.bidPrice, askPrice: quote.askPrice },
          })
          throw e
        }
      }

      let riskMetrics = runRiskValidation(now, quoteAgeMs, worstRiskRefPrice)

      if (needUpdateLeverage) {
        try {
          await port.ensureLeverage(symbol, desiredLev)
        } catch (levErr) {
          this.handleMcpExtraVerification(levErr, port.env, envKey, sessionId, symbol)
          throw levErr
        }
        // P0-7a, 7b, P0-8 & R6-05: Re-verify auth mode, pause state, single-plan uniqueness (catching any late revival during ensureLeverage!),
        // fresh account snapshot, AND fresh quote (<10s) AFTER async leverage RPC!
        const preSubmitCfg = this.risk.config
        check(
          preSubmitCfg.mode === port.env && !preSubmitCfg.paused,
          '硬风控拦截：开仓准备期间已触发紧急暂停或授权模式变更，已中止发送委托',
        )
        const postLevBatchStartedAt = Date.now()
        ;[quote, snap] = await Promise.all([
          port.getMarketQuote(symbol),
          port.getAccountSnapshot(undefined, { urgent: true }),
        ])
        ;({ quote, now, quoteAgeMs } = await this.refreshQuoteIfAgedByBatch(
          port,
          symbol,
          quote,
          postLevBatchStartedAt,
        ))
        localActivePlans = this.listPlans({ env: port.env, accountKey: envKey, activeOnly: true, limit: 200 })
        assertNoConflictingSymbolState(snap, localActivePlans)
        ;({ openEntryOrders, effectiveExistingPositions } = this.collectAccountExposureContext(
          localActivePlans,
          snap,
          symbol,
          quote.markPrice,
        ))
        const postLevRefPx =
          entryType === 'LIMIT'
            ? worstRiskRefPrice
            : entryOrderSide === 'BUY'
              ? (quote.askPrice || quote.markPrice)
              : (quote.bidPrice || quote.markPrice)
        riskMetrics = runRiskValidation(now, quoteAgeMs, postLevRefPx)
      } else {
        const preSubmitCfg = this.risk.config
        check(
          preSubmitCfg.mode === port.env && !preSubmitCfg.paused,
          '硬风控拦截：开仓准备期间已触发紧急暂停或授权模式变更，已中止发送委托',
        )
        localActivePlans = this.listPlans({ env: port.env, accountKey: envKey, activeOnly: true, limit: 200 })
        assertNoConflictingSymbolState(snap, localActivePlans)
      }

      const timeoutSec =
        input.unfilledTimeoutSec != null
          ? Math.max(10, Math.min(86400 * 7, Math.floor(Number(input.unfilledTimeoutSec))))
          : 1800
      const planId = 'plan_' + randomUUID().replaceAll('-', '').slice(0, 16)
      const entryClientId = makeClientId('dshE')

      const defaultShieldOn = effectiveExecMode === 'LIMIT' || effectiveExecMode === 'ZONE_LADDER'
      const toxicityShield = normalizeToxicityShield(input.toxicityShield, defaultShieldOn)
      const initialGtxPx =
        effectiveExecMode === 'SMART_GTX'
          ? computeSmartGtxPrice({ orderSide: entryOrderSide, quote, worstPrice: smartWorstPrice })
          : null
      const childEntries: ChildEntryOrderRef[] | undefined =
        effectiveExecMode === 'ZONE_LADDER' && zonePolicy
          ? zonePolicy.slices.map((sl, idx) => ({
              clientOrderId: idx === 0 ? entryClientId : makeClientId('dshE'),
              price: sl.price,
              origQty: sl.qty,
              status: 'NEW',
            }))
          : undefined

      const displayEntryPrice =
        effectiveExecMode === 'TRIGGER_BAND'
          ? triggerPolicy!.triggerPrice
          : effectiveExecMode === 'ZONE_LADDER'
            ? zonePolicy!.weightedAvgPrice
            : effectiveExecMode === 'SMART_GTX'
              ? initialGtxPx
              : entryType === 'LIMIT'
                ? formattedEntryPrice
                : null

      const execPolicy: PlanExecPolicy = {
        mode: effectiveExecMode,
        ...(cancelIfPolicy ? { cancelIf: cancelIfPolicy } : {}),
        ...(triggerPolicy ? { trigger: triggerPolicy } : {}),
        ...(entryBandPolicy ? { entryBand: entryBandPolicy } : {}),
        ...(zonePolicy ? { zone: zonePolicy } : {}),
        ...(toxicityShield ? { toxicityShield } : {}),
        ...(effectiveExecMode === 'SMART_GTX' && smartWorstPrice
          ? {
              smartEntry: {
                active: true,
                worstPrice: smartWorstPrice,
                chaseWaitSec: Math.max(1, Math.min(60, Math.floor(Number(input.chaseWaitSec ?? 3)))),
                maxChases: Math.max(0, Math.min(30, Math.floor(Number(input.maxChases ?? 5)))),
                chasesDone: 0,
                lastChaseAt: now,
                iocFallback: Boolean(input.iocFallback ?? false),
                postOnlyRetries: 0,
              },
            }
          : {}),
        ...(childEntries ? { childEntries } : {}),
      }

      const microAtDecision = this.microProvider?.(symbol) ?? null
      const tcaTargetRefPx =
        effectiveExecMode === 'TRIGGER_BAND'
          ? triggerPolicy!.triggerPrice
          : effectiveExecMode === 'ZONE_LADDER'
            ? zonePolicy!.slices[0]?.price ?? zonePolicy!.weightedAvgPrice
            : displayEntryPrice
      const tcaWorstPx =
        effectiveExecMode === 'TRIGGER_BAND'
          ? entryBandPolicy!.worstPrice
          : effectiveExecMode === 'SMART_GTX'
            ? smartWorstPrice ?? null
            : displayEntryPrice
      const tcaMetrics = createInitialTcaMetrics({
        execMode: effectiveExecMode,
        now,
        quote,
        micro: microAtDecision,
        targetEntryPrice: tcaTargetRefPx,
        worstAllowedPrice: tcaWorstPx,
        slicesRequested: zonePolicy ? zonePolicy.requestedSlices : 1,
        slicesPlaced: effectiveExecMode === 'TRIGGER_BAND' ? 0 : zonePolicy ? zonePolicy.actualSlices : 1,
      })

      const plan: TradePlanRecord = {
        planId,
        env: port.env,
        accountKey: envKey,
        sessionId,
        managerSessionId: '',
        symbol,
        side,
        leverage: desiredLev,
        hedgeMode: snap.hedgeMode,
        status: effectiveExecMode === 'TRIGGER_BAND' ? 'ARMED' : 'REGISTERED',
        entryType,
        entryPrice: displayEntryPrice,
        targetQty: finalQty,
        filledQty: '0',
        closedQty: '0',
        avgEntryPrice: 0,
        avgExitPrice: 0,
        stopLossPrice: formattedSlPrice,
        takeProfitPrice: formattedTpPrice,
        entryClientId,
        entryOrderId: '',
        entryBaseFilledQty: '0',
        entryBaseOpenQty: '0',
        entryBaseAvgPrice: 0,
        entryOrderExecQty: '0',
        entryOrderAvgPrice: 0,
        entryOrderFeeUsdt: 0,
        slClientId: '',
        slOrderId: '',
        slCoveredQty: '0',
        tpClientId: '',
        tpOrderId: '',
        tpCoveredQty: '0',
        closeClientId: '',
        closeOrderId: '',
        closeFilledQty: '0',
        closeBaseClosedQty: '0',
        closeBaseAvgExitPrice: 0,
        closeFeeUsdt: 0,
        pendingCancelOrders: [],
        reconcileMisses: 0,
        unfilledTimeoutSec: timeoutSec,
        expiresAt: entryType === 'LIMIT' ? now + timeoutSec * 1000 : null,
        wakeOnFill: input.wakeOnFill !== false,
        strategyId,
        strategyVersion,
        strategyHash,
        memoryHash,
        modelId,
        thesis,
        marketSnapshot: {
          markPrice: quote.markPrice,
          bidPrice: quote.bidPrice,
          askPrice: quote.askPrice,
          plannedLossUsdt: riskMetrics.plannedLossUsdt,
          orderNotionalUsdt: riskMetrics.orderNotionalUsdt,
          execMode: effectiveExecMode,
          ...(zonePolicy && zonePolicy.actualSlices !== zonePolicy.requestedSlices
            ? { zoneDegradedNote: `因合约最小名义/步长限制，已自动由 ${zonePolicy.requestedSlices} 档合并为 ${zonePolicy.actualSlices} 档` }
            : {}),
          ...(riskMetrics.advisoryWarning ? { riskAdvisory: riskMetrics.advisoryWarning } : {}),
        },
        realizedPnl: 0,
        feeUsdt: 0,
        mfeUsdt: 0,
        maeUsdt: 0,
        closeReason: '',
        closedDay: '',
        closedAt: null,
        lastError: '',
        lastProtectedAt: 0,
        lastExposureAddAt: now,
        riskDecisionDeadlineAt: 0,
        riskBreachReason: '',
        costVerifyPending: false,
        execPolicy,
        tcaMetrics,
        ...(riskMetrics.advisoryWarning ? { riskAdvisory: riskMetrics.advisoryWarning } : {}),
        createdAt: now,
        updatedAt: now,
      }

      this.savePlan(plan)
      this.risk.recordOpenCommitted(envKey, symbol, side, now)
      this.inSyncLeadOpenPlans.add(plan.planId)
      try {

      if (effectiveExecMode === 'TRIGGER_BAND') {
        // Armed locally with 0 exchange order placed until trigger fires (or cancelIf / timeout disarms)
      } else if (effectiveExecMode === 'ZONE_LADDER' && childEntries && zonePolicy) {
        for (const child of childEntries) {
          this.registerPlanOrder({
            accountKey: envKey,
            clientOrderId: child.clientOrderId,
            planId,
            symbol,
            role: 'ENTRY',
            side: entryOrderSide,
            origQty: child.origQty,
          })
        }
        const tif = ((input.timeInForce as any) || 'GTX') as 'GTC' | 'IOC' | 'FOK' | 'GTX'
        let placedAny = false
        let firstDefiniteErr: ExchangeError | null = null
        for (let i = 0; i < childEntries.length; i++) {
          const child = childEntries[i]
          let submitPx = child.price
          try {
            let order: UmOrder
            try {
              order = await port.placeEntryOrder({
                symbol,
                side: entryOrderSide,
                positionSide: snap.hedgeMode ? side : 'BOTH',
                type: 'LIMIT',
                quantity: child.origQty,
                price: String(submitPx),
                timeInForce: tif,
                clientOrderId: child.clientOrderId,
              })
            } catch (subErr) {
              if (subErr instanceof ExchangeError && subErr.code === '-5022' && tif === 'GTX') {
                // Shallowest ladder slice crossed live BBO; clamp to passive BBO <= slice.price so 0bp Maker still posts!
                const freshQ = await port.getMarketQuote(symbol).catch(() => quote)
                submitPx = computeSmartGtxPrice({ orderSide: entryOrderSide, quote: freshQ, worstPrice: child.price })
                const retryCid = makeClientId('dshE')
                this.updatePlanOrderStatusMonotonic(envKey, child.clientOrderId, 'REJECTED')
                child.clientOrderId = retryCid
                child.price = submitPx
                if (i === 0) {
                  await this.withPlanLock(plan.planId, async () => {
                    const cur = this.getPlan(plan.planId)
                    if (cur) {
                      cur.entryClientId = retryCid
                      this.savePlan(cur)
                    }
                  })
                }
                this.registerPlanOrder({
                  accountKey: envKey,
                  clientOrderId: retryCid,
                  planId,
                  symbol,
                  role: 'ENTRY',
                  side: entryOrderSide,
                  origQty: child.origQty,
                })
                order = await port.placeEntryOrder({
                  symbol,
                  side: entryOrderSide,
                  positionSide: snap.hedgeMode ? side : 'BOTH',
                  type: 'LIMIT',
                  quantity: child.origQty,
                  price: String(submitPx),
                  timeInForce: 'GTX',
                  clientOrderId: retryCid,
                })
              } else {
                throw subErr
              }
            }
            placedAny = true
            child.orderId = order.orderId
            child.status = order.status || 'NEW'
            await this.applyEntryAckOrEvent(plan.planId, order, port, {
              isInitialPlacementAck: true,
              isLeadSyncToolCall: true,
            })
          } catch (e) {
            this.handleMcpExtraVerification(e, port.env, envKey, sessionId, symbol, plan.planId)
            if (e instanceof ExchangeError && e.definite) {
              child.status = 'REJECTED'
              this.updatePlanOrderStatusMonotonic(envKey, child.clientOrderId, 'REJECTED')
              firstDefiniteErr ??= e
            } else {
              await this.withPlanLock(plan.planId, async () => {
                const cur = this.getPlan(plan.planId)
                if (cur && (cur.status === 'REGISTERED' || cur.status === 'ENTRY_WORKING')) {
                  cur.status = 'RECONCILING'
                  cur.lastError = '梯队子单回执不明，正在按客户端单号自动对账 · ' + sanitizeMessage(String(e))
                  this.savePlan(cur)
                }
              })
              await this.reconcileSinglePlan(plan.planId, port).catch(() => {})
            }
          }
        }
        await this.withPlanLock(plan.planId, async () => {
          const cur = this.getPlan(plan.planId)
          if (!cur) return
          if (cur.execPolicy) cur.execPolicy.childEntries = childEntries
          if (!placedAny && firstDefiniteErr && new Decimal(cur.filledQty).lte(0)) {
            cur.status = 'REJECTED'
            cur.lastError = sanitizeMessage(firstDefiniteErr.message)
            cur.closeReason = 'ENTRY_REJECTED'
            cur.closedDay = utc8DayKey()
            cur.closedAt = Date.now()
            this.savePlan(cur)
            this.mirror.appendJsonl('trades.jsonl', cur)
          } else {
            // Adjust targetQty if a subset of slices was definitely rejected while others succeeded
            const activeOrFilledQty = childEntries
              .filter((c) => c.status !== 'REJECTED')
              .reduce((acc, c) => acc.plus(c.origQty), new Decimal(0))
            if (activeOrFilledQty.gt(0) && activeOrFilledQty.lt(cur.targetQty)) {
              cur.targetQty = Decimal.max(new Decimal(cur.filledQty), activeOrFilledQty).toFixed()
            }
            this.savePlan(cur)
          }
        })
        if (!placedAny && firstDefiniteErr) throw firstDefiniteErr
      } else {
        this.registerPlanOrder({
          accountKey: envKey,
          clientOrderId: entryClientId,
          planId,
          symbol,
          role: 'ENTRY',
          side: entryOrderSide,
          origQty: finalQty,
        })
        const tif =
          effectiveExecMode === 'SMART_GTX'
            ? 'GTX'
            : (((input.timeInForce as any) || 'GTC') as 'GTC' | 'IOC' | 'FOK' | 'GTX')
        const orderPx =
          effectiveExecMode === 'SMART_GTX'
            ? String(initialGtxPx)
            : entryType === 'LIMIT'
              ? String(formattedEntryPrice)
              : undefined

        try {
          const order = await port.placeEntryOrder({
            symbol,
            side: entryOrderSide,
            positionSide: snap.hedgeMode ? side : 'BOTH',
            type: entryType,
            quantity: finalQty,
            price: orderPx,
            timeInForce: tif,
            clientOrderId: entryClientId,
          })
          await this.applyEntryAckOrEvent(plan.planId, order, port, {
            isInitialPlacementAck: true,
            isLeadSyncToolCall: true,
          })
        } catch (e) {
          this.handleMcpExtraVerification(e, port.env, envKey, sessionId, symbol, plan.planId)
          if (effectiveExecMode === 'SMART_GTX' && e instanceof ExchangeError && e.code === '-5022') {
            // Spread moved across BBO in flight; keep plan alive in ENTRY_WORKING so smartEntry immediately re-pegs!
            this.updatePlanOrderStatusMonotonic(envKey, entryClientId, 'REJECTED')
            await this.withPlanLock(plan.planId, async () => {
              const cur = this.getPlan(plan.planId)
              if (cur && new Decimal(cur.filledQty).lte(0)) {
                cur.status = 'ENTRY_WORKING'
                cur.entryOrderId = ''
                if (cur.execPolicy?.smartEntry) {
                  cur.execPolicy.smartEntry.lastChaseAt = 0
                  cur.execPolicy.smartEntry.postOnlyRetries = (cur.execPolicy.smartEntry.postOnlyRetries || 0) + 1
                }
                this.savePlan(cur)
              }
            })
          } else if (e instanceof ExchangeError && e.definite) {
            await this.withPlanLock(plan.planId, async () => {
              const cur = this.getPlan(plan.planId)
              if (cur && new Decimal(cur.filledQty).lte(0)) {
                cur.status = 'REJECTED'
                cur.lastError = sanitizeMessage(e.message)
                cur.closeReason = 'ENTRY_REJECTED'
                cur.closedDay = utc8DayKey()
                cur.closedAt = Date.now()
                this.savePlan(cur)
                this.mirror.appendJsonl('trades.jsonl', cur)
              }
            })
            throw e
          } else {
            await this.withPlanLock(plan.planId, async () => {
              const cur = this.getPlan(plan.planId)
              if (cur && cur.status === 'REGISTERED') {
                cur.status = 'RECONCILING'
                cur.lastError = '入场回执不明，正在按客户端单号自动对账 · ' + sanitizeMessage(String(e))
                this.savePlan(cur)
              }
            })
            await this.reconcileSinglePlan(plan.planId, port).catch(() => {})
          }
        }
      }

      } finally {
        this.inSyncLeadOpenPlans.delete(plan.planId)
      }

      const latest = this.getPlan(plan.planId)!
      if (latest.status === 'ENTRY_WORKING' && new Decimal(latest.filledQty).lt(latest.targetQty)) {
        const pendingQty = Decimal.max(0, new Decimal(latest.targetQty).minus(latest.filledQty)).toFixed()
        this.emitOrderHangCancelPush(latest, 'placed', 'ENTRY', pendingQty, latest.entryPrice)
      }
      this.recordDecisionInternal({
        env: port.env,
        accountKey: envKey,
        sessionId,
        symbol,
        decision: 'open',
        strategyId,
        strategyVersion,
        strategyHash,
        memoryHash,
        modelId,
        reason: thesis,
        planId: latest.planId,
        marketSnapshot: latest.marketSnapshot,
      })
      if (!TERMINAL_PLAN_STATES.has(latest.status) && latest.status !== 'EMERGENCY_CLOSING') {
        try {
          this.onPlanLifecycleBootstrap?.(
            { ...latest },
            new Decimal(latest.filledQty || '0').gt(0) ? 'protected' : 'open',
          )
        } catch {}
      }
      return latest
    })
  }

  /**
   * Aligned A2: In-plan scale-in (`action: "add"`).
   * Adds position size into the single active TradePlan for `(symbol, side)`, validates combined SL net risk
   * against `maxRiskPerTradeUsdt` and account exposure caps, optionally tightens SL/TP, updates weighted
   * `avgEntryPrice`, and automatically resizes `STOP_MARKET` / `TAKE_PROFIT_MARKET` to full combined exposure.
   */
  async addPlan(
    input: Dict,
    meta: { sessionId?: string; modelId?: string } = {},
  ): Promise<TradePlanRecord> {
    const cfg = this.risk.config
    check(cfg.mode !== 'manual', '当前处于「手动确认」模式，AI 自主交易未开启')
    const planId = String(input.planId || '').trim()
    const initial = this.getPlan(planId)
    check(initial, '未找到对应交易计划: ' + planId)
    check(cfg.mode === initial.env, '当前交易授权模式与该计划所属环境不一致，禁止跨环境操作存量计划')
    const port = this.resolvePort(initial.env)
    const envKey = port.accountKey()
    check(initial.accountKey === envKey, '交易计划所属账户与当前不一致')

    const rawAddExecMode = String(input.execMode || '').trim().toUpperCase()
    check(
      ['', 'LIMIT', 'MARKET', 'SMART_GTX'].includes(rawAddExecMode),
      'add 加仓 execMode 仅支持 LIMIT / MARKET / SMART_GTX',
    )
    const entryType: 'LIMIT' | 'MARKET' =
      rawAddExecMode === 'SMART_GTX'
        ? 'LIMIT'
        : rawAddExecMode === 'MARKET'
          ? 'MARKET'
          : rawAddExecMode === 'LIMIT'
            ? 'LIMIT'
            : (String(input.entryType || (input.entryPrice != null || input.worstPrice != null ? 'LIMIT' : 'MARKET'))
                .trim()
                .toUpperCase() as 'LIMIT' | 'MARKET')
    check(entryType === 'LIMIT' || entryType === 'MARKET', 'entryType 须为 LIMIT 或 MARKET')
    const cancelIfPolicy = normalizeCancelIfPolicy(input.cancelIf, initial.symbol)
    const thesis = String(input.thesis || input.reason || '计划内顺势加仓').trim()

    return this.risk.mutex.run(envKey, async () => {
      const p0 = this.getPlan(planId)
      check(
        p0 && !TERMINAL_PLAN_STATES.has(p0.status) && p0.status !== 'EMERGENCY_CLOSING',
        '交易计划已结束或处于紧急平仓中，无法执行加仓',
      )
      check(!p0.marketSnapshot.protectionPending, '止损保护待核实，暂不可加仓')
      const curFilled = new Decimal(p0.filledQty || '0')
      const curClosed = new Decimal(p0.closedQty || '0')
      let openExposure = Decimal.max(0, curFilled.minus(curClosed))
      check(openExposure.gt(0), '当前计划尚无已成交持仓，请等待首笔入场成交后再执行计划内加仓')
      check(curFilled.gte(p0.targetQty), '当前计划仍有未完全成交的入场/加仓挂单，请先等待成交或撤单后再加仓')

      let pCurrent = p0

      if (pCurrent.closeClientId) {
        // R5-05 & R6-12: Never swallow queryOrder auth/network errors, AND always settle any disconnected fill delta
        // BEFORE clearing closeClientId so an already-FILLED full close can never be reopened by addPlan!
        let existingClose: UmOrder | null = null
        try {
          existingClose = await port.queryOrder({
            symbol: pCurrent.symbol,
            clientOrderId: pCurrent.closeClientId,
            orderId: pCurrent.closeOrderId || undefined,
            isAlgo: false,
          })
        } catch (qErr) {
          this.handleMcpExtraVerification(qErr, port.env, envKey, pCurrent.sessionId, pCurrent.symbol, planId)
          throw new Error(`无法核实在途减仓挂单状态，已拒绝加仓 (${sanitizeMessage(String(qErr))})`)
        }
        const cSt = String(existingClose?.status || '').toUpperCase()
        check(
          !existingClose || !['NEW', 'PARTIALLY_FILLED'].includes(cSt),
          '当前计划存在在途限价平仓挂单，请先等待成交或调用 cancel_close 撤销后再加仓',
        )
        let needPostSettleResize = false
        let needPostSettleCleanup = false
        await this.withPlanLock(planId, async () => {
          const cur = this.getPlan(planId)
          if (!cur || cur.closeClientId !== pCurrent.closeClientId) return
          if (existingClose) {
            const prevCloseOrd = this.findPlanOrder(
              cur.accountKey,
              cur.symbol,
              cur.closeClientId,
              existingClose.orderId || cur.closeOrderId,
            )
            const prevCloseExec = Decimal.max(
              new Decimal(prevCloseOrd?.execQty || '0'),
              new Decimal(cur.closeFilledQty || '0'),
            )
            const openExp = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
            const previewDelta = Decimal.min(
              openExp,
              Decimal.max(0, new Decimal(existingClose.executedQty || '0').minus(prevCloseExec)),
            )
            const remPreview = Decimal.max(0, openExp.minus(previewDelta))
            let orphanPending = false
            if (previewDelta.gt(0) && remPreview.lte(0)) {
              if (cur.slClientId) {
                const ok = await this.cancelAndTrackProtection(cur, port, {
                  clientOrderId: cur.slClientId,
                  orderId: cur.slOrderId,
                  isAlgo: true,
                })
                cur.slClientId = ''
                cur.slOrderId = ''
                cur.slCoveredQty = '0'
                if (!ok) orphanPending = true
              }
              if (cur.tpClientId) {
                const ok = await this.cancelAndTrackProtection(cur, port, {
                  clientOrderId: cur.tpClientId,
                  orderId: cur.tpOrderId,
                  isAlgo: true,
                })
                cur.tpClientId = ''
                cur.tpOrderId = ''
                cur.tpCoveredQty = '0'
                if (!ok) orphanPending = true
              }
              if (!(await this.drainPendingCancels(cur, port))) orphanPending = true
            }
            const fallbackPx = Number(existingClose.price) > 0 ? Number(existingClose.price) : cur.avgEntryPrice
            const { delta: inc, sliceExitPrice, closedTransitioned } = this.applyReduceOrderLedgerSync(
              cur,
              {
                clientOrderId: cur.closeClientId,
                orderId: existingClose.orderId || cur.closeOrderId,
                role: 'CLOSE',
                origQty: existingClose.origQty,
              },
              existingClose,
              fallbackPx,
              {
                closeReason: 'ACTIVE_CLOSE_RECONCILED',
                deferTerminalClose: orphanPending,
                syncCurrentCloseFields: true,
              },
            )
            if (closedTransitioned) {
              this.mirror.syncClosedTradeRow(cur)
              this.emitClosePush(cur, inc.toFixed(), cur.avgExitPrice, true)
              if (cur.realizedPnl - cur.feeUsdt < 0) this.checkPostCloseDailyLossWakeup(cur)
            } else if (inc.gt(0)) {
              const remNow = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
              if (remNow.lte(0) && orphanPending) {
                cur.status = 'EMERGENCY_CLOSING'
                cur.closeReason = 'ACTIVE_CLOSE_RECONCILED'
                cur.lastError = '断流期间平仓单已全部成交，正在清理遗留保护条件单'
                needPostSettleCleanup = true
              } else if (remNow.gt(0)) {
                this.emitClosePush(cur, inc.toFixed(), sliceExitPrice, false)
                cur.status = 'PROTECTING'
                needPostSettleResize = true
              }
            }
          }
          if (!TERMINAL_PLAN_STATES.has(cur.status)) {
            cur.closeClientId = ''
            cur.closeOrderId = ''
            cur.closeFilledQty = '0'
            cur.closeFeeUsdt = 0
          }
          this.savePlan(cur)
        })
        if (needPostSettleCleanup) {
          await this.retryEmergencyClose(planId, port, false)
        } else if (needPostSettleResize) {
          await this.ensureProtection(planId, port)
        }
        const refreshed = this.getPlan(planId)
        check(
          refreshed && !TERMINAL_PLAN_STATES.has(refreshed.status) && refreshed.status !== 'EMERGENCY_CLOSING',
          '原在途平仓挂单已全部成交结清，已中止本次加仓',
        )
        pCurrent = refreshed
        openExposure = Decimal.max(0, new Decimal(pCurrent.filledQty).minus(pCurrent.closedQty))
        check(openExposure.gt(0), '原在途平仓挂单结算后剩余持仓为 0，已中止本次加仓')
      }

      // R5-15 & S2: Always query LIVE exchange symbol leverage AND verify exact exchange open qty matches plan openExposure!
      check(
        !this.hasForeignPosition(envKey, pCurrent.symbol),
        `硬风控拦截：${pCurrent.symbol} 存在未确认归属的外部/人工持仓，已冻结该合约 AI 加仓`,
      )
      check(
        !pCurrent.riskBreachReason,
        `硬风控拦截：当前计划存在未解除的风控超限告警 (${pCurrent.riskBreachReason})，请先收紧止损或减仓后再评估加仓`,
      )
      const addBatchStartedAt = Date.now()
      let [quote, snap, liveSymbolLeverage] = await Promise.all([
        port.getMarketQuote(pCurrent.symbol),
        port.getAccountSnapshot(undefined, { urgent: true }),
        port.getSymbolLeverage(pCurrent.symbol),
      ])
      const snapPos = snap.positions.find((x) => x.symbol === pCurrent.symbol && x.side === pCurrent.side)
      const initSnapQty = snapPos ? new Decimal(snapPos.qty || '0') : new Decimal(0)
      if (!snapPos || !initSnapQty.eq(openExposure)) {
        await this.reconcileSinglePlan(planId, port).catch(() => {})
        check(
          false,
          `账户 ${pCurrent.symbol} ${pCurrent.side} 实际持仓 (${initSnapQty.toFixed()}) 与计划净敞口 (${openExposure.toFixed()}) 不一致，已自动对账同步保护单并中止本次加仓`,
        )
      }
      if (this.risk.isDailyLossTriggered(snap.dailyNetPnlUsdt)) {
        this.emitDailyLossReviewWakeupIfNeeded(port.env, envKey, pCurrent.sessionId, pCurrent.symbol, snap.dailyNetPnlUsdt)
      }
      const effectiveLeverage =
        Math.max(Number(liveSymbolLeverage || 0), Number(snapPos?.leverage || 0)) || pCurrent.leverage
      let now: number
      let quoteAgeMs: number
      ;({ quote, now, quoteAgeMs } = await this.refreshQuoteIfAgedByBatch(
        port,
        pCurrent.symbol,
        quote,
        addBatchStartedAt,
      ))
      check(quote.markPrice > 0, `无法获取 ${pCurrent.symbol} 有效标记价格`)

      const isSmartGtxAdd = rawAddExecMode === 'SMART_GTX'
      let nextSlPrice = p0.stopLossPrice
      if (input.stopLossPrice != null && input.stopLossPrice !== '') {
        const candSl = Number(roundToStep(Number(input.stopLossPrice), quote.tickSize, 'nearest'))
        check(Number.isFinite(candSl) && candSl > 0, 'stopLossPrice 无效')
        if (p0.side === 'LONG') {
          check(candSl >= p0.stopLossPrice, `加仓时仅允许维持或上移收紧多单止损（当前 ${p0.stopLossPrice}，请求 ${candSl}）`)
        } else {
          check(candSl <= p0.stopLossPrice, `加仓时仅允许维持或下移收紧空单止损（当前 ${p0.stopLossPrice}，请求 ${candSl}）`)
        }
        nextSlPrice = candSl
      }
      let nextTpPrice = p0.takeProfitPrice
      if (input.takeProfitPrice != null && input.takeProfitPrice !== '') {
        const candTp = Number(roundToStep(Number(input.takeProfitPrice), quote.tickSize, 'nearest'))
        check(Number.isFinite(candTp) && candTp > 0, 'takeProfitPrice 无效')
        nextTpPrice = candTp
      }

      let formattedEntryPrice: number | null = null
      let smartAddWorstPrice: number | undefined
      if (isSmartGtxAdd) {
        const defaultWorst =
          p0.side === 'LONG' ? (quote.askPrice || quote.markPrice) : (quote.bidPrice || quote.markPrice)
        const wRaw = Number(input.worstPrice ?? input.entryPrice ?? input.price ?? defaultWorst)
        check(Number.isFinite(wRaw) && wRaw > 0, 'SMART_GTX 加仓必须提供有效的 worstPrice 或 entryPrice')
        smartAddWorstPrice = Number(roundToStep(wRaw, quote.tickSize, 'nearest'))
        if (p0.side === 'LONG') {
          check(nextSlPrice < smartAddWorstPrice, '做多加仓 worstPrice 必须高于 stopLossPrice')
          if (nextTpPrice != null) check(smartAddWorstPrice < nextTpPrice, '做多加仓 worstPrice 必须低于 takeProfitPrice')
        } else {
          check(smartAddWorstPrice < nextSlPrice, '做空加仓 worstPrice 必须低于 stopLossPrice')
          if (nextTpPrice != null) check(smartAddWorstPrice > nextTpPrice, '做空加仓 worstPrice 必须高于 takeProfitPrice')
        }
        formattedEntryPrice = smartAddWorstPrice
      } else if (entryType === 'LIMIT') {
        const ep = Number(input.entryPrice ?? input.price)
        check(Number.isFinite(ep) && ep > 0, 'LIMIT 加仓必须提供有效的 entryPrice')
        formattedEntryPrice = Number(roundToStep(ep, quote.tickSize, 'nearest'))
      }
      const refAddPx =
        entryType === 'LIMIT'
          ? formattedEntryPrice!
          : p0.side === 'LONG'
            ? (quote.askPrice || quote.markPrice)
            : (quote.bidPrice || quote.markPrice)

      let rawQty: Decimal
      if (input.quantity != null && input.quantity !== '') {
        rawQty = new Decimal(String(input.quantity))
      } else if (input.quoteUsdt != null && input.quoteUsdt !== '') {
        rawQty = new Decimal(String(input.quoteUsdt)).div(refAddPx)
      } else if (input.marginUsdt != null && input.marginUsdt !== '') {
        rawQty = new Decimal(String(input.marginUsdt)).mul(effectiveLeverage).div(refAddPx)
      } else if (input.riskUsdt != null && input.riskUsdt !== '') {
        const riskBgt = new Decimal(String(input.riskUsdt))
        check(riskBgt.gt(0), 'riskUsdt 必须大于 0')
        const perUnitRisk = new Decimal(refAddPx).minus(nextSlPrice).abs().plus(new Decimal(refAddPx).mul(0.0012))
        check(perUnitRisk.gt(0), '加仓价与止损价过近，无法按风险反算仓位')
        rawQty = riskBgt.div(perUnitRisk)
      } else {
        throw new Error('加仓必须提供 quantity、quoteUsdt、marginUsdt 或 riskUsdt 之一')
      }
      check(rawQty.gt(0), '计算所得加仓数量必须大于 0')
      const finalAddQty = roundToStep(rawQty.toNumber(), quote.stepSize, 'down')
      const finalAddQtyDec = new Decimal(finalAddQty)
      check(
        finalAddQtyDec.gte(quote.minQty || 0) && finalAddQtyDec.gt(0),
        `折算后加仓数量 ${finalAddQty} 低于最小下单量 ${quote.minQty}`,
      )
      if (quote.minNotional > 0) {
        const notional = finalAddQtyDec.mul(refAddPx)
        const quoteUnit = quote.quoteAsset || inferUmMarginAsset(pCurrent.symbol)
        check(
          notional.gte(quote.minNotional),
          `加仓名义金额 ${notional.toFixed(2)} ${quoteUnit} 低于交易对最小门槛 ${quote.minNotional} ${quoteUnit}`,
        )
      }

      const localActivePlans = this.listPlans({ env: port.env, accountKey: envKey, activeOnly: true, limit: 200 })
      const { openEntryOrders, effectiveExistingPositions } = this.collectAccountExposureContext(
        localActivePlans,
        snap,
        p0.symbol,
        quote.markPrice,
      )

      let riskMetrics = this.risk.validateAddPlan({
        envKey,
        symbol: pCurrent.symbol,
        side: pCurrent.side,
        hedgeMode: pCurrent.hedgeMode,
        currentOpenQty: openExposure.toFixed(),
        currentAvgEntryPrice: pCurrent.avgEntryPrice > 0 ? pCurrent.avgEntryPrice : refAddPx,
        addRefPrice: refAddPx,
        addQty: finalAddQty,
        stopLossPrice: nextSlPrice,
        takeProfitPrice: nextTpPrice ?? undefined,
        markPrice: quote.markPrice,
        leverage: effectiveLeverage,
        quoteAgeMs,
        existingPositions: effectiveExistingPositions,
        openEntryOrders,
        dailyNetPnlUsdt: snap.dailyNetPnlUsdt,
        now,
      })
      this.assertLiveSingleAssetMarginSufficient(
        snap,
        pCurrent.symbol,
        quote.marginAsset,
        finalAddQtyDec.mul(refAddPx).div(Math.max(1, effectiveLeverage)),
      )

      // If SL or TP was tightened/updated alongside add, apply to existing openExposure BEFORE sending add order!
      const didUpdateProtection = nextSlPrice !== pCurrent.stopLossPrice || nextTpPrice !== pCurrent.takeProfitPrice
      if (didUpdateProtection) {
        const exitSide: 'BUY' | 'SELL' = pCurrent.side === 'LONG' ? 'SELL' : 'BUY'
        const posSide = pCurrent.hedgeMode ? pCurrent.side : 'BOTH'
        await this.withPlanLock(planId, async () => {
          const cur = this.getPlan(planId)
          check(
            cur && !TERMINAL_PLAN_STATES.has(cur.status) && cur.status !== 'EMERGENCY_CLOSING',
            '加仓准备期间计划已结束，中止收紧保护与加仓',
          )
          const curOpen = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
          check(curOpen.eq(openExposure) && curOpen.gt(0) && !cur.closeClientId, '加仓准备期间持仓或减仓状态已变更，请重试')
          if (nextSlPrice !== cur.stopLossPrice) {
            const oldSlCid = cur.slClientId
            const oldSlId = cur.slOrderId
            const nextSlCid = makeClientId('dshSL')
            let slOrder: UmOrder
            try {
              slOrder = await port.placeProtectionOrder({
                symbol: cur.symbol,
                side: exitSide,
                positionSide: posSide,
                hedgeMode: cur.hedgeMode,
                type: 'STOP_MARKET',
                triggerPrice: String(nextSlPrice),
                quantity: openExposure.toFixed(),
                clientAlgoId: nextSlCid,
              })
            } catch (slErr) {
              // R6-10: Freeze autonomous trading immediately if protection update returns -32042!
              this.handleMcpExtraVerification(slErr, port.env, envKey, cur.sessionId, cur.symbol, planId)
              throw slErr
            }
            this.assertValidProtectionAck(slOrder, '加仓收紧止损单')
            cur.slClientId = slOrder.clientOrderId || nextSlCid
            cur.slOrderId = slOrder.orderId
            cur.slCoveredQty = openExposure.toFixed()
            cur.stopLossPrice = nextSlPrice
            cur.lastProtectedAt = Date.now()
            this.savePlan(cur)
            this.registerPlanOrder({
              accountKey: envKey,
              clientOrderId: cur.slClientId,
              orderId: cur.slOrderId,
              planId,
              symbol: cur.symbol,
              role: 'SL',
              side: exitSide,
              origQty: openExposure.toFixed(),
            })
            if (oldSlCid && oldSlCid !== cur.slClientId) {
              await this.cancelAndTrackProtection(cur, port, { clientOrderId: oldSlCid, orderId: oldSlId, isAlgo: true })
              this.savePlan(cur)
            }
          }
          if (nextTpPrice !== cur.takeProfitPrice && nextTpPrice != null) {
            const oldTpCid = cur.tpClientId
            const oldTpId = cur.tpOrderId
            const nextTpCid = makeClientId('dshTP')
            let tpOrder: UmOrder
            try {
              tpOrder = await port.placeProtectionOrder({
                symbol: cur.symbol,
                side: exitSide,
                positionSide: posSide,
                hedgeMode: cur.hedgeMode,
                type: 'TAKE_PROFIT_MARKET',
                triggerPrice: String(nextTpPrice),
                quantity: openExposure.toFixed(),
                clientAlgoId: nextTpCid,
              })
            } catch (tpErr) {
              this.handleMcpExtraVerification(tpErr, port.env, envKey, cur.sessionId, cur.symbol, planId)
              throw tpErr
            }
            this.assertValidProtectionAck(tpOrder, '加仓止盈单')
            cur.tpClientId = tpOrder.clientOrderId || nextTpCid
            cur.tpOrderId = tpOrder.orderId
            cur.tpCoveredQty = openExposure.toFixed()
            cur.takeProfitPrice = nextTpPrice
            this.savePlan(cur)
            this.registerPlanOrder({
              accountKey: envKey,
              clientOrderId: cur.tpClientId,
              orderId: cur.tpOrderId,
              planId,
              symbol: cur.symbol,
              role: 'TP',
              side: exitSide,
              origQty: openExposure.toFixed(),
            })
            if (oldTpCid && oldTpCid !== cur.tpClientId) {
              await this.cancelAndTrackProtection(cur, port, { clientOrderId: oldTpCid, orderId: oldTpId, isAlgo: true })
              this.savePlan(cur)
            }
          }
        })
      }

      const preSubmitCfg = this.risk.config
      check(
        preSubmitCfg.mode === port.env && !preSubmitCfg.paused,
        '硬风控拦截：加仓准备期间已触发紧急暂停或授权模式变更，已中止发送加仓委托',
      )

      // R6-11: Re-validate against LIVE risk.config, fresh quote, and fresh account exposure right before submitting add order
      // so any panel risk-cap tightening (e.g. maxRiskPerTradeUsdt lowered while awaiting placeProtectionOrder) takes effect!
      if (didUpdateProtection) {
        const postProtBatchStartedAt = Date.now()
        ;[quote, snap, liveSymbolLeverage] = await Promise.all([
          port.getMarketQuote(pCurrent.symbol),
          port.getAccountSnapshot(undefined, { urgent: true }),
          port.getSymbolLeverage(pCurrent.symbol),
        ])
        ;({ quote, now, quoteAgeMs } = await this.refreshQuoteIfAgedByBatch(
          port,
          pCurrent.symbol,
          quote,
          postProtBatchStartedAt,
        ))
      }
      const latestSnapPos = snap.positions.find((x) => x.symbol === pCurrent.symbol && x.side === pCurrent.side)
      const latestSnapQty = latestSnapPos ? new Decimal(latestSnapPos.qty || '0') : new Decimal(0)
      // R6-07 & S2: After updating protection (or before submitting add), verify actual exchange position is NOT flat AND has NOT partially reduced!
      if (!latestSnapPos || !latestSnapQty.eq(openExposure)) {
        await this.reconcileSinglePlan(planId, port).catch(() => {})
        check(
          false,
          `加仓准备期间账户 ${pCurrent.symbol} ${pCurrent.side} 实际持仓已变为 ${latestSnapQty.toFixed()}（原计划敞口 ${openExposure.toFixed()}），已自动对账同步保护单并中止本次加仓`,
        )
      }
      if (this.risk.isDailyLossTriggered(snap.dailyNetPnlUsdt)) {
        this.emitDailyLossReviewWakeupIfNeeded(port.env, envKey, pCurrent.sessionId, pCurrent.symbol, snap.dailyNetPnlUsdt)
      }
      const latestEffLev =
        Math.max(Number(liveSymbolLeverage || 0), Number(latestSnapPos?.leverage || 0)) || effectiveLeverage
      const postWaitRefAddPx =
        entryType === 'LIMIT'
          ? formattedEntryPrice!
          : pCurrent.side === 'LONG'
            ? (quote.askPrice || quote.markPrice)
            : (quote.bidPrice || quote.markPrice)
      const latestActivePlans = this.listPlans({ env: port.env, accountKey: envKey, activeOnly: true, limit: 200 })
      const { openEntryOrders: latestOpenEntries, effectiveExistingPositions: latestEffPos } =
        this.collectAccountExposureContext(latestActivePlans, snap, pCurrent.symbol, quote.markPrice)
      riskMetrics = this.risk.validateAddPlan({
        envKey,
        symbol: pCurrent.symbol,
        side: pCurrent.side,
        hedgeMode: pCurrent.hedgeMode,
        currentOpenQty: openExposure.toFixed(),
        currentAvgEntryPrice: pCurrent.avgEntryPrice > 0 ? pCurrent.avgEntryPrice : postWaitRefAddPx,
        addRefPrice: postWaitRefAddPx,
        addQty: finalAddQty,
        stopLossPrice: nextSlPrice,
        takeProfitPrice: nextTpPrice ?? undefined,
        markPrice: quote.markPrice,
        leverage: latestEffLev,
        quoteAgeMs,
        existingPositions: latestEffPos,
        openEntryOrders: latestOpenEntries,
        dailyNetPnlUsdt: snap.dailyNetPnlUsdt,
        now,
      })
      this.assertLiveSingleAssetMarginSufficient(
        snap,
        pCurrent.symbol,
        quote.marginAsset,
        finalAddQtyDec.mul(postWaitRefAddPx).div(Math.max(1, latestEffLev)),
      )

      const addClientId = makeClientId('dshADD')
      let prevEntryType = p0.entryType
      let prevEntryPrice = p0.entryPrice
      let prevExpiresAt = p0.expiresAt
      const entryOrderSide: 'BUY' | 'SELL' = p0.side === 'LONG' ? 'BUY' : 'SELL'
      const initialAddGtxPx =
        isSmartGtxAdd && smartAddWorstPrice != null
          ? computeSmartGtxPrice({ orderSide: entryOrderSide, quote, worstPrice: smartAddWorstPrice })
          : null

      await this.withPlanLock(planId, async () => {
        // R5-01: Re-validate inside planLock that closePlan/cancelPlan has NOT closed or mutated exposure while getAccountSnapshot was in flight!
        const cur = this.getPlan(planId)
        check(
          cur && !TERMINAL_PLAN_STATES.has(cur.status) && cur.status !== 'EMERGENCY_CLOSING',
          '加仓准备期间交易计划已结束或进入紧急平仓，已中止发送加仓委托',
        )
        check(!cur.marketSnapshot.protectionPending, '止损保护待核实，暂不可加仓')
        const latestOpen = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
        check(
          latestOpen.gt(0) &&
            latestOpen.eq(openExposure) &&
            new Decimal(cur.filledQty).gte(cur.targetQty) &&
            !cur.closeClientId,
          '加仓准备期间持仓敞口或在途委托已变更，已中止本次加仓',
        )
        prevEntryType = cur.entryType
        prevEntryPrice = cur.entryPrice
        prevExpiresAt = cur.expiresAt
        const timeoutSec =
          input.unfilledTimeoutSec != null
            ? Math.max(10, Math.min(86400 * 7, Math.floor(Number(input.unfilledTimeoutSec))))
            : cur.unfilledTimeoutSec || 1800
        cur.leverage = effectiveLeverage
        cur.entryBaseFilledQty = cur.filledQty
        cur.entryBaseOpenQty = latestOpen.toFixed()
        cur.entryBaseAvgPrice = cur.avgEntryPrice
        cur.entryOrderExecQty = '0'
        cur.entryOrderAvgPrice = 0
        cur.entryOrderFeeUsdt = 0
        cur.entryClientId = addClientId
        cur.entryOrderId = ''
        cur.entryType = entryType
        cur.entryPrice = isSmartGtxAdd ? initialAddGtxPx : entryType === 'LIMIT' ? formattedEntryPrice : null
        cur.targetQty = new Decimal(cur.filledQty).plus(finalAddQty).toFixed()
        cur.unfilledTimeoutSec = timeoutSec
        cur.expiresAt = entryType === 'LIMIT' ? Date.now() + timeoutSec * 1000 : null
        if (cancelIfPolicy) {
          cur.execPolicy ??= { mode: isSmartGtxAdd ? 'SMART_GTX' : entryType }
          cur.execPolicy.cancelIf = cancelIfPolicy
        }
        if (isSmartGtxAdd && smartAddWorstPrice != null) {
          cur.execPolicy ??= { mode: 'SMART_GTX' }
          cur.execPolicy.smartEntry = {
            active: true,
            worstPrice: smartAddWorstPrice,
            chaseWaitSec: Math.max(1, Math.min(60, Math.floor(Number(input.chaseWaitSec ?? 3)))),
            maxChases: Math.max(0, Math.min(30, Math.floor(Number(input.maxChases ?? 5)))),
            chasesDone: 0,
            lastChaseAt: Date.now(),
            iocFallback: Boolean(input.iocFallback ?? false),
            postOnlyRetries: 0,
          }
        } else if (cur.execPolicy?.smartEntry) {
          cur.execPolicy.smartEntry.active = false
        }
        cur.marketSnapshot = {
          ...cur.marketSnapshot,
          markPrice: quote.markPrice,
          bidPrice: quote.bidPrice,
          askPrice: quote.askPrice,
          plannedLossUsdt: riskMetrics.plannedLossUsdt,
          orderNotionalUsdt: Number(
            (Number(cur.marketSnapshot?.orderNotionalUsdt || 0) + riskMetrics.orderNotionalUsdt).toFixed(4),
          ),
          ...(riskMetrics.advisoryWarning ? { riskAdvisory: riskMetrics.advisoryWarning } : {}),
        }
        this.savePlan(cur)
        this.registerPlanOrder({
          accountKey: envKey,
          clientOrderId: addClientId,
          planId,
          symbol: cur.symbol,
          role: 'ADD',
          side: entryOrderSide,
          origQty: finalAddQty,
        })
      })

      this.risk.recordOpenCommitted(envKey, p0.symbol, p0.side, Date.now())

      const submitAddPx =
        isSmartGtxAdd && initialAddGtxPx != null
          ? String(initialAddGtxPx)
          : entryType === 'LIMIT'
            ? String(formattedEntryPrice)
            : undefined
      const submitAddTif = isSmartGtxAdd
        ? 'GTX'
        : (((input.timeInForce as any) || 'GTC') as 'GTC' | 'IOC' | 'FOK' | 'GTX')

      this.inSyncLeadOpenPlans.add(planId)
      try {
        const order = await port.placeEntryOrder({
          symbol: p0.symbol,
          side: entryOrderSide,
          positionSide: p0.hedgeMode ? p0.side : 'BOTH',
          type: entryType,
          quantity: finalAddQty,
          price: submitAddPx,
          timeInForce: submitAddTif,
          clientOrderId: addClientId,
        })
        await this.applyEntryAckOrEvent(planId, order, port, {
          allowReviveFromTerminal: true,
          isInitialPlacementAck: true,
          isLeadSyncToolCall: true,
        })
      } catch (e) {
        this.handleMcpExtraVerification(e, port.env, envKey, p0.sessionId, p0.symbol, planId)
        if (isSmartGtxAdd && e instanceof ExchangeError && e.code === '-5022') {
          // Post-Only crossed moving spread on initial add; keep smartEntry active to re-peg on next tick while existing position remains PROTECTED!
          this.updatePlanOrderStatusMonotonic(envKey, addClientId, 'REJECTED')
          await this.withPlanLock(planId, async () => {
            const cur = this.getPlan(planId)
            if (cur && cur.entryClientId === addClientId && !TERMINAL_PLAN_STATES.has(cur.status)) {
              cur.entryOrderId = ''
              if (cur.execPolicy?.smartEntry) {
                cur.execPolicy.smartEntry.lastChaseAt = 0
                cur.execPolicy.smartEntry.postOnlyRetries = (cur.execPolicy.smartEntry.postOnlyRetries || 0) + 1
              }
              this.savePlan(cur)
            }
          })
        } else if (e instanceof ExchangeError && e.definite) {
          this.updatePlanOrderStatusMonotonic(envKey, addClientId, 'REJECTED')
          await this.withPlanLock(planId, async () => {
            const cur = this.getPlan(planId)
            if (cur && cur.entryClientId === addClientId) {
              cur.targetQty = cur.filledQty
              cur.entryType = prevEntryType
              cur.entryPrice = prevEntryPrice
              cur.expiresAt = prevExpiresAt
              if (cur.execPolicy?.smartEntry) cur.execPolicy.smartEntry.active = false
              if (!cur.marketSnapshot.protectionPending && cur.status !== 'EMERGENCY_CLOSING') {
                cur.status = 'PROTECTED'
                cur.lastError = '加仓委托被拒（原仓位保护继续有效）· ' + sanitizeMessage(e.message)
              }
              this.savePlan(cur)
            }
          })
          throw e
        } else {
          await this.withPlanLock(planId, async () => {
            const cur = this.getPlan(planId)
            if (cur && !TERMINAL_PLAN_STATES.has(cur.status) && cur.status !== 'EMERGENCY_CLOSING') {
              cur.status = 'RECONCILING'
              cur.reconcileMisses = 0
              cur.lastError = '加仓回执不明，正在按客户端单号自动对账 · ' + sanitizeMessage(String(e))
              this.savePlan(cur)
            }
          })
          await this.reconcileSinglePlan(planId, port).catch(() => {})
        }
      } finally {
        this.inSyncLeadOpenPlans.delete(planId)
      }

      const latest = this.getPlan(planId)!
      if (
        entryType === 'LIMIT' &&
        !TERMINAL_PLAN_STATES.has(latest.status) &&
        new Decimal(latest.filledQty).lt(latest.targetQty)
      ) {
        const pendingAdd = Decimal.max(0, new Decimal(latest.targetQty).minus(latest.filledQty)).toFixed()
        this.emitOrderHangCancelPush(latest, 'placed', 'ADD', pendingAdd, latest.entryPrice)
      }
      this.recordDecisionInternal({
        env: port.env,
        accountKey: envKey,
        sessionId: String(input.sessionId ?? meta.sessionId ?? latest.sessionId ?? ''),
        symbol: latest.symbol,
        decision: 'add',
        strategyId: latest.strategyId,
        strategyVersion: latest.strategyVersion,
        strategyHash: latest.strategyHash,
        memoryHash: this.mirror.computeMemoryHash(),
        modelId: meta.modelId || String(input.modelId || latest.modelId || 'unknown'),
        reason: thesis,
        planId: latest.planId,
        marketSnapshot: latest.marketSnapshot,
      })
      if (!TERMINAL_PLAN_STATES.has(latest.status) && latest.status !== 'EMERGENCY_CLOSING') {
        try {
          this.onPlanLifecycleBootstrap?.(
            { ...latest },
            new Decimal(latest.filledQty || '0').gt(0) ? 'protected' : 'open',
          )
        } catch {}
      }
      return latest
    })
  }

  /**
   * Verified order cancellation helper:
   * - Calls cancelOrder; on definite -2011 ("Unknown order"), queries order to confirm it is no longer open;
   * - Returns `{ ok, order, error }` where `ok === true` ONLY when exchange confirms the order does not exist or is not NEW/PARTIALLY_FILLED.
   */
  private async cancelOrderVerified(
    port: UmExecutionPort,
    req: { symbol: string; clientOrderId?: string; orderId?: string; isAlgo?: boolean },
    mcpCtx?: { env: 'paper' | 'live'; accountKey: string; sessionId: string; symbol: string; planId?: string },
  ): Promise<{ ok: boolean; order: UmOrder | null; error?: string }> {
    if (!req.clientOrderId && !req.orderId) return { ok: true, order: null }
    try {
      const ord = await port.cancelOrder(req)
      const st = String(ord?.status || '').toUpperCase()
      if (['NEW', 'PARTIALLY_FILLED'].includes(st)) {
        return { ok: false, order: ord, error: `撤单后状态仍为 ${st}` }
      }
      return { ok: true, order: ord }
    } catch (err) {
      if (mcpCtx) {
        this.handleMcpExtraVerification(err, mcpCtx.env, mcpCtx.accountKey, mcpCtx.sessionId, mcpCtx.symbol, mcpCtx.planId)
      }
      // R5-06: If cancelOrder failed with a permission/auth/verification error (-2015 / -32042),
      // still inspect queryOrder for any partial fill, while NEVER returning ok=true unless queryOrder confirms non-open status!
      try {
        const queried = await port.queryOrder(req)
        if (!queried) {
          if (isUnknownOrderError(err)) return { ok: true, order: null }
          return { ok: false, order: null, error: sanitizeMessage(String(err)) }
        }
        const st = String(queried.status || '').toUpperCase()
        if (!['NEW', 'PARTIALLY_FILLED'].includes(st)) {
          return { ok: true, order: queried }
        }
        return { ok: false, order: queried, error: `订单仍处于 ${st}` }
      } catch (qErr) {
        if (mcpCtx) {
          this.handleMcpExtraVerification(qErr, mcpCtx.env, mcpCtx.accountKey, mcpCtx.sessionId, mcpCtx.symbol, mcpCtx.planId)
        }
        return { ok: false, order: null, error: sanitizeMessage(String(err || qErr)) }
      }
    }
  }

  private emitCriticalNotice(p: TradePlanRecord, message: string, event = 'PLAN_PROTECTION_REATTACHED') {
    if (!message) return
    this.onAlert?.(message)
    this.emitRiskAlertPush(p.env, p.symbol, `${event}:${p.planId}`, message)
    if (TERMINAL_PLAN_STATES.has(p.status)) {
      this.emittedTerminalWakePlans.add(p.planId)
    }
    this.onWakeNotice?.({
      env: p.env,
      accountKey: p.accountKey,
      sessionId: p.sessionId,
      priority: 'CRITICAL',
      summary: message,
      detail: {
        event,
        planId: p.planId,
        symbol: p.symbol,
        side: p.side,
        status: p.status,
        filledQty: p.filledQty,
        closedQty: p.closedQty,
        stopLossPrice: p.stopLossPrice,
        slCoveredQty: p.slCoveredQty,
        tpCoveredQty: p.tpCoveredQty,
        strategyId: p.strategyId,
        strategyVersion: p.strategyVersion,
      },
    })
  }

  private armRiskWatchdogInMemory(
    p: TradePlanRecord,
    breachReason: string,
    now = Date.now(),
  ): { armed: boolean; timeoutSec: number } {
    const timeoutSec = this.risk.config.aiDecisionTimeoutSec
    p.riskBreachReason = breachReason
    if (timeoutSec > 0) {
      if (!(p.riskDecisionDeadlineAt > 0)) {
        p.riskDecisionDeadlineAt = now + timeoutSec * 1000
      }
      return { armed: true, timeoutSec }
    }
    p.riskDecisionDeadlineAt = 0
    return { armed: false, timeoutSec: 0 }
  }

  private clearRiskWatchdogInMemory(p: TradePlanRecord) {
    p.riskDecisionDeadlineAt = 0
    p.riskBreachReason = ''
  }

  disarmAutoTrimDeadlinesOnAlertOnlyMode(): void {
    try {
      this.store.db
        .prepare(
          `UPDATE quant_plans SET risk_decision_deadline_at = 0, updated_at = ?
           WHERE risk_decision_deadline_at > 0 AND status NOT IN ('CLOSED','CANCELED','REJECTED')`,
        )
        .run(Date.now())
    } catch {}
  }

  private finalizeClosedPlanInMemory(
    p: TradePlanRecord,
    closedDelta: Decimal,
    exitPrice: number,
    reason: string,
    feeAdd = 0,
    explicitPnl?: number,
    deferTerminalClose = false,
  ): boolean {
    const prevClosed = Decimal.max(0, new Decimal(p.closedQty || '0'))
    const prevClosedQuote =
      p.closedQuote != null && Number(p.closedQuote) > 0
        ? new Decimal(p.closedQuote)
        : prevClosed.mul(p.avgExitPrice || 0)
    const nextClosed = prevClosed.plus(closedDelta)
    let nextClosedQuote = prevClosedQuote
    if (exitPrice > 0 && closedDelta.gt(0)) {
      nextClosedQuote = prevClosedQuote.plus(closedDelta.mul(exitPrice))
      p.avgExitPrice = nextClosed.gt(0) ? Number(nextClosedQuote.div(nextClosed).toFixed(6)) : exitPrice
    }
    p.closedQty = nextClosed.toFixed()
    p.closedQuote = nextClosedQuote.toFixed(8)
    if (explicitPnl != null && Number.isFinite(explicitPnl)) {
      p.realizedPnl = Number((p.realizedPnl + explicitPnl).toFixed(6))
      p.mfeUsdt = Math.max(p.mfeUsdt, explicitPnl, p.realizedPnl)
      p.maeUsdt = Math.min(p.maeUsdt, explicitPnl, p.realizedPnl)
    } else if (p.avgEntryPrice > 0 && exitPrice > 0 && closedDelta.gt(0)) {
      const diff =
        p.side === 'LONG' ? new Decimal(exitPrice).minus(p.avgEntryPrice) : new Decimal(p.avgEntryPrice).minus(exitPrice)
      const segPnl = Number(diff.mul(closedDelta).toFixed(6))
      p.realizedPnl = Number((p.realizedPnl + segPnl).toFixed(6))
      p.mfeUsdt = Math.max(p.mfeUsdt, segPnl, p.realizedPnl)
      p.maeUsdt = Math.min(p.maeUsdt, segPnl, p.realizedPnl)
    }
    p.feeUsdt = Number((p.feeUsdt + feeAdd).toFixed(6))
    if (!deferTerminalClose && nextClosed.gte(p.filledQty) && new Decimal(p.filledQty).gt(0)) {
      const now = Date.now()
      p.status = 'CLOSED'
      p.closeReason = reason
      p.closedDay = utc8DayKey(now)
      p.closedAt = now
      this.clearRiskWatchdogInMemory(p)
      return true
    }
    return false
  }

  private rowToHandoff(r: any): PendingHandoffRow {
    return {
      handoffId: String(r.handoff_id),
      env: r.env === 'live' ? 'live' : 'paper',
      accountKey: String(r.account_key),
      symbol: String(r.symbol),
      sourcePlanId: String(r.source_plan_id),
      clientOrderId: String(r.client_order_id),
      side: r.side === 'SHORT' ? 'SHORT' : 'LONG',
      deltaQty: String(r.delta_qty),
      sliceAvgPrice: Number(r.slice_avg_price || 0),
      feeUsdt: Number(r.fee_usdt || 0),
      state: (['PENDING', 'APPLIED', 'CANCELED'].includes(String(r.state)) ? r.state : 'PENDING') as PendingHandoffRow['state'],
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }
  }

  /**
   * Drains all `PENDING` cross-plan handoff journal entries for `port.env` / `port.accountKey()`.
   * Guarantees:
   * - No SQLite write transaction is ever held across network `await`s;
   * - Pre-settles any missed in-flight `closeClientId` / `entryClientId` fills on the active plan (`03, 04`);
   * - Fetches live whole-account position snapshot (`getAccountSnapshot(undefined, { includeDailyPnl: false, urgent:true })`)
   *   to anchor actual net direction, quantity, and post-zero-crossing `entryPrice` (`S4`);
   * - Commits target/revived plan updates AND `handoff.state = 'APPLIED'` in ONE atomic synchronous SQLite transaction
   *   so crash recovery can NEVER double-credit `0.020 -> 0.030` (Audit Gap #2 & `22, 23`);
   * - Never panic-sells behind AI's back at T=0: attaches full real-position `STOP_MARKET` and arms the configurable
   *   `aiDecisionTimeoutSec` (default 60s) AI risk decision watchdog + `CRITICAL` wakeup!
   */
  private async drainPendingHandoffs(port: UmExecutionPort, filterSymbol?: string): Promise<number> {
    const accKey = port.accountKey()
    const symFilter = filterSymbol ? filterSymbol.trim().toUpperCase() : ''
    const rows = this.store.db
      .prepare(
        `SELECT * FROM quant_plan_handoffs
         WHERE env=? AND account_key=? AND state='PENDING' AND (?='' OR symbol=?)
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(port.env, accKey, symFilter, symFilter)
      .map((r) => this.rowToHandoff(r))

    if (!rows.length) return 0
    const heldSet = this.heldHandoffLockCtx.getStore()
    let processed = 0
    for (const h of rows) {
      const key = `${h.accountKey}:${h.symbol.trim().toUpperCase()}`
      if (heldSet?.has(key)) continue
      const didApply = await this.withHandoffLock(h.accountKey, h.symbol, () => this.processSinglePendingHandoff(h.handoffId, port))
      if (didApply) processed++
    }
    return processed
  }

  private async processSinglePendingHandoff(handoffId: string, port: UmExecutionPort): Promise<boolean> {
    const rawH = this.store.db.prepare(`SELECT * FROM quant_plan_handoffs WHERE handoff_id=?`).get(handoffId)
    if (!rawH) return false
    const h = this.rowToHandoff(rawH)
    if (h.state !== 'PENDING') return false

    // Step 1: Pre-settle any missed WS fills on an active plan's working closeClientId (`03`) or entryClientId (`04`)!
    const preActiveList = this.listPlans({ env: h.env, accountKey: h.accountKey, symbol: h.symbol, activeOnly: true })
    const preTarget = preActiveList.find((ap) => ap.planId !== h.sourcePlanId && (!ap.hedgeMode || ap.side === h.side))
    if (preTarget) {
      if (preTarget.closeClientId) {
        const qClose = await port
          .queryOrder({
            symbol: preTarget.symbol,
            clientOrderId: preTarget.closeClientId,
            orderId: preTarget.closeOrderId || undefined,
            isAlgo: false,
          })
          .catch(() => null)
        if (qClose && new Decimal(qClose.executedQty || '0').gt(preTarget.closeFilledQty || '0')) {
          const cSt = String(qClose.status || '').toUpperCase()
          await this.handleOrderEvent({
            env: preTarget.env,
            accountKey: preTarget.accountKey,
            symbol: preTarget.symbol,
            orderId: qClose.orderId,
            clientOrderId: qClose.clientOrderId,
            isAlgo: false,
            side: qClose.side,
            positionSide: qClose.positionSide,
            orderType: qClose.type,
            status: (cSt === 'FILLED' ? 'FILLED' : 'PARTIALLY_FILLED') as UmOrderEvent['status'],
            origQty: qClose.origQty,
            executedQty: qClose.executedQty,
            avgPrice: qClose.avgPrice,
            price: qClose.price,
            stopPrice: '0',
            reduceOnly: true,
            realizedPnl: qClose.realizedPnl ?? '0',
            feeUsdt: qClose.feeUsdt ?? '0',
            eventTime: qClose.updateTime,
            ...(qClose.cumQuote ? { cumQuote: qClose.cumQuote } : {}),
            posMfeUsdt: qClose.posMfeUsdt,
            posMaeUsdt: qClose.posMaeUsdt,
          })
        }
      }
      const refreshedTarget = this.getPlan(preTarget.planId)
      if (
        refreshedTarget &&
        !TERMINAL_PLAN_STATES.has(refreshedTarget.status) &&
        new Decimal(refreshedTarget.filledQty).lt(refreshedTarget.targetQty)
      ) {
        const preEntryTargets = new Map<string, string | undefined>()
        if (refreshedTarget.entryClientId) {
          preEntryTargets.set(refreshedTarget.entryClientId, refreshedTarget.entryOrderId || undefined)
        }
        for (const c of refreshedTarget.execPolicy?.childEntries ?? []) {
          if (
            c.clientOrderId &&
            !['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED', 'NOT_FOUND'].includes(String(c.status || '').toUpperCase())
          ) {
            preEntryTargets.set(c.clientOrderId, c.orderId || undefined)
          }
        }
        for (const [cid, oid] of preEntryTargets.entries()) {
          const qEntry = await port
            .queryOrder({
              symbol: refreshedTarget.symbol,
              clientOrderId: cid,
              orderId: oid,
              isAlgo: false,
            })
            .catch(() => null)
          if (qEntry && new Decimal(qEntry.executedQty || '0').gt(0)) {
            await this.applyEntryAckOrEvent(refreshedTarget.planId, qEntry, port)
          }
        }
      }
    }

    // Step 2: Fetch whole-account snapshot & live quote BEFORE mutating target/revived plan in SQLite!
    const oldPre = this.getPlan(h.sourcePlanId)
    const fallbackPx = h.sliceAvgPrice || oldPre?.avgEntryPrice || preTarget?.avgEntryPrice || 0
    const { otherExposureUsdt, liveMarkPrice, freshDataOk, snap: wholeSnap } = await this.computeOtherSymbolExposureUsdt(
      port,
      h.accountKey,
      h.symbol,
      h.side,
      fallbackPx,
    )

    const curActiveList = this.listPlans({ env: h.env, accountKey: h.accountKey, symbol: h.symbol, activeOnly: true })
    const targetAct = curActiveList.find((ap) => ap.planId !== h.sourcePlanId && (!ap.hedgeMode || ap.side === h.side)) ?? null
    const lateDelta = Decimal.max(0, new Decimal(h.deltaQty))

    // Case H1: No active conflicting plan exists (e.g. `03` where active SHORT close order had already filled flat, or crash recovery)!
    if (!targetAct) {
      let needProtectOld = false
      let critMsg = ''
      let applied = false
      await this.withPlanLock(h.sourcePlanId, async () => {
        const curH = this.store.db.prepare(`SELECT state FROM quant_plan_handoffs WHERE handoff_id=?`).get(handoffId) as
          | { state?: string }
          | undefined
        if (curH?.state !== 'PENDING') return
        const oldP = this.getPlan(h.sourcePlanId)
        if (!oldP) {
          this.store.db
            .prepare(`UPDATE quant_plan_handoffs SET state='APPLIED', updated_at=? WHERE handoff_id=?`)
            .run(Date.now(), handoffId)
          return
        }

        const actualPos = wholeSnap?.positions.find(
          (x) => x.symbol === h.symbol && x.side === oldP.side && new Decimal(x.qty || '0').gt(0),
        )
        const anyPosOnSym = !oldP.hedgeMode
          ? wholeSnap?.positions.find((x) => x.symbol === h.symbol && new Decimal(x.qty || '0').gt(0))
          : actualPos

        this.store.db.exec('BEGIN')
        try {
          // R8 P0-3: NEVER discard a newly arrived late fill (`lateDelta > 0`) on a single empty `wholeSnap` (`!anyPosOnSym`)!
          // Revive & attach STOP_MARKET first; if position was truly closed externally, regular `reconcileSinglePlan`
          // requires the 15s propagation grace + >= 2 independent empty snapshots before settling flat!
          if (!actualPos && lateDelta.lte(0)) {
            oldP.closedQty = oldP.filledQty
            if (h.feeUsdt > 0) oldP.feeUsdt = Number((oldP.feeUsdt + h.feeUsdt).toFixed(6))
            this.savePlan(oldP)
            this.store.db
              .prepare(`UPDATE quant_plan_handoffs SET state='APPLIED', updated_at=? WHERE handoff_id=?`)
              .run(Date.now(), handoffId)
            this.store.db.exec('COMMIT')
            applied = true
            return
          }

          const targetOpen = actualPos ? new Decimal(actualPos.qty) : lateDelta
          const fillPx =
            actualPos && actualPos.entryPrice > 0
              ? actualPos.entryPrice
              : h.sliceAvgPrice > 0
                ? h.sliceAvgPrice
                : oldP.avgEntryPrice || liveMarkPrice
          oldP.closedQty = Decimal.max(0, new Decimal(oldP.filledQty).minus(targetOpen)).toFixed()
          oldP.targetQty = Decimal.max(new Decimal(oldP.targetQty || '0'), new Decimal(oldP.filledQty)).toFixed()
          if (fillPx > 0) oldP.avgEntryPrice = fillPx
          oldP.costVerifyPending = !actualPos
          if (h.feeUsdt > 0) oldP.feeUsdt = Number((oldP.feeUsdt + h.feeUsdt).toFixed(6))
          oldP.slClientId = ''
          oldP.slOrderId = ''
          oldP.slCoveredQty = '0'
          oldP.tpClientId = ''
          oldP.tpOrderId = ''
          oldP.tpCoveredQty = '0'
          oldP.closeClientId = ''
          oldP.closeOrderId = ''
          oldP.closeFilledQty = '0'
          oldP.closedAt = null
          oldP.closedDay = ''
          oldP.closeReason = ''
          oldP.reconcileMisses = 0
          oldP.lastExposureAddAt = Date.now()
          this.emptySnapCounts.delete(oldP.planId)

          const refMark = liveMarkPrice > 0 ? liveMarkPrice : fillPx
          const riskCheck = this.risk.exceedsMergedHardRisk({
            symbol: oldP.symbol,
            side: oldP.side,
            mergedOpenQty: targetOpen.toFixed(),
            mergedAvgEntryPrice: oldP.avgEntryPrice,
            stopLossPrice: oldP.stopLossPrice,
            markPrice: refMark,
            otherSymbolExposureUsdt: otherExposureUsdt,
          })
          if (riskCheck.exceeded) {
            const { timeoutSec } = this.armRiskWatchdogInMemory(oldP, riskCheck.reason)
            critMsg = `[迟到成交复活超限待 AI 决断] ${oldP.symbol} 原计划 (${oldP.planId}) 迟到成交复活持仓 ${targetOpen.toFixed()} ${oldP.side} @ ${oldP.avgEntryPrice}，触发${riskCheck.reason}。已先挂齐全量止损 ${oldP.stopLossPrice}，请 AI 在 ${timeoutSec}s 内决定收紧止损或减/平仓`
          } else {
            if (freshDataOk) this.clearRiskWatchdogInMemory(oldP)
            critMsg = `[迟到成交保护复活] ${oldP.symbol} 原计划 (${oldP.planId}) 收到迟到成交并核实账户净持仓 ${targetOpen.toFixed()} ${oldP.side}，已自动复活并挂设止损 ${oldP.stopLossPrice}`
          }
          oldP.status = 'PROTECTING'
          oldP.lastError = critMsg
          this.savePlan(oldP)
          this.store.db
            .prepare(`UPDATE quant_plan_handoffs SET state='APPLIED', updated_at=? WHERE handoff_id=?`)
            .run(Date.now(), handoffId)
          this.store.db.exec('COMMIT')
          applied = true
          needProtectOld = true
        } catch (e) {
          this.store.db.exec('ROLLBACK')
          throw e
        }
      })
      if (needProtectOld) {
        await this.ensureProtection(h.sourcePlanId, port, { criticalAlert: critMsg })
      }
      return applied
    }

    // Case H2: Same-side active plan exists -> atomic merge + full STOP_MARKET protection + 60s AI watchdog if over redline!
    if (targetAct.side === h.side) {
      let needProtectAct = false
      let needEmergencyAct = false
      let critMsg = ''
      let applied = false
      let fallbackToSolo = false

      await this.withPlanLock(targetAct.planId, async () => {
        const curH = this.store.db.prepare(`SELECT state FROM quant_plan_handoffs WHERE handoff_id=?`).get(handoffId) as
          | { state?: string }
          | undefined
        if (curH?.state !== 'PENDING') return
        const act = this.getPlan(targetAct.planId)
        if (!act || TERMINAL_PLAN_STATES.has(act.status)) {
          fallbackToSolo = true
          return
        }

        let curOpen = Decimal.max(0, new Decimal(act.filledQty).minus(act.closedQty))
        let nextOpen = curOpen.plus(lateDelta)
        const fillPx = h.sliceAvgPrice > 0 ? h.sliceAvgPrice : act.avgEntryPrice || liveMarkPrice
        const refMarkPre = liveMarkPrice > 0 ? liveMarkPrice : Number(act.marketSnapshot?.markPrice || fillPx || act.avgEntryPrice)

        // R8-Item4: If passive merge breaches risk limits while an unfilled LIMIT entry/add leg is working (`filledQty < targetQty`),
        // IMMEDIATELY cancel the unfilled working leg at T=0s (without selling 1 satoshi of held position!) so it cannot keep filling during the 60s thinking window!
        if (act.status !== 'EMERGENCY_CLOSING' && new Decimal(act.filledQty).lt(act.targetQty)) {
          const previewAvg =
            fillPx > 0 && nextOpen.gt(0)
              ? Number(
                  curOpen
                    .mul(act.avgEntryPrice > 0 ? act.avgEntryPrice : fillPx)
                    .plus(lateDelta.mul(fillPx))
                    .div(nextOpen)
                    .toFixed(8),
                )
              : act.avgEntryPrice
          const prePend = Decimal.max(0, new Decimal(act.targetQty).minus(act.filledQty))
          const preCheck = this.risk.exceedsMergedHardRisk({
            symbol: act.symbol,
            side: act.side,
            mergedOpenQty: nextOpen.toFixed(),
            mergedAvgEntryPrice: previewAvg,
            pendingQty: prePend.toFixed(),
            pendingEntryPrice: act.entryPrice ?? undefined,
            stopLossPrice: act.stopLossPrice,
            markPrice: refMarkPre,
            otherSymbolExposureUsdt: otherExposureUsdt,
          })
          if (preCheck.exceeded) {
            await this.cancelAllWorkingEntriesSoftInLock(act, port, { enqueueOnFail: true })
            curOpen = Decimal.max(0, new Decimal(act.filledQty).minus(act.closedQty))
            nextOpen = curOpen.plus(lateDelta)
          }
        }

        this.store.db.exec('BEGIN')
        try {
          if (fillPx > 0 && nextOpen.gt(0)) {
            const comb = curOpen.mul(act.avgEntryPrice > 0 ? act.avgEntryPrice : fillPx).plus(lateDelta.mul(fillPx))
            act.avgEntryPrice = Number(comb.div(nextOpen).toFixed(8))
          }
          act.filledQty = new Decimal(act.filledQty).plus(lateDelta).toFixed()
          act.targetQty = new Decimal(act.targetQty).plus(lateDelta).toFixed()
          if (h.feeUsdt > 0) act.feeUsdt = Number((act.feeUsdt + h.feeUsdt).toFixed(6))
          act.lastExposureAddAt = Date.now()
          this.emptySnapCounts.delete(act.planId)

          const srcP = this.getPlan(h.sourcePlanId)
          if (srcP && TERMINAL_PLAN_STATES.has(srcP.status)) {
            srcP.closeReason = `LATE_FILL_MERGED_TO_${act.planId}`
            srcP.lastError = `迟到成交 ${lateDelta.toFixed()} 已自动归并至当前活跃计划 ${act.planId}`
            this.savePlan(srcP)
          }

          // Monotonic state lattice (`14`): NEVER downgrade EMERGENCY_CLOSING back to PROTECTING!
          if (act.status === 'EMERGENCY_CLOSING') {
            act.lastError = act.lastError.split(' | ')[0] + ` | 紧急平仓期间并入迟到成交 ${lateDelta.toFixed()}，继续清零`
            this.savePlan(act)
            this.store.db
              .prepare(`UPDATE quant_plan_handoffs SET state='APPLIED', updated_at=? WHERE handoff_id=?`)
              .run(Date.now(), handoffId)
            this.store.db.exec('COMMIT')
            applied = true
            needEmergencyAct = true
            return
          }

          const refMark = liveMarkPrice > 0 ? liveMarkPrice : Number(act.marketSnapshot?.markPrice || fillPx || act.avgEntryPrice)
          const pendQty = Decimal.max(0, new Decimal(act.targetQty).minus(act.filledQty))
          const riskCheck = this.risk.exceedsMergedHardRisk({
            symbol: act.symbol,
            side: act.side,
            mergedOpenQty: nextOpen.toFixed(),
            mergedAvgEntryPrice: act.avgEntryPrice,
            pendingQty: pendQty.toFixed(),
            pendingEntryPrice: act.entryPrice ?? undefined,
            stopLossPrice: act.stopLossPrice,
            markPrice: refMark,
            otherSymbolExposureUsdt: otherExposureUsdt,
          })

          if (riskCheck.exceeded) {
            const { timeoutSec } = this.armRiskWatchdogInMemory(act, riskCheck.reason)
            critMsg = `[迟到成交归并超限待 AI 决断] ${act.symbol} 原超时计划 (${h.sourcePlanId}) 迟到成交 ${lateDelta.toFixed()} @ ${fillPx} 并入当前计划 (${act.planId})，触发${riskCheck.reason}。已先将止损扩容至全仓 ${nextOpen.toFixed()}，请 AI 在 ${timeoutSec}s 内决定收紧止损或减仓`
          } else {
            if (freshDataOk) this.clearRiskWatchdogInMemory(act)
            critMsg = `[迟到成交归并保护] ${act.symbol} 原超时计划 (${h.sourcePlanId}) 迟到成交 ${lateDelta.toFixed()} @ ${fillPx}，已自动并入当前活跃计划 (${act.planId}) 并将止损扩容至 ${nextOpen.toFixed()}`
          }
          act.lastError = critMsg
          act.status = 'PROTECTING'
          this.savePlan(act)
          this.store.db
            .prepare(`UPDATE quant_plan_handoffs SET state='APPLIED', updated_at=? WHERE handoff_id=?`)
            .run(Date.now(), handoffId)
          this.store.db.exec('COMMIT')
          applied = true
          needProtectAct = true
        } catch (e) {
          this.store.db.exec('ROLLBACK')
          throw e
        }
      })

      if (fallbackToSolo) {
        return this.processSinglePendingHandoff(handoffId, port)
      }
      if (needEmergencyAct) {
        await this.retryEmergencyClose(targetAct.planId, port, false)
      } else if (needProtectAct) {
        await this.ensureProtection(targetAct.planId, port, { criticalAlert: critMsg })
      }
      return applied
    }

    // Case H3: Opposite-side active plan in one-way mode (`targetAct.side !== h.side`)!
    // Driven strictly by verified exchange position `(actualSide, actualQty, actualEntryPrice)` (`03, 04, 08, 09, 10, 15, 22, S4`)!
    let needProtectAct = false
    let needProtectRevivedOld = false
    let needEmergencyAct = false
    let flatNoticeSnap: TradePlanRecord | null = null
    let closedActToMirror: TradePlanRecord | null = null
    let critMsg = ''
    let applied = false
    let fallbackToSolo = false

    await this.withPlanLock(targetAct.planId, async () => {
      const curH = this.store.db.prepare(`SELECT state FROM quant_plan_handoffs WHERE handoff_id=?`).get(handoffId) as
        | { state?: string }
        | undefined
      if (curH?.state !== 'PENDING') return
      const act = this.getPlan(targetAct.planId)
      if (!act || TERMINAL_PLAN_STATES.has(act.status)) {
        fallbackToSolo = true
        return
      }

      const actOpen = Decimal.max(0, new Decimal(act.filledQty).minus(act.closedQty))
      const fillPx = h.sliceAvgPrice > 0 ? h.sliceAvgPrice : act.avgEntryPrice || liveMarkPrice
      const symPos = wholeSnap?.positions.find((x) => x.symbol === h.symbol && new Decimal(x.qty || '0').gt(0))

      // R8 P0-3: Trust `symPos` when a live non-zero position is present on `wholeSnap`;
      // if `symPos` is absent/empty while `lateDelta !== actOpen` (e.g. single transient empty snapshot right after reversal!),
      // MUST fall back to deterministic fill delta (`lateDelta` vs `actOpen`) instead of falsely assuming `EXACT_FLAT` and leaving a naked position!
      let outcome: 'PARTIAL_NET' | 'EXACT_FLAT' | 'REVERSED'
      let remainingActQty = new Decimal(0)
      let reversalQty = new Decimal(0)

      if (wholeSnap && symPos) {
        if (symPos.side === act.side) {
          outcome = 'PARTIAL_NET'
          remainingActQty = new Decimal(symPos.qty)
        } else {
          outcome = 'REVERSED'
          reversalQty = new Decimal(symPos.qty)
        }
      } else {
        if (lateDelta.lt(actOpen)) {
          outcome = 'PARTIAL_NET'
          remainingActQty = actOpen.minus(lateDelta)
        } else if (lateDelta.gt(actOpen)) {
          outcome = 'REVERSED'
          reversalQty = lateDelta.minus(actOpen)
        } else {
          outcome = 'EXACT_FLAT'
        }
      }

      if (outcome === 'PARTIAL_NET') {
        const nettedQty = Decimal.max(0, actOpen.minus(remainingActQty))
        this.store.db.exec('BEGIN')
        try {
          if (nettedQty.gt(0)) {
            this.finalizeClosedPlanInMemory(act, nettedQty, fillPx, 'OPPOSITE_LATE_FILL_NETTED', 0, undefined, true)
          }
          const oldP = this.getPlan(h.sourcePlanId)
          if (oldP) {
            oldP.closedQty = new Decimal(oldP.closedQty || '0').plus(nettedQty.gt(0) ? nettedQty : lateDelta).toFixed()
            if (h.feeUsdt > 0) oldP.feeUsdt = Number((oldP.feeUsdt + h.feeUsdt).toFixed(6))
            oldP.closeReason = `LATE_FILL_NETTED_AGAINST_${act.planId}`
            this.savePlan(oldP)
            if (oldP.status === 'CLOSED') this.mirror.syncClosedTradeRow(oldP)
          }
          const rem = Decimal.max(0, new Decimal(act.filledQty).minus(act.closedQty))
          critMsg = `[迟到反向成交冲销] ${act.symbol} 原反向超时计划 (${h.sourcePlanId}) 迟到成交 ${lateDelta.toFixed()} @ ${fillPx}，已核实账户当前剩余 ${act.side} 持仓 ${rem.toFixed()} 并同步保护单`
          act.lastError = critMsg
          if (act.status === 'EMERGENCY_CLOSING') {
            needEmergencyAct = true
          } else {
            act.status = 'PROTECTING'
            needProtectAct = true
          }
          this.savePlan(act)
          this.store.db
            .prepare(`UPDATE quant_plan_handoffs SET state='APPLIED', updated_at=? WHERE handoff_id=?`)
            .run(Date.now(), handoffId)
          this.store.db.exec('COMMIT')
          applied = true
        } catch (e) {
          this.store.db.exec('ROLLBACK')
          throw e
        }
        return
      }

      // Active plan's open position is 100% flattened (either EXACT_FLAT or REVERSED) -> cancel active plan's working & protective orders first
      const handoffPendingCancels: PendingCancelOrderRef[] = []
      if (new Decimal(act.filledQty).lt(act.targetQty)) {
        await this.cancelAllWorkingEntriesSoftInLock(act, port, { enqueueOnFail: true })
      }
      if (act.closeClientId) {
        const closeRes = await this.cancelOrderVerified(
          port,
          { symbol: act.symbol, clientOrderId: act.closeClientId, orderId: act.closeOrderId || undefined, isAlgo: false },
          act,
        )
        if (!closeRes.ok) {
          this.enqueuePendingCancel(act, {
            clientOrderId: act.closeClientId,
            orderId: act.closeOrderId || undefined,
            isAlgo: false,
          })
        }
        act.closeClientId = ''
        act.closeOrderId = ''
        act.closeFilledQty = '0'
        act.closeFeeUsdt = 0
      }
      if (act.slClientId) {
        await this.cancelAndTrackProtection(act, port, {
          clientOrderId: act.slClientId,
          orderId: act.slOrderId,
          isAlgo: true,
        })
        act.slClientId = ''
        act.slOrderId = ''
        act.slCoveredQty = '0'
      }
      if (act.tpClientId) {
        await this.cancelAndTrackProtection(act, port, {
          clientOrderId: act.tpClientId,
          orderId: act.tpOrderId,
          isAlgo: true,
        })
        act.tpClientId = ''
        act.tpOrderId = ''
        act.tpCoveredQty = '0'
      }
      await this.drainPendingCancels(act, port)

      if (outcome === 'EXACT_FLAT') {
        const hasPendingOrphans = act.pendingCancelOrders.length > 0
        this.store.db.exec('BEGIN')
        try {
          let didCloseAct = false
          if (actOpen.gt(0)) {
            didCloseAct = this.finalizeClosedPlanInMemory(
              act,
              actOpen,
              fillPx,
              'OPPOSITE_LATE_FILL_FLATTENED',
              0,
              undefined,
              hasPendingOrphans,
            )
          }
          if (hasPendingOrphans) {
            act.status = 'EMERGENCY_CLOSING'
            act.closeReason = 'OPPOSITE_LATE_FILL_FLATTENED'
            act.lastError = '反向迟到成交已轧平仓位，但存在未确认撤净的旧保护单，等待重试'
            needEmergencyAct = true
          } else if (actOpen.lte(0)) {
            const now = Date.now()
            act.status = 'CANCELED'
            act.closeReason = 'OPPOSITE_LATE_FILL_FLATTENED'
            act.closedDay = utc8DayKey(now)
            act.closedAt = now
            this.clearRiskWatchdogInMemory(act)
            didCloseAct = true
          }
          this.savePlan(act)
          if (didCloseAct) closedActToMirror = { ...act }

          const oldP = this.getPlan(h.sourcePlanId)
          if (oldP) {
            oldP.closedQty = new Decimal(oldP.closedQty || '0').plus(lateDelta).toFixed()
            if (h.feeUsdt > 0) oldP.feeUsdt = Number((oldP.feeUsdt + h.feeUsdt).toFixed(6))
            oldP.closeReason = `OPPOSITE_LATE_FILL_FLATTENED_${act.planId}`
            this.savePlan(oldP)
            if (oldP.status === 'CLOSED') this.mirror.syncClosedTradeRow(oldP)
          }

          this.store.db
            .prepare(`UPDATE quant_plan_handoffs SET state='APPLIED', updated_at=? WHERE handoff_id=?`)
            .run(Date.now(), handoffId)
          this.store.db.exec('COMMIT')
          applied = true
          critMsg = `[迟到反向成交轧平] ${act.symbol} 原反向超时计划 (${h.sourcePlanId}) 迟到成交 ${lateDelta.toFixed()} @ ${fillPx}，已核实账户净仓位恰好对冲平清`
          flatNoticeSnap = { ...act }
        } catch (e) {
          this.store.db.exec('ROLLBACK')
          throw e
        }
        return
      }

      // outcome === 'REVERSED': Close `act`, revive `oldP` for `reversalQty` calibrated to `symPos.entryPrice` (`S4`),
      // arm 60s AI watchdog if over risk limit, and mark handoff `APPLIED` — ALL IN ONE ATOMIC SQLITE TRANSACTION!
      handoffPendingCancels.push(...act.pendingCancelOrders)
      act.pendingCancelOrders = []
      this.store.db.exec('BEGIN')
      try {
        if (actOpen.gt(0)) {
          this.finalizeClosedPlanInMemory(
            act,
            actOpen,
            fillPx,
            `OPPOSITE_LATE_FILL_REVERSED_BY_${h.sourcePlanId}`,
            0,
            undefined,
            false,
          )
        } else {
          const now = Date.now()
          act.status = 'CANCELED'
          act.closeReason = `OPPOSITE_LATE_FILL_SUPERSEDED_BY_${h.sourcePlanId}`
          act.closedDay = utc8DayKey(now)
          act.closedAt = now
          this.clearRiskWatchdogInMemory(act)
        }
        this.savePlan(act)
        closedActToMirror = { ...act }

        const oldP = this.getPlan(h.sourcePlanId)
        if (oldP) {
          oldP.closedQty = Decimal.max(0, new Decimal(oldP.filledQty).minus(reversalQty)).toFixed()
          oldP.targetQty = Decimal.max(new Decimal(oldP.targetQty || '0'), new Decimal(oldP.filledQty)).toFixed()
          const verifiedRevEntryPx =
            symPos && symPos.side === oldP.side && symPos.entryPrice > 0 ? symPos.entryPrice : fillPx
          if (verifiedRevEntryPx > 0) {
            oldP.avgEntryPrice = verifiedRevEntryPx
          }
          oldP.costVerifyPending = !(symPos && symPos.side === oldP.side && symPos.entryPrice > 0)
          if (h.feeUsdt > 0) {
            oldP.feeUsdt = Number((oldP.feeUsdt + h.feeUsdt).toFixed(6))
          }
          for (const ref of handoffPendingCancels) {
            this.enqueuePendingCancel(oldP, ref)
          }
          oldP.slClientId = ''
          oldP.slOrderId = ''
          oldP.slCoveredQty = '0'
          oldP.tpClientId = ''
          oldP.tpOrderId = ''
          oldP.tpCoveredQty = '0'
          oldP.closeClientId = ''
          oldP.closeOrderId = ''
          oldP.closeFilledQty = '0'
          oldP.closedAt = null
          oldP.closedDay = ''
          oldP.closeReason = ''
          oldP.reconcileMisses = 0
          oldP.lastExposureAddAt = Date.now()
          this.emptySnapCounts.delete(oldP.planId)

          const refMark = liveMarkPrice > 0 ? liveMarkPrice : oldP.avgEntryPrice
          const revRisk = this.risk.exceedsMergedHardRisk({
            symbol: oldP.symbol,
            side: oldP.side,
            mergedOpenQty: reversalQty.toFixed(),
            mergedAvgEntryPrice: oldP.avgEntryPrice,
            stopLossPrice: oldP.stopLossPrice,
            markPrice: refMark,
            otherSymbolExposureUsdt: otherExposureUsdt,
          })
          if (revRisk.exceeded) {
            const { timeoutSec } = this.armRiskWatchdogInMemory(oldP, revRisk.reason)
            critMsg = `[迟到翻仓超限待 AI 决断] ${oldP.symbol} 原超时计划 (${oldP.planId}) 迟到成交反手余仓 ${reversalQty.toFixed()} ${oldP.side} @ ${oldP.avgEntryPrice}，触发${revRisk.reason}。已立即挂设全量止损 ${oldP.stopLossPrice}，请 AI 在 ${timeoutSec}s 内评估去留或调整止损`
          } else {
            if (freshDataOk) this.clearRiskWatchdogInMemory(oldP)
            critMsg = `[迟到反向成交翻仓接管] ${oldP.symbol} 原超时计划 (${oldP.planId}) 迟到成交轧平反向仓位并复活接管净余仓 ${reversalQty.toFixed()} ${oldP.side} @ ${oldP.avgEntryPrice}，已立即挂设原止损 ${oldP.stopLossPrice}，请 AI 评估去留`
          }
          oldP.status = 'PROTECTING'
          oldP.lastError = critMsg
          this.savePlan(oldP)
          needProtectRevivedOld = true
        }

        this.store.db
          .prepare(`UPDATE quant_plan_handoffs SET state='APPLIED', updated_at=? WHERE handoff_id=?`)
          .run(Date.now(), handoffId)
        this.store.db.exec('COMMIT')
        applied = true
      } catch (e) {
        this.store.db.exec('ROLLBACK')
        throw e
      }
    })

    if (fallbackToSolo) {
      return this.processSinglePendingHandoff(handoffId, port)
    }
    if (closedActToMirror) {
      this.mirror.appendJsonl('trades.jsonl', closedActToMirror)
      const closedSnap = closedActToMirror as TradePlanRecord
      if (closedSnap.status === 'CLOSED') {
        this.emitClosePush(closedSnap, closedSnap.closedQty, closedSnap.avgExitPrice, true)
      }
      const closedNet = closedSnap.realizedPnl - closedSnap.feeUsdt
      if (closedNet < 0) {
        this.checkPostCloseDailyLossWakeup(closedSnap)
      }
    }
    if (flatNoticeSnap && critMsg) {
      this.emitCriticalNotice(flatNoticeSnap, critMsg, 'PLAN_OPPOSITE_LATE_FILL_FLATTENED')
    }
    if (needEmergencyAct) {
      await this.retryEmergencyClose(targetAct.planId, port, false)
    } else if (needProtectAct) {
      await this.ensureProtection(targetAct.planId, port, { criticalAlert: critMsg })
    }
    if (needProtectRevivedOld) {
      await this.ensureProtection(h.sourcePlanId, port, { criticalAlert: critMsg })
    }
    return applied
  }

  private async verifyAndSyncPostReviveRisk(
    planId: string,
    port: UmExecutionPort,
    baseAlert?: string,
  ): Promise<string | undefined> {
    const pre = this.getPlan(planId)
    if (!pre || TERMINAL_PLAN_STATES.has(pre.status) || pre.status === 'EMERGENCY_CLOSING') return baseAlert
    const { otherExposureUsdt, liveMarkPrice, freshDataOk } = await this.computeOtherSymbolExposureUsdt(
      port,
      pre.accountKey,
      pre.symbol,
      pre.side,
      pre.avgEntryPrice || Number(pre.marketSnapshot?.markPrice || 0),
    )
    let outAlert = baseAlert
    await this.withPlanLock(planId, async () => {
      const cur = this.getPlan(planId)
      if (!cur || TERMINAL_PLAN_STATES.has(cur.status) || cur.status === 'EMERGENCY_CLOSING') return
      let openQ = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
      if (openQ.lte(0)) return
      const refMark = liveMarkPrice > 0 ? liveMarkPrice : cur.avgEntryPrice
      let pendQ = Decimal.max(0, new Decimal(cur.targetQty).minus(cur.filledQty))
      let riskCheck = this.risk.exceedsMergedHardRisk({
        symbol: cur.symbol,
        side: cur.side,
        mergedOpenQty: openQ.toFixed(),
        mergedAvgEntryPrice: cur.avgEntryPrice,
        pendingQty: pendQ.toFixed(),
        pendingEntryPrice: cur.entryPrice ?? undefined,
        stopLossPrice: cur.stopLossPrice,
        markPrice: refMark,
        otherSymbolExposureUsdt: otherExposureUsdt,
      })
      // R8-Item4: Immediately cancel any unfilled working LIMIT add/entry leg at T=0s when risk is breached!
      if (riskCheck.exceeded && pendQ.gt(0)) {
        await this.cancelAllWorkingEntriesSoftInLock(cur, port, { enqueueOnFail: true })
        openQ = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
        pendQ = Decimal.max(0, new Decimal(cur.targetQty).minus(cur.filledQty))
        riskCheck = this.risk.exceedsMergedHardRisk({
          symbol: cur.symbol,
          side: cur.side,
          mergedOpenQty: openQ.toFixed(),
          mergedAvgEntryPrice: cur.avgEntryPrice,
          pendingQty: pendQ.toFixed(),
          pendingEntryPrice: cur.entryPrice ?? undefined,
          stopLossPrice: cur.stopLossPrice,
          markPrice: refMark,
          otherSymbolExposureUsdt: otherExposureUsdt,
        })
        this.savePlan(cur)
      }
      if (riskCheck.exceeded) {
        const { timeoutSec } = this.armRiskWatchdogInMemory(cur, riskCheck.reason)
        outAlert = `[迟到成交超限待 AI 决断] ${cur.symbol} 计划 (${cur.planId}) 持仓 ${openQ.toFixed()} ${cur.side} @ ${cur.avgEntryPrice} 触发${riskCheck.reason}。已先挂齐全量止损 ${cur.stopLossPrice}${timeoutSec > 0 ? `，请 AI 在 ${timeoutSec}s 内决定收紧止损或减/平仓` : '（当前为 0s 仅提醒模式，请 AI 自主评估处置）'}`
        cur.lastError = outAlert
        this.savePlan(cur)
      } else if (freshDataOk && (cur.riskDecisionDeadlineAt > 0 || cur.riskBreachReason)) {
        this.clearRiskWatchdogInMemory(cur)
        this.savePlan(cur)
      }
    })
    return outAlert
  }

  private applyReduceOrderLedgerSync(
    p: TradePlanRecord,
    ordRef: {
      clientOrderId?: string
      orderId?: string
      role: Exclude<PlanOrderRole, 'ENTRY' | 'ADD'>
      origQty?: string
    },
    report: {
      orderId?: string
      status?: string
      origQty?: string
      executedQty?: string
      avgPrice?: string | number
      cumQuote?: string
      price?: string | number
      stopPrice?: string | number
      feeUsdt?: string | number
      realizedPnl?: string | number
      fills?: UmOrderTradeFill[]
    },
    fallbackPx: number,
    opts?: {
      liveEvent?: UmOrderEvent
      closeReason?: string
      deferTerminalClose?: boolean
      syncCurrentCloseFields?: boolean
      allowCloseFromEmergency?: boolean
      isInitialPlacementAck?: boolean
    },
  ): { delta: Decimal; sliceExitPrice: number; closedTransitioned: boolean; changed: boolean } {
    const reqCid = String(ordRef.clientOrderId || '').trim()
    const reqOid = String(report.orderId || ordRef.orderId || '').trim()
    let ordRow = this.findPlanOrder(p.accountKey, p.symbol, reqCid, reqOid)
    if (!ordRow) {
      const effCid = reqCid || (reqOid ? `ord:${reqOid}` : '')
      if (!effCid) {
        return { delta: new Decimal(0), sliceExitPrice: fallbackPx, closedTransitioned: false, changed: false }
      }
      this.registerPlanOrder({
        accountKey: p.accountKey,
        clientOrderId: effCid,
        orderId: reqOid || undefined,
        planId: p.planId,
        symbol: p.symbol,
        role: ordRef.role,
        side: p.side === 'LONG' ? 'SELL' : 'BUY',
        origQty: String(report.origQty || ordRef.origQty || p.filledQty || '0'),
        status: String(report.status || 'NEW'),
      })
      ordRow = this.findPlanOrder(p.accountKey, p.symbol, effCid, reqOid)!
    } else if (ordRow.planId !== p.planId) {
      return { delta: new Decimal(0), sliceExitPrice: fallbackPx, closedTransitioned: false, changed: false }
    }

    const oid = String(report.orderId || ordRow.orderId || ordRef.orderId || '').trim()
    const prevExec = Decimal.max(0, new Decimal(ordRow.execQty || '0'))
    const reportedExec = Decimal.max(0, new Decimal(report.executedQty || '0'))
    const nextExec = Decimal.max(prevExec, reportedExec)
    const rawDelta = Decimal.max(0, nextExec.minus(prevExec))
    const isAlreadyTerminal = TERMINAL_PLAN_STATES.has(p.status)
    const openQ = Decimal.max(0, new Decimal(p.filledQty || '0').minus(p.closedQty || '0'))
    const delta = isAlreadyTerminal ? new Decimal(0) : Decimal.min(openQ, rawDelta)

    const prevCreditedQty = Decimal.max(0, new Decimal(ordRow.creditedQty || '0'))
    const nextCreditedQty = prevCreditedQty.plus(delta)
    const entryAnchor = ordRow.entryAnchorPrice > 0 ? ordRow.entryAnchorPrice : (p.avgEntryPrice || 0)

    const hasRealAvg = Number(report.avgPrice) > 0
    const hasRealCumQuote = report.cumQuote != null && Number(report.cumQuote) > 0 && reportedExec.gt(0)
    const hasRealPrice = hasRealAvg || hasRealCumQuote
    const realAvgPx = hasRealAvg
      ? Number(report.avgPrice)
      : hasRealCumQuote
        ? Number(new Decimal(String(report.cumQuote)).div(reportedExec).toFixed(8))
        : 0
    const effFallback =
      fallbackPx > 0
        ? fallbackPx
        : Number(report.price) > 0
          ? Number(report.price)
          : Number(report.stopPrice) > 0
            ? Number(report.stopPrice)
            : p.avgEntryPrice || 0

    const prevCumQuote = Decimal.max(0, new Decimal(ordRow.cumQuote || '0'))
    let nextCumQuote = prevCumQuote
    let nextPriceVerified = ordRow.priceVerified

    let deltaOut = delta
    let sliceExitPriceOut = effFallback
    let closedTransitioned = false
    let changed = false

    this.store.db.exec('BEGIN')
    try {
      let nextFeeExact = Decimal.max(0, new Decimal(ordRow.feeExact || '0'))
      let nextExplicitPnlSum = new Decimal(ordRow.explicitPnlSum || 0)
      let nextExplicitPnlQty = Decimal.max(0, new Decimal(ordRow.explicitPnlQty || '0'))
      let nextFillQuoteSum = Decimal.max(0, new Decimal(ordRow.fillQuoteSum || '0'))
      let nextFillQuoteQty = Decimal.max(0, new Decimal(ordRow.fillQuoteQty || '0'))

      if (p.env === 'live' && Array.isArray(report.fills) && report.fills.length > 0) {
        for (const f of report.fills) {
          const cl = this.claimLiveTradeSlice(p.planId, {
            env: 'live',
            accountKey: p.accountKey,
            symbol: p.symbol,
            orderId: oid,
            clientOrderId: ordRow.clientOrderId,
            tradeId: f.tradeId,
            status: 'FILLED',
            executedQty: nextExec.toFixed(),
            lastFilledQty: f.qty,
            lastFilledPrice: f.price,
            sliceQuoteQty: f.quoteQty,
            feeUsdt: f.feeUsdt,
            realizedPnl: f.realizedPnl,
            hasExplicitPnl: f.hasExplicitPnl,
          })
          if (cl.claimed) {
            nextFeeExact = nextFeeExact.plus(cl.feeDec)
            if (cl.pnlQtyDec.gt(0)) {
              nextExplicitPnlSum = nextExplicitPnlSum.plus(cl.pnlDec)
              nextExplicitPnlQty = nextExplicitPnlQty.plus(cl.pnlQtyDec)
            }
            if (cl.quoteDec.gt(0) && cl.quoteQtyDec.gt(0)) {
              nextFillQuoteSum = nextFillQuoteSum.plus(cl.quoteDec)
              nextFillQuoteQty = nextFillQuoteQty.plus(cl.quoteQtyDec)
            }
          }
        }
      } else if (opts?.liveEvent && p.env === 'live') {
        const ev = opts.liveEvent
        const inferredSliceQty =
          ev.lastFilledQty && Number(ev.lastFilledQty) > 0
            ? ev.lastFilledQty
            : rawDelta.gt(0) && prevExec.lte(0)
              ? rawDelta.toFixed()
              : '0'
        const cl = this.claimLiveTradeSlice(p.planId, {
          env: 'live',
          accountKey: p.accountKey,
          symbol: p.symbol,
          orderId: oid || ev.orderId,
          clientOrderId: ev.clientOrderId || ordRow.clientOrderId,
          tradeId: ev.tradeId,
          status: ev.status,
          executedQty: ev.executedQty,
          lastFilledQty: inferredSliceQty,
          lastFilledPrice: ev.lastFilledPrice,
          feeUsdt: ev.feeUsdt,
          realizedPnl: ev.realizedPnl,
          hasExplicitPnl: ev.hasExplicitPnl,
        })
        if (cl.claimed) {
          nextFeeExact = nextFeeExact.plus(cl.feeDec)
          if (cl.pnlQtyDec.gt(0)) {
            nextExplicitPnlSum = nextExplicitPnlSum.plus(cl.pnlDec)
            nextExplicitPnlQty = nextExplicitPnlQty.plus(cl.pnlQtyDec)
          }
          if (cl.quoteDec.gt(0) && cl.quoteQtyDec.gt(0)) {
            nextFillQuoteSum = nextFillQuoteSum.plus(cl.quoteDec)
            nextFillQuoteQty = nextFillQuoteQty.plus(cl.quoteQtyDec)
          }
        }
      } else {
        try {
          const cumFee = Decimal.max(0, new Decimal(String(report.feeUsdt ?? '0')))
          if (cumFee.gt(nextFeeExact)) nextFeeExact = cumFee
        } catch {}
        try {
          const repPnl = new Decimal(String(report.realizedPnl ?? '0'))
          if (repPnl.isFinite() && !repPnl.isZero() && prevExec.lte(0) && rawDelta.gt(0) && nextExplicitPnlQty.lte(0)) {
            nextExplicitPnlSum = repPnl
            nextExplicitPnlQty = nextExec
          }
        } catch {}
      }

      // Per-trade exact quote sum (`sum(o.l * o.L)` or `sum(f.quoteQty)`) reconstructs full 8-decimal precision
      // even on Binance UM Futures WS `ORDER_TRADE_UPDATE` (which lacks `o.Z` and truncates `o.ap` to 5 decimals)!
      const hasCompleteSlicedQuote =
        nextExec.gt(0) && nextFillQuoteQty.eq(nextExec) && nextFillQuoteSum.gt(0)
      if (hasCompleteSlicedQuote) {
        nextCumQuote = nextFillQuoteSum
        nextPriceVerified = true
      } else if (rawDelta.gt(0)) {
        if (hasRealPrice) {
          const targetCum =
            hasRealCumQuote && reportedExec.eq(nextExec)
              ? new Decimal(String(report.cumQuote))
              : nextExec.mul(realAvgPx)
          nextCumQuote = ordRow.priceVerified ? Decimal.max(prevCumQuote, targetCum) : targetCum
          nextPriceVerified = true
        } else {
          nextCumQuote = prevCumQuote.plus(rawDelta.mul(effFallback))
          nextPriceVerified = false
        }
      } else if (hasRealPrice && !ordRow.priceVerified && nextExec.gt(0) && reportedExec.gte(nextExec)) {
        const targetCum =
          hasRealCumQuote && reportedExec.eq(nextExec)
            ? new Decimal(String(report.cumQuote))
            : nextExec.mul(realAvgPx)
        nextCumQuote = targetCum
        nextPriceVerified = true
      }

      const prevOrdCreditedQuote = prevExec.gt(0) ? prevCumQuote.mul(prevCreditedQty).div(prevExec) : new Decimal(0)
      const nextOrdCreditedQuote = nextExec.gt(0) ? nextCumQuote.mul(nextCreditedQty).div(nextExec) : new Decimal(0)
      const planQuoteDelta = nextOrdCreditedQuote.minus(prevOrdCreditedQuote)

      const prevPlanClosed = Decimal.max(0, new Decimal(p.closedQty || '0'))
      const prevPlanClosedQuote =
        p.closedQuote != null && Number(p.closedQuote) > 0
          ? new Decimal(p.closedQuote)
          : prevPlanClosed.mul(p.avgExitPrice || 0)
      const nextPlanClosed = prevPlanClosed.plus(delta)
      const nextPlanClosedQuote = Decimal.max(0, prevPlanClosedQuote.plus(planQuoteDelta))
      const prevAvgExit = p.avgExitPrice

      if (delta.gt(0) && p.tcaMetrics) {
        const wasResting =
          !opts?.isInitialPlacementAck &&
          ['NEW', 'PARTIALLY_FILLED'].includes(String(ordRow.status || '').toUpperCase())
        this.recordOrderMakerTakerFill(
          p.tcaMetrics,
          delta,
          {
            isAlgo: ordRef.role === 'SL' || ordRef.role === 'TP',
            type: (report as any).type ?? (report as any).orderType,
            timeInForce: (report as any).timeInForce,
            isMaker: (report as any).isMaker,
            fills: report.fills,
          },
          opts?.liveEvent,
          wasResting,
        )
      }

      if (delta.gt(0) || !planQuoteDelta.isZero()) {
        p.closedQty = nextPlanClosed.toFixed()
        p.closedQuote = nextPlanClosedQuote.toFixed(8)
        if (nextPlanClosed.gt(0) && nextPlanClosedQuote.gt(0)) {
          p.avgExitPrice = Number(nextPlanClosedQuote.div(nextPlanClosed).toFixed(6))
        } else if (delta.gt(0) && effFallback > 0) {
          p.avgExitPrice = Number(effFallback.toFixed(6))
        }
      }

      sliceExitPriceOut =
        delta.gt(0) && planQuoteDelta.gt(0)
          ? Number(planQuoteDelta.div(delta).toFixed(6))
          : nextExec.gt(0) && nextCumQuote.gt(0)
            ? Number(nextCumQuote.div(nextExec).toFixed(6))
            : effFallback

      let desiredOrdPnl = ordRow.creditedPnl
      if (nextCreditedQty.gt(0)) {
        if (nextExplicitPnlQty.gt(0) && nextExplicitPnlQty.eq(nextExec) && nextCreditedQty.eq(nextExec)) {
          desiredOrdPnl = Number(nextExplicitPnlSum.toFixed(6))
        } else {
          const ordAvg = nextExec.gt(0) && nextCumQuote.gt(0) ? nextCumQuote.div(nextExec) : new Decimal(effFallback)
          if (entryAnchor > 0 && ordAvg.gt(0)) {
            const diff =
              p.side === 'LONG' ? ordAvg.minus(entryAnchor) : new Decimal(entryAnchor).minus(ordAvg)
            desiredOrdPnl = Number(diff.mul(nextCreditedQty).toFixed(6))
          }
        }
      }

      const pnlDelta = Number((desiredOrdPnl - ordRow.creditedPnl).toFixed(6))
      if (pnlDelta !== 0) {
        p.realizedPnl = Number((p.realizedPnl + pnlDelta).toFixed(6))
      }
      if (delta.gt(0) || pnlDelta !== 0) {
        p.mfeUsdt = Math.max(p.mfeUsdt, desiredOrdPnl, p.realizedPnl)
        p.maeUsdt = Math.min(p.maeUsdt, desiredOrdPnl, p.realizedPnl)
      }

      const nextOrdFeeRounded = Number(nextFeeExact.toFixed(6))
      const feeDelta = Number((nextOrdFeeRounded - ordRow.feeUsdt).toFixed(6))
      if (feeDelta !== 0) {
        p.feeUsdt = Number(Math.max(0, p.feeUsdt + feeDelta).toFixed(6))
      }

      if (opts?.syncCurrentCloseFields) {
        p.closeFilledQty = nextCreditedQty.toFixed()
        p.closeFeeUsdt = nextOrdFeeRounded
      } else if (
        (ordRow.clientOrderId && p.closeClientId && ordRow.clientOrderId === p.closeClientId) ||
        (oid && p.closeOrderId && oid === p.closeOrderId)
      ) {
        p.closeFeeUsdt = nextOrdFeeRounded
      }

      const hasPendingOrphans = (p.pendingCancelOrders?.length ?? 0) > 0
      const blockedByEmergency = p.status === 'EMERGENCY_CLOSING' && !opts?.allowCloseFromEmergency
      if (
        !isAlreadyTerminal &&
        !blockedByEmergency &&
        !hasPendingOrphans &&
        !opts?.deferTerminalClose &&
        nextPlanClosed.gte(p.filledQty) &&
        new Decimal(p.filledQty).gt(0)
      ) {
        const now = Date.now()
        p.status = 'CLOSED'
        p.closeReason = opts?.closeReason || p.closeReason || 'ACTIVE_CLOSE_FILLED'
        p.closedDay = utc8DayKey(now)
        p.closedAt = now
        this.clearRiskWatchdogInMemory(p)
        closedTransitioned = true
      }

      const effOrigQty =
        Number(ordRow.origQty) > 0
          ? ordRow.origQty
          : Number(report.origQty) > 0
            ? String(report.origQty)
            : Number(ordRef.origQty) > 0
              ? String(ordRef.origQty)
              : '0'
      const st = this.resolveMonotonicOrderStatus(ordRow.status, report.status, nextExec, effOrigQty)
      changed =
        delta.gt(0) ||
        feeDelta !== 0 ||
        pnlDelta !== 0 ||
        p.avgExitPrice !== prevAvgExit ||
        closedTransitioned

      this.store.db
        .prepare(
          `UPDATE quant_plan_orders
           SET order_id = CASE WHEN ? != '' THEN ? ELSE order_id END,
               orig_qty = CASE WHEN CAST(orig_qty AS REAL) <= 0 AND CAST(? AS REAL) > 0 THEN ? ELSE orig_qty END,
               exec_qty = ?,
               cum_quote = ?,
               fee_usdt = ?,
               fee_exact = ?,
               price_verified = ?,
               entry_anchor_price = ?,
               credited_qty = ?,
               credited_pnl = ?,
               explicit_pnl_sum = ?,
               explicit_pnl_qty = ?,
               fill_quote_sum = ?,
               fill_quote_qty = ?,
               status = ?,
               updated_at = ?
           WHERE account_key = ? AND client_order_id = ?`,
        )
        .run(
          oid,
          oid,
          effOrigQty,
          effOrigQty,
          nextExec.toFixed(),
          nextCumQuote.toFixed(8),
          nextOrdFeeRounded,
          nextFeeExact.toFixed(8),
          nextPriceVerified ? 1 : 0,
          entryAnchor,
          nextCreditedQty.toFixed(),
          desiredOrdPnl,
          Number(nextExplicitPnlSum.toFixed(8)),
          nextExplicitPnlQty.toFixed(),
          nextFillQuoteSum.toFixed(8),
          nextFillQuoteQty.toFixed(),
          st,
          Date.now(),
          p.accountKey,
          ordRow.clientOrderId,
        )

      if (changed || opts?.syncCurrentCloseFields) {
        this.savePlan(p)
      }
      this.store.db.exec('COMMIT')
    } catch (e) {
      this.store.db.exec('ROLLBACK')
      throw e
    }

    return { delta: deltaOut, sliceExitPrice: sliceExitPriceOut, closedTransitioned, changed }
  }

  /**
   * Idempotently settles a `TRIM` (or rotated historical `CLOSE` / `EMG`) order inside `withPlanLock(p.planId)`
   * using `quant_plan_orders.exec_qty` as monotonic watermark (`R8 P0-1`), preventing double-counting across
   * HTTP ack, WS `ORDER_TRADE_UPDATE`, `queryOrder` retry, and post-crash recovery!
   */
  private async settleTrackedReduceOrderInLock(
    p: TradePlanRecord,
    clientOrderId: string,
    ord: {
      orderId?: string
      status?: string
      executedQty?: string
      avgPrice?: string
      cumQuote?: string
      price?: string
      feeUsdt?: string | number
      realizedPnl?: string | number
      fills?: UmOrderTradeFill[]
    },
    port: UmExecutionPort,
    fallbackPx: number,
    closeReason: string,
    liveEvent?: UmOrderEvent,
    isInitialPlacementAck = false,
    suppressWake = false,
  ): Promise<{ delta: Decimal; orphanPending: boolean }> {
    const rowRaw = this.store.db
      .prepare(`SELECT * FROM quant_plan_orders WHERE account_key=? AND client_order_id=? LIMIT 1`)
      .get(p.accountKey, clientOrderId)
    if (!rowRaw) return { delta: new Decimal(0), orphanPending: false }
    const ordRow = this.rowToPlanOrder(rowRaw)

    const prevExec = Decimal.max(0, new Decimal(ordRow.execQty || '0'))
    const reportedExec = Decimal.max(0, new Decimal(ord.executedQty || '0'))
    const nextExec = Decimal.max(prevExec, reportedExec)
    const rawDelta = Decimal.max(0, nextExec.minus(prevExec))
    const openQ = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
    const previewDelta = TERMINAL_PLAN_STATES.has(p.status) ? new Decimal(0) : Decimal.min(openQ, rawDelta)

    const remPreview = Decimal.max(0, openQ.minus(previewDelta))
    let orphanPending = false
    if (previewDelta.gt(0) && remPreview.lte(0)) {
      if (p.slClientId) {
        const ok = await this.cancelAndTrackProtection(p, port, {
          clientOrderId: p.slClientId,
          orderId: p.slOrderId,
          isAlgo: true,
        })
        p.slClientId = ''
        p.slOrderId = ''
        p.slCoveredQty = '0'
        if (!ok) orphanPending = true
      }
      if (p.tpClientId) {
        const ok = await this.cancelAndTrackProtection(p, port, {
          clientOrderId: p.tpClientId,
          orderId: p.tpOrderId,
          isAlgo: true,
        })
        p.tpClientId = ''
        p.tpOrderId = ''
        p.tpCoveredQty = '0'
        if (!ok) orphanPending = true
      }
      if (!(await this.drainPendingCancels(p, port))) orphanPending = true
    }

    const reduceRole: Exclude<PlanOrderRole, 'ENTRY' | 'ADD'> =
      ordRow.role === 'TRIM' || ordRow.role === 'EMG' || ordRow.role === 'SL' || ordRow.role === 'TP'
        ? ordRow.role
        : 'CLOSE'
    const { delta, sliceExitPrice, closedTransitioned, changed } = this.applyReduceOrderLedgerSync(
      p,
      { clientOrderId, orderId: ord.orderId || ordRow.orderId, role: reduceRole, origQty: ordRow.origQty },
      ord,
      fallbackPx,
      {
        liveEvent,
        closeReason,
        deferTerminalClose: orphanPending,
        syncCurrentCloseFields: Boolean(p.closeClientId && clientOrderId === p.closeClientId),
        isInitialPlacementAck,
      },
    )

    if (closedTransitioned) {
      this.mirror.syncClosedTradeRow(p)
      this.emitClosePush(p, delta.toFixed(), p.avgExitPrice, true)
      const closedNet = p.realizedPnl - p.feeUsdt
      if (closedNet < 0) this.checkPostCloseDailyLossWakeup(p)
      if (!suppressWake) {
        this.emitActiveCloseOrPartialWakeup(p, delta.toFixed(), p.avgExitPrice, true, closeReason)
      } else {
        this.emittedTerminalWakePlans.add(p.planId)
      }
    } else if (delta.gt(0) && !TERMINAL_PLAN_STATES.has(p.status)) {
      this.emitClosePush(p, delta.toFixed(), sliceExitPrice, false)
      if (!suppressWake) {
        this.emitActiveCloseOrPartialWakeup(p, delta.toFixed(), sliceExitPrice, false, closeReason)
      }
    } else if (p.status === 'CLOSED' && changed) {
      this.mirror.syncClosedTradeRow(p)
      this.emitClosePush(p, '0', p.avgExitPrice, true)
      if (p.realizedPnl - p.feeUsdt < 0) this.checkPostCloseDailyLossWakeup(p)
    }

    return { delta, orphanPending }
  }

  /**
   * 60s Configurable AI Risk Watchdog Expiry Executor (`R8 P0-1` hardened):
   * - Re-verifies `aiDecisionTimeoutSec === 0` INSIDE `withPlanLock` and right before `placeReduceOrder` so runtime switches to 0s abort immediately;
   * - Pre-queries & settles any prior unconfirmed `TRIM`/`CLOSE` orders in `quant_plan_orders` BEFORE computing `openQ` or issuing any new `dshWTR` order (aborts if prior trim status is uncertain due to network failure!);
   * - Cross-checks local `openQ` against verified exchange `snap.positions` (`actualHeldQ`) so it NEVER over-sells the compliant base;
   * - NEVER escalates a partial/EXPIRED trim to wipe out the compliant base position (only retries remaining excess on next tick!).
   */
  private async enforceExpiredRiskWatchdog(planId: string, port: UmExecutionPort, now: number): Promise<void> {
    const pre = this.getPlan(planId)
    if (!pre || TERMINAL_PLAN_STATES.has(pre.status) || pre.status === 'EMERGENCY_CLOSING') return
    if (!(pre.riskDecisionDeadlineAt > 0 && now >= pre.riskDecisionDeadlineAt)) return
    if (this.risk.config.aiDecisionTimeoutSec === 0) {
      await this.withPlanLock(planId, async () => {
        const cur = this.getPlan(planId)
        if (cur && cur.riskDecisionDeadlineAt > 0) {
          cur.riskDecisionDeadlineAt = 0
          this.savePlan(cur)
        }
      })
      return
    }

    let needProtect = false
    let needEmergency = false
    let entryAddedFill = false
    let noticeSnap: TradePlanRecord | null = null
    let noticeMsg = ''

    await this.withPlanLock(planId, async () => {
      const p = this.getPlan(planId)
      if (!p || TERMINAL_PLAN_STATES.has(p.status) || p.status === 'EMERGENCY_CLOSING') return
      if (this.risk.config.aiDecisionTimeoutSec === 0) {
        p.riskDecisionDeadlineAt = 0
        this.savePlan(p)
        return
      }
      if (!(p.riskDecisionDeadlineAt > 0 && now >= p.riskDecisionDeadlineAt)) return

      // Step 1 (`R8 P0-1`): Reconcile & settle ALL prior non-terminal `TRIM` (and working `CLOSE`) orders in `quant_plan_orders` FIRST!
      // If a previous `dshWTR` executed on the exchange while its HTTP response timed out (or process crashed), we MUST credit it
      // BEFORE evaluating `openQ`, and if `queryOrder` fails with network error, we MUST NOT blindly send a duplicate market sell!
      const TERMINAL_REDUCE_STATES = new Set(['FILLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'NOT_FOUND'])
      const pendingReduceRows = this.store.db
        .prepare(
          `SELECT * FROM quant_plan_orders
           WHERE account_key=? AND plan_id=? AND role IN ('TRIM','CLOSE')
           ORDER BY created_at ASC`,
        )
        .all(p.accountKey, p.planId)
        .map((r) => this.rowToPlanOrder(r))
        .filter((r) => !TERMINAL_REDUCE_STATES.has(r.status.toUpperCase()))

      for (const rRow of pendingReduceRows) {
        let qRed: UmOrder | null = null
        try {
          qRed = await port.queryOrder({
            symbol: p.symbol,
            clientOrderId: rRow.clientOrderId,
            orderId: rRow.orderId || undefined,
            isAlgo: false,
          })
        } catch {
          p.lastError = `看门狗减仓复核：上一笔减仓委托 (${rRow.clientOrderId}) 状态回查暂不可达，已保留止损并暂停重复发单等待重试`
          this.savePlan(p)
          return
        }
        if (!qRed) {
          this.updatePlanOrderStatusMonotonic(p.accountKey, rRow.clientOrderId, 'NOT_FOUND')
          continue
        }
        const fallbackPx = Number(qRed.price) > 0 ? Number(qRed.price) : p.avgEntryPrice
        const settleReason = rRow.role === 'TRIM' ? 'WATCHDOG_EXCESS_TRIMMED' : 'ACTIVE_CLOSE_FILLED'
        const { orphanPending: qOrphan } = await this.settleTrackedReduceOrderInLock(
          p,
          rRow.clientOrderId,
          qRed,
          port,
          fallbackPx,
          settleReason,
        )
        const qSt = String(qRed.status || '').toUpperCase()
        if (!TERMINAL_REDUCE_STATES.has(qSt)) {
          const cancelRes = await this.cancelOrderVerified(
            port,
            { symbol: p.symbol, clientOrderId: rRow.clientOrderId, orderId: qRed.orderId || undefined, isAlgo: false },
            p,
          )
          let cOrphan = false
          if (cancelRes.order) {
            const cFallbackPx = Number(cancelRes.order.price) > 0 ? Number(cancelRes.order.price) : fallbackPx
            const resSettle = await this.settleTrackedReduceOrderInLock(
              p,
              rRow.clientOrderId,
              cancelRes.order,
              port,
              cFallbackPx,
              settleReason,
            )
            cOrphan = resSettle.orphanPending
          }
          if (!cancelRes.ok) {
            p.lastError = `看门狗减仓复核：在途减仓单 (${rRow.clientOrderId}) 撤单未获确认，暂不发送新减仓单`
            this.savePlan(p)
            return
          }
          if (rRow.clientOrderId === p.closeClientId && !TERMINAL_PLAN_STATES.has(p.status)) {
            p.closeClientId = ''
            p.closeOrderId = ''
            p.closeFilledQty = '0'
            p.closeFeeUsdt = 0
            this.savePlan(p)
          }
          this.updatePlanOrderStatusMonotonic(
            p.accountKey,
            rRow.clientOrderId,
            cancelRes.order?.status || 'CANCELED',
            cancelRes.order?.orderId || qRed.orderId,
          )
          if (
            (qOrphan || cOrphan) &&
            Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty)).lte(0) &&
            !TERMINAL_PLAN_STATES.has(p.status)
          ) {
            this.clearRiskWatchdogInMemory(p)
            p.status = 'EMERGENCY_CLOSING'
            p.closeReason = settleReason
            p.lastError = '看门狗清理在途减仓单后仓位已平清，正在清理遗留保护条件单'
            needEmergency = true
            this.savePlan(p)
            return
          }
        } else {
          if (rRow.clientOrderId === p.closeClientId && !TERMINAL_PLAN_STATES.has(p.status)) {
            p.closeClientId = ''
            p.closeOrderId = ''
            p.closeFilledQty = '0'
            p.closeFeeUsdt = 0
            this.savePlan(p)
          }
          if (
            qOrphan &&
            Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty)).lte(0) &&
            !TERMINAL_PLAN_STATES.has(p.status)
          ) {
            this.clearRiskWatchdogInMemory(p)
            p.status = 'EMERGENCY_CLOSING'
            p.closeReason = settleReason
            p.lastError = '看门狗复核在途减仓单已平清全部持仓，正在清理遗留保护条件单'
            needEmergency = true
            this.savePlan(p)
            return
          }
        }
        if (TERMINAL_PLAN_STATES.has(p.status)) {
          this.clearRiskWatchdogInMemory(p)
          this.savePlan(p)
          return
        }
      }

      // Cancel any unfilled working entry/add leg (including Zone Ladder slices) first before touching held position
      if (new Decimal(p.filledQty).lt(p.targetQty)) {
        try {
          const entryRes = await this.cancelAllWorkingEntriesInLock(p, port, '看门狗撤未成入场单未确认')
          if (entryRes.needProtect) {
            needProtect = true
            entryAddedFill = true
          }
          if (p.execPolicy) {
            if (p.execPolicy.smartEntry) p.execPolicy.smartEntry.active = false
            p.execPolicy.toxicityPaused = false
            p.execPolicy.pausedSlices = undefined
          }
          p.targetQty = p.filledQty
        } catch {}
      }

      // Step 2: Fetch fresh whole-account snapshot & quote AFTER settling any prior trim/entry orders!
      const { otherExposureUsdt, liveMarkPrice, freshDataOk, snap, quote } = await this.computeOtherSymbolExposureUsdt(
        port,
        p.accountKey,
        p.symbol,
        p.side,
        0,
      )
      if (!freshDataOk || !snap || !quote || !(liveMarkPrice > 0)) {
        p.lastError = '风控看门狗到期复核暂缺实时行情或账户快照，已保留现有全量止损保护并等待下一轮重试'
        this.savePlan(p)
        return
      }

      // Re-check runtime 0s switch after async I/O!
      if (this.risk.config.aiDecisionTimeoutSec === 0) {
        p.riskDecisionDeadlineAt = 0
        this.savePlan(p)
        return
      }

      let openQ = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
      if (openQ.lte(0)) {
        this.clearRiskWatchdogInMemory(p)
        this.savePlan(p)
        return
      }

      // Step 3 (`R8 P0-1`): Cross-check against verified exchange position on `snap.positions` so we NEVER sell more than real held qty!
      const realPos = snap.positions.find((x) => x.symbol === p.symbol && x.side === p.side)
      const actualHeldQ = realPos ? Decimal.max(0, new Decimal(realPos.qty || '0')) : new Decimal(0)
      if (actualHeldQ.lte(0)) {
        p.lastError = '看门狗到期复核见当前快照无同向持仓，暂不发减仓单，交由对账确认是否已平清'
        this.savePlan(p)
        return
      }
      if (actualHeldQ.lt(openQ)) {
        const diffClosed = openQ.minus(actualHeldQ)
        this.finalizeClosedPlan(p, diffClosed, realPos!.markPrice > 0 ? realPos!.markPrice : liveMarkPrice, 'EXTERNAL_PARTIAL_CLOSE_RECONCILED', 0, undefined, true)
        openQ = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        needProtect = true
      }

      const pendQ = Decimal.max(0, new Decimal(p.targetQty).minus(p.filledQty))
      const recheck = this.risk.exceedsMergedHardRisk({
        symbol: p.symbol,
        side: p.side,
        mergedOpenQty: openQ.toFixed(),
        mergedAvgEntryPrice: p.avgEntryPrice,
        pendingQty: pendQ.toFixed(),
        pendingEntryPrice: p.entryPrice ?? undefined,
        stopLossPrice: p.stopLossPrice,
        markPrice: liveMarkPrice,
        otherSymbolExposureUsdt: otherExposureUsdt,
      })
      if (!recheck.exceeded) {
        this.clearRiskWatchdogInMemory(p)
        if (!p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(openQ)) {
          p.status = 'PROTECTING'
          needProtect = true
        }
        this.savePlan(p)
        return
      }

      const rulesOk = Number(quote.stepSize) > 0 && Number(quote.minQty) > 0 && quote.rulesVerified !== false
      if (!rulesOk) {
        p.lastError = '风控看门狗到期拟执行精准削峰，但当前缺少已验证的交易对步长或最小下单量规则，已保留现有全量止损保护并等待下一轮重试'
        this.savePlan(p)
        return
      }
      const { safeQty, trimQty, flattenAll } = this.risk.computeMaxSafeOpenQty({
        side: p.side,
        currentQty: openQ.toFixed(),
        avgEntryPrice: p.avgEntryPrice,
        stopLossPrice: p.stopLossPrice,
        markPrice: liveMarkPrice,
        otherSymbolExposureUsdt: otherExposureUsdt,
        stepSize: quote.stepSize,
        minQty: quote.minQty,
      })

      const trimDec = Decimal.min(actualHeldQ, new Decimal(trimQty || '0'))
      if (trimDec.lte(0)) {
        this.clearRiskWatchdogInMemory(p)
        this.savePlan(p)
        return
      }

      // Final synchronous check right before dispatching `placeReduceOrder` (`R8-Item1`)!
      if (this.risk.config.aiDecisionTimeoutSec === 0) {
        p.riskDecisionDeadlineAt = 0
        this.savePlan(p)
        return
      }

      const exitSide: 'BUY' | 'SELL' = p.side === 'LONG' ? 'SELL' : 'BUY'
      const posSide = p.hedgeMode ? p.side : 'BOTH'
      const trimCid = makeClientId('dshWTR')
      this.registerPlanOrder({
        accountKey: p.accountKey,
        clientOrderId: trimCid,
        planId: p.planId,
        symbol: p.symbol,
        role: 'TRIM',
        side: exitSide,
        origQty: trimDec.toFixed(),
      })

      try {
        const trimOrd = await port.placeReduceOrder({
          symbol: p.symbol,
          side: exitSide,
          positionSide: posSide,
          hedgeMode: p.hedgeMode,
          type: 'MARKET',
          quantity: trimDec.toFixed(),
          clientOrderId: trimCid,
        })
        const trimReason = flattenAll ? 'WATCHDOG_UNSAFE_MINQTY_FLATTENED' : 'WATCHDOG_EXCESS_TRIMMED'
        const { delta: settledDelta, orphanPending } = await this.settleTrackedReduceOrderInLock(
          p,
          trimCid,
          trimOrd,
          port,
          liveMarkPrice,
          trimReason,
          undefined,
          true,
          true,
        )
        const trimmed = Decimal.max(settledDelta, Decimal.min(openQ, Decimal.max(0, new Decimal(trimOrd.executedQty || '0'))))
        const trimPx = Number(trimOrd.avgPrice) > 0 ? Number(trimOrd.avgPrice) : liveMarkPrice

        const remAfter = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (remAfter.lte(0)) {
          this.clearRiskWatchdogInMemory(p)
          if (orphanPending) {
            p.status = 'EMERGENCY_CLOSING'
            p.lastError = '看门狗已平清全部超限仓位，正在清理遗留保护条件单'
            needEmergency = true
          }
          this.savePlan(p)
          noticeMsg = `[看门狗超限托底平清] ${p.symbol} 超限思考窗口到期且最小保留手数仍超红线，已减仓 ${trimmed.toFixed()} 平清`
          noticeSnap = { ...p }
          return
        }

        const postCtx = await this.computeOtherSymbolExposureUsdt(
          port,
          p.accountKey,
          p.symbol,
          p.side,
          trimPx > 0 ? trimPx : liveMarkPrice,
        )
        const postMarkPrice = postCtx.liveMarkPrice > 0 ? postCtx.liveMarkPrice : trimPx > 0 ? trimPx : liveMarkPrice
        const postOtherExp = postCtx.freshDataOk ? postCtx.otherExposureUsdt : otherExposureUsdt
        const postRisk = this.risk.exceedsMergedHardRisk({
          symbol: p.symbol,
          side: p.side,
          mergedOpenQty: remAfter.toFixed(),
          mergedAvgEntryPrice: p.avgEntryPrice,
          pendingQty: pendQ.toFixed(),
          pendingEntryPrice: p.entryPrice ?? undefined,
          stopLossPrice: p.stopLossPrice,
          markPrice: postMarkPrice,
          otherSymbolExposureUsdt: postOtherExp,
        })
        if (postCtx.freshDataOk && !postRisk.exceeded && trimmed.gte(trimDec)) {
          this.clearRiskWatchdogInMemory(p)
          noticeMsg = `[看门狗精准削峰完成] ${p.symbol} AI 思考时限到期未处理，已仅削去超额仓位 ${trimmed.toFixed()}，保留合规主仓 ${remAfter.toFixed()}（目标安全量 ${safeQty}）并同步止损`
        } else {
          p.riskBreachReason = postRisk.reason || recheck.reason
          p.riskDecisionDeadlineAt = this.risk.config.aiDecisionTimeoutSec === 0 ? 0 : 1
          noticeMsg = `[看门狗削峰复核续试] ${p.symbol} 本次削减超额仓位 ${trimmed.toFixed()}/${trimDec.toFixed()}（状态 ${trimOrd.status}），复核仍需补减（${p.riskBreachReason}），保留当前仓位 ${remAfter.toFixed()} 止损保护，下一轮仅补减剩余超额差额`
        }
        p.lastError = noticeMsg
        p.status = 'PROTECTING'
        this.savePlan(p)
        needProtect = true
      } catch (trimErr) {
        this.handleMcpExtraVerification(trimErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
        // Attempt immediate queryOrder verification of `trimCid` before leaving lock (`R8 P0-1`)!
        const qAfterErr = await port
          .queryOrder({ symbol: p.symbol, clientOrderId: trimCid, isAlgo: false })
          .catch(() => null)
        if (qAfterErr && new Decimal(qAfterErr.executedQty || '0').gt(0)) {
          const trimReason = flattenAll ? 'WATCHDOG_UNSAFE_MINQTY_FLATTENED' : 'WATCHDOG_EXCESS_TRIMMED'
          const { delta: settledDelta, orphanPending } = await this.settleTrackedReduceOrderInLock(
            p,
            trimCid,
            qAfterErr,
            port,
            liveMarkPrice,
            trimReason,
            undefined,
            false,
            true,
          )
          const trimmed = Decimal.max(
            settledDelta,
            Decimal.min(openQ, Decimal.max(0, new Decimal(qAfterErr.executedQty || '0'))),
          )
          const trimPx = Number(qAfterErr.avgPrice) > 0 ? Number(qAfterErr.avgPrice) : liveMarkPrice
          const remAfter = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
          if (remAfter.lte(0)) {
            this.clearRiskWatchdogInMemory(p)
            if (orphanPending) {
              p.status = 'EMERGENCY_CLOSING'
              p.lastError = '看门狗已平清全部超限仓位，正在清理遗留保护条件单'
              needEmergency = true
            }
            this.savePlan(p)
            noticeMsg = `[看门狗超限托底平清] ${p.symbol} 超限思考窗口到期且最小保留手数仍超红线，已减仓 ${trimmed.toFixed()} 平清`
            noticeSnap = { ...p }
          } else {
            const postCtx = await this.computeOtherSymbolExposureUsdt(
              port,
              p.accountKey,
              p.symbol,
              p.side,
              trimPx > 0 ? trimPx : liveMarkPrice,
            )
            const postMarkPrice = postCtx.liveMarkPrice > 0 ? postCtx.liveMarkPrice : trimPx > 0 ? trimPx : liveMarkPrice
            const postOtherExp = postCtx.freshDataOk ? postCtx.otherExposureUsdt : otherExposureUsdt
            const postRisk = this.risk.exceedsMergedHardRisk({
              symbol: p.symbol,
              side: p.side,
              mergedOpenQty: remAfter.toFixed(),
              mergedAvgEntryPrice: p.avgEntryPrice,
              pendingQty: pendQ.toFixed(),
              pendingEntryPrice: p.entryPrice ?? undefined,
              stopLossPrice: p.stopLossPrice,
              markPrice: postMarkPrice,
              otherSymbolExposureUsdt: postOtherExp,
            })
            if (postCtx.freshDataOk && !postRisk.exceeded && trimmed.gte(trimDec)) {
              this.clearRiskWatchdogInMemory(p)
              noticeMsg = `[看门狗精准削峰完成] ${p.symbol} AI 思考时限到期未处理，已仅削去超额仓位 ${trimmed.toFixed()}，保留合规主仓 ${remAfter.toFixed()}（目标安全量 ${safeQty}）并同步止损`
            } else {
              p.riskBreachReason = postRisk.reason || recheck.reason
              p.riskDecisionDeadlineAt = this.risk.config.aiDecisionTimeoutSec === 0 ? 0 : 1
              noticeMsg = `[看门狗削峰复核续试] ${p.symbol} 本次削减超额仓位 ${trimmed.toFixed()}/${trimDec.toFixed()}（状态 ${qAfterErr.status}），复核仍需补减（${p.riskBreachReason}），保留当前仓位 ${remAfter.toFixed()} 止损保护，下一轮仅补减剩余超额差额`
            }
            p.lastError = noticeMsg
            p.status = 'PROTECTING'
            this.savePlan(p)
            needProtect = true
          }
        } else {
          p.lastError = `看门狗精准削峰暂时受阻 (${sanitizeMessage(String(trimErr))})，原全量止损继续有效，等待下一轮先回查确认后再决定是否补减`
          this.savePlan(p)
        }
      }
    })

    if (needEmergency) {
      if (noticeSnap && noticeMsg) this.emitCriticalNotice(noticeSnap, noticeMsg, 'PLAN_WATCHDOG_FLATTENED')
      await this.retryEmergencyClose(planId, port, false)
    } else if (needProtect) {
      await this.ensureProtection(planId, port, {
        ...(noticeMsg ? { criticalAlert: noticeMsg } : {}),
        suppressEntryWake: !entryAddedFill,
      })
    } else if (noticeSnap && noticeMsg) {
      this.emitCriticalNotice(noticeSnap, noticeMsg, 'PLAN_WATCHDOG_FLATTENED')
    }
  }

  private async applyEntryAckOrEvent(
    planId: string,
    order: UmOrder,
    port: UmExecutionPort,
    opts?: {
      allowReviveFromTerminal?: boolean
      criticalAlert?: string
      liveEvent?: UmOrderEvent
      paperCumOrderFee?: number
      isInitialPlacementAck?: boolean
      isLeadSyncToolCall?: boolean
    },
  ): Promise<boolean> {
    let shouldProtect = false
    let shouldRetryEmergency = false
    let needDrainHandoffs = false
    let needVerifyRevivedRisk = false
    let fillIncreased = false
    let fillPushSnap: { p: TradePlanRecord; role: 'ENTRY' | 'ADD'; sliceQty: string; slicePx: number } | null = null
    let cancelPushSnap: { p: TradePlanRecord; role: 'ENTRY' | 'ADD'; qty: string } | null = null
    let partialRemainderCancelSnap: { p: TradePlanRecord; prevTargetQty: string; status: string } | null = null
    let criticalReviveAlert: string | undefined = opts?.criticalAlert
    let planSymbol = order.symbol

    await this.withPlanLock(planId, async () => {
      const p = this.getPlan(planId)
      if (!p) return
      planSymbol = p.symbol

      const cid = String(order.clientOrderId || '').trim()
      const oid = String(order.orderId || '').trim()
      let ordRow = this.findPlanOrder(p.accountKey, p.symbol, cid, oid)

      if (!ordRow) {
        // Lazily register ONLY if it matches the plan's current entryClientId; reject unknown foreign order IDs
        if (cid && p.entryClientId && cid !== p.entryClientId) {
          return
        }
        const effCid = cid || p.entryClientId
        if (!effCid) return
        this.registerPlanOrder({
          accountKey: p.accountKey,
          clientOrderId: effCid,
          orderId: oid || p.entryOrderId || undefined,
          planId: p.planId,
          symbol: p.symbol,
          role: new Decimal(p.entryBaseFilledQty || '0').gt(0) ? 'ADD' : 'ENTRY',
          side: p.side === 'LONG' ? 'BUY' : 'SELL',
          origQty: p.targetQty,
        })
        ordRow = this.findPlanOrder(p.accountKey, p.symbol, effCid, oid)!
      } else if (ordRow.planId !== p.planId) {
        return
      }

      const prevOrdExec = Decimal.max(0, new Decimal(ordRow.execQty || '0'))
      const rawNewExec = Decimal.max(0, new Decimal(order.executedQty || '0'))
      // Monotonic progress guard: NEVER regress processed progress on out-of-order smaller cumulative reports!
      const effOrdExec = Decimal.max(prevOrdExec, rawNewExec)
      const sliceDelta = Decimal.max(0, effOrdExec.minus(prevOrdExec))

      const hasRealEntryAvg =
        Number(order.avgPrice) > 0 || (order.cumQuote != null && Number(order.cumQuote) > 0 && rawNewExec.gt(0))
      let realEntryAvg =
        Number(order.avgPrice) > 0
          ? Number(order.avgPrice)
          : order.cumQuote != null && Number(order.cumQuote) > 0 && rawNewExec.gt(0)
            ? Number(new Decimal(order.cumQuote).div(rawNewExec).toFixed(8))
            : 0
      const mktSnapMark = Number(p.marketSnapshot?.markPrice || 0)
      const fallbackPx =
        Number(order.price) > 0 ? Number(order.price) : (p.entryPrice || p.avgEntryPrice || mktSnapMark || 0)
      const prevCumQuote = Decimal.max(0, new Decimal(ordRow.cumQuote || '0'))
      let nextCumQuote = prevCumQuote
      let nextEntryPriceVerified = ordRow.priceVerified
      let lateEntryQuoteCorrection = new Decimal(0)

      const now = Date.now()
      this.store.db.exec('BEGIN')
      try {
        let nextFeeExact = Decimal.max(0, new Decimal(ordRow.feeExact || '0'))
        let nextFillQuoteSum = Decimal.max(0, new Decimal(ordRow.fillQuoteSum || '0'))
        let nextFillQuoteQty = Decimal.max(0, new Decimal(ordRow.fillQuoteQty || '0'))
        if (p.env === 'live' && Array.isArray(order.fills) && order.fills.length > 0) {
          for (const f of order.fills) {
            const cl = this.claimLiveTradeSlice(planId, {
              env: 'live',
              accountKey: p.accountKey,
              symbol: p.symbol,
              orderId: oid || ordRow.orderId,
              clientOrderId: ordRow.clientOrderId,
              tradeId: f.tradeId,
              status: 'FILLED',
              executedQty: effOrdExec.toFixed(),
              lastFilledQty: f.qty,
              lastFilledPrice: f.price,
              sliceQuoteQty: f.quoteQty,
              feeUsdt: f.feeUsdt,
              realizedPnl: f.realizedPnl,
              hasExplicitPnl: f.hasExplicitPnl,
            })
            if (cl.claimed) {
              nextFeeExact = nextFeeExact.plus(cl.feeDec)
              if (cl.quoteDec.gt(0) && cl.quoteQtyDec.gt(0)) {
                nextFillQuoteSum = nextFillQuoteSum.plus(cl.quoteDec)
                nextFillQuoteQty = nextFillQuoteQty.plus(cl.quoteQtyDec)
              }
            }
          }
        } else if (opts?.liveEvent && p.env === 'live') {
          const inferredEntrySliceQty =
            opts.liveEvent.lastFilledQty && Number(opts.liveEvent.lastFilledQty) > 0
              ? opts.liveEvent.lastFilledQty
              : sliceDelta.gt(0) && prevOrdExec.lte(0)
                ? sliceDelta.toFixed()
                : '0'
          const cl = this.claimLiveTradeSlice(planId, {
            env: 'live',
            accountKey: p.accountKey,
            symbol: p.symbol,
            orderId: oid || opts.liveEvent.orderId || ordRow.orderId,
            clientOrderId: opts.liveEvent.clientOrderId || ordRow.clientOrderId,
            tradeId: opts.liveEvent.tradeId,
            status: opts.liveEvent.status,
            executedQty: opts.liveEvent.executedQty,
            lastFilledQty: inferredEntrySliceQty,
            lastFilledPrice: opts.liveEvent.lastFilledPrice,
            feeUsdt: opts.liveEvent.feeUsdt,
            realizedPnl: opts.liveEvent.realizedPnl,
            hasExplicitPnl: opts.liveEvent.hasExplicitPnl,
          })
          if (cl.claimed) {
            nextFeeExact = nextFeeExact.plus(cl.feeDec)
            if (cl.quoteDec.gt(0) && cl.quoteQtyDec.gt(0)) {
              nextFillQuoteSum = nextFillQuoteSum.plus(cl.quoteDec)
              nextFillQuoteQty = nextFillQuoteQty.plus(cl.quoteQtyDec)
            }
          }
        } else {
          const cumFee = Decimal.max(
            new Decimal(String(opts?.paperCumOrderFee || 0)),
            new Decimal(String(order.feeUsdt || 0)),
          )
          if (cumFee.gt(nextFeeExact)) nextFeeExact = cumFee
        }
        const nextOrdFee = Number(nextFeeExact.toFixed(6))
        const feeAdd = Number((nextOrdFee - ordRow.feeUsdt).toFixed(6))

        const hasCompleteEntrySlicedQuote =
          effOrdExec.gt(0) && nextFillQuoteQty.eq(effOrdExec) && nextFillQuoteSum.gt(0)
        if (hasCompleteEntrySlicedQuote) {
          realEntryAvg = Number(nextFillQuoteSum.div(effOrdExec).toFixed(8))
          if (sliceDelta.lte(0)) {
            lateEntryQuoteCorrection = nextFillQuoteSum.minus(prevCumQuote)
          }
          nextCumQuote = nextFillQuoteSum
          nextEntryPriceVerified = true
        } else if (sliceDelta.gt(0)) {
          if (hasRealEntryAvg) {
            const targetCum =
              order.cumQuote != null && Number(order.cumQuote) > 0 && rawNewExec.eq(effOrdExec)
                ? new Decimal(order.cumQuote)
                : effOrdExec.mul(realEntryAvg)
            nextCumQuote = ordRow.priceVerified ? Decimal.max(prevCumQuote, targetCum) : targetCum
            nextEntryPriceVerified = true
          } else {
            nextCumQuote = prevCumQuote.plus(sliceDelta.mul(fallbackPx))
            nextEntryPriceVerified = false
          }
        } else if (hasRealEntryAvg && !ordRow.priceVerified && effOrdExec.gt(0) && rawNewExec.gte(effOrdExec)) {
          const targetCum =
            order.cumQuote != null && Number(order.cumQuote) > 0 && rawNewExec.eq(effOrdExec)
              ? new Decimal(order.cumQuote)
              : effOrdExec.mul(realEntryAvg)
          lateEntryQuoteCorrection = targetCum.minus(prevCumQuote)
          nextCumQuote = targetCum
          nextEntryPriceVerified = true
        }

        const ordCumAvg = hasCompleteEntrySlicedQuote || hasRealEntryAvg ? realEntryAvg : fallbackPx
        const sliceNotional = Decimal.max(0, nextCumQuote.minus(prevCumQuote))
        const sliceAvgPx =
          sliceDelta.gt(0) ? (sliceNotional.gt(0) ? Number(sliceNotional.div(sliceDelta).toFixed(8)) : ordCumAvg) : ordCumAvg
        const effEntryOrigQty =
          Number(ordRow.origQty) > 0
            ? ordRow.origQty
            : Number(order.origQty) > 0
              ? String(order.origQty)
              : String(p.targetQty || '0')
        const nextOrdStatus = this.resolveMonotonicOrderStatus(
          ordRow.status,
          order.status,
          effOrdExec,
          effEntryOrigQty,
        )

        this.store.db
          .prepare(
            `UPDATE quant_plan_orders
             SET order_id = CASE WHEN ? != '' THEN ? ELSE order_id END,
                 orig_qty = CASE WHEN CAST(orig_qty AS REAL) <= 0 AND CAST(? AS REAL) > 0 THEN ? ELSE orig_qty END,
                 exec_qty = ?,
                 cum_quote = ?,
                 fee_usdt = ?,
                 fee_exact = ?,
                 price_verified = ?,
                 fill_quote_sum = ?,
                 fill_quote_qty = ?,
                 status = ?,
                 updated_at = ?
             WHERE account_key = ? AND client_order_id = ?`,
          )
          .run(
            oid,
            oid,
            effEntryOrigQty,
            effEntryOrigQty,
            effOrdExec.toFixed(),
            nextCumQuote.toFixed(8),
            nextOrdFee,
            nextFeeExact.toFixed(8),
            nextEntryPriceVerified ? 1 : 0,
            nextFillQuoteSum.toFixed(8),
            nextFillQuoteQty.toFixed(),
            nextOrdStatus,
            now,
            p.accountKey,
            ordRow.clientOrderId,
          )

        if (TERMINAL_PLAN_STATES.has(p.status)) {
          if (
            opts?.allowReviveFromTerminal &&
            (p.status === 'REJECTED' || p.status === 'CANCELED' || p.status === 'CLOSED') &&
            sliceDelta.gt(0)
          ) {
            const activeSameSym = this.listPlans({
              env: p.env,
              accountKey: p.accountKey,
              symbol: p.symbol,
              activeOnly: true,
            })
            const conflictingActive = activeSameSym.find(
              (ap) => ap.planId !== p.planId && (!p.hedgeMode || ap.side === p.side),
            )
            const hasPendingHandoff = this.hasPendingHandoffOnSymbol(p.accountKey, p.symbol)

            if (conflictingActive || hasPendingHandoff) {
              const nextPlanFilled = Decimal.max(0, new Decimal(p.filledQty || '0')).plus(sliceDelta)
              p.filledQty = nextPlanFilled.toFixed()
              if (ordRow.clientOrderId === p.entryClientId) {
                p.entryOrderExecQty = effOrdExec.toFixed()
                if (ordCumAvg > 0) p.entryOrderAvgPrice = ordCumAvg
                p.entryOrderFeeUsdt = nextOrdFee
              }
              p.closeReason = 'LATE_FILL_HANDOFF_PENDING'
              p.lastError = `迟到成交 ${sliceDelta.toFixed()} 已登记原子移交队列，等待与当前实仓对账归并`
              this.savePlan(p)

              const handoffId = `${p.accountKey}:${ordRow.clientOrderId}:${prevOrdExec.toFixed()}->${effOrdExec.toFixed()}`
              this.store.db
                .prepare(
                  `INSERT OR IGNORE INTO quant_plan_handoffs (
                     handoff_id, env, account_key, symbol, source_plan_id, client_order_id,
                     side, delta_qty, slice_avg_price, fee_usdt, state, created_at, updated_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
                )
                .run(
                  handoffId,
                  p.env,
                  p.accountKey,
                  p.symbol,
                  p.planId,
                  ordRow.clientOrderId,
                  p.side,
                  sliceDelta.toFixed(),
                  sliceAvgPx > 0 ? sliceAvgPx : (p.entryPrice || p.avgEntryPrice || 0),
                  feeAdd,
                  now,
                  now,
                )
              this.store.db.exec('COMMIT')
              needDrainHandoffs = true
              fillIncreased = true
              return
            }

            // Standalone revival (no other active plan on symbol)
            const prevTerm = p.status
            const curOpen = prevTerm === 'CLOSED' ? new Decimal(0) : Decimal.max(0, new Decimal(p.filledQty || '0').minus(p.closedQty || '0'))
            if (prevTerm === 'CLOSED') {
              p.closedQty = p.filledQty
            }
            const nextOpen = curOpen.plus(sliceDelta)
            const effPx = sliceAvgPx > 0 ? sliceAvgPx : (p.entryPrice || p.avgEntryPrice || 0)
            if (effPx > 0 && nextOpen.gt(0)) {
              const comb = curOpen.mul(p.avgEntryPrice > 0 ? p.avgEntryPrice : effPx).plus(sliceDelta.mul(effPx))
              p.avgEntryPrice = Number(comb.div(nextOpen).toFixed(8))
            }
            const nextPlanFilled = Decimal.max(0, new Decimal(p.filledQty || '0')).plus(sliceDelta)
            p.filledQty = nextPlanFilled.toFixed()
            p.targetQty = Decimal.max(new Decimal(p.targetQty || '0'), nextPlanFilled).toFixed()
            if (ordRow.clientOrderId === p.entryClientId) {
              if (oid) p.entryOrderId = oid
              p.entryOrderExecQty = effOrdExec.toFixed()
              if (ordCumAvg > 0) p.entryOrderAvgPrice = ordCumAvg
              p.entryOrderFeeUsdt = nextOrdFee
            }
            if (feeAdd > 0) {
              p.feeUsdt = Number((p.feeUsdt + feeAdd).toFixed(6))
            }
            p.status = 'PROTECTING'
            p.closedAt = null
            p.closedDay = ''
            p.closeReason = ''
            p.reconcileMisses = 0
            p.lastExposureAddAt = now
            this.emptySnapCounts.delete(p.planId)
            criticalReviveAlert = `[迟到成交保护复活] ${p.symbol} 原已结束计划 (${prevTerm}) 收到交易所真实成交 ${sliceDelta.toFixed()}（当前净仓 ${nextOpen.toFixed()}），已自动复活计划并立即挂设止损 ${p.stopLossPrice}`
            p.lastError = criticalReviveAlert
            this.savePlan(p)
            this.store.db.exec('COMMIT')
            fillIncreased = true
            fillPushSnap = {
              p: { ...p },
              role: ordRow.role === 'ADD' ? 'ADD' : 'ENTRY',
              sliceQty: sliceDelta.toFixed(),
              slicePx: effPx,
            }
            shouldProtect = true
            needVerifyRevivedRisk = true
            return
          }

          let termPlanChanged = false
          if (feeAdd !== 0) {
            if (ordRow.clientOrderId === p.entryClientId) p.entryOrderFeeUsdt = nextOrdFee
            p.feeUsdt = Number(Math.max(0, p.feeUsdt + feeAdd).toFixed(6))
            termPlanChanged = true
          }
          if (!lateEntryQuoteCorrection.isZero()) {
            const totFilled = Decimal.max(0, new Decimal(p.filledQty || '0'))
            const prevAvgEntry = p.avgEntryPrice
            if (totFilled.gt(0) && p.avgEntryPrice > 0) {
              const adjNotional = totFilled.mul(p.avgEntryPrice).plus(lateEntryQuoteCorrection)
              if (adjNotional.gt(0)) {
                p.avgEntryPrice = Number(adjNotional.div(totFilled).toFixed(8))
              }
            } else if (realEntryAvg > 0) {
              p.avgEntryPrice = realEntryAvg
            }
            if (ordRow.clientOrderId === p.entryClientId && realEntryAvg > 0) {
              p.entryOrderAvgPrice = realEntryAvg
            }
            p.costVerifyPending = false
            if (p.status === 'CLOSED' && prevAvgEntry > 0 && p.avgEntryPrice !== prevAvgEntry) {
              const redRows = this.store.db
                .prepare(
                  `SELECT exec_qty, credited_qty, explicit_pnl_qty
                   FROM quant_plan_orders
                   WHERE account_key=? AND plan_id=? AND role IN ('CLOSE','TRIM','EMG','SL','TP')`,
                )
                .all(p.accountKey, p.planId) as Array<{
                exec_qty?: string
                credited_qty?: string
                explicit_pnl_qty?: string
              }>
              let nonExplicitClosedQty = new Decimal(0)
              for (const rr of redRows) {
                const ex = Decimal.max(0, new Decimal(String(rr.exec_qty || '0')))
                const cr = Decimal.max(0, new Decimal(String(rr.credited_qty || '0')))
                const epq = Decimal.max(0, new Decimal(String(rr.explicit_pnl_qty || '0')))
                if (cr.gt(0) && !(epq.gt(0) && epq.eq(ex) && cr.eq(ex))) {
                  nonExplicitClosedQty = nonExplicitClosedQty.plus(cr)
                }
              }
              if (nonExplicitClosedQty.gt(0)) {
                const entryDiff = new Decimal(p.avgEntryPrice).minus(prevAvgEntry)
                const pnlAdj =
                  p.side === 'LONG'
                    ? entryDiff.neg().mul(nonExplicitClosedQty)
                    : entryDiff.mul(nonExplicitClosedQty)
                p.realizedPnl = Number((p.realizedPnl + Number(pnlAdj.toFixed(6))).toFixed(6))
                p.mfeUsdt = Math.max(p.mfeUsdt, p.realizedPnl)
                p.maeUsdt = Math.min(p.maeUsdt, p.realizedPnl)
              }
            }
            termPlanChanged = true
          }
          if (termPlanChanged) {
            this.savePlan(p)
            if (p.status === 'CLOSED') this.mirror.syncClosedTradeRow(p)
          }
          this.store.db.exec('COMMIT')
          return
        }

        // Active plan branch
        const isCurrentEntryOrder = ordRow.clientOrderId === p.entryClientId
        if (isCurrentEntryOrder) {
          if (oid) p.entryOrderId = oid
          p.reconcileMisses = 0
          p.entryOrderFeeUsdt = nextOrdFee
        }
        if (p.execPolicy?.childEntries?.length) {
          const childRef = p.execPolicy.childEntries.find((c) => c.clientOrderId === ordRow.clientOrderId)
          if (childRef) {
            if (oid) childRef.orderId = oid
            childRef.status = nextOrdStatus
          }
        }
        if (feeAdd > 0) {
          p.feeUsdt = Number((p.feeUsdt + feeAdd).toFixed(6))
        }

        if (sliceDelta.gt(0)) {
          const curOpen = Decimal.max(0, new Decimal(p.filledQty || '0').minus(p.closedQty || '0'))
          const nextOpen = curOpen.plus(sliceDelta)
          const effPx = sliceAvgPx > 0 ? sliceAvgPx : (p.entryPrice || p.avgEntryPrice || 0)
          if (effPx > 0 && nextOpen.gt(0)) {
            const comb = curOpen.mul(p.avgEntryPrice > 0 ? p.avgEntryPrice : effPx).plus(sliceDelta.mul(effPx))
            p.avgEntryPrice = Number(comb.div(nextOpen).toFixed(8))
          }
          const nextTotalFilled = Decimal.max(0, new Decimal(p.filledQty || '0')).plus(sliceDelta)
          p.filledQty = nextTotalFilled.toFixed()
          if (nextTotalFilled.gt(p.targetQty || '0')) {
            p.targetQty = p.filledQty
          }
          if (nextTotalFilled.gte(p.targetQty || '0') && p.execPolicy?.smartEntry?.active) {
            p.execPolicy.smartEntry.active = false
          }
          if (p.tcaMetrics) {
            const liveMk = this.getLatestTick(p.symbol)?.markPrice || Number(p.marketSnapshot?.markPrice || 0)
            const filledSlicesCnt = p.execPolicy?.childEntries?.length
              ? p.execPolicy.childEntries.filter((c) => c.status === 'FILLED' || c.status === 'PARTIALLY_FILLED').length
              : 1
            updateFillTcaMetrics(p.tcaMetrics, p.side, p.avgEntryPrice, liveMk, Math.max(1, filledSlicesCnt), now)
            const wasRestingEntry =
              !opts?.isInitialPlacementAck &&
              (prevOrdExec.gt(0) ||
                ['NEW', 'PARTIALLY_FILLED'].includes(String(ordRow.status || '').toUpperCase()))
            this.recordOrderMakerTakerFill(p.tcaMetrics, sliceDelta, order, opts?.liveEvent, wasRestingEntry)
          }
          if (isCurrentEntryOrder) {
            p.entryOrderExecQty = effOrdExec.toFixed()
            if (ordCumAvg > 0) p.entryOrderAvgPrice = ordCumAvg
          }
          if (!nextEntryPriceVerified && p.entryType === 'MARKET') {
            p.costVerifyPending = true
          }
          p.lastExposureAddAt = now
          this.emptySnapCounts.delete(p.planId)
          fillIncreased = true
          fillPushSnap = {
            p: { ...p },
            role: ordRow.role === 'ADD' ? 'ADD' : 'ENTRY',
            sliceQty: sliceDelta.toFixed(),
            slicePx: effPx,
          }
        } else if (!lateEntryQuoteCorrection.isZero()) {
          const curOpen = Decimal.max(0, new Decimal(p.filledQty || '0').minus(p.closedQty || '0'))
          if (curOpen.gt(0) && p.avgEntryPrice > 0) {
            const adjNotional = curOpen.mul(p.avgEntryPrice).plus(lateEntryQuoteCorrection)
            if (adjNotional.gt(0)) {
              p.avgEntryPrice = Number(adjNotional.div(curOpen).toFixed(8))
            }
          } else if (curOpen.gt(0) && realEntryAvg > 0) {
            p.avgEntryPrice = realEntryAvg
          }
          if (isCurrentEntryOrder && realEntryAvg > 0) {
            p.entryOrderAvgPrice = realEntryAvg
          }
          p.costVerifyPending = false
        }

        const hasRemainingAlgoEntry =
          Boolean(p.execPolicy?.toxicityPaused) ||
          Boolean(p.execPolicy?.smartEntry?.active) ||
          Boolean(
            p.execPolicy?.childEntries?.some(
              (c) =>
                c.clientOrderId !== ordRow.clientOrderId &&
                !['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED', 'NOT_FOUND'].includes(String(c.status || '').toUpperCase()),
            ),
          )
        const isTrackedChildOrCurrent =
          isCurrentEntryOrder || Boolean(p.execPolicy?.childEntries?.some((c) => c.clientOrderId === ordRow.clientOrderId))

        const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (p.status === 'EMERGENCY_CLOSING') {
          // Monotonic absorbing state: NEVER downgrade EMERGENCY_CLOSING!
          if (fillIncreased) shouldRetryEmergency = true
        } else if (openExposure.gt(0) && p.status !== 'CLOSED') {
          if (
            isTrackedChildOrCurrent &&
            !hasRemainingAlgoEntry &&
            ['CANCELED', 'EXPIRED'].includes(nextOrdStatus) &&
            new Decimal(p.filledQty).lt(p.targetQty)
          ) {
            const prevTarget = p.targetQty
            p.targetQty = p.filledQty
            if (!opts?.isLeadSyncToolCall) {
              partialRemainderCancelSnap = { p: { ...p }, prevTargetQty: prevTarget, status: nextOrdStatus }
            }
          }
          const slNeedsSync = !p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(openExposure)
          const tpNeedsSync = p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty || '0').eq(openExposure))
          if (p.status !== 'PROTECTED' || slNeedsSync || tpNeedsSync) {
            p.status = 'PROTECTING'
            shouldProtect = true
          }
        } else if (
          new Decimal(p.filledQty).lte(0) &&
          isTrackedChildOrCurrent &&
          !hasRemainingAlgoEntry &&
          ['CANCELED', 'EXPIRED', 'REJECTED'].includes(nextOrdStatus)
        ) {
          p.status = 'CANCELED'
          p.closeReason = 'ENTRY_' + nextOrdStatus
          p.closedDay = utc8DayKey(now)
          p.closedAt = now
          this.clearRiskWatchdogInMemory(p)
          this.mirror.appendJsonl('trades.jsonl', p)
          cancelPushSnap = {
            p: { ...p },
            role: ordRow.role === 'ADD' ? 'ADD' : 'ENTRY',
            qty: p.targetQty,
          }
        } else if (p.status === 'REGISTERED' || p.status === 'RECONCILING') {
          p.status = 'ENTRY_WORKING'
        }
        this.savePlan(p)
        this.store.db.exec('COMMIT')
      } catch (e) {
        this.store.db.exec('ROLLBACK')
        throw e
      }
    })

    if (fillPushSnap) {
      const fp: { p: TradePlanRecord; role: 'ENTRY' | 'ADD'; sliceQty: string; slicePx: number } = fillPushSnap
      this.emitEntryFillPush(fp.p, fp.role, fp.sliceQty, fp.slicePx)
    }
    if (cancelPushSnap) {
      const cp: { p: TradePlanRecord; role: 'ENTRY' | 'ADD'; qty: string } = cancelPushSnap
      this.emitOrderHangCancelPush(cp.p, 'canceled', cp.role, cp.qty, cp.p.entryPrice, cp.p.closeReason)
      if (!opts?.isLeadSyncToolCall) {
        this.emitTerminalWakeupOnce(cp.p, {
          priority: 'TRADE',
          summary: `${cp.p.symbol} ${cp.p.side} 入场委托已撤销或失效 (${cp.p.closeReason})，当前零成交已结清`,
          detail: {
            event: 'PLAN_ENTRY_CANCELED',
            planId: cp.p.planId,
            symbol: cp.p.symbol,
            side: cp.p.side,
            reason: cp.p.closeReason,
            filledQty: cp.p.filledQty,
          },
        })
      }
    }
    if (partialRemainderCancelSnap) {
      const pr: { p: TradePlanRecord; prevTargetQty: string; status: string } = partialRemainderCancelSnap
      this.onWakeNotice?.({
        env: pr.p.env,
        accountKey: pr.p.accountKey,
        sessionId: pr.p.sessionId,
        priority: 'TRADE',
        summary: `${pr.p.symbol} ${pr.p.side} 部分成交 (${pr.p.filledQty}/${pr.prevTargetQty}) 后剩余入场挂单已撤销 (${pr.status})，存量仓位继续受止损保护`,
        detail: {
          event: 'PLAN_PARTIAL_REMAINDER_CANCELED',
          planId: pr.p.planId,
          symbol: pr.p.symbol,
          side: pr.p.side,
          filledQty: pr.p.filledQty,
          previousTargetQty: pr.prevTargetQty,
          reason: 'ENTRY_REMAINDER_' + pr.status,
        },
      })
    }
    if (needDrainHandoffs) {
      await this.drainPendingHandoffs(port, planSymbol)
      return true
    }
    if (needVerifyRevivedRisk) {
      criticalReviveAlert = await this.verifyAndSyncPostReviveRisk(planId, port, criticalReviveAlert)
    }
    if (shouldRetryEmergency) {
      await this.retryEmergencyClose(planId, port, false)
    } else if (shouldProtect) {
      await this.ensureProtection(planId, port, {
        ...(criticalReviveAlert ? { criticalAlert: criticalReviveAlert } : {}),
        isLeadSyncToolCall: opts?.isLeadSyncToolCall,
      })
    }
    return fillIncreased
  }

  private assertValidProtectionAck(order: UmOrder, label: string) {
    check(
      order &&
        typeof order.orderId === 'string' &&
        order.orderId.trim().length > 0 &&
        !INVALID_PROTECTION_STATES.has(String(order.status || '').toUpperCase()),
      `${label}返回无效状态或空订单号 (${order?.status || 'UNKNOWN'})`,
    )
  }

  // Persist alongside the plan. An old entry acknowledgement is not proof of current exposure.
  private markProtectionPending(p: TradePlanRecord, status: string) {
    if (p.marketSnapshot.protectionPending) {
      if (INVALID_PROTECTION_STATES.has(status) && p.marketSnapshot.protectionPending !== status) {
        p.marketSnapshot.protectionPending = status
        this.savePlan(p)
      }
      return
    }
    p.marketSnapshot.protectionPending = status
    p.status = 'PROTECTING'
    p.lastError = '原止损已失效，保护待核实，暂停加仓'
    this.savePlan(p)
    this.emitCriticalNotice(p, p.symbol + ' ' + p.lastError, 'PLAN_PROTECTION_UNVERIFIED')
  }

  private async ensureProtection(
    planId: string,
    port: UmExecutionPort,
    opts?: {
      criticalAlert?: string
      verified?: () => boolean
      isLeadSyncToolCall?: boolean
      suppressEntryWake?: boolean
    },
  ) {
    let triggerEmergency = false
    await this.withPlanLock(planId, async () => {
      const p = this.getPlan(planId)
      if (!p || TERMINAL_PLAN_STATES.has(p.status) || p.status === 'EMERGENCY_CLOSING') return
      if (opts?.verified && !opts.verified()) return
      if (p.marketSnapshot.protectionPending && !opts?.verified) return
      const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
      if (openExposure.lte(0)) return

      if (p.pendingCancelOrders.length > 0) {
        await this.drainPendingCancels(p, port)
      }

      const exitSide: 'BUY' | 'SELL' = p.side === 'LONG' ? 'SELL' : 'BUY'
      const posSide = p.hedgeMode ? p.side : 'BOTH'

      // R8 P0-4 Step A: Adopt or deduplicate any pre-persisted `PENDING_SUBMIT` / `NEW` SL/TP orders from an interrupted prior run
      // BEFORE deciding whether to place a new protection order — prevents `2 × 0.010` duplicate stop-losses after crash-restart!
      const preRegProtRows = this.store.db
        .prepare(
          `SELECT * FROM quant_plan_orders
           WHERE account_key=? AND plan_id=? AND role IN ('SL','TP') AND status IN ('PENDING_SUBMIT','NEW')
           ORDER BY created_at DESC`,
        )
        .all(p.accountKey, p.planId)
        .map((r) => this.rowToPlanOrder(r))

      for (const row of preRegProtRows) {
        if ((row.role === 'SL' && row.clientOrderId === p.slClientId) || (row.role === 'TP' && row.clientOrderId === p.tpClientId)) {
          continue
        }
        let qProt: UmOrder | null = null
        let qProtOk = false
        try {
          qProt = await port.queryOrder({
            symbol: p.symbol,
            clientOrderId: row.clientOrderId,
            orderId: row.orderId || undefined,
            isAlgo: true,
          })
          qProtOk = true
        } catch {
          qProtOk = false
        }
        if (!qProtOk) continue
        if (!qProt) {
          this.updatePlanOrderStatusMonotonic(p.accountKey, row.clientOrderId, 'NOT_FOUND')
          continue
        }
        const qSt = String(qProt.status || '').toUpperCase()
        this.updatePlanOrderStatusMonotonic(p.accountKey, row.clientOrderId, qSt || 'NEW', qProt.orderId)

        const isLiveAlgo = Boolean(qProt.orderId) && (qSt === 'NEW' || IN_FLIGHT_ALGO_STATES.has(qSt))
        if (!isLiveAlgo) continue

        const qtyMatches = new Decimal(qProt.origQty || '0').eq(openExposure)
        if (row.role === 'SL') {
          const slCurrentlyValid = Boolean(p.slOrderId) && new Decimal(p.slCoveredQty || '0').eq(openExposure)
          const pxMatches = Math.abs(Number(qProt.stopPrice || 0) - p.stopLossPrice) < 1e-8
          if (!slCurrentlyValid && qtyMatches && pxMatches) {
            const oldSlCid = p.slClientId
            const oldSlId = p.slOrderId
            p.slClientId = qProt.clientOrderId || row.clientOrderId
            p.slOrderId = qProt.orderId
            p.slCoveredQty = openExposure.toFixed()
            p.lastProtectedAt = Date.now()
            delete p.marketSnapshot.protectionPending
            this.savePlan(p)
            if (oldSlCid && oldSlCid !== p.slClientId) {
              await this.cancelAndTrackProtection(p, port, { clientOrderId: oldSlCid, orderId: oldSlId, isAlgo: true })
              this.savePlan(p)
            }
          } else {
            await this.cancelAndTrackProtection(p, port, { clientOrderId: row.clientOrderId, orderId: qProt.orderId, isAlgo: true })
            this.updatePlanOrderStatusMonotonic(p.accountKey, row.clientOrderId, 'CANCELED', qProt.orderId)
            this.savePlan(p)
          }
        } else if (row.role === 'TP' && p.takeProfitPrice != null) {
          const tpCurrentlyValid = Boolean(p.tpOrderId) && new Decimal(p.tpCoveredQty || '0').eq(openExposure)
          const pxMatches = Math.abs(Number(qProt.stopPrice || 0) - p.takeProfitPrice) < 1e-8
          if (!tpCurrentlyValid && qtyMatches && pxMatches) {
            const oldTpCid = p.tpClientId
            const oldTpId = p.tpOrderId
            p.tpClientId = qProt.clientOrderId || row.clientOrderId
            p.tpOrderId = qProt.orderId
            p.tpCoveredQty = openExposure.toFixed()
            this.savePlan(p)
            if (oldTpCid && oldTpCid !== p.tpClientId) {
              await this.cancelAndTrackProtection(p, port, { clientOrderId: oldTpCid, orderId: oldTpId, isAlgo: true })
              this.savePlan(p)
            }
          } else {
            await this.cancelAndTrackProtection(p, port, { clientOrderId: row.clientOrderId, orderId: qProt.orderId, isAlgo: true })
            this.updatePlanOrderStatusMonotonic(p.accountKey, row.clientOrderId, 'CANCELED', qProt.orderId)
            this.savePlan(p)
          }
        } else {
          await this.cancelAndTrackProtection(p, port, { clientOrderId: row.clientOrderId, orderId: qProt.orderId, isAlgo: true })
          this.updatePlanOrderStatusMonotonic(p.accountKey, row.clientOrderId, 'CANCELED', qProt.orderId)
          this.savePlan(p)
        }
      }

      if (opts?.verified && !opts.verified()) return
      delete p.marketSnapshot.protectionPending
      const needsSl = !p.slOrderId || !new Decimal(p.slCoveredQty).eq(openExposure)
      const needsTp = p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty).eq(openExposure))

      if (!needsSl && !needsTp) {
        if (p.status === 'PROTECTING') {
          if (opts?.verified && p.lastError.includes('保护待核实')) p.lastError = ''
          p.status = 'PROTECTED'
        }
        this.savePlan(p)
        // R6-07: Never skip a pending CRITICAL alert when protection quantities happen to match openExposure already!
        if (opts?.criticalAlert) {
          this.emitCriticalNotice(p, opts.criticalAlert)
        }
        return
      }

      try {
        if (needsSl) {
          const oldSlClientId = p.slClientId
          const oldSlOrderId = p.slOrderId
          const newSlClientId = makeClientId('dshSL')
          // R8 P0-4 Step B: Pre-persist `newSlClientId` BEFORE awaiting `placeProtectionOrder`!
          this.registerPlanOrder({
            accountKey: p.accountKey,
            clientOrderId: newSlClientId,
            planId: p.planId,
            symbol: p.symbol,
            role: 'SL',
            side: exitSide,
            origQty: openExposure.toFixed(),
            status: 'PENDING_SUBMIT',
          })

          let slOrder: UmOrder
          try {
            slOrder = await port.placeProtectionOrder({
              symbol: p.symbol,
              side: exitSide,
              positionSide: posSide,
              hedgeMode: p.hedgeMode,
              type: 'STOP_MARKET',
              triggerPrice: String(p.stopLossPrice),
              quantity: openExposure.toFixed(),
              clientAlgoId: newSlClientId,
            })
          } catch (rawSlErr) {
            if (!(rawSlErr instanceof ExchangeError && rawSlErr.definite)) {
              let qSl: UmOrder | null = null
              let qOk = false
              try {
                qSl = await port.queryOrder({ symbol: p.symbol, clientOrderId: newSlClientId, isAlgo: true })
                qOk = true
              } catch {
                qOk = false
              }
              const qSt = String(qSl?.status || '').toUpperCase()
              if (qSl && qSl.orderId && (qSt === 'NEW' || IN_FLIGHT_ALGO_STATES.has(qSt))) {
                // Exchange ALREADY accepted the STOP_MARKET before HTTP timed out -> adopt it and DO NOT emergency-flatten!
                slOrder = qSl
              } else {
                if (!qOk) {
                  // Execution status unknown while network unreachable -> track `newSlClientId` so `retryEmergencyClose` cleans up any orphan SL!
                  this.enqueuePendingCancel(p, { clientOrderId: newSlClientId, isAlgo: true })
                } else {
                  this.updatePlanOrderStatusMonotonic(p.accountKey, newSlClientId, 'REJECTED')
                }
                throw rawSlErr
              }
            } else {
              this.updatePlanOrderStatusMonotonic(p.accountKey, newSlClientId, 'REJECTED')
              throw rawSlErr
            }
          }

          // P0-9: Strictly verify valid orderId and active status before replacing old SL!
          this.assertValidProtectionAck(slOrder, '止损单')
          p.slClientId = slOrder.clientOrderId || newSlClientId
          p.slOrderId = slOrder.orderId
          p.slCoveredQty = openExposure.toFixed()
          p.lastProtectedAt = Date.now()
          this.savePlan(p)
          this.updatePlanOrderStatusMonotonic(
            p.accountKey,
            p.slClientId,
            String(slOrder.status || 'NEW').toUpperCase(),
            p.slOrderId,
          )

          if (oldSlClientId && oldSlClientId !== p.slClientId) {
            await this.cancelAndTrackProtection(p, port, {
              clientOrderId: oldSlClientId,
              orderId: oldSlOrderId,
              isAlgo: true,
            })
            this.updatePlanOrderStatusMonotonic(p.accountKey, oldSlClientId, 'CANCELED', oldSlOrderId)
            this.savePlan(p)
          }
        }

        if (needsTp && p.takeProfitPrice != null) {
          const oldTpClient = p.tpClientId
          const oldTpId = p.tpOrderId
          const newTpClient = makeClientId('dshTP')
          this.registerPlanOrder({
            accountKey: p.accountKey,
            clientOrderId: newTpClient,
            planId: p.planId,
            symbol: p.symbol,
            role: 'TP',
            side: exitSide,
            origQty: openExposure.toFixed(),
            status: 'PENDING_SUBMIT',
          })
          try {
            let tpOrder: UmOrder
            try {
              tpOrder = await port.placeProtectionOrder({
                symbol: p.symbol,
                side: exitSide,
                positionSide: posSide,
                hedgeMode: p.hedgeMode,
                type: 'TAKE_PROFIT_MARKET',
                triggerPrice: String(p.takeProfitPrice),
                quantity: openExposure.toFixed(),
                clientAlgoId: newTpClient,
              })
            } catch (rawTpErr) {
              if (!(rawTpErr instanceof ExchangeError && rawTpErr.definite)) {
                let qTp: UmOrder | null = null
                let qTpOk = false
                try {
                  qTp = await port.queryOrder({ symbol: p.symbol, clientOrderId: newTpClient, isAlgo: true })
                  qTpOk = true
                } catch {
                  qTpOk = false
                }
                const qTpSt = String(qTp?.status || '').toUpperCase()
                if (qTp && qTp.orderId && (qTpSt === 'NEW' || IN_FLIGHT_ALGO_STATES.has(qTpSt))) {
                  tpOrder = qTp
                } else {
                  if (!qTpOk) this.enqueuePendingCancel(p, { clientOrderId: newTpClient, isAlgo: true })
                  else {
                    this.updatePlanOrderStatusMonotonic(p.accountKey, newTpClient, 'REJECTED')
                  }
                  throw rawTpErr
                }
              } else {
                this.updatePlanOrderStatusMonotonic(p.accountKey, newTpClient, 'REJECTED')
                throw rawTpErr
              }
            }
            this.assertValidProtectionAck(tpOrder, '止盈单')
            p.tpClientId = tpOrder.clientOrderId || newTpClient
            p.tpOrderId = tpOrder.orderId
            p.tpCoveredQty = openExposure.toFixed()
            this.savePlan(p)
            this.updatePlanOrderStatusMonotonic(
              p.accountKey,
              p.tpClientId,
              String(tpOrder.status || 'NEW').toUpperCase(),
              p.tpOrderId,
            )
            if (oldTpClient && oldTpClient !== p.tpClientId) {
              await this.cancelAndTrackProtection(p, port, {
                clientOrderId: oldTpClient,
                orderId: oldTpId,
                isAlgo: true,
              })
              this.updatePlanOrderStatusMonotonic(p.accountKey, oldTpClient, 'CANCELED', oldTpId)
              this.savePlan(p)
            }
          } catch (tpErr) {
            this.handleMcpExtraVerification(tpErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
            p.lastError = '止盈单设置告警（止损已生效）· ' + sanitizeMessage(String(tpErr))
          }
        }

        p.status = 'PROTECTED'
        if (!needsTp) p.lastError = ''
        this.savePlan(p)

        if (opts?.criticalAlert) {
          this.onAlert?.(opts.criticalAlert)
          this.emitRiskAlertPush(p.env, p.symbol, `reattach:${p.planId}`, opts.criticalAlert)
          this.onWakeNotice?.({
            env: p.env,
            accountKey: p.accountKey,
            sessionId: p.sessionId,
            priority: 'CRITICAL',
            summary: opts.criticalAlert,
            detail: {
              event: 'PLAN_PROTECTION_REATTACHED',
              planId: p.planId,
              symbol: p.symbol,
              side: p.side,
              filledQty: p.filledQty,
              closedQty: p.closedQty,
              stopLossPrice: p.stopLossPrice,
              slCoveredQty: p.slCoveredQty,
              tpCoveredQty: p.tpCoveredQty,
              strategyId: p.strategyId,
              strategyVersion: p.strategyVersion,
            },
          })
        } else if (p.wakeOnFill && !opts?.suppressEntryWake) {
          const initialSyncFill = Boolean(opts?.isLeadSyncToolCall || this.inSyncLeadOpenPlans.has(p.planId))
          const isFullFill = new Decimal(p.filledQty || '0').gte(p.targetQty || '0')
          this.onWakeNotice?.({
            env: p.env,
            accountKey: p.accountKey,
            sessionId: p.sessionId,
            priority: 'TRADE',
            summary: `${p.symbol} ${p.side} 入场成交 ${p.filledQty} @ ${p.avgEntryPrice} · 止损 ${p.stopLossPrice} 已自动生效`,
            detail: {
              event: 'PLAN_PROTECTED',
              planId: p.planId,
              symbol: p.symbol,
              side: p.side,
              filledQty: p.filledQty,
              targetQty: p.targetQty,
              isFullFill,
              initialSyncFill,
              avgEntryPrice: p.avgEntryPrice,
              stopLossPrice: p.stopLossPrice,
              takeProfitPrice: p.takeProfitPrice,
              slCoveredQty: p.slCoveredQty,
              tpCoveredQty: p.tpCoveredQty,
              strategyId: p.strategyId,
              strategyVersion: p.strategyVersion,
            },
          })
          if (!initialSyncFill) {
            try {
              this.onPlanLifecycleBootstrap?.({ ...p }, 'protected')
            } catch {}
          }
        }
      } catch (slErr) {
        // P0-8c: If placing protection hits MCP -32042 extra verification, immediately freeze autonomous new entries!
        this.handleMcpExtraVerification(slErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
        const errMsg = sanitizeMessage(String((slErr as Error).message || slErr))
        p.status = 'EMERGENCY_CLOSING'
        p.lastError = '止损单挂设失败，触发本地紧急市价平仓兜底 · ' + errMsg
        this.savePlan(p)
        const emgMsg = `[紧急风控] ${p.symbol} 止损单提交失败（${errMsg}），正在自动执行市价平仓保护！`
        this.onAlert?.(emgMsg)
        this.emitRiskAlertPush(p.env, p.symbol, `sl_fail:${p.planId}`, emgMsg)
        triggerEmergency = true
      }
    })

    if (triggerEmergency) {
      await this.retryEmergencyClose(planId, port, true)
    }
  }

  /**
   * P0-1 & P0-3c: Self-healing Emergency Close executor.
   * Only settles the ACTUAL executedQty of the reduce order and only cancels protective orders / marks CLOSED
   * once remaining open exposure reaches 0!
   */
  private async retryEmergencyClose(planId: string, port: UmExecutionPort, isInitial = false) {
    await this.withPlanLock(planId, async () => {
      const p = this.getPlan(planId)
      if (!p || p.status !== 'EMERGENCY_CLOSING') return

      let entryCancelPending = false
      if (new Decimal(p.filledQty).lt(p.targetQty)) {
        const entryRes = await this.cancelAllWorkingEntriesSoftInLock(p, port, { enqueueOnFail: false })
        if (!entryRes.allOk) {
          entryCancelPending = true
        }
      }

      // Cancel any pre-existing working LIMIT close order before sending emergency market flatten!
      let closeCancelPending = false
      if (p.closeClientId) {
        const prevCloseRes = await this.cancelOrderVerified(
          port,
          {
            symbol: p.symbol,
            clientOrderId: p.closeClientId,
            orderId: p.closeOrderId || undefined,
            isAlgo: false,
          },
          p,
        )
        if (prevCloseRes.order) {
          const fallbackPx = Number(prevCloseRes.order.price) > 0 ? Number(prevCloseRes.order.price) : p.stopLossPrice
          this.applyReduceOrderLedgerSync(
            p,
            {
              clientOrderId: p.closeClientId,
              orderId: prevCloseRes.order.orderId || p.closeOrderId,
              role: 'CLOSE',
              origQty: prevCloseRes.order.origQty,
            },
            prevCloseRes.order,
            fallbackPx,
            {
              closeReason: 'ACTIVE_CLOSE_FILLED',
              deferTerminalClose: true,
              syncCurrentCloseFields: true,
            },
          )
        }
        if (prevCloseRes.ok) {
          p.closeClientId = ''
          p.closeOrderId = ''
          p.closeFilledQty = '0'
          p.closeFeeUsdt = 0
        } else {
          closeCancelPending = true
        }
      }

      let orphanProtPending = !(await this.drainPendingCancels(p, port))
      const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))

      if (openExposure.lte(0)) {
        if (p.slClientId) {
          const ok = await this.cancelAndTrackProtection(p, port, {
            clientOrderId: p.slClientId,
            orderId: p.slOrderId,
            isAlgo: true,
          })
          if (ok) {
            p.slClientId = ''
            p.slOrderId = ''
            p.slCoveredQty = '0'
          } else {
            p.slClientId = ''
            p.slOrderId = ''
            p.slCoveredQty = '0'
            orphanProtPending = true
          }
        }
        if (p.tpClientId) {
          const ok = await this.cancelAndTrackProtection(p, port, {
            clientOrderId: p.tpClientId,
            orderId: p.tpOrderId,
            isAlgo: true,
          })
          if (ok) {
            p.tpClientId = ''
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
          } else {
            p.tpClientId = ''
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
            orphanProtPending = true
          }
        }
        if (orphanProtPending) {
          orphanProtPending = !(await this.drainPendingCancels(p, port))
        }
        if (entryCancelPending || closeCancelPending || orphanProtPending) {
          p.status = 'EMERGENCY_CLOSING'
          const pendingWhat = entryCancelPending
            ? '剩余入场挂单撤单待确认'
            : closeCancelPending
              ? '遗留限价平仓单撤单待确认'
              : '遗留保护条件单撤单待确认'
          p.lastError = p.lastError.split(' | ')[0] + ` | ${pendingWhat}，等待下一轮重试`
          this.savePlan(p)
          return
        }
        this.emptySnapCounts.delete(p.planId)
        if (new Decimal(p.filledQty).gt(0)) {
          const effReason = p.closeReason || 'EMERGENCY_STOP_FALLBACK'
          const effPx = p.avgExitPrice > 0 ? p.avgExitPrice : p.stopLossPrice
          this.finalizeClosedPlan(p, new Decimal(0), effPx, effReason)
          if (effReason === 'STOP_LOSS_FILLED' || effReason === 'TAKE_PROFIT_FILLED') {
            const isSlReason = effReason === 'STOP_LOSS_FILLED'
            this.emitTerminalWakeupOnce(p, {
              priority: 'TRADE',
              summary: `${p.symbol} ${isSlReason ? '止损触发平仓' : '止盈触发平仓'} @ ${effPx} · 净盈亏 ${(p.realizedPnl - p.feeUsdt).toFixed(2)} USDT`,
              detail: {
                event: isSlReason ? 'PLAN_STOP_LOSS_CLOSED' : 'PLAN_TAKE_PROFIT_CLOSED',
                planId: p.planId,
                symbol: p.symbol,
                side: p.side,
                exitPrice: effPx,
                realizedPnl: p.realizedPnl,
                feeUsdt: p.feeUsdt,
                mfeUsdt: p.mfeUsdt,
                maeUsdt: p.maeUsdt,
                strategyId: p.strategyId,
                strategyVersion: p.strategyVersion,
              },
            })
          } else {
            this.emitActiveCloseOrPartialWakeup(p, '0', effPx, true, effReason)
          }
        } else {
          const now = Date.now()
          p.status = 'CANCELED'
          p.closeReason = 'EMERGENCY_CANCELED_UNFILLED'
          p.closedDay = utc8DayKey(now)
          p.closedAt = now
          this.savePlan(p)
          this.mirror.appendJsonl('trades.jsonl', p)
          this.emitTerminalWakeupOnce(p, {
            priority: 'TRADE',
            summary: `${p.symbol} ${p.side} 未成交委托已紧急清理撤销 (${p.closeReason})`,
            detail: {
              event: 'PLAN_ENTRY_CANCELED',
              planId: p.planId,
              symbol: p.symbol,
              side: p.side,
              reason: p.closeReason,
              filledQty: p.filledQty,
            },
          })
        }
        return
      }

      const cleanupPending = entryCancelPending || closeCancelPending || orphanProtPending

      try {
        let qtyToClose = openExposure
        const snap = !isInitial
          ? await port
              .getAccountSnapshot(p.symbol, { includeDailyPnl: false, urgent: true })
              .catch(() => null)
          : null
        if (snap) {
          this.syncExcursionFromOrderOrSnap(p, null, snap)
          const pos = snap.positions.find((x) => x.symbol === p.symbol && x.side === p.side)
          const heldQty = pos ? new Decimal(pos.qty) : new Decimal(0)
          if (heldQty.lte(0)) {
            // R5-14: Use latest exposure-increase / protection timestamp (REGARDLESS of prior partial closes!)
            // AND require >= 2 consecutive empty snapshots before canceling remaining protection and settling flat!
            const lastAnchor = Math.max(p.createdAt, p.lastProtectedAt, p.lastExposureAddAt || 0)
            const withinGrace = Date.now() - lastAnchor < PROTECTION_SETTLE_GRACE_MS
            const isDuplicateSnapRef = this.seenEmptySnapRefs.has(snap)
            if (!isDuplicateSnapRef) this.seenEmptySnapRefs.add(snap)
            const prevEmpty = this.emptySnapCounts.get(p.planId) ?? 0
            const seenEmpty = isDuplicateSnapRef ? prevEmpty : prevEmpty + 1
            this.emptySnapCounts.set(p.planId, seenEmpty)
            if (!withinGrace && seenEmpty >= 2) {
              if (p.slClientId) {
                const ok = await this.cancelAndTrackProtection(p, port, {
                  clientOrderId: p.slClientId,
                  orderId: p.slOrderId,
                  isAlgo: true,
                })
                p.slClientId = ''
                p.slOrderId = ''
                p.slCoveredQty = '0'
                if (!ok) orphanProtPending = true
              }
              if (p.tpClientId) {
                const ok = await this.cancelAndTrackProtection(p, port, {
                  clientOrderId: p.tpClientId,
                  orderId: p.tpOrderId,
                  isAlgo: true,
                })
                p.tpClientId = ''
                p.tpOrderId = ''
                p.tpCoveredQty = '0'
                if (!ok) orphanProtPending = true
              }
              if (orphanProtPending) {
                orphanProtPending = !(await this.drainPendingCancels(p, port))
              }
              if (entryCancelPending || closeCancelPending || orphanProtPending) {
                p.status = 'EMERGENCY_CLOSING'
                this.savePlan(p)
                return
              }
              this.emptySnapCounts.delete(p.planId)
              const q = await port.getMarketQuote(p.symbol).catch(() => null)
              this.finalizeClosedPlan(p, openExposure, q?.markPrice || p.stopLossPrice, 'EMERGENCY_STOP_RECONCILED')
              this.emittedTerminalWakePlans.add(p.planId)
              this.onWakeNotice?.({
                env: p.env,
                accountKey: p.accountKey,
                sessionId: p.sessionId,
                priority: 'CRITICAL',
                summary: `[紧急保护已收尾] ${p.symbol} 裸露仓位已确认平清`,
                detail: { event: 'PLAN_EMERGENCY_CLOSE', planId: p.planId, symbol: p.symbol, status: p.status },
              })
              return
            }
          } else {
            this.emptySnapCounts.delete(p.planId)
            if (heldQty.lt(openExposure)) {
              const extReduced = openExposure.minus(heldQty)
              this.finalizeClosedPlan(
                p,
                extReduced,
                pos?.markPrice || p.avgEntryPrice || p.stopLossPrice,
                'EMERGENCY_EXTERNAL_NETTED',
                0,
                undefined,
                true,
              )
            }
            qtyToClose = heldQty
          }
        }

        const exitSide: 'BUY' | 'SELL' = p.side === 'LONG' ? 'SELL' : 'BUY'
        const posSide = p.hedgeMode ? p.side : 'BOTH'
        const closeCid = makeClientId('dshEMG')
        p.closeClientId = closeCid
        p.closeOrderId = ''
        p.closeFilledQty = '0'
        p.closeBaseClosedQty = p.closedQty
        p.closeBaseAvgExitPrice = p.avgExitPrice
        p.closeFeeUsdt = 0
        this.savePlan(p)
        this.registerPlanOrder({
          accountKey: p.accountKey,
          clientOrderId: closeCid,
          planId: p.planId,
          symbol: p.symbol,
          role: 'EMG',
          side: exitSide,
          origQty: qtyToClose.toFixed(),
        })

        const emgOrder = await port.placeReduceOrder({
          symbol: p.symbol,
          side: exitSide,
          positionSide: posSide,
          hedgeMode: p.hedgeMode,
          type: 'MARKET',
          quantity: qtyToClose.toFixed(),
          clientOrderId: closeCid,
        })
        p.closeClientId = emgOrder.clientOrderId || closeCid
        p.closeOrderId = emgOrder.orderId || ''
        this.syncExcursionFromOrderOrSnap(p, emgOrder, null)

        // P0-1: Check ACTUAL executedQty and order status — never blindly settle openExposure on partial fill or EXPIRED (0)!
        const previewEmgClosed = Decimal.min(
          openExposure,
          Decimal.max(0, new Decimal(emgOrder.executedQty || '0')),
        )
        const remainingPreview = Decimal.max(0, openExposure.minus(previewEmgClosed))
        let postCloseCleanupPending = entryCancelPending || closeCancelPending || orphanProtPending
        if (remainingPreview.lte(0)) {
          if (p.slClientId) {
            const ok = await this.cancelAndTrackProtection(p, port, {
              clientOrderId: p.slClientId,
              orderId: p.slOrderId,
              isAlgo: true,
            })
            p.slClientId = ''
            p.slOrderId = ''
            p.slCoveredQty = '0'
            if (!ok) postCloseCleanupPending = true
          }
          if (p.tpClientId) {
            const ok = await this.cancelAndTrackProtection(p, port, {
              clientOrderId: p.tpClientId,
              orderId: p.tpOrderId,
              isAlgo: true,
            })
            p.tpClientId = ''
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
            if (!ok) postCloseCleanupPending = true
          }
          if (p.pendingCancelOrders.length > 0) {
            const drained = await this.drainPendingCancels(p, port)
            if (!drained) postCloseCleanupPending = true
          }
        }

        const {
          delta: actualClosed,
          sliceExitPrice,
          closedTransitioned,
        } = this.applyReduceOrderLedgerSync(
          p,
          { clientOrderId: p.closeClientId, orderId: p.closeOrderId, role: 'EMG', origQty: qtyToClose.toFixed() },
          emgOrder,
          p.stopLossPrice,
          {
            closeReason: 'EMERGENCY_STOP_FALLBACK',
            deferTerminalClose: postCloseCleanupPending,
            syncCurrentCloseFields: true,
            allowCloseFromEmergency: !postCloseCleanupPending,
            isInitialPlacementAck: true,
          },
        )

        if (closedTransitioned) {
          this.mirror.syncClosedTradeRow(p)
          this.emitClosePush(p, actualClosed.toFixed(), p.avgExitPrice, true)
          if (p.realizedPnl - p.feeUsdt < 0) this.checkPostCloseDailyLossWakeup(p)
        } else if (actualClosed.gt(0) && !postCloseCleanupPending && !TERMINAL_PLAN_STATES.has(p.status)) {
          this.emitClosePush(p, actualClosed.toFixed(), sliceExitPrice, false)
        } else if (actualClosed.lte(0) && INVALID_PROTECTION_STATES.has(String(emgOrder.status || '').toUpperCase())) {
          p.closeClientId = ''
          p.closeOrderId = ''
          this.savePlan(p)
        }

        const remainingAfter = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (remainingAfter.lte(0) && !postCloseCleanupPending) {
          this.emptySnapCounts.delete(p.planId)
          this.emittedTerminalWakePlans.add(p.planId)
          this.onWakeNotice?.({
            env: p.env,
            accountKey: p.accountKey,
            sessionId: p.sessionId,
            priority: 'CRITICAL',
            summary: `[紧急保护] ${p.symbol} 止损挂单异常，本地已执行紧急市价平仓保护`,
            detail: { event: 'PLAN_EMERGENCY_CLOSE', planId: p.planId, symbol: p.symbol, status: p.status, error: p.lastError },
          })
        } else {
          p.status = 'EMERGENCY_CLOSING'
          p.lastError =
            p.lastError.split(' | 紧急平仓未满额')[0] +
            ` | 紧急平仓未满额（已平 ${actualClosed.toFixed()}，剩余 ${remainingAfter.toFixed()}，状态 ${emgOrder.status}${postCloseCleanupPending ? '，遗留挂单待撤' : ''}），等待重试`
          this.savePlan(p)
        }
      } catch (closeErr) {
        this.handleMcpExtraVerification(closeErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
        if (closeErr instanceof ExchangeError && closeErr.definite) {
          p.closeClientId = ''
          p.closeOrderId = ''
        }
        p.lastError = p.lastError.split(' | 紧急平仓重试中')[0] + ' | 紧急平仓重试中 · ' + sanitizeMessage(String(closeErr))
        this.savePlan(p)
      }
    })
  }

  private finalizeClosedPlan(
    p: TradePlanRecord,
    closedDelta: Decimal,
    exitPrice: number,
    reason: string,
    feeAdd = 0,
    explicitPnl?: number,
    deferTerminalClose = false,
  ) {
    const didClose = this.finalizeClosedPlanInMemory(
      p,
      closedDelta,
      exitPrice,
      reason,
      feeAdd,
      explicitPnl,
      deferTerminalClose,
    )
    this.savePlan(p)
    if (didClose) {
      this.mirror.appendJsonl('trades.jsonl', p)
      this.emitClosePush(p, closedDelta.toFixed(), exitPrice, true)
      if (p.realizedPnl - p.feeUsdt < 0) {
        this.checkPostCloseDailyLossWakeup(p)
      }
    } else if (closedDelta.gt(0) && !deferTerminalClose && !TERMINAL_PLAN_STATES.has(p.status)) {
      this.emitClosePush(p, closedDelta.toFixed(), exitPrice, false)
    }
  }

  private checkPostCloseDailyLossWakeup(p: TradePlanRecord) {
    if (!(this.risk.config.maxDailyLossUsdt > 0)) return
    try {
      const dayKey = p.closedDay || utc8DayKey()
      const row = this.store.db
        .prepare(`SELECT COALESCE(SUM(realized_pnl - fee_usdt), 0) AS net FROM quant_plans WHERE account_key=? AND closed_day=?`)
        .get(p.accountKey, dayKey) as { net?: number } | undefined
      const todayNet = Number(row?.net ?? 0)
      if (this.risk.isDailyLossTriggered(todayNet)) {
        this.emitDailyLossReviewWakeupIfNeeded(p.env, p.accountKey, p.sessionId, p.symbol, todayNet)
      }
    } catch {}
  }

  async handleOrderEvent(ev: UmOrderEvent): Promise<void> {
    if (this.store.closed) return
    try {
      await this.handleOrderEventInner(ev)
    } catch (err) {
      if (this.store.closed && /database is not open/i.test(String(err))) return
      throw err
    }
  }

  private async handleOrderEventInner(ev: UmOrderEvent): Promise<void> {
    if (this.store.closed) return
    // P0-5: Strictly require non-empty symbol AND at least one non-empty clientOrderId/orderId;
    // NEVER allow empty string '' to match empty tp_client_id / close_client_id or cross-contaminate across symbols!
    const sym = String(ev.symbol || '').trim().toUpperCase()
    const cid = String(ev.clientOrderId || '').trim()
    const oid = String(ev.orderId || '').trim()
    if (!sym || (!cid && !oid)) return

    const row = this.store.db
      .prepare(
        `SELECT plan_id FROM quant_plans
         WHERE env=? AND account_key=? AND symbol=?
           AND ((? != '' AND (entry_client_id=? OR sl_client_id=? OR tp_client_id=? OR close_client_id=?))
                OR (? != '' AND (entry_order_id=? OR sl_order_id=? OR tp_order_id=? OR close_order_id=?)))
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(
        ev.env,
        ev.accountKey,
        sym,
        cid,
        cid,
        cid,
        cid,
        cid,
        oid,
        oid,
        oid,
        oid,
        oid,
      ) as { plan_id?: string } | undefined

    const trackedOrd = this.findPlanOrder(ev.accountKey, sym, cid, oid)
    const planId = row?.plan_id || trackedOrd?.planId || ''
    if (!planId) return

    let port: UmExecutionPort
    try {
      port = this.resolvePort(ev.env)
    } catch {
      return
    }

    // Drain any pre-existing interrupted handoffs on this symbol first so crash-replay (`22, 23`) always finishes cleanly!
    if (this.hasPendingHandoffOnSymbol(ev.accountKey, sym)) {
      await this.drainPendingHandoffs(port, sym)
    }

    const p0 = this.getPlan(planId)
    if (!p0 || p0.env !== ev.env || p0.accountKey !== ev.accountKey || p0.symbol !== sym) return

    const isEntry =
      (cid !== '' && cid === p0.entryClientId) ||
      (oid !== '' && p0.entryOrderId !== '' && oid === p0.entryOrderId) ||
      Boolean(trackedOrd && trackedOrd.planId === planId && (trackedOrd.role === 'ENTRY' || trackedOrd.role === 'ADD'))
    const isCloseOrder =
      (cid !== '' && p0.closeClientId !== '' && cid === p0.closeClientId) ||
      (oid !== '' && p0.closeOrderId !== '' && oid === p0.closeOrderId)
    const isTrimOrRotatedClose =
      !isCloseOrder &&
      Boolean(
        trackedOrd &&
          trackedOrd.planId === planId &&
          (trackedOrd.role === 'TRIM' || trackedOrd.role === 'CLOSE' || trackedOrd.role === 'EMG'),
      )

    if (isTrimOrRotatedClose && trackedOrd) {
      let needResizeProtection = false
      let needEmergencyCleanup = false
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p) return
        this.syncExcursionFromOrderOrSnap(p, ev, null)
        const fallbackPx = Number(ev.avgPrice) > 0 ? Number(ev.avgPrice) : Number(ev.price) > 0 ? Number(ev.price) : p.avgEntryPrice
        const reason =
          trackedOrd.role === 'TRIM'
            ? 'WATCHDOG_EXCESS_TRIMMED'
            : trackedOrd.role === 'EMG'
              ? 'EMERGENCY_STOP_FALLBACK'
              : 'ACTIVE_CLOSE_FILLED'
        const { delta, orphanPending } = await this.settleTrackedReduceOrderInLock(
          p,
          trackedOrd.clientOrderId,
          ev,
          port,
          fallbackPx,
          reason,
          ev.env === 'live' ? ev : undefined,
          false,
          trackedOrd.role === 'EMG',
        )
        const rem = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (rem.lte(0) && orphanPending && !TERMINAL_PLAN_STATES.has(p.status)) {
          p.status = 'EMERGENCY_CLOSING'
          p.closeReason = reason
          p.lastError = '减仓已平清全部持仓，但存在未确认撤净的旧保护单，等待自动清理'
          this.savePlan(p)
          needEmergencyCleanup = true
        } else if (rem.gt(0) && !TERMINAL_PLAN_STATES.has(p.status)) {
          if (delta.gt(0) || !p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(rem)) {
            p.status = 'PROTECTING'
            this.savePlan(p)
            needResizeProtection = true
          }
        }
      })
      if (needEmergencyCleanup) await this.retryEmergencyClose(planId, port, false)
      else if (needResizeProtection) await this.ensureProtection(planId, port, { suppressEntryWake: true })
      return
    }

    // Unified close-order event handling inside planLock:
    // - Handles WS fee/fill events arriving BEFORE or AFTER placeReduceOrder HTTP resolves
    // - Self-heals fallback avgExitPrice & realizedPnl when synchronous HTTP response returned avgPrice='0.00000'!
    if (isCloseOrder) {
      let needResizeProtection = false
      let needEmergencyCleanup = false
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p) return
        const stillMatchesCurrentClose =
          (cid !== '' && p.closeClientId !== '' && cid === p.closeClientId) ||
          (oid !== '' && p.closeOrderId !== '' && oid === p.closeOrderId)
        if (!stillMatchesCurrentClose) {
          if (trackedOrd && trackedOrd.planId === planId) {
            const rotFallbackPx =
              Number(ev.avgPrice) > 0 ? Number(ev.avgPrice) : Number(ev.price) > 0 ? Number(ev.price) : p.avgEntryPrice
            const rotReason =
              trackedOrd.role === 'TRIM'
                ? 'WATCHDOG_EXCESS_TRIMMED'
                : trackedOrd.role === 'EMG'
                  ? 'EMERGENCY_STOP_FALLBACK'
                  : 'ACTIVE_CLOSE_FILLED'
            const { delta, orphanPending } = await this.settleTrackedReduceOrderInLock(
              p,
              trackedOrd.clientOrderId,
              ev,
              port,
              rotFallbackPx,
              rotReason,
              ev.env === 'live' ? ev : undefined,
              false,
              trackedOrd.role === 'EMG',
            )
            const rem = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
            if (rem.lte(0) && orphanPending && !TERMINAL_PLAN_STATES.has(p.status)) {
              p.status = 'EMERGENCY_CLOSING'
              p.closeReason = rotReason
              p.lastError = '减仓已平清全部持仓，但存在未确认撤净的旧保护单，等待自动清理'
              this.savePlan(p)
              needEmergencyCleanup = true
            } else if (rem.gt(0) && !TERMINAL_PLAN_STATES.has(p.status)) {
              if (delta.gt(0) || !p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(rem)) {
                p.status = 'PROTECTING'
                this.savePlan(p)
                needResizeProtection = true
              }
            }
          }
          return
        }
        if (oid && !p.closeOrderId) p.closeOrderId = oid

        const closeOrdRow = this.findPlanOrder(p.accountKey, p.symbol, p.closeClientId || cid, p.closeOrderId || oid)
        const closeRole: Exclude<PlanOrderRole, 'ENTRY' | 'ADD'> =
          closeOrdRow?.role === 'EMG' ? 'EMG' : closeOrdRow?.role === 'TRIM' ? 'TRIM' : 'CLOSE'

        if (TERMINAL_PLAN_STATES.has(p.status)) {
          if (p.status === 'CLOSED') {
            const { changed } = this.applyReduceOrderLedgerSync(
              p,
              {
                clientOrderId: closeOrdRow?.clientOrderId || p.closeClientId || cid,
                orderId: p.closeOrderId || oid,
                role: closeRole,
              },
              ev,
              p.avgExitPrice || p.avgEntryPrice,
              { liveEvent: ev.env === 'live' ? ev : undefined },
            )
            if (changed) {
              this.mirror.syncClosedTradeRow(p)
              this.emitClosePush(p, '0', p.avgExitPrice, true)
              if (p.realizedPnl - p.feeUsdt < 0) this.checkPostCloseDailyLossWakeup(p)
            }
          } else if (closeOrdRow) {
            this.updatePlanOrderStatusMonotonic(p.accountKey, closeOrdRow.clientOrderId, ev.status, oid)
          }
          return
        }

        const stUpper = String(ev.status || '').toUpperCase()
        const isTerminalInvalid = INVALID_PROTECTION_STATES.has(stUpper)
        const prevCloseExec = Decimal.max(
          new Decimal(closeOrdRow?.execQty || '0'),
          new Decimal(p.closeFilledQty || '0'),
        )
        const hasNewFill = new Decimal(ev.executedQty || '0').gt(prevCloseExec)

        // R5-18 & Status/Financial Separation: Never discard non-fill or late status events without running
        // `applyReduceOrderLedgerSync` so unique `tradeId` slices are always claimed and `quant_plan_orders.status`
        // evolves monotonically (never downgrading an already-FILLED close order!).
        if (!hasNewFill && stUpper !== 'FILLED' && stUpper !== 'PARTIALLY_FILLED') {
          const effCid = closeOrdRow?.clientOrderId || p.closeClientId || cid
          const { changed } = this.applyReduceOrderLedgerSync(
            p,
            {
              clientOrderId: effCid,
              orderId: p.closeOrderId || oid,
              role: closeRole,
              origQty: ev.origQty,
            },
            ev,
            Number(ev.price) > 0 ? Number(ev.price) : p.avgEntryPrice,
            {
              liveEvent: ev.env === 'live' ? ev : undefined,
              syncCurrentCloseFields: true,
            },
          )
          const updatedOrd = this.findPlanOrder(p.accountKey, p.symbol, effCid, p.closeOrderId || oid)
          if (isTerminalInvalid && updatedOrd?.status !== 'FILLED') {
            p.closeClientId = ''
            p.closeOrderId = ''
            p.closeFilledQty = '0'
            p.closeFeeUsdt = 0
            this.savePlan(p)
          } else if (changed) {
            this.savePlan(p)
          }
          return
        }

        this.syncExcursionFromOrderOrSnap(p, ev, null)
        const openExp = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        const fallbackPx = Number(ev.price) > 0 ? Number(ev.price) : p.avgEntryPrice
        const previewDelta = Decimal.min(
          openExp,
          Decimal.max(0, new Decimal(ev.executedQty || '0').minus(prevCloseExec)),
        )

        const remPreview = Decimal.max(0, openExp.minus(previewDelta))
        let orphanCleanupPending = false
        if (previewDelta.gt(0) && remPreview.lte(0)) {
          if (p.slClientId) {
            const ok = await this.cancelAndTrackProtection(p, port, {
              clientOrderId: p.slClientId,
              orderId: p.slOrderId,
              isAlgo: true,
            })
            p.slClientId = ''
            p.slOrderId = ''
            p.slCoveredQty = '0'
            if (!ok) orphanCleanupPending = true
          }
          if (p.tpClientId) {
            const ok = await this.cancelAndTrackProtection(p, port, {
              clientOrderId: p.tpClientId,
              orderId: p.tpOrderId,
              isAlgo: true,
            })
            p.tpClientId = ''
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
            if (!ok) orphanCleanupPending = true
          }
          if (p.pendingCancelOrders.length > 0) {
            const drained = await this.drainPendingCancels(p, port)
            if (!drained) orphanCleanupPending = true
          }
        }

        const { delta, sliceExitPrice, closedTransitioned } = this.applyReduceOrderLedgerSync(
          p,
          {
            clientOrderId: closeOrdRow?.clientOrderId || p.closeClientId || cid,
            orderId: p.closeOrderId || oid,
            role: closeRole,
            origQty: ev.origQty,
          },
          ev,
          fallbackPx,
          {
            liveEvent: ev.env === 'live' ? ev : undefined,
            closeReason: 'ACTIVE_CLOSE_FILLED',
            deferTerminalClose: orphanCleanupPending,
            syncCurrentCloseFields: true,
          },
        )

        const postSyncOrd = this.findPlanOrder(
          p.accountKey,
          p.symbol,
          closeOrdRow?.clientOrderId || p.closeClientId || cid,
          p.closeOrderId || oid,
        )
        if (isTerminalInvalid && postSyncOrd?.status !== 'FILLED' && !TERMINAL_PLAN_STATES.has(p.status)) {
          p.closeClientId = ''
          p.closeOrderId = ''
          p.closeFilledQty = '0'
          p.closeFeeUsdt = 0
        }

        if (closedTransitioned) {
          this.savePlan(p)
          this.mirror.syncClosedTradeRow(p)
          this.emitClosePush(p, delta.toFixed(), p.avgExitPrice, true)
          if (p.realizedPnl - p.feeUsdt < 0) this.checkPostCloseDailyLossWakeup(p)
          this.emitActiveCloseOrPartialWakeup(p, delta.toFixed(), p.avgExitPrice, true, 'ACTIVE_CLOSE_FILLED')
        } else if (orphanCleanupPending && remPreview.lte(0)) {
          p.status = 'EMERGENCY_CLOSING'
          p.closeReason = 'ACTIVE_CLOSE_FILLED'
          p.lastError = '持仓已平清但存在未确认撤净的旧保护条件单，正在自动重试清理'
          this.savePlan(p)
          needEmergencyCleanup = true
        } else {
          this.savePlan(p)
          if (delta.gt(0) && !TERMINAL_PLAN_STATES.has(p.status)) {
            this.emitClosePush(p, delta.toFixed(), sliceExitPrice, false)
            this.emitActiveCloseOrPartialWakeup(p, delta.toFixed(), sliceExitPrice, false, 'ACTIVE_CLOSE_FILLED')
          }
        }

        const rem = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (rem.gt(0)) {
          const slOutOfSync = !p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(rem)
          const tpOutOfSync = p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty || '0').eq(rem))
          if (slOutOfSync || tpOutOfSync) {
            p.status = 'PROTECTING'
            this.savePlan(p)
            needResizeProtection = true
          }
        }
      })
      if (needEmergencyCleanup) await this.retryEmergencyClose(planId, port, false)
      else if (needResizeProtection) await this.ensureProtection(planId, port, { suppressEntryWake: true })
      return
    }

    const isSl =
      (cid !== '' && p0.slClientId !== '' && cid === p0.slClientId) ||
      (oid !== '' && p0.slOrderId !== '' && oid === p0.slOrderId) ||
      Boolean(trackedOrd && trackedOrd.planId === planId && trackedOrd.role === 'SL')
    const isTp =
      !isSl &&
      ((cid !== '' && p0.tpClientId !== '' && cid === p0.tpClientId) ||
        (oid !== '' && p0.tpOrderId !== '' && oid === p0.tpOrderId) ||
        Boolean(trackedOrd && trackedOrd.planId === planId && trackedOrd.role === 'TP'))

    if (TERMINAL_PLAN_STATES.has(p0.status)) {
      if ((isSl || isTp) && p0.status === 'CLOSED') {
        await this.withPlanLock(planId, async () => {
          const p = this.getPlan(planId)
          if (!p || p.status !== 'CLOSED') return
          const fallbackPx = isSl ? p.stopLossPrice : (p.takeProfitPrice || p.avgEntryPrice)
          const { changed } = this.applyReduceOrderLedgerSync(
            p,
            {
              clientOrderId: trackedOrd?.clientOrderId || cid,
              orderId: oid || trackedOrd?.orderId,
              role: isSl ? 'SL' : 'TP',
            },
            ev,
            fallbackPx,
            { liveEvent: ev.env === 'live' ? ev : undefined },
          )
          if (changed) {
            this.mirror.syncClosedTradeRow(p)
            this.emitClosePush(p, '0', p.avgExitPrice, true)
            if (p.realizedPnl - p.feeUsdt < 0) this.checkPostCloseDailyLossWakeup(p)
          }
        })
        return
      }

      // R6-01 & R7-01: Never drop late ENTRY/ADD events on terminal plans — `applyEntryAckOrEvent` separates
      // revival (`sliceDelta > 0`) from late per-tradeId fee/quote self-healing and monotonic status updates!
      if (!isEntry) return
    }

    if (isEntry) {
      const paperCumOrderFee = ev.env === 'paper' && Number(ev.feeUsdt) > 0 ? Number(ev.feeUsdt) : 0
      await this.applyEntryAckOrEvent(
        planId,
        {
          symbol: sym,
          orderId: oid,
          clientOrderId: cid,
          isAlgo: ev.isAlgo,
          side: ev.side,
          positionSide: ev.positionSide,
          type: ev.orderType,
          status: ev.status,
          origQty: ev.origQty,
          executedQty: ev.executedQty,
          avgPrice: ev.avgPrice,
          price: ev.price,
          stopPrice: ev.stopPrice,
          reduceOnly: ev.reduceOnly,
          updateTime: ev.eventTime,
          ...(ev.timeInForce ? { timeInForce: ev.timeInForce } : {}),
          ...(typeof ev.isMaker === 'boolean' ? { isMaker: ev.isMaker } : {}),
          ...(ev.cumQuote ? { cumQuote: ev.cumQuote } : {}),
        },
        port,
        { allowReviveFromTerminal: true, liveEvent: ev.env === 'live' ? ev : undefined, paperCumOrderFee },
      )
      return
    }

    if ((isSl || isTp) && ['NEW', 'TRIGGERING', 'TRIGGERED'].includes(String(ev.status || '').toUpperCase())) {
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p || TERMINAL_PLAN_STATES.has(p.status)) return
        const protCid = trackedOrd?.clientOrderId || cid || (isSl ? p.slClientId : p.tpClientId)
        const protOid = oid || trackedOrd?.orderId || (isSl ? p.slOrderId : p.tpOrderId)
        const fallbackPx =
          Number(ev.stopPrice) > 0
            ? Number(ev.stopPrice)
            : isSl
              ? p.stopLossPrice
              : p.takeProfitPrice || p.avgEntryPrice
        this.applyReduceOrderLedgerSync(
          p,
          { clientOrderId: protCid, orderId: protOid, role: isSl ? 'SL' : 'TP', origQty: ev.origQty },
          ev,
          fallbackPx,
          {
            liveEvent: ev.env === 'live' ? ev : undefined,
            closeReason: isSl ? 'STOP_LOSS_FILLED' : 'TAKE_PROFIT_FILLED',
            deferTerminalClose: true,
          },
        )
      })
      return
    }

    // P0-6: Binance Algo conditional orders emit FINISHED as terminal status (which can mean filled OR child canceled/partial)!
    // Reconcile immediately against real exchange position FIRST so remaining exposure immediately gets a fresh STOP_MARKET + CRITICAL alert,
    // then monotonically mark the old algo row FINISHED (never downgrading if already FILLED)!
    if ((isSl || isTp) && ev.status === 'FINISHED') {
      const protCid = trackedOrd?.clientOrderId || cid
      const protOid = oid || trackedOrd?.orderId
      await this.reconcileSinglePlan(planId, port)
      if (protCid) {
        await this.withPlanLock(planId, async () => {
          const p = this.getPlan(planId)
          if (p) this.updatePlanOrderStatusMonotonic(p.accountKey, protCid, 'FINISHED', protOid)
        })
      }
      return
    }

    // Multi-fill SL/TP slice progress: accumulate per-fill tradeId commissions (o.n) & realizedPnl (o.rp) on PARTIALLY_FILLED
    // without prematurely tearing down the still-executing SL/TP order!
    if ((isSl || isTp) && ev.status === 'PARTIALLY_FILLED') {
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p || TERMINAL_PLAN_STATES.has(p.status)) return
        this.syncExcursionFromOrderOrSnap(p, ev, null)
        const matchesCurrentProt = isSl
          ? (cid !== '' && cid === p.slClientId) || (oid !== '' && oid === p.slOrderId)
          : (cid !== '' && cid === p.tpClientId) || (oid !== '' && oid === p.tpOrderId)
        const protCid = trackedOrd?.clientOrderId || cid || (isSl ? p.slClientId : p.tpClientId)
        const protOid = oid || trackedOrd?.orderId || (isSl ? p.slOrderId : p.tpOrderId)
        const fallbackPx =
          Number(ev.stopPrice) > 0
            ? Number(ev.stopPrice)
            : isSl
              ? p.stopLossPrice
              : p.takeProfitPrice || p.avgEntryPrice
        const { delta, sliceExitPrice } = this.applyReduceOrderLedgerSync(
          p,
          { clientOrderId: protCid, orderId: protOid, role: isSl ? 'SL' : 'TP', origQty: ev.origQty },
          ev,
          fallbackPx,
          {
            liveEvent: ev.env === 'live' ? ev : undefined,
            closeReason: isSl ? 'STOP_LOSS_FILLED' : 'TAKE_PROFIT_FILLED',
            deferTerminalClose: true,
          },
        )
        if (delta.gt(0)) {
          if (matchesCurrentProt) {
            if (isSl && p.slCoveredQty) {
              p.slCoveredQty = Decimal.max(0, new Decimal(p.slCoveredQty || '0').minus(delta)).toFixed()
            } else if (isTp && p.tpCoveredQty) {
              p.tpCoveredQty = Decimal.max(0, new Decimal(p.tpCoveredQty || '0').minus(delta)).toFixed()
            }
          }
          this.savePlan(p)
          this.emitClosePush(p, delta.toFixed(), sliceExitPrice, false)
        }
      })
      return
    }

    if ((isSl || isTp) && ev.status === 'FILLED') {
      let needResizeRemaining = false
      let needEmergencyCleanup = false
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p || TERMINAL_PLAN_STATES.has(p.status)) return
        this.syncExcursionFromOrderOrSnap(p, ev, null)

        const matchesCurrentProt = isSl
          ? (cid !== '' && cid === p.slClientId) || (oid !== '' && oid === p.slOrderId)
          : (cid !== '' && cid === p.tpClientId) || (oid !== '' && oid === p.tpOrderId)
        const preProtCid = trackedOrd?.clientOrderId || cid || (isSl ? p.slClientId : p.tpClientId)
        const preProtOid = oid || trackedOrd?.orderId || (isSl ? p.slOrderId : p.tpOrderId)
        const preProtRow = this.findPlanOrder(p.accountKey, p.symbol, preProtCid, preProtOid)
        if (
          !matchesCurrentProt &&
          preProtRow &&
          new Decimal(preProtRow.execQty || '0').gt(0) &&
          new Decimal(preProtRow.execQty || '0').gte(new Decimal(ev.executedQty || '0'))
        ) {
          const fallbackPx =
            Number(ev.stopPrice) > 0
              ? Number(ev.stopPrice)
              : isSl
                ? p.stopLossPrice
                : p.takeProfitPrice || p.avgEntryPrice
          this.applyReduceOrderLedgerSync(
            p,
            { clientOrderId: preProtRow.clientOrderId, orderId: preProtOid, role: isSl ? 'SL' : 'TP', origQty: ev.origQty },
            ev,
            fallbackPx,
            {
              liveEvent: ev.env === 'live' ? ev : undefined,
              closeReason: isSl ? 'STOP_LOSS_FILLED' : 'TAKE_PROFIT_FILLED',
              deferTerminalClose: true,
            },
          )
          return
        }

        // P0-2: Verify cancellation of ALL remaining unfilled entry / ladder child orders (do NOT silently swallow failure!)
        let entryCancelFailed = false
        if (new Decimal(p.filledQty).lt(p.targetQty)) {
          const entryRes = await this.cancelAllWorkingEntriesSoftInLock(p, port, { enqueueOnFail: false })
          if (!entryRes.allOk) {
            entryCancelFailed = true
          }
        }

        // P0-4: ALWAYS cancel any working LIMIT active-close order (p.closeClientId) when SL/TP triggers —
        // and if cancellation fails, NEVER mark CLOSED with an orphan working reduce order!
        let closeCancelFailed = false
        if (p.closeClientId) {
          const closeRes = await this.cancelOrderVerified(
            port,
            {
              symbol: p.symbol,
              clientOrderId: p.closeClientId,
              orderId: p.closeOrderId || undefined,
              isAlgo: false,
            },
            p,
          )
          if (closeRes.order && new Decimal(closeRes.order.executedQty || '0').gt(0)) {
            const fallbackPx = Number(closeRes.order.price) || p.avgEntryPrice
            this.applyReduceOrderLedgerSync(
              p,
              { clientOrderId: p.closeClientId, orderId: closeRes.order.orderId || p.closeOrderId, role: 'CLOSE' },
              closeRes.order,
              fallbackPx,
              { closeReason: 'ACTIVE_CLOSE_FILLED', deferTerminalClose: true, syncCurrentCloseFields: true },
            )
          }
          if (closeRes.ok) {
            p.closeClientId = ''
            p.closeOrderId = ''
            p.closeFilledQty = '0'
            p.closeFeeUsdt = 0
          } else {
            closeCancelFailed = true
          }
        }

        const protCid = trackedOrd?.clientOrderId || cid || (isSl ? p.slClientId : p.tpClientId)
        const protOid = oid || trackedOrd?.orderId || (isSl ? p.slOrderId : p.tpOrderId)
        const protOrdRow = this.findPlanOrder(p.accountKey, p.symbol, protCid, protOid)
        const prevProtExec = Decimal.max(0, new Decimal(protOrdRow?.execQty || '0'))
        const openExp = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        const synthExecQty =
          ev.executedQty && Number(ev.executedQty) > 0 ? ev.executedQty : prevProtExec.plus(openExp).toFixed()
        const rawRemDelta = Decimal.min(
          openExp,
          Decimal.max(0, new Decimal(synthExecQty).minus(prevProtExec)),
        )
        const remPreview = Decimal.max(0, openExp.minus(rawRemDelta))
        let orphanProtFailed = false
        if (remPreview.lte(0)) {
          if (isSl) {
            p.slClientId = ''
            p.slOrderId = ''
            p.slCoveredQty = '0'
          } else {
            p.tpClientId = ''
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
          }
          if (isSl && p.tpClientId) {
            const ok = await this.cancelAndTrackProtection(p, port, {
              clientOrderId: p.tpClientId,
              orderId: p.tpOrderId,
              isAlgo: true,
            })
            p.tpClientId = ''
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
            if (!ok) orphanProtFailed = true
          }
          if (isTp && p.slClientId) {
            const ok = await this.cancelAndTrackProtection(p, port, {
              clientOrderId: p.slClientId,
              orderId: p.slOrderId,
              isAlgo: true,
            })
            p.slClientId = ''
            p.slOrderId = ''
            p.slCoveredQty = '0'
            if (!ok) orphanProtFailed = true
          }
          if (p.pendingCancelOrders.length > 0) {
            const drained = await this.drainPendingCancels(p, port)
            if (!drained) orphanProtFailed = true
          }
        }

        const anyCleanupFailed = entryCancelFailed || closeCancelFailed || orphanProtFailed
        const fallbackPx =
          Number(ev.stopPrice) > 0
            ? Number(ev.stopPrice)
            : isSl
              ? p.stopLossPrice
              : p.takeProfitPrice || p.avgEntryPrice
        const { delta, sliceExitPrice, closedTransitioned } = this.applyReduceOrderLedgerSync(
          p,
          { clientOrderId: protCid, orderId: protOid, role: isSl ? 'SL' : 'TP', origQty: ev.origQty },
          { ...ev, executedQty: synthExecQty },
          fallbackPx,
          {
            liveEvent: ev.env === 'live' ? ev : undefined,
            closeReason: isSl ? 'STOP_LOSS_FILLED' : 'TAKE_PROFIT_FILLED',
            deferTerminalClose: anyCleanupFailed,
          },
        )
        if (closedTransitioned) {
          this.mirror.syncClosedTradeRow(p)
          this.emitClosePush(p, delta.toFixed(), p.avgExitPrice, true)
          if (p.realizedPnl - p.feeUsdt < 0) this.checkPostCloseDailyLossWakeup(p)
        } else if (delta.gt(0) && !anyCleanupFailed && !TERMINAL_PLAN_STATES.has(p.status)) {
          this.emitClosePush(p, delta.toFixed(), sliceExitPrice, false)
        }

        const fillPx = p.avgExitPrice > 0 ? p.avgExitPrice : Number(ev.avgPrice) > 0 ? Number(ev.avgPrice) : fallbackPx
        const remAfter = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (anyCleanupFailed) {
          if (isSl) {
            p.slOrderId = ''
            p.slCoveredQty = '0'
          } else {
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
          }
          p.status = 'EMERGENCY_CLOSING'
          p.closeReason = isSl ? 'STOP_LOSS_FILLED' : 'TAKE_PROFIT_FILLED'
          p.lastError = entryCancelFailed
            ? '止损/止盈成交后撤销剩余入场挂单失败，已转入紧急清理重试'
            : closeCancelFailed
              ? '止损/止盈成交后撤销遗留限价平仓挂单失败，已转入紧急清理重试'
              : '止损/止盈成交后撤销旧保护条件单失败，已转入紧急清理重试'
          this.savePlan(p)
          needEmergencyCleanup = true
        } else if (remAfter.lte(0)) {
          this.emitTerminalWakeupOnce(p, {
            priority: 'TRADE',
            summary: `${p.symbol} ${isSl ? '止损触发平仓' : '止盈触发平仓'} @ ${fillPx} · 净盈亏 ${(p.realizedPnl - p.feeUsdt).toFixed(2)} USDT`,
            detail: {
              event: isSl ? 'PLAN_STOP_LOSS_CLOSED' : 'PLAN_TAKE_PROFIT_CLOSED',
              planId: p.planId,
              symbol: p.symbol,
              side: p.side,
              exitPrice: fillPx,
              realizedPnl: p.realizedPnl,
              feeUsdt: p.feeUsdt,
              mfeUsdt: p.mfeUsdt,
              maeUsdt: p.maeUsdt,
              strategyId: p.strategyId,
              strategyVersion: p.strategyVersion,
            },
          })
        } else {
          if (isSl) {
            p.slOrderId = ''
            p.slCoveredQty = '0'
          } else {
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
          }
          p.status = 'PROTECTING'
          this.savePlan(p)
          needResizeRemaining = true
        }
      })
      if (needEmergencyCleanup) await this.retryEmergencyClose(planId, port, false)
      else if (needResizeRemaining) await this.ensureProtection(planId, port, { suppressEntryWake: true })
      return
    }

    // P0-9 & P0-6: Active SL or TP externally CANCELED / EXPIRED / REJECTED -> immediately reconcile, re-attach & emit CRITICAL alert!
    if ((isSl || isTp) && INVALID_PROTECTION_STATES.has(ev.status)) {
      let invalidatedLabel = ''
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p) return
        const protCid = trackedOrd?.clientOrderId || cid
        const protOid = oid || trackedOrd?.orderId
        if (ev.tradeId || Number(ev.feeUsdt) > 0 || Number(ev.executedQty) > 0) {
          const fallbackPx = isSl ? p.stopLossPrice : p.takeProfitPrice || p.avgEntryPrice
          this.applyReduceOrderLedgerSync(
            p,
            {
              clientOrderId: protCid || (isSl ? p.slClientId : p.tpClientId),
              orderId: protOid,
              role: isSl ? 'SL' : 'TP',
              origQty: ev.origQty,
            },
            ev,
            fallbackPx,
            {
              liveEvent: ev.env === 'live' ? ev : undefined,
              closeReason: isSl ? 'STOP_LOSS_FILLED' : 'TAKE_PROFIT_FILLED',
              deferTerminalClose: true,
            },
          )
        } else if (protCid) {
          this.updatePlanOrderStatusMonotonic(p.accountKey, protCid, ev.status, protOid)
        }
        const postRow = this.findPlanOrder(p.accountKey, p.symbol, protCid, protOid)
        if (postRow?.status === 'FILLED') return
        if (TERMINAL_PLAN_STATES.has(p.status) || p.status === 'EMERGENCY_CLOSING') return
        const openExp = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (openExp.lte(0)) return
        const matchesCurrentSl =
          (cid !== '' && cid === p.slClientId) || (oid !== '' && oid === p.slOrderId)
        const matchesCurrentTp =
          (cid !== '' && cid === p.tpClientId) || (oid !== '' && oid === p.tpOrderId)
        if (!matchesCurrentSl && !matchesCurrentTp) return

        if (matchesCurrentSl) {
          if (port.env === 'live') this.markProtectionPending(p, ev.status)
          else {
            p.slOrderId = ''
            p.slCoveredQty = '0'
          }
          invalidatedLabel = '止损单'
        }
        if (matchesCurrentTp) {
          p.tpOrderId = ''
          p.tpCoveredQty = '0'
          if (!invalidatedLabel) invalidatedLabel = '止盈单'
        }
        p.status = 'PROTECTING'
        if (!p.marketSnapshot.protectionPending) p.lastError = `${invalidatedLabel}出现 ${ev.status}，正在自动核查持仓并补挂保护单`
        this.savePlan(p)
      })
      if (invalidatedLabel) {
        await this.reconcileSinglePlan(planId, port, `[风控告警] ${sym} 原${invalidatedLabel}被外部撤销或失效 (${ev.status})，已自动补挂保护单`)
      }
    }
  }

  async modifyProtection(input: Dict): Promise<TradePlanRecord> {
    check(this.risk.config.mode !== 'manual', '当前处于「手动确认」模式')
    const planId = String(input.planId || '').trim()
    const initial = this.getPlan(planId)
    check(initial, '未找到对应交易计划: ' + planId)
    check(this.risk.config.mode === initial.env, '当前交易授权模式与该计划所属环境不一致，禁止跨环境操作存量计划')
    const port = this.resolvePort(initial.env)
    check(initial.env === port.env && initial.accountKey === port.accountKey(), '交易计划所属环境或账户与当前不一致')

    return this.risk.mutex.run(port.accountKey(), async () => {
      return this.withPlanLock(planId, async () => {
        // P0-5: Read latest plan state INSIDE both risk.mutex and planLock to eliminate concurrent race!
        const p = this.getPlan(planId)
        check(p && !TERMINAL_PLAN_STATES.has(p.status), '交易计划已结束，无法修改保护单')

        check(!p.marketSnapshot.protectionPending, '止损保护待核实，请等待持仓核验')
        // P0-8b: Fetch WHOLE-account snapshot (no symbol filter!) so floating losses on other symbols are included in dailyNetPnlUsdt!
        const [quote, snap] = await Promise.all([
          port.getMarketQuote(p.symbol),
          port.getAccountSnapshot(undefined, { urgent: true }),
        ])
        this.syncExcursionFromOrderOrSnap(p, null, snap)
        const newSl = input.stopLossPrice != null ? Number(roundToStep(Number(input.stopLossPrice), quote.tickSize, 'nearest')) : undefined
        const newTp = input.takeProfitPrice != null ? Number(roundToStep(Number(input.takeProfitPrice), quote.tickSize, 'nearest')) : undefined
        check(newSl != null || newTp != null, '请至少提供新的 stopLossPrice 或 takeProfitPrice')

        const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        const pendingAddQty = Decimal.max(0, new Decimal(p.targetQty).minus(p.filledQty))
        const totalRiskQty = openExposure.plus(pendingAddQty)
        const entryRef = p.avgEntryPrice > 0 ? p.avgEntryPrice : (p.entryPrice || quote.markPrice)
        const pendingRef = p.entryPrice && p.entryPrice > 0 ? p.entryPrice : quote.markPrice

        if (this.risk.isDailyLossTriggered(snap.dailyNetPnlUsdt)) {
          this.emitDailyLossReviewWakeupIfNeeded(p.env, p.accountKey, p.sessionId, p.symbol, snap.dailyNetPnlUsdt)
        }
        const modMetrics = this.risk.validateModifyProtection({
          env: p.env,
          side: p.side,
          entryPrice: entryRef,
          riskQty: totalRiskQty.toFixed(),
          openQty: openExposure.toFixed(),
          openEntryPrice: entryRef,
          pendingQty: pendingAddQty.toFixed(),
          pendingEntryPrice: pendingRef,
          currentStopLoss: p.stopLossPrice,
          newStopLoss: newSl,
          newTakeProfit: newTp,
          markPrice: quote.markPrice,
          dailyNetPnlUsdt: snap.dailyNetPnlUsdt,
        })
        if (modMetrics.advisoryWarning) {
          p.marketSnapshot = { ...p.marketSnapshot, riskAdvisory: modMetrics.advisoryWarning }
        }

        const exitSide: 'BUY' | 'SELL' = p.side === 'LONG' ? 'SELL' : 'BUY'
        const posSide = p.hedgeMode ? p.side : 'BOTH'

        if (newSl != null) {
          if (openExposure.gt(0)) {
            const oldSlCid = p.slClientId
            const oldSlId = p.slOrderId
            const nextSlCid = makeClientId('dshSL')
            this.registerPlanOrder({
              accountKey: p.accountKey,
              clientOrderId: nextSlCid,
              planId: p.planId,
              symbol: p.symbol,
              role: 'SL',
              side: exitSide,
              origQty: openExposure.toFixed(),
              status: 'PENDING_SUBMIT',
            })
            let slOrder: UmOrder
            try {
              slOrder = await port.placeProtectionOrder({
                symbol: p.symbol,
                side: exitSide,
                positionSide: posSide,
                hedgeMode: p.hedgeMode,
                type: 'STOP_MARKET',
                triggerPrice: String(newSl),
                quantity: openExposure.toFixed(),
                clientAlgoId: nextSlCid,
              })
            } catch (slErr) {
              this.handleMcpExtraVerification(slErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
              let adopted: UmOrder | null = null
              if (!(slErr instanceof ExchangeError && slErr.definite)) {
                const qSl = await port
                  .queryOrder({ symbol: p.symbol, clientOrderId: nextSlCid, isAlgo: true })
                  .catch(() => null)
                const qSt = String(qSl?.status || '').toUpperCase()
                if (qSl && qSl.orderId && (qSt === 'NEW' || IN_FLIGHT_ALGO_STATES.has(qSt))) {
                  adopted = qSl
                }
              }
              if (adopted) {
                slOrder = adopted
              } else {
                this.enqueuePendingCancel(p, { clientOrderId: nextSlCid, isAlgo: true })
                this.savePlan(p)
                throw slErr
              }
            }
            this.assertValidProtectionAck(slOrder, '新止损单')
            p.slClientId = slOrder.clientOrderId || nextSlCid
            p.slOrderId = slOrder.orderId
            p.slCoveredQty = openExposure.toFixed()
            p.stopLossPrice = newSl
            p.lastProtectedAt = Date.now()
            this.updatePlanOrderStatusMonotonic(
              p.accountKey,
              p.slClientId,
              String(slOrder.status || 'NEW').toUpperCase(),
              p.slOrderId,
            )
            // P0-9: Persist new SL immediately BEFORE canceling old SL or attempting TP update!
            this.savePlan(p)
            if (oldSlCid && oldSlCid !== p.slClientId) {
              await this.cancelAndTrackProtection(p, port, {
                clientOrderId: oldSlCid,
                orderId: oldSlId,
                isAlgo: true,
              })
              this.updatePlanOrderStatusMonotonic(p.accountKey, oldSlCid, 'CANCELED', oldSlId)
              this.savePlan(p)
            }
          } else {
            p.stopLossPrice = newSl
            this.savePlan(p)
          }
        }

        if (newTp != null) {
          if (openExposure.gt(0)) {
            const oldTpCid = p.tpClientId
            const oldTpId = p.tpOrderId
            const nextTpCid = makeClientId('dshTP')
            this.registerPlanOrder({
              accountKey: p.accountKey,
              clientOrderId: nextTpCid,
              planId: p.planId,
              symbol: p.symbol,
              role: 'TP',
              side: exitSide,
              origQty: openExposure.toFixed(),
              status: 'PENDING_SUBMIT',
            })
            let tpOrder: UmOrder
            try {
              tpOrder = await port.placeProtectionOrder({
                symbol: p.symbol,
                side: exitSide,
                positionSide: posSide,
                hedgeMode: p.hedgeMode,
                type: 'TAKE_PROFIT_MARKET',
                triggerPrice: String(newTp),
                quantity: openExposure.toFixed(),
                clientAlgoId: nextTpCid,
              })
            } catch (tpErr) {
              this.handleMcpExtraVerification(tpErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
              let adoptedTp: UmOrder | null = null
              if (!(tpErr instanceof ExchangeError && tpErr.definite)) {
                const qTp = await port
                  .queryOrder({ symbol: p.symbol, clientOrderId: nextTpCid, isAlgo: true })
                  .catch(() => null)
                const qTpSt = String(qTp?.status || '').toUpperCase()
                if (qTp && qTp.orderId && (qTpSt === 'NEW' || IN_FLIGHT_ALGO_STATES.has(qTpSt))) {
                  adoptedTp = qTp
                }
              }
              if (adoptedTp) {
                tpOrder = adoptedTp
              } else {
                this.enqueuePendingCancel(p, { clientOrderId: nextTpCid, isAlgo: true })
                this.savePlan(p)
                throw tpErr
              }
            }
            this.assertValidProtectionAck(tpOrder, '新止盈单')
            p.tpClientId = tpOrder.clientOrderId || nextTpCid
            p.tpOrderId = tpOrder.orderId
            p.tpCoveredQty = openExposure.toFixed()
            p.takeProfitPrice = newTp
            this.updatePlanOrderStatusMonotonic(
              p.accountKey,
              p.tpClientId,
              String(tpOrder.status || 'NEW').toUpperCase(),
              p.tpOrderId,
            )
            this.savePlan(p)
            if (oldTpCid && oldTpCid !== p.tpClientId) {
              await this.cancelAndTrackProtection(p, port, {
                clientOrderId: oldTpCid,
                orderId: oldTpId,
                isAlgo: true,
              })
              this.updatePlanOrderStatusMonotonic(p.accountKey, oldTpCid, 'CANCELED', oldTpId)
              this.savePlan(p)
            }
          } else {
            p.takeProfitPrice = newTp
            this.savePlan(p)
          }
        }

        if (p.riskDecisionDeadlineAt > 0 || p.riskBreachReason) {
          const localActive = this.listPlans({ env: p.env, accountKey: p.accountKey, activeOnly: true, limit: 200 })
          const { openEntryOrders, effectiveExistingPositions } = this.collectAccountExposureContext(
            localActive,
            snap,
            p.symbol,
            quote.markPrice,
          )
          let otherExp = new Decimal(0)
          for (const pos of effectiveExistingPositions) {
            if (pos.symbol === p.symbol && pos.side === p.side) continue
            otherExp = otherExp.plus(new Decimal(pos.qty || '0').abs().mul(pos.markPrice > 0 ? pos.markPrice : pos.entryPrice))
          }
          for (const ord of openEntryOrders) {
            if (ord.symbol === p.symbol) continue
            otherExp = otherExp.plus(new Decimal(ord.remainingQty || '0').abs().mul(ord.price || 0))
          }
          const postModRisk = this.risk.exceedsMergedHardRisk({
            symbol: p.symbol,
            side: p.side,
            mergedOpenQty: openExposure.toFixed(),
            mergedAvgEntryPrice: entryRef,
            pendingQty: pendingAddQty.toFixed(),
            pendingEntryPrice: pendingRef,
            stopLossPrice: p.stopLossPrice,
            markPrice: quote.markPrice,
            otherSymbolExposureUsdt: otherExp.toNumber(),
          })
          if (!postModRisk.exceeded) {
            this.clearRiskWatchdogInMemory(p)
            p.lastError = ''
            this.savePlan(p)
          }
        }

        const updatedPlan = this.getPlan(planId)!
        if (this.onPushEvent) {
          try {
            const curOpen = Decimal.max(0, new Decimal(updatedPlan.filledQty).minus(updatedPlan.closedQty)).toFixed()
            this.onPushEvent({
              kind: 'protection_move',
              env: updatedPlan.env,
              planId: updatedPlan.planId,
              symbol: updatedPlan.symbol,
              side: updatedPlan.side,
              openQty: curOpen,
              avgEntryPrice: updatedPlan.avgEntryPrice,
              stopLossPrice: updatedPlan.stopLossPrice,
              takeProfitPrice: updatedPlan.takeProfitPrice,
            })
          } catch {}
        }
        try {
          this.onPlanProtectionModified?.({ ...updatedPlan })
        } catch {}
        return updatedPlan
      })
    })
  }

  /**
   * Cancels all working ENTRY / ADD child orders for `p` inside `withPlanLock(planId)`,
   * syncing any discovered race fills & commissions onto `p` BEFORE propagating any error.
   */
  private async cancelAllWorkingEntriesInLock(
    p: TradePlanRecord,
    port: UmExecutionPort,
    errPrefix = '撤销入场挂单未获确认',
    onNeedProtect?: () => void,
  ): Promise<{ needProtect: boolean }> {
    let needProtect = false
    const TERMINAL_ORD_ST = new Set(['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED', 'NOT_FOUND'])
    const trackedEntryRows = this.store.db
      .prepare(
        `SELECT * FROM quant_plan_orders
         WHERE account_key=? AND plan_id=? AND role IN ('ENTRY','ADD')
         ORDER BY created_at ASC`,
      )
      .all(p.accountKey, p.planId)
      .map((r) => this.rowToPlanOrder(r))

    const targets = new Map<string, { clientOrderId: string; orderId?: string }>()
    for (const r of trackedEntryRows) {
      if (!TERMINAL_ORD_ST.has(r.status.toUpperCase())) {
        targets.set(r.clientOrderId, { clientOrderId: r.clientOrderId, orderId: r.orderId || undefined })
      }
    }
    if (
      p.entryClientId &&
      !targets.has(p.entryClientId) &&
      !(p.status === 'ARMED' && trackedEntryRows.length === 0)
    ) {
      const curRow = trackedEntryRows.find((r) => r.clientOrderId === p.entryClientId)
      if (!curRow || !TERMINAL_ORD_ST.has(curRow.status.toUpperCase())) {
        targets.set(p.entryClientId, { clientOrderId: p.entryClientId, orderId: p.entryOrderId || undefined })
      }
    }

    if (targets.size === 0) {
      return { needProtect: false }
    }

    let deferredCancelErr: unknown = null
    for (const target of targets.values()) {
      let latestOrder: UmOrder | null = null
      let queryConfirmedMissing = false
      try {
        latestOrder = await port.cancelOrder({
          symbol: p.symbol,
          clientOrderId: target.clientOrderId,
          orderId: target.orderId,
          isAlgo: false,
        })
      } catch (cancelErr) {
        this.handleMcpExtraVerification(cancelErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
        try {
          latestOrder = await port.queryOrder({
            symbol: p.symbol,
            clientOrderId: target.clientOrderId,
            orderId: target.orderId,
            isAlgo: false,
          })
          if (!latestOrder) queryConfirmedMissing = true
        } catch (qErr) {
          this.handleMcpExtraVerification(qErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
        }
        if (!latestOrder) {
          if (queryConfirmedMissing && isUnknownOrderError(cancelErr)) {
            this.updatePlanOrderStatusMonotonic(p.accountKey, target.clientOrderId, 'NOT_FOUND')
            const cRef = p.execPolicy?.childEntries?.find((c) => c.clientOrderId === target.clientOrderId)
            if (cRef) cRef.status = 'CANCELED'
            continue
          }
          deferredCancelErr ??= cancelErr
        }
      }

      if (latestOrder) {
        if (target.clientOrderId === p.entryClientId && latestOrder.orderId) {
          p.entryOrderId = latestOrder.orderId
        }
        const cRef = p.execPolicy?.childEntries?.find((c) => c.clientOrderId === target.clientOrderId)
        if (cRef) {
          if (latestOrder.orderId) cRef.orderId = latestOrder.orderId
          cRef.status = latestOrder.status || cRef.status
        }
        if (this.syncEntryOrderProgress(p, latestOrder.executedQty, latestOrder.avgPrice, target.clientOrderId)) {
          const prevOrd = this.findPlanOrder(p.accountKey, p.symbol, target.clientOrderId)
          const prevExecForTca = Decimal.max(0, new Decimal(prevOrd?.execQty || '0'))
          const deltaForTca = Decimal.max(0, new Decimal(latestOrder.executedQty || '0').minus(prevExecForTca))
          const prevOrdFee = prevOrd?.feeUsdt ?? (target.clientOrderId === p.entryClientId ? p.entryOrderFeeUsdt : 0)
          if (Number(latestOrder.feeUsdt) > 0 && Number(latestOrder.feeUsdt) > prevOrdFee) {
            const inc = Number(latestOrder.feeUsdt) - prevOrdFee
            if (target.clientOrderId === p.entryClientId) {
              p.entryOrderFeeUsdt = Number(Number(latestOrder.feeUsdt).toFixed(6))
            }
            p.feeUsdt = Number((p.feeUsdt + inc).toFixed(6))
          }
          if (p.tcaMetrics) {
            const liveMk = this.getLatestTick(p.symbol)?.markPrice || Number(p.marketSnapshot?.markPrice || 0)
            updateFillTcaMetrics(p.tcaMetrics, p.side, p.avgEntryPrice, liveMk, 1, Date.now())
            if (deltaForTca.gt(0)) {
              const isMaker = this.inferOrderMakerFlag(latestOrder, undefined, true)
              recordTcaMakerTakerFill(p.tcaMetrics, deltaForTca.toNumber(), isMaker)
            }
          }
          const curOpen = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
          if (curOpen.gt(0) && (!p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(curOpen))) {
            p.status = 'PROTECTING'
            needProtect = true
            onNeedProtect?.()
          }
          this.savePlan(p)
        }
        check(
          !['NEW', 'PARTIALLY_FILLED'].includes(String(latestOrder.status || '').toUpperCase()),
          `${errPrefix}（交易所订单仍处于 ${latestOrder.status}）`,
        )
        this.updatePlanOrderStatusMonotonic(p.accountKey, target.clientOrderId, latestOrder.status, latestOrder.orderId)
      }
    }

    if (deferredCancelErr) {
      throw deferredCancelErr
    }
    return { needProtect }
  }

  private recordOrderMakerTakerFill(
    tca: PlanTcaMetrics,
    deltaQty: Decimal,
    orderLike: {
      type?: string
      orderType?: string
      isAlgo?: boolean
      timeInForce?: string
      isMaker?: boolean
      fills?: UmOrderTradeFill[]
    },
    liveEvent?: UmOrderEvent,
    wasPreviouslyResting = false,
  ): void {
    if (!deltaQty.gt(0)) return
    if (
      !liveEvent &&
      Array.isArray(orderLike.fills) &&
      orderLike.fills.length > 1 &&
      orderLike.fills.every((f) => typeof f.isMaker === 'boolean' && Number(f.qty) > 0)
    ) {
      let makerSum = new Decimal(0)
      let takerSum = new Decimal(0)
      for (const f of orderLike.fills) {
        const fq = new Decimal(f.qty)
        if (f.isMaker) makerSum = makerSum.plus(fq)
        else takerSum = takerSum.plus(fq)
      }
      const tot = makerSum.plus(takerSum)
      if (tot.gt(0)) {
        const mShare = deltaQty.mul(makerSum).div(tot)
        const tShare = Decimal.max(0, deltaQty.minus(mShare))
        if (mShare.gt(0)) recordTcaMakerTakerFill(tca, mShare.toNumber(), true)
        if (tShare.gt(0)) recordTcaMakerTakerFill(tca, tShare.toNumber(), false)
        return
      }
    }
    const isMaker = this.inferOrderMakerFlag(orderLike, liveEvent, wasPreviouslyResting)
    recordTcaMakerTakerFill(tca, deltaQty.toNumber(), isMaker)
  }

  private inferOrderMakerFlag(
    orderLike: {
      type?: string
      orderType?: string
      isAlgo?: boolean
      timeInForce?: string
      isMaker?: boolean
      fills?: UmOrderTradeFill[]
    },
    liveEvent?: UmOrderEvent,
    wasPreviouslyResting = false,
  ): boolean {
    if (typeof liveEvent?.isMaker === 'boolean') return liveEvent.isMaker
    if (typeof orderLike.isMaker === 'boolean') return orderLike.isMaker
    if (Array.isArray(orderLike.fills) && orderLike.fills.length > 0 && typeof orderLike.fills[0]?.isMaker === 'boolean') {
      return Boolean(orderLike.fills[0].isMaker)
    }
    const typ = String(orderLike.type || orderLike.orderType || '').toUpperCase()
    const tif = String(liveEvent?.timeInForce || orderLike.timeInForce || '').toUpperCase()
    if (orderLike.isAlgo || typ === 'MARKET' || typ.includes('STOP') || typ.includes('TAKE_PROFIT')) return false
    if (tif === 'IOC' || tif === 'FOK') return false
    if (tif === 'GTX') return true
    return wasPreviouslyResting
  }

  /**
   * Non-throwing multi-slice working entry/add cancellation for passive settlement, emergency close,
   * external flatten reconciliation, and passive risk-breach cleanup.
   * Ensures EVERY working ZONE_LADDER child order and active algo loop is canceled/deactivated so zero orphan slices remain.
   */
  private async cancelAllWorkingEntriesSoftInLock(
    p: TradePlanRecord,
    port: UmExecutionPort,
    opts?: { enqueueOnFail?: boolean },
  ): Promise<{ allOk: boolean; didAddFill: boolean }> {
    let allOk = true
    let didAddFill = false
    if (p.execPolicy) {
      if (p.execPolicy.smartEntry) p.execPolicy.smartEntry.active = false
      p.execPolicy.toxicityPaused = false
      p.execPolicy.pausedSlices = undefined
    }

    const TERMINAL_ORD_ST = new Set(['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED', 'NOT_FOUND'])
    const trackedEntryRows = this.store.db
      .prepare(
        `SELECT * FROM quant_plan_orders
         WHERE account_key=? AND plan_id=? AND role IN ('ENTRY','ADD')
         ORDER BY created_at ASC`,
      )
      .all(p.accountKey, p.planId)
      .map((r) => this.rowToPlanOrder(r))

    const targets = new Map<string, { clientOrderId: string; orderId?: string }>()
    for (const r of trackedEntryRows) {
      if (!TERMINAL_ORD_ST.has(r.status.toUpperCase())) {
        targets.set(r.clientOrderId, { clientOrderId: r.clientOrderId, orderId: r.orderId || undefined })
      }
    }
    if (
      p.entryClientId &&
      !targets.has(p.entryClientId) &&
      !(p.status === 'ARMED' && trackedEntryRows.length === 0)
    ) {
      const curRow = trackedEntryRows.find((r) => r.clientOrderId === p.entryClientId)
      if (!curRow || !TERMINAL_ORD_ST.has(curRow.status.toUpperCase())) {
        targets.set(p.entryClientId, { clientOrderId: p.entryClientId, orderId: p.entryOrderId || undefined })
      }
    }

    for (const target of targets.values()) {
      const res = await this.cancelOrderVerified(
        port,
        {
          symbol: p.symbol,
          clientOrderId: target.clientOrderId,
          orderId: target.orderId,
          isAlgo: false,
        },
        p,
      )
      if (res.order) {
        if (target.clientOrderId === p.entryClientId && res.order.orderId) {
          p.entryOrderId = res.order.orderId
        }
        const cRef = p.execPolicy?.childEntries?.find((c) => c.clientOrderId === target.clientOrderId)
        if (cRef) {
          if (res.order.orderId) cRef.orderId = res.order.orderId
          cRef.status = res.order.status || cRef.status
        }
        const prevOrd = this.findPlanOrder(p.accountKey, p.symbol, target.clientOrderId)
        const prevExec = Decimal.max(0, new Decimal(prevOrd?.execQty || '0'))
        if (this.syncEntryOrderProgress(p, res.order.executedQty, res.order.avgPrice, target.clientOrderId)) {
          didAddFill = true
          const deltaQ = Decimal.max(0, new Decimal(res.order.executedQty || '0').minus(prevExec))
          const prevOrdFee = prevOrd?.feeUsdt ?? (target.clientOrderId === p.entryClientId ? p.entryOrderFeeUsdt : 0)
          if (Number(res.order.feeUsdt) > 0 && Number(res.order.feeUsdt) > prevOrdFee) {
            const inc = Number(res.order.feeUsdt) - prevOrdFee
            if (target.clientOrderId === p.entryClientId) {
              p.entryOrderFeeUsdt = Number(Number(res.order.feeUsdt).toFixed(6))
            }
            p.feeUsdt = Number((p.feeUsdt + inc).toFixed(6))
          }
          if (p.tcaMetrics) {
            const liveMk = this.getLatestTick(p.symbol)?.markPrice || Number(p.marketSnapshot?.markPrice || 0)
            updateFillTcaMetrics(p.tcaMetrics, p.side, p.avgEntryPrice, liveMk, 1, Date.now())
            if (deltaQ.gt(0)) {
              recordTcaMakerTakerFill(p.tcaMetrics, deltaQ.toNumber(), this.inferOrderMakerFlag(res.order, undefined, true))
            }
          }
        }
      }
      if (res.ok) {
        const finalSt = res.order?.status || 'CANCELED'
        this.updatePlanOrderStatusMonotonic(p.accountKey, target.clientOrderId, finalSt, res.order?.orderId || target.orderId)
        const cRef = p.execPolicy?.childEntries?.find((c) => c.clientOrderId === target.clientOrderId)
        if (cRef && !['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED'].includes(String(cRef.status || '').toUpperCase())) {
          cRef.status = 'CANCELED'
        }
      } else {
        allOk = false
        if (opts?.enqueueOnFail) {
          this.enqueuePendingCancel(p, {
            clientOrderId: target.clientOrderId,
            orderId: res.order?.orderId || target.orderId,
            isAlgo: false,
          })
        }
      }
    }

    if (allOk && new Decimal(p.filledQty).lt(p.targetQty)) {
      p.targetQty = p.filledQty
    }
    return { allOk, didAddFill }
  }

  private async cancelPlanInternal(planId: string, port: UmExecutionPort, reason: string): Promise<TradePlanRecord> {
    let needProtect = false
    try {
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p || TERMINAL_PLAN_STATES.has(p.status)) return
        check(
          new Decimal(p.filledQty).lt(p.targetQty),
          '该交易计划入场单已全部成交并处于持仓保护中，不可撤销保护（如需离场请调用 action="close"）',
        )

        const res = await this.cancelAllWorkingEntriesInLock(p, port, '撤销入场挂单未获确认', () => {
          needProtect = true
        })
        if (res.needProtect) needProtect = true

        if (p.execPolicy) {
          if (p.execPolicy.smartEntry) p.execPolicy.smartEntry.active = false
          p.execPolicy.toxicityPaused = false
          p.execPolicy.pausedSlices = undefined
        }
        if (p.tcaMetrics) {
          const tickNow = this.getLatestTick(p.symbol)
          if (tickNow) updatePreFillTcaOnTick(p.tcaMetrics, p.side, p.takeProfitPrice, tickNow)
        }

        const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        const canceledUnfilled = Decimal.max(0, new Decimal(p.targetQty).minus(p.filledQty)).toFixed()
        const ordRole: 'ENTRY' | 'ADD' =
          this.findPlanOrder(p.accountKey, p.symbol, p.entryClientId)?.role === 'ADD' ? 'ADD' : 'ENTRY'
        if (openExposure.lte(0)) {
          const now = Date.now()
          p.status = 'CANCELED'
          p.closeReason = reason
          p.closedDay = utc8DayKey(now)
          p.closedAt = now
          this.savePlan(p)
          this.mirror.appendJsonl('trades.jsonl', p)
          if (new Decimal(canceledUnfilled).gt(0)) {
            this.emitOrderHangCancelPush(p, 'canceled', ordRole, canceledUnfilled, p.entryPrice, reason)
          }
        } else {
          p.targetQty = p.filledQty
          p.status = 'PROTECTING'
          this.savePlan(p)
          needProtect = true
          if (new Decimal(canceledUnfilled).gt(0)) {
            this.emitOrderHangCancelPush(p, 'canceled', ordRole, canceledUnfilled, p.entryPrice, reason)
          }
        }
      })
    } finally {
      if (needProtect) {
        await this.ensureProtection(planId, port)
      }
    }
    return this.getPlan(planId)!
  }

  async cancelPlan(input: Dict, callerMeta?: { isLeadCaller?: boolean }): Promise<TradePlanRecord> {
    check(this.risk.config.mode !== 'manual', '当前处于「手动确认」模式')
    check(
      !input.cancelStopLoss && !this.isProtectedStopOrder(String(input.clientOrderId || ''), String(input.orderId || '')),
      '硬风控拦截：严禁单方面撤销持仓中的止损保护单！如需平仓请用 close，如需收紧止损请用 modify_protection',
    )
    const planId = String(input.planId || '').trim()
    const existing = this.getPlan(planId)
    check(existing, '未找到对应交易计划: ' + planId)
    check(this.risk.config.mode === existing.env, '当前交易授权模式与该计划所属环境不一致，禁止跨环境操作存量计划')
    const port = this.resolvePort(existing.env)
    check(existing.env === port.env && existing.accountKey === port.accountKey(), '交易计划所属环境或账户与当前不一致')
    const reason = String(input.reason || 'USER_OR_AGENT_CANCELED_UNFILLED')
    const res = await this.cancelPlanInternal(planId, port, reason)
    if (!callerMeta?.isLeadCaller) {
      if (TERMINAL_PLAN_STATES.has(res.status)) {
        this.emitTerminalWakeupOnce(res, {
          priority: 'TRADE',
          summary: `${res.symbol} ${res.side} 未成交入场挂单已撤销 (${res.closeReason || reason})`,
          detail: {
            event: 'PLAN_ENTRY_CANCELED',
            planId: res.planId,
            symbol: res.symbol,
            side: res.side,
            reason: res.closeReason || reason,
            filledQty: res.filledQty,
          },
        })
      } else if (new Decimal(res.filledQty || '0').gt(0)) {
        this.onWakeNotice?.({
          env: res.env,
          accountKey: res.accountKey,
          sessionId: res.sessionId,
          priority: 'TRADE',
          summary: `${res.symbol} ${res.side} 剩余未成交入场挂单已撤销 (${reason})，存量仓位 ${res.filledQty} 继续受止损保护`,
          detail: {
            event: 'PLAN_PARTIAL_REMAINDER_CANCELED',
            planId: res.planId,
            symbol: res.symbol,
            side: res.side,
            reason,
            filledQty: res.filledQty,
          },
        })
      }
    } else if (res.status === 'CANCELED') {
      this.emittedTerminalWakePlans.add(res.planId)
    }
    return res
  }

  async closePlan(input: Dict, callerMeta?: { isLeadCaller?: boolean }): Promise<TradePlanRecord> {
    check(this.risk.config.mode !== 'manual', '当前处于「手动确认」模式')
    const planId = String(input.planId || '').trim()
    const existing = this.getPlan(planId)
    check(existing, '未找到对应交易计划: ' + planId)
    check(this.risk.config.mode === existing.env, '当前交易授权模式与该计划所属环境不一致，禁止跨环境操作存量计划')
    const port = this.resolvePort(existing.env)
    check(existing.env === port.env && existing.accountKey === port.accountKey(), '交易计划所属环境或账户与当前不一致')

    const rawCloseMode = String(input.execMode || input.type || input.closeType || 'MARKET')
      .trim()
      .toUpperCase()
    check(
      rawCloseMode === 'MARKET' || rawCloseMode === 'LIMIT' || rawCloseMode === 'SMART_GTX',
      '平仓订单类型须为 MARKET、LIMIT 或 SMART_GTX',
    )
    const isSmartGtxClose = rawCloseMode === 'SMART_GTX'
    let closeType: 'MARKET' | 'LIMIT' = isSmartGtxClose ? 'LIMIT' : (rawCloseMode as 'MARKET' | 'LIMIT')

    let needResizeProtection = false
    let partialCloseDecisionArgs: {
      symbol: string
      strategyId: string
      strategyVersion: string
      strategyHash: string
      modelId: string
      sessionId: string
      reason: string
      marketSnapshot: Dict
    } | null = null

    try {
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)!
        if (TERMINAL_PLAN_STATES.has(p.status)) return

        // P0-2 & P0-3: Never silently swallow cancel failure on unfilled/partial entry orders (including Zone Ladder),
        // and immediately persist any newly discovered partial fill + queue post-lock SL attachment!
        if (new Decimal(p.filledQty).lt(p.targetQty)) {
          const entryCancelRes = await this.cancelAllWorkingEntriesInLock(
            p,
            port,
            '撤销未成交入场挂单失败，已拒绝假关闭计划',
            () => {
              needResizeProtection = true
            },
          )
          if (entryCancelRes.needProtect) needResizeProtection = true
          if (p.execPolicy) {
            if (p.execPolicy.smartEntry) p.execPolicy.smartEntry.active = false
            p.execPolicy.toxicityPaused = false
            p.execPolicy.pausedSlices = undefined
          }
        }

        // Cancel any pre-existing working LIMIT close order before placing a replacement close order!
        if (p.closeClientId) {
          const prevClose = await this.cancelOrderVerified(
            port,
            {
              symbol: p.symbol,
              clientOrderId: p.closeClientId,
              orderId: p.closeOrderId || undefined,
              isAlgo: false,
            },
            p,
          )
          if (prevClose.order) {
            const prevCloseRow = this.findPlanOrder(
              p.accountKey,
              p.symbol,
              p.closeClientId,
              prevClose.order.orderId || p.closeOrderId,
            )
            const prevExec = Decimal.max(
              new Decimal(prevCloseRow?.execQty || '0'),
              new Decimal(p.closeFilledQty || '0'),
            )
            const openBeforePrev = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
            const previewPrevDelta = Decimal.min(
              openBeforePrev,
              Decimal.max(0, new Decimal(prevClose.order.executedQty || '0').minus(prevExec)),
            )
            const remAfterPrevPreview = Decimal.max(0, openBeforePrev.minus(previewPrevDelta))
            let prevOrphanPending = false
            if (previewPrevDelta.gt(0) && remAfterPrevPreview.lte(0)) {
              if (p.slClientId) {
                const ok = await this.cancelAndTrackProtection(p, port, {
                  clientOrderId: p.slClientId,
                  orderId: p.slOrderId,
                  isAlgo: true,
                })
                p.slClientId = ''
                p.slOrderId = ''
                p.slCoveredQty = '0'
                if (!ok) prevOrphanPending = true
              }
              if (p.tpClientId) {
                const ok = await this.cancelAndTrackProtection(p, port, {
                  clientOrderId: p.tpClientId,
                  orderId: p.tpOrderId,
                  isAlgo: true,
                })
                p.tpClientId = ''
                p.tpOrderId = ''
                p.tpCoveredQty = '0'
                if (!ok) prevOrphanPending = true
              }
              if (!(await this.drainPendingCancels(p, port))) prevOrphanPending = true
            }
            const fallbackPx = Number(prevClose.order.price) > 0 ? Number(prevClose.order.price) : p.avgEntryPrice
            const { delta: inc, sliceExitPrice, closedTransitioned } = this.applyReduceOrderLedgerSync(
              p,
              {
                clientOrderId: p.closeClientId,
                orderId: prevClose.order.orderId || p.closeOrderId,
                role: 'CLOSE',
                origQty: prevClose.order.origQty,
              },
              prevClose.order,
              fallbackPx,
              {
                closeReason: 'ACTIVE_CLOSE_FILLED',
                deferTerminalClose: prevOrphanPending,
                syncCurrentCloseFields: true,
              },
            )
            if (closedTransitioned) {
              this.mirror.syncClosedTradeRow(p)
              this.emitClosePush(p, inc.toFixed(), p.avgExitPrice, true)
              if (p.realizedPnl - p.feeUsdt < 0) this.checkPostCloseDailyLossWakeup(p)
              if (!callerMeta?.isLeadCaller) {
                this.emitActiveCloseOrPartialWakeup(p, inc.toFixed(), p.avgExitPrice, true, 'ACTIVE_CLOSE_FILLED')
              } else {
                this.emittedTerminalWakePlans.add(p.planId)
              }
            } else if (inc.gt(0)) {
              const remNow = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
              if (remNow.lte(0) && prevOrphanPending) {
                p.status = 'EMERGENCY_CLOSING'
                p.closeReason = 'ACTIVE_CLOSE_FILLED'
                p.lastError = '持仓已平清但存在未确认撤净的旧保护条件单，等待重试'
                this.savePlan(p)
              } else if (remNow.gt(0)) {
                this.emitClosePush(p, inc.toFixed(), sliceExitPrice, false)
                if (!prevClose.ok) {
                  const slOut = !p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(remNow)
                  const tpOut =
                    p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty || '0').eq(remNow))
                  if (slOut || tpOut) {
                    p.status = 'PROTECTING'
                    needResizeProtection = true
                  }
                  this.savePlan(p)
                }
              }
            }
          }
          check(prevClose.ok, `撤销上一笔在途限价平仓单失败 (${prevClose.error || 'UNKNOWN'})，已拒绝重复挂平仓单`)
          if (!TERMINAL_PLAN_STATES.has(p.status)) {
            p.closeClientId = ''
            p.closeOrderId = ''
            p.closeFilledQty = '0'
            p.closeFeeUsdt = 0
          }
        }

        const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (openExposure.lte(0)) {
          if (new Decimal(p.filledQty).gt(0)) {
            let clean = true
            if (p.slClientId) {
              const ok = await this.cancelAndTrackProtection(p, port, { clientOrderId: p.slClientId, orderId: p.slOrderId, isAlgo: true })
              p.slClientId = ''
              p.slOrderId = ''
              p.slCoveredQty = '0'
              if (!ok) clean = false
            }
            if (p.tpClientId) {
              const ok = await this.cancelAndTrackProtection(p, port, { clientOrderId: p.tpClientId, orderId: p.tpOrderId, isAlgo: true })
              p.tpClientId = ''
              p.tpOrderId = ''
              p.tpCoveredQty = '0'
              if (!ok) clean = false
            }
            if (!(await this.drainPendingCancels(p, port))) clean = false
            if (!clean) {
              p.status = 'EMERGENCY_CLOSING'
              p.lastError = '持仓已平清但存在未确认撤净的旧保护条件单，等待重试'
              this.savePlan(p)
            }
            return
          }
          const now = Date.now()
          p.status = 'CANCELED'
          p.closeReason = 'CLOSED_BEFORE_FILL'
          p.closedDay = utc8DayKey(now)
          p.closedAt = now
          this.savePlan(p)
          this.mirror.appendJsonl('trades.jsonl', p)
          this.emitOrderHangCancelPush(p, 'canceled', 'ENTRY', p.targetQty, p.entryPrice, p.closeReason)
          if (!callerMeta?.isLeadCaller) {
            this.emitTerminalWakeupOnce(p, {
              priority: 'TRADE',
              summary: `${p.symbol} ${p.side} 未成交挂单已撤销结清 (${p.closeReason})`,
              detail: {
                event: 'PLAN_ENTRY_CANCELED',
                planId: p.planId,
                symbol: p.symbol,
                side: p.side,
                reason: p.closeReason,
                filledQty: p.filledQty,
              },
            })
          } else {
            this.emittedTerminalWakePlans.add(p.planId)
          }
          return
        }

        const [quote, snap] = await Promise.all([
          port.getMarketQuote(p.symbol).catch(() => null),
          port.getAccountSnapshot(p.symbol, { includeDailyPnl: false, urgent: true }).catch(() => null),
        ])
        this.syncExcursionFromOrderOrSnap(p, null, snap)

        // Aligned A2 & R6-13: Support partial scale-out via `quantity` or `closePct` (0, 100]!
        // Full close tolerates quote=null so users/AI can always flatten 100% during market data hiccups;
        // partial close strictly requires valid verified quote rules (BOTH stepSize > 0 AND minQty > 0)!
        const assertValidPartialRules = () => {
          check(
            quote &&
              Number(quote.stepSize) > 0 &&
              Number(quote.minQty) > 0 &&
              quote.rulesVerified !== false,
            '部分减仓需要获取交易对有效步长与最小下单量规则，当前行情规则暂不可用',
          )
        }
        let reduceQty = openExposure
        let requestedPartial = false
        if (input.quantity != null && input.quantity !== '') {
          const reqQ = new Decimal(String(input.quantity))
          check(reqQ.gt(0), '减仓数量 quantity 必须大于 0')
          if (reqQ.lt(openExposure)) {
            requestedPartial = true
            assertValidPartialRules()
            reduceQty = new Decimal(roundToStep(reqQ.toNumber(), quote!.stepSize, 'down'))
          }
        } else if (input.closePct != null && input.closePct !== '') {
          const pct = Number(input.closePct)
          check(Number.isFinite(pct) && pct > 0 && pct <= 100, '减仓比例 closePct 必须在 (0, 100] 之间')
          if (pct < 100) {
            requestedPartial = true
            assertValidPartialRules()
            const rawQ = openExposure.mul(pct).div(100)
            reduceQty = new Decimal(roundToStep(rawQ.toNumber(), quote!.stepSize, 'down'))
          }
        }
        check(reduceQty.gt(0), '折算后平仓/减仓数量为 0（低于交易对最小步长）')
        const isPartialClose = reduceQty.lt(openExposure)
        if (isPartialClose || requestedPartial) {
          assertValidPartialRules()
          const minQtyDec = new Decimal(quote!.minQty)
          check(reduceQty.gte(minQtyDec), `减仓数量 ${reduceQty.toFixed()} 低于最小下单量 ${minQtyDec.toFixed()}`)
          if (isPartialClose) {
            const remAfterPlan = openExposure.minus(reduceQty)
            check(
              remAfterPlan.gte(minQtyDec),
              `减仓后剩余仓位 ${remAfterPlan.toFixed()} 将低于最小下单量 ${minQtyDec.toFixed()} 形成碎股，请直接全平或调整减仓比例`,
            )
          }
        }

        const exitSide: 'BUY' | 'SELL' = p.side === 'LONG' ? 'SELL' : 'BUY'
        const posSide = p.hedgeMode ? p.side : 'BOTH'
        let formattedLimitPx: string | undefined
        let closeTif: 'GTC' | 'GTX' | undefined
        if (isSmartGtxClose) {
          const marketFallback = input.marketFallback !== false
          if (!quote || !(quote.markPrice > 0)) {
            check(marketFallback, 'SMART_GTX 平仓当前缺少实时盘口行情，且已关闭 marketFallback 市价兜底')
            closeType = 'MARKET'
          } else {
            const wRaw = input.worstPrice != null ? Number(input.worstPrice) : undefined
            if (wRaw != null) check(Number.isFinite(wRaw) && wRaw > 0, 'SMART_GTX 平仓 worstPrice 无效')
            const worstClosePx = wRaw != null ? Number(roundToStep(wRaw, quote.tickSize, 'nearest')) : undefined
            if (worstClosePx != null) {
              if (p.side === 'LONG') {
                check(
                  worstClosePx < quote.markPrice,
                  `平多 SMART_GTX 的 worstPrice (${worstClosePx}) 为防守底线价，必须低于当前标记价 (${quote.markPrice})；若需挂高价静态止盈请改用 execMode="LIMIT" 并指定 price`,
                )
              } else {
                check(
                  worstClosePx > quote.markPrice,
                  `平空 SMART_GTX 的 worstPrice (${worstClosePx}) 为防守上限价，必须高于当前标记价 (${quote.markPrice})；若需挂低价静态止盈请改用 execMode="LIMIT" 并指定 price`,
                )
              }
            }
            const gtxClosePx = computeSmartGtxPrice({ orderSide: exitSide, quote, worstPrice: worstClosePx })
            formattedLimitPx = String(gtxClosePx)
            closeTif = 'GTX'
            const cwSec = Math.max(1, Math.min(60, Math.floor(Number(input.chaseWaitSec ?? 3))))
            const mChases = Math.max(0, Math.min(30, Math.floor(Number(input.maxChases ?? 5))))
            const nowMs = Date.now()
            p.execPolicy ??= { mode: 'LIMIT' }
            p.execPolicy.smartClose = {
              active: true,
              targetCloseQty: reduceQty.toFixed(),
              ...(worstClosePx != null ? { worstPrice: worstClosePx } : {}),
              chaseWaitSec: cwSec,
              maxChases: mChases,
              chasesDone: 0,
              lastChaseAt: nowMs,
              deadlineAt: nowMs + (mChases + 1) * cwSec * 1000,
              marketFallback,
              postOnlyRetries: 0,
            }
          }
        } else if (closeType === 'LIMIT') {
          if (p.execPolicy?.smartClose) p.execPolicy.smartClose.active = false
          const rawPx = Number(input.price ?? input.closePrice)
          check(Number.isFinite(rawPx) && rawPx > 0, 'LIMIT 限价平仓必须提供有效的 price')
          formattedLimitPx = quote ? roundToStep(rawPx, quote.tickSize, 'nearest') : String(rawPx)
          closeTif = (input.timeInForce as any) || 'GTC'
        } else if (p.execPolicy?.smartClose) {
          p.execPolicy.smartClose.active = false
        }

        const closeCid = makeClientId('dshCLS')

        // Section V #3: Pre-persist closeClientId & quant_plan_orders row BEFORE awaiting placeReduceOrder so fast WS commission events match!
        p.closeClientId = closeCid
        p.closeOrderId = ''
        p.closeFilledQty = '0'
        p.closeBaseClosedQty = p.closedQty
        p.closeBaseAvgExitPrice = p.avgExitPrice
        p.closeFeeUsdt = 0
        this.registerPlanOrder({
          accountKey: p.accountKey,
          clientOrderId: closeCid,
          planId: p.planId,
          symbol: p.symbol,
          role: 'CLOSE',
          side: exitSide,
          origQty: reduceQty.toFixed(),
        })
        this.savePlan(p)

        let closeOrder: UmOrder
        try {
          closeOrder = await port.placeReduceOrder({
            symbol: p.symbol,
            side: exitSide,
            positionSide: posSide,
            hedgeMode: p.hedgeMode,
            type: closeType,
            price: formattedLimitPx,
            ...(closeTif ? { timeInForce: closeTif } : {}),
            quantity: reduceQty.toFixed(),
            clientOrderId: closeCid,
          })
        } catch (closeErr) {
          this.handleMcpExtraVerification(closeErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
          if (isSmartGtxClose && closeErr instanceof ExchangeError && closeErr.code === '-5022') {
            // Post-Only crossed moving spread; keep smartClose active to re-peg on next algo step!
            p.closeClientId = ''
            p.closeOrderId = ''
            this.updatePlanOrderStatusMonotonic(p.accountKey, closeCid, 'REJECTED')
            if (p.execPolicy?.smartClose) {
              p.execPolicy.smartClose.lastChaseAt = 0
              p.execPolicy.smartClose.postOnlyRetries = (p.execPolicy.smartClose.postOnlyRetries || 0) + 1
            }
            this.savePlan(p)
            return
          }
          if (closeErr instanceof ExchangeError && closeErr.definite) {
            p.closeClientId = ''
            p.closeOrderId = ''
            if (p.execPolicy?.smartClose) p.execPolicy.smartClose.active = false
            this.updatePlanOrderStatusMonotonic(p.accountKey, closeCid, 'REJECTED')
          }
          // P0-1 & P0-2: Queue SL attachment via `needResizeProtection` (executed in `finally` OUTSIDE planLock — zero deadlock!)
          if (!p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(openExposure)) {
            p.targetQty = p.filledQty
            p.status = 'PROTECTING'
            needResizeProtection = true
          }
          this.savePlan(p)
          throw closeErr
        }

        p.closeClientId = closeOrder.clientOrderId || closeCid
        p.closeOrderId = closeOrder.orderId || ''
        this.syncExcursionFromOrderOrSnap(p, closeOrder, null)

        // P0-1 & IV-2: Settle ONLY actual executedQty, track cumulative closeFilledQty, and NEVER drop SL on unclosed remainder!
        const fallbackPx = Number(closeOrder.price) > 0 ? Number(closeOrder.price) : quote?.markPrice || p.avgEntryPrice
        const closeReason = String(
          input.reason ||
            (isPartialClose
              ? 'PARTIAL_SCALE_OUT'
              : closeType === 'LIMIT'
                ? 'ACTIVE_LIMIT_CLOSE'
                : 'ACTIVE_MARKET_CLOSE'),
        )
        const closeSt = String(closeOrder.status || '').toUpperCase()
        const prevCloseOrd = this.findPlanOrder(p.accountKey, p.symbol, p.closeClientId, p.closeOrderId)
        const prevCloseExec = Decimal.max(0, new Decimal(prevCloseOrd?.execQty || '0'))
        const previewClosedDelta = Decimal.min(
          openExposure,
          Decimal.max(0, new Decimal(closeOrder.executedQty || '0').minus(prevCloseExec)),
        )
        const remainingPreview = Decimal.max(0, openExposure.minus(previewClosedDelta))
        let orphanCleanupPending = false
        if (remainingPreview.lte(0)) {
          if (p.slClientId) {
            const ok = await this.cancelAndTrackProtection(p, port, {
              clientOrderId: p.slClientId,
              orderId: p.slOrderId,
              isAlgo: true,
            })
            p.slClientId = ''
            p.slOrderId = ''
            p.slCoveredQty = '0'
            if (!ok) orphanCleanupPending = true
          }
          if (p.tpClientId) {
            const ok = await this.cancelAndTrackProtection(p, port, {
              clientOrderId: p.tpClientId,
              orderId: p.tpOrderId,
              isAlgo: true,
            })
            p.tpClientId = ''
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
            if (!ok) orphanCleanupPending = true
          }
          if (p.pendingCancelOrders.length > 0) {
            const drained = await this.drainPendingCancels(p, port)
            if (!drained) orphanCleanupPending = true
          }
        }

        const {
          delta: actualClosed,
          sliceExitPrice,
          closedTransitioned,
        } = this.applyReduceOrderLedgerSync(
          p,
          { clientOrderId: p.closeClientId, orderId: p.closeOrderId, role: 'CLOSE', origQty: reduceQty.toFixed() },
          closeOrder,
          fallbackPx,
          {
            closeReason,
            deferTerminalClose: orphanCleanupPending,
            syncCurrentCloseFields: true,
            isInitialPlacementAck: true,
          },
        )

        if (closedTransitioned) {
          this.mirror.syncClosedTradeRow(p)
          this.emitClosePush(p, actualClosed.toFixed(), p.avgExitPrice, true)
          if (p.realizedPnl - p.feeUsdt < 0) this.checkPostCloseDailyLossWakeup(p)
          if (!callerMeta?.isLeadCaller) {
            this.emitActiveCloseOrPartialWakeup(p, actualClosed.toFixed(), p.avgExitPrice, true, closeReason)
          } else {
            this.emittedTerminalWakePlans.add(p.planId)
          }
        } else if (orphanCleanupPending && remainingPreview.lte(0)) {
          p.status = 'EMERGENCY_CLOSING'
          p.closeReason = closeReason
          p.lastError = '持仓已全部平清，但存在未确认撤净的旧保护条件单，正在自动重试清理'
          this.savePlan(p)
        } else if (actualClosed.gt(0) && !TERMINAL_PLAN_STATES.has(p.status)) {
          this.emitClosePush(p, actualClosed.toFixed(), sliceExitPrice, false)
          if (!callerMeta?.isLeadCaller) {
            this.emitActiveCloseOrPartialWakeup(p, actualClosed.toFixed(), sliceExitPrice, false, closeReason)
          }
        }

        const remainingAfter = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (remainingAfter.lte(0)) {
          // Protection orders already canceled or tracked in pendingCancelOrders above
          if (p.riskDecisionDeadlineAt > 0 || p.riskBreachReason) {
            this.clearRiskWatchdogInMemory(p)
            this.savePlan(p)
          }
        } else {
          if (INVALID_PROTECTION_STATES.has(closeSt)) {
            p.closeClientId = ''
            p.closeOrderId = ''
            p.closeFilledQty = '0'
            p.closeFeeUsdt = 0
          }
          p.targetQty = p.filledQty
          if ((p.riskDecisionDeadlineAt > 0 || p.riskBreachReason) && actualClosed.gt(0) && quote && quote.markPrice > 0) {
            const { otherExposureUsdt, liveMarkPrice, freshDataOk } = await this.computeOtherSymbolExposureUsdt(
              port,
              p.accountKey,
              p.symbol,
              p.side,
              quote.markPrice,
            )
            if (freshDataOk) {
              const postCloseRisk = this.risk.exceedsMergedHardRisk({
                symbol: p.symbol,
                side: p.side,
                mergedOpenQty: remainingAfter.toFixed(),
                mergedAvgEntryPrice: p.avgEntryPrice,
                pendingQty: '0',
                stopLossPrice: p.stopLossPrice,
                markPrice: liveMarkPrice,
                otherSymbolExposureUsdt: otherExposureUsdt,
              })
              if (!postCloseRisk.exceeded) {
                this.clearRiskWatchdogInMemory(p)
              } else {
                p.riskBreachReason = postCloseRisk.reason
              }
            }
          }
          const slOutOfSync = !p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(remainingAfter)
          const tpOutOfSync =
            p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty || '0').eq(remainingAfter))
          if (actualClosed.gt(0) || slOutOfSync || tpOutOfSync) {
            p.status = 'PROTECTING'
            if (actualClosed.gt(0) && !isPartialClose) {
              p.lastError = `平仓单仅部分成交 ${actualClosed.toFixed()}/${openExposure.toFixed()}，剩余仓位正在同步止损保护`
            } else if (actualClosed.gt(0) && isPartialClose) {
              p.lastError = ''
            }
            this.savePlan(p)
            needResizeProtection = true
          } else {
            if (INVALID_PROTECTION_STATES.has(closeSt)) {
              p.lastError = `平仓委托未成交 (${closeOrder.status})，原止损保护单继续生效`
            }
            this.savePlan(p)
          }
        }

        if (isPartialClose) {
          partialCloseDecisionArgs = {
            symbol: p.symbol,
            strategyId: p.strategyId,
            strategyVersion: p.strategyVersion,
            strategyHash: p.strategyHash,
            modelId: p.modelId,
            sessionId: p.sessionId,
            reason: closeReason,
            marketSnapshot: p.marketSnapshot,
          }
        }
      })
    } finally {
      if (needResizeProtection) {
        await this.ensureProtection(planId, port, { suppressEntryWake: true })
      }
    }

    if (partialCloseDecisionArgs) {
      const dec: {
        symbol: string
        strategyId: string
        strategyVersion: string
        strategyHash: string
        modelId: string
        sessionId: string
        reason: string
        marketSnapshot: Dict
      } = partialCloseDecisionArgs
      this.recordDecisionInternal({
        env: port.env,
        accountKey: port.accountKey(),
        sessionId: dec.sessionId,
        symbol: dec.symbol,
        decision: 'partial_close',
        strategyId: dec.strategyId,
        strategyVersion: dec.strategyVersion,
        strategyHash: dec.strategyHash,
        memoryHash: this.mirror.computeMemoryHash(),
        modelId: dec.modelId,
        reason: dec.reason,
        planId,
        marketSnapshot: dec.marketSnapshot,
      })
    }

    const finalClosePlan = this.getPlan(planId)!
    if (
      closeType === 'LIMIT' &&
      !TERMINAL_PLAN_STATES.has(finalClosePlan.status) &&
      finalClosePlan.closeClientId
    ) {
      const closeRow = this.findPlanOrder(finalClosePlan.accountKey, finalClosePlan.symbol, finalClosePlan.closeClientId)
      const pendCloseQty = closeRow
        ? Decimal.max(0, new Decimal(closeRow.origQty || '0').minus(closeRow.execQty || '0')).toFixed()
        : Decimal.max(0, new Decimal(finalClosePlan.filledQty).minus(finalClosePlan.closedQty)).toFixed()
      if (new Decimal(pendCloseQty).gt(0)) {
        const limitPx = Number(input.price ?? input.closePrice ?? 0) || null
        this.emitOrderHangCancelPush(finalClosePlan, 'placed', 'CLOSE', pendCloseQty, limitPx)
      }
    }
    return finalClosePlan
  }

  /**
   * Aligned A2: Cancel a working LIMIT reduce/partial-close order without touching STOP_MARKET protection!
   */
  async cancelCloseOrder(input: Dict): Promise<TradePlanRecord> {
    check(this.risk.config.mode !== 'manual', '当前处于「手动确认」模式')
    const planId = String(input.planId || '').trim()
    const existing = this.getPlan(planId)
    check(existing, '未找到对应交易计划: ' + planId)
    check(this.risk.config.mode === existing.env, '当前交易授权模式与该计划所属环境不一致，禁止跨环境操作存量计划')
    const port = this.resolvePort(existing.env)
    check(existing.env === port.env && existing.accountKey === port.accountKey(), '交易计划所属环境或账户与当前不一致')

    let needResizeProtection = false
    try {
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        check(p && !TERMINAL_PLAN_STATES.has(p.status), '交易计划已结束，无在途平仓挂单可撤')
        check(p.closeClientId, '当前交易计划没有在途的主动平仓/减仓挂单')

        const res = await this.cancelOrderVerified(
          port,
          {
            symbol: p.symbol,
            clientOrderId: p.closeClientId,
            orderId: p.closeOrderId || undefined,
            isAlgo: false,
          },
          p,
        )
        if (res.order) {
          const fallbackPx = Number(res.order.price) > 0 ? Number(res.order.price) : p.avgEntryPrice
          const { delta, sliceExitPrice, closedTransitioned } = this.applyReduceOrderLedgerSync(
            p,
            { clientOrderId: p.closeClientId, orderId: res.order.orderId || p.closeOrderId, role: 'CLOSE' },
            res.order,
            fallbackPx,
            { closeReason: 'ACTIVE_LIMIT_CLOSE_PARTIAL', syncCurrentCloseFields: true },
          )
          if (closedTransitioned) {
            this.mirror.syncClosedTradeRow(p)
            this.emitClosePush(p, delta.toFixed(), p.avgExitPrice, true)
            if (p.realizedPnl - p.feeUsdt < 0) this.checkPostCloseDailyLossWakeup(p)
          } else if (delta.gt(0)) {
            this.emitClosePush(p, delta.toFixed(), sliceExitPrice, false)
            // R5-08: Queue SL/TP downsize BEFORE throwing if cancel was unconfirmed after discovering a partial fill!
            const remNow = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
            if (remNow.gt(0)) {
              const slOut = !p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(remNow)
              const tpOut = p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty || '0').eq(remNow))
              if (slOut || tpOut) {
                p.status = 'PROTECTING'
                needResizeProtection = true
              }
            }
            this.savePlan(p)
          }
        }
        check(res.ok, `撤销在途限价平仓挂单未获确认 (${res.error || 'UNKNOWN'})`)
        this.updatePlanOrderStatusMonotonic(
          p.accountKey,
          p.closeClientId,
          res.order?.status || 'CANCELED',
          res.order?.orderId || p.closeOrderId,
        )

        const closeRow = this.findPlanOrder(p.accountKey, p.symbol, p.closeClientId)
        const effectiveCloseExec = Decimal.max(
          new Decimal(closeRow?.execQty || '0'),
          new Decimal(p.closeFilledQty || '0'),
          new Decimal(res.order?.executedQty || '0'),
        )
        const canceledCloseQty = closeRow
          ? Decimal.max(0, new Decimal(closeRow.origQty || '0').minus(effectiveCloseExec)).toFixed()
          : '0'
        const canceledClosePx = res.order && Number(res.order.price) > 0 ? Number(res.order.price) : null

        p.closeClientId = ''
        p.closeOrderId = ''
        p.closeFilledQty = '0'
        p.closeFeeUsdt = 0
        if (p.execPolicy?.smartClose) p.execPolicy.smartClose.active = false
        if (new Decimal(canceledCloseQty).gt(0)) {
          this.emitOrderHangCancelPush(p, 'canceled', 'CLOSE', canceledCloseQty, canceledClosePx, 'ACTIVE_LIMIT_CLOSE_CANCELED')
        }

        const rem = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (rem.lte(0)) {
          let clean = true
          if (p.slClientId) {
            const ok = await this.cancelAndTrackProtection(p, port, { clientOrderId: p.slClientId, orderId: p.slOrderId, isAlgo: true })
            p.slClientId = ''
            p.slOrderId = ''
            p.slCoveredQty = '0'
            if (!ok) clean = false
          }
          if (p.tpClientId) {
            const ok = await this.cancelAndTrackProtection(p, port, { clientOrderId: p.tpClientId, orderId: p.tpOrderId, isAlgo: true })
            p.tpClientId = ''
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
            if (!ok) clean = false
          }
          if (!(await this.drainPendingCancels(p, port))) clean = false
          if (!clean) {
            p.status = 'EMERGENCY_CLOSING'
            p.lastError = '持仓已平清但存在未确认撤净的旧保护条件单，等待重试'
          }
          this.savePlan(p)
        } else {
          const slOutOfSync = !p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(rem)
          const tpOutOfSync = p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty || '0').eq(rem))
          if (slOutOfSync || tpOutOfSync) {
            p.status = 'PROTECTING'
            needResizeProtection = true
          }
          this.savePlan(p)
        }
      })
    } finally {
      if (needResizeProtection) {
        await this.ensureProtection(planId, port, { suppressEntryWake: true })
      }
    }
    return this.getPlan(planId)!
  }

  /**
   * P0-3 & P0-9: Stale-snapshot-proof single-plan reconciliation.
   * Never accepts a pre-fetched account snapshot across entry order queries:
   * 1) Queries entryOrder first & attaches SL if newly filled;
   * 2) Queries SL & TP orders to detect fills;
   * 3) Fetches a fresh post-entry account snapshot;
   * 4) Never cancels a newly attached SL in the same cycle an entry fill was just discovered!
   */
  private async reconcileSinglePlan(planId: string, port: UmExecutionPort, explicitCriticalAlert?: string) {
    const p = this.getPlan(planId)
    if (!p || TERMINAL_PLAN_STATES.has(p.status)) return

    if (p.status === 'EMERGENCY_CLOSING') {
      await this.retryEmergencyClose(planId, port, false)
      return
    }

    // ARMED plans with zero active exchange orders (e.g. Trigger-Armed before trigger or Toxicity-Paused) skip entryOrder query
    if (p.status === 'ARMED' && new Decimal(p.filledQty).lte(0)) {
      const hasOpenEntryRow = this.store.db
        .prepare(
          `SELECT 1 FROM quant_plan_orders
           WHERE account_key=? AND plan_id=? AND role IN ('ENTRY','ADD')
             AND UPPER(status) NOT IN ('FILLED','CANCELED','EXPIRED','REJECTED','NOT_FOUND')
           LIMIT 1`,
        )
        .get(p.accountKey, p.planId)
      if (!hasOpenEntryRow) return
    }

    if (p.execPolicy?.childEntries && p.execPolicy.childEntries.length > 1) {
      for (const child of p.execPolicy.childEntries) {
        if (child.clientOrderId === p.entryClientId) continue
        if (['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED', 'NOT_FOUND'].includes(String(child.status || '').toUpperCase())) continue
        try {
          const cOrd = await port.queryOrder({
            symbol: p.symbol,
            clientOrderId: child.clientOrderId,
            orderId: child.orderId || undefined,
            isAlgo: false,
          })
          if (cOrd) {
            await this.applyEntryAckOrEvent(planId, cOrd, port, { criticalAlert: explicitCriticalAlert })
          } else if (Date.now() - p.updatedAt >= RECONCILE_NOT_FOUND_GRACE_MS) {
            await this.withPlanLock(planId, async () => {
              const cur = this.getPlan(planId)
              const ref = cur?.execPolicy?.childEntries?.find((x) => x.clientOrderId === child.clientOrderId)
              if (
                cur &&
                ref &&
                !['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED', 'NOT_FOUND'].includes(String(ref.status || '').toUpperCase())
              ) {
                ref.status = 'REJECTED'
                this.updatePlanOrderStatusMonotonic(cur.accountKey, child.clientOrderId, 'NOT_FOUND')
                cur.targetQty = Decimal.max(
                  new Decimal(cur.filledQty),
                  new Decimal(cur.targetQty).minus(ref.origQty || '0'),
                ).toFixed()
                this.savePlan(cur)
              }
            })
          }
        } catch {}
      }
    }

    let entryOrder: UmOrder | null = null
    let entryQuerySucceeded = false
    try {
      entryOrder = await port.queryOrder({
        symbol: p.symbol,
        clientOrderId: p.entryClientId,
        orderId: p.entryOrderId || undefined,
        isAlgo: false,
      })
      entryQuerySucceeded = true
    } catch {
      entryQuerySucceeded = false
    }

    let justFilledInThisPass = false
    if (entryOrder) {
      justFilledInThisPass = await this.applyEntryAckOrEvent(planId, entryOrder, port, {
        criticalAlert: explicitCriticalAlert,
      })
    } else if (entryQuerySucceeded && p.status === 'RECONCILING') {
      // P0-7: Distinguish MCP pre-send interception (-32042) from ambiguous network timeout!
      // For initial entries (filledQty == 0), mark REJECTED after 2 misses + 15s grace;
      // For scale-in adds (filledQty > 0), rollback targetQty to filledQty and restore PROTECTED!
      let needRestoreProtection = false
      await this.withPlanLock(planId, async () => {
        const cur = this.getPlan(planId)
        if (cur && cur.status === 'RECONCILING') {
          const now = Date.now()
          cur.reconcileMisses = (cur.reconcileMisses || 0) + 1
          const isPreSendMcpBlock = /-32042|额外验证/.test(cur.lastError)
          if (new Decimal(cur.filledQty).lte(0)) {
            if (isPreSendMcpBlock || (cur.reconcileMisses >= 2 && now - cur.createdAt >= RECONCILE_NOT_FOUND_GRACE_MS)) {
              cur.status = 'REJECTED'
              cur.closeReason = 'ENTRY_ORDER_NOT_FOUND'
              cur.closedDay = utc8DayKey(now)
              cur.closedAt = now
              this.savePlan(cur)
              this.mirror.appendJsonl('trades.jsonl', cur)
              this.emitTerminalWakeupOnce(cur, {
                priority: 'TRADE',
                summary: `${cur.symbol} ${cur.side} 入场委托对账查无记录 (${cur.closeReason})，计划已中止结清`,
                detail: {
                  event: 'PLAN_ALGO_ENTRY_ABORTED',
                  planId: cur.planId,
                  symbol: cur.symbol,
                  side: cur.side,
                  reason: cur.closeReason,
                  filledQty: cur.filledQty,
                },
              })
            } else {
              this.savePlan(cur)
            }
          } else {
            if (isPreSendMcpBlock || cur.reconcileMisses >= 2) {
              cur.targetQty = cur.filledQty
              cur.status = 'PROTECTING'
              cur.lastError = '加仓订单查无记录，已回滚目标仓位并恢复存量止损保护'
              this.savePlan(cur)
              needRestoreProtection = true
            } else {
              this.savePlan(cur)
            }
          }
        }
      })
      if (needRestoreProtection) {
        await this.ensureProtection(planId, port)
      } else if (new Decimal(p.filledQty).lte(0)) {
        return
      }
    }

    const updated = this.getPlan(planId)!
    if (TERMINAL_PLAN_STATES.has(updated.status)) return
    if (updated.status === 'EMERGENCY_CLOSING') {
      await this.retryEmergencyClose(planId, port, false)
      return
    }

    const openExp = Decimal.max(0, new Decimal(updated.filledQty).minus(updated.closedQty))
    if (openExp.lte(0)) return

    // P0-3 & P1-2: Query SL, TP, AND active LIMIT closeOrder while strictly distinguishing RPC network errors from null!
    const querySafe = async (req: { symbol: string; clientOrderId?: string; orderId?: string; isAlgo?: boolean }) => {
      try {
        const ord = await port.queryOrder(req)
        return { ok: true, ord }
      } catch {
        return { ok: false, ord: null as UmOrder | null }
      }
    }

    const [slRes, tpRes, closeRes] = await Promise.all([
      updated.slClientId
        ? querySafe({
            symbol: updated.symbol,
            clientOrderId: updated.slClientId,
            orderId: updated.slOrderId || undefined,
            isAlgo: true,
          })
        : Promise.resolve({ ok: true, ord: null as UmOrder | null }),
      updated.tpClientId
        ? querySafe({
            symbol: updated.symbol,
            clientOrderId: updated.tpClientId,
            orderId: updated.tpOrderId || undefined,
            isAlgo: true,
          })
        : Promise.resolve({ ok: true, ord: null as UmOrder | null }),
      updated.closeClientId
        ? querySafe({
            symbol: updated.symbol,
            clientOrderId: updated.closeClientId,
            orderId: updated.closeOrderId || undefined,
            isAlgo: false,
          })
        : Promise.resolve({ ok: true, ord: null as UmOrder | null }),
    ])

    const slOrder = slRes.ord
    const tpOrder = tpRes.ord
    const closeOrder = closeRes.ord

    // Reconcile offline LIMIT close fills EVEN IF closeOrder was subsequently CANCELED or EXPIRED after a partial fill (Section V #6)!
    if (closeOrder) {
      const closeSt = String(closeOrder.status || '').toUpperCase()
      if (new Decimal(closeOrder.executedQty || '0').gt(updated.closeFilledQty || '0')) {
        await this.handleOrderEvent({
          env: updated.env,
          accountKey: updated.accountKey,
          symbol: updated.symbol,
          orderId: closeOrder.orderId,
          clientOrderId: closeOrder.clientOrderId,
          isAlgo: false,
          side: closeOrder.side,
          positionSide: closeOrder.positionSide,
          orderType: closeOrder.type,
          status: (closeSt === 'FILLED' ? 'FILLED' : 'PARTIALLY_FILLED') as UmOrderEvent['status'],
          origQty: closeOrder.origQty,
          executedQty: closeOrder.executedQty,
          avgPrice: closeOrder.avgPrice,
          price: closeOrder.price,
          stopPrice: '0',
          reduceOnly: true,
          realizedPnl: closeOrder.realizedPnl ?? '0',
          feeUsdt: closeOrder.feeUsdt ?? '0',
          eventTime: closeOrder.updateTime,
          ...(closeOrder.cumQuote ? { cumQuote: closeOrder.cumQuote } : {}),
          posMfeUsdt: closeOrder.posMfeUsdt,
          posMaeUsdt: closeOrder.posMaeUsdt,
        })
        if (TERMINAL_PLAN_STATES.has(this.getPlan(planId)!.status)) return
      }
      if (INVALID_PROTECTION_STATES.has(closeSt)) {
        await this.withPlanLock(planId, async () => {
          const cur = this.getPlan(planId)
          if (cur && !TERMINAL_PLAN_STATES.has(cur.status) && cur.closeClientId === updated.closeClientId) {
            cur.closeClientId = ''
            cur.closeOrderId = ''
            cur.closeFilledQty = '0'
            cur.closeFeeUsdt = 0
            this.savePlan(cur)
          }
        })
      }
    }

    const filledProt = slOrder?.status === 'FILLED' ? slOrder : tpOrder?.status === 'FILLED' ? tpOrder : null
    if (filledProt) {
      const fallbackPx =
        filledProt === slOrder ? updated.stopLossPrice : (updated.takeProfitPrice ?? updated.avgEntryPrice)
      const fillAvg = Number(filledProt.avgPrice) > 0 ? filledProt.avgPrice : '0'
      const effStopPx =
        Number(filledProt.stopPrice) > 0 ? filledProt.stopPrice : String(fallbackPx)
      await this.handleOrderEvent({
        env: updated.env,
        accountKey: updated.accountKey,
        symbol: updated.symbol,
        orderId: filledProt.orderId,
        clientOrderId: filledProt.clientOrderId,
        isAlgo: true,
        side: filledProt.side,
        positionSide: filledProt.positionSide,
        orderType: filledProt.type,
        status: 'FILLED',
        origQty: filledProt.origQty,
        executedQty: Number(filledProt.executedQty) > 0 ? filledProt.executedQty : openExp.toFixed(),
        avgPrice: fillAvg,
        price: '0',
        stopPrice: effStopPx,
        reduceOnly: true,
        realizedPnl: filledProt.realizedPnl ?? '0',
        feeUsdt: filledProt.feeUsdt ?? '0',
        eventTime: filledProt.updateTime,
        ...(filledProt.cumQuote ? { cumQuote: filledProt.cumQuote } : {}),
        posMfeUsdt: filledProt.posMfeUsdt,
        posMaeUsdt: filledProt.posMaeUsdt,
      })
      return
    }

    // Remember a confirmed loss of protection BEFORE the fallible position read.
    // A transport error alone is never evidence of a missing stop.
    const invalidStop = slRes.ok && (!slOrder || INVALID_PROTECTION_STATES.has(slOrder.status) ||
      (slOrder.status === 'FINISHED' && Number(slOrder.executedQty || 0) <= 0))
    if (port.env === 'live' && (updated.slClientId || updated.status === 'PROTECTED') && invalidStop) {
      await this.withPlanLock(planId, async () => {
        const cur = this.getPlan(planId)
        if (cur && !TERMINAL_PLAN_STATES.has(cur.status) && cur.status !== 'EMERGENCY_CLOSING' &&
          cur.slClientId === updated.slClientId && new Decimal(cur.filledQty).gt(cur.closedQty))
          this.markProtectionPending(cur, slOrder?.status || 'NOT_FOUND')
      })
    }
    const curSnap = await (port.getProtectionPositions
      ? port.getProtectionPositions(updated.symbol)
      : port.getAccountSnapshot(updated.symbol, { includeDailyPnl: false, urgent: true })
    ).catch(() => null)
    if (!curSnap) return false
    const current = 'current' in curSnap ? curSnap.current : () => true
    if (!current() || port.accountKey() !== updated.accountKey) return false

    const curAfterCloseSync = this.getPlan(planId)!
    const curOpenExp = Decimal.max(0, new Decimal(curAfterCloseSync.filledQty).minus(curAfterCloseSync.closedQty))
    const matchingPos = curSnap.positions.find(
      (x) => x.symbol === updated.symbol && x.side === updated.side && new Decimal(x.qty).gt(0),
    )
    const hasRealPos = Boolean(matchingPos)

    // P0-6, P0-5a & R6-02: Handle Binance Algo FINISHED state against actual position AND 15s settle grace!
    // CRITICAL: An Algo conditional order in FINISHED state with confirmedExec <= 0 (child order expired/rejected with 0 fill!)
    // is NOT proof of full execution and MUST NEVER bypass the 2-consecutive-empty-snapshot safeguard to cancel a live STOP_MARKET!
    const slFinished = slOrder?.status === 'FINISHED'
    const tpFinished = tpOrder?.status === 'FINISHED'
    if (!hasRealPos && (slFinished || tpFinished)) {
      const finProt = slFinished ? slOrder! : tpOrder!
      const confirmedExec = Number(finProt.executedQty || 0)
      if (confirmedExec > 0) {
        const fallbackPx = slFinished ? updated.stopLossPrice : (updated.takeProfitPrice ?? updated.avgEntryPrice)
        const fillAvg = Number(finProt.avgPrice) > 0 ? finProt.avgPrice : '0'
        const effStopPx =
          Number(finProt.stopPrice) > 0 ? finProt.stopPrice : String(fallbackPx)
        await this.handleOrderEvent({
          env: updated.env,
          accountKey: updated.accountKey,
          symbol: updated.symbol,
          orderId: finProt.orderId,
          clientOrderId: finProt.clientOrderId,
          isAlgo: true,
          side: finProt.side,
          positionSide: finProt.positionSide,
          orderType: finProt.type,
          status: 'FILLED',
          origQty: finProt.origQty,
          executedQty: finProt.executedQty,
          avgPrice: fillAvg,
          price: '0',
          stopPrice: effStopPx,
          reduceOnly: true,
          realizedPnl: finProt.realizedPnl ?? '0',
          feeUsdt: finProt.feeUsdt ?? '0',
          eventTime: finProt.updateTime,
          ...(finProt.cumQuote ? { cumQuote: finProt.cumQuote } : {}),
        })
        return
      }
      // confirmedExec <= 0 -> fall through to the standard 15s grace + >=2 independent empty snapshot check below!
    }

    if (hasRealPos) {
      this.emptySnapCounts.delete(planId)
      const heldQty = new Decimal(matchingPos!.qty)

      // R8 P0-5: Single-source order accounting!
      // When exchange holds MORE than plan's recorded open qty, query unconfirmed `ENTRY / ADD` orders in `quant_plan_orders`
      // across ALL plans on `(accountKey, symbol, orderSide)` (including older REJECTED/CANCELED/CLOSED plans!) so late fills
      // advance `quant_plan_orders.exec_qty` atomically via `applyEntryAckOrEvent` + handoff merge, NEVER double-counting when WS arrives later!
      const preOpenCheck = Decimal.max(0, new Decimal(curAfterCloseSync.filledQty).minus(curAfterCloseSync.closedQty))
      if (heldQty.gt(preOpenCheck)) {
        const expectedOrderSide: 'BUY' | 'SELL' = updated.side === 'LONG' ? 'BUY' : 'SELL'
        const unconfirmedEntryRows = this.store.db
          .prepare(
            `SELECT * FROM quant_plan_orders
             WHERE account_key=? AND symbol=? AND role IN ('ENTRY','ADD') AND side=?
               AND CAST(exec_qty AS REAL) < CAST(orig_qty AS REAL)
             ORDER BY created_at ASC`,
          )
          .all(updated.accountKey, updated.symbol, expectedOrderSide)
          .map((r) => this.rowToPlanOrder(r))
        for (const cand of unconfirmedEntryRows) {
          if (cand.planId === planId && cand.clientOrderId === updated.entryClientId) continue
          const qOrd = await port
            .queryOrder({
              symbol: updated.symbol,
              clientOrderId: cand.clientOrderId,
              orderId: cand.orderId || undefined,
              isAlgo: false,
            })
            .catch(() => null)
          if (qOrd && new Decimal(qOrd.executedQty || '0').gt(cand.execQty || '0')) {
            await this.applyEntryAckOrEvent(cand.planId, qOrd, port, { allowReviveFromTerminal: true })
          }
        }
      }

      await this.withPlanLock(planId, async () => {
        const cur = this.getPlan(planId)
        if (cur && current() && !TERMINAL_PLAN_STATES.has(cur.status)) {
          this.syncExcursionFromOrderOrSnap(cur, null, curSnap)
          if (cur.pendingCancelOrders.length > 0) {
            await this.drainPendingCancels(cur, port)
          }
          if (cur.costVerifyPending && matchingPos!.entryPrice > 0) {
            cur.avgEntryPrice = matchingPos!.entryPrice
            cur.costVerifyPending = false
          }
          // R8 P0-1 Crash Recovery: Settle any unconfirmed `TRIM` (or rotated `CLOSE`) orders in `quant_plan_orders` FIRST
          // BEFORE checking `heldQty < curOpen`, so a crashed watchdog trim is NEVER credited once as `EXTERNAL_PARTIAL_CLOSE`
          // and a second time by `settleTrackedReduceOrderInLock`!
          const TERMINAL_RED = new Set(['FILLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'NOT_FOUND'])
          const pendingTrims = this.store.db
            .prepare(
              `SELECT * FROM quant_plan_orders
               WHERE account_key=? AND plan_id=? AND role='TRIM'
               ORDER BY created_at ASC`,
            )
            .all(cur.accountKey, cur.planId)
            .map((r) => this.rowToPlanOrder(r))
            .filter((r) => !TERMINAL_RED.has(r.status.toUpperCase()))

          let anyPendingTrimQueryFailed = false
          for (const tr of pendingTrims) {
            let qTr: UmOrder | null = null
            let qTrOk = false
            try {
              qTr = await port.queryOrder({
                symbol: cur.symbol,
                clientOrderId: tr.clientOrderId,
                orderId: tr.orderId || undefined,
                isAlgo: false,
              })
              qTrOk = true
            } catch {
              qTrOk = false
              anyPendingTrimQueryFailed = true
            }
            if (qTrOk && !qTr) {
              this.updatePlanOrderStatusMonotonic(cur.accountKey, tr.clientOrderId, 'NOT_FOUND')
            } else if (qTr) {
              await this.settleTrackedReduceOrderInLock(
                cur,
                tr.clientOrderId,
                qTr,
                port,
                matchingPos!.markPrice > 0 ? matchingPos!.markPrice : cur.avgEntryPrice,
                tr.role === 'TRIM' ? 'WATCHDOG_EXCESS_TRIMMED' : 'ACTIVE_CLOSE_FILLED',
              )
            }
          }
          if (TERMINAL_PLAN_STATES.has(cur.status)) return

          // Sync external partial reduction or FINISHED algo partial fill (`S2`: 0.010 -> 0.006) so book exposure & SL always match real heldQty!
          // CRITICAL (`R8 P0-1`): Do NOT attribute `heldQty < curOpen` to an external partial close while any local TRIM/CLOSE `queryOrder` failed!
          if (!current()) return
          const curOpen = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
          if (!justFilledInThisPass && !anyPendingTrimQueryFailed && closeRes.ok && heldQty.lt(curOpen)) {
            const reduced = curOpen.minus(heldQty)
            const finProt = slFinished ? slOrder : tpFinished ? tpOrder : null
            const px = finProt
              ? Number(finProt.avgPrice) > 0
                ? Number(finProt.avgPrice)
                : Number(finProt.stopPrice) > 0
                  ? Number(finProt.stopPrice)
                  : slFinished
                    ? cur.stopLossPrice
                    : cur.takeProfitPrice || cur.avgEntryPrice
              : matchingPos!.markPrice > 0
                ? matchingPos!.markPrice
                : cur.avgEntryPrice
            this.finalizeClosedPlan(
              cur,
              reduced,
              px,
              slFinished ? 'STOP_LOSS_PARTIAL' : tpFinished ? 'TAKE_PROFIT_PARTIAL' : 'EXTERNAL_PARTIAL_CLOSE_RECONCILED',
              Number(finProt?.feeUsdt || 0),
              undefined,
              true,
            )
          } else {
            this.savePlan(cur)
          }
        }
      })

      const syncedPlan = this.getPlan(planId)!
      if (TERMINAL_PLAN_STATES.has(syncedPlan.status) || syncedPlan.status === 'EMERGENCY_CLOSING') return
      if (!current() || syncedPlan.slClientId !== updated.slClientId) return false
      const syncedOpenExp = Decimal.max(0, new Decimal(syncedPlan.filledQty).minus(syncedPlan.closedQty))
      const nowMs = Date.now()
      const slStatus = String(slOrder?.status || '').toUpperCase()
      const tpStatus = String(tpOrder?.status || '').toUpperCase()
      const slInFlight = IN_FLIGHT_ALGO_STATES.has(slStatus) && nowMs - Number(slOrder?.updateTime || nowMs) < 10_000
      const tpInFlight = IN_FLIGHT_ALGO_STATES.has(tpStatus) && nowMs - Number(tpOrder?.updateTime || nowMs) < 10_000

      // P0-3 & S2: Only declare SL/TP missing when queryOrder SUCCEEDED (slRes.ok === true) or no slClientId exists,
      // AND require exact quantity equality (`.eq(syncedOpenExp)`) so oversized SLs after partial reduction (`0.010 -> 0.006`) also resize!
      const slInvalidOrGone =
        !syncedPlan.slClientId ||
        (slRes.ok &&
          !slInFlight &&
          (!slOrder || INVALID_PROTECTION_STATES.has(slStatus) || slStatus === 'FINISHED'))
      const slMissing = slInvalidOrGone || !new Decimal(syncedPlan.slCoveredQty || '0').eq(syncedOpenExp)

      const tpInvalidOrGone =
        syncedPlan.takeProfitPrice != null &&
        (!syncedPlan.tpClientId ||
          (tpRes.ok &&
            !tpInFlight &&
            (!tpOrder || INVALID_PROTECTION_STATES.has(tpStatus) || tpStatus === 'FINISHED')))
      const tpMissing =
        syncedPlan.takeProfitPrice != null &&
        (tpInvalidOrGone || !new Decimal(syncedPlan.tpCoveredQty || '0').eq(syncedOpenExp))

      const hasPendingProtSubmit = Boolean(
        this.store.db
          .prepare(
            `SELECT 1 FROM quant_plan_orders
             WHERE account_key=? AND plan_id=? AND role IN ('SL','TP') AND status='PENDING_SUBMIT'
             LIMIT 1`,
          )
          .get(syncedPlan.accountKey, planId),
      )

      // A lagging REST response cannot undo an explicit cancellation of the same stop.
      const pendingStop = syncedPlan.marketSnapshot.protectionPending
      if (pendingStop && (!slRes.ok || slInFlight ||
        (INVALID_PROTECTION_STATES.has(pendingStop) && slStatus === 'NEW'))) return false
      if (slMissing || tpMissing || hasPendingProtSubmit || syncedPlan.marketSnapshot.protectionPending) {
        const hadExistingSl = Boolean(syncedPlan.slClientId)
        const ready = await this.withPlanLock(planId, async () => {
          const cur = this.getPlan(planId)
          if (!cur || TERMINAL_PLAN_STATES.has(cur.status) || cur.status === 'EMERGENCY_CLOSING' ||
            !current() || cur.slClientId !== updated.slClientId || cur.tpClientId !== updated.tpClientId ||
            cur.filledQty !== syncedPlan.filledQty || cur.closedQty !== syncedPlan.closedQty) return false
          if (slMissing) {
            cur.slOrderId = ''
            cur.slCoveredQty = '0'
          }
          if (tpMissing) {
            cur.tpOrderId = ''
            cur.tpCoveredQty = '0'
          }
          cur.status = 'PROTECTING'
          this.savePlan(cur)
          return true
        })
        if (!ready) return false
        const critMsg =
          explicitCriticalAlert ||
          (slInvalidOrGone && hadExistingSl
            ? `[风控告警] ${syncedPlan.symbol} 检测到原止损单失效 (${slStatus || 'NOT_FOUND'}) 且仍有持仓 ${heldQty.toFixed()}，已自动补挂新止损 ${syncedPlan.stopLossPrice}`
            : undefined)
        await this.ensureProtection(planId, port, { criticalAlert: critMsg, verified: current })
        if (this.getPlan(planId)?.marketSnapshot.protectionPending) return false
      }
      return
    }

    // P0-3 Guard (15s protection window per V4 spec!):
    // If entryOrder JUST filled in this reconciliation cycle, or SL was attached within <15s and is not invalidated
    // (including FINISHED with 0 confirmed executedQty, `[R4-P0-5]`),
    // do NOT cancel the newly placed stop-loss or abandon the plan due to REST position propagation lag!
    const latestAfter = this.getPlan(planId)!
    const slStillLive = !slRes.ok || !slOrder || slOrder.status === 'NEW' || IN_FLIGHT_ALGO_STATES.has(String(slOrder.status).toUpperCase())
    const slZeroExecFinished = slFinished && Number(slOrder?.executedQty || 0) <= 0
    const slStillLiveOrZeroFin = slStillLive || slZeroExecFinished
    const lastGraceAnchor = Math.max(latestAfter.lastProtectedAt, latestAfter.lastExposureAddAt || 0)
    const recentlyProtectedWithLiveSl =
      justFilledInThisPass ||
      (lastGraceAnchor > 0 && Date.now() - lastGraceAnchor < PROTECTION_SETTLE_GRACE_MS && slStillLiveOrZeroFin)
    if (recentlyProtectedWithLiveSl) {
      return
    }

    // R6-02 & S3: Never cancel a live STOP_MARKET on a SINGLE empty position snapshot (even >15s after entry),
    // AND deduplicate identical shared snapshot object instances so concurrent reads never count as 2 independent confirmations!
    const isDuplicateSnap = this.seenEmptySnapRefs.has(curSnap)
    if (!isDuplicateSnap) this.seenEmptySnapRefs.add(curSnap)
    const prevEmptyCount = this.emptySnapCounts.get(planId) || 0
    const emptyCount = isDuplicateSnap ? prevEmptyCount : prevEmptyCount + 1
    this.emptySnapCounts.set(planId, emptyCount)
    if (emptyCount < 2 && slStillLiveOrZeroFin) {
      return
    }
    this.emptySnapCounts.delete(planId)

    // Position was genuinely flattened externally -> clean up orphan SL / TP / active LIMIT close / entry orders and close plan.
    let needEmergencyEntryRetry = false
    let needProtectNewEntryFill = false
    await this.withPlanLock(planId, async () => {
      const cur = this.getPlan(planId)
      if (!current() || cur?.slClientId !== updated.slClientId || cur.status === 'EMERGENCY_CLOSING') return
      if (cur && !TERMINAL_PLAN_STATES.has(cur.status)) {
        if (cur.closeClientId) {
          const closeCancelRes = await this.cancelOrderVerified(
            port,
            {
              symbol: cur.symbol,
              clientOrderId: cur.closeClientId,
              orderId: cur.closeOrderId || undefined,
              isAlgo: false,
            },
            cur,
          )
          if (closeCancelRes.order && new Decimal(closeCancelRes.order.executedQty || '0').gt(0)) {
            const cFallback =
              Number(closeCancelRes.order.price) > 0 ? Number(closeCancelRes.order.price) : cur.avgEntryPrice
            this.applyReduceOrderLedgerSync(
              cur,
              {
                clientOrderId: cur.closeClientId,
                orderId: closeCancelRes.order.orderId || cur.closeOrderId,
                role: 'CLOSE',
                origQty: closeCancelRes.order.origQty,
              },
              closeCancelRes.order,
              cFallback,
              {
                closeReason: 'ACTIVE_CLOSE_FILLED',
                deferTerminalClose: true,
                syncCurrentCloseFields: true,
              },
            )
          }
          if (!closeCancelRes.ok) {
            cur.status = 'EMERGENCY_CLOSING'
            cur.lastError = '持仓已平清但撤销遗留限价平仓单未获确认，等待重试'
            this.savePlan(cur)
            needEmergencyEntryRetry = true
            return
          }
          cur.closeClientId = ''
          cur.closeOrderId = ''
          cur.closeFilledQty = '0'
          cur.closeFeeUsdt = 0
        }
        if (new Decimal(cur.filledQty).lt(cur.targetQty)) {
          const entryRes = await this.cancelAllWorkingEntriesSoftInLock(cur, port, { enqueueOnFail: false })
          if (entryRes.didAddFill) {
            cur.status = entryRes.allOk ? 'PROTECTING' : 'EMERGENCY_CLOSING'
            cur.lastError = '外部平仓对账撤销剩余入场单时发现新增成交，已恢复新仓位保护'
            this.savePlan(cur)
            if (entryRes.allOk) needProtectNewEntryFill = true
            else needEmergencyEntryRetry = true
            return
          }
          if (!entryRes.allOk) {
            cur.status = 'EMERGENCY_CLOSING'
            cur.lastError = '持仓已平清但撤销剩余入场单未获确认，等待重试'
            this.savePlan(cur)
            needEmergencyEntryRetry = true
            return
          }
        }
        let protClean = true
        if (cur.slClientId) {
          const ok = await this.cancelAndTrackProtection(cur, port, {
            clientOrderId: cur.slClientId,
            orderId: cur.slOrderId,
            isAlgo: true,
          })
          cur.slClientId = ''
          cur.slOrderId = ''
          cur.slCoveredQty = '0'
          if (!ok) protClean = false
        }
        if (cur.tpClientId) {
          const ok = await this.cancelAndTrackProtection(cur, port, {
            clientOrderId: cur.tpClientId,
            orderId: cur.tpOrderId,
            isAlgo: true,
          })
          cur.tpClientId = ''
          cur.tpOrderId = ''
          cur.tpCoveredQty = '0'
          if (!ok) protClean = false
        }
        if (!(await this.drainPendingCancels(cur, port))) protClean = false
        const remToClose = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
        const q = await port.getMarketQuote(cur.symbol).catch(() => null)
        this.finalizeClosedPlan(cur, remToClose, q?.markPrice || cur.avgEntryPrice, 'RECONCILED_POSITION_FLAT', 0, undefined, !protClean)
        if (!protClean) {
          cur.status = 'EMERGENCY_CLOSING'
          cur.closeReason = 'RECONCILED_POSITION_FLAT'
          cur.lastError = '持仓已平清但存在未确认撤净的旧保护条件单，等待重试'
          this.savePlan(cur)
          needEmergencyEntryRetry = true
        } else {
          this.emitActiveCloseOrPartialWakeup(
            cur,
            remToClose.toFixed(),
            cur.avgExitPrice || q?.markPrice || cur.avgEntryPrice,
            true,
            'RECONCILED_POSITION_FLAT',
          )
        }
      }
    })
    if (needProtectNewEntryFill) {
      await this.ensureProtection(planId, port)
    } else if (needEmergencyEntryRetry) {
      await this.retryEmergencyClose(planId, port, false)
    }
  }

  /**
   * Scans real exchange positions even when `activePlans === 0` (`S1` & Aligned A2):
   * 1) Reclaims any unowned real position that matches a previously timed-out/unconfirmed `dsh*` order in `quant_plan_orders`;
   * 2) Safely isolates genuinely unknown/manual external positions without flattening them, blocking conflicting AI opens/adds on that symbol and emitting a deduplicated CRITICAL alert.
   */
  private async scanUnownedPositionsAndReclaim(port: UmExecutionPort, shared?: Promise<UmAccountSnapshot | null>): Promise<number> {
    const accountKey = port.accountKey()
    const snap = shared ? await shared : await port
      .getAccountSnapshot(undefined, { includeDailyPnl: false, includeOpenOrders: false, urgent: true })
      .catch(() => null)
    if (!snap) return 0

    // Clean up foreign position records for symbols/sides that are now flat on the exchange
    const existingForeign = this.store.db
      .prepare(`SELECT symbol, side FROM quant_foreign_positions WHERE account_key=?`)
      .all(accountKey) as { symbol: string; side: string }[]
    for (const fp of existingForeign) {
      const stillHeld = snap.positions.some(
        (p) => p.symbol === fp.symbol && p.side === fp.side && new Decimal(p.qty || '0').gt(0),
      )
      if (!stillHeld) {
        this.store.db
          .prepare(`DELETE FROM quant_foreign_positions WHERE account_key=? AND symbol=? AND side=?`)
          .run(accountKey, fp.symbol, fp.side)
      }
    }

    if (!snap.positions.length) return 0
    let reclaimedCount = 0

    for (const pos of snap.positions) {
      const heldQ = new Decimal(pos.qty || '0')
      if (!heldQ.gt(0)) continue
      const activeForSide = this.listPlans({
        env: port.env,
        accountKey,
        symbol: pos.symbol,
        activeOnly: true,
      }).filter((ap) => ap.side === pos.side)
      if (activeForSide.length > 0) {
        this.store.db
          .prepare(`DELETE FROM quant_foreign_positions WHERE account_key=? AND symbol=? AND side=?`)
          .run(accountKey, pos.symbol, pos.side)
        continue
      }

      // No active plan covers `(pos.symbol, pos.side)` -> query unconfirmed historical `dsh*` entry/add orders (`S1`)!
      const orderSide: 'BUY' | 'SELL' = pos.side === 'LONG' ? 'BUY' : 'SELL'
      const candidates = this.store.db
        .prepare(
          `SELECT o.* FROM quant_plan_orders o
           JOIN quant_plans p ON p.plan_id = o.plan_id
           WHERE o.account_key=? AND o.symbol=? AND o.role IN ('ENTRY','ADD') AND o.side=?
             AND p.env=? AND p.status IN ('REJECTED','CANCELED','CLOSED')
             AND CAST(o.exec_qty AS REAL) < CAST(o.orig_qty AS REAL)
           ORDER BY o.created_at DESC LIMIT 20`,
        )
        .all(accountKey, pos.symbol, orderSide, port.env)
        .map((r) => this.rowToPlanOrder(r))

      let reclaimed = false
      for (const cand of candidates) {
        const qOrd = await port
          .queryOrder({
            symbol: pos.symbol,
            clientOrderId: cand.clientOrderId,
            orderId: cand.orderId || undefined,
            isAlgo: false,
          })
          .catch(() => null)
        if (qOrd && new Decimal(qOrd.executedQty || '0').gt(cand.execQty || '0')) {
          const didRevive = await this.applyEntryAckOrEvent(cand.planId, qOrd, port, { allowReviveFromTerminal: true })
          if (didRevive) {
            reclaimed = true
            reclaimedCount++
            this.store.db
              .prepare(`DELETE FROM quant_foreign_positions WHERE account_key=? AND symbol=? AND side=?`)
              .run(accountKey, pos.symbol, pos.side)
            // If full heldQ is now covered by an active plan, stop searching further candidates
            const nowActive = this.listPlans({ env: port.env, accountKey, symbol: pos.symbol, activeOnly: true }).find(
              (ap) => ap.side === pos.side,
            )
            if (nowActive) {
              await this.reconcileSinglePlan(nowActive.planId, port)
              break
            }
          }
        }
      }

      if (!reclaimed) {
        // R8 P0-3 Pass 2: Reclaim any recent local `dsh*` plan on `(accountKey, symbol, side)` that already recorded fills
        // (`exec_qty == orig_qty`), e.g. if a transient empty snapshot previously settled it terminal while real position remained!
        const reclaimablePlans = this.store.db
          .prepare(
            `SELECT p.* FROM quant_plans p
             WHERE p.env=? AND p.account_key=? AND p.symbol=? AND p.side=?
               AND p.status IN ('REJECTED','CANCELED','CLOSED')
               AND EXISTS (
                 SELECT 1 FROM quant_plan_orders o
                 WHERE o.account_key = p.account_key AND o.plan_id = p.plan_id
                   AND o.role IN ('ENTRY','ADD') AND CAST(o.exec_qty AS REAL) > 0
               )
             ORDER BY p.updated_at DESC LIMIT 5`,
          )
          .all(port.env, accountKey, pos.symbol, pos.side)
          .map((r) => this.rowToPlan(r))
          .filter(
            (candP) =>
              candP.status === 'REJECTED' ||
              candP.status === 'CANCELED' ||
              candP.closeReason === 'RECONCILED_POSITION_FLAT' ||
              candP.closeReason === 'LATE_FILL_HANDOFF_PENDING' ||
              candP.closeReason.startsWith('OPPOSITE_LATE_FILL_FLATTENED'),
          )

        if (reclaimablePlans.length > 0) {
          const targetP = reclaimablePlans[0]
          let didRevivePlan = false
          let reviveMsg = ''
          await this.withPlanLock(targetP.planId, async () => {
            const curP = this.getPlan(targetP.planId)
            if (!curP || !TERMINAL_PLAN_STATES.has(curP.status)) return
            const nowActiveSame = this.listPlans({
              env: port.env,
              accountKey,
              symbol: pos.symbol,
              activeOnly: true,
            }).some((ap) => ap.side === pos.side)
            if (nowActiveSame) return

            const nextFilled = Decimal.max(new Decimal(curP.filledQty || '0'), heldQ)
            curP.filledQty = nextFilled.toFixed()
            curP.targetQty = Decimal.max(new Decimal(curP.targetQty || '0'), nextFilled).toFixed()
            curP.closedQty = Decimal.max(0, nextFilled.minus(heldQ)).toFixed()
            if (pos.entryPrice > 0) curP.avgEntryPrice = pos.entryPrice
            curP.costVerifyPending = !(pos.entryPrice > 0)
            curP.slClientId = ''
            curP.slOrderId = ''
            curP.slCoveredQty = '0'
            curP.tpClientId = ''
            curP.tpOrderId = ''
            curP.tpCoveredQty = '0'
            curP.closeClientId = ''
            curP.closeOrderId = ''
            curP.closeFilledQty = '0'
            curP.closedAt = null
            curP.closedDay = ''
            curP.closeReason = ''
            curP.reconcileMisses = 0
            curP.lastExposureAddAt = Date.now()
            curP.status = 'PROTECTING'
            reviveMsg = `[历史计划持仓认领恢复] ${curP.symbol} 核实账户存在本系统历史委托产生的 ${curP.side} 净持仓 ${heldQ.toFixed()}，已自动重认领计划 (${curP.planId}) 并补挂止损 ${curP.stopLossPrice}`
            curP.lastError = reviveMsg
            this.emptySnapCounts.delete(curP.planId)
            this.savePlan(curP)
            didRevivePlan = true
          })
          if (didRevivePlan) {
            reclaimed = true
            reclaimedCount++
            this.store.db
              .prepare(`DELETE FROM quant_foreign_positions WHERE account_key=? AND symbol=? AND side=?`)
              .run(accountKey, pos.symbol, pos.side)
            const verifiedAlert = await this.verifyAndSyncPostReviveRisk(targetP.planId, port, reviveMsg)
            await this.ensureProtection(targetP.planId, port, { criticalAlert: verifiedAlert || reviveMsg })
          }
        }
      }

      if (!reclaimed) {
        const afterCheck = this.listPlans({ env: port.env, accountKey, symbol: pos.symbol, activeOnly: true }).some(
          (ap) => ap.side === pos.side,
        )
        if (!afterCheck) {
          // Genuinely unattributable manual/external position -> isolate safely without flattening & emit deduplicated CRITICAL alert!
          const prevForeign = this.store.db
            .prepare(`SELECT qty FROM quant_foreign_positions WHERE account_key=? AND symbol=? AND side=?`)
            .get(accountKey, pos.symbol, pos.side) as { qty?: string } | undefined
          const now = Date.now()
          this.store.db
            .prepare(
              `INSERT OR REPLACE INTO quant_foreign_positions (account_key, symbol, side, qty, alerted_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .run(accountKey, pos.symbol, pos.side, heldQ.toFixed(), now, now)
          if (!prevForeign || prevForeign.qty !== heldQ.toFixed()) {
            const msg = `[外部未知持仓安全隔离] 检测到 ${pos.symbol} ${pos.side} 实际持仓 ${heldQ.toFixed()} 无本地 AI 交易计划归属。系统已保留该仓位及原有挂单不误平、计入总敞口并冻结该合约 AI 新开/加仓，请核实是否为人工仓位`
            this.onAlert?.(msg)
            this.emitRiskAlertPush(
              port.env,
              pos.symbol,
              `foreign:${pos.symbol}:${pos.side}:${heldQ.toFixed()}`,
              msg,
            )
            this.onWakeNotice?.({
              env: port.env,
              accountKey,
              sessionId: '',
              priority: 'CRITICAL',
              summary: msg,
              detail: {
                event: 'FOREIGN_POSITION_ISOLATED',
                symbol: pos.symbol,
                side: pos.side,
                qty: heldQ.toFixed(),
                entryPrice: pos.entryPrice,
              },
            })
          }
        }
      }
    }
    return reclaimedCount
  }

  /**
   * Patrols an active plan's passive risk state (`R8-Item2, Item3, Item4` & Aligned A1):
   * - If risk returned within limits (`!recheck.exceeded`), immediately clears `riskBreachReason` & `riskDecisionDeadlineAt` (unfreezing `addPlan`, including in `0s` alert-only mode!);
   * - If passive risk is breached while an unfilled working `LIMIT` entry/add order exists, cancels that unfilled working order immediately at `T=0s`;
   * - If a previously compliant held position passively exceeds exposure caps due to mark-price appreciation (`!p.riskBreachReason`),
   *   freezes `addPlan` (`p.riskBreachReason = recheck.reason`), keeps `riskDecisionDeadlineAt = 0` (Aligned A1: NEVER auto-cut profitable trend positions!),
   *   and emits a deduplicated `CRITICAL` wakeup to AI!
   */
  private async evaluatePassivePlanRisk(planId: string, port: UmExecutionPort): Promise<void> {
    const pre = this.getPlan(planId)
    if (!pre || TERMINAL_PLAN_STATES.has(pre.status) || pre.status === 'EMERGENCY_CLOSING') return
    if (pre.status !== 'PROTECTED' && pre.status !== 'ENTRY_WORKING' &&
      !pre.marketSnapshot.protectionPending && !pre.riskBreachReason) return

    const shared =
      port.env === 'live' && (this.streamConnected !== undefined || port.accountRevision !== undefined)
        ? this.patrolSnapshot(port)
        : undefined
    const { otherExposureUsdt, liveMarkPrice, freshDataOk, quote } =
      await this.computeOtherSymbolExposureUsdt(
        port,
        pre.accountKey,
        pre.symbol,
        pre.side,
        pre.avgEntryPrice || Number(pre.marketSnapshot?.markPrice || 0),
        shared?.task,
      )
    if (!freshDataOk || !(liveMarkPrice > 0)) {
      if (shared) this.accountRiskDirty = true
      return
    }

    let driftWakeSnap: TradePlanRecord | null = null
    let driftWakeMsg = ''
    let needProtect = false

    await this.withPlanLock(planId, async () => {
      const p = this.getPlan(planId)
      if (!p || TERMINAL_PLAN_STATES.has(p.status) || p.status === 'EMERGENCY_CLOSING') return
      if (
        shared &&
        (this.patrol !== shared ||
          shared.revision !== port.accountRevision ||
          shared.account !== port.accountKey() ||
          !quote ||
          Date.now() - quote.quoteTs >= 10_000 ||
          Date.now() >= shared.until)
      ) {
        this.accountRiskDirty = true
        return
      }

      let openQ = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
      let pendQ = Decimal.max(0, new Decimal(p.targetQty).minus(p.filledQty))
      if (openQ.lte(0) && pendQ.lte(0)) {
        if (p.riskBreachReason || p.riskDecisionDeadlineAt > 0) {
          this.clearRiskWatchdogInMemory(p)
          this.savePlan(p)
        }
        return
      }

      let recheck = this.risk.exceedsMergedHardRisk({
        symbol: p.symbol,
        side: p.side,
        mergedOpenQty: openQ.toFixed(),
        mergedAvgEntryPrice: p.avgEntryPrice,
        pendingQty: pendQ.toFixed(),
        pendingEntryPrice: p.entryPrice ?? undefined,
        stopLossPrice: p.stopLossPrice,
        markPrice: liveMarkPrice,
        otherSymbolExposureUsdt: otherExposureUsdt,
      })

      if (!recheck.exceeded) {
        if (p.marketSnapshot.protectionPending) return
        if (p.riskBreachReason || p.riskDecisionDeadlineAt > 0) {
          // A cached exposure can flag a breach but must never release a freeze.
          if (shared && (shared.round !== this.patrolRound || shared.reusedOrders)) {
            this.patrolOrders = undefined
            this.patrol = undefined
            return
          }
          this.clearRiskWatchdogInMemory(p)
          this.savePlan(p)
        }
        return
      }

      // Passive breach detected while unfilled working LIMIT entry/add leg exists -> cancel ALL working legs immediately at T=0s!
      if (pendQ.gt(0)) {
        const entryRes = await this.cancelAllWorkingEntriesSoftInLock(p, port, { enqueueOnFail: true })
        openQ = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        pendQ = Decimal.max(0, new Decimal(p.targetQty).minus(p.filledQty))
        if (entryRes.didAddFill && openQ.gt(0)) {
          p.status = 'PROTECTING'
          needProtect = true
        }
        if (openQ.lte(0) && entryRes.allOk) {
          const now = Date.now()
          p.status = 'CANCELED'
          p.closeReason = 'PASSIVE_RISK_BREACH_UNFILLED_CANCELED'
          p.closedDay = utc8DayKey(now)
          p.closedAt = now
          this.clearRiskWatchdogInMemory(p)
          this.savePlan(p)
          this.mirror.appendJsonl('trades.jsonl', p)
          this.emitOrderHangCancelPush(p, 'canceled', 'ENTRY', p.targetQty, p.entryPrice, p.closeReason)
          return
        }
        recheck = this.risk.exceedsMergedHardRisk({
          symbol: p.symbol,
          side: p.side,
          mergedOpenQty: openQ.toFixed(),
          mergedAvgEntryPrice: p.avgEntryPrice,
          pendingQty: pendQ.toFixed(),
          pendingEntryPrice: p.entryPrice ?? undefined,
          stopLossPrice: p.stopLossPrice,
          markPrice: liveMarkPrice,
          otherSymbolExposureUsdt: otherExposureUsdt,
        })
        if (!recheck.exceeded) {
          if (!p.marketSnapshot.protectionPending && !shared?.reusedOrders &&
            (!shared || shared.round === this.patrolRound)) this.clearRiskWatchdogInMemory(p)
          this.savePlan(p)
          return
        }
        this.savePlan(p)
      }

      // Aligned A1: Normal position passively drifted over exposure cap due to mark-price movement ->
      // wake AI once (deduplicated while `p.riskBreachReason` stays active) & freeze `addPlan`, WITHOUT arming auto-trim watchdog!
      if (!p.riskBreachReason) {
        p.riskBreachReason = recheck.reason
        p.riskDecisionDeadlineAt = 0
        driftWakeMsg = `[持仓敞口随行情上涨超限提醒] ${p.symbol} ${p.side} 持仓 ${openQ.toFixed()} 按最新标记价 ${liveMarkPrice} 触发${recheck.reason}。系统已暂停继续加仓但不会自动砍减你的浮盈趋势仓位，请 AI 自主评估是否分批止盈或上移保护止损`
        p.lastError = driftWakeMsg
        this.savePlan(p)
        driftWakeSnap = { ...p }
      }
    })

    if (needProtect) {
      await this.ensureProtection(planId, port, driftWakeMsg ? { criticalAlert: driftWakeMsg } : undefined)
    } else if (driftWakeSnap && driftWakeMsg) {
      this.emitCriticalNotice(driftWakeSnap, driftWakeMsg, 'PLAN_PASSIVE_EXPOSURE_BREACH')
    }
  }

  async reconcileEnv(env: 'paper' | 'live'): Promise<{ env: string; checked: number; plans: TradePlanRecord[] }> {
    let port: UmExecutionPort
    try {
      port = this.resolvePort(env)
    } catch {
      return { env, checked: 0, plans: [] }
    }
    // S3: Single-Flight Promise coalescing per (env, accountKey) prevents concurrent reconcileActiveEnv() calls
    // from racing on the same transient empty snapshot!
    const flightKey = `${port.env}:${port.accountKey()}`
    const existing = this.envReconcilePromises.get(flightKey)
    if (existing) return existing
    const run = this.reconcileEnvInner(port).finally(() => {
      if (this.envReconcilePromises.get(flightKey) === run) {
        this.envReconcilePromises.delete(flightKey)
      }
    })
    this.envReconcilePromises.set(flightKey, run)
    return run
  }

  private async reconcileEnvInner(
    port: UmExecutionPort,
  ): Promise<{ env: string; checked: number; plans: TradePlanRecord[] }> {
    const accountKey = port.accountKey()
    // 1) Drain any interrupted PENDING cross-plan handoffs FIRST (even when active plans list is empty, e.g. `22`!)
    const drainedHandoffs = await this.drainPendingHandoffs(port)
    // 2) Reconcile all active plans & evaluate passive exposure/recovery state
    const activeBefore = this.listPlans({ env: port.env, accountKey, activeOnly: true })
    for (const p of activeBefore) {
      const checked = await this.reconcileSinglePlan(p.planId, port)
      if (port.env === 'live' && checked !== false) this.lastLivePlanPatrolAt.set(p.planId, Date.now())
      await this.evaluatePassivePlanRisk(p.planId, port).catch(() => {})
    }
    // 3) Proactively scan exchange positions even when `activeBefore.length === 0` (`S1` + unknown manual position isolation!)
    const reclaimed = await this.scanUnownedPositionsAndReclaim(port)
    if (port.env === 'live') this.lastLiveUnownedScanAt = Date.now()
    const finalActive = this.listPlans({ env: port.env, accountKey, activeOnly: true })
    const checkedIds = new Set<string>([
      ...activeBefore.map((p) => p.planId),
      ...finalActive.map((p) => p.planId),
    ])
    return {
      env: port.env,
      checked: Math.max(checkedIds.size, drainedHandoffs + reclaimed),
      plans: [...checkedIds].map((id) => this.getPlan(id)!).filter(Boolean),
    }
  }

  async reconcileActiveEnv(): Promise<{ env: string; checked: number; plans: TradePlanRecord[] }> {
    const mode = this.risk.config.mode
    if (mode === 'live' || mode === 'paper') {
      return this.reconcileEnv(mode)
    }
    // P0-4 Defense-in-Depth: Even in manual mode, reconcile any residual live/paper unfinished plans or pending handoffs if authorized port is reachable.
    const liveSummary = this.getUnfinishedPlanSummary('live', 'live:uid:' + (this.risk.config.boundLiveUid || 'unbound'))
    if (liveSummary.total > 0 || this.listPlans({ env: 'live', activeOnly: true }).length > 0) return this.reconcileEnv('live')
    const paperSummary = this.getUnfinishedPlanSummary('paper', 'paper:default')
    if (paperSummary.total > 0 || this.listPlans({ env: 'paper', activeOnly: true }).length > 0) return this.reconcileEnv('paper')
    return { env: 'manual', checked: 0, plans: [] }
  }

  private async checkDailyLoss(port: UmExecutionPort, active: TradePlanRecord[], now: number) {
    const cfg = this.risk.config
    const accountKey = port.accountKey()
    // Aligned A2 (`R8-Item5`): Patrol floating + realized daily net PnL (`dailyNetPnlUsdt <= -maxDailyLossUsdt`)
    // and immediately wake AI with a daily-deduplicated CRITICAL review notice (soft advisory on Paper, hard new-entry lock on Live)!
    if (cfg.maxDailyLossUsdt > 0) {
      const dayKey = utc8DayKey(now)
      const alreadyNotified = this.store.get<boolean>(`dailyLossReviewNotified:${accountKey}:${dayKey}`, false)
      const liveDailyIntervalMs = active.length > 0 ? 30_000 : 120_000
      const shouldCheckDaily =
        !alreadyNotified &&
        (port.env === 'paper' || (now >= this.dailyRetryAt &&
          (this.dailyDirty || this.lastLiveDailyLossCheckAt === 0 ||
           Math.abs(now - this.lastLiveDailyLossCheckAt) >= liveDailyIntervalMs)))
      if (shouldCheckDaily) {
        if (port.env === 'live') this.dailyDirty = false
        const dailySnap = await port
          .getAccountSnapshot(undefined, {
            includeDailyPnl: true,
            includeOpenOrders: false,
            urgent: true,
          })
          .catch(() => null)
        if (port.env === 'live') {
          if (dailySnap) {
            this.lastLiveDailyLossCheckAt = now
            this.dailyRetryAt = 0
          } else {
            // Keep racing events pending. Bound retries for persistent read failures.
            this.dailyRetryAt = now + (!this.dailyRetryAt ? 2500 : 15000)
            this.dailyDirty = true
          }
        }
        if (dailySnap && this.risk.isDailyLossTriggered(dailySnap.dailyNetPnlUsdt)) {
          const refPlan = active.find((ap) => ap.sessionId) || active[0]
          const refSymbol = refPlan?.symbol || dailySnap.positions[0]?.symbol || 'ACCOUNT'
          this.emitDailyLossReviewWakeupIfNeeded(
            port.env,
            accountKey,
            refPlan?.sessionId || '',
            refSymbol,
            dailySnap.dailyNetPnlUsdt,
          )
        }
      }
    }
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.ticking || this.store.closed) return
    this.ticking = true
    this.patrolRound++
    try {
      const cfg = this.risk.config
      if (cfg.aiDecisionTimeoutSec === 0) {
        this.disarmAutoTrimDeadlinesOnAlertOnlyMode()
      }
      const envsToCheck = new Set<'paper' | 'live'>()
      if (cfg.mode === 'paper' || cfg.mode === 'live') envsToCheck.add(cfg.mode)
      if (this.listPlans({ env: 'live', activeOnly: true, limit: 1 }).length > 0) envsToCheck.add('live')
      if (this.listPlans({ env: 'paper', activeOnly: true, limit: 1 }).length > 0) envsToCheck.add('paper')
      const hasPendingLiveHandoff = this.store.db
        .prepare(`SELECT 1 FROM quant_plan_handoffs WHERE env='live' AND state='PENDING' LIMIT 1`)
        .get()
      const hasPendingPaperHandoff = this.store.db
        .prepare(`SELECT 1 FROM quant_plan_handoffs WHERE env='paper' AND state='PENDING' LIMIT 1`)
        .get()
      if (hasPendingLiveHandoff) envsToCheck.add('live')
      if (hasPendingPaperHandoff) envsToCheck.add('paper')

      for (const env of envsToCheck) {
        let port: UmExecutionPort
        try {
          port = this.resolvePort(env)
        } catch {
          continue
        }
        await this.drainPendingHandoffs(port).catch(() => {})
        const accountKey = port.accountKey()
        let active = this.listPlans({ env: port.env, accountKey, activeOnly: true })
        const reconciling = () => this.envReconcilePromises.has(port.env + ':' + accountKey)
        const changed =
          port.env === 'live' && this.changedAccount === accountKey && !reconciling()
            ? this.dirtySymbols
            : undefined
        if (changed) this.dirtySymbols = new Map()
        const checkAccount = port.env === 'live' && this.accountRiskDirty && !reconciling()
        if (checkAccount) this.accountRiskDirty = false
        // Start alongside daily PnL so both readers share the same position/balance requests.
        const accountRead = checkAccount && active.length ? this.patrolSnapshot(port) : undefined
        // A slow income endpoint must not hold up protection or exposure cancellation.
        const daily = this.checkDailyLoss(port, active, now).catch(() => {})
        const unknownPosition =
          changed && [...changed.keys()].some((sym) => !active.some((plan) => plan.symbol === sym))
        if ((!active.length || unknownPosition) && !reconciling()) {
          const shouldScanUnowned =
            port.env === 'paper' ||
            unknownPosition ||
            this.lastLiveUnownedScanAt === 0 ||
            Math.abs(now - this.lastLiveUnownedScanAt) >= 60_000
          if (shouldScanUnowned) {
            if (port.env === 'live') this.lastLiveUnownedScanAt = now
            await this.scanUnownedPositionsAndReclaim(port, accountRead?.task).catch(() => {})
            active = this.listPlans({ env: port.env, accountKey, activeOnly: true })
          }
        }

        for (const p of active) {
          if (p.pendingCancelOrders.length > 0 && p.status !== 'EMERGENCY_CLOSING') {
            await this.withPlanLock(p.planId, async () => {
              const cur = this.getPlan(p.planId)
              if (cur && !TERMINAL_PLAN_STATES.has(cur.status) && cur.pendingCancelOrders.length > 0) {
                await this.drainPendingCancels(cur, port)
                this.savePlan(cur)
              }
            }).catch(() => {})
          }
          if (p.status === 'EMERGENCY_CLOSING') {
            await this.retryEmergencyClose(p.planId, port, false).catch(() => {})
            continue
          }
          // 60s Configurable AI Risk Decision Watchdog: enforce excess trim when deadline has passed
          if (p.riskDecisionDeadlineAt > 0 && now >= p.riskDecisionDeadlineAt) {
            await this.enforceExpiredRiskWatchdog(p.planId, port, now).catch(() => {})
          }
          const refreshed = this.getPlan(p.planId)
          if (!refreshed || TERMINAL_PLAN_STATES.has(refreshed.status)) continue
          if (refreshed.status === 'EMERGENCY_CLOSING') {
            await this.retryEmergencyClose(refreshed.planId, port, false).catch(() => {})
            continue
          }
          if (
            // P1-1: Cancel remaining unfilled LIMIT order on timeout even after partial fill (PROTECTED)!
            refreshed.entryType === 'LIMIT' &&
            refreshed.expiresAt &&
            now >= refreshed.expiresAt &&
            new Decimal(refreshed.filledQty).lt(refreshed.targetQty)
          ) {
            try {
              const afterTimeout = await this.cancelPlanInternal(refreshed.planId, port, 'ENTRY_UNFILLED_TIMEOUT')
              if (TERMINAL_PLAN_STATES.has(afterTimeout.status)) {
                this.emittedTerminalWakePlans.add(afterTimeout.planId)
              }
              this.onWakeNotice?.({
                env: refreshed.env,
                accountKey: refreshed.accountKey,
                sessionId: refreshed.sessionId,
                priority: 'TRADE',
                summary: `${refreshed.symbol} 限价入场单超 ${refreshed.unfilledTimeoutSec}s 未完全成交，已自动撤销剩余委托`,
                detail: {
                  event: 'PLAN_ENTRY_TIMEOUT',
                  planId: refreshed.planId,
                  symbol: refreshed.symbol,
                  filledQty: afterTimeout.filledQty,
                },
              })
            } catch {}
          } else {
            let checked = true
            const lastPatrol = this.lastLivePlanPatrolAt.get(refreshed.planId) ?? 0
            const urgentState = refreshed.status === 'RECONCILING' || refreshed.status === 'PROTECTING'
            let needsSync = Boolean(changed?.has(refreshed.symbol))
            // A balance/position push alone need not re-query orders on a fully covered,
            // unchanged position. Never suppress order events or the regular patrol.
            if (needsSync && !changed?.get(refreshed.symbol) && accountRead &&
              refreshed.status === 'PROTECTED' && !refreshed.closeClientId &&
              new Decimal(refreshed.filledQty).gte(refreshed.targetQty)) {
              const snap = await accountRead.task
              const held = snap?.positions.find((x) => x.symbol === refreshed.symbol && x.side === refreshed.side)
              const open = new Decimal(refreshed.filledQty).minus(refreshed.closedQty)
              if (held && this.patrol === accountRead && accountRead.revision === port.accountRevision &&
                open.eq(held.qty) && open.eq(refreshed.slCoveredQty) && refreshed.slOrderId) needsSync = false
            }
            const livePatrolDue =
              port.env === 'paper' ||
              urgentState ||
              (!reconciling() &&
                (needsSync || lastPatrol === 0 || Math.abs(now - lastPatrol) >= 30_000))
            if (
              livePatrolDue &&
              (urgentState ||
                needsSync ||
                (refreshed.status === 'PROTECTED' && now - refreshed.updatedAt >= 15_000) ||
                (refreshed.status === 'ENTRY_WORKING' && now - refreshed.updatedAt >= 15_000))
            ) {
              checked = (await this.reconcileSinglePlan(refreshed.planId, port).catch(() => false)) !== false
            }
            if (livePatrolDue || checkAccount || refreshed.riskBreachReason) {
              if (port.env === 'live' && livePatrolDue && checked) {
                this.lastLivePlanPatrolAt.set(refreshed.planId, now)
              }
              await this.evaluatePassivePlanRisk(refreshed.planId, port).catch(() => {})
            }
            await this.stepSinglePlanAlgo(refreshed.planId, now, false).catch(() => {})
          }
        }
        await this.sampleRecentMarkouts(port, now).catch(() => {})
        await daily
      }
    } finally {
      this.ticking = false
    }
  }

  /**
   * Event-driven (<50ms on WS tick) and periodic (2.5s tick) quantitative execution controller for a single plan:
   * 1) Pre-fill TCA (`bestTouchPrice`, `missedBps`, `reachedTpBeforeFill`)
   * 2) `cancelIf` local & cross-symbol millisecond kill-switch
   * 3) `Trigger + Band` two-stage sweep-reclaim / breakout activation
   * 4) `VPIN` flow toxicity auto-pull & post-cooldown auto-resume
   * 5) `SMART_GTX` adaptive BBO chasing for both Entry and Reduce/Close
   */
  async stepSinglePlanAlgo(planId: string, now = Date.now(), fromRealtimeTick = false): Promise<void> {
    if (this.store.closed || this.algoStepping.has(planId)) return
    const p0 = this.getPlan(planId)
    if (!p0 || TERMINAL_PLAN_STATES.has(p0.status) || p0.status === 'EMERGENCY_CLOSING') return
    if (this.risk.config.mode !== p0.env) return

    let port: UmExecutionPort
    try {
      port = this.resolvePort(p0.env)
    } catch {
      return
    }
    if (port.accountKey() !== p0.accountKey) return

    this.algoStepping.add(planId)
    try {
      const hasUnfilledEntry = new Decimal(p0.filledQty).lt(p0.targetQty)
      const hasActiveSmartClose =
        Boolean(p0.execPolicy?.smartClose?.active) &&
        Decimal.max(0, new Decimal(p0.filledQty).minus(p0.closedQty)).gt(0)
      if (!hasUnfilledEntry && !hasActiveSmartClose) return

      const hasActiveAlgoRules =
        hasActiveSmartClose ||
        p0.status === 'ARMED' ||
        Boolean(p0.execPolicy?.cancelIf) ||
        Boolean(p0.execPolicy?.trigger) ||
        Boolean(p0.execPolicy?.smartEntry?.active) ||
        Boolean(p0.execPolicy?.toxicityPaused)

      let selfTick = this.getLatestTick(p0.symbol)
      const maxTickStaleMs = p0.env === 'paper' ? 0 : hasActiveAlgoRules ? 5_000 : 30_000
      if (!fromRealtimeTick && (!selfTick || p0.env === 'paper' || Math.abs(now - selfTick.ts) >= maxTickStaleMs)) {
        // In live mode without active algo rules, avoid polling authenticated MCP quote every 2.5s when public WS has not pushed
        if (p0.env === 'paper' || hasActiveAlgoRules || !selfTick) {
          const q = await port.getMarketQuote(p0.symbol).catch(() => null)
          if (q && q.markPrice > 0) {
            this.recordQuoteIntoTickCache(p0.symbol, q, now)
            selfTick = this.getLatestTick(p0.symbol)
          }
        }
      }
      if (!selfTick) return

      const micro = this.microProvider?.(p0.symbol, now) ?? null

      // 1. Pre-fill TCA tracking
      if (hasUnfilledEntry && p0.tcaMetrics) {
        const dirty = updatePreFillTcaOnTick(p0.tcaMetrics, p0.side, p0.takeProfitPrice, selfTick)
        const lastSaved = this.lastPreFillTcaSaveAt.get(planId) ?? 0
        if (dirty && (!fromRealtimeTick || now - lastSaved >= 2500)) {
          this.lastPreFillTcaSaveAt.set(planId, now)
          await this.withPlanLock(planId, async () => {
            const cur = this.getPlan(planId)
            if (cur && !TERMINAL_PLAN_STATES.has(cur.status) && cur.tcaMetrics) {
              updatePreFillTcaOnTick(cur.tcaMetrics, cur.side, cur.takeProfitPrice, selfTick!)
              this.store.db
                .prepare('UPDATE quant_plans SET tca_metrics=?, updated_at=? WHERE plan_id=?')
                .run(JSON.stringify(cur.tcaMetrics), now, planId)
            }
          })
        }
      }

      // 2. Millisecond `cancelIf` local & cross-symbol guard (<50ms)
      if (hasUnfilledEntry && p0.execPolicy?.cancelIf) {
        if (!fromRealtimeTick && p0.execPolicy.cancelIf.cross?.length) {
          for (const c of p0.execPolicy.cancelIf.cross) {
            if (!this.getLatestTick(c.symbol)) {
              const cq = await port.getMarketQuote(c.symbol).catch(() => null)
              if (cq && cq.markPrice > 0) this.recordQuoteIntoTickCache(c.symbol, cq, now)
            }
          }
        }
        const guard = evaluateCancelIfGuard(
          p0.execPolicy.cancelIf,
          p0.symbol,
          selfTick,
          (sym) => this.getLatestTick(sym),
        )
        if (guard.triggered && guard.reason) {
          if (p0.execPolicy.toxicityPaused && new Decimal(p0.filledQty).lte(0)) {
            await this.withPlanLock(planId, async () => {
              const cur = this.getPlan(planId)
              if (cur?.tcaMetrics) {
                cur.tcaMetrics.toxicitySavedCancel = true
                this.savePlan(cur)
              }
            })
          }
          const canceled = await this.cancelPlanInternal(planId, port, guard.reason)
          if (TERMINAL_PLAN_STATES.has(canceled.status)) {
            this.emittedTerminalWakePlans.add(canceled.planId)
          }
          this.onWakeNotice?.({
            env: canceled.env,
            accountKey: canceled.accountKey,
            sessionId: canceled.sessionId,
            priority: 'TRADE',
            summary: `${canceled.symbol} 命中本地毫秒级预撤护栏 (${guard.reason})，已自动撤销未成交委托`,
            detail: {
              event: 'PLAN_AUTO_CANCEL_GUARD',
              planId: canceled.planId,
              symbol: canceled.symbol,
              reason: guard.reason,
              filledQty: canceled.filledQty,
            },
          })
          return
        }
      }

      // 3. Trigger + Band activation (`ARMED` -> `ENTRY_WORKING`)
      if (
        p0.status === 'ARMED' &&
        hasUnfilledEntry &&
        p0.execPolicy?.trigger &&
        p0.execPolicy?.entryBand &&
        !p0.execPolicy.toxicityPaused &&
        !this.risk.config.paused
      ) {
        const trCopy: TriggerPolicy = { ...p0.execPolicy.trigger }
        const evalRes = evaluateTriggerActivation(p0.side, trCopy, p0.execPolicy.entryBand, selfTick, micro)
        if (evalRes.armedVisitedChanged && !evalRes.shouldFire) {
          await this.withPlanLock(planId, async () => {
            const cur = this.getPlan(planId)
            if (cur && cur.status === 'ARMED' && cur.execPolicy?.trigger) {
              cur.execPolicy.trigger.armedVisited = true
              this.savePlan(cur)
            }
          })
        } else if (evalRes.shouldFire) {
          const freshQuote = await port.getMarketQuote(p0.symbol).catch(() => null)
          if (freshQuote && freshQuote.markPrice > 0) {
            this.recordQuoteIntoTickCache(p0.symbol, freshQuote, Date.now())
          }
          const freshRefPx = freshQuote
            ? p0.execPolicy.trigger.priceSource === 'mark'
              ? Number(freshQuote.markPrice || freshQuote.lastPrice || 0)
              : Number(freshQuote.lastPrice || freshQuote.markPrice || 0)
            : 0
          const freshGapExceeded =
            freshRefPx > 0
              ? p0.side === 'LONG'
                ? freshRefPx > p0.execPolicy.entryBand.worstPrice
                : freshRefPx < p0.execPolicy.entryBand.worstPrice
              : false
          if (evalRes.gapExceededWorst || freshGapExceeded) {
            // Odds / R:R protection: price gapped directly past worstPrice -> abort immediately instead of leaving a passive knife-catching limit order!
            const canceled = await this.cancelPlanInternal(planId, port, 'TRIGGER_GAP_EXCEEDED_WORST_PRICE')
            if (TERMINAL_PLAN_STATES.has(canceled.status)) {
              this.emittedTerminalWakePlans.add(canceled.planId)
            }
            this.onWakeNotice?.({
              env: canceled.env,
              accountKey: canceled.accountKey,
              sessionId: canceled.sessionId,
              priority: 'TRADE',
              summary: `${canceled.symbol} 条件单触发瞬间跳空越过最差容忍价 (${p0.execPolicy.entryBand.worstPrice})，已自动放弃追单保护盈亏比`,
              detail: {
                event: 'PLAN_TRIGGER_GAP_ABORTED',
                planId: canceled.planId,
                symbol: canceled.symbol,
                worstPrice: p0.execPolicy.entryBand.worstPrice,
                observedPrice: freshRefPx || selfTick.lastPrice || selfTick.markPrice,
              },
            })
            return
          }
          if (!freshQuote || !(freshQuote.markPrice > 0)) return
          let firedOrder: UmOrder | null = null
          let gapAborted = false
          await this.withPlanLock(planId, async () => {
            const cur = this.getPlan(planId)
            if (!cur || cur.status !== 'ARMED' || TERMINAL_PLAN_STATES.has(cur.status) || this.risk.config.paused) return
            const band = cur.execPolicy!.entryBand!
            cur.execPolicy!.trigger!.armedVisited = true
            cur.execPolicy!.trigger!.triggeredAt = now
            const remQty = Decimal.max(0, new Decimal(cur.targetQty).minus(cur.filledQty)).toFixed()
            if (new Decimal(remQty).lte(0)) return
            const orderSide: 'BUY' | 'SELL' = cur.side === 'LONG' ? 'BUY' : 'SELL'
            const newCid = makeClientId('dshE')
            cur.entryClientId = newCid
            cur.entryOrderId = ''

            if (band.execMode === 'LIMIT_IOC') {
              cur.entryPrice = band.worstPrice
              cur.status = 'ENTRY_WORKING'
              this.registerPlanOrder({
                accountKey: cur.accountKey,
                clientOrderId: newCid,
                planId: cur.planId,
                symbol: cur.symbol,
                role: 'ENTRY',
                side: orderSide,
                origQty: remQty,
              })
              this.savePlan(cur)
              firedOrder = await port.placeEntryOrder({
                symbol: cur.symbol,
                side: orderSide,
                positionSide: cur.hedgeMode ? cur.side : 'BOTH',
                type: 'LIMIT',
                quantity: remQty,
                price: String(band.worstPrice),
                timeInForce: 'IOC',
                clientOrderId: newCid,
              })
              if (new Decimal(firedOrder.executedQty || '0').lte(0) && String(firedOrder.status).toUpperCase() === 'EXPIRED') {
                gapAborted = true
              }
            } else if (band.execMode === 'LIMIT_GTC') {
              const gtcPx = band.targetAvgPrice ?? band.worstPrice
              cur.entryPrice = gtcPx
              cur.status = 'ENTRY_WORKING'
              this.registerPlanOrder({
                accountKey: cur.accountKey,
                clientOrderId: newCid,
                planId: cur.planId,
                symbol: cur.symbol,
                role: 'ENTRY',
                side: orderSide,
                origQty: remQty,
              })
              this.savePlan(cur)
              firedOrder = await port.placeEntryOrder({
                symbol: cur.symbol,
                side: orderSide,
                positionSide: cur.hedgeMode ? cur.side : 'BOTH',
                type: 'LIMIT',
                quantity: remQty,
                price: String(gtcPx),
                timeInForce: 'GTC',
                clientOrderId: newCid,
              })
            } else {
              // Default SMART_GTX inside [triggerPrice, worstPrice]
              const gtxPx = computeSmartGtxPrice({ orderSide, quote: freshQuote, worstPrice: band.worstPrice })
              cur.entryPrice = gtxPx
              cur.status = 'ENTRY_WORKING'
              cur.execPolicy!.smartEntry = {
                active: true,
                worstPrice: band.worstPrice,
                chaseWaitSec: band.chaseWaitSec,
                maxChases: band.maxChases,
                chasesDone: 0,
                lastChaseAt: now,
                iocFallback: band.iocFallback,
                postOnlyRetries: 0,
              }
              if (cur.tcaMetrics) cur.tcaMetrics.slicesPlaced = Math.max(1, cur.tcaMetrics.slicesPlaced)
              this.registerPlanOrder({
                accountKey: cur.accountKey,
                clientOrderId: newCid,
                planId: cur.planId,
                symbol: cur.symbol,
                role: 'ENTRY',
                side: orderSide,
                origQty: remQty,
              })
              this.savePlan(cur)
              try {
                firedOrder = await port.placeEntryOrder({
                  symbol: cur.symbol,
                  side: orderSide,
                  positionSide: cur.hedgeMode ? cur.side : 'BOTH',
                  type: 'LIMIT',
                  quantity: remQty,
                  price: String(gtxPx),
                  timeInForce: 'GTX',
                  clientOrderId: newCid,
                })
              } catch (gtxErr) {
                if (gtxErr instanceof ExchangeError && gtxErr.code === '-5022') {
                  this.updatePlanOrderStatusMonotonic(cur.accountKey, newCid, 'REJECTED')
                  cur.execPolicy!.smartEntry!.lastChaseAt = 0
                  cur.execPolicy!.smartEntry!.postOnlyRetries = 1
                  this.savePlan(cur)
                  return
                }
                throw gtxErr
              }
            }
          })
          if (firedOrder) {
            await this.applyEntryAckOrEvent(planId, firedOrder, port, { isInitialPlacementAck: true })
            if (gapAborted) {
              const afterIoc = this.getPlan(planId)
              if (afterIoc && !TERMINAL_PLAN_STATES.has(afterIoc.status) && new Decimal(afterIoc.filledQty).lte(0)) {
                const canceled = await this.cancelPlanInternal(planId, port, 'TRIGGER_IOC_EXCEEDED_WORST_PRICE')
                this.emitTerminalWakeupOnce(canceled, {
                  priority: 'TRADE',
                  summary: `${canceled.symbol} 条件激活 IOC 扫单滑点超过最差容忍价 (${canceled.closeReason})，已自动中止追单`,
                  detail: {
                    event: 'PLAN_ALGO_ENTRY_ABORTED',
                    planId: canceled.planId,
                    symbol: canceled.symbol,
                    side: canceled.side,
                    reason: canceled.closeReason,
                    filledQty: canceled.filledQty,
                  },
                })
              }
            }
          }
          return
        }
      }

      // 4. VPIN Flow Toxicity Shield (`PULL` & `RESUME`) for resting passive LIMIT / ZONE_LADDER orders
      const p1 = this.getPlan(planId)
      if (!p1 || TERMINAL_PLAN_STATES.has(p1.status) || p1.status === 'EMERGENCY_CLOSING') return
      if (
        new Decimal(p1.filledQty).lt(p1.targetQty) &&
        p1.execPolicy?.toxicityShield?.enabled &&
        !p1.execPolicy?.smartEntry?.active
      ) {
        const isPaused = Boolean(p1.execPolicy.toxicityPaused)
        let shallowPx: number | null = p1.entryPrice
        if (p1.execPolicy.childEntries?.length) {
          const openChildren = p1.execPolicy.childEntries.filter(
            (c) => !['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED'].includes(String(c.status || '').toUpperCase()),
          )
          if (openChildren.length) {
            shallowPx =
              p1.side === 'LONG'
                ? Math.max(...openChildren.map((c) => c.price))
                : Math.min(...openChildren.map((c) => c.price))
          }
        }
        const action = evaluateToxicityShieldAction({
          side: p1.side,
          shield: p1.execPolicy.toxicityShield,
          isPaused,
          pausedAt: p1.execPolicy.toxicityPausedAt,
          shallowestWorkingPrice: shallowPx,
          tick: selfTick,
          micro,
          now,
        })
        if (action === 'PULL') {
          let needProt = false
          await this.withPlanLock(planId, async () => {
            const cur = this.getPlan(planId)
            if (!cur || TERMINAL_PLAN_STATES.has(cur.status) || cur.execPolicy?.toxicityPaused) return
            if (!new Decimal(cur.filledQty).lt(cur.targetQty)) return
            // Mark toxicityPaused BEFORE canceling so concurrent WS CANCELED events know not to terminate the plan!
            cur.execPolicy!.toxicityPaused = true
            cur.execPolicy!.toxicityPausedAt = now
            this.savePlan(cur)

            const res = await this.cancelAllWorkingEntriesInLock(cur, port, '毒性流避险暂撤未确认', () => {
              needProt = true
            })
            if (res.needProtect) needProt = true

            const remTotal = Decimal.max(0, new Decimal(cur.targetQty).minus(cur.filledQty))
            if (remTotal.lte(0)) {
              cur.execPolicy!.toxicityPaused = false
              cur.execPolicy!.pausedSlices = undefined
              this.savePlan(cur)
              return
            }

            // Reconstruct remaining unfilled slices to re-post once toxicity cools down
            const pausedSlices: Array<{ price: number; qty: string }> = []
            if (cur.execPolicy?.childEntries?.length) {
              for (const c of cur.execPolicy.childEntries) {
                const ordRow = this.findPlanOrder(cur.accountKey, cur.symbol, c.clientOrderId)
                const execQ = new Decimal(ordRow?.execQty || '0')
                const leftQ = Decimal.max(0, new Decimal(c.origQty).minus(execQ))
                if (leftQ.gt(0)) pausedSlices.push({ price: c.price, qty: leftQ.toFixed() })
              }
            } else if (cur.entryPrice && cur.entryPrice > 0) {
              pausedSlices.push({ price: cur.entryPrice, qty: remTotal.toFixed() })
            }
            cur.execPolicy!.pausedSlices = pausedSlices
            if (cur.tcaMetrics) cur.tcaMetrics.toxicityPullCount = (cur.tcaMetrics.toxicityPullCount || 0) + 1
            const openExp = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
            if (openExp.lte(0)) cur.status = 'ARMED'
            this.savePlan(cur)
          })
          if (needProt) await this.ensureProtection(planId, port)
          return
        } else if (action === 'RESUME' && !this.risk.config.paused) {
          const freshQuote = await port.getMarketQuote(p1.symbol).catch(() => null)
          if (!freshQuote || !(freshQuote.markPrice > 0)) return
          this.recordQuoteIntoTickCache(p1.symbol, freshQuote, Date.now())
          const placedOrders: UmOrder[] = []
          let needReconcileResume = false
          let needProtResume = false
          await this.withPlanLock(planId, async () => {
            const cur = this.getPlan(planId)
            if (!cur || TERMINAL_PLAN_STATES.has(cur.status) || !cur.execPolicy?.toxicityPaused) return
            const slicesToPost = cur.execPolicy.pausedSlices ?? []
            if (!slicesToPost.length || !new Decimal(cur.filledQty).lt(cur.targetQty)) {
              cur.execPolicy.toxicityPaused = false
              cur.execPolicy.pausedSlices = undefined
              this.savePlan(cur)
              return
            }
            const orderSide: 'BUY' | 'SELL' = cur.side === 'LONG' ? 'BUY' : 'SELL'
            const isScaleInRole: 'ENTRY' | 'ADD' = new Decimal(cur.entryBaseFilledQty || '0').gt(0) ? 'ADD' : 'ENTRY'
            const liveNewChildren: ChildEntryOrderRef[] = []
            const retryableSlices: Array<{ price: number; qty: string }> = []
            let rejectedDefiniteQty = new Decimal(0)
            let ambiguousErr: unknown = null

            for (let i = 0; i < slicesToPost.length; i++) {
              const sl = slicesToPost[i]
              const safePx = computeSmartGtxPrice({ orderSide, quote: freshQuote, worstPrice: sl.price })
              const cid = makeClientId('dshE')
              this.registerPlanOrder({
                accountKey: cur.accountKey,
                clientOrderId: cid,
                planId: cur.planId,
                symbol: cur.symbol,
                role: isScaleInRole,
                side: orderSide,
                origQty: sl.qty,
              })
              try {
                const ord = await port.placeEntryOrder({
                  symbol: cur.symbol,
                  side: orderSide,
                  positionSide: cur.hedgeMode ? cur.side : 'BOTH',
                  type: 'LIMIT',
                  quantity: sl.qty,
                  price: String(safePx),
                  timeInForce: 'GTX',
                  clientOrderId: cid,
                })
                liveNewChildren.push({
                  clientOrderId: cid,
                  orderId: ord.orderId,
                  price: safePx,
                  origQty: sl.qty,
                  status: ord.status || 'NEW',
                })
                placedOrders.push(ord)
              } catch (reErr) {
                this.handleMcpExtraVerification(reErr, cur.env, cur.accountKey, cur.sessionId, cur.symbol, cur.planId)
                if (reErr instanceof ExchangeError && reErr.code === '-5022') {
                  // Spread flickered during Post-Only repost: keep original slice cap queued for retry on next tick!
                  this.updatePlanOrderStatusMonotonic(cur.accountKey, cid, 'REJECTED')
                  retryableSlices.push({ price: sl.price, qty: sl.qty })
                } else if (reErr instanceof ExchangeError && reErr.definite) {
                  this.updatePlanOrderStatusMonotonic(cur.accountKey, cid, 'REJECTED')
                  rejectedDefiniteQty = rejectedDefiniteQty.plus(sl.qty)
                } else {
                  // Ambiguous transport/timeout error: cid is already registered in quant_plan_orders ->
                  // push cid into liveNewChildren so cur.entryClientId & childEntries track it for reconcileSinglePlan!
                  ambiguousErr = reErr
                  liveNewChildren.push({
                    clientOrderId: cid,
                    price: safePx,
                    origQty: sl.qty,
                    status: 'NEW',
                  })
                  for (let j = i + 1; j < slicesToPost.length; j++) {
                    rejectedDefiniteQty = rejectedDefiniteQty.plus(slicesToPost[j].qty)
                  }
                  break
                }
              }
            }

            const prevLiveOrFilled = (cur.execPolicy.childEntries ?? []).filter(
              (c) => c.status === 'FILLED' || c.status === 'PARTIALLY_FILLED',
            )
            if (prevLiveOrFilled.length > 0 || liveNewChildren.length > 1 || cur.execPolicy.childEntries?.length) {
              cur.execPolicy.childEntries = [...prevLiveOrFilled, ...liveNewChildren]
            }
            if (liveNewChildren.length > 0) {
              cur.entryClientId = liveNewChildren[0].clientOrderId
              cur.entryOrderId = liveNewChildren[0].orderId || ''
              cur.entryPrice = liveNewChildren[0].price
            }
            if (rejectedDefiniteQty.gt(0)) {
              cur.targetQty = Decimal.max(
                new Decimal(cur.filledQty),
                new Decimal(cur.targetQty).minus(rejectedDefiniteQty),
              ).toFixed()
            }

            const openExp = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
            if (ambiguousErr != null) {
              cur.execPolicy.toxicityPaused = false
              cur.execPolicy.pausedSlices = undefined
              if (cur.status !== 'EMERGENCY_CLOSING') {
                cur.status = 'RECONCILING'
                cur.reconcileMisses = 0
                cur.lastError = '毒性流冷却重挂回执不明，正在按客户端单号自动对账 · ' + sanitizeMessage(String(ambiguousErr))
              }
              needReconcileResume = true
            } else if (retryableSlices.length > 0) {
              cur.execPolicy.toxicityPaused = true
              cur.execPolicy.pausedSlices = retryableSlices
              const cdMs = (cur.execPolicy.toxicityShield?.cooldownSec ?? 15) * 1000
              cur.execPolicy.toxicityPausedAt = now - cdMs + 1000
              if (openExp.lte(0)) {
                cur.status = liveNewChildren.length > 0 ? 'ENTRY_WORKING' : 'ARMED'
              }
            } else {
              cur.execPolicy.toxicityPaused = false
              cur.execPolicy.pausedSlices = undefined
              if (liveNewChildren.length > 0) {
                if (openExp.lte(0)) cur.status = 'ENTRY_WORKING'
              } else if (openExp.lte(0)) {
                // Zero orders placed and zero retryable slices left -> close cleanly instead of hanging in zombie ENTRY_WORKING!
                cur.status = 'REJECTED'
                cur.closeReason = 'TOXICITY_RESUME_REJECTED'
                cur.closedDay = utc8DayKey(now)
                cur.closedAt = now
                this.clearRiskWatchdogInMemory(cur)
                this.savePlan(cur)
                this.mirror.appendJsonl('trades.jsonl', cur)
                this.emitTerminalWakeupOnce(cur, {
                  priority: 'TRADE',
                  summary: `${cur.symbol} ${cur.side} 毒性流避险冷却后重挂委托被拒 (${cur.closeReason})，计划已中止结清`,
                  detail: {
                    event: 'PLAN_ALGO_ENTRY_ABORTED',
                    planId: cur.planId,
                    symbol: cur.symbol,
                    side: cur.side,
                    reason: cur.closeReason,
                    filledQty: cur.filledQty,
                  },
                })
                return
              } else {
                cur.targetQty = cur.filledQty
                cur.status = 'PROTECTING'
                needProtResume = true
              }
            }
            this.savePlan(cur)
          })
          for (const ord of placedOrders) {
            await this.applyEntryAckOrEvent(planId, ord, port, { isInitialPlacementAck: true })
          }
          if (needReconcileResume) {
            await this.reconcileSinglePlan(planId, port).catch(() => {})
          } else if (needProtResume) {
            await this.ensureProtection(planId, port)
          }
          return
        }
      }

      // 5. `SMART_GTX` Entry BBO Chasing Stepper
      const p2 = this.getPlan(planId)
      if (!p2 || TERMINAL_PLAN_STATES.has(p2.status) || p2.status === 'EMERGENCY_CLOSING') return
      if (
        p2.execPolicy?.smartEntry?.active &&
        new Decimal(p2.filledQty).lt(p2.targetQty) &&
        !this.risk.config.paused
      ) {
        const se = p2.execPolicy.smartEntry
        const curOrdRow = this.findPlanOrder(p2.accountKey, p2.symbol, p2.entryClientId)
        const hasLiveEntryOrd =
          Boolean(curOrdRow) && ['NEW', 'PARTIALLY_FILLED'].includes(String(curOrdRow?.status || '').toUpperCase())
        const waitDue = !hasLiveEntryOrd || now - se.lastChaseAt >= se.chaseWaitSec * 1000
        if (waitDue && (!fromRealtimeTick || !hasLiveEntryOrd || now - se.lastChaseAt >= se.chaseWaitSec * 1000)) {
          const freshQuote = await port.getMarketQuote(p2.symbol).catch(() => null)
          if (freshQuote && freshQuote.markPrice > 0) {
            this.recordQuoteIntoTickCache(p2.symbol, freshQuote, Date.now())
            const orderSide: 'BUY' | 'SELL' = p2.side === 'LONG' ? 'BUY' : 'SELL'
            const desiredPx = computeSmartGtxPrice({ orderSide, quote: freshQuote, worstPrice: se.worstPrice })
            let placedChaseOrd: UmOrder | null = null
            let needProtAfterChase = false
            let iocGapExpired = false

            await this.withPlanLock(planId, async () => {
              const cur = this.getPlan(planId)
              if (!cur || TERMINAL_PLAN_STATES.has(cur.status) || !cur.execPolicy?.smartEntry?.active) return
              const curSe = cur.execPolicy.smartEntry
              const ordRow = this.findPlanOrder(cur.accountKey, cur.symbol, cur.entryClientId)
              const stillWorking =
                Boolean(ordRow) && ['NEW', 'PARTIALLY_FILLED'].includes(String(ordRow?.status || '').toUpperCase())

              // Queue preservation: if already resting at desired BBO price, do not cancel & lose queue priority!
              if (stillWorking && cur.entryPrice != null && Math.abs(cur.entryPrice - desiredPx) < 1e-10) {
                curSe.lastChaseAt = now
                this.savePlan(cur)
                return
              }

              if (curSe.chasesDone >= curSe.maxChases && stillWorking && !curSe.iocFallback) {
                curSe.active = false
                this.savePlan(cur)
                return
              }

              const cancelRes = await this.cancelAllWorkingEntriesInLock(cur, port, 'SMART_GTX 追价撤旧单未确认', () => {
                needProtAfterChase = true
              })
              if (cancelRes.needProtect) needProtAfterChase = true

              const remQtyDec = Decimal.max(0, new Decimal(cur.targetQty).minus(cur.filledQty))
              const minQtyDec = new Decimal(freshQuote.minQty || '0.00001')
              if (remQtyDec.lt(minQtyDec)) {
                curSe.active = false
                cur.targetQty = cur.filledQty
                this.savePlan(cur)
                return
              }

              const isAddChase =
                ordRow?.role === 'ADD' || new Decimal(cur.entryBaseFilledQty || '0').gt(0)
              const useIocFallback = curSe.chasesDone >= curSe.maxChases && curSe.iocFallback
              const nextCid = makeClientId(isAddChase ? 'dshADD' : 'dshE')
              cur.entryClientId = nextCid
              cur.entryOrderId = ''
              cur.entryPrice = useIocFallback ? curSe.worstPrice : desiredPx
              if (useIocFallback) {
                curSe.active = false
              } else {
                curSe.chasesDone += 1
                curSe.lastChaseAt = now
                if (cur.tcaMetrics) cur.tcaMetrics.chaseCount = (cur.tcaMetrics.chaseCount || 0) + 1
              }
              this.registerPlanOrder({
                accountKey: cur.accountKey,
                clientOrderId: nextCid,
                planId: cur.planId,
                symbol: cur.symbol,
                role: isAddChase ? 'ADD' : 'ENTRY',
                side: orderSide,
                origQty: remQtyDec.toFixed(),
              })
              this.savePlan(cur)

              try {
                placedChaseOrd = await port.placeEntryOrder({
                  symbol: cur.symbol,
                  side: orderSide,
                  positionSide: cur.hedgeMode ? cur.side : 'BOTH',
                  type: 'LIMIT',
                  quantity: remQtyDec.toFixed(),
                  price: String(useIocFallback ? curSe.worstPrice : desiredPx),
                  timeInForce: useIocFallback ? 'IOC' : 'GTX',
                  clientOrderId: nextCid,
                })
                if (
                  useIocFallback &&
                  new Decimal(placedChaseOrd.executedQty || '0').lte(0) &&
                  String(placedChaseOrd.status).toUpperCase() === 'EXPIRED'
                ) {
                  iocGapExpired = true
                }
              } catch (chErr) {
                if (!useIocFallback && chErr instanceof ExchangeError && chErr.code === '-5022') {
                  this.updatePlanOrderStatusMonotonic(cur.accountKey, nextCid, 'REJECTED')
                  curSe.postOnlyRetries = (curSe.postOnlyRetries || 0) + 1
                  // Undo chase increment since -5022 rejected before resting, and retry after 500ms backoff without disabling smartEntry!
                  curSe.chasesDone = Math.max(0, curSe.chasesDone - 1)
                  curSe.lastChaseAt = now - curSe.chaseWaitSec * 1000 + 500
                  this.savePlan(cur)
                  return
                }
                throw chErr
              }
            })

            if (needProtAfterChase) await this.ensureProtection(planId, port)
            if (placedChaseOrd) {
              await this.applyEntryAckOrEvent(planId, placedChaseOrd, port, { isInitialPlacementAck: true })
              if (iocGapExpired) {
                const afterP = this.getPlan(planId)
                if (afterP && !TERMINAL_PLAN_STATES.has(afterP.status) && new Decimal(afterP.filledQty).lt(afterP.targetQty)) {
                  const canceled = await this.cancelPlanInternal(planId, port, 'SMART_GTX_IOC_EXCEEDED_WORST_PRICE')
                  if (TERMINAL_PLAN_STATES.has(canceled.status)) {
                    this.emitTerminalWakeupOnce(canceled, {
                      priority: 'TRADE',
                      summary: `${canceled.symbol} SMART_GTX 追价到期 IOC 兜底超出最差容忍价 (${canceled.closeReason})，已自动中止`,
                      detail: {
                        event: 'PLAN_ALGO_ENTRY_ABORTED',
                        planId: canceled.planId,
                        symbol: canceled.symbol,
                        side: canceled.side,
                        reason: canceled.closeReason,
                        filledQty: canceled.filledQty,
                      },
                    })
                  } else {
                    this.onWakeNotice?.({
                      env: canceled.env,
                      accountKey: canceled.accountKey,
                      sessionId: canceled.sessionId,
                      priority: 'TRADE',
                      summary: `${canceled.symbol} SMART_GTX 追价部分成交 (${canceled.filledQty}) 后剩余委托超出最差容忍价已撤销，存量仓位继续受保护`,
                      detail: {
                        event: 'PLAN_PARTIAL_REMAINDER_CANCELED',
                        planId: canceled.planId,
                        symbol: canceled.symbol,
                        side: canceled.side,
                        reason: 'SMART_GTX_IOC_EXCEEDED_WORST_PRICE',
                        filledQty: canceled.filledQty,
                      },
                    })
                  }
                }
              }
            }
          }
        }
      }

      // 6. `SMART_GTX` Exit / Reduce BBO Chasing Stepper
      const p3 = this.getPlan(planId)
      if (!p3 || TERMINAL_PLAN_STATES.has(p3.status) || p3.status === 'EMERGENCY_CLOSING') return
      const openExp3 = Decimal.max(0, new Decimal(p3.filledQty).minus(p3.closedQty))
      if (p3.execPolicy?.smartClose?.active && openExp3.gt(0)) {
        const sc = p3.execPolicy.smartClose
        const mkNow = Number(selfTick.markPrice || selfTick.lastPrice || 0)
        const breachedWorst =
          sc.worstPrice != null &&
          mkNow > 0 &&
          (p3.side === 'LONG' ? mkNow <= sc.worstPrice : mkNow >= sc.worstPrice)
        const timedOut = now >= sc.deadlineAt || sc.chasesDone >= sc.maxChases
        const waitDue = !p3.closeClientId || now - sc.lastChaseAt >= sc.chaseWaitSec * 1000

        if (breachedWorst || timedOut || (waitDue && !fromRealtimeTick)) {
          const freshQuote = await port.getMarketQuote(p3.symbol).catch(() => null)
          let needProtResize = false
          let needEmg = false

          await this.withPlanLock(planId, async () => {
            const cur = this.getPlan(planId)
            if (!cur || TERMINAL_PLAN_STATES.has(cur.status) || !cur.execPolicy?.smartClose?.active) return
            const curSc = cur.execPolicy.smartClose
            const exitSide: 'BUY' | 'SELL' = cur.side === 'LONG' ? 'SELL' : 'BUY'
            const posSide = cur.hedgeMode ? cur.side : 'BOTH'

            // Check if current working close order is already sitting at desired BBO (when not timedOut/breachedWorst)
            if (!breachedWorst && !timedOut && cur.closeClientId && freshQuote && freshQuote.markPrice > 0) {
              const curCloseRow = this.findPlanOrder(cur.accountKey, cur.symbol, cur.closeClientId)
              const desiredClosePx = computeSmartGtxPrice({
                orderSide: exitSide,
                quote: freshQuote,
                worstPrice: curSc.worstPrice,
              })
              if (curCloseRow && ['NEW', 'PARTIALLY_FILLED'].includes(curCloseRow.status.toUpperCase())) {
                const liveCloseOrd = await port
                  .queryOrder({
                    symbol: cur.symbol,
                    clientOrderId: cur.closeClientId,
                    orderId: cur.closeOrderId || undefined,
                    isAlgo: false,
                  })
                  .catch(() => null)
                if (
                  liveCloseOrd &&
                  ['NEW', 'PARTIALLY_FILLED'].includes(String(liveCloseOrd.status).toUpperCase()) &&
                  Math.abs(Number(liveCloseOrd.price) - desiredClosePx) < 1e-10
                ) {
                  curSc.lastChaseAt = now
                  this.savePlan(cur)
                  return
                }
              }
            }

            // Cancel previous working GTX close order and credit any partial fill
            let alreadyClosedInTarget = new Decimal(0)
            if (cur.closeClientId) {
              const prevCloseRow = this.findPlanOrder(cur.accountKey, cur.symbol, cur.closeClientId)
              const prevClose = await this.cancelOrderVerified(
                port,
                {
                  symbol: cur.symbol,
                  clientOrderId: cur.closeClientId,
                  orderId: cur.closeOrderId || undefined,
                  isAlgo: false,
                },
                cur,
              )
              if (prevClose.order) {
                const fbPx = Number(prevClose.order.price) > 0 ? Number(prevClose.order.price) : cur.avgEntryPrice
                const { delta, orphanPending } = await this.settleTrackedReduceOrderInLock(
                  cur,
                  cur.closeClientId,
                  prevClose.order,
                  port,
                  fbPx,
                  'SMART_GTX_CLOSE_FILLED',
                )
                const totOrdExec = Decimal.max(
                  new Decimal(prevCloseRow?.execQty || '0').plus(delta),
                  new Decimal(prevClose.order.executedQty || '0'),
                )
                alreadyClosedInTarget = totOrdExec
                if (orphanPending && Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty)).lte(0)) {
                  cur.status = 'EMERGENCY_CLOSING'
                  curSc.active = false
                  needEmg = true
                  this.savePlan(cur)
                  return
                }
              }
              if (!prevClose.ok) return
              if (!TERMINAL_PLAN_STATES.has(cur.status)) {
                cur.closeClientId = ''
                cur.closeOrderId = ''
                cur.closeFilledQty = '0'
                cur.closeFeeUsdt = 0
              }
            }

            if (TERMINAL_PLAN_STATES.has(cur.status)) {
              curSc.active = false
              this.savePlan(cur)
              return
            }

            const remOpen = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
            const remTarget = Decimal.min(
              remOpen,
              Decimal.max(0, new Decimal(curSc.targetCloseQty).minus(alreadyClosedInTarget)),
            )
            curSc.targetCloseQty = remTarget.toFixed()
            const minQ = new Decimal(freshQuote?.minQty || '0.00001')
            if (remTarget.lte(0) || (remTarget.lt(remOpen) && remTarget.lt(minQ))) {
              curSc.active = false
              if (!cur.slOrderId || !new Decimal(cur.slCoveredQty || '0').eq(remOpen)) {
                cur.status = 'PROTECTING'
                needProtResize = true
              }
              this.savePlan(cur)
              return
            }

            const shouldMarketFinish = (breachedWorst || timedOut) && curSc.marketFallback
            if ((breachedWorst || timedOut) && !curSc.marketFallback) {
              curSc.active = false
              if (!cur.slOrderId || !new Decimal(cur.slCoveredQty || '0').eq(remOpen)) {
                cur.status = 'PROTECTING'
                needProtResize = true
              }
              this.savePlan(cur)
              return
            }

            if (!shouldMarketFinish && (!freshQuote || !(freshQuote.markPrice > 0))) return

            const nextCloseCid = makeClientId('dshCLS')
            const nextGtxPx = shouldMarketFinish
              ? undefined
              : String(
                  computeSmartGtxPrice({
                    orderSide: exitSide,
                    quote: freshQuote!,
                    worstPrice: curSc.worstPrice,
                  }),
                )

            cur.closeClientId = nextCloseCid
            cur.closeOrderId = ''
            cur.closeFilledQty = '0'
            cur.closeBaseClosedQty = cur.closedQty
            cur.closeBaseAvgExitPrice = cur.avgExitPrice
            cur.closeFeeUsdt = 0
            if (shouldMarketFinish) {
              curSc.active = false
            } else {
              curSc.chasesDone += 1
              curSc.lastChaseAt = now
              if (cur.tcaMetrics) cur.tcaMetrics.closeChaseCount = (cur.tcaMetrics.closeChaseCount || 0) + 1
            }
            this.registerPlanOrder({
              accountKey: cur.accountKey,
              clientOrderId: nextCloseCid,
              planId: cur.planId,
              symbol: cur.symbol,
              role: 'CLOSE',
              side: exitSide,
              origQty: remTarget.toFixed(),
            })
            this.savePlan(cur)

            try {
              const nextOrd = await port.placeReduceOrder({
                symbol: cur.symbol,
                side: exitSide,
                positionSide: posSide,
                hedgeMode: cur.hedgeMode,
                type: shouldMarketFinish ? 'MARKET' : 'LIMIT',
                price: nextGtxPx,
                ...(shouldMarketFinish ? {} : { timeInForce: 'GTX' }),
                quantity: remTarget.toFixed(),
                clientOrderId: nextCloseCid,
              })
              cur.closeClientId = nextOrd.clientOrderId || nextCloseCid
              cur.closeOrderId = nextOrd.orderId || ''
              const fbPx =
                Number(nextOrd.avgPrice) > 0
                  ? Number(nextOrd.avgPrice)
                  : Number(nextOrd.price) > 0
                    ? Number(nextOrd.price)
                    : freshQuote?.markPrice || cur.avgEntryPrice
              const { orphanPending } = await this.settleTrackedReduceOrderInLock(
                cur,
                cur.closeClientId,
                nextOrd,
                port,
                fbPx,
                shouldMarketFinish ? 'SMART_GTX_MARKET_FALLBACK' : 'SMART_GTX_CLOSE_FILLED',
                undefined,
                true,
              )
              const remAfter = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
              if (remAfter.lte(0)) {
                curSc.active = false
                if (orphanPending && !TERMINAL_PLAN_STATES.has(cur.status)) {
                  cur.status = 'EMERGENCY_CLOSING'
                  needEmg = true
                }
              } else if (!cur.slOrderId || !new Decimal(cur.slCoveredQty || '0').eq(remAfter)) {
                cur.status = 'PROTECTING'
                needProtResize = true
              }
              this.savePlan(cur)
            } catch (cErr) {
              if (!shouldMarketFinish && cErr instanceof ExchangeError && cErr.code === '-5022') {
                cur.closeClientId = ''
                cur.closeOrderId = ''
                this.updatePlanOrderStatusMonotonic(cur.accountKey, nextCloseCid, 'REJECTED')
                curSc.postOnlyRetries = (curSc.postOnlyRetries || 0) + 1
                curSc.lastChaseAt = 0
                this.savePlan(cur)
                return
              }
              throw cErr
            }
          })

          if (needEmg) await this.retryEmergencyClose(planId, port, false)
          else if (needProtResize) await this.ensureProtection(planId, port, { suppressEntryWake: true })
        }
      }
    } finally {
      this.algoStepping.delete(planId)
    }
  }

  /**
   * Samples post-fill Markout (+10s, +1m, +5m, +15m) for active and recently closed plans
   * to distinguish adverse selection (negative +1m/+5m markout) from holding/exit management decay.
   */
  private async sampleRecentMarkouts(port: UmExecutionPort, now = Date.now()): Promise<void> {
    if (this.store.closed) return
    const rows = this.store.db
      .prepare(
        `SELECT * FROM quant_plans
         WHERE env=? AND account_key=? AND created_at > ? AND CAST(filled_qty AS REAL) > 0 AND avg_entry_price > 0
         ORDER BY created_at DESC LIMIT 25`,
      )
      .all(port.env, port.accountKey(), now - 3 * 3600_000)
      .map((r) => this.rowToPlan(r))

    for (const p of rows) {
      if (!p.tcaMetrics?.firstFillAt) continue
      const elapsedMs = now - p.tcaMetrics.firstFillAt
      if (elapsedMs < 10_000 || elapsedMs > 18 * 60_000) continue
      const dueNow = isPostFillMarkoutDue(p.tcaMetrics, now)
      if (!dueNow) continue

      const cachedTick = this.getLatestTick(p.symbol)
      let mk = cachedTick && Math.abs(now - cachedTick.ts) < 45_000 ? (cachedTick.markPrice ?? 0) : 0
      // Never burn authenticated Live MCP quota solely for passive post-fill markout telemetry when WS is offline;
      // Paper mode quote lookup is pure in-memory and always safe to query directly.
      if (!(mk > 0) && port.env === 'paper') {
        const q = await port.getMarketQuote(p.symbol).catch(() => null)
        if (q && q.markPrice > 0) {
          this.recordQuoteIntoTickCache(p.symbol, q, now)
          mk = q.markPrice
        }
      }
      if (!(mk > 0)) continue

      await this.withPlanLock(p.planId, async () => {
        const cur = this.getPlan(p.planId)
        if (!cur?.tcaMetrics?.firstFillAt || !(cur.avgEntryPrice > 0)) return
        const { updated } = samplePostFillMarkouts(cur.tcaMetrics, cur.side, cur.avgEntryPrice, mk, now)
        if (updated) {
          this.store.db
            .prepare('UPDATE quant_plans SET tca_metrics=? WHERE plan_id=?')
            .run(JSON.stringify(cur.tcaMetrics), cur.planId)
          if (TERMINAL_PLAN_STATES.has(cur.status)) {
            this.mirror.syncClosedTradeRow(cur)
          }
        }
      })
    }
  }
}
