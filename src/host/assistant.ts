import { detectLimit, requestLimits } from '../shared/requestLimits'
import { ExchangeError } from './catalog'
import pkg from '../../package.json' with { type: 'json' }
import { defaults, tradeSymbol, watchDefaults, market, symbol, msg, type Dict } from '../shared/model'
import { contractLimits, accountRows, readRules, rows, snapshot, check, type Gateway } from './rules'
import { Feeds, spotBase, umBase } from '../market/feeds'
import { analysis } from '../market/analysis'
import { Store, csv } from './store'
import { Alerts } from './alerts'
import { BinanceMcp } from './mcp'
import { NewsFeed } from './news'
import { LocalVault } from './vault'
import { notify } from './native'
import { Trades } from './trade'
import { SmartCloseEngine } from './smart'
import { venueFor, venues } from '../shared/orders'
import { ResultPages, resultLimit } from './results'
import { Research, researchTools } from './research'
import { FillRecorder } from './fillRecorder'
import { normalizeFill, type Fill } from '../research/ledger'
import { RiskGuard } from './riskGuard'
import {
  inferUmMarginAsset,
  LiveUmGateway,
  USD_STABLE_MARGIN_ASSETS,
  type UmExecutionPort,
} from './autoGateway'
import { PaperUmGateway } from './paperUm'
import { WorkspaceMirror } from './workspaceMirror'
import { TradePlanManager } from './tradePlan'
import { HookEngine } from './hooks'
import { PushNotifier } from './pushNotifier'

const recentLimit = 30

export function isTransientSnapshotError(err: unknown): boolean {
  if (!err) return false
  if ((err as any)?.localLimit || err instanceof ExchangeError || detectLimit(err)) return false
  const text = [
    (err as any)?.message,
    (err as any)?.code,
    (err as any)?.rawError,
    (err as any)?.cause?.message,
    (err as any)?.cause?.code,
    String(err),
  ]
    .filter(Boolean)
    .join(' ')
  if (
    /(-1003|\b429\b|\b418\b|限流|请求受限|冷却|\bUID\b|未授权|权限|地区限制|\b451\b|-2015|额外验证|-32042|无法核实实盘条件挂单)/i.test(
      text,
    )
  ) {
    return false
  }
  for (const candidate of [
    (err as any)?.status,
    (err as any)?.statusCode,
    (err as any)?.code,
    (err as any)?.httpStatus,
    (err as any)?.cause?.status,
    (err as any)?.cause?.code,
  ]) {
    const num = Number(candidate)
    if (num === 502 || num === 503 || num === 504) return true
  }
  return /(ECONNRESET|EPIPE|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|ERR_HTTP2_|before secure TLS connection|socket hang up|fetch failed|Request timed out|-32001|通信异常|请求超时|账户核验超时|\bHTTP (?:502|503|504)\b)/i.test(
    text,
  )
}
const labels: Dict = {
  open: '挂单',
  history: '订单',
  algoOpen: '条件单',
  fills: '成交',
  fees: '资金费',
  balances: '余额',
  positions: '持仓',
}

export function tradePlanSchema() {
  return {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: [
          'status',
          'open',
          'add',
          'modify_protection',
          'close',
          'cancel_close',
          'cancel',
          'reconcile',
          'list',
          'log_decision',
          'log_experiment',
          'list_decisions',
          'list_experiments',
        ],
      },
      planId: { type: 'string' },
      symbol: { type: 'string', description: '完整 U 本位交易对，如 BTCUSDT 或 BTCUSDC' },
      side: { type: 'string', enum: ['LONG', 'SHORT'] },
      entryType: { type: 'string', enum: ['LIMIT', 'MARKET'] },
      entryPrice: { type: 'number' },
      quantity: { type: ['number', 'string'] },
      quoteUsdt: { type: 'number', description: '按名义金额（USD 等值：USDT 或 USDC）换算数量' },
      marginUsdt: { type: 'number', description: '按初始保证金（USD 等值：USDT 或 USDC）换算数量' },
      riskUsdt: { type: 'number', description: '按单笔固定止损金额（USD 等值：USDT 或 USDC）换算数量' },
      closePct: { type: 'number', description: 'close 时可选分批减仓比例 (0, 100]，省略则全平当前剩余持仓' },
      leverage: { type: 'integer' },
      stopLossPrice: { type: 'number', description: 'open 时强制必填的止损触发价（标记价）' },
      takeProfitPrice: { type: 'number', description: '可选止盈触发价（标记价）' },
      execMode: {
        type: 'string',
        enum: ['LIMIT', 'MARKET', 'SMART_GTX', 'ZONE_LADDER', 'TRIGGER_BAND'],
        description:
          '量化执行模式：open 支持 LIMIT / MARKET / SMART_GTX（贴盘0bp动态追价） / ZONE_LADDER（区间梯队单） / TRIGGER_BAND（触发激活+目标均价带）；close 支持 MARKET / LIMIT / SMART_GTX',
      },
      worstPrice: {
        type: 'number',
        description: 'SMART_GTX 或 TRIGGER_BAND 模式下的最差可接受成交边界价（做多最高买价上限 / 做空最低卖价下限；平仓防守触发线）',
      },
      chaseWaitSec: {
        type: 'integer',
        description: 'SMART_GTX 动态贴盘追价每次等待间隔秒数（1..60，默认 3）',
      },
      maxChases: {
        type: 'integer',
        description: 'SMART_GTX 最大撤改追价次数（0..30，默认 5）',
      },
      iocFallback: {
        type: 'boolean',
        description: 'SMART_GTX 入场追满次数后若对手价仍在 worstPrice 内，是否用 IOC 限价锁上限扫单成交（默认 false）',
      },
      marketFallback: {
        type: 'boolean',
        description: 'close 使用 SMART_GTX 追价超时或跌破 worstPrice 时是否自动转市价兜底平仓（默认 true）',
      },
      cancelIf: {
        type: 'object',
        additionalProperties: true,
        description:
          '本地毫秒级（<50ms）自动撤单护栏：{ markAbove?, markBelow?, lastAbove?, lastBelow?, cross?: [{ symbol, markAbove?, markBelow?, lastAbove?, lastBelow? }] }',
      },
      trigger: {
        type: 'object',
        additionalProperties: true,
        description:
          '触发动态建仓配置：{ mode?: "SWEEP_RECLAIM"|"BREAKOUT", armZone?: [low, high], triggerPrice, priceSource?: "last"|"mark", requireNonToxic?: boolean }',
      },
      entryBand: {
        type: 'object',
        additionalProperties: true,
        description:
          '触发后均价带执行配置：{ worstPrice, targetAvgPrice?, execMode?: "SMART_GTX"|"LIMIT_IOC"|"LIMIT_GTC", chaseWaitSec?, maxChases?, iocFallback? }',
      },
      entryZone: {
        type: 'object',
        additionalProperties: true,
        description:
          'OB/FVG 区间分档梯队挂单：{ low, high, slices?: 1..4, skew?: "deep_heavy"|"equal"|"front_heavy"|"target_avg", targetAvgPrice? }',
      },
      toxicityShield: {
        anyOf: [{ type: 'boolean' }, { type: 'object', additionalProperties: true }],
        description:
          'VPIN 瀑布毒性流自动避险护盾：默认对被动 LIMIT / ZONE_LADDER 开启（高毒性急杀贴近挂单时 <50ms 自动暂撤防接飞刀，企稳自动重挂）',
      },
      type: { type: 'string', enum: ['MARKET', 'LIMIT', 'SMART_GTX'], description: 'close 主动平仓时的委托类型，默认 MARKET' },
      closeType: { type: 'string', enum: ['MARKET', 'LIMIT', 'SMART_GTX'] },
      price: { type: 'number', description: 'close 使用 LIMIT 限价平仓时的委托价' },
      closePrice: { type: 'number' },
      timeInForce: { type: 'string', enum: ['GTC', 'IOC', 'FOK', 'GTX'] },
      unfilledTimeoutSec: { type: 'integer', description: '限价入场超时自动撤单秒数，默认 1800' },
      wakeOnFill: { type: 'boolean', description: '成交且本地挂妥止损后是否唤醒会话，默认 true' },
      strategyId: { type: 'string' },
      strategyVersion: { type: 'string' },
      thesis: { type: 'string', description: '入场依据与认错失效条件' },
      decision: {
        type: 'string',
        enum: ['skip', 'watch', 'cancel_plan', 'early_exit', 'note', 'add', 'partial_close'],
      },
      reason: { type: 'string' },
      marketSnapshot: { type: 'object', additionalProperties: true },
      candidateVersion: { type: 'string' },
      baseVersion: { type: 'string' },
      hypothesis: { type: 'string' },
      inSampleMetrics: { type: 'object', additionalProperties: true },
      outOfSampleMetrics: { type: 'object', additionalProperties: true },
      paperMetrics: { type: 'object', additionalProperties: true },
      verdict: { type: 'string' },
      notes: { type: 'string' },
      afterSeq: { type: 'integer' },
      closedAfter: { type: 'integer', description: 'list 时按平仓时间戳 closedAt > closedAfter 增量筛选复盘样本' },
      closedAfterPlanId: {
        type: 'string',
        description: 'list 时与 closedAfter 配合用于同毫秒结清计划的确定性复盘分页游标',
      },
      activeOnly: { type: 'boolean' },
      limit: { type: 'integer' },
    },
    required: ['action'],
    additionalProperties: false,
  }
}

