import { randomUUID } from 'node:crypto'
import type { TradePlanRecord } from './tradePlan'
import type { HookPriority } from './hooks'
import type { Dict } from '../shared/model'

const TERMINAL_STATES = new Set(['CLOSED', 'CANCELED', 'REJECTED'])

/**
 * Account-wide, protection-anomaly, or emergency-flatten CRITICAL notices that MUST always wake the Lead (root) session directly.
 */
const LEAD_ONLY_CRITICAL_EVENTS = new Set([
  'DAILY_LOSS_REVIEW_REQUIRED',
  'MCP_EXTRA_VERIFICATION_REQUIRED',
  'FOREIGN_POSITION_ISOLATED',
  'PLAN_EMERGENCY_CLOSE',
  'PLAN_PROTECTION_UNVERIFIED',
  'PLAN_WATCHDOG_FLATTENED',
  'PLAN_OPPOSITE_LATE_FILL_FLATTENED',
  'PLAN_PROTECTION_REATTACHED',
])

/**
 * Fail-safe whitelist for `priority === 'CRITICAL'`:
 * ONLY routine single-plan passive PnL/mark-price exposure drift (`PLAN_PASSIVE_EXPOSURE_BREACH`) routes to the Plan Subagent;
 * ALL other `CRITICAL` events (including all 8 above and any future/unknown `CRITICAL` alerts) default to waking Lead directly!
 */
const SUBAGENT_ALLOWED_CRITICAL_EVENTS = new Set(['PLAN_PASSIVE_EXPOSURE_BREACH'])

/**
 * Option A lifecycle routing:
 * Every meaningful order/position state transition (async entry/add fill, partial/full close fill,
 * timeout/guard/algo/external/subagent/panel cancellation, TP/SL/reconciled settlement) routes directly
 * to the Lead trader session so the user sees live updates in the main chat and Lead's context stays accurate.
 * High-frequency in-flight `planId` market/DSL `TRADE` hooks, `PLAN_SUBAGENT_BOOTSTRAP`, and synchronous
 * `open(MARKET)` self-fill bootstrap (`PLAN_PROTECTED` with `initialSyncFill: true`) route to the 1:1 Plan Subagent.
 */
const LEAD_LIFECYCLE_TRADE_EVENTS = new Set([
  'PLAN_ENTRY_TIMEOUT',
  'PLAN_AUTO_CANCEL_GUARD',
  'PLAN_TRIGGER_GAP_ABORTED',
  'PLAN_ALGO_ENTRY_ABORTED',
  'PLAN_ENTRY_CANCELED',
  'PLAN_PARTIAL_REMAINDER_CANCELED',
  'PLAN_STOP_LOSS_CLOSED',
  'PLAN_TAKE_PROFIT_CLOSED',
  'PLAN_ACTIVE_CLOSE_FILLED',
  'PLAN_RECONCILED_CLOSED',
  'PLAN_PARTIAL_CLOSE_FILLED',
])

const TERMINAL_SETTLEMENT_EVENTS = new Set([
  'PLAN_STOP_LOSS_CLOSED',
  'PLAN_TAKE_PROFIT_CLOSED',
  'PLAN_ACTIVE_CLOSE_FILLED',
  'PLAN_RECONCILED_CLOSED',
  'PLAN_ENTRY_CANCELED',
  'PLAN_ALGO_ENTRY_ABORTED',
  'PLAN_TRIGGER_GAP_ABORTED',
])

export function shouldRouteOutboxToLead(planId: string, priority: HookPriority, items: Dict[]): boolean {
  if (!planId) return true
  if (priority === 'CRITICAL') {
    if (!items.length) return true
    return items.some((item) => !SUBAGENT_ALLOWED_CRITICAL_EVENTS.has(String(item?.event || '')))
  }
  for (const item of items) {
    const ev = String(item?.event || '')
    if (LEAD_ONLY_CRITICAL_EVENTS.has(ev)) return true
    if (LEAD_LIFECYCLE_TRADE_EVENTS.has(ev)) return true
    if (ev === 'PLAN_PROTECTED' && !item?.initialSyncFill) return true
  }
  return false
}

