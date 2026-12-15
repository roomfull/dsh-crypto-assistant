import { randomUUID } from 'node:crypto'
import { Decimal } from 'decimal.js'
import type { Store } from './store'
import { RiskGuard, utc8DayKey } from './riskGuard'
import { ExchangeError, sanitizeMessage } from './catalog'
import { check } from './rules'
import { roundToStep, type UmAccountSnapshot, type UmExecutionPort, type UmOrder, type UmOrderEvent } from './autoGateway'
import type { WorkspaceMirror } from './workspaceMirror'
import type { Dict } from '../shared/model'

export type PlanStatus =
  | 'REGISTERED'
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
  private emptySnapCounts = new Map<string, number>()
  private ticking = false
  onWakeNotice?: (notice: PlanWakeNotice) => void
  onAlert?: (text: string) => void

  constructor(
    private readonly store: Store,
    private readonly risk: RiskGuard,
    private readonly mirror: WorkspaceMirror,
    private readonly resolvePort: (env?: 'paper' | 'live') => UmExecutionPort,
  ) {
    this.store.db.exec(`
      CREATE TABLE IF NOT EXISTS quant_plans (
        plan_id TEXT PRIMARY KEY,
        env TEXT NOT NULL,
        account_key TEXT NOT NULL,
        session_id TEXT NOT NULL,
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
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quant_plans_env_status ON quant_plans(env, account_key, status);
      CREATE INDEX IF NOT EXISTS idx_quant_plans_entry_cid ON quant_plans(entry_client_id);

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
    `)
    for (const ddl of [
      `ALTER TABLE quant_plans ADD COLUMN entry_base_filled_qty TEXT NOT NULL DEFAULT '0'`,
      `ALTER TABLE quant_plans ADD COLUMN entry_base_open_qty TEXT NOT NULL DEFAULT '0'`,
      `ALTER TABLE quant_plans ADD COLUMN entry_base_avg_price REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_plans ADD COLUMN entry_order_exec_qty TEXT NOT NULL DEFAULT '0'`,
      `ALTER TABLE quant_plans ADD COLUMN entry_order_avg_price REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_plans ADD COLUMN entry_order_fee_usdt REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_plans ADD COLUMN tp_covered_qty TEXT NOT NULL DEFAULT '0'`,
      `ALTER TABLE quant_plans ADD COLUMN close_client_id TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE quant_plans ADD COLUMN close_order_id TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE quant_plans ADD COLUMN close_filled_qty TEXT NOT NULL DEFAULT '0'`,
      `ALTER TABLE quant_plans ADD COLUMN close_base_closed_qty TEXT NOT NULL DEFAULT '0'`,
      `ALTER TABLE quant_plans ADD COLUMN close_base_avg_exit_price REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_plans ADD COLUMN close_fee_usdt REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_plans ADD COLUMN pending_cancel_orders TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE quant_plans ADD COLUMN reconcile_misses INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_plans ADD COLUMN closed_at INTEGER`,
      `ALTER TABLE quant_plans ADD COLUMN last_protected_at INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_plans ADD COLUMN last_exposure_add_at INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_experiments ADD COLUMN strategy_hash TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE quant_experiments ADD COLUMN memory_hash TEXT NOT NULL DEFAULT ''`,
    ]) {
      try {
        this.store.db.exec(ddl)
      } catch {}
    }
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
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }
  }

  private savePlan(p: TradePlanRecord) {
    p.updatedAt = Date.now()
    this.store.db
      .prepare(
        `INSERT OR REPLACE INTO quant_plans (
          plan_id, env, account_key, session_id, symbol, side, leverage, hedge_mode, status, entry_type,
          entry_price, target_qty, filled_qty, closed_qty, avg_entry_price, avg_exit_price, stop_loss_price, take_profit_price, entry_client_id, entry_order_id,
          entry_base_filled_qty, entry_base_open_qty, entry_base_avg_price, entry_order_exec_qty, entry_order_avg_price, entry_order_fee_usdt,
          sl_client_id, sl_order_id, sl_covered_qty, tp_client_id, tp_order_id, tp_covered_qty, close_client_id, close_order_id, close_filled_qty, close_base_closed_qty, close_base_avg_exit_price, close_fee_usdt, pending_cancel_orders, reconcile_misses, unfilled_timeout_sec, expires_at,
          wake_on_fill, strategy_id, strategy_version, strategy_hash, memory_hash, model_id, thesis, market_snapshot, realized_pnl, fee_usdt,
          mfe_usdt, mae_usdt, close_reason, closed_day, closed_at, last_error, last_protected_at, last_exposure_add_at, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )`,
      )
      .run(
        p.planId,
        p.env,
        p.accountKey,
        p.sessionId,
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
        p.createdAt,
        p.updatedAt,
      )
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
        ['REGISTERED', 'ENTRY_WORKING', 'PROTECTING', 'PROTECTED'].includes(p.status)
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
    return {
      total: active.length,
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
      this.savePlan(p)
      this.mirror.appendJsonl('trades.jsonl', p)
    }
    return active.length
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
    snap?: UmAccountSnapshot | null,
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

    // P0-6 & P0-7c: Include remaining unfilled entry/add quantity across ALL active states (including PROTECTING / PROTECTED partial limit fills)!
    for (const lp of localActivePlans) {
      if (!['REGISTERED', 'RECONCILING', 'ENTRY_WORKING', 'PROTECTING', 'PROTECTED'].includes(lp.status)) continue
      if (lp.entryClientId && seenClientIds.has(lp.entryClientId)) continue
      const rem = Decimal.max(0, new Decimal(lp.targetQty || 0).minus(lp.filledQty || 0))
      if (rem.lte(0)) continue
      const refPx =
        lp.entryPrice && lp.entryPrice > 0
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
  ): Promise<{ otherExposureUsdt: number; liveMarkPrice: number }> {
    const [snap, quote] = await Promise.all([
      port.getAccountSnapshot(undefined, { includeDailyPnl: false }).catch(() => null),
      port.getMarketQuote(targetSymbol).catch(() => null),
    ])
    const liveMarkPrice = quote && quote.markPrice > 0 ? quote.markPrice : fallbackMarkPrice
    const localActivePlans = this.listPlans({ env: port.env, accountKey: envKey, activeOnly: true, limit: 200 })
    if (!snap) {
      let localOther = new Decimal(0)
      for (const lp of localActivePlans) {
        if (lp.symbol === targetSymbol && lp.side === targetSide) continue
        const qty = Decimal.max(0, Decimal.max(new Decimal(lp.targetQty || '0'), new Decimal(lp.filledQty || '0')).minus(lp.closedQty || '0'))
        const px = lp.avgEntryPrice > 0 ? lp.avgEntryPrice : Number(lp.entryPrice || lp.marketSnapshot?.markPrice || 0)
        if (qty.gt(0) && px > 0) localOther = localOther.plus(qty.mul(px))
      }
      return { otherExposureUsdt: localOther.toNumber(), liveMarkPrice }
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
    return { otherExposureUsdt: other.toNumber(), liveMarkPrice }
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

  private claimLiveEventFee(planId: string, ev: UmOrderEvent): number {
    const rawFee = Number(ev.feeUsdt || 0)
    if (!(rawFee > 0)) return 0
    const sym = String(ev.symbol || '').trim().toUpperCase()
    const ordKey = String(ev.orderId || ev.clientOrderId || '')
    const fillKey = ev.tradeId ? `t:${ev.tradeId}` : `${ev.status}:${ev.executedQty}:${rawFee.toFixed(8)}`
    const dedupKey = `${ev.env}:${ev.accountKey}:${sym}:${ordKey}:${fillKey}`
    const res = this.store.db
      .prepare('INSERT OR IGNORE INTO quant_seen_order_events (dedup_key, plan_id, ts) VALUES (?, ?, ?)')
      .run(dedupKey, planId, Date.now())
    return Number(res.changes ?? 0) > 0 ? rawFee : 0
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
  ): boolean {
    const orderExec = Decimal.max(0, new Decimal(orderExecQtyRaw || '0'))
    const baseFilled = Decimal.max(0, new Decimal(p.entryBaseFilledQty || '0'))
    const nextTotalFilled = baseFilled.plus(orderExec)
    const prevTotalFilled = Decimal.max(0, new Decimal(p.filledQty || '0'))
    if (!nextTotalFilled.gt(prevTotalFilled)) return false

    const orderAvg = Number(orderAvgPxRaw) > 0 ? Number(orderAvgPxRaw) : (p.entryPrice || p.avgEntryPrice || 0)
    // R5-03: Weight avgEntryPrice by REMAINING open exposure before this leg (`entryBaseOpenQty`), NOT historical closed quantity!
    const baseOpen = Decimal.max(
      0,
      new Decimal(
        p.entryBaseOpenQty && new Decimal(p.entryBaseOpenQty).gt(0)
          ? p.entryBaseOpenQty
          : Decimal.max(0, baseFilled.minus(p.closedQty || '0')),
      ),
    )
    const nextOpen = baseOpen.plus(orderExec)
    p.filledQty = nextTotalFilled.toFixed()
    p.entryOrderExecQty = orderExec.toFixed()
    if (orderAvg > 0) p.entryOrderAvgPrice = orderAvg
    p.lastExposureAddAt = Date.now()
    this.emptySnapCounts.delete(p.planId)
    if (orderAvg > 0 && nextOpen.gt(0)) {
      const combinedVal = baseOpen.mul(p.entryBaseAvgPrice || 0).plus(orderExec.mul(orderAvg))
      p.avgEntryPrice = Number(combinedVal.div(nextOpen).toFixed(8))
    }
    return true
  }

  private computeCloseOrderSlice(
    p: TradePlanRecord,
    orderExecQtyRaw: string | number | undefined,
    orderAvgPxRaw: string | number | undefined,
    fallbackPrice: number,
  ): { delta: Decimal; sliceExitPrice: number; nextPlanAvgExitPrice: number } {
    const openExp = Decimal.max(0, new Decimal(p.filledQty || '0').minus(p.closedQty || '0'))
    const prevCloseFilled = Decimal.max(0, new Decimal(p.closeFilledQty || '0'))
    const execTotal = Decimal.max(0, new Decimal(orderExecQtyRaw || '0'))
    const rawDelta = Decimal.max(0, execTotal.minus(prevCloseFilled))
    const delta = Decimal.min(openExp, rawDelta)
    const orderCumAvg = Number(orderAvgPxRaw) > 0 ? Number(orderAvgPxRaw) : fallbackPrice
    if (delta.lte(0)) {
      return { delta: new Decimal(0), sliceExitPrice: orderCumAvg, nextPlanAvgExitPrice: p.avgExitPrice }
    }

    const baseClosed = Decimal.max(0, new Decimal(p.closeBaseClosedQty || '0'))
    const baseAvgExit = Number(p.closeBaseAvgExitPrice || 0)
    const prevTotalClosed = Decimal.max(0, new Decimal(p.closedQty || '0'))
    const prevTotalExitVal = prevTotalClosed.mul(p.avgExitPrice || 0)
    const effectiveOrderExec = prevCloseFilled.plus(delta)
    const nextTotalClosed = baseClosed.plus(effectiveOrderExec)
    const nextTotalExitVal = baseClosed.mul(baseAvgExit).plus(effectiveOrderExec.mul(orderCumAvg))
    const nextPlanAvgExitPrice = nextTotalClosed.gt(0) ? Number(nextTotalExitVal.div(nextTotalClosed).toFixed(6)) : orderCumAvg
    const sliceVal = Decimal.max(0, nextTotalExitVal.minus(prevTotalExitVal))
    const sliceExitPrice = sliceVal.gt(0) ? Number(sliceVal.div(delta).toFixed(6)) : orderCumAvg
    return { delta, sliceExitPrice, nextPlanAvgExitPrice }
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
    const entryType = String(input.entryType || (input.entryPrice != null ? 'LIMIT' : 'MARKET'))
      .trim()
      .toUpperCase() as 'LIMIT' | 'MARKET'
    check(entryType === 'LIMIT' || entryType === 'MARKET', 'entryType 须为 LIMIT 或 MARKET')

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
      let [quote, snap, actualLeverage] = await Promise.all([
        port.getMarketQuote(symbol),
        port.getAccountSnapshot(),
        port.getSymbolLeverage(symbol),
      ])
      let now = Date.now()
      let quoteAgeMs = quote.quoteTs > 0 ? Math.max(0, now - quote.quoteTs) : 999_999

      // P0-6 & Aligned A2: Single unfinished plan per (symbol, side) [or per symbol in one-way mode] + residual dsh* order guard!
      const localActivePlans = this.listPlans({ env: port.env, accountKey: envKey, activeOnly: true, limit: 200 })
      const conflictingPlan = localActivePlans.find((lp) => lp.symbol === symbol && (!snap.hedgeMode || lp.side === side))
      check(
        !conflictingPlan,
        `硬风控拦截：${symbol} 当前已存在未结清交易计划 ${conflictingPlan?.planId}（状态 ${conflictingPlan?.status}）。同币种同方向仅允许 1 笔活跃计划，请在该计划上使用 action="add" 加仓、"modify_protection" 调整保护或 "close" 减仓/平仓`,
      )

      const hasOrphanDshOrderOnSymbol =
        snap.openOrders.some((o) => o.symbol === symbol && /^dsh/i.test(String(o.clientOrderId || ''))) ||
        snap.openAlgoOrders.some((o) => o.symbol === symbol && /^dsh/i.test(String(o.clientOrderId || '')))
      check(
        !hasOrphanDshOrderOnSymbol,
        `硬风控拦截：${symbol} 在交易所仍存在未清理完毕的 dsh* 自主委托挂单，请等待撤单完成或清理后再开新计划`,
      )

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
      const rawEntryPrice =
        entryType === 'LIMIT'
          ? Number(input.entryPrice)
          : entryOrderSide === 'BUY'
            ? (quote.askPrice || quote.markPrice)
            : (quote.bidPrice || quote.markPrice)
      check(Number.isFinite(rawEntryPrice) && rawEntryPrice > 0, '缺少有效委托价格或市场参考价')

      const formattedEntryPrice = entryType === 'LIMIT' ? Number(roundToStep(rawEntryPrice, quote.tickSize, 'nearest')) : rawEntryPrice
      const formattedSlPrice = Number(roundToStep(stopLossNum, quote.tickSize, 'nearest'))
      const formattedTpPrice = takeProfitNum != null ? Number(roundToStep(takeProfitNum, quote.tickSize, 'nearest')) : null

      let rawQty: Decimal
      if (input.quantity != null) {
        rawQty = new Decimal(input.quantity)
      } else if (input.quoteUsdt != null) {
        rawQty = new Decimal(input.quoteUsdt).div(formattedEntryPrice)
      } else if (input.marginUsdt != null) {
        rawQty = new Decimal(input.marginUsdt).mul(desiredLev).div(formattedEntryPrice)
      } else if (input.riskUsdt != null) {
        const dist = new Decimal(formattedEntryPrice).minus(formattedSlPrice).abs()
        check(dist.gt(0), '入场价与止损价距离为零，无法按风险换算数量')
        rawQty = new Decimal(input.riskUsdt).div(dist)
      } else {
        throw Error('请提供 quantity、quoteUsdt、marginUsdt 或 riskUsdt 之一')
      }

      const finalQty = roundToStep(rawQty.toFixed(), quote.stepSize, 'down')
      check(new Decimal(finalQty).gte(quote.minQty || '0.00001'), `换算后数量 ${finalQty} 小于最小下单量 ${quote.minQty}`)
      check(
        new Decimal(finalQty).mul(formattedEntryPrice).gte(quote.minNotional || 5),
        `名义金额不足最小限制 ${quote.minNotional} USDT`,
      )

      const { openEntryOrders, effectiveExistingPositions } = this.collectAccountExposureContext(
        localActivePlans,
        snap,
        symbol,
        quote.markPrice,
      )

      const runRiskValidation = (checkNow: number, ageMs: number, entryRefPx: number) => {
        try {
          return this.risk.validateOpenPlan({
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

      let riskMetrics = runRiskValidation(now, quoteAgeMs, formattedEntryPrice)

      if (needUpdateLeverage) {
        try {
          await port.ensureLeverage(symbol, desiredLev)
        } catch (levErr) {
          this.handleMcpExtraVerification(levErr, port.env, envKey, sessionId, symbol)
          throw levErr
        }
        // P0-7a, 7b & P0-8: Re-verify auth mode, pause state, latest RiskGuard limits, AND re-fetch fresh quote (<10s) AFTER async leverage RPC!
        const preSubmitCfg = this.risk.config
        check(
          preSubmitCfg.mode === port.env && !preSubmitCfg.paused,
          '硬风控拦截：开仓准备期间已触发紧急暂停或授权模式变更，已中止发送委托',
        )
        quote = await port.getMarketQuote(symbol)
        now = Date.now()
        quoteAgeMs = quote.quoteTs > 0 ? Math.max(0, now - quote.quoteTs) : 999_999
        const postLevRefPx =
          entryType === 'LIMIT'
            ? formattedEntryPrice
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
      }

      const timeoutSec =
        input.unfilledTimeoutSec != null
          ? Math.max(10, Math.min(86400 * 7, Math.floor(Number(input.unfilledTimeoutSec))))
          : 1800
      const planId = 'plan_' + randomUUID().replaceAll('-', '').slice(0, 16)
      const entryClientId = makeClientId('dshE')
      const plan: TradePlanRecord = {
        planId,
        env: port.env,
        accountKey: envKey,
        sessionId,
        symbol,
        side,
        leverage: desiredLev,
        hedgeMode: snap.hedgeMode,
        status: 'REGISTERED',
        entryType,
        entryPrice: entryType === 'LIMIT' ? formattedEntryPrice : null,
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
        createdAt: now,
        updatedAt: now,
      }

      this.savePlan(plan)
      this.risk.recordOpenCommitted(envKey, symbol, side, now)

      try {
        const order = await port.placeEntryOrder({
          symbol,
          side: entryOrderSide,
          positionSide: snap.hedgeMode ? side : 'BOTH',
          type: entryType,
          quantity: finalQty,
          price: entryType === 'LIMIT' ? String(formattedEntryPrice) : undefined,
          timeInForce: (input.timeInForce as any) || 'GTC',
          clientOrderId: entryClientId,
        })
        await this.applyEntryAckOrEvent(plan.planId, order, port)
      } catch (e) {
        this.handleMcpExtraVerification(e, port.env, envKey, sessionId, symbol, plan.planId)
        if (e instanceof ExchangeError && e.definite) {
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
        }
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

      const latest = this.getPlan(plan.planId)!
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

    const entryType = String(input.entryType || (input.entryPrice != null ? 'LIMIT' : 'MARKET'))
      .trim()
      .toUpperCase() as 'LIMIT' | 'MARKET'
    check(entryType === 'LIMIT' || entryType === 'MARKET', 'entryType 须为 LIMIT 或 MARKET')
    const thesis = String(input.thesis || input.reason || '计划内顺势加仓').trim()

    return this.risk.mutex.run(envKey, async () => {
      const p0 = this.getPlan(planId)
      check(
        p0 && !TERMINAL_PLAN_STATES.has(p0.status) && p0.status !== 'EMERGENCY_CLOSING',
        '交易计划已结束或处于紧急平仓中，无法执行加仓',
      )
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
          if (existingClose && new Decimal(existingClose.executedQty || '0').gt(cur.closeFilledQty || '0')) {
            const fallbackPx = Number(existingClose.price) > 0 ? Number(existingClose.price) : cur.avgEntryPrice
            const { delta: inc, sliceExitPrice, nextPlanAvgExitPrice } = this.computeCloseOrderSlice(
              cur,
              existingClose.executedQty,
              existingClose.avgPrice,
              fallbackPx,
            )
            const feeInc = Math.max(0, Number(existingClose.feeUsdt || 0) - cur.closeFeeUsdt)
            if (inc.gt(0)) {
              const remPreview = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty).minus(inc))
              let orphanPending = false
              if (remPreview.lte(0)) {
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
              this.finalizeClosedPlan(
                cur,
                inc,
                sliceExitPrice,
                'ACTIVE_CLOSE_RECONCILED',
                feeInc,
                undefined,
                orphanPending,
              )
              cur.avgExitPrice = nextPlanAvgExitPrice
              if (remPreview.lte(0) && orphanPending) {
                cur.status = 'EMERGENCY_CLOSING'
                cur.closeReason = 'ACTIVE_CLOSE_RECONCILED'
                cur.lastError = '断流期间平仓单已全部成交，正在清理遗留保护条件单'
                needPostSettleCleanup = true
              } else if (remPreview.gt(0)) {
                cur.status = 'PROTECTING'
                needPostSettleResize = true
              }
            }
          }
          cur.closeClientId = ''
          cur.closeOrderId = ''
          cur.closeFilledQty = '0'
          cur.closeFeeUsdt = 0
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

      // R5-15: Always query LIVE exchange symbol leverage (never rely solely on stale p0.leverage)!
      let [quote, snap, liveSymbolLeverage] = await Promise.all([
        port.getMarketQuote(pCurrent.symbol),
        port.getAccountSnapshot(),
        port.getSymbolLeverage(pCurrent.symbol),
      ])
      const snapPos = snap.positions.find((x) => x.symbol === pCurrent.symbol && x.side === pCurrent.side)
      check(snapPos && new Decimal(snapPos.qty || '0').gt(0), `账户当前无 ${pCurrent.symbol} ${pCurrent.side} 实际持仓，已中止加仓`)
      const effectiveLeverage =
        Math.max(Number(liveSymbolLeverage || 0), Number(snapPos?.leverage || 0)) || pCurrent.leverage
      let now = Date.now()
      let quoteAgeMs = quote.quoteTs > 0 ? Math.max(0, now - quote.quoteTs) : 999_999
      check(quote.markPrice > 0, `无法获取 ${pCurrent.symbol} 有效标记价格`)

      let formattedEntryPrice: number | null = null
      if (entryType === 'LIMIT') {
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
        check(
          notional.gte(quote.minNotional),
          `加仓名义金额 ${notional.toFixed(2)} USDT 低于交易对最小门槛 ${quote.minNotional} USDT`,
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
        ;[quote, snap, liveSymbolLeverage] = await Promise.all([
          port.getMarketQuote(pCurrent.symbol),
          port.getAccountSnapshot(),
          port.getSymbolLeverage(pCurrent.symbol),
        ])
        now = Date.now()
        quoteAgeMs = quote.quoteTs > 0 ? Math.max(0, now - quote.quoteTs) : 999_999
      }
      const latestSnapPos = snap.positions.find((x) => x.symbol === pCurrent.symbol && x.side === pCurrent.side)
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

      const addClientId = makeClientId('dshADD')
      let prevEntryType = p0.entryType
      let prevEntryPrice = p0.entryPrice
      let prevExpiresAt = p0.expiresAt
      const entryOrderSide: 'BUY' | 'SELL' = p0.side === 'LONG' ? 'BUY' : 'SELL'

      await this.withPlanLock(planId, async () => {
        // R5-01: Re-validate inside planLock that closePlan/cancelPlan has NOT closed or mutated exposure while getAccountSnapshot was in flight!
        const cur = this.getPlan(planId)
        check(
          cur && !TERMINAL_PLAN_STATES.has(cur.status) && cur.status !== 'EMERGENCY_CLOSING',
          '加仓准备期间交易计划已结束或进入紧急平仓，已中止发送加仓委托',
        )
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
        cur.entryPrice = entryType === 'LIMIT' ? formattedEntryPrice : null
        cur.targetQty = new Decimal(cur.filledQty).plus(finalAddQty).toFixed()
        cur.unfilledTimeoutSec = timeoutSec
        cur.expiresAt = entryType === 'LIMIT' ? Date.now() + timeoutSec * 1000 : null
        cur.marketSnapshot = {
          ...cur.marketSnapshot,
          markPrice: quote.markPrice,
          bidPrice: quote.bidPrice,
          askPrice: quote.askPrice,
          plannedLossUsdt: riskMetrics.plannedLossUsdt,
          orderNotionalUsdt: Number(
            (Number(cur.marketSnapshot?.orderNotionalUsdt || 0) + riskMetrics.orderNotionalUsdt).toFixed(4),
          ),
        }
        this.savePlan(cur)
      })

      this.risk.recordOpenCommitted(envKey, p0.symbol, p0.side, Date.now())

      try {
        const order = await port.placeEntryOrder({
          symbol: p0.symbol,
          side: entryOrderSide,
          positionSide: p0.hedgeMode ? p0.side : 'BOTH',
          type: entryType,
          quantity: finalAddQty,
          price: entryType === 'LIMIT' ? String(formattedEntryPrice) : undefined,
          timeInForce: (input.timeInForce as any) || 'GTC',
          clientOrderId: addClientId,
        })
        await this.applyEntryAckOrEvent(planId, order, port, { allowReviveFromTerminal: true })
      } catch (e) {
        this.handleMcpExtraVerification(e, port.env, envKey, p0.sessionId, p0.symbol, planId)
        if (e instanceof ExchangeError && e.definite) {
          await this.withPlanLock(planId, async () => {
            const cur = this.getPlan(planId)
            if (cur && cur.entryClientId === addClientId) {
              cur.targetQty = cur.filledQty
              cur.entryType = prevEntryType
              cur.entryPrice = prevEntryPrice
              cur.expiresAt = prevExpiresAt
              cur.status = 'PROTECTED'
              cur.lastError = '加仓委托被拒（原仓位保护继续有效）· ' + sanitizeMessage(e.message)
              this.savePlan(cur)
            }
          })
          throw e
        }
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

      const latest = this.getPlan(planId)!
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

  /**
   * R5-16 & R6-04..08 (Aligned A2): Absorb a late fill from a terminal plan into the single active
   * same-direction TradePlan. Updates base cost even when the active plan's initial LIMIT order is still unfilled (#04),
   * checks whole-account cross-symbol exposure (#05), always emits CRITICAL (#07), and immediately transitions to
   * EMERGENCY_CLOSING + CRITICAL wakeup if trim is incomplete (#06) or post-trim cost basis still breaches redlines (#08).
   */
  private async absorbLateFillIntoActivePlan(
    activePlanId: string,
    oldPlanId: string,
    lateDelta: Decimal,
    lateAvgPrice: number,
    lateFeeAdd: number,
    port: UmExecutionPort,
  ): Promise<boolean> {
    const preAct = this.getPlan(activePlanId)
    if (!preAct || TERMINAL_PLAN_STATES.has(preAct.status)) return false
    const { otherExposureUsdt, liveMarkPrice } = await this.computeOtherSymbolExposureUsdt(
      port,
      preAct.accountKey,
      preAct.symbol,
      preAct.side,
      Number(preAct.marketSnapshot?.markPrice || lateAvgPrice || preAct.avgEntryPrice || 0),
    )

    let absorbed = false
    let needProtect = false
    let needEmergency = false
    let critAlert = ''
    let emergencyPlanSnap: TradePlanRecord | null = null

    await this.withPlanLock(activePlanId, async () => {
      const act = this.getPlan(activePlanId)
      if (!act || TERMINAL_PLAN_STATES.has(act.status)) return
      absorbed = true

      const curOpen = Decimal.max(0, new Decimal(act.filledQty).minus(act.closedQty))
      const nextOpen = curOpen.plus(lateDelta)
      const fillPx = lateAvgPrice > 0 ? lateAvgPrice : act.avgEntryPrice || liveMarkPrice
      if (fillPx > 0 && nextOpen.gt(0)) {
        const comb = curOpen.mul(act.avgEntryPrice || fillPx).plus(lateDelta.mul(fillPx))
        act.avgEntryPrice = Number(comb.div(nextOpen).toFixed(8))
      }
      // R6-04: Unconditionally update entryBaseOpenQty AND entryBaseAvgPrice by weighted cost basis
      // so an unfilled initial LIMIT order (where entryBaseAvgPrice was 0) never treats merged base exposure as 0 cost!
      const prevBaseOpen = Decimal.max(0, new Decimal(act.entryBaseOpenQty || '0'))
      const prevBaseAvg = Number(act.entryBaseAvgPrice || 0)
      const nextBaseOpen = prevBaseOpen.plus(lateDelta)
      if (fillPx > 0 && nextBaseOpen.gt(0)) {
        const combBase = prevBaseOpen.mul(prevBaseAvg > 0 ? prevBaseAvg : fillPx).plus(lateDelta.mul(fillPx))
        act.entryBaseAvgPrice = Number(combBase.div(nextBaseOpen).toFixed(8))
      }
      act.entryBaseOpenQty = nextBaseOpen.toFixed()
      act.entryBaseFilledQty = new Decimal(act.entryBaseFilledQty || '0').plus(lateDelta).toFixed()
      act.filledQty = new Decimal(act.filledQty).plus(lateDelta).toFixed()
      act.targetQty = new Decimal(act.targetQty).plus(lateDelta).toFixed()
      if (lateFeeAdd > 0) act.feeUsdt = Number((act.feeUsdt + lateFeeAdd).toFixed(6))
      act.lastExposureAddAt = Date.now()
      this.emptySnapCounts.delete(act.planId)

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

      if (!riskCheck.exceeded) {
        critAlert = `[迟到成交归并保护] ${act.symbol} 原超时计划 (${oldPlanId}) 迟到成交 ${lateDelta.toFixed()} @ ${fillPx}，已自动并入当前活跃计划 (${act.planId}) 并将止损扩容至 ${nextOpen.toFixed()}`
        act.lastError = critAlert
        act.status = 'PROTECTING'
        this.savePlan(act)
        needProtect = true
      } else {
        // Hard risk cap breached -> attempt immediate market trim of lateDelta, then re-verify post-trim redlines!
        const exitSide: 'BUY' | 'SELL' = act.side === 'LONG' ? 'SELL' : 'BUY'
        const posSide = act.hedgeMode ? act.side : 'BOTH'
        try {
          const trimOrd = await port.placeReduceOrder({
            symbol: act.symbol,
            side: exitSide,
            positionSide: posSide,
            hedgeMode: act.hedgeMode,
            type: 'MARKET',
            quantity: lateDelta.toFixed(),
            clientOrderId: makeClientId('dshTRM'),
          })
          const trimmed = Decimal.min(nextOpen, Decimal.max(0, new Decimal(trimOrd.executedQty || '0')))
          const trimPx = Number(trimOrd.avgPrice) > 0 ? Number(trimOrd.avgPrice) : (refMark || fillPx)
          if (trimmed.gt(0)) {
            this.finalizeClosedPlan(
              act,
              trimmed,
              trimPx,
              'LATE_FILL_EXCESS_TRIMMED',
              Number(trimOrd.feeUsdt || 0),
              undefined,
              true,
            )
          }
          const remAfterTrim = Decimal.max(0, new Decimal(act.filledQty).minus(act.closedQty))
          const trimIncomplete = trimmed.lt(lateDelta)
          const postTrimRisk = remAfterTrim.gt(0)
            ? this.risk.exceedsMergedHardRisk({
                symbol: act.symbol,
                side: act.side,
                mergedOpenQty: remAfterTrim.toFixed(),
                mergedAvgEntryPrice: act.avgEntryPrice,
                pendingQty: pendQty.toFixed(),
                pendingEntryPrice: act.entryPrice ?? undefined,
                stopLossPrice: act.stopLossPrice,
                markPrice: refMark,
                otherSymbolExposureUsdt: otherExposureUsdt,
              })
            : { exceeded: false, reason: '' }

          // R6-06 & 08 (Aligned Decision A2): If trim did not fully fill (e.g. EXPIRED/0) OR remaining cost basis STILL breaches hard risk redlines,
          // immediately enter EMERGENCY_CLOSING to flatten all exposure and emit CRITICAL wakeup to AI!
          if (remAfterTrim.gt(0) && (trimIncomplete || postTrimRisk.exceeded)) {
            const escalationReason = trimIncomplete
              ? `超额削减未满额成交（已减 ${trimmed.toFixed()}/${lateDelta.toFixed()}，状态 ${trimOrd.status}）`
              : `削减后剩余仓位按最新合并均价 ${act.avgEntryPrice} 仍突破红线（${postTrimRisk.reason}）`
            critAlert = `[迟到成交超红线紧急全平] ${act.symbol} 原超时计划 (${oldPlanId}) 迟到成交导致${escalationReason}，已立即转入紧急市价全平，请 AI 重新评估是否重开`
            act.lastError = critAlert
            act.status = 'EMERGENCY_CLOSING'
            this.savePlan(act)
            emergencyPlanSnap = { ...act }
            needEmergency = true
          } else {
            critAlert = `[迟到成交超限削减] ${act.symbol} 原超时计划 (${oldPlanId}) 迟到成交 ${lateDelta.toFixed()} 触发${riskCheck.reason}，已自动市价减除超额仓位 ${trimmed.toFixed()} 并同步保护单`
            act.lastError = critAlert
            if (remAfterTrim.gt(0)) {
              act.status = 'PROTECTING'
              this.savePlan(act)
              needProtect = true
            } else {
              this.savePlan(act)
              emergencyPlanSnap = { ...act }
            }
          }
        } catch (trimErr) {
          this.handleMcpExtraVerification(trimErr, act.env, act.accountKey, act.sessionId, act.symbol, act.planId)
          critAlert = `[迟到成交超限紧急平仓] ${act.symbol} 迟到成交超限且削减失败 (${sanitizeMessage(String(trimErr))})，已立即转入紧急市价全平`
          act.lastError = critAlert
          act.status = 'EMERGENCY_CLOSING'
          this.savePlan(act)
          emergencyPlanSnap = { ...act }
          needEmergency = true
        }
      }
    })

    if (needEmergency) {
      if (emergencyPlanSnap && critAlert) {
        this.emitCriticalNotice(emergencyPlanSnap, critAlert, 'PLAN_RISK_REDLINE_EMERGENCY_FLATTEN')
      }
      await this.retryEmergencyClose(activePlanId, port, false)
    } else if (needProtect) {
      await this.ensureProtection(activePlanId, port, critAlert ? { criticalAlert: critAlert } : undefined)
    } else if (emergencyPlanSnap && critAlert) {
      this.emitCriticalNotice(emergencyPlanSnap, critAlert, 'PLAN_LATE_FILL_TRIMMED_FLAT')
    }
    return absorbed
  }

  /**
   * R6-03 (Aligned Decision A1): Handle an opposite-direction late fill in one-way mode (`hedgeMode = false`).
   * - If `lateDelta < activeOpen`: downsize the active plan by `lateDelta` and resize its protection order.
   * - If `lateDelta == activeOpen`: cleanly cancel active plan's protection/working orders and close it flat.
   * - If `lateDelta > activeOpen`: close & clean up the netted active plan, then REVIVE `oldPlanId` to take over
   *   the `reversalQty = lateDelta - activeOpen` net reversal exposure with its original `stopLossPrice` + CRITICAL wakeup!
   */
  private async handleOppositeSideLateFill(
    activePlanId: string,
    oldPlanId: string,
    lateDelta: Decimal,
    lateAvgPrice: number,
    lateFeeAdd: number,
    port: UmExecutionPort,
  ): Promise<void> {
    let reversalQty = new Decimal(0)
    let nettedQty = new Decimal(0)
    let activeResizeOnly = false
    let activeCleanupRetry = false
    let activeNoticeSnap: TradePlanRecord | null = null
    let activeNoticeMsg = ''
    const handoffPendingCancels: PendingCancelOrderRef[] = []

    await this.withPlanLock(activePlanId, async () => {
      const act = this.getPlan(activePlanId)
      if (!act || TERMINAL_PLAN_STATES.has(act.status)) {
        reversalQty = lateDelta
        nettedQty = new Decimal(0)
        return
      }

      const actOpen = Decimal.max(0, new Decimal(act.filledQty).minus(act.closedQty))
      const fillPx = lateAvgPrice > 0 ? lateAvgPrice : (act.avgEntryPrice || Number(act.marketSnapshot?.markPrice || 0))

      if (lateDelta.lt(actOpen)) {
        nettedQty = lateDelta
        reversalQty = new Decimal(0)
        this.finalizeClosedPlan(act, lateDelta, fillPx, 'OPPOSITE_LATE_FILL_NETTED', 0, undefined, true)
        const rem = Decimal.max(0, new Decimal(act.filledQty).minus(act.closedQty))
        activeNoticeMsg = `[迟到反向成交冲销] ${act.symbol} 原反向超时计划 (${oldPlanId}) 迟到成交 ${lateDelta.toFixed()} @ ${fillPx}，已冲销当前 ${act.side} 仓位至 ${rem.toFixed()} 并同步缩减保护单`
        act.lastError = activeNoticeMsg
        act.status = 'PROTECTING'
        this.savePlan(act)
        activeResizeOnly = true
        return
      }

      // Active plan's open position is 100% flattened (and possibly reversed if lateDelta > actOpen)!
      nettedQty = actOpen
      reversalQty = Decimal.max(0, lateDelta.minus(actOpen))

      if (new Decimal(act.filledQty).lt(act.targetQty)) {
        const entryRes = await this.cancelOrderVerified(
          port,
          {
            symbol: act.symbol,
            clientOrderId: act.entryClientId,
            orderId: act.entryOrderId || undefined,
            isAlgo: false,
          },
          act,
        )
        if (!entryRes.ok) {
          this.enqueuePendingCancel(act, {
            clientOrderId: act.entryClientId,
            orderId: act.entryOrderId || undefined,
            isAlgo: false,
          })
        } else {
          act.targetQty = act.filledQty
        }
      }
      if (act.closeClientId) {
        const closeRes = await this.cancelOrderVerified(
          port,
          {
            symbol: act.symbol,
            clientOrderId: act.closeClientId,
            orderId: act.closeOrderId || undefined,
            isAlgo: false,
          },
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

      if (reversalQty.gt(0)) {
        // Hand off any still-pending orphan cancel refs to the reviving oldPlan so `act` closes immediately without blocking revival!
        handoffPendingCancels.push(...act.pendingCancelOrders)
        act.pendingCancelOrders = []
        if (actOpen.gt(0)) {
          this.finalizeClosedPlan(
            act,
            actOpen,
            fillPx,
            `OPPOSITE_LATE_FILL_REVERSED_BY_${oldPlanId}`,
            0,
            undefined,
            false,
          )
        } else {
          const now = Date.now()
          act.status = 'CANCELED'
          act.closeReason = `OPPOSITE_LATE_FILL_SUPERSEDED_BY_${oldPlanId}`
          act.closedDay = utc8DayKey(now)
          act.closedAt = now
          this.savePlan(act)
          this.mirror.appendJsonl('trades.jsonl', act)
        }
      } else {
        const hasPendingOrphans = act.pendingCancelOrders.length > 0
        if (actOpen.gt(0)) {
          this.finalizeClosedPlan(act, actOpen, fillPx, 'OPPOSITE_LATE_FILL_FLATTENED', 0, undefined, hasPendingOrphans)
        }
        if (hasPendingOrphans) {
          act.status = 'EMERGENCY_CLOSING'
          act.closeReason = 'OPPOSITE_LATE_FILL_FLATTENED'
          act.lastError = '反向迟到成交已轧平仓位，但存在未确认撤净的旧保护单，等待重试'
          this.savePlan(act)
          activeCleanupRetry = true
        } else if (actOpen.lte(0)) {
          const now = Date.now()
          act.status = 'CANCELED'
          act.closeReason = 'OPPOSITE_LATE_FILL_FLATTENED'
          act.closedDay = utc8DayKey(now)
          act.closedAt = now
          this.savePlan(act)
          this.mirror.appendJsonl('trades.jsonl', act)
        }
        activeNoticeMsg = `[迟到反向成交轧平] ${act.symbol} 原反向超时计划 (${oldPlanId}) 迟到成交 ${lateDelta.toFixed()} @ ${fillPx}，已将当前仓位恰好对冲平清`
        activeNoticeSnap = { ...act }
      }
    })

    if (activeResizeOnly) {
      await this.ensureProtection(activePlanId, port, { criticalAlert: activeNoticeMsg })
      return
    }
    if (reversalQty.lte(0)) {
      if (activeNoticeSnap && activeNoticeMsg) {
        this.emitCriticalNotice(activeNoticeSnap, activeNoticeMsg, 'PLAN_OPPOSITE_LATE_FILL_FLATTENED')
      }
      if (activeCleanupRetry) {
        await this.retryEmergencyClose(activePlanId, port, false)
      }
      return
    }

    // Aligned Decision A1: `reversalQty > 0`! Revive `oldPlanId` to take over the reversed net position with its original SL!
    const preOld = this.getPlan(oldPlanId)
    if (!preOld) return
    const { otherExposureUsdt, liveMarkPrice } = await this.computeOtherSymbolExposureUsdt(
      port,
      preOld.accountKey,
      preOld.symbol,
      preOld.side,
      lateAvgPrice || preOld.avgEntryPrice,
    )

    let reviveProtect = false
    let reviveEmergency = false
    let reviveCrit = ''
    let reviveEmergencySnap: TradePlanRecord | null = null

    await this.withPlanLock(oldPlanId, async () => {
      const oldP = this.getPlan(oldPlanId)
      if (!oldP) return
      const fillPx = lateAvgPrice > 0 ? lateAvgPrice : (oldP.avgEntryPrice || liveMarkPrice)
      // Record the `nettedQty` consumed against the opposite position in `closedQty` so `filledQty - closedQty === reversalQty`!
      oldP.closedQty = new Decimal(oldP.closedQty || '0').plus(nettedQty).toFixed()
      oldP.targetQty = Decimal.max(new Decimal(oldP.targetQty || '0'), new Decimal(oldP.filledQty)).toFixed()
      if (fillPx > 0) {
        oldP.avgEntryPrice = fillPx
        oldP.entryBaseAvgPrice = fillPx
      }
      oldP.entryBaseOpenQty = reversalQty.toFixed()
      if (lateFeeAdd > 0) {
        oldP.feeUsdt = Number((oldP.feeUsdt + lateFeeAdd).toFixed(6))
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

      const refMark = liveMarkPrice > 0 ? liveMarkPrice : fillPx
      const revRisk = this.risk.exceedsMergedHardRisk({
        symbol: oldP.symbol,
        side: oldP.side,
        mergedOpenQty: reversalQty.toFixed(),
        mergedAvgEntryPrice: oldP.avgEntryPrice,
        stopLossPrice: oldP.stopLossPrice,
        markPrice: refMark,
        otherSymbolExposureUsdt: otherExposureUsdt,
      })

      if (!revRisk.exceeded) {
        reviveCrit = `[迟到反向成交翻仓接管] ${oldP.symbol} 原超时计划 (${oldP.planId}) 迟到成交 ${lateDelta.toFixed()} @ ${fillPx}，已轧平反向仓位并复活接管净余仓 ${reversalQty.toFixed()} ${oldP.side}，立即挂设原止损 ${oldP.stopLossPrice}，请 AI 评估去留`
        oldP.status = 'PROTECTING'
        oldP.lastError = reviveCrit
        this.savePlan(oldP)
        reviveProtect = true
      } else {
        reviveCrit = `[迟到翻仓超红线紧急全平] ${oldP.symbol} 原超时计划 (${oldP.planId}) 迟到成交反手余仓 ${reversalQty.toFixed()} 触发${revRisk.reason}，已立即转入紧急市价全平，请 AI 重新评估`
        oldP.status = 'EMERGENCY_CLOSING'
        oldP.lastError = reviveCrit
        this.savePlan(oldP)
        reviveEmergencySnap = { ...oldP }
        reviveEmergency = true
      }
    })

    if (reviveEmergency) {
      if (reviveEmergencySnap && reviveCrit) {
        this.emitCriticalNotice(reviveEmergencySnap, reviveCrit, 'PLAN_REVERSAL_REDLINE_EMERGENCY_FLATTEN')
      }
      await this.retryEmergencyClose(oldPlanId, port, false)
    } else if (reviveProtect) {
      await this.ensureProtection(oldPlanId, port, { criticalAlert: reviveCrit })
    }
  }

  private async applyEntryAckOrEvent(
    planId: string,
    order: UmOrder,
    port: UmExecutionPort,
    opts?: {
      allowReviveFromTerminal?: boolean
      criticalAlert?: string
      liveFeeInc?: number
      paperCumOrderFee?: number
    },
  ): Promise<boolean> {
    let shouldProtect = false
    let fillIncreased = false
    let criticalReviveAlert: string | undefined = opts?.criticalAlert
    let mergeIntoTarget: {
      targetPlanId: string
      sameSide: boolean
      lateDelta: Decimal
      lateAvgPx: number
      feeAdd: number
    } | null = null

    await this.withPlanLock(planId, async () => {
      const p = this.getPlan(planId)
      if (!p) return

      // R5-02: Ignore stale queryOrder/ack from a previous entry generation after addPlan rotated entryClientId!
      if (order.clientOrderId && p.entryClientId && order.clientOrderId !== p.entryClientId) {
        return
      }

      // Compute atomic fee increment for this entry order generation (idempotent across WS + HTTP ack + revival!)
      let feeAdd = 0
      if (opts?.liveFeeInc && opts.liveFeeInc > 0) {
        feeAdd = opts.liveFeeInc
      } else {
        const cumFee = Math.max(Number(opts?.paperCumOrderFee || 0), Number(order.feeUsdt || 0))
        if (cumFee > p.entryOrderFeeUsdt) {
          feeAdd = Number((cumFee - p.entryOrderFeeUsdt).toFixed(6))
        }
      }

      const { delta: sliceDelta, sliceAvgPx, orderExec, orderCumAvg, nextTotalFilled } = this.computeEntryOrderSlice(
        p,
        order.executedQty,
        order.avgPrice,
      )
      const prevQty = Decimal.max(0, new Decimal(p.filledQty || '0'))

      if (TERMINAL_PLAN_STATES.has(p.status)) {
        if (
          opts?.allowReviveFromTerminal &&
          (p.status === 'REJECTED' || p.status === 'CANCELED' || p.status === 'CLOSED') &&
          nextTotalFilled.gt(prevQty)
        ) {
          const lateDelta = sliceDelta
          const lateAvgPx = sliceAvgPx > 0 ? sliceAvgPx : p.entryPrice || p.avgEntryPrice || 0
          if (feeAdd > 0) {
            p.entryOrderFeeUsdt = Number((p.entryOrderFeeUsdt + feeAdd).toFixed(6))
          }

          // R5-16 & R6-03: Check if another unfinished active plan ALREADY exists for this symbol!
          const activeSameSym = this.listPlans({
            env: p.env,
            accountKey: p.accountKey,
            symbol: p.symbol,
            activeOnly: true,
          })
          const conflictingActive = activeSameSym.find(
            (ap) => ap.planId !== p.planId && (!p.hedgeMode || ap.side === p.side),
          )
          if (conflictingActive) {
            p.filledQty = nextTotalFilled.toFixed()
            p.entryOrderExecQty = orderExec.toFixed()
            if (orderCumAvg > 0) p.entryOrderAvgPrice = orderCumAvg
            p.closeReason = `LATE_FILL_MERGED_TO_${conflictingActive.planId}`
            p.lastError = `迟到成交 ${lateDelta.toFixed()} 已自动交由当前活跃计划 ${conflictingActive.planId} 归并/对冲处理`
            this.savePlan(p)
            mergeIntoTarget = {
              targetPlanId: conflictingActive.planId,
              sameSide: conflictingActive.side === p.side,
              lateDelta,
              lateAvgPx,
              feeAdd,
            }
            return
          }

          const prevTerm = p.status
          p.status = 'PROTECTING'
          p.closedAt = null
          p.closedDay = ''
          p.closeReason = ''
          p.reconcileMisses = 0
          if (feeAdd > 0) {
            p.feeUsdt = Number((p.feeUsdt + feeAdd).toFixed(6))
          }
          if (prevTerm === 'CLOSED') {
            p.entryBaseOpenQty = '0'
          }
          p.targetQty = Decimal.max(new Decimal(p.targetQty || '0'), nextTotalFilled).toFixed()
          criticalReviveAlert = `[迟到成交保护复活] ${p.symbol} 原已结束计划 (${prevTerm}) 收到交易所真实成交 ${lateDelta.toFixed()}（累计 ${nextTotalFilled.toFixed()}），已自动复活计划并立即挂设止损 ${p.stopLossPrice}`
          p.lastError = criticalReviveAlert
        } else {
          if (feeAdd > 0) {
            p.entryOrderFeeUsdt = Number((p.entryOrderFeeUsdt + feeAdd).toFixed(6))
            p.feeUsdt = Number((p.feeUsdt + feeAdd).toFixed(6))
            this.savePlan(p)
            if (p.status === 'CLOSED') this.mirror.syncClosedTradeRow(p)
          }
          return
        }
      } else if (feeAdd > 0) {
        p.entryOrderFeeUsdt = Number((p.entryOrderFeeUsdt + feeAdd).toFixed(6))
        p.feeUsdt = Number((p.feeUsdt + feeAdd).toFixed(6))
      }

      if (order.orderId) p.entryOrderId = order.orderId
      p.reconcileMisses = 0
      if (this.syncEntryOrderProgress(p, order.executedQty, order.avgPrice)) {
        fillIncreased = true
      }
      if (new Decimal(p.filledQty).gt(0) && p.status !== 'EMERGENCY_CLOSING' && p.status !== 'CLOSED') {
        if (['CANCELED', 'EXPIRED'].includes(order.status) && new Decimal(p.filledQty).lt(p.targetQty)) {
          p.targetQty = p.filledQty
        }
        const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        const slNeedsSync = !p.slOrderId || !new Decimal(p.slCoveredQty).eq(openExposure)
        const tpNeedsSync = p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty).eq(openExposure))
        if (p.status !== 'PROTECTED' || slNeedsSync || tpNeedsSync) {
          p.status = 'PROTECTING'
          shouldProtect = true
        }
      } else if (new Decimal(p.filledQty).lte(0) && ['CANCELED', 'EXPIRED', 'REJECTED'].includes(order.status)) {
        p.status = 'CANCELED'
        p.closeReason = 'ENTRY_' + order.status
        p.closedDay = utc8DayKey()
        p.closedAt = Date.now()
        this.mirror.appendJsonl('trades.jsonl', p)
      } else if (p.status === 'REGISTERED' || p.status === 'RECONCILING') {
        p.status = 'ENTRY_WORKING'
      }
      this.savePlan(p)
    })

    if (mergeIntoTarget) {
      const m: {
        targetPlanId: string
        sameSide: boolean
        lateDelta: Decimal
        lateAvgPx: number
        feeAdd: number
      } = mergeIntoTarget
      if (m.sameSide) {
        const ok = await this.absorbLateFillIntoActivePlan(
          m.targetPlanId,
          planId,
          m.lateDelta,
          m.lateAvgPx,
          m.feeAdd,
          port,
        )
        if (!ok) {
          // Target plan closed concurrently right during handoff -> revive original plan so exposure never goes unprotected!
          await this.withPlanLock(planId, async () => {
            const p = this.getPlan(planId)
            if (p && TERMINAL_PLAN_STATES.has(p.status)) {
              p.status = 'PROTECTING'
              p.closedAt = null
              p.closedDay = ''
              p.closeReason = ''
              if (m.feeAdd > 0) p.feeUsdt = Number((p.feeUsdt + m.feeAdd).toFixed(6))
              this.savePlan(p)
            }
          })
          await this.ensureProtection(planId, port, {
            criticalAlert: `[迟到成交保护复活] 原计划 (${planId}) 收到迟到成交 ${m.lateDelta.toFixed()}，已立即补挂止损`,
          })
        }
      } else {
        await this.handleOppositeSideLateFill(
          m.targetPlanId,
          planId,
          m.lateDelta,
          m.lateAvgPx,
          m.feeAdd,
          port,
        )
      }
      return true
    }

    if (shouldProtect) {
      await this.ensureProtection(planId, port, criticalReviveAlert ? { criticalAlert: criticalReviveAlert } : undefined)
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

  private async ensureProtection(planId: string, port: UmExecutionPort, opts?: { criticalAlert?: string }) {
    let triggerEmergency = false
    await this.withPlanLock(planId, async () => {
      const p = this.getPlan(planId)
      if (!p || TERMINAL_PLAN_STATES.has(p.status) || p.status === 'EMERGENCY_CLOSING') return
      const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
      if (openExposure.lte(0)) return

      const needsSl = !p.slOrderId || !new Decimal(p.slCoveredQty).eq(openExposure)
      const needsTp = p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty).eq(openExposure))

      if (p.pendingCancelOrders.length > 0) {
        await this.drainPendingCancels(p, port)
      }

      if (!needsSl && !needsTp) {
        if (p.status === 'PROTECTING') {
          p.status = 'PROTECTED'
        }
        this.savePlan(p)
        // R6-07: Never skip a pending CRITICAL alert when protection quantities happen to match openExposure already!
        if (opts?.criticalAlert) {
          this.emitCriticalNotice(p, opts.criticalAlert)
        }
        return
      }

      const exitSide: 'BUY' | 'SELL' = p.side === 'LONG' ? 'SELL' : 'BUY'
      const posSide = p.hedgeMode ? p.side : 'BOTH'

      try {
        if (needsSl) {
          const oldSlClientId = p.slClientId
          const oldSlOrderId = p.slOrderId
          const newSlClientId = makeClientId('dshSL')
          const slOrder = await port.placeProtectionOrder({
            symbol: p.symbol,
            side: exitSide,
            positionSide: posSide,
            hedgeMode: p.hedgeMode,
            type: 'STOP_MARKET',
            triggerPrice: String(p.stopLossPrice),
            quantity: openExposure.toFixed(),
            clientAlgoId: newSlClientId,
          })
          // P0-9: Strictly verify valid orderId and active status before replacing old SL!
          this.assertValidProtectionAck(slOrder, '止损单')
          p.slClientId = slOrder.clientOrderId || newSlClientId
          p.slOrderId = slOrder.orderId
          p.slCoveredQty = openExposure.toFixed()
          p.lastProtectedAt = Date.now()
          this.savePlan(p)

          if (oldSlClientId && oldSlClientId !== p.slClientId) {
            await this.cancelAndTrackProtection(p, port, {
              clientOrderId: oldSlClientId,
              orderId: oldSlOrderId,
              isAlgo: true,
            })
            this.savePlan(p)
          }
        }

        if (needsTp && p.takeProfitPrice != null) {
          const oldTpClient = p.tpClientId
          const oldTpId = p.tpOrderId
          const newTpClient = makeClientId('dshTP')
          try {
            const tpOrder = await port.placeProtectionOrder({
              symbol: p.symbol,
              side: exitSide,
              positionSide: posSide,
              hedgeMode: p.hedgeMode,
              type: 'TAKE_PROFIT_MARKET',
              triggerPrice: String(p.takeProfitPrice),
              quantity: openExposure.toFixed(),
              clientAlgoId: newTpClient,
            })
            this.assertValidProtectionAck(tpOrder, '止盈单')
            p.tpClientId = tpOrder.clientOrderId || newTpClient
            p.tpOrderId = tpOrder.orderId
            p.tpCoveredQty = openExposure.toFixed()
            this.savePlan(p)
            if (oldTpClient && oldTpClient !== p.tpClientId) {
              await this.cancelAndTrackProtection(p, port, {
                clientOrderId: oldTpClient,
                orderId: oldTpId,
                isAlgo: true,
              })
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
        } else if (p.wakeOnFill) {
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
              avgEntryPrice: p.avgEntryPrice,
              stopLossPrice: p.stopLossPrice,
              takeProfitPrice: p.takeProfitPrice,
              slCoveredQty: p.slCoveredQty,
              tpCoveredQty: p.tpCoveredQty,
              strategyId: p.strategyId,
              strategyVersion: p.strategyVersion,
            },
          })
        }
      } catch (slErr) {
        // P0-8c: If placing protection hits MCP -32042 extra verification, immediately freeze autonomous new entries!
        this.handleMcpExtraVerification(slErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
        const errMsg = sanitizeMessage(String((slErr as Error).message || slErr))
        p.status = 'EMERGENCY_CLOSING'
        p.lastError = '止损单挂设失败，触发本地紧急市价平仓兜底 · ' + errMsg
        this.savePlan(p)
        this.onAlert?.(`[紧急风控] ${p.symbol} 止损单提交失败（${errMsg}），正在自动执行市价平仓保护！`)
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
        const entryRes = await this.cancelOrderVerified(
          port,
          {
            symbol: p.symbol,
            clientOrderId: p.entryClientId,
            orderId: p.entryOrderId || undefined,
            isAlgo: false,
          },
          p,
        )
        if (entryRes.order) {
          this.syncEntryOrderProgress(p, entryRes.order.executedQty, entryRes.order.avgPrice)
        }
        if (!entryRes.ok) {
          entryCancelPending = true
        } else if (new Decimal(p.filledQty).lt(p.targetQty)) {
          p.targetQty = p.filledQty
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
          const fallbackPx = Number(prevCloseRes.order.price) || p.stopLossPrice
          const { delta: inc, sliceExitPrice, nextPlanAvgExitPrice } = this.computeCloseOrderSlice(
            p,
            prevCloseRes.order.executedQty,
            prevCloseRes.order.avgPrice,
            fallbackPx,
          )
          if (inc.gt(0)) {
            p.closeFilledQty = new Decimal(p.closeFilledQty || '0').plus(inc).toFixed()
            this.finalizeClosedPlan(p, inc, sliceExitPrice, 'ACTIVE_CLOSE_FILLED', 0, undefined, true)
            p.avgExitPrice = nextPlanAvgExitPrice
          }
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
          this.finalizeClosedPlan(
            p,
            new Decimal(0),
            p.avgExitPrice > 0 ? p.avgExitPrice : p.stopLossPrice,
            p.closeReason || 'EMERGENCY_STOP_FALLBACK',
          )
        } else {
          const now = Date.now()
          p.status = 'CANCELED'
          p.closeReason = 'EMERGENCY_CANCELED_UNFILLED'
          p.closedDay = utc8DayKey(now)
          p.closedAt = now
          this.savePlan(p)
          this.mirror.appendJsonl('trades.jsonl', p)
        }
        return
      }

      const cleanupPending = entryCancelPending || closeCancelPending || orphanProtPending

      try {
        let qtyToClose = openExposure
        const snap = !isInitial ? await port.getAccountSnapshot(p.symbol, { includeDailyPnl: false }).catch(() => null) : null
        if (snap) {
          this.syncExcursionFromOrderOrSnap(p, null, snap)
          const pos = snap.positions.find((x) => x.symbol === p.symbol && x.side === p.side)
          const heldQty = pos ? new Decimal(pos.qty) : new Decimal(0)
          if (heldQty.lte(0)) {
            // R5-14: Use latest exposure-increase / protection timestamp (REGARDLESS of prior partial closes!)
            // AND require >= 2 consecutive empty snapshots before canceling remaining protection and settling flat!
            const lastAnchor = Math.max(p.createdAt, p.lastProtectedAt, p.lastExposureAddAt || 0)
            const withinGrace = Date.now() - lastAnchor < PROTECTION_SETTLE_GRACE_MS
            const seenEmpty = (this.emptySnapCounts.get(p.planId) ?? 0) + 1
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
            qtyToClose = Decimal.min(openExposure, heldQty)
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
        const { delta: actualClosed, sliceExitPrice, nextPlanAvgExitPrice } = this.computeCloseOrderSlice(
          p,
          emgOrder.executedQty,
          emgOrder.avgPrice,
          p.stopLossPrice,
        )
        const emgFee = Number(emgOrder.feeUsdt || 0)
        p.closeFilledQty = actualClosed.toFixed()
        p.closeFeeUsdt = emgFee

        const remainingPreview = Decimal.max(0, openExposure.minus(actualClosed))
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

        if (actualClosed.gt(0)) {
          this.finalizeClosedPlan(
            p,
            actualClosed,
            sliceExitPrice,
            'EMERGENCY_STOP_FALLBACK',
            emgFee,
            undefined,
            postCloseCleanupPending,
          )
          p.avgExitPrice = nextPlanAvgExitPrice
          this.savePlan(p)
        } else if (INVALID_PROTECTION_STATES.has(String(emgOrder.status || '').toUpperCase())) {
          p.closeClientId = ''
          p.closeOrderId = ''
        }

        const remainingAfter = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (remainingAfter.lte(0) && !postCloseCleanupPending) {
          this.emptySnapCounts.delete(p.planId)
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
    const prevClosed = new Decimal(p.closedQty || '0')
    const nextClosed = prevClosed.plus(closedDelta)
    if (exitPrice > 0 && closedDelta.gt(0)) {
      const totalVal = prevClosed.mul(p.avgExitPrice || 0).plus(closedDelta.mul(exitPrice))
      p.avgExitPrice = nextClosed.gt(0) ? Number(totalVal.div(nextClosed).toFixed(6)) : exitPrice
    }
    p.closedQty = nextClosed.toFixed()
    if (explicitPnl != null && Number.isFinite(explicitPnl)) {
      p.realizedPnl = Number((p.realizedPnl + explicitPnl).toFixed(6))
    } else if (p.avgEntryPrice > 0 && exitPrice > 0 && closedDelta.gt(0)) {
      const diff = p.side === 'LONG' ? new Decimal(exitPrice).minus(p.avgEntryPrice) : new Decimal(p.avgEntryPrice).minus(exitPrice)
      const segPnl = Number(diff.mul(closedDelta).toFixed(6))
      p.realizedPnl = Number((p.realizedPnl + segPnl).toFixed(6))
      p.mfeUsdt = Math.max(p.mfeUsdt, segPnl)
      p.maeUsdt = Math.min(p.maeUsdt, segPnl)
    }
    p.feeUsdt = Number((p.feeUsdt + feeAdd).toFixed(6))
    if (!deferTerminalClose && nextClosed.gte(p.filledQty) && new Decimal(p.filledQty).gt(0)) {
      const now = Date.now()
      p.status = 'CLOSED'
      p.closeReason = reason
      p.closedDay = utc8DayKey(now)
      p.closedAt = now
      this.savePlan(p)
      this.mirror.appendJsonl('trades.jsonl', p)
    } else {
      this.savePlan(p)
    }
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

    if (!row?.plan_id) return
    const planId = row.plan_id
    let port: UmExecutionPort
    try {
      port = this.resolvePort(ev.env)
    } catch {
      return
    }

    const p0 = this.getPlan(planId)
    if (!p0) return

    const isEntry =
      (cid !== '' && cid === p0.entryClientId) || (oid !== '' && p0.entryOrderId !== '' && oid === p0.entryOrderId)
    const isCloseOrder =
      (cid !== '' && p0.closeClientId !== '' && cid === p0.closeClientId) ||
      (oid !== '' && p0.closeOrderId !== '' && oid === p0.closeOrderId)

    // Unified close-order event handling inside planLock:
    // - Handles WS fee events arriving BEFORE placeReduceOrder HTTP resolves (queued on planLock while closePlan pre-persisted closeClientId)
    // - Accumulates multi-fill close commissions on Live without dropping the 2nd+ trade's fee, and syncs trades.jsonl in place!
    // - Uses computeCloseOrderSlice so multi-price partial fills compute exact weighted avgExitPrice (no double-weighting o.ap)!
    if (isCloseOrder) {
      let needResizeProtection = false
      let needEmergencyCleanup = false
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p) return
        const stillMatchesCurrentClose =
          (cid !== '' && p.closeClientId !== '' && cid === p.closeClientId) ||
          (oid !== '' && p.closeOrderId !== '' && oid === p.closeOrderId)
        if (!stillMatchesCurrentClose) return
        if (oid && !p.closeOrderId) p.closeOrderId = oid

        if (TERMINAL_PLAN_STATES.has(p.status)) {
          if (p.status === 'CLOSED' && Number(ev.feeUsdt) > 0) {
            const evFee = Number(ev.feeUsdt)
            const feeInc =
              ev.env === 'paper' ? Math.max(0, evFee - p.closeFeeUsdt) : this.claimLiveEventFee(planId, ev)
            if (feeInc > 0) {
              p.closeFeeUsdt = Number((p.closeFeeUsdt + feeInc).toFixed(6))
              p.feeUsdt = Number((p.feeUsdt + feeInc).toFixed(6))
              this.savePlan(p)
              this.mirror.syncClosedTradeRow(p)
            }
          }
          return
        }

        const stUpper = String(ev.status || '').toUpperCase()
        const isTerminalInvalid = INVALID_PROTECTION_STATES.has(stUpper)
        const hasNewFill = new Decimal(ev.executedQty || '0').gt(p.closeFilledQty || '0')

        // R5-18: Even on CANCELED / EXPIRED events, ALWAYS settle any cumulative executedQty delta BEFORE clearing closeClientId!
        if (!hasNewFill && stUpper !== 'FILLED' && stUpper !== 'PARTIALLY_FILLED') {
          if (isTerminalInvalid) {
            p.closeClientId = ''
            p.closeOrderId = ''
            p.closeFilledQty = '0'
            p.closeFeeUsdt = 0
            this.savePlan(p)
          }
          return
        }

        this.syncExcursionFromOrderOrSnap(p, ev, null)
        const openExp = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        const fallbackPx = Number(ev.price) > 0 ? Number(ev.price) : p.avgEntryPrice
        const { delta, sliceExitPrice, nextPlanAvgExitPrice } = this.computeCloseOrderSlice(
          p,
          ev.executedQty,
          ev.avgPrice,
          fallbackPx,
        )

        const rawEvFee = Number(ev.feeUsdt || 0)
        const feeAdd =
          ev.env === 'paper' ? Math.max(0, rawEvFee - p.closeFeeUsdt) : this.claimLiveEventFee(planId, ev)

        if (delta.lte(0)) {
          if (feeAdd > 0) {
            p.closeFeeUsdt = Number((p.closeFeeUsdt + feeAdd).toFixed(6))
            p.feeUsdt = Number((p.feeUsdt + feeAdd).toFixed(6))
          }
          if (isTerminalInvalid) {
            p.closeClientId = ''
            p.closeOrderId = ''
            p.closeFilledQty = '0'
            p.closeFeeUsdt = 0
          }
          this.savePlan(p)
          return
        }

        p.closeFilledQty = new Decimal(p.closeFilledQty || '0').plus(delta).toFixed()
        p.closeFeeUsdt = Number((p.closeFeeUsdt + feeAdd).toFixed(6))

        const remPreview = Decimal.max(0, openExp.minus(delta))
        let orphanCleanupPending = false
        if (remPreview.lte(0)) {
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

        const explicitPnl = Number(ev.realizedPnl)
        this.finalizeClosedPlan(
          p,
          delta,
          sliceExitPrice,
          'ACTIVE_CLOSE_FILLED',
          feeAdd,
          explicitPnl !== 0 ? explicitPnl : undefined,
          orphanCleanupPending,
        )
        p.avgExitPrice = nextPlanAvgExitPrice

        if (isTerminalInvalid && !TERMINAL_PLAN_STATES.has(p.status)) {
          p.closeClientId = ''
          p.closeOrderId = ''
          p.closeFilledQty = '0'
          p.closeFeeUsdt = 0
        }

        if (p.status === 'CLOSED') {
          this.savePlan(p)
          this.mirror.syncClosedTradeRow(p)
        } else if (orphanCleanupPending) {
          p.status = 'EMERGENCY_CLOSING'
          p.closeReason = 'ACTIVE_CLOSE_FILLED'
          p.lastError = '持仓已平清但存在未确认撤净的旧保护条件单，正在自动重试清理'
          this.savePlan(p)
          needEmergencyCleanup = true
        } else {
          this.savePlan(p)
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
      else if (needResizeProtection) await this.ensureProtection(planId, port)
      return
    }

    if (TERMINAL_PLAN_STATES.has(p0.status)) {
      // R6-01: Unify WS event & HTTP ack terminal revival — include CLOSED alongside REJECTED/CANCELED
      // so a timed-out addPlan whose WS fill arrives AFTER the base position was closed never leaves naked exposure!
      const nextExec = new Decimal(p0.entryBaseFilledQty || '0').plus(new Decimal(ev.executedQty || '0'))
      const canReviveEntry =
        isEntry &&
        (p0.status === 'REJECTED' || p0.status === 'CANCELED' || p0.status === 'CLOSED') &&
        nextExec.gt(p0.filledQty || '0')
      const hasLateEntryFee = isEntry && Number(ev.feeUsdt) > 0
      if (!canReviveEntry && !hasLateEntryFee) return
    }

    if (isEntry) {
      const liveFeeInc = ev.env === 'live' && Number(ev.feeUsdt) > 0 ? this.claimLiveEventFee(planId, ev) : 0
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
        },
        port,
        { allowReviveFromTerminal: true, liveFeeInc, paperCumOrderFee },
      )
      return
    }

    const isSl =
      (cid !== '' && p0.slClientId !== '' && cid === p0.slClientId) ||
      (oid !== '' && p0.slOrderId !== '' && oid === p0.slOrderId)
    const isTp =
      (cid !== '' && p0.tpClientId !== '' && cid === p0.tpClientId) ||
      (oid !== '' && p0.tpOrderId !== '' && oid === p0.tpOrderId)

    // P0-6: Binance Algo conditional orders emit FINISHED as terminal status (which can mean filled OR child canceled/partial)!
    // Reconcile immediately against real exchange position so remaining exposure immediately gets a fresh STOP_MARKET!
    if ((isSl || isTp) && ev.status === 'FINISHED') {
      await this.reconcileSinglePlan(planId, port)
      return
    }

    if ((isSl || isTp) && ev.status === 'FILLED') {
      let needResizeRemaining = false
      let needEmergencyCleanup = false
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p || TERMINAL_PLAN_STATES.has(p.status)) return
        this.syncExcursionFromOrderOrSnap(p, ev, null)

        // P0-2: Verify cancellation of any remaining unfilled entry order (do NOT silently swallow failure!)
        let entryCancelFailed = false
        if (new Decimal(p.filledQty).lt(p.targetQty)) {
          const entryRes = await this.cancelOrderVerified(
            port,
            {
              symbol: p.symbol,
              clientOrderId: p.entryClientId,
              orderId: p.entryOrderId || undefined,
              isAlgo: false,
            },
            p,
          )
          if (entryRes.order) {
            this.syncEntryOrderProgress(p, entryRes.order.executedQty, entryRes.order.avgPrice)
          }
          if (!entryRes.ok) {
            entryCancelFailed = true
          } else {
            p.targetQty = p.filledQty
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
          if (closeRes.order) {
            const fallbackPx = Number(closeRes.order.price) || p.avgEntryPrice
            const { delta: inc, sliceExitPrice, nextPlanAvgExitPrice } = this.computeCloseOrderSlice(
              p,
              closeRes.order.executedQty,
              closeRes.order.avgPrice,
              fallbackPx,
            )
            if (inc.gt(0)) {
              p.closeFilledQty = new Decimal(p.closeFilledQty || '0').plus(inc).toFixed()
              this.finalizeClosedPlan(p, inc, sliceExitPrice, 'ACTIVE_CLOSE_FILLED', 0, undefined, true)
              p.avgExitPrice = nextPlanAvgExitPrice
            }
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

        const openExp = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        const execQty = Decimal.min(
          openExp,
          new Decimal(ev.executedQty && Number(ev.executedQty) > 0 ? ev.executedQty : openExp),
        )
        const remPreview = Decimal.max(0, openExp.minus(execQty))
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
        const fillPx =
          Number(ev.avgPrice) > 0
            ? Number(ev.avgPrice)
            : Number(ev.stopPrice) > 0
              ? Number(ev.stopPrice)
              : isSl
                ? p.stopLossPrice
                : p.takeProfitPrice || p.avgEntryPrice
        const explicitPnl = Number(ev.realizedPnl)
        const protFee = ev.env === 'live' ? this.claimLiveEventFee(planId, ev) : Number(ev.feeUsdt || 0)
        this.finalizeClosedPlan(
          p,
          execQty,
          fillPx,
          isSl ? 'STOP_LOSS_FILLED' : 'TAKE_PROFIT_FILLED',
          protFee,
          explicitPnl !== 0 ? explicitPnl : undefined,
          anyCleanupFailed,
        )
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
          this.onWakeNotice?.({
            env: p.env,
            accountKey: p.accountKey,
            sessionId: p.sessionId,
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
      else if (needResizeRemaining) await this.ensureProtection(planId, port)
      return
    }

    // P0-9 & P0-6: Active SL or TP externally CANCELED / EXPIRED / REJECTED -> immediately reconcile, re-attach & emit CRITICAL alert!
    if ((isSl || isTp) && INVALID_PROTECTION_STATES.has(ev.status)) {
      let invalidatedLabel = ''
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p || TERMINAL_PLAN_STATES.has(p.status) || p.status === 'EMERGENCY_CLOSING') return
        const openExp = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (openExp.lte(0)) return
        const matchesCurrentSl =
          (cid !== '' && cid === p.slClientId) || (oid !== '' && oid === p.slOrderId)
        const matchesCurrentTp =
          (cid !== '' && cid === p.tpClientId) || (oid !== '' && oid === p.tpOrderId)
        if (!matchesCurrentSl && !matchesCurrentTp) return

        if (matchesCurrentSl) {
          p.slOrderId = ''
          p.slCoveredQty = '0'
          invalidatedLabel = '止损单'
        }
        if (matchesCurrentTp) {
          p.tpOrderId = ''
          p.tpCoveredQty = '0'
          if (!invalidatedLabel) invalidatedLabel = '止盈单'
        }
        p.status = 'PROTECTING'
        p.lastError = `${invalidatedLabel}出现 ${ev.status}，正在自动核查持仓并补挂保护单`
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

        // P0-8b: Fetch WHOLE-account snapshot (no symbol filter!) so floating losses on other symbols are included in dailyNetPnlUsdt!
        const [quote, snap] = await Promise.all([port.getMarketQuote(p.symbol), port.getAccountSnapshot()])
        this.syncExcursionFromOrderOrSnap(p, null, snap)
        const newSl = input.stopLossPrice != null ? Number(roundToStep(Number(input.stopLossPrice), quote.tickSize, 'nearest')) : undefined
        const newTp = input.takeProfitPrice != null ? Number(roundToStep(Number(input.takeProfitPrice), quote.tickSize, 'nearest')) : undefined
        check(newSl != null || newTp != null, '请至少提供新的 stopLossPrice 或 takeProfitPrice')

        const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        const pendingAddQty = Decimal.max(0, new Decimal(p.targetQty).minus(p.filledQty))
        const totalRiskQty = openExposure.plus(pendingAddQty)
        const entryRef = p.avgEntryPrice > 0 ? p.avgEntryPrice : (p.entryPrice || quote.markPrice)
        const pendingRef = p.entryPrice && p.entryPrice > 0 ? p.entryPrice : quote.markPrice

        this.risk.validateModifyProtection({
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

        const exitSide: 'BUY' | 'SELL' = p.side === 'LONG' ? 'SELL' : 'BUY'
        const posSide = p.hedgeMode ? p.side : 'BOTH'

        if (newSl != null) {
          if (openExposure.gt(0)) {
            const oldSlCid = p.slClientId
            const oldSlId = p.slOrderId
            const nextSlCid = makeClientId('dshSL')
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
              throw slErr
            }
            this.assertValidProtectionAck(slOrder, '新止损单')
            p.slClientId = slOrder.clientOrderId || nextSlCid
            p.slOrderId = slOrder.orderId
            p.slCoveredQty = openExposure.toFixed()
            p.stopLossPrice = newSl
            p.lastProtectedAt = Date.now()
            // P0-9: Persist new SL immediately BEFORE canceling old SL or attempting TP update!
            this.savePlan(p)
            if (oldSlCid && oldSlCid !== p.slClientId) {
              await this.cancelAndTrackProtection(p, port, {
                clientOrderId: oldSlCid,
                orderId: oldSlId,
                isAlgo: true,
              })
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
              throw tpErr
            }
            this.assertValidProtectionAck(tpOrder, '新止盈单')
            p.tpClientId = tpOrder.clientOrderId || nextTpCid
            p.tpOrderId = tpOrder.orderId
            p.tpCoveredQty = openExposure.toFixed()
            p.takeProfitPrice = newTp
            this.savePlan(p)
            if (oldTpCid && oldTpCid !== p.tpClientId) {
              await this.cancelAndTrackProtection(p, port, {
                clientOrderId: oldTpCid,
                orderId: oldTpId,
                isAlgo: true,
              })
              this.savePlan(p)
            }
          } else {
            p.takeProfitPrice = newTp
            this.savePlan(p)
          }
        }

        return this.getPlan(planId)!
      })
    })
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

        // P0-2 & P0-3: Always inspect cancelOrder's latest executedQty (or queryOrder on any cancel error!)
        // and immediately persist + mark needProtect BEFORE propagating any cancel error!
        let latestOrder: UmOrder | null = null
        let deferredCancelErr: unknown = null
        let queryConfirmedMissing = false
        try {
          latestOrder = await port.cancelOrder({
            symbol: p.symbol,
            clientOrderId: p.entryClientId,
            orderId: p.entryOrderId || undefined,
            isAlgo: false,
          })
        } catch (cancelErr) {
          this.handleMcpExtraVerification(cancelErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
          try {
            latestOrder = await port.queryOrder({
              symbol: p.symbol,
              clientOrderId: p.entryClientId,
              orderId: p.entryOrderId || undefined,
              isAlgo: false,
            })
            if (!latestOrder) queryConfirmedMissing = true
          } catch (qErr) {
            this.handleMcpExtraVerification(qErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
          }
          if (!latestOrder) {
            // R5-06: Only declare order gone when cancelErr is unknown-order (-2011/-2013) AND queryOrder succeeded returning null!
            if (queryConfirmedMissing && isUnknownOrderError(cancelErr)) {
              if (new Decimal(p.filledQty).lte(0)) {
                const now = Date.now()
                p.status = 'CANCELED'
                p.closeReason = reason
                p.closedDay = utc8DayKey(now)
                p.closedAt = now
                this.savePlan(p)
                this.mirror.appendJsonl('trades.jsonl', p)
                return
              }
            } else {
              deferredCancelErr = cancelErr
            }
          }
        }

        if (latestOrder) {
          if (latestOrder.orderId) p.entryOrderId = latestOrder.orderId
          if (this.syncEntryOrderProgress(p, latestOrder.executedQty, latestOrder.avgPrice)) {
            if (Number(latestOrder.feeUsdt) > 0 && Number(latestOrder.feeUsdt) > p.entryOrderFeeUsdt) {
              const inc = Number(latestOrder.feeUsdt) - p.entryOrderFeeUsdt
              p.entryOrderFeeUsdt = Number(Number(latestOrder.feeUsdt).toFixed(6))
              p.feeUsdt = Number((p.feeUsdt + inc).toFixed(6))
            }
            const curOpen = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
            if (curOpen.gt(0) && (!p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(curOpen))) {
              p.status = 'PROTECTING'
              needProtect = true
            }
            // P0-3: Immediately save newly discovered fill BEFORE checking order status!
            this.savePlan(p)
          }
          check(
            !['NEW', 'PARTIALLY_FILLED'].includes(String(latestOrder.status || '').toUpperCase()),
            `撤销入场挂单未获确认（交易所当前状态仍为 ${latestOrder.status}）`,
          )
        }

        if (deferredCancelErr) {
          throw deferredCancelErr
        }

        const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (openExposure.lte(0)) {
          const now = Date.now()
          p.status = 'CANCELED'
          p.closeReason = reason
          p.closedDay = utc8DayKey(now)
          p.closedAt = now
          this.savePlan(p)
          this.mirror.appendJsonl('trades.jsonl', p)
        } else {
          p.targetQty = p.filledQty
          p.status = 'PROTECTING'
          this.savePlan(p)
          needProtect = true
        }
      })
    } finally {
      if (needProtect) {
        await this.ensureProtection(planId, port)
      }
    }
    return this.getPlan(planId)!
  }

  async cancelPlan(input: Dict): Promise<TradePlanRecord> {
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
    return this.cancelPlanInternal(planId, port, String(input.reason || 'USER_OR_AGENT_CANCELED_UNFILLED'))
  }

  async closePlan(input: Dict): Promise<TradePlanRecord> {
    check(this.risk.config.mode !== 'manual', '当前处于「手动确认」模式')
    const planId = String(input.planId || '').trim()
    const existing = this.getPlan(planId)
    check(existing, '未找到对应交易计划: ' + planId)
    check(this.risk.config.mode === existing.env, '当前交易授权模式与该计划所属环境不一致，禁止跨环境操作存量计划')
    const port = this.resolvePort(existing.env)
    check(existing.env === port.env && existing.accountKey === port.accountKey(), '交易计划所属环境或账户与当前不一致')

    const closeType = String(input.type || input.closeType || 'MARKET').trim().toUpperCase() as 'MARKET' | 'LIMIT'
    check(closeType === 'MARKET' || closeType === 'LIMIT', '平仓订单类型须为 MARKET 或 LIMIT')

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

        // P0-2 & P0-3: Never silently swallow cancel failure on an unfilled/partial entry order,
        // and immediately persist any newly discovered partial fill + queue post-lock SL attachment!
        if (new Decimal(p.filledQty).lt(p.targetQty)) {
          let entryState: UmOrder | null = null
          let deferredCancelErr: unknown = null
          let queryConfirmedMissing = false
          try {
            entryState = await port.cancelOrder({
              symbol: p.symbol,
              clientOrderId: p.entryClientId,
              orderId: p.entryOrderId || undefined,
              isAlgo: false,
            })
          } catch (cancelErr) {
            this.handleMcpExtraVerification(cancelErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
            try {
              entryState = await port.queryOrder({
                symbol: p.symbol,
                clientOrderId: p.entryClientId,
                orderId: p.entryOrderId || undefined,
                isAlgo: false,
              })
              if (!entryState) queryConfirmedMissing = true
            } catch (qErr) {
              this.handleMcpExtraVerification(qErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
            }
            if (!entryState && !(queryConfirmedMissing && isUnknownOrderError(cancelErr))) {
              deferredCancelErr = cancelErr
            }
          }
          if (entryState) {
            if (entryState.orderId) p.entryOrderId = entryState.orderId
            if (this.syncEntryOrderProgress(p, entryState.executedQty, entryState.avgPrice)) {
              const curOpen = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
              if (curOpen.gt(0) && (!p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(curOpen))) {
                p.status = 'PROTECTING'
                needResizeProtection = true
              }
              this.savePlan(p)
            }
            check(
              !['NEW', 'PARTIALLY_FILLED'].includes(String(entryState.status || '').toUpperCase()),
              `撤销未成交入场挂单失败（交易所订单仍处于 ${entryState.status}），已拒绝假关闭计划`,
            )
          }
          if (deferredCancelErr) {
            throw deferredCancelErr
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
            const fallbackPx = Number(prevClose.order.price) || p.avgEntryPrice
            const { delta: inc, sliceExitPrice, nextPlanAvgExitPrice } = this.computeCloseOrderSlice(
              p,
              prevClose.order.executedQty,
              prevClose.order.avgPrice,
              fallbackPx,
            )
            if (inc.gt(0)) {
              p.closeFilledQty = new Decimal(p.closeFilledQty || '0').plus(inc).toFixed()
              this.finalizeClosedPlan(p, inc, sliceExitPrice, 'ACTIVE_CLOSE_FILLED', 0)
              p.avgExitPrice = nextPlanAvgExitPrice
            }
          }
          check(prevClose.ok, `撤销上一笔在途限价平仓单失败 (${prevClose.error || 'UNKNOWN'})，已拒绝重复挂平仓单`)
          p.closeClientId = ''
          p.closeOrderId = ''
          p.closeFilledQty = '0'
          p.closeFeeUsdt = 0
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
          return
        }

        const [quote, snap] = await Promise.all([
          port.getMarketQuote(p.symbol).catch(() => null),
          port.getAccountSnapshot(p.symbol, { includeDailyPnl: false }).catch(() => null),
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

        let formattedLimitPx: string | undefined
        if (closeType === 'LIMIT') {
          const rawPx = Number(input.price ?? input.closePrice)
          check(Number.isFinite(rawPx) && rawPx > 0, 'LIMIT 限价平仓必须提供有效的 price')
          formattedLimitPx = quote ? roundToStep(rawPx, quote.tickSize, 'nearest') : String(rawPx)
        }

        const exitSide: 'BUY' | 'SELL' = p.side === 'LONG' ? 'SELL' : 'BUY'
        const posSide = p.hedgeMode ? p.side : 'BOTH'
        const closeCid = makeClientId('dshCLS')

        // Section V #3: Pre-persist closeClientId BEFORE awaiting placeReduceOrder so fast WS commission events match!
        p.closeClientId = closeCid
        p.closeOrderId = ''
        p.closeFilledQty = '0'
        p.closeBaseClosedQty = p.closedQty
        p.closeBaseAvgExitPrice = p.avgExitPrice
        p.closeFeeUsdt = 0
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
            quantity: reduceQty.toFixed(),
            clientOrderId: closeCid,
          })
        } catch (closeErr) {
          this.handleMcpExtraVerification(closeErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
          if (closeErr instanceof ExchangeError && closeErr.definite) {
            p.closeClientId = ''
            p.closeOrderId = ''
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
        const { delta: actualClosed, sliceExitPrice, nextPlanAvgExitPrice } = this.computeCloseOrderSlice(
          p,
          closeOrder.executedQty,
          closeOrder.avgPrice,
          fallbackPx,
        )
        const closeFee = Number(closeOrder.feeUsdt || 0)
        p.closeFilledQty = actualClosed.toFixed()
        p.closeFeeUsdt = closeFee
        const closeReason = String(
          input.reason ||
            (isPartialClose
              ? 'PARTIAL_SCALE_OUT'
              : closeType === 'LIMIT'
                ? 'ACTIVE_LIMIT_CLOSE'
                : 'ACTIVE_MARKET_CLOSE'),
        )
        const closeSt = String(closeOrder.status || '').toUpperCase()
        const remainingPreview = Decimal.max(0, openExposure.minus(actualClosed))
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

        if (actualClosed.gt(0)) {
          this.finalizeClosedPlan(p, actualClosed, sliceExitPrice, closeReason, closeFee, undefined, orphanCleanupPending)
          p.avgExitPrice = nextPlanAvgExitPrice
          if (p.status === 'CLOSED') {
            this.savePlan(p)
            this.mirror.syncClosedTradeRow(p)
          } else if (orphanCleanupPending) {
            p.status = 'EMERGENCY_CLOSING'
            p.closeReason = closeReason
            p.lastError = '持仓已全部平清，但存在未确认撤净的旧保护条件单，正在自动重试清理'
            this.savePlan(p)
          }
        }

        const remainingAfter = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (remainingAfter.lte(0)) {
          // Protection orders already canceled or tracked in pendingCancelOrders above
        } else {
          if (INVALID_PROTECTION_STATES.has(closeSt)) {
            p.closeClientId = ''
            p.closeOrderId = ''
            p.closeFilledQty = '0'
            p.closeFeeUsdt = 0
          }
          p.targetQty = p.filledQty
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
        await this.ensureProtection(planId, port)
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

    return this.getPlan(planId)!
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
          const { delta, sliceExitPrice, nextPlanAvgExitPrice } = this.computeCloseOrderSlice(
            p,
            res.order.executedQty,
            res.order.avgPrice,
            fallbackPx,
          )
          if (delta.gt(0)) {
            p.closeFilledQty = new Decimal(p.closeFilledQty || '0').plus(delta).toFixed()
            this.finalizeClosedPlan(p, delta, sliceExitPrice, 'ACTIVE_LIMIT_CLOSE_PARTIAL', Number(res.order.feeUsdt || 0))
            p.avgExitPrice = nextPlanAvgExitPrice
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

        p.closeClientId = ''
        p.closeOrderId = ''
        p.closeFilledQty = '0'
        p.closeFeeUsdt = 0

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
        await this.ensureProtection(planId, port)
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
      const fillAvg =
        Number(filledProt.avgPrice) > 0
          ? filledProt.avgPrice
          : Number(filledProt.stopPrice) > 0
            ? filledProt.stopPrice
            : String(fallbackPx)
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
        stopPrice: filledProt.stopPrice,
        reduceOnly: true,
        realizedPnl: filledProt.realizedPnl ?? '0',
        feeUsdt: filledProt.feeUsdt ?? '0',
        eventTime: filledProt.updateTime,
        posMfeUsdt: filledProt.posMfeUsdt,
        posMaeUsdt: filledProt.posMaeUsdt,
      })
      return
    }

    // P0-3 & P0-5b: Fetch account snapshot AFTER entryOrder & protection queries without requiring getIncomeHistory!
    const curSnap = await port.getAccountSnapshot(updated.symbol, { includeDailyPnl: false }).catch(() => null)
    if (!curSnap) return

    const curAfterCloseSync = this.getPlan(planId)!
    const curOpenExp = Decimal.max(0, new Decimal(curAfterCloseSync.filledQty).minus(curAfterCloseSync.closedQty))
    const matchingPos = curSnap.positions.find(
      (x) => x.symbol === updated.symbol && x.side === updated.side && new Decimal(x.qty).gt(0),
    )
    const hasRealPos = Boolean(matchingPos)

    // P0-6 & P0-5a: Handle Binance Algo FINISHED state against actual position AND 15s settle grace!
    const slFinished = slOrder?.status === 'FINISHED'
    const tpFinished = tpOrder?.status === 'FINISHED'
    if (!hasRealPos && (slFinished || tpFinished)) {
      const finProt = slFinished ? slOrder! : tpOrder!
      const confirmedExec = Number(finProt.executedQty || 0)
      const withinSettleGrace =
        justFilledInThisPass ||
        (Math.max(curAfterCloseSync.lastProtectedAt, curAfterCloseSync.lastExposureAddAt || 0) > 0 &&
          Date.now() - Math.max(curAfterCloseSync.lastProtectedAt, curAfterCloseSync.lastExposureAddAt || 0) <
            PROTECTION_SETTLE_GRACE_MS)
      // If Algo order FINISHED without explicit actualQty > 0 AND we are inside the 15s post-protection settle window,
      // do NOT prematurely mark CLOSED on a lagging empty position snapshot!
      if (confirmedExec <= 0 && withinSettleGrace) {
        return
      }
      const fallbackPx = slFinished ? updated.stopLossPrice : (updated.takeProfitPrice ?? updated.avgEntryPrice)
      const fillAvg =
        Number(finProt.avgPrice) > 0
          ? finProt.avgPrice
          : Number(finProt.stopPrice) > 0
            ? finProt.stopPrice
            : String(fallbackPx)
      const settleExec = confirmedExec > 0 ? finProt.executedQty : curOpenExp.toFixed()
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
        executedQty: settleExec,
        avgPrice: fillAvg,
        price: '0',
        stopPrice: finProt.stopPrice,
        reduceOnly: true,
        realizedPnl: finProt.realizedPnl ?? '0',
        feeUsdt: finProt.feeUsdt ?? '0',
        eventTime: finProt.updateTime,
      })
      return
    }

    if (hasRealPos) {
      this.emptySnapCounts.delete(planId)
      const heldQty = new Decimal(matchingPos!.qty)
      await this.withPlanLock(planId, async () => {
        const cur = this.getPlan(planId)
        if (cur && !TERMINAL_PLAN_STATES.has(cur.status)) {
          this.syncExcursionFromOrderOrSnap(cur, null, curSnap)
          if (cur.pendingCancelOrders.length > 0) {
            await this.drainPendingCancels(cur, port)
          }
          // If FINISHED algo order partially reduced position before expiring/canceling, sync closedQty to actual heldQty
          const curOpen = Decimal.max(0, new Decimal(cur.filledQty).minus(cur.closedQty))
          if ((slFinished || tpFinished) && heldQty.lt(curOpen)) {
            const reduced = curOpen.minus(heldQty)
            const finProt = slFinished ? slOrder! : tpOrder!
            const px =
              Number(finProt.avgPrice) > 0
                ? Number(finProt.avgPrice)
                : Number(finProt.stopPrice) > 0
                  ? Number(finProt.stopPrice)
                  : slFinished
                    ? cur.stopLossPrice
                    : cur.takeProfitPrice || cur.avgEntryPrice
            this.finalizeClosedPlan(
              cur,
              reduced,
              px,
              slFinished ? 'STOP_LOSS_PARTIAL' : 'TAKE_PROFIT_PARTIAL',
              Number(finProt.feeUsdt || 0),
              undefined,
              true,
            )
          } else {
            this.savePlan(cur)
          }
        }
      })

      const latest = this.getPlan(planId)!
      const latestOpenExp = Decimal.max(0, new Decimal(latest.filledQty).minus(latest.closedQty))
      const nowMs = Date.now()
      const slStatus = String(slOrder?.status || '').toUpperCase()
      const tpStatus = String(tpOrder?.status || '').toUpperCase()
      const slInFlight = IN_FLIGHT_ALGO_STATES.has(slStatus) && nowMs - Number(slOrder?.updateTime || nowMs) < 10_000
      const tpInFlight = IN_FLIGHT_ALGO_STATES.has(tpStatus) && nowMs - Number(tpOrder?.updateTime || nowMs) < 10_000

      // P0-3: Only declare SL/TP missing when queryOrder SUCCEEDED (slRes.ok === true) or no slClientId exists!
      // A transient RPC timeout (slRes.ok === false) MUST NOT wipe a valid SL or trigger emergency close!
      const slInvalidOrGone =
        !latest.slClientId ||
        (slRes.ok &&
          !slInFlight &&
          (!slOrder || INVALID_PROTECTION_STATES.has(slStatus) || slStatus === 'FINISHED'))
      const slMissing = slInvalidOrGone || new Decimal(latest.slCoveredQty || '0').lt(latestOpenExp)

      const tpInvalidOrGone =
        latest.takeProfitPrice != null &&
        (!latest.tpClientId ||
          (tpRes.ok &&
            !tpInFlight &&
            (!tpOrder || INVALID_PROTECTION_STATES.has(tpStatus) || tpStatus === 'FINISHED')))
      const tpMissing =
        latest.takeProfitPrice != null &&
        (tpInvalidOrGone || new Decimal(latest.tpCoveredQty || '0').lt(latestOpenExp))

      if (slMissing || tpMissing) {
        const hadExistingSl = Boolean(latest.slClientId)
        await this.withPlanLock(planId, async () => {
          const cur = this.getPlan(planId)
          if (cur && !TERMINAL_PLAN_STATES.has(cur.status)) {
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
          }
        })
        const critMsg =
          explicitCriticalAlert ||
          (slInvalidOrGone && hadExistingSl
            ? `[风控告警] ${latest.symbol} 检测到原止损单失效 (${slStatus || 'NOT_FOUND'}) 且仍有持仓 ${heldQty.toFixed()}，已自动补挂新止损 ${latest.stopLossPrice}`
            : undefined)
        await this.ensureProtection(planId, port, critMsg ? { criticalAlert: critMsg } : undefined)
      }
      return
    }

    // P0-3 Guard (15s protection window per V4 spec!):
    // If entryOrder JUST filled in this reconciliation cycle, or SL was attached within <15s and is not invalidated,
    // do NOT cancel the newly placed stop-loss due to REST position propagation lag!
    const latestAfter = this.getPlan(planId)!
    const slStillLive = !slRes.ok || !slOrder || slOrder.status === 'NEW' || IN_FLIGHT_ALGO_STATES.has(String(slOrder.status).toUpperCase())
    const lastGraceAnchor = Math.max(latestAfter.lastProtectedAt, latestAfter.lastExposureAddAt || 0)
    const recentlyProtectedWithLiveSl =
      justFilledInThisPass ||
      (lastGraceAnchor > 0 && Date.now() - lastGraceAnchor < PROTECTION_SETTLE_GRACE_MS && slStillLive)
    if (recentlyProtectedWithLiveSl) {
      return
    }

    // R6-02: Never cancel a live STOP_MARKET on a SINGLE empty position snapshot (even >15s after entry)!
    // Require at least 2 consecutive independent empty snapshots before concluding external flatten.
    const emptyCount = (this.emptySnapCounts.get(planId) || 0) + 1
    this.emptySnapCounts.set(planId, emptyCount)
    if (emptyCount < 2 && slStillLive) {
      return
    }
    this.emptySnapCounts.delete(planId)

    // Position was genuinely flattened externally -> clean up orphan SL / TP / active LIMIT close / entry orders and close plan.
    let needEmergencyEntryRetry = false
    let needProtectNewEntryFill = false
    await this.withPlanLock(planId, async () => {
      const cur = this.getPlan(planId)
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
          const entryRes = await this.cancelOrderVerified(
            port,
            {
              symbol: cur.symbol,
              clientOrderId: cur.entryClientId,
              orderId: cur.entryOrderId || undefined,
              isAlgo: false,
            },
            cur,
          )
          if (entryRes.order && this.syncEntryOrderProgress(cur, entryRes.order.executedQty, entryRes.order.avgPrice)) {
            if (entryRes.ok) cur.targetQty = cur.filledQty
            cur.status = entryRes.ok ? 'PROTECTING' : 'EMERGENCY_CLOSING'
            cur.lastError = '外部平仓对账撤销剩余入场单时发现新增成交，已恢复新仓位保护'
            this.savePlan(cur)
            if (entryRes.ok) needProtectNewEntryFill = true
            else needEmergencyEntryRetry = true
            return
          }
          if (!entryRes.ok) {
            cur.status = 'EMERGENCY_CLOSING'
            cur.lastError = '持仓已平清但撤销剩余入场单未获确认，等待重试'
            this.savePlan(cur)
            needEmergencyEntryRetry = true
            return
          }
          cur.targetQty = cur.filledQty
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
        }
      }
    })
    if (needProtectNewEntryFill) {
      await this.ensureProtection(planId, port)
    } else if (needEmergencyEntryRetry) {
      await this.retryEmergencyClose(planId, port, false)
    }
  }

  async reconcileEnv(env: 'paper' | 'live'): Promise<{ env: string; checked: number; plans: TradePlanRecord[] }> {
    let port: UmExecutionPort
    try {
      port = this.resolvePort(env)
    } catch {
      return { env, checked: 0, plans: [] }
    }
    const active = this.listPlans({ env: port.env, accountKey: port.accountKey(), activeOnly: true })
    if (!active.length) return { env: port.env, checked: 0, plans: [] }
    for (const p of active) {
      await this.reconcileSinglePlan(p.planId, port)
    }
    return {
      env: port.env,
      checked: active.length,
      plans: active.map((p) => this.getPlan(p.planId)!),
    }
  }

  async reconcileActiveEnv(): Promise<{ env: string; checked: number; plans: TradePlanRecord[] }> {
    const mode = this.risk.config.mode
    if (mode === 'live' || mode === 'paper') {
      return this.reconcileEnv(mode)
    }
    // P0-4 Defense-in-Depth: Even in manual mode, reconcile any residual live/paper unfinished plans if authorized port is reachable.
    const liveActive = this.listPlans({ env: 'live', activeOnly: true })
    if (liveActive.length > 0) return this.reconcileEnv('live')
    const paperActive = this.listPlans({ env: 'paper', activeOnly: true })
    if (paperActive.length > 0) return this.reconcileEnv('paper')
    return { env: 'manual', checked: 0, plans: [] }
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.ticking || this.store.closed) return
    this.ticking = true
    try {
      const cfg = this.risk.config
      const envsToCheck = new Set<'paper' | 'live'>()
      if (cfg.mode === 'paper' || cfg.mode === 'live') envsToCheck.add(cfg.mode)
      if (this.listPlans({ env: 'live', activeOnly: true, limit: 1 }).length > 0) envsToCheck.add('live')
      if (this.listPlans({ env: 'paper', activeOnly: true, limit: 1 }).length > 0) envsToCheck.add('paper')

      for (const env of envsToCheck) {
        let port: UmExecutionPort
        try {
          port = this.resolvePort(env)
        } catch {
          continue
        }
        const active = this.listPlans({ env: port.env, accountKey: port.accountKey(), activeOnly: true })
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
          } else if (
            // P1-1: Cancel remaining unfilled LIMIT order on timeout even after partial fill (PROTECTED)!
            p.entryType === 'LIMIT' &&
            p.expiresAt &&
            now >= p.expiresAt &&
            new Decimal(p.filledQty).lt(p.targetQty)
          ) {
            try {
              await this.cancelPlanInternal(p.planId, port, 'ENTRY_UNFILLED_TIMEOUT')
              this.onWakeNotice?.({
                env: p.env,
                accountKey: p.accountKey,
                sessionId: p.sessionId,
                priority: 'TRADE',
                summary: `${p.symbol} 限价入场单超 ${p.unfilledTimeoutSec}s 未完全成交，已自动撤销剩余委托`,
                detail: {
                  event: 'PLAN_ENTRY_TIMEOUT',
                  planId: p.planId,
                  symbol: p.symbol,
                  filledQty: this.getPlan(p.planId)?.filledQty ?? p.filledQty,
                },
              })
            } catch {}
          } else if (
            p.status === 'RECONCILING' ||
            p.status === 'PROTECTING' ||
            (p.status === 'PROTECTED' && now - p.updatedAt >= 15_000) ||
            (p.status === 'ENTRY_WORKING' && now - p.updatedAt >= 15_000)
          ) {
            await this.reconcileSinglePlan(p.planId, port).catch(() => {})
          }
        }
      }
    } finally {
      this.ticking = false
    }
  }
}