export function hookManageSchema() {
  return {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['create', 'list', 'get', 'pause', 'resume', 'remove', 'dry_run'] },
      id: { type: 'string' },
      planId: {
        type: 'string',
        description:
          '可选绑定指定在途交易计划 ID（命中后直投该计划专属驻留管单 Subagent 零排队并发处理，计划结清时自动过期；空仓 SIGNAL 监控请省略或传空字符串归属主会话）',
      },
      kind: { type: 'string', enum: ['order', 'price', 'indicator', 'dsl'] },
      symbol: { type: 'string' },
      interval: { type: 'string' },
      priority: { type: 'string', enum: ['CRITICAL', 'TRADE', 'SIGNAL', 'RESEARCH'] },
      onBarClose: { type: 'boolean' },
      once: { type: 'boolean' },
      cooldownSec: { type: 'number' },
      expiresInSec: { type: 'number' },
      prompt: { type: 'string', description: '唤醒会话时附带的行动备忘指令' },
      spec: {
        anyOf: [
          { type: 'object', additionalProperties: true },
          { type: 'array', items: { type: 'object', additionalProperties: true } },
        ],
        description: '触发条件结构：支持对象（如 { all: [...] }）或直接传入顶层规则数组 Rule[]；也可附带可选 episode 事件时间序列取证配置',
      },
      episode: {
        type: 'object',
        additionalProperties: true,
        description:
          '可选事件时间序列取证配置（按连续成交世代记录进区->区内同向吸收->收回/先撤销密封证据链，仅取证不代下单）：{ opportunityKey?, side: "LONG"|"SHORT", sweepZone: [low, high], reclaimPrice, worstPrice?, cancelPrice?, targetCancelPrice?, priceSource?: "last"|"mark" }',
      },
      status: { type: 'string' },
      sessionId: { type: 'string' },
      allEnvs: { type: 'boolean' },
    },
    required: ['action'],
    additionalProperties: false,
  }
}

export class Assistant {
  store = new Store()
  private limits = requestLimits(this.store)
  private statsTimer = setInterval(() => this.limits.flush(), 60_000).unref()
  pages = new ResultPages(this.store)
  feed = new Feeds(this.store)
  vault = new LocalVault(this.store)
  api = new BinanceMcp(this.vault)
  news = new NewsFeed(this.vault)
  alerts = new Alerts(this.store, this.feed, notify)
  trades = new Trades(this.api, this.store)
  smart = new SmartCloseEngine(this.api, this.store, () => this.liveUm.smartHedgeMode())
  research = new Research(this.store, () =>
    this.api.ready ? this.store.ledgerAccount(this.api.account) : '',
  )
  recorder = new FillRecorder(
    this.api,
    this.research,
    this.store,
    () => this.stopped,
    (asset) => {
      const a = String(asset || '').trim().toUpperCase()
      for (const pair of [`${a}USDT`, `${a}USDC`]) {
        const mk = Number(this.feed.currentMark(pair)?.markPrice ?? 0)
        if (Number.isFinite(mk) && mk > 0) return mk
        const umPx = Number(this.feed.item('um', pair)?.price ?? 0)
        if (Number.isFinite(umPx) && umPx > 0) return umPx
        const spPx = Number(this.feed.item('spot', pair)?.price ?? 0)
        if (Number.isFinite(spPx) && spPx > 0) return spPx
      }
      return 0
    },
  )
  risk = new RiskGuard(this.store)
  mirror = new WorkspaceMirror(this.store, () => this.risk.config.workspacePath)
  paperUm = new PaperUmGateway(this.store, this.feed)
  liveUm = new LiveUmGateway(this.api, this.store, this.feed, this.risk)
  readonly resolveUmPort = (env?: 'paper' | 'live'): UmExecutionPort => {
    const target = env ?? (this.risk.config.mode === 'live' ? 'live' : 'paper')
    return target === 'live' ? this.liveUm : this.paperUm
  }
  plans = new TradePlanManager(this.store, this.risk, this.mirror, this.resolveUmPort)
  push = new PushNotifier(this.store)
  hooks = new HookEngine(
    this.store,
    this.feed,
    this.risk,
    this.plans,
    this.mirror,
    this.resolveUmPort,
    notify,
  )
  private lastFallbackReconcile = 0
  private lastRoutineReconcile = 0
  private lastPolicyHeartbeat = 0
  private hadStream = false
  private spotAccountCache: {
    account: string
    ts: number
    balances: Dict[]
    inFlight?: Promise<Dict>
  } | null = null
  private interval = setInterval(() => {
    try {
      this.alerts.tick()
    } catch {}
    void this.paperUm.tick().catch(() => {})
    const connected = Boolean(this.recorder.state.stream)
    const reconnected = connected && !this.hadStream && this.risk.config.mode === 'live'
    this.hadStream = connected
    this.plans.setStreamConnected(connected)
    void this.hooks.tick().catch(() => {})
    const now = Date.now()
    if (now - this.lastPolicyHeartbeat >= 60_000) {
      this.lastPolicyHeartbeat = now
      this.mirror?.syncRuntimePolicy?.(this.risk.config, now)
    }
    const liveRateLimited = this.risk.config.mode === 'live' && this.api.isRateLimited(now, 'futures_usds')
    if (this.risk.config.mode === 'live' && this.api.ready && !this.recorder.state.stream && !liveRateLimited) {
      // P1-9: 15s fallback polling when private stream is disconnected and active trade duty exists;
      // 60s low-frequency fallback when completely flat with zero active plans, handoffs, or order hooks.
      const fallbackIntervalMs = this.hasActiveLiveTradeDuty() ? 15_000 : 60_000
      if (now - this.lastFallbackReconcile >= fallbackIntervalMs) {
        this.lastFallbackReconcile = now
        this.lastRoutineReconcile = now
        void this.plans.reconcileActiveEnv().catch(() => {})
        void this.hooks.pollActiveOrderHooks().catch(() => {})
      }
    } else if (
      this.risk.config.mode !== 'manual' &&
      !liveRateLimited &&
      (this.risk.config.mode === 'paper' || this.api.ready) &&
      (reconnected ||
        now - this.lastRoutineReconcile >= (this.risk.config.mode === 'live' ? 120_000 : 30_000))
    ) {
      // P0-9: Continuous health-check reconciliation even while private stream is connected
      this.lastRoutineReconcile = now
      void this.plans.reconcileActiveEnv().catch(() => {})
    }
    void this.plans.tick().catch(() => {})
  }, 2500)
  private stopped = false