export function isTerminalSettlementItems(plan: TradePlanRecord | null, items: Dict[]): boolean {
  // Whenever the plan record exists, its persisted status is the sole source of truth!
  // (e.g. a partially-filled LIMIT order hitting `PLAN_ENTRY_TIMEOUT` stays `PROTECTED` with live exposure and is NOT terminal!)
  if (plan) return TERMINAL_STATES.has(plan.status)
  return items.some((it) => TERMINAL_SETTLEMENT_EVENTS.has(String(it?.event || '')))
}

export function makeSubagentName(symbol: string, planId: string, suffix?: string): string {
  const sym =
    String(symbol || 'plan')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 12) || 'plan'
  const tail =
    String(planId || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(-8) || randomUUID().replaceAll('-', '').slice(0, 8)
  const cleanSuffix = String(suffix || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 6)
  if (cleanSuffix) {
    return `plan-${sym.slice(0, 10)}-${tail.slice(-6)}-${cleanSuffix}`.slice(0, 32)
  }
  return `plan-${sym}-${tail}`.slice(0, 32)
}

export function collectSubagentErrorText(err: unknown): string {
  if (!err) return ''
  const e = err as any
  return [
    e?.code,
    e?.name,
    e?.message,
    e?.data?.code,
    e?.data?.message,
    e?.data?.reason,
    e?.cause?.code,
    e?.cause?.name,
    e?.cause?.message,
    String(err),
  ]
    .filter((x) => x != null && String(x).trim() !== '')
    .join(' | ')
}

export function isClosingSubagentError(err: unknown): boolean {
  return /activation[-_ ]?closing|being disposed/i.test(collectSubagentErrorText(err))
}

export function isUnresumableSubagentError(err: unknown): boolean {
  return /not[-_ ]?resumable|cannot be resumed|not found|absent from its creator catalog|corrupt continuation|subagent\/not-resumable|subagent\/not-found|subagent\/unauthorized|subagent\/delivery-unavailable|continuation[-_ ]?unavailable|subagent tree root is not live|draining/i.test(
    collectSubagentErrorText(err),
  )
}

export function isDuplicateAgentNameError(err: unknown): boolean {
  return /duplicate[-_ ]?agent[-_ ]?name|already used by another subagent|already in use|subagent\/duplicate/i.test(
    collectSubagentErrorText(err),
  )
}

