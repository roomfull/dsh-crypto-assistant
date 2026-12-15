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
  slClientId: string
  slOrderId: string
  slCoveredQty: string
  tpClientId: string
  tpOrderId: string
  tpCoveredQty: string
  closeClientId: string
  closeOrderId: string
  closeFilledQty: string
  closeFeeUsdt: number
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

export class TradePlanManager {
  private planLocks = new Map<string, Promise<unknown>>()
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
        sl_client_id TEXT NOT NULL DEFAULT '',
        sl_order_id TEXT NOT NULL DEFAULT '',
        sl_covered_qty TEXT NOT NULL DEFAULT '0',
        tp_client_id TEXT NOT NULL DEFAULT '',
        tp_order_id TEXT NOT NULL DEFAULT '',
        tp_covered_qty TEXT NOT NULL DEFAULT '0',
        close_client_id TEXT NOT NULL DEFAULT '',
        close_order_id TEXT NOT NULL DEFAULT '',
        close_filled_qty TEXT NOT NULL DEFAULT '0',
        close_fee_usdt REAL NOT NULL DEFAULT 0,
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
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quant_plans_env_status ON quant_plans(env, account_key, status);
      CREATE INDEX IF NOT EXISTS idx_quant_plans_entry_cid ON quant_plans(entry_client_id);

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
      `ALTER TABLE quant_plans ADD COLUMN tp_covered_qty TEXT NOT NULL DEFAULT '0'`,
      `ALTER TABLE quant_plans ADD COLUMN close_client_id TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE quant_plans ADD COLUMN close_order_id TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE quant_plans ADD COLUMN close_filled_qty TEXT NOT NULL DEFAULT '0'`,
      `ALTER TABLE quant_plans ADD COLUMN close_fee_usdt REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_plans ADD COLUMN reconcile_misses INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_plans ADD COLUMN closed_at INTEGER`,
      `ALTER TABLE quant_plans ADD COLUMN last_protected_at INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE quant_experiments ADD COLUMN strategy_hash TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE quant_experiments ADD COLUMN memory_hash TEXT NOT NULL DEFAULT ''`,
    ]) {
      try {
        this.store.db.exec(ddl)
      } catch {}
    }
  }

  private withPlanLock<T>(planId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.planLocks.get(planId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    const tail = prev.then(() => gate, () => gate)
    this.planLocks.set(planId, tail)
    return prev
      .catch(() => {})
      .then(fn)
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
      slClientId: String(r.sl_client_id || ''),
      slOrderId: String(r.sl_order_id || ''),
      slCoveredQty: String(r.sl_covered_qty || '0'),
      tpClientId: String(r.tp_client_id || ''),
      tpOrderId: String(r.tp_order_id || ''),
      tpCoveredQty: String(r.tp_covered_qty || '0'),
      closeClientId: String(r.close_client_id || ''),
      closeOrderId: String(r.close_order_id || ''),
      closeFilledQty: String(r.close_filled_qty || '0'),
      closeFeeUsdt: Number(r.close_fee_usdt ?? 0),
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
          sl_client_id, sl_order_id, sl_covered_qty, tp_client_id, tp_order_id, tp_covered_qty, close_client_id, close_order_id, close_filled_qty, close_fee_usdt, reconcile_misses, unfilled_timeout_sec, expires_at,
          wake_on_fill, strategy_id, strategy_version, strategy_hash, memory_hash, model_id, thesis, market_snapshot, realized_pnl, fee_usdt,
          mfe_usdt, mae_usdt, close_reason, closed_day, closed_at, last_error, last_protected_at, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?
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
        p.slClientId,
        p.slOrderId,
        p.slCoveredQty,
        p.tpClientId,
        p.tpOrderId,
        p.tpCoveredQty,
        p.closeClientId,
        p.closeOrderId,
        p.closeFilledQty,
        p.closeFeeUsdt,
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
      ['skip', 'watch', 'cancel_plan', 'early_exit', 'note'].includes(decision),
      'decision 须为 skip / watch / cancel_plan / early_exit / note',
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

  async openPlan(
    input: Dict,
    meta: { sessionId?: string; modelId?: string } = {},
  ): Promise<TradePlanRecord> {
    const cfg = this.risk.config
    check(cfg.mode !== 'manual', '当前处于「手动确认」模式，AI 自主交易未开启（请在侧栏设置中切换至 Paper 或 Live 模式）')
    const port = this.resolvePort()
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
      const [quote, snap, actualLeverage] = await Promise.all([
        port.getMarketQuote(symbol),
        port.getAccountSnapshot(),
        port.getSymbolLeverage(symbol),
      ])
      const now = Date.now()
      const quoteAgeMs = quote.quoteTs > 0 ? Math.max(0, now - quote.quoteTs) : 999_999

      // P0-6: Full pending exposure & active order discovery across openOrders, openAlgoOrders, AND local in-flight plans!
      const localActivePlans = this.listPlans({ env: port.env, accountKey: envKey, activeOnly: true, limit: 200 })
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

      // P0-6: Combine non-reduceOnly openOrders + non-reduceOnly openAlgoOrders + local REGISTERED/RECONCILING/ENTRY_WORKING reservations!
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
              : o.symbol === symbol
                ? quote.markPrice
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
              : ao.symbol === symbol
                ? quote.markPrice
                : Number(snap.positions.find((p) => p.symbol === ao.symbol)?.markPrice || 0)
        if (refPx > 0) {
          openEntryOrders.push({ symbol: ao.symbol, side: ao.side, remainingQty: rem.toFixed(), price: refPx })
        }
      }

      for (const lp of localActivePlans) {
        if (!['REGISTERED', 'RECONCILING', 'ENTRY_WORKING'].includes(lp.status)) continue
        if (lp.entryClientId && seenClientIds.has(lp.entryClientId)) continue
        const rem = Decimal.max(0, new Decimal(lp.targetQty || 0).minus(lp.filledQty || 0))
        if (rem.lte(0)) continue
        const refPx =
          lp.entryPrice && lp.entryPrice > 0
            ? lp.entryPrice
            : Number(lp.marketSnapshot?.markPrice || (lp.symbol === symbol ? quote.markPrice : 0))
        if (refPx > 0) {
          openEntryOrders.push({
            symbol: lp.symbol,
            side: lp.side === 'LONG' ? 'BUY' : 'SELL',
            remainingQty: rem.toFixed(),
            price: refPx,
          })
        }
      }

      // P0-8a: Bridge REST position propagation lag — if local plans hold filled exposure not yet reflected in snap.positions,
      // include the unreflected net position delta in effectiveExistingPositions so back-to-back opens can NEVER pierce maxTotalExposureUsdt!
      const effectiveExistingPositions = snap.positions.map((x) => ({ ...x }))
      const localHeldByKey = new Map<string, { symbol: string; side: 'LONG' | 'SHORT'; qty: Decimal; refPrice: number; leverage: number }>()
      for (const lp of localActivePlans) {
        const netHeld = Decimal.max(0, new Decimal(lp.filledQty || '0').minus(lp.closedQty || '0'))
        if (netHeld.lte(0)) continue
        const key = `${lp.symbol}:${lp.side}`
        const refPx =
          lp.avgEntryPrice > 0
            ? lp.avgEntryPrice
            : lp.entryPrice && lp.entryPrice > 0
              ? lp.entryPrice
              : Number(lp.marketSnapshot?.markPrice || (lp.symbol === symbol ? quote.markPrice : 0))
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
            markPrice: loc.symbol === symbol ? quote.markPrice : loc.refPrice,
            unrealizedPnl: 0,
            leverage: loc.leverage,
          })
        }
      }

      let riskMetrics: ReturnType<RiskGuard['validateOpenPlan']>
      try {
        riskMetrics = this.risk.validateOpenPlan({
          envKey,
          symbol,
          side,
          hedgeMode: snap.hedgeMode,
          entryRefPrice: formattedEntryPrice,
          stopLossPrice: formattedSlPrice,
          takeProfitPrice: formattedTpPrice ?? undefined,
          finalQty,
          leverage: desiredLev,
          quoteAgeMs,
          existingPositions: effectiveExistingPositions,
          openEntryOrders,
          dailyNetPnlUsdt: snap.dailyNetPnlUsdt,
          now,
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

      if (needUpdateLeverage) {
        try {
          await port.ensureLeverage(symbol, desiredLev)
        } catch (levErr) {
          this.handleMcpExtraVerification(levErr, port.env, envKey, sessionId, symbol)
          throw levErr
        }
      }

      // P0-8: Re-verify paused & auth mode AFTER any async leverage RPC and right before persisting/submitting order!
      const preSubmitCfg = this.risk.config
      check(
        preSubmitCfg.mode === port.env && !preSubmitCfg.paused,
        '硬风控拦截：开仓准备期间已触发紧急暂停或授权模式变更，已中止发送委托',
      )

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
        slClientId: '',
        slOrderId: '',
        slCoveredQty: '0',
        tpClientId: '',
        tpOrderId: '',
        tpCoveredQty: '0',
        closeClientId: '',
        closeOrderId: '',
        closeFilledQty: '0',
        closeFeeUsdt: 0,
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
        if (Number(order.feeUsdt) > 0) {
          await this.withPlanLock(plan.planId, async () => {
            const cur = this.getPlan(plan.planId)
            if (cur && cur.feeUsdt === 0) {
              cur.feeUsdt = Number(Number(order.feeUsdt).toFixed(6))
              this.savePlan(cur)
            }
          })
        }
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
   * Verified order cancellation helper:
   * - Calls cancelOrder; on definite -2011 ("Unknown order"), queries order to confirm it is no longer open;
   * - Returns `{ ok, order, error }` where `ok === true` ONLY when exchange confirms the order does not exist or is not NEW/PARTIALLY_FILLED.
   */
  private async cancelOrderVerified(
    port: UmExecutionPort,
    req: { symbol: string; clientOrderId?: string; orderId?: string; isAlgo?: boolean },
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
      try {
        const queried = await port.queryOrder(req)
        if (!queried) {
          if (err instanceof ExchangeError && err.definite) return { ok: true, order: null }
          return { ok: false, order: null, error: sanitizeMessage(String(err)) }
        }
        const st = String(queried.status || '').toUpperCase()
        if (!['NEW', 'PARTIALLY_FILLED'].includes(st)) {
          return { ok: true, order: queried }
        }
        return { ok: false, order: queried, error: `订单仍处于 ${st}` }
      } catch (qErr) {
        return { ok: false, order: null, error: sanitizeMessage(String(err || qErr)) }
      }
    }
  }

  private async applyEntryAckOrEvent(
    planId: string,
    order: UmOrder,
    port: UmExecutionPort,
    opts?: { allowReviveFromTerminal?: boolean },
  ): Promise<boolean> {
    let shouldProtect = false
    let fillIncreased = false
    let criticalReviveAlert: string | undefined
    await this.withPlanLock(planId, async () => {
      const p = this.getPlan(planId)
      if (!p) return
      const execQty = new Decimal(order.executedQty || '0')
      const prevQty = new Decimal(p.filledQty || '0')

      if (TERMINAL_PLAN_STATES.has(p.status)) {
        // P0-7 (Aligned A2): If a plan was previously marked REJECTED/CANCELED after an ambiguous timeout,
        // and a late exchange execution arrives showing real filled position, AUTO-REVIVE the plan & attach stop-loss!
        if (opts?.allowReviveFromTerminal && (p.status === 'REJECTED' || p.status === 'CANCELED') && execQty.gt(prevQty)) {
          const prevTerm = p.status
          p.status = 'PROTECTING'
          p.closedAt = null
          p.closedDay = ''
          p.closeReason = ''
          p.reconcileMisses = 0
          criticalReviveAlert = `[迟到成交保护复活] ${p.symbol} 原已结束计划 (${prevTerm}) 收到交易所真实成交 ${execQty.toFixed()}，已自动复活计划并立即挂设止损 ${p.stopLossPrice}`
          p.lastError = criticalReviveAlert
        } else {
          return
        }
      }

      if (order.orderId) p.entryOrderId = order.orderId
      p.reconcileMisses = 0
      if (execQty.gt(prevQty)) {
        fillIncreased = true
        p.filledQty = execQty.toFixed()
        if (Number(order.avgPrice) > 0) p.avgEntryPrice = Number(order.avgPrice)
        else if (p.entryPrice) p.avgEntryPrice = p.entryPrice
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

      if (!needsSl && !needsTp) {
        if (p.status === 'PROTECTING') {
          p.status = 'PROTECTED'
          this.savePlan(p)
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
            await port
              .cancelOrder({ symbol: p.symbol, clientOrderId: oldSlClientId, orderId: oldSlOrderId, isAlgo: true })
              .catch(() => {})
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
              await port
                .cancelOrder({ symbol: p.symbol, clientOrderId: oldTpClient, orderId: oldTpId, isAlgo: true })
                .catch(() => {})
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
        const entryRes = await this.cancelOrderVerified(port, {
          symbol: p.symbol,
          clientOrderId: p.entryClientId,
          orderId: p.entryOrderId || undefined,
          isAlgo: false,
        })
        if (entryRes.order) {
          const latestExec = new Decimal(entryRes.order.executedQty || '0')
          if (latestExec.gt(p.filledQty)) {
            p.filledQty = latestExec.toFixed()
            if (Number(entryRes.order.avgPrice) > 0) p.avgEntryPrice = Number(entryRes.order.avgPrice)
            else if (p.entryPrice) p.avgEntryPrice = p.entryPrice
          }
        }
        if (!entryRes.ok) {
          entryCancelPending = true
        } else if (new Decimal(p.filledQty).lt(p.targetQty)) {
          p.targetQty = p.filledQty
        }
      }

      // Cancel any pre-existing working LIMIT close order before sending emergency market flatten!
      if (p.closeClientId) {
        const prevCloseRes = await this.cancelOrderVerified(port, {
          symbol: p.symbol,
          clientOrderId: p.closeClientId,
          orderId: p.closeOrderId || undefined,
          isAlgo: false,
        })
        if (prevCloseRes.order) {
          const prevFilled = new Decimal(p.closeFilledQty || '0')
          const curOpen = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
          const inc = Decimal.min(curOpen, Decimal.max(0, new Decimal(prevCloseRes.order.executedQty || '0').minus(prevFilled)))
          if (inc.gt(0)) {
            const px = Number(prevCloseRes.order.avgPrice) > 0 ? Number(prevCloseRes.order.avgPrice) : Number(prevCloseRes.order.price) || p.stopLossPrice
            p.closeFilledQty = prevFilled.plus(inc).toFixed()
            this.finalizeClosedPlan(p, inc, px, 'ACTIVE_CLOSE_FILLED', 0, undefined, true)
          }
        }
        if (prevCloseRes.ok) {
          p.closeClientId = ''
          p.closeOrderId = ''
          p.closeFilledQty = '0'
          p.closeFeeUsdt = 0
        }
      }

      const openExposure = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))

      if (openExposure.lte(0)) {
        if (entryCancelPending) {
          p.status = 'EMERGENCY_CLOSING'
          p.lastError = p.lastError.split(' | 剩余入场挂单撤单待确认')[0] + ' | 剩余入场挂单撤单待确认，等待下一轮重试'
          this.savePlan(p)
          return
        }
        if (p.slClientId) await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.slClientId, orderId: p.slOrderId, isAlgo: true }).catch(() => {})
        if (p.tpClientId) await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.tpClientId, orderId: p.tpOrderId, isAlgo: true }).catch(() => {})
        if (new Decimal(p.filledQty).gt(0)) {
          this.finalizeClosedPlan(p, new Decimal(0), p.stopLossPrice, 'EMERGENCY_STOP_FALLBACK')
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

      try {
        let qtyToClose = openExposure
        const snap = !isInitial ? await port.getAccountSnapshot(p.symbol).catch(() => null) : null
        if (snap) {
          this.syncExcursionFromOrderOrSnap(p, null, snap)
          const pos = snap.positions.find((x) => x.symbol === p.symbol && x.side === p.side)
          const heldQty = pos ? new Decimal(pos.qty) : new Decimal(0)
          if (heldQty.lte(0)) {
            if (entryCancelPending) {
              p.status = 'EMERGENCY_CLOSING'
              this.savePlan(p)
              return
            }
            if (p.slClientId) await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.slClientId, orderId: p.slOrderId, isAlgo: true }).catch(() => {})
            if (p.tpClientId) await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.tpClientId, orderId: p.tpOrderId, isAlgo: true }).catch(() => {})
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
          qtyToClose = Decimal.min(openExposure, heldQty)
        }

        const exitSide: 'BUY' | 'SELL' = p.side === 'LONG' ? 'SELL' : 'BUY'
        const posSide = p.hedgeMode ? p.side : 'BOTH'
        const closeCid = makeClientId('dshEMG')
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
        const actualClosed = Decimal.min(openExposure, Decimal.max(0, new Decimal(emgOrder.executedQty || '0')))
        const emgFee = Number(emgOrder.feeUsdt || 0)
        const exitPx = Number(emgOrder.avgPrice) > 0 ? Number(emgOrder.avgPrice) : p.stopLossPrice
        p.closeFilledQty = actualClosed.toFixed()
        p.closeFeeUsdt = emgFee

        if (actualClosed.gt(0)) {
          this.finalizeClosedPlan(p, actualClosed, exitPx, 'EMERGENCY_STOP_FALLBACK', emgFee, undefined, entryCancelPending)
        }

        const remainingAfter = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (remainingAfter.lte(0) && !entryCancelPending) {
          if (p.slClientId) await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.slClientId, orderId: p.slOrderId, isAlgo: true }).catch(() => {})
          if (p.tpClientId) await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.tpClientId, orderId: p.tpOrderId, isAlgo: true }).catch(() => {})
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
            ` | 紧急平仓未满额（已平 ${actualClosed.toFixed()}，剩余 ${remainingAfter.toFixed()}，状态 ${emgOrder.status}${entryCancelPending ? '，入场余单待撤' : ''}），等待重试`
          this.savePlan(p)
        }
      } catch (closeErr) {
        this.handleMcpExtraVerification(closeErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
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

    if (TERMINAL_PLAN_STATES.has(p0.status)) {
      // P1-2: Late live WebSocket ORDER_TRADE_UPDATE carrying commission fee after synchronous closePlan marked CLOSED!
      if (isCloseOrder && p0.status === 'CLOSED' && Number(ev.feeUsdt) > 0) {
        await this.withPlanLock(planId, async () => {
          const cur = this.getPlan(planId)
          if (cur && cur.status === 'CLOSED' && cur.closeFeeUsdt === 0) {
            const feeDelta = Number(ev.feeUsdt)
            cur.closeFeeUsdt = Number(feeDelta.toFixed(6))
            cur.feeUsdt = Number((cur.feeUsdt + feeDelta).toFixed(6))
            this.savePlan(cur)
          }
        })
        return
      }
      // P0-7 (Aligned A2): Late entry fill arriving after REJECTED/CANCELED MUST revive the plan & attach stop-loss!
      const canReviveEntry =
        isEntry &&
        (p0.status === 'REJECTED' || p0.status === 'CANCELED') &&
        new Decimal(ev.executedQty || '0').gt(p0.filledQty || '0')
      if (!canReviveEntry) return
    }

    if (isEntry) {
      if (Number(ev.feeUsdt) > 0) {
        await this.withPlanLock(planId, async () => {
          const cur = this.getPlan(planId)
          if (cur) {
            // Avoid double-counting when synchronous placeEntryOrder ack already recorded the exact same fee on full market fill
            const alreadyFullAndCharged =
              new Decimal(cur.filledQty).gte(ev.executedQty || '0') && cur.feeUsdt > 0
            if (!alreadyFullAndCharged) {
              cur.feeUsdt = Number((cur.feeUsdt + Number(ev.feeUsdt)).toFixed(6))
              this.savePlan(cur)
            }
          }
        })
      }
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
        { allowReviveFromTerminal: true },
      )
      return
    }

    if (isCloseOrder && (ev.status === 'FILLED' || ev.status === 'PARTIALLY_FILLED')) {
      let needResizeProtection = false
      await this.withPlanLock(planId, async () => {
        const p = this.getPlan(planId)
        if (!p || TERMINAL_PLAN_STATES.has(p.status)) return
        this.syncExcursionFromOrderOrSnap(p, ev, null)
        const openExp = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (openExp.lte(0)) return
        // P0-1: Binance o.z (ev.executedQty) is CUMULATIVE for that close order! Compute incremental delta = execTotal - closeFilledQty!
        const prevCloseFilled = new Decimal(p.closeFilledQty || '0')
        const execTotal = Decimal.max(0, new Decimal(ev.executedQty || '0'))
        const rawDelta = Decimal.max(0, execTotal.minus(prevCloseFilled))
        const delta = Decimal.min(openExp, rawDelta)
        if (delta.lte(0)) return
        p.closeFilledQty = prevCloseFilled.plus(delta).toFixed()
        const feeAdd = Number(ev.feeUsdt || 0)
        p.closeFeeUsdt = Number((p.closeFeeUsdt + feeAdd).toFixed(6))
        const fillPx = Number(ev.avgPrice) > 0 ? Number(ev.avgPrice) : Number(ev.price) || p.avgEntryPrice
        const explicitPnl = Number(ev.realizedPnl)
        this.finalizeClosedPlan(
          p,
          delta,
          fillPx,
          'ACTIVE_CLOSE_FILLED',
          feeAdd,
          explicitPnl !== 0 ? explicitPnl : undefined,
        )
        const rem = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (rem.lte(0)) {
          if (p.slClientId) await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.slClientId, orderId: p.slOrderId, isAlgo: true }).catch(() => {})
          if (p.tpClientId) await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.tpClientId, orderId: p.tpOrderId, isAlgo: true }).catch(() => {})
        } else {
          const slOutOfSync = !p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(rem)
          const tpOutOfSync = p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty || '0').eq(rem))
          if (slOutOfSync || tpOutOfSync) {
            p.status = 'PROTECTING'
            this.savePlan(p)
            needResizeProtection = true
          }
        }
      })
      if (needResizeProtection) await this.ensureProtection(planId, port)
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
          const entryRes = await this.cancelOrderVerified(port, {
            symbol: p.symbol,
            clientOrderId: p.entryClientId,
            orderId: p.entryOrderId || undefined,
            isAlgo: false,
          })
          if (entryRes.order) {
            const latestExec = new Decimal(entryRes.order.executedQty || '0')
            if (latestExec.gt(p.filledQty)) {
              p.filledQty = latestExec.toFixed()
              if (Number(entryRes.order.avgPrice) > 0) p.avgEntryPrice = Number(entryRes.order.avgPrice)
            }
          }
          if (!entryRes.ok) {
            entryCancelFailed = true
          } else {
            p.targetQty = p.filledQty
          }
        }

        // P0-4: ALWAYS cancel any working LIMIT active-close order (p.closeClientId) when SL/TP triggers!
        if (p.closeClientId) {
          const closeRes = await this.cancelOrderVerified(port, {
            symbol: p.symbol,
            clientOrderId: p.closeClientId,
            orderId: p.closeOrderId || undefined,
            isAlgo: false,
          })
          if (closeRes.order) {
            const prevFilled = new Decimal(p.closeFilledQty || '0')
            const curOpen = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
            const inc = Decimal.min(curOpen, Decimal.max(0, new Decimal(closeRes.order.executedQty || '0').minus(prevFilled)))
            if (inc.gt(0)) {
              const px = Number(closeRes.order.avgPrice) > 0 ? Number(closeRes.order.avgPrice) : Number(closeRes.order.price) || p.avgEntryPrice
              p.closeFilledQty = prevFilled.plus(inc).toFixed()
              this.finalizeClosedPlan(p, inc, px, 'ACTIVE_CLOSE_FILLED', 0, undefined, true)
            }
          }
          if (closeRes.ok) {
            p.closeClientId = ''
            p.closeOrderId = ''
            p.closeFilledQty = '0'
            p.closeFeeUsdt = 0
          }
        }

        const openExp = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        const execQty = Decimal.min(
          openExp,
          new Decimal(ev.executedQty && Number(ev.executedQty) > 0 ? ev.executedQty : openExp),
        )
        const fillPx =
          Number(ev.avgPrice) > 0
            ? Number(ev.avgPrice)
            : Number(ev.stopPrice) > 0
              ? Number(ev.stopPrice)
              : isSl
                ? p.stopLossPrice
                : p.takeProfitPrice || p.avgEntryPrice
        const explicitPnl = Number(ev.realizedPnl)
        this.finalizeClosedPlan(
          p,
          execQty,
          fillPx,
          isSl ? 'STOP_LOSS_FILLED' : 'TAKE_PROFIT_FILLED',
          Number(ev.feeUsdt || 0),
          explicitPnl !== 0 ? explicitPnl : undefined,
          entryCancelFailed,
        )
        const remAfter = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
        if (entryCancelFailed) {
          if (isSl) {
            p.slOrderId = ''
            p.slCoveredQty = '0'
          } else {
            p.tpOrderId = ''
            p.tpCoveredQty = '0'
          }
          p.status = 'EMERGENCY_CLOSING'
          p.lastError = '止损/止盈成交后撤销剩余入场挂单失败，已转入紧急清理重试'
          this.savePlan(p)
          needEmergencyCleanup = true
        } else if (remAfter.lte(0)) {
          if (isSl && p.tpClientId) {
            await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.tpClientId, orderId: p.tpOrderId, isAlgo: true }).catch(() => {})
          }
          if (isTp && p.slClientId) {
            await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.slClientId, orderId: p.slOrderId, isAlgo: true }).catch(() => {})
          }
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
        const totalRiskQty = Decimal.max(0, Decimal.max(new Decimal(p.targetQty), new Decimal(p.filledQty)).minus(p.closedQty))
        const entryRef = p.avgEntryPrice > 0 ? p.avgEntryPrice : (p.entryPrice || quote.markPrice)

        this.risk.validateModifyProtection({
          side: p.side,
          entryPrice: entryRef,
          riskQty: totalRiskQty.toFixed(),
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
              await port.cancelOrder({ symbol: p.symbol, clientOrderId: oldSlCid, orderId: oldSlId, isAlgo: true }).catch(() => {})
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
              await port.cancelOrder({ symbol: p.symbol, clientOrderId: oldTpCid, orderId: oldTpId, isAlgo: true }).catch(() => {})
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
    await this.withPlanLock(planId, async () => {
      const p = this.getPlan(planId)
      if (!p || TERMINAL_PLAN_STATES.has(p.status)) return
      check(
        new Decimal(p.filledQty).lt(p.targetQty),
        '该交易计划入场单已全部成交并处于持仓保护中，不可撤销保护（如需离场请调用 action="close"）',
      )

      // P0-2: Always inspect cancelOrder's latest executedQty (or queryOrder on -2011) BEFORE deciding plan status!
      let latestOrder: UmOrder | null = null
      try {
        latestOrder = await port.cancelOrder({
          symbol: p.symbol,
          clientOrderId: p.entryClientId,
          orderId: p.entryOrderId || undefined,
          isAlgo: false,
        })
      } catch (cancelErr) {
        if (cancelErr instanceof ExchangeError && cancelErr.definite) {
          latestOrder = await port.queryOrder({
            symbol: p.symbol,
            clientOrderId: p.entryClientId,
            orderId: p.entryOrderId || undefined,
            isAlgo: false,
          })
          if (!latestOrder) {
            // Definitively does not exist on exchange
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
          }
        } else {
          throw cancelErr
        }
      }

      if (latestOrder) {
        if (latestOrder.orderId) p.entryOrderId = latestOrder.orderId
        const latestExec = new Decimal(latestOrder.executedQty || '0')
        if (latestExec.gt(p.filledQty)) {
          p.filledQty = latestExec.toFixed()
          if (Number(latestOrder.avgPrice) > 0) p.avgEntryPrice = Number(latestOrder.avgPrice)
          else if (p.entryPrice) p.avgEntryPrice = p.entryPrice
          if (Number(latestOrder.feeUsdt) > 0 && p.feeUsdt === 0) {
            p.feeUsdt = Number(Number(latestOrder.feeUsdt).toFixed(6))
          }
        }
        check(
          !['NEW', 'PARTIALLY_FILLED'].includes(String(latestOrder.status || '').toUpperCase()),
          `撤销入场挂单未获确认（交易所当前状态仍为 ${latestOrder.status}）`,
        )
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

    if (needProtect) {
      await this.ensureProtection(planId, port)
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
    const port = this.resolvePort(existing.env)
    check(existing.env === port.env && existing.accountKey === port.accountKey(), '交易计划所属环境或账户与当前不一致')
    return this.cancelPlanInternal(planId, port, String(input.reason || 'USER_OR_AGENT_CANCELED_UNFILLED'))
  }

  async closePlan(input: Dict): Promise<TradePlanRecord> {
    check(this.risk.config.mode !== 'manual', '当前处于「手动确认」模式')
    const planId = String(input.planId || '').trim()
    const existing = this.getPlan(planId)
    check(existing, '未找到对应交易计划: ' + planId)
    const port = this.resolvePort(existing.env)
    check(existing.env === port.env && existing.accountKey === port.accountKey(), '交易计划所属环境或账户与当前不一致')

    const closeType = String(input.type || input.closeType || 'MARKET').trim().toUpperCase() as 'MARKET' | 'LIMIT'
    check(closeType === 'MARKET' || closeType === 'LIMIT', '平仓订单类型须为 MARKET 或 LIMIT')

    let needResizeProtection = false
    await this.withPlanLock(planId, async () => {
      const p = this.getPlan(planId)!
      if (TERMINAL_PLAN_STATES.has(p.status)) return

      // P0-2: Never silently swallow cancel failure on an unfilled/partial entry order!
      if (new Decimal(p.filledQty).lt(p.targetQty)) {
        let entryState: UmOrder | null = null
        try {
          entryState = await port.cancelOrder({
            symbol: p.symbol,
            clientOrderId: p.entryClientId,
            orderId: p.entryOrderId || undefined,
            isAlgo: false,
          })
        } catch (cancelErr) {
          entryState = await port.queryOrder({
            symbol: p.symbol,
            clientOrderId: p.entryClientId,
            orderId: p.entryOrderId || undefined,
            isAlgo: false,
          })
          if (!entryState && !(cancelErr instanceof ExchangeError && cancelErr.definite)) {
            throw cancelErr
          }
        }
        if (entryState) {
          const exec = new Decimal(entryState.executedQty || '0')
          if (exec.gt(p.filledQty)) {
            p.filledQty = exec.toFixed()
            if (Number(entryState.avgPrice) > 0) p.avgEntryPrice = Number(entryState.avgPrice)
            else if (p.entryPrice) p.avgEntryPrice = p.entryPrice
          }
          check(
            !['NEW', 'PARTIALLY_FILLED'].includes(String(entryState.status || '').toUpperCase()),
            `撤销未成交入场挂单失败（交易所订单仍处于 ${entryState.status}），已拒绝假关闭计划`,
          )
        }
      }

      // Cancel any pre-existing working LIMIT close order before placing a replacement close order!
      if (p.closeClientId) {
        const prevClose = await this.cancelOrderVerified(port, {
          symbol: p.symbol,
          clientOrderId: p.closeClientId,
          orderId: p.closeOrderId || undefined,
          isAlgo: false,
        })
        if (prevClose.order) {
          const prevFilled = new Decimal(p.closeFilledQty || '0')
          const curOpen = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
          const inc = Decimal.min(curOpen, Decimal.max(0, new Decimal(prevClose.order.executedQty || '0').minus(prevFilled)))
          if (inc.gt(0)) {
            const px = Number(prevClose.order.avgPrice) > 0 ? Number(prevClose.order.avgPrice) : Number(prevClose.order.price) || p.avgEntryPrice
            p.closeFilledQty = prevFilled.plus(inc).toFixed()
            this.finalizeClosedPlan(p, inc, px, 'ACTIVE_CLOSE_FILLED', 0)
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
          if (p.slClientId) await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.slClientId, orderId: p.slOrderId, isAlgo: true }).catch(() => {})
          if (p.tpClientId) await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.tpClientId, orderId: p.tpOrderId, isAlgo: true }).catch(() => {})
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
        port.getAccountSnapshot(p.symbol).catch(() => null),
      ])
      this.syncExcursionFromOrderOrSnap(p, null, snap)

      let formattedLimitPx: string | undefined
      if (closeType === 'LIMIT') {
        const rawPx = Number(input.price ?? input.closePrice)
        check(Number.isFinite(rawPx) && rawPx > 0, 'LIMIT 限价平仓必须提供有效的 price')
        formattedLimitPx = quote ? roundToStep(rawPx, quote.tickSize, 'nearest') : String(rawPx)
      }

      const exitSide: 'BUY' | 'SELL' = p.side === 'LONG' ? 'SELL' : 'BUY'
      const posSide = p.hedgeMode ? p.side : 'BOTH'
      const closeCid = makeClientId('dshCLS')
      let closeOrder: UmOrder
      try {
        closeOrder = await port.placeReduceOrder({
          symbol: p.symbol,
          side: exitSide,
          positionSide: posSide,
          hedgeMode: p.hedgeMode,
          type: closeType,
          price: formattedLimitPx,
          quantity: openExposure.toFixed(),
          clientOrderId: closeCid,
        })
      } catch (closeErr) {
        this.handleMcpExtraVerification(closeErr, p.env, p.accountKey, p.sessionId, p.symbol, p.planId)
        // P0-2: Even if placeReduceOrder failed, if canceling entry order just discovered a partial fill without SL, attach SL right now!
        if (!p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(openExposure)) {
          p.targetQty = p.filledQty
          p.status = 'PROTECTING'
          this.savePlan(p)
          await this.ensureProtection(planId, port)
        }
        throw closeErr
      }
      p.closeClientId = closeOrder.clientOrderId || closeCid
      p.closeOrderId = closeOrder.orderId || ''
      this.syncExcursionFromOrderOrSnap(p, closeOrder, null)

      // P0-1 & IV-2: Settle ONLY actual executedQty, track cumulative closeFilledQty, and NEVER drop SL on unclosed remainder!
      const actualClosed = Decimal.min(openExposure, Decimal.max(0, new Decimal(closeOrder.executedQty || '0')))
      const closeFee = Number(closeOrder.feeUsdt || 0)
      p.closeFilledQty = actualClosed.toFixed()
      p.closeFeeUsdt = closeFee
      if (actualClosed.gt(0)) {
        const exitPx =
          Number(closeOrder.avgPrice) > 0
            ? Number(closeOrder.avgPrice)
            : Number(closeOrder.price) > 0
              ? Number(closeOrder.price)
              : quote?.markPrice || p.avgEntryPrice
        this.finalizeClosedPlan(
          p,
          actualClosed,
          exitPx,
          String(input.reason || (closeType === 'LIMIT' ? 'ACTIVE_LIMIT_CLOSE' : 'ACTIVE_MARKET_CLOSE')),
          closeFee,
        )
      }

      const remainingAfter = Decimal.max(0, new Decimal(p.filledQty).minus(p.closedQty))
      if (remainingAfter.lte(0)) {
        if (p.slClientId) {
          await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.slClientId, orderId: p.slOrderId, isAlgo: true }).catch(() => {})
        }
        if (p.tpClientId) {
          await port.cancelOrder({ symbol: p.symbol, clientOrderId: p.tpClientId, orderId: p.tpOrderId, isAlgo: true }).catch(() => {})
        }
      } else {
        p.targetQty = p.filledQty
        // P0-2: Always verify SL/TP coverage against remainingAfter — even when actualClosed === 0 (e.g. LIMIT close not yet filled after entry cancel discovered partial fill)!
        const slOutOfSync = !p.slOrderId || !new Decimal(p.slCoveredQty || '0').eq(remainingAfter)
        const tpOutOfSync =
          p.takeProfitPrice != null && (!p.tpOrderId || !new Decimal(p.tpCoveredQty || '0').eq(remainingAfter))
        if (actualClosed.gt(0) || slOutOfSync || tpOutOfSync) {
          p.status = 'PROTECTING'
          if (actualClosed.gt(0)) {
            p.lastError = `平仓单仅部分成交 ${actualClosed.toFixed()}/${openExposure.toFixed()}，剩余仓位正在同步止损保护`
          }
          this.savePlan(p)
          needResizeProtection = true
        } else {
          if (INVALID_PROTECTION_STATES.has(String(closeOrder.status || '').toUpperCase())) {
            p.lastError = `平仓委托未成交 (${closeOrder.status})，原止损保护单继续生效`
          }
          this.savePlan(p)
        }
      }
    })

    if (needResizeProtection) {
      await this.ensureProtection(planId, port)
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
      justFilledInThisPass = await this.applyEntryAckOrEvent(planId, entryOrder, port)
    } else if (entryQuerySucceeded && p.status === 'RECONCILING' && new Decimal(p.filledQty).lte(0)) {
      // P0-7: Distinguish MCP pre-send interception (-32042) from ambiguous network timeout!
      // For ambiguous timeouts, require >= 2 consecutive not-found queries AND >= 15s grace before marking REJECTED
      // (and even after REJECTED, handleOrderEvent auto-revives if a late fill arrives!).
      await this.withPlanLock(planId, async () => {
        const cur = this.getPlan(planId)
        if (cur && cur.status === 'RECONCILING' && new Decimal(cur.filledQty).lte(0)) {
          const now = Date.now()
          cur.reconcileMisses = (cur.reconcileMisses || 0) + 1
          const isPreSendMcpBlock = /-32042|额外验证/.test(cur.lastError)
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
        }
      })
      return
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

    // Reconcile offline LIMIT close fills if closeOrder filled or partially filled
    if (
      closeOrder &&
      (closeOrder.status === 'FILLED' || closeOrder.status === 'PARTIALLY_FILLED') &&
      new Decimal(closeOrder.executedQty || '0').gt(updated.closeFilledQty || '0')
    ) {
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
        status: closeOrder.status as UmOrderEvent['status'],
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

    // P0-3: Fetch account snapshot AFTER entryOrder & protection queries, never before!
    const curSnap = await port.getAccountSnapshot(updated.symbol).catch(() => null)
    if (!curSnap) return

    const matchingPos = curSnap.positions.find(
      (x) => x.symbol === updated.symbol && x.side === updated.side && new Decimal(x.qty).gt(0),
    )
    const hasRealPos = Boolean(matchingPos)

    // P0-6: Handle Binance Algo FINISHED state against actual position!
    const slFinished = slOrder?.status === 'FINISHED'
    const tpFinished = tpOrder?.status === 'FINISHED'
    if (!hasRealPos && (slFinished || tpFinished)) {
      const finProt = slFinished ? slOrder! : tpOrder!
      const fallbackPx = slFinished ? updated.stopLossPrice : (updated.takeProfitPrice ?? updated.avgEntryPrice)
      const fillAvg =
        Number(finProt.avgPrice) > 0
          ? finProt.avgPrice
          : Number(finProt.stopPrice) > 0
            ? finProt.stopPrice
            : String(fallbackPx)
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
        executedQty: openExp.toFixed(),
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
      const heldQty = new Decimal(matchingPos!.qty)
      await this.withPlanLock(planId, async () => {
        const cur = this.getPlan(planId)
        if (cur && !TERMINAL_PLAN_STATES.has(cur.status)) {
          this.syncExcursionFromOrderOrSnap(cur, null, curSnap)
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
    const recentlyProtectedWithLiveSl =
      justFilledInThisPass ||
      (latestAfter.lastProtectedAt > 0 &&
        Date.now() - latestAfter.lastProtectedAt < PROTECTION_SETTLE_GRACE_MS &&
        slStillLive)
    if (recentlyProtectedWithLiveSl) {
      return
    }

    // Position was genuinely flattened externally -> clean up orphan SL / TP / active LIMIT close / entry orders and close plan.
    let needEmergencyEntryRetry = false
    await this.withPlanLock(planId, async () => {
      const cur = this.getPlan(planId)
      if (cur && !TERMINAL_PLAN_STATES.has(cur.status)) {
        if (cur.slClientId) {
          await port.cancelOrder({ symbol: cur.symbol, clientOrderId: cur.slClientId, orderId: cur.slOrderId, isAlgo: true }).catch(() => {})
        }
        if (cur.tpClientId) {
          await port.cancelOrder({ symbol: cur.symbol, clientOrderId: cur.tpClientId, orderId: cur.tpOrderId, isAlgo: true }).catch(() => {})
        }
        if (cur.closeClientId) {
          await this.cancelOrderVerified(port, {
            symbol: cur.symbol,
            clientOrderId: cur.closeClientId,
            orderId: cur.closeOrderId || undefined,
            isAlgo: false,
          })
          cur.closeClientId = ''
          cur.closeOrderId = ''
        }
        if (new Decimal(cur.filledQty).lt(cur.targetQty)) {
          const entryRes = await this.cancelOrderVerified(port, {
            symbol: cur.symbol,
            clientOrderId: cur.entryClientId,
            orderId: cur.entryOrderId || undefined,
            isAlgo: false,
          })
          if (!entryRes.ok) {
            cur.status = 'EMERGENCY_CLOSING'
            cur.lastError = '持仓已平清但撤销剩余入场单未获确认，等待重试'
            this.savePlan(cur)
            needEmergencyEntryRetry = true
            return
          }
          cur.targetQty = cur.filledQty
        }
        const q = await port.getMarketQuote(cur.symbol).catch(() => null)
        this.finalizeClosedPlan(cur, openExp, q?.markPrice || cur.avgEntryPrice, 'RECONCILED_POSITION_FLAT')
      }
    })
    if (needEmergencyEntryRetry) {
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
    if (this.ticking) return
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