  hasActiveLiveTradeDuty(): boolean {
    const uid =
      this.risk.config.boundLiveUid || (this.api.account ? this.store.uid(this.api.account) : '') || 'unbound'
    const liveAccKey = 'live:uid:' + uid
    if (this.plans.getUnfinishedPlanSummary('live', liveAccKey).total > 0) return true
    try {
      const foreignRow = this.store.db
        .prepare(`SELECT 1 AS x FROM quant_foreign_positions WHERE account_key=? LIMIT 1`)
        .get(liveAccKey) as { x?: number } | undefined
      if (foreignRow?.x) return true
    } catch {}
    if (
      this.hooks
        ?.listHooks?.({ env: 'live', accountKey: liveAccKey, status: 'active' })
        ?.some((h) => h.kind === 'order')
    ) {
      return true
    }
    if (this.smart?.list?.()?.some((t) => t.active)) return true
    return false
  }

  constructor() {
    this.plans.setMicrostructureProvider((sym, now) => this.feed.micro.snapshot('um', sym, now))
    this.feed.onRealtimeTick = (ev) => {
      if (ev.market === 'um') {
        this.plans.onRealtimeQuoteTick(
          ev.symbol,
          {
            markPrice: ev.markPrice,
            lastPrice: ev.lastPrice,
            bidPrice: ev.bidPrice,
            askPrice: ev.askPrice,
          },
          ev.ts,
        )
        this.hooks?.onRealtimeTick?.(ev)
      }
    }
    this.feed.setPriorityUmSymbolsProvider(() => {
      const syms = new Set<string>(this.risk.config.symbolWhitelist)
      try {
        const env = this.risk.config.mode === 'live' ? 'live' : 'paper'
        const accKey =
          env === 'live'
            ? 'live:uid:' + (this.risk.config.boundLiveUid || 'unbound')
            : 'paper:default'
        for (const p of this.plans.listPlans({ env, accountKey: accKey, activeOnly: true, limit: 100 })) {
          if (p.symbol) syms.add(p.symbol)
          for (const c of p.execPolicy?.cancelIf?.cross ?? []) {
            if (c.symbol) syms.add(c.symbol)
          }
        }
        for (const h of this.hooks?.listHooks?.({ env, accountKey: accKey, status: 'active', limit: 100 }) ?? []) {
          if (h.symbol) syms.add(h.symbol)
        }
      } catch {}
      return syms
    })
    const savedOauth = this.store.get<Dict | null>('oauthConfig', null)
    if (savedOauth) {
      try {
        this.api.configureOauth(savedOauth)
      } catch {}
    }
    this.paperUm.onOrderEvent = (ev) => {
      void this.plans.handleOrderEvent(ev).catch(() => {})
      try {
        this.hooks.handleOrderEvent(ev)
      } catch {}
    }
    this.paperUm.onReset = () => {
      this.plans.abortPaperPlansOnReset()
      this.hooks.expirePaperOrderHooksOnReset()
    }
    this.recorder.onOrderEvent = (ev) => {
      this.displayReads?.clear()
      const fill = ev.executionType === 'TRADE' || ev.status === 'FILLED' || ev.status === 'PARTIALLY_FILLED'
      const symbols = ev.symbol ? [ev.symbol] : []
      if (fill) this.liveUm.invalidateIncomeCache(symbols)
      else this.liveUm.invalidateAccount(symbols)
      this.plans.notifyLiveStreamActivity({
        accountKey: ev.accountKey,
        symbols,
        reason: fill ? 'TRADE' : ev.status,
        orderEvent: true,
      })
      void this.plans.handleOrderEvent(ev).catch(() => {})
      try {
        this.hooks.handleOrderEvent(ev)
      } catch {}
    }
    this.recorder.onAccountUpdate = (ev) => {
      this.displayReads?.clear()
      if (ev?.reason === 'MULTI_ASSETS_MODE_CHANGE' || ev?.reason === 'ACCOUNT_CONFIG_UPDATE') {
        const uid = this.api.account ? this.store.uid(this.api.account) : ''
        this.liveUm.invalidateCaches()
        if (uid && typeof ev.multiAssetsMargin === 'boolean') {
          this.liveUm.setCachedMultiAssetsMode(uid, ev.multiAssetsMargin)
        }
      } else {
        // ACCOUNT_UPDATE carries positions/balances. Order changes arrive via the order stream.
        this.liveUm.invalidateIncomeCache(ev.symbols, !ev.symbols.length)
      }
      this.plans.notifyLiveStreamActivity(ev)
      if (ev?.balanceDeltas?.length) {
        for (const d of ev.balanceDeltas) {
          try {
            this.push.handleAccountCashflow({
              accountKey: ev.accountKey,
              reason: ev.reason,
              eventTime: ev.eventTime,
              asset: d.asset,
              balanceChange: d.balanceChange,
              walletBalance: d.walletBalance,
            })
          } catch {}
        }
      }
    }
    this.plans.onWakeNotice = (notice) => this.hooks.enqueuePlanNotice(notice)
    this.plans.onPlanTerminal = (plan) => this.hooks.handlePlanTerminal(plan)
    this.plans.onPlanLifecycleBootstrap = (plan, phase) => this.hooks.scheduleSubagentBootstrapCheck(plan.planId, phase)
    this.plans.onPlanProtectionModified = (plan) => this.hooks.scheduleRunnerHookHealthCheck(plan.planId, 16_000)
    this.plans.onAlert = (text) => notify(text)
    this.plans.onPushEvent = (ev) => {
      try {
        this.push.handlePlanEvent(ev)
      } catch {}
    }

    this.api.onAccountUID = (account, uid) => {
      if (this.store.uid(account)) return
      this.store.bindUID(account, uid)
      if (this.store.ledgerAccount(account) !== account) {
        this.research.switchAccount()
        this.recorder.stop()
        this.recorder.start()
      }
      if (this.risk.config.mode === 'live') {
        void this.plans.reconcileActiveEnv().catch(() => {})
      }
    }
    this.api.useLimits(this.limits)
    this.api.onFailure = (record) => this.store.failure(record)
    let lastAccount = ''
    this.api.onReady = () => {
      if (lastAccount !== this.api.account) {
        this.displayReads?.clear()
        this.spotAccountCache = null
        this.liveUm.invalidateCaches()
        this.research.switchAccount()
      }
      const grant = this.api.account
      if (!this.store.uid(grant)) {
        void (async () => {
          for (const [tool, args] of [
            ['futures_usds.accountInformationV3', {}],
            ['wallet.accountInfo', {}],
            ['spot.getAccount', { omitZeroBalances: true }],
          ] as const) {
            if (this.stopped || this.api.account !== grant || this.store.uid(grant)) break
            if (!this.api.catalog.entries.has(tool)) continue
            await this.api.read(tool, args).catch(() => {})
          }
        })().finally(() => {
          if (!this.stopped && this.api.account === grant) {
            this.recorder.start()
            if (this.risk.config.mode === 'live') void this.plans.reconcileActiveEnv().catch(() => {})
          }
        })
      } else {
        this.recorder.start()
        if (this.risk.config.mode === 'live') void this.plans.reconcileActiveEnv().catch(() => {})
      }
      lastAccount = this.api.account
      void this.smart.checkInterrupted()
    }
    this.trades.startTask = (d) => this.smart.start(d)
    this.trades.locked = (d) => this.smart.locked(d)
  }