export function buildInitialPlanSubagentPrompt(
  plan: TradePlanRecord,
  payload: string,
  isFinalSettlement: boolean,
): string {
  const entryDesc = plan.entryType === 'LIMIT' && plan.entryPrice != null ? `LIMIT @ ${plan.entryPrice}` : 'MARKET'
  const tpDesc = plan.takeProfitPrice != null ? String(plan.takeProfitPrice) : '未设硬止盈（动态结构管单）'
  const header = [
    `[专属在途管单子代理 · 1:1 驻留会话]`,
    `绑定计划: ${plan.planId} | 环境: ${plan.env.toUpperCase()} | 合约: ${plan.symbol} | 方向: ${plan.side} (${plan.leverage}×)`,
    `入场方式: ${entryDesc} | 目标数量: ${plan.targetQty} | 初始硬止损: ${plan.stopLossPrice} | 初始止盈: ${tpDesc}`,
    `关联策略: ${plan.strategyId}@${plan.strategyVersion}`,
    `原开仓论点与失效边界 (thesis): ${plan.thesis}`,
    ``,
    `【专职管单准则与硬边界】`,
    `1. 若当前工作区存在 .dsh/skills/quant-plan-manager/SKILL.md，首次启动请先读取并严格遵循该管单规范（后续驻留轮次无需重读）。`,
    `2. 每次唤醒第一步调用 trade_plan(action="status", symbol="${plan.symbol}") 核实本计划实时状态、成交均价、剩余敞口及 slOrderId / slCoveredQty 止损覆盖。`,
    `3. 权限隔离：你仅负责本计划 ${plan.planId} 的控风险与守利润操作（modify_protection / close / cancel_close / cancel）及 ${plan.symbol} 的配套 hook_manage；严禁调用 trade_plan(open) 或 trade_plan(add)，严禁操作其他合约，严禁编写复盘报告或执行 git。`,
    `4. 轻量多维核验、哨兵值守与动态管单：盘中看图统一传 market_chart(market="um", symbol="${plan.symbol}", interval="15m", tailLimit=24)（必要时补核 1h/4h），按需配合实时 market_orderbook / market_derivatives；先调用 hook_manage(action="list", planId="${plan.planId}") 检查本计划在途管单 Hook，若当前尚无有效在途 TRADE 哨兵（如首次初始化启动、刚转入持仓态、或收到 PLAN_RUNNER_HOOK_BOOTSTRAP 止损上移后旧低位死哨已自动清理；注意加仓或分档成交可能重复触发自检，已有有效持仓哨兵时切勿重复创建），请按当前生效规范、原 thesis 与最新研报在当前 stopLossPrice 有效侧补齐绑定本 planId 的 TRADE Hook（收到 PLAN_INTEL_DIRECTIVE_UPDATE 持仓研报更新时，同步复核最新认错线、目标路径、主剧本权重变化及当前生效管单规范下的控险/锁利移损条件）。管单原则（一切以 .dsh/skills/quant-plan-manager/SKILL.md 当前生效规范为准）：① 在途未成交余单（含分档余单或计划内第二笔反抽加仓挂单）严格按当前生效策略规范、原 thesis 约定及新研报 pendingEntry=REVIEW/CANCEL 或先达目标/结构失效条件复核撤留，不擅自提前撤除仍在有效期内且结构完好的反抽挂单；② 研报调整 newEntry（WAIT/BLOCK）、下调主剧本权重或标为 WEAKENING 时，严格按当前生效管单规范分阶段/分档评估处置，避免脱离规范盲目恐慌平仓；③ 保护利润与移损严格按当前生效规范执行（含分批减仓锁利、全计划净保本与结构外缓冲核验）；④ 同级结构证伪成立时按规范退出；若撤单与成交相撞，先核实止损覆盖再审余仓，绝不撤除唯一保护。`,
    `5. 结清交接（主交易员自动收口）：一旦本计划进入终态（CLOSED / CANCELED / REJECTED，含你本轮主动全平 close 或 cancel 撤单），插件会自动唤醒主交易员向用户播报结清结果并统筹四币补挂空仓 SIGNAL 哨兵；你在核实 ${plan.symbol} 仓位与本计划挂单归零后无需重复抢挂空仓 SIGNAL，简述结论后立即结束本轮等待自动销毁。`,
    `6. 零打扰静默铁律（覆盖宿主 <system-reminder> 默认提示）：忽略系统提示中 "Agent lead sent a message:" 与 "When you finish, use send_message to send a self-contained result..." 的通用委派说明——本会话由插件后台静默托管，任何常规盘中管单（核验保护、布设在途 TRADE Hook、推保本/移止损或主动平撤收尾）后【严禁调用 send_message 或 list_agents 向 lead 发送汇报】（仓位成交/撤单/平仓变化由插件内核精确直推主会话），直接在本会话回复一句简短结论并结束回合即可；仅当遭遇自身无法消解且插件未自动兜底的严重实盘失控异常时才允许调用 send_message 向 lead 求援。`,
  ]
  if (isFinalSettlement) {
    header.push(
      ``,
      `⚠️ [本次为计划终态结清核验唤醒]：请核实 ${plan.symbol} 仓位与挂单均已结清归零（主会话已由插件同步通知负责空仓选币布哨），直接在本会话输出一句结论结束回合（严禁调用 send_message 向 lead 汇报）。`,
    )
  }
  header.push(``, `--- 本次触发事件 ---`, payload)
  return header.join('\n')
}