  private async spotBalances(): Promise<Dict> {
    const account = this.api.account
    const cached = this.spotAccountCache?.account === account ? this.spotAccountCache : null
    if (cached && cached.ts > 0 && Date.now() - cached.ts < 20_000) {
      requestLimits(this.store).count('hit')
      return { balances: cached.balances }
    }
    if (cached?.inFlight) {
      requestLimits(this.store).count('merged')
      return cached.inFlight
    }
    const entry = {
      account,
      ts: cached?.ts ?? 0,
      balances: cached?.balances ?? [],
      inFlight: undefined as Promise<Dict> | undefined,
    }
    this.spotAccountCache = entry
    entry.inFlight = (async () => {
      try {
        const data = await this.api.read('spot.getAccount', { omitZeroBalances: true })
        check(this.spotAccountCache === entry && this.api.account === account, '账户状态已更新')
        entry.balances = rows(data, ['balances'])
        entry.ts = Date.now()
        return { balances: entry.balances }
      } catch (e) {
        if (
          this.spotAccountCache === entry &&
          this.api.account === account &&
          entry.ts > 0 &&
          Date.now() - entry.ts < 900_000
        ) {
          return {
            balances: entry.balances,
            staleAccountNotice: this.api.isRateLimited?.(Date.now(), 'spot')
              ? '币安现货 MCP 通道限流冷却中，暂显示上次缓存余额'
              : '账户更新失败，暂显示上次缓存余额',
          }
        }
        if (this.spotAccountCache === entry) this.spotAccountCache = null
        throw e
      } finally {
        entry.inFlight = undefined
      }
    })()
    return entry.inFlight
  }

  private displayReads?: Map<string, Promise<any>>
  // Display only. Trade validation continues to call the original gateway.
  private displayGateway(): Gateway {
    const api = this.api
    const pending = (this.displayReads ??= new Map())
    return {
      get account() {
        return api.account
      },
      catalog: api.catalog,
      writable: api.writable,
      invoke: api.invoke.bind(api),
      read: (name, args = {}, ms) => {
        const key = JSON.stringify([api.account, name, args, ms])
        const existing = pending.get(key)
        if (existing) {
          requestLimits(this.store).count('merged')
          return existing
        }
        const task = api.read(name, args, ms).finally(() => {
          if (pending.get(key) === task) pending.delete(key)
        })
        pending.set(key, task)
        return task
      },
    }
  }

  async account(v: Dict, display = false) {
    const m = v.market === 'cm' ? 'cm' : market(v.market),
      s = v.symbol ? tradeSymbol(m, String(v.symbol).trim()) : undefined
    if (['history', 'fills'].includes(v.kind)) check(s, '查询历史订单或成交必须提供完整交易对 symbol')
    if (v.kind === 'algoOpen') check(m === 'um', '独立条件单查询仅支持 U 本位')
    if (v.kind === 'fees') check(m !== 'spot', '资金费仅支持合约')
    if (!this.api.account) throw Error('请先连接 Agentic 子账户')
    const account = this.api.account
    const kinds = v.kind ? [v.kind] : m !== 'spot' ? ['balances', 'positions'] : ['balances']
    const data: Dict = { errors: {}, account, ts: Date.now() }
    await Promise.all(
      kinds.map(async (kind) => {
        if (!Object.hasOwn(labels, kind)) throw Error('不支持的查询')
        try {
          const spot = display && m === 'spot' && kind === 'balances' ? await this.spotBalances() : undefined
          if (spot?.staleAccountNotice) data.staleAccountNotice = spot.staleAccountNotice
          let rows: Dict[] =
            spot?.balances ?? (await accountRows(display ? this.displayGateway() : this.api, m, kind, s))
          if (this.stopped || this.api.account !== account) throw Error('授权已切换')
          if (s && kind !== 'balances') rows = rows.filter((r) => r.symbol === s)
          if (kind === 'balances')
            rows = rows.filter((r) => Number(r.free ?? r.balance ?? r.walletBalance) || Number(r.locked))
          if (kind === 'positions') rows = rows.filter((r) => Number(r.positionAmt ?? r.quantity))
          if (['history', 'fills', 'fees'].includes(kind))
            this.store.saveHistory(labels[kind], m, rows, account)
          if (m === 'um' && kind === 'fills')
            this.recorder.accept(rows.map(normalizeFill).filter((x): x is Fill => !!x))
          data[kind] = rows
        } catch (e) {
          data.errors[kind] = msg(e)
        }
      }),
    )
    return data
  }

  async dispatchTradePlan(
    v: Dict,
    meta: { sessionId?: string; modelId?: string; callerAgent?: any } = {},
  ): Promise<any> {
    const action = String(v.action || 'status').trim()
    const rawSid = String(meta.sessionId || '').trim()
    const caller = this.hooks?.resolveCallerIdentity
      ? this.hooks.resolveCallerIdentity(meta.sessionId, meta.callerAgent)
      : {
          rawSessionId: rawSid,
          rootSessionId: rawSid,
          isSubagent: false,
          boundPlan: null,
        }
    if (!['list', 'list_decisions', 'list_experiments'].includes(action)) {
      if (!caller.isSubagent && caller.rootSessionId) {
        this.hooks?.noteActiveSession?.(caller.rootSessionId)
      } else if (caller.isSubagent && caller.rootSessionId && !this.store?.get?.<string>('lastActiveSession:any', '')) {
        this.hooks?.noteActiveSession?.(caller.rootSessionId)
      }
    }
    if (caller.boundPlan) {
      if (action === 'open' || action === 'add') {
        throw Error(
          `权限拦截：专属管单子代理仅负责已绑定计划 ${caller.boundPlan.planId} (${caller.boundPlan.symbol}) 的在途风险与止盈管理，严禁调用 trade_plan(${action}) 开新仓或顺势加仓；新开仓与加仓须由主值班会话统筹决策。`,
        )
      }
      if (action === 'log_experiment') {
        throw Error('权限拦截：专属管单子代理严禁调用 trade_plan(log_experiment)。')
      }
      if (action === 'modify_protection' || action === 'close' || action === 'cancel_close' || action === 'cancel') {
        const reqPlanId = v.planId != null ? String(v.planId).trim() : ''
        if (reqPlanId && reqPlanId !== caller.boundPlan.planId) {
          throw Error(
            `权限拦截：专属管单子代理仅绑定计划 ${caller.boundPlan.planId} (${caller.boundPlan.symbol})，严禁越权操作其他计划 ${reqPlanId}。`,
          )
        }
        const reqSym = v.symbol != null ? String(v.symbol).trim().toUpperCase() : ''
        if (reqSym && reqSym !== caller.boundPlan.symbol) {
          throw Error(
            `权限拦截：专属管单子代理仅绑定合约 ${caller.boundPlan.symbol}，严禁越权操作其他合约 ${reqSym}。`,
          )
        }
        v = { ...v, planId: caller.boundPlan.planId }
      } else if (action === 'log_decision') {
        const reqSym = v.symbol != null ? String(v.symbol).trim().toUpperCase() : caller.boundPlan.symbol
        if (reqSym !== caller.boundPlan.symbol) {
          throw Error(
            `权限拦截：专属管单子代理仅允许记录绑定合约 ${caller.boundPlan.symbol} 的管单决策（拒绝记录 ${reqSym}）。`,
          )
        }
        v = { ...v, symbol: caller.boundPlan.symbol, planId: caller.boundPlan.planId }
        meta = { ...meta, sessionId: caller.rootSessionId || meta.sessionId }
      }
    }
    const cfg = this.risk.config
    switch (action) {
      case 'status': {
        if (cfg.mode === 'manual') {
          return {
            authMode: 'manual',
            autonomousEnabled: false,
            riskConfig: cfg,
            message: '当前处于「手动确认」模式，AI 自主交易已关闭。可在侧栏「设置」中切换至模拟盘 (Paper) 或实盘 (Live)。',
          }
        }
        const port = this.resolveUmPort()
        const targetSym = v.symbol ? String(v.symbol) : undefined
        let snap
        try {
          snap = await port.getAccountSnapshot(targetSym)
        } catch (e) {
          const rateLimited =
            port === this.liveUm && Boolean((this.api as any).isRateLimited?.(Date.now(), 'futures_usds'))
          if (this.stopped || rateLimited || !isTransientSnapshotError(e)) throw e
          await new Promise((resolve) => setTimeout(resolve, 350))
          if (
            this.stopped ||
            (port === this.liveUm && Boolean((this.api as any).isRateLimited?.(Date.now(), 'futures_usds')))
          ) {
            throw e
          }
          snap = await port.getAccountSnapshot(targetSym)
        }
        const activePlans = this.plans.listPlans({
          env: port.env,
          accountKey: port.accountKey(),
          activeOnly: true,
        })
        const dailyLossTriggered = this.risk.isDailyLossTriggered(snap.dailyNetPnlUsdt)
        const circuitBroken = this.risk.isCircuitBroken(snap.dailyNetPnlUsdt, port.env)
        const riskAdvisory =
          port.env === 'paper' && dailyLossTriggered
            ? `[模拟盘日亏复盘提醒] 当日累计净盈亏 ${snap.dailyNetPnlUsdt.toFixed(2)} USDT 已触及复盘阈值 -${cfg.maxDailyLossUsdt} USDT（模拟培养模式未锁盘，请先深度复盘亏损原因后再决定后续操作）`
            : undefined
        let marginModeNotice: string | undefined
        if (port.env === 'live' && snap.multiAssetsMargin === false && snap.assets && cfg.symbolWhitelist.length > 0) {
          const reqAssets = [...new Set(cfg.symbolWhitelist.map((s) => inferUmMarginAsset(s)))]
          const reqAvail = reqAssets.reduce((acc, a) => acc + Number(snap.assets?.[a]?.availableBalance ?? 0), 0)
          const fundedOthers = Object.values(snap.assets).filter(
            (a) =>
              !reqAssets.includes(a.asset) &&
              USD_STABLE_MARGIN_ASSETS.has(a.asset) &&
              a.availableBalance > 0.01,
          )
          if (reqAvail <= 0 && fundedOthers.length > 0) {
            const otherText = fundedOthers.map((a) => `${a.availableBalance.toFixed(2)} ${a.asset}`).join('、')
            marginModeNotice = `当前账户处于单资产保证金模式，白名单合约（${cfg.symbolWhitelist.join(', ')}）所需保证金 ${reqAssets.join('/')} 可用为 0，而账户可用资金位于 ${otherText}。请将白名单改为对应计价合约（如 BTCUSDC, ETHUSDC）或在币安开启联合保证金模式。`
          }
        }
        return {
          authMode: cfg.mode,
          autonomousEnabled: !cfg.paused,
          circuitBroken,
          dailyLossTriggered,
          ...(riskAdvisory ? { riskAdvisory } : {}),
          ...(marginModeNotice ? { marginModeNotice } : {}),
          riskConfig: cfg,
          account: snap,
          activePlans,
        }
      }
      case 'open':
        return this.plans.openPlan(v, meta)
      case 'add':
        return this.plans.addPlan(v, meta)
      case 'modify_protection':
        return this.plans.modifyProtection(v)
      case 'close':
        return this.plans.closePlan(v, { isLeadCaller: Boolean(!caller.isSubagent && caller.rootSessionId) })
      case 'cancel_close':
        return this.plans.cancelCloseOrder(v)
      case 'cancel':
        return this.plans.cancelPlan(v, { isLeadCaller: Boolean(!caller.isSubagent && caller.rootSessionId) })
      case 'reconcile':
        return this.plans.reconcileActiveEnv()
      case 'list': {
        const env = cfg.mode === 'live' ? 'live' : 'paper'
        const accountKey = env === 'live' ? 'live:uid:' + (cfg.boundLiveUid || 'unbound') : 'paper:default'
        return this.plans.listPlans({
          env,
          accountKey,
          activeOnly: Boolean(v.activeOnly),
          symbol: v.symbol ? String(v.symbol) : undefined,
          closedAfter: v.closedAfter != null ? Number(v.closedAfter) : undefined,
          closedAfterPlanId: v.closedAfterPlanId ? String(v.closedAfterPlanId) : undefined,
          limit: v.limit ? Number(v.limit) : 50,
        })
      }
      case 'log_decision':
        return this.plans.logDecision(v, meta)
      case 'log_experiment':
        return this.plans.logExperiment(v, meta)
      case 'list_decisions':
        return this.plans.listDecisions({
          afterSeq: v.afterSeq != null ? Number(v.afterSeq) : undefined,
          symbol: v.symbol ? String(v.symbol) : undefined,
          limit: v.limit != null ? Number(v.limit) : undefined,
        })
      case 'list_experiments':
        return this.plans.listExperiments({
          afterSeq: v.afterSeq != null ? Number(v.afterSeq) : undefined,
          strategyId: v.strategyId ? String(v.strategyId) : undefined,
          limit: v.limit != null ? Number(v.limit) : undefined,
        })
      default:
        throw Error('未知 trade_plan 动作: ' + action)
    }
  }