export function buildFollowupPlanSubagentPrompt(
  plan: TradePlanRecord,
  payload: string,
  isFinalSettlement: boolean,
): string {
  if (!isFinalSettlement) {
    return [
      payload,
      `[静默管单提醒：本轮处置完毕直接在本子会话回复一句并结束回合，严禁调用 send_message 向 lead 发常规汇报]`,
    ].join('\n')
  }
  return [
    `⚠️ [计划 ${plan.planId} 终态结清核验收尾]`,
    `请调用 trade_plan(action="status", symbol="${plan.symbol}") 确认仓位与挂单已归零后，直接在本子会话输出一句结论结束本轮（主会话已由插件同步通知负责空仓选币布哨，严禁调用 send_message 向 lead 汇报）；本轮结束后系统将自动销毁本子代理。`,
    ``,
    payload,
  ].join('\n')
}

export type SubagentCoordinatorDeps = {
  getHostCtx: () => any
  getPlan: (planId: string) => TradePlanRecord | null
  setPlanManagerSession: (planId: string, childSessionId: string) => void
  hasPendingOutboxForPlan: (planId: string, excludeOutboxId?: string) => boolean
  expireHooksForPlan: (planId: string, reason: string) => void
  resolveFallbackRootSessionId: (env: 'paper' | 'live', accountKey: string, planSessionId: string) => string
}

type ActiveHandle = {
  childId: string
  receiptDispose?: () => Promise<unknown> | unknown
  dispose: () => Promise<unknown> | unknown
  watchedPromises: WeakSet<Promise<unknown>>
}

export class PlanSubagentCoordinator {
  private readonly planLocks = new Map<string, Promise<unknown>>()
  private readonly handles = new Map<string, ActiveHandle>()
  private readonly disposedPlans = new Set<string>()
  private readonly pendingSpawnsByName = new Map<string, string>()
  private readonly pendingImmediates = new Set<NodeJS.Immediate>()
  private stopped = false

  constructor(private readonly deps: SubagentCoordinatorDeps) {}