  async query(
    op: string,
    v: Dict = {},
    meta: { sessionId?: string; modelId?: string; callerAgent?: any } = {},
  ): Promise<any> {
    const args = { market: 'um', ...v }
    if (Object.hasOwn(researchTools, op)) return this.research.dispatch(op, args)
    switch (op) {
      case 'market_overview':
      case 'market_scanner':
        return this.feed.overview(args)
      case 'market_chart': {
        const { bars, ...status } = await this.feed.chart(args)
        const { values, levels, regime, last, forming } = analysis(bars)
        const rawLimit = v.tailLimit != null ? Number(v.tailLimit) : NaN
        const tail =
          Number.isFinite(rawLimit) && rawLimit >= 1
            ? bars.slice(-Math.min(bars.length, Math.trunc(rawLimit)))
            : bars
        return {
          ...status,
          symbol: v.symbol,
          interval: v.interval || '15m',
          market: args.market,
          values,
          regime,
          levels,
          last,
          forming,
          totalBars: bars.length,
          tail,
        }
      }
      case 'market_orderbook':
        return this.feed.book(args)
      case 'market_derivatives':
        return this.feed.derivatives(args)
      case 'market_news':
        return this.news.list(v)
      case 'account_overview':
        return this.account({ ...args, kind: undefined })
      case 'account_orders':
        return this.account({ ...args, kind: v.kind || 'open' })
      case 'hook_manage':
        return this.hooks.manage(v, meta.sessionId, meta.callerAgent)
      case 'trade_plan':
        return this.dispatchTradePlan(v, meta)
      case 'tool_search': {
        await this.api.ensureAuthorization()
        if (v.query && this.api.catalog.entries.has(v.query))
          return { tools: [this.api.catalog.get(v.query)] }
        const { query, category, cursor } = v
        return this.api.search({ query, category, cursor })
      }
      case 'tool_execute': {
        if (this.api.account) await this.api.ensureAuthorization()
        const name = String(v.toolName)
        const t = this.api.catalog.get(name)
        check(!t.internal, '未开放此工具')
        if (t.readOnly && v.confirm !== true && v.sizing == null) {
          return this.api.read(name, v.arguments ?? {})
        }
        const draft = v.sizing
          ? await this.trades.sized(name, v.arguments ?? {}, v.sizing)
          : this.trades.draft(name, v.arguments ?? {})
        return {
          pendingCard: draft.id,
          toolName: name,
          arguments: draft.args,
          status: '待本人点击，尚未发送至币安',
        }
      }
      case 'alert_manage':
        return this.store.alert(v)
      default:
        throw Error('未知工具')
    }
  }