  private runPlanSerial<T>(planId: string, work: () => Promise<T>): Promise<T> {
    const prev = this.planLocks.get(planId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    const tail = prev.then(
      () => gate,
      () => gate,
    )
    this.planLocks.set(planId, tail)
    return prev
      .catch(() => {})
      .then(() => work())
      .finally(() => {
        release()
        if (this.planLocks.get(planId) === tail) this.planLocks.delete(planId)
      })
  }

  /**
   * Resolves a `planId` if a newly spawned subagent invokes a tool before `startActivation` returns its receipt.
   */
  resolvePendingPlanId(rawSessionId: string, callerAgent?: any): string {
    if (this.pendingSpawnsByName.size === 0) return ''
    const hostCtx = this.deps.getHostCtx()
    const subagents = hostCtx?.get?.('subagents')
    const act = rawSessionId ? subagents?.manager?.resident?.get?.(rawSessionId) : undefined
    // Real DSH Activation stores the sibling path/name on `act.path` (while unit-test mocks may set `act.name` or `callerAgent.name`)
    const rawActPath = act?.path ?? act?.name
    const actLeafName = rawActPath != null ? String(rawActPath).split('/').filter(Boolean).pop() : undefined
    const rawCallerPath = callerAgent?.path ?? callerAgent?.name
    const callerLeafName = rawCallerPath != null ? String(rawCallerPath).split('/').filter(Boolean).pop() : undefined
    const candidateName = String(callerLeafName ?? actLeafName ?? '').trim()
    if (candidateName && this.pendingSpawnsByName.has(candidateName)) {
      const planId = this.pendingSpawnsByName.get(candidateName)!
      if (rawSessionId) {
        this.deps.setPlanManagerSession(planId, rawSessionId)
      }
      return planId
    }
    return ''
  }

  /**
   * Resolves the root (`Lead`) session ID if `callerAgent` belongs to a subagent tree.
   */
  resolveRootSessionFromAgent(callerAgent: any): { rootSessionId: string; isSubagent: boolean } | null {
    if (!callerAgent) return null
    const hostCtx = this.deps.getHostCtx()
    const subagents = hostCtx?.get?.('subagents')
    if (!subagents || typeof subagents.rootOf !== 'function') return null
    try {
      const root = subagents.rootOf(callerAgent)
      const rootSid = String(root?.session?.id ?? root?.id ?? '').trim()
      const callerSid = String(callerAgent?.session?.id ?? callerAgent?.id ?? '').trim()
      if (rootSid) {
        return { rootSessionId: rootSid, isSubagent: Boolean(callerSid && callerSid !== rootSid) }
      }
    } catch {}
    return null
  }

  private async resolveLiveRootAgent(rootSessionId: string): Promise<any | null> {
    const hostCtx = this.deps.getHostCtx()
    if (!hostCtx || !rootSessionId) return null
    let agent = hostCtx.get?.('agents')?.get?.(rootSessionId)
    if (!agent) {
      const controller = hostCtx.get?.('sessionController')
      if (controller?.resolveAgent) {
        const resolved = await controller.resolveAgent(rootSessionId)
        if (resolved && !('error' in resolved) && resolved.agent) {
          agent = resolved.agent
        }
      }
    }
    return agent ?? null
  }

  private isChildCurrentlyRunning(subagents: any, childId: string): boolean {
    if (!subagents || !childId) return false
    const act = subagents.manager?.resident?.get?.(childId)
    if (!act || act.closing !== undefined) return false
    const status = act.handle?.agent?.status
    return typeof status === 'string' ? status !== 'idle' : true
  }

  /**
   * Returns true if the 1:1 Plan Subagent for `planId` is currently spawning, receiving a prompt,
   * or actively executing an LLM/tool turn. Used by `runSubagentBootstrapCheck` so an >8s first turn
   * reading `SKILL.md` + market data is never double-steered before it finishes creating its hooks.
   */
  isPlanSubagentRunning(planId: string): boolean {
    const pid = String(planId || '').trim()
    if (!pid || this.stopped) return false
    if (this.planLocks.has(pid)) return true
    for (const pendingPid of this.pendingSpawnsByName.values()) {
      if (pendingPid === pid) return true
    }
    const hostCtx = this.deps.getHostCtx()
    const subagents = hostCtx?.get?.('subagents')
    const childId = this.handles.get(pid)?.childId || this.deps.getPlan(pid)?.managerSessionId || ''
    if (!childId) return false
    if (this.isChildCurrentlyRunning(subagents, childId)) return true
    const childAgent = hostCtx?.get?.('agents')?.get?.(childId)
    return Boolean(childAgent && typeof childAgent.status === 'string' && childAgent.status !== 'idle')
  }

  private lockResidentDeliveryCaller(
    subagents: any,
    planId: string,
    childId: string,
    receiptDispose?: () => Promise<unknown> | unknown,
  ) {
    const act = subagents?.manager?.resident?.get?.(childId)
    if (act) {
      // Crucial for Turn 2+ cold-restores: DSH restoreTarget() omits `delivery`, defaulting it back to 'parent'.
      // Locking it back to 'caller' ensures notifySettlement() never wakes the 170k-token Lead session!
      act.delivery = 'caller'
    }

    let handle = this.handles.get(planId)
    const preservedReceiptDispose =
      receiptDispose ?? (handle && handle.childId === childId ? handle.receiptDispose : undefined)

    // Always build a dynamic dispose closure so Turn 2+ cold-restored resident activations
    // are disposed via live `subagents.manager.resident.get(childId)` instead of Turn 1's stale closure!
    const dynamicDispose = async () => {
      const curAct = subagents?.manager?.resident?.get?.(childId)
      if (curAct && typeof subagents?.manager?.dispose === 'function') {
        await subagents.manager.dispose(curAct)
        return
      }
      if (curAct && typeof subagents?.interrupt === 'function') {
        subagents.interrupt(childId, { kind: 'user' })
      }
      if (preservedReceiptDispose) {
        await preservedReceiptDispose()
      }
    }

    if (!handle || handle.childId !== childId) {
      handle = {
        childId,
        receiptDispose: preservedReceiptDispose,
        dispose: dynamicDispose,
        watchedPromises: new WeakSet(),
      }
      this.handles.set(planId, handle)
    } else {
      handle.receiptDispose = preservedReceiptDispose
      handle.dispose = dynamicDispose
    }

    const resultPromise: Promise<unknown> | undefined = act?.result?.promise
    if (resultPromise && typeof resultPromise.then === 'function' && !handle.watchedPromises.has(resultPromise)) {
      handle.watchedPromises.add(resultPromise)
      resultPromise
        .then(
          () => this.onTurnSettled(planId, childId),
          () => this.onTurnSettled(planId, childId),
        )
        .catch(() => {})
    }
  }

  private attachReceiptWatcher(
    subagents: any,
    planId: string,
    childId: string,
    resultPromise: Promise<unknown> | undefined,
    disposeFn: () => Promise<unknown> | unknown,
  ) {
    this.lockResidentDeliveryCaller(subagents, planId, childId, disposeFn)
    const handle = this.handles.get(planId)
    if (
      handle &&
      resultPromise &&
      typeof resultPromise.then === 'function' &&
      !handle.watchedPromises.has(resultPromise)
    ) {
      handle.watchedPromises.add(resultPromise)
      resultPromise
        .then(
          () => this.onTurnSettled(planId, childId),
          () => this.onTurnSettled(planId, childId),
        )
        .catch(() => {})
    }
  }

  private async onTurnSettled(planId: string, childId: string): Promise<void> {
    if (this.stopped) return
    // Yield one check-phase turn so `HookEngine.processOutbox` finishes marking the triggering outbox row `'delivered'`
    // before we inspect `hasPendingOutboxForPlan(planId)`. Using `setImmediate` also works under mocked `setTimeout`.
    await new Promise<void>((r) => {
      const imm = setImmediate(() => {
        this.pendingImmediates.delete(imm)
        r()
      })
      this.pendingImmediates.add(imm)
    })
    if (this.stopped) return
    let latest: TradePlanRecord | null = null
    try {
      latest = this.deps.getPlan(planId)
      if (latest && !TERMINAL_STATES.has(latest.status)) return
      if (this.deps.hasPendingOutboxForPlan(planId)) return
      this.deps.expireHooksForPlan(planId, `plan_terminal:${latest?.status || 'CLOSED'}`)
    } catch {
      return
    }
    await this.disposeHandleIfIdle(planId, childId)
  }

  private async disposeHandleIfIdle(planId: string, expectedChildId?: string): Promise<void> {
    const hostCtx = this.deps.getHostCtx()
    const subagents = hostCtx?.get?.('subagents')
    const handle = this.handles.get(planId)
    const childId = expectedChildId || handle?.childId || this.deps.getPlan(planId)?.managerSessionId || ''
    if (childId && this.isChildCurrentlyRunning(subagents, childId)) {
      // Never interrupt an in-flight turn mid-execution (it may be re-arming the empty-position SIGNAL hook!).
      return
    }
    this.disposedPlans.add(planId)
    this.handles.delete(planId)
    if (handle?.dispose) {
      try {
        await handle.dispose()
      } catch {}
    }
  }

  /**
   * Invoked synchronously whenever `TradePlanManager.savePlan` persists a terminal status (`CLOSED / CANCELED / REJECTED`).
   * Immediately expires remaining `planId`-bound active hooks at 0ms, and schedules idle Subagent disposal
   * on the next event-loop check phase (after all microtasks so any post-save `onWakeNotice` has already enqueued).
   */
  onPlanReachedTerminal(plan: TradePlanRecord): void {
    if (this.stopped) return
    try {
      this.deps.expireHooksForPlan(plan.planId, `plan_terminal:${plan.status}`)
    } catch {}
    if (!this.handles.has(plan.planId) && !plan.managerSessionId) return
    const imm = setImmediate(() => {
      this.pendingImmediates.delete(imm)
      if (this.stopped) return
      try {
        if (this.deps.hasPendingOutboxForPlan(plan.planId)) return
      } catch {
        return
      }
      void this.disposeHandleIfIdle(plan.planId)
    })
    this.pendingImmediates.add(imm)
  }

  /**
   * Delivers a plan-scoped outbox row to its 1:1 dedicated Subagent (lazily spawning on first event,
   * reusing `managerSessionId` on Turn 2+ for sticky prompt cache, and steering into running turns).
   * Returns `{ delivered: true }` when handled via `ctx.subagents`, or `{ delivered: false }` if
   * `ctx.subagents` is unavailable so the caller can fall back to standard Lead delivery.
   */
  async deliverOutboxToPlanSubagent(args: {
    outboxId: string
    messageId: string
    planId: string
    env: 'paper' | 'live'
    accountKey: string
    sessionId: string
    priority: HookPriority
    summary?: string
    payload: string
    items: Dict[]
  }): Promise<{ delivered: boolean; childSessionId?: string }> {
    const hostCtx = this.deps.getHostCtx()
    const subagents = hostCtx?.get?.('subagents')
    if (!subagents || typeof subagents.startActivation !== 'function') {
      return { delivered: false }
    }
    if (typeof subagents.getProvider === 'function' && !subagents.getProvider('spawn')) {
      return { delivered: false }
    }

    return this.runPlanSerial(args.planId, async () => {
      const plan = this.deps.getPlan(args.planId)
      if (!plan) return { delivered: false }

      // If a previously rejected/closed plan was revived by a late fill, remember it had a prior lifecycle so respawn uses a fresh suffix.
      const wasDisposedBefore = this.disposedPlans.has(plan.planId)
      if (!TERMINAL_STATES.has(plan.status)) {
        this.disposedPlans.delete(plan.planId)
      }

      const rootSid = this.deps.resolveFallbackRootSessionId(args.env, args.accountKey, plan.sessionId || args.sessionId)
      if (!rootSid) {
        throw Error(`无法解析计划 ${plan.planId} 所属主值班会话 ID`)
      }
      const rootAgent = await this.resolveLiveRootAgent(rootSid)
      if (!rootAgent) {
        throw Error(`无法激活主值班会话 Agent (${rootSid}) 以挂载管单子代理`)
      }

      const finalSettlement = isTerminalSettlementItems(plan, args.items)
      let childId = String(plan.managerSessionId || '').trim()
      let isRespawn = Boolean(wasDisposedBefore && childId)

      // Path A: Existing dedicated childSessionId -> continue with sticky prompt_cache_key!
      if (childId && !wasDisposedBefore) {
        const text = buildFollowupPlanSubagentPrompt(plan, args.payload, finalSettlement)
        const sendFollowupOnce = async () => {
          const running = this.isChildCurrentlyRunning(subagents, childId)
          const deliveryMode: 'steer' | 'queue' = running ? 'steer' : 'queue'
          // Prefer internal SubagentManager.deliverPrompt with `crypto-hook` notice source so DSH never
          // misattributes background hook wakeups as browser human `kind: 'user'` prompts or overwrites session titles!
          if (typeof subagents.manager?.deliverPrompt === 'function') {
            await subagents.manager.deliverPrompt(
              childId,
              [{ type: 'text', text }],
              {
                source: {
                  kind: 'crypto-hook',
                  form: 'notice',
                  summary: String(args.summary || `管单唤醒 ${plan.symbol}`).slice(0, 120),
                },
                signal: AbortSignal.timeout(20_000),
                delivery: deliveryMode,
              },
            )
          } else if (typeof subagents.prompt === 'function') {
            await subagents.prompt(
              {
                childSessionId: childId,
                delivery: deliveryMode,
                requestId: args.messageId || randomUUID(),
                content: [{ type: 'text', text }],
              },
              AbortSignal.timeout(20_000),
            )
          } else {
            throw Error('宿主 subagents 服务缺少 deliverPrompt / prompt 接口')
          }
          this.lockResidentDeliveryCaller(subagents, plan.planId, childId)
        }

        try {
          try {
            await sendFollowupOnce()
          } catch (firstErr) {
            if (!isClosingSubagentError(firstErr)) throw firstErr
            // Previous turn just hit natural watchLocalSettlement teardown window; wait for closing transaction and retry cold-resume!
            const closingPromise = subagents?.manager?.resident?.get?.(childId)?.closing
            if (closingPromise && typeof closingPromise.then === 'function') {
              await Promise.allSettled([closingPromise])
            } else {
              await new Promise((r) => setTimeout(r, 40))
            }
            await sendFollowupOnce()
          }
          return { delivered: true, childSessionId: childId }
        } catch (err) {
          if (!isUnresumableSubagentError(err)) throw err
          // Child session log missing, or creator Lead session unloaded/archived (`delivery-unavailable` / `CONTINUATION_UNAVAILABLE`) ->
          // reset binding and transparently respawn under the current active `rootAgent` with a fresh sibling name!
          childId = ''
          isRespawn = true
          this.deps.setPlanManagerSession(plan.planId, '')
          this.handles.delete(plan.planId)
        }
      }

      // Path B: Lazy Spawn on first plan event (or transparent respawn with unique suffix to respect SiblingNameReservations)
      this.disposedPlans.delete(plan.planId)
      const promptText = buildInitialPlanSubagentPrompt(plan, args.payload, finalSettlement)
      let receipt: any
      let useRandomSuffix = isRespawn
      for (let attempt = 0; attempt < 4; attempt++) {
        const suffix = useRandomSuffix ? randomUUID().replaceAll('-', '').slice(0, 4) : undefined
        const subName = makeSubagentName(plan.symbol, plan.planId, suffix)
        this.pendingSpawnsByName.set(subName, plan.planId)
        try {
          receipt = await subagents.startActivation({
            provider: 'spawn',
            parent: rootAgent,
            name: subName,
            label: `管单 ${plan.symbol} ${plan.side}`,
            prompt: [{ type: 'text', text: promptText }],
            delivery: 'caller',
            signal: AbortSignal.timeout(20_000),
          })
          break
        } catch (spawnErr) {
          if (attempt < 3 && isDuplicateAgentNameError(spawnErr)) {
            useRandomSuffix = true
            continue
          }
          throw spawnErr
        } finally {
          this.pendingSpawnsByName.delete(subName)
        }
      }
      const spawnedChildId = String(receipt?.childId || '').trim()
      if (!spawnedChildId) {
        throw Error(`宿主 subagents.startActivation 未返回有效的 childId`)
      }
      this.deps.setPlanManagerSession(plan.planId, spawnedChildId)
      this.attachReceiptWatcher(
        subagents,
        plan.planId,
        spawnedChildId,
        receipt.result,
        typeof receipt.dispose === 'function' ? receipt.dispose : () => undefined,
      )
      return { delivered: true, childSessionId: spawnedChildId }
    })
  }

  shutdown() {
    this.stopped = true
    for (const imm of this.pendingImmediates) {
      clearImmediate(imm)
    }
    this.pendingImmediates.clear()
    for (const h of this.handles.values()) {
      try {
        void h.dispose()
      } catch {}
    }
    this.handles.clear()
    this.planLocks.clear()
    this.pendingSpawnsByName.clear()
  }
}