  async panel(op: string, v: Dict) {
    if (op === 'account_orders' || op === 'account_overview')
      return this.account(
        { market: 'um', ...v, kind: op === 'account_overview' ? undefined : v.kind || 'open' },
        true,
      )
    if (op === 'researchReconcile') {
      check(this.api.ready, '请连接账户')
      const range = v.from != null || v.to != null ? { from: v.from, to: v.to } : undefined
      if (range)
        check(
          Number.isSafeInteger(range.from) &&
            Number.isSafeInteger(range.to) &&
            range.from >= 0 &&
            range.from < Math.min(Date.now(), range.to),
          '请选择有效日期范围',
        )
      else check(Number.isSafeInteger(v.days) && v.days > 0, '无效对账天数')
      void this.recorder.sync(v.days, range)
      return true
    }
    if (Object.hasOwn(researchTools, op) || op.startsWith('research'))
      return this.research.dispatch(op, { market: 'um', ...v }, true)
    switch (op) {
      case 'status': {
        const qCfg = this.risk.config
        const activeEnv = qCfg.mode === 'live' ? 'live' : 'paper'
        const activeAccountKey =
          activeEnv === 'live' ? 'live:uid:' + (qCfg.boundLiveUid || 'unbound') : 'paper:default'
        const paperSnap =
          qCfg.mode === 'paper' ? await this.paperUm.getAccountSnapshot().catch(() => null) : null
        return {
          ...this.api.state(),
          uid: this.store.uid(this.api.account),
          pageBytes: this.pages.bytes(),
          version: pkg.version,
          recording: this.recorder.state,
          resultLimit: this.store.get('resultLimit', 0),
          oauthConfig: this.api.oauthSettings(),
          vault: this.vault.state(),
          recent: Object.fromEntries(
            Object.keys(defaults).map((m) => [
              m,
              this.store.get<string[]>('recent:' + m, []).slice(0, recentLimit),
            ]),
          ),
          watch: this.store.get('watch', watchDefaults),
          extra: false,
          quant: qCfg,
          barkPush: this.push.publicState(),
          quantSummary: (() => {
            const panelHookState = this.hooks.panelHooks(activeEnv, activeAccountKey)
            const activeHookByPlan = new Map<string, number>()
            for (const hk of panelHookState.hooks) {
              if (hk.status === 'active' && hk.planId) {
                activeHookByPlan.set(hk.planId, (activeHookByPlan.get(hk.planId) ?? 0) + 1)
              }
            }
            const rawActivePlans =
              qCfg.mode === 'manual'
                ? []
                : this.plans.listPlans({ env: activeEnv, accountKey: activeAccountKey, activeOnly: true, limit: 20 })
            return {
              paperAccount: paperSnap,
              activePlans: rawActivePlans.map((p) => ({
                ...p,
                activeHookCount: activeHookByPlan.get(p.planId) ?? 0,
              })),
              ...panelHookState,
              outbox: this.hooks.listOutbox({ limit: 15 }),
              sessionTokens: this.hooks.getSessionTokenSummary(),
            }
          })(),
          tasks: this.smart.list(),
          hasTaskHistory: this.store.hasTaskHistory(this.api.account),
          smartPrefs: this.store.get('smartPrefs', null),
          news: this.news.status,
          errors: this.feed.errors,
          alerts: this.store.alerts,
        }
      }
      case 'quantConfig': {
        // R5-09: Emergency pause MUST take effect at 0ms synchronously — NEVER queue behind an in-flight ensureLeverage mutex!
        if (v.paused === true) {
          this.risk.setPaused(true)
          this.lastPolicyHeartbeat = Date.now()
          this.mirror?.syncRuntimePolicy?.(this.risk.config, this.lastPolicyHeartbeat)
        }
        const outerCur = this.risk.config
        const isModeChange = v.mode !== undefined && v.mode !== outerCur.mode
        if (!isModeChange) {
          const updated = this.risk.updateFromPanel(v, {
            connected: this.api.ready,
            uid: this.store.uid(this.api.account),
          })
          this.lastPolicyHeartbeat = Date.now()
          this.mirror?.syncRuntimePolicy?.(updated, this.lastPolicyHeartbeat)
          if (updated.aiDecisionTimeoutSec === 0) {
            this.plans?.disarmAutoTrimDeadlinesOnAlertOnlyMode?.()
          }
          return updated
        }

        const lockKey =
          outerCur.mode === 'live'
            ? 'live:uid:' + (outerCur.boundLiveUid || this.store.uid(this.api.account) || 'unbound')
            : outerCur.mode === 'paper'
              ? 'paper:default'
              : v.mode === 'live'
                ? 'live:uid:' + (outerCur.boundLiveUid || this.store.uid(this.api.account) || 'unbound')
                : 'paper:default'

        // P0-2a & R5-17: Serialize mode-switch inspection & commit against openPlan/addPlan/modifyProtection via risk.mutex,
        // and compute unfinished plan counts AFTER async getAccountSnapshot resolves so late-fill revivals during snapshot are caught!
        return this.risk.mutex.run(lockKey, async () => {
          const cur = this.risk.config
          if (v.mode !== undefined && v.mode !== cur.mode && (cur.mode === 'live' || cur.mode === 'paper')) {
            const curAccountKey =
              cur.mode === 'live'
                ? 'live:uid:' + (cur.boundLiveUid || this.store.uid(this.api.account) || 'unbound')
                : 'paper:default'
            const port: UmExecutionPort | null =
              cur.mode === 'paper' ? this.paperUm : this.api.ready ? this.liveUm : null
            const revision = port?.accountRevision
            const snap = port
              ? await port
                  .getAccountSnapshot(undefined, {
                    includeDailyPnl: false,
                    urgent: true,
                    requireAlgoOrders: cur.mode === 'live',
                  })
                  .catch(() => null)
              : null
            if (
              cur.mode === 'live' &&
              (!port ||
                !snap ||
                snap.accountKey !== curAccountKey ||
                port.accountKey() !== curAccountKey ||
                revision !== port.accountRevision ||
                !Array.isArray(snap.openOrders) ||
                !Array.isArray(snap.openAlgoOrders))
            ) {
              throw Error('暂时无法核实实盘账户挂单，请稍后重试。已保留当前模式。')
            }

            // R5-17: Re-evaluate local unfinished plans AFTER awaiting snapshot!
            const counts = { ...this.plans.getUnfinishedPlanSummary(cur.mode, curAccountKey) }
            if (snap) {
              const activePlans = this.plans.listPlans({ env: cur.mode, accountKey: curAccountKey, activeOnly: true })
              const trackedCids = new Set<string>()
              for (const ap of activePlans) {
                if (ap.entryClientId) trackedCids.add(ap.entryClientId)
                if (ap.slClientId) trackedCids.add(ap.slClientId)
                if (ap.tpClientId) trackedCids.add(ap.tpClientId)
                if (ap.closeClientId) trackedCids.add(ap.closeClientId)
              }
              let orphanNormal = 0
              let orphanAlgo = 0
              for (const o of snap.openOrders) {
                const cid = String(o.clientOrderId || '')
                if (/^dsh/i.test(cid) && !trackedCids.has(cid)) orphanNormal++
              }
              for (const ao of snap.openAlgoOrders) {
                const cid = String(ao.clientOrderId || '')
                if (/^dsh/i.test(cid) && !trackedCids.has(cid)) orphanAlgo++
              }
              if (orphanNormal > 0 || orphanAlgo > 0) {
                counts.unfilledEntryOrders += orphanNormal
                counts.activeStopOrders += orphanAlgo
                counts.total += orphanNormal + orphanAlgo
              }
            }

            if (counts.total > 0) {
              return {
                blockedByActivePlans: true,
                env: cur.mode,
                targetMode: String(v.mode),
                counts,
                config: cur,
              }
            }
          }
          const prevMode = cur.mode
          const next = this.risk.updateFromPanel(v, {
            connected: this.api.ready,
            uid: this.store.uid(this.api.account),
          })
          this.lastPolicyHeartbeat = Date.now()
          this.mirror?.syncRuntimePolicy?.(next, this.lastPolicyHeartbeat)
          if (next.mode !== prevMode) {
            const nextAccKey =
              next.mode === 'live'
                ? 'live:uid:' + (next.boundLiveUid || 'unbound')
                : next.mode === 'paper'
                  ? 'paper:default'
                  : undefined
            this.hooks.pauseInactiveEnvOutbox(next.mode, nextAccKey)
          }
          if (next.mode === 'live') void this.plans.reconcileActiveEnv().catch(() => {})
          return next
        })
      }
      case 'paperReset':
        return this.paperUm.reset(v.initialUsdt != null ? Number(v.initialUsdt) : undefined)
      case 'rebuildMirror':
        return this.mirror.rebuildAll()
      case 'saveBarkPushConfig':
        return this.push.updateFromPanel(v)
      case 'testBarkPush':
        return this.push.sendTestPush(v)
      case 'unlockVault': {
        check(typeof v.create === 'boolean', '请刷新本地凭据状态')
        await this.vault.unlock(v.password, v.create)
        if (await this.vault.get('announcement'))
          void this.news.connect().catch(() => {
            this.news.status = '公告流授权不可用'
          })
        if (await this.vault.get('oauth')) void this.api.connect().catch(() => {})
        return true
      }
      case 'connect':
        check(this.vault.state().unlocked, '请在设置中先解锁本地凭据')
        await this.api.connect()
        return this.api.state()
      case 'login':
      case 'copyLogin':
        if (Object.keys(v).length) throw Error('登录仅使用插件内置配置，请重新打开币圈助手')
        check(this.vault.state().unlocked, '请在设置中先解锁本地凭据')
        return this.api.login(op === 'copyLogin' ? 'copy' : 'open')
      case 'saveOauthConfig': {
        const next = this.api.configureOauth({
          metadataUrl: v.metadataUrl,
          callbackUrl: v.callbackUrl,
        })
        if (next.custom)
          this.store.set('oauthConfig', {
            metadataUrl: next.metadataUrl,
            callbackUrl: next.callbackUrl,
          })
        else this.store.set('oauthConfig', null)
        return next
      }
      case 'cancelLogin':
        this.api.cancelLogin()
        return true
      case 'disconnect':
        check(!this.smart.list().some((t) => t.active), '请先停止智能平仓')
        this.recorder.stop()
        this.research.switchAccount()
        this.displayReads?.clear()
        this.spotAccountCache = null
        this.liveUm.invalidateCaches()
        await this.api.disconnect()
        this.trades.clear()
        return true
      case 'saveKey':
        await this.news.configure(v.key, v.secret)
        return this.store.set('announcements', true)
      case 'eraseKey':
        this.news.stop()
        await this.vault.erase('announcement')
        this.store.set('announcements', false)
        return true
      case 'live_um':
        return this.feed.liveQuote(symbol(v.symbol))
      case 'chart':
        return this.feed.chart({ ...v, stream: true })
      case 'limits': {
        check(['um', 'cm'].includes(v.market), '请选择合约')
        return contractLimits(this.api, venueFor(v.market), tradeSymbol(v.market, v.symbol))
      }
      case 'publicRules':
        return this.feed.preview(v.market, tradeSymbol(v.market, v.symbol), this.api)
      case 'pairs':
        return this.feed.pairs(v.market, this.api)
      case 'tape':
        return this.feed.tape(v.market, tradeSymbol(v.market, v.symbol), this.api)
      case 'choose': {
        const s = tradeSymbol(v.market, v.symbol),
          k = 'recent:' + v.market
        const recent = this.store.get<string[]>(k, []).filter((x) => x !== s)
        return this.store.set(k, [s, ...recent].slice(0, recentLimit))
      }
      case 'watch': {
        const pair = v.market + ':' + tradeSymbol(v.market, v.symbol)
        const list = this.store.get<string[]>('watch', watchDefaults)
        return this.store.set('watch', list.includes(pair) ? list.filter((x) => x !== pair) : [pair, ...list])
      }
      case 'resultLimit':
        return this.store.set('resultLimit', resultLimit(v.value))
      case 'clearPages':
        this.pages.clear()
        return true
      case 'records':
        return this.store.recordPage(v, v.allAccounts === true ? '' : this.api.account || '@offline')
      case 'taskHistory':
        check(this.api.account, '请先连接原授权')
        return this.store.recordPage({ kind: '智能平仓', before: v.before }, this.api.account)
      case 'export':
        return csv(this.store.records(v, -1, v.allAccounts === true ? '' : this.api.account || '@offline'))
      case 'catalog':
        return [...this.api.catalog.entries.values()].map(
          ({ name, description, readOnly, internal, annotations }) => ({
            name,
            description,
            readOnly,
            internal,
            annotations,
          }),
        )
      case 'schema':
        return { ...this.api.catalog.get(v.name), last: this.api.recent.get(v.name) }
      case 'readTool': {
        if (this.api.account) await this.api.ensureAuthorization()
        return this.api.read(String(v.name), v.args ?? {})
      }
      case 'refreshTools':
        await this.api.refresh()
        return true
      case 'answer':
        return this.api.answer(v)
      case 'snapshot': {
        check(Object.hasOwn(venues, v.venue), '请选择市场')
        const venue = v.venue as 'spot' | 'futures_usds' | 'futures_coin'
        const sym = String(v.symbol || '').trim().toUpperCase()
        const feedMkt = venue === 'spot' ? 'spot' : venue === 'futures_usds' ? 'um' : null
        return snapshot(this.displayGateway(), venue, sym, {
          ...(feedMkt
            ? {
                rules: async () => {
                  const symbols = await this.feed.info(feedMkt, true)
                  return readRules({ symbols }, sym)
                },
                book: async () => {
                  const wsBook = this.feed.peekTapeBook(feedMkt, sym)
                  if (wsBook?.askPrice || wsBook?.bidPrice) return wsBook
                  const root = feedMkt === 'spot' ? spotBase + '/api/v3' : umBase + '/fapi/v1'
                  const bt = await this.feed.get(`${root}/ticker/bookTicker?symbol=${encodeURIComponent(sym)}`, 2500)
                  const row = Array.isArray(bt) ? bt.find((x: Dict) => x.symbol === sym) : bt
                  return row?.askPrice || row?.bidPrice ? { askPrice: row.askPrice, bidPrice: row.bidPrice } : undefined
                },
              }
            : {}),
          ...(venue === 'spot' ? { spotAccount: () => this.spotBalances() } : {}),
        })
      }
      case 'draft': {
        await this.api.ensureAuthorization()
        this.api.catalog.get(v.name)
        check(v.account === this.api.account, '授权已变动')
        const draft = v.sizing
          ? await this.trades.sized(v.name, v.args, v.sizing, v.replace)
          : this.trades.draft(v.name, v.args, v.replace)
        if (v.recheck === true) draft.recheck = true
        if (v.config)
          draft.details = { ...draft.details, leverage: v.config.leverage, marginType: v.config.marginType }
        return draft
      }
      case 'getDraft':
        return { ...this.trades.get(v.id), extra: false }
      case 'discard':
        return this.trades.discard(v.id)
      case 'adjustMargin':
      case 'adjustLeverage': {
        check(['um', 'cm'].includes(v.market), '请选择合约')
        if (op === 'adjustMargin')
          return this.trades.adjustMargin(venueFor(v.market), tradeSymbol(v.market, v.symbol), v)
        return this.trades.adjustLeverage(venueFor(v.market), tradeSymbol(v.market, v.symbol), v)
      }
      case 'confirm': {
        const result = await this.trades.start(v.id, v.nonce, false)
        this.displayReads?.clear()
        this.spotAccountCache = null
        if (/change(Position|MultiAssets)Mode/.test(result.draft.name)) this.liveUm.invalidateCaches()
        else this.liveUm.invalidateAccount()
        if (result.draft.task) this.store.set('smartPrefs', { ...result.draft.smart, marketFinish: false })
        return result
      }
      case 'closeDraft':
        check(v.account === this.api.account, '授权已变动')
        return this.trades.closeDraft(v)
      case 'stopTask':
        return this.smart.stop(v.id)
      case 'dismissTask':
        return this.smart.dismiss(v.id)
      case 'checkTask':
        return this.smart.reconcile(v.id)
      case 'checkOrder':
        return this.trades.refresh(v.id)
      default:
        return this.query(op, v)
    }
  }

  async close() {
    this.stopped = true
    clearInterval(this.interval)
    this.push.shutdown()
    this.hooks.shutdown()
    this.recorder.stop()
    this.feed.stop()
    await Promise.all([this.smart.shutdown(), this.research.close()])
    this.api.stop()
    this.news.stop()
    this.vault.close()
    clearInterval(this.statsTimer)
    this.limits.flush()
    this.store.close()
  }
}
