import { randomUUID } from 'node:crypto'
import type { Store } from './store'
import { addColumns, migrateSchema } from './schema'
import type { Feeds } from '../market/feeds'
import { RiskGuard, utc8DayKey } from './riskGuard'
import type { TradePlanManager, PlanWakeNotice } from './tradePlan'
import type { UmExecutionPort, UmOrderEvent } from './autoGateway'
import type { WorkspaceMirror } from './workspaceMirror'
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
export type HookKind = 'order' | 'price' | 'indicator' | 'dsl'

export type QuantHookRecord = {
  id: string
  env: 'paper' | 'live'
  accountKey: string
  sessionId: string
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
  createdAt: number
  updatedAt: number
}

export type OutboxItem = {
  id: string
  messageId: string
  env: 'paper' | 'live'
  accountKey: string
  sessionId: string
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
  private deliveringOutbox = false
  private ticking = false
  private activePins = new Map<string, string>()
  private latestSessionTokens = new Map<string, SessionTokenTelemetry>()

  constructor(
    private readonly store: Store,
    private readonly feeds: Feeds,
    private readonly risk: RiskGuard,
    private readonly plans: TradePlanManager,
    private readonly mirror: WorkspaceMirror,
    private readonly resolvePort: (env?: 'paper' | 'live') => UmExecutionPort,
    private readonly notifyDesktop?: (msg: string) => void,
    private readonly coalesceWindowMs = 3000,
  ) {
    migrateSchema(this.store.db, 'hooks', `
      CREATE TABLE IF NOT EXISTS quant_hooks (
        id TEXT PRIMARY KEY,
        env TEXT NOT NULL,
        account_key TEXT NOT NULL,
        session_id TEXT NOT NULL,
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
    return {
      id: String(r.id),
      env: r.env === 'live' ? 'live' : 'paper',
      accountKey: String(r.account_key),
      sessionId: String(r.session_id),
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
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }
  }

  private saveHook(h: QuantHookRecord) {
    h.updatedAt = Date.now()
    this.store.db
      .prepare(
        `INSERT OR REPLACE INTO quant_hooks VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?
        )`,
      )
      .run(
        h.id,
        h.env,
        h.accountKey,
        h.sessionId,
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
    for (const h of active) this.ensurePinForHook(h)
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
      const expr = Array.isArray(spec) ? spec : (spec.expr ?? spec.condition ?? spec)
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
  }> {
    const needs = exprForHigher ? hookQuoteNeeds(exprForHigher) : { book: true, bars: true, price: true }
    let quote: HookEvalInput['quote'] = {
      lastPrice: 0,
      markPrice: 0,
      bidPrice: 0,
      askPrice: 0,
      change24h: 0,
      fundingRate: undefined,
      oi: undefined,
    }
    try {
      if (env === 'paper') {
        const port = this.resolvePort('paper')
        const q = await port.getMarketQuote(symbol)
        const feedItem = this.feeds.item('um', symbol)
        const markItem = this.feeds.currentMark(symbol)
        const rawFunding =
          q.fundingRate ?? (markItem?.lastFundingRate != null ? Number(markItem.lastFundingRate) : undefined)
        quote = {
          lastPrice: q.lastPrice,
          markPrice: q.markPrice,
          bidPrice: q.bidPrice,
          askPrice: q.askPrice,
          change24h: Number(feedItem?.change ?? 0),
          fundingRate: rawFunding != null && Number.isFinite(rawFunding) ? Number(rawFunding) : undefined,
          oi: q.oi ?? (feedItem?.oi != null ? Number(feedItem.oi) : undefined),
        }
      } else {
        // Live Hook evaluation uses zero-MCP direct public market streams so active monitoring never burns MCP rate-limit weight.
        await this.feeds.start('um').catch(() => {})
        const sym = symbol.trim().toUpperCase()
        const feedItem = this.feeds.item('um', sym)
        const markItem = this.feeds.currentMark(sym)
        const needBook = needs.book || (needs.price && !(markItem?.markPrice || feedItem?.price))
        const bookTick = needBook
          ? (this.feeds.peekTapeBook?.('um', sym) ??
            (await this.feeds
              .get(
                'https://fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=' + encodeURIComponent(sym),
                1500,
                true,
              )
              .catch(() => null)))
          : null
        const markPrice = Number(markItem?.markPrice ?? feedItem?.price ?? bookTick?.bidPrice ?? 0)
        const lastPrice = Number(feedItem?.price ?? markPrice)
        const realBid = Number(bookTick?.bidPrice ?? 0)
        const realAsk = Number(bookTick?.askPrice ?? 0)
        const rawFunding = markItem?.lastFundingRate != null ? Number(markItem.lastFundingRate) : undefined
        quote = {
          lastPrice,
          markPrice,
          bidPrice: realBid > 0 ? realBid : markPrice,
          askPrice: realAsk > 0 ? realAsk : markPrice,
          change24h: Number(feedItem?.change ?? 0),
          fundingRate: rawFunding != null && Number.isFinite(rawFunding) ? rawFunding : undefined,
          oi: feedItem?.oi != null ? Number(feedItem.oi) : undefined,
        }
      }
    } catch {
      const t = this.feeds.item('um', symbol)
      const m = this.feeds.currentMark(symbol)
      const px = Number(m?.markPrice ?? t?.price ?? 0)
      const rawFunding = m?.lastFundingRate != null ? Number(m.lastFundingRate) : undefined
      quote = {
        lastPrice: Number(t?.price ?? px),
        markPrice: px,
        bidPrice: px,
        askPrice: px,
        change24h: Number(t?.change ?? 0),
        fundingRate: rawFunding != null && Number.isFinite(rawFunding) ? rawFunding : undefined,
        oi: t?.oi != null ? Number(t.oi) : undefined,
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
    }
  }

  async manage(v: Dict, sessionFromAgent?: string): Promise<any> {
    const action = String(v.action || 'list').trim()
    const callerSession = String(v.sessionId || sessionFromAgent || '').trim()
    if (callerSession && !['list', 'get', 'dry_run'].includes(action)) {
      this.noteActiveSession(callerSession)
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
      const spec: Dict = Array.isArray(v.spec)
        ? { all: v.spec }
        : (v.spec && typeof v.spec === 'object' ? (v.spec as Dict) : v)
      const expr = this.specToExpr(kind, spec)!
      const { env, accountKey } = this.currentEnvContext()
      const { evalInput, latestClosedBarTime } = await this.buildEvalInput(
        env,
        accountKey,
        sym,
        iv,
        null,
        expr,
        Date.now(),
        kind === 'price' ? Boolean(v.onBarClose) : v.onBarClose !== false,
      )
      const res = evaluateHookExpr(expr, evalInput)
      return {
        valid: true,
        symbol: sym,
        interval: iv,
        latestClosedBarTime,
        quote: evalInput.quote,
        matchedNow: res.hit,
        details: res.details,
      }
    }

    if (action === 'create') {
      const { env, accountKey } = this.currentEnvContext()
      const kind = String(v.kind || 'price') as HookKind
      check(['order', 'price', 'indicator', 'dsl'].includes(kind), 'kind 须为 order / price / indicator / dsl')
      const sym = String(v.symbol || 'BTCUSDT').trim().toUpperCase()
      const iv = period(v.interval || '15m')
      const sessionId = String(v.sessionId || sessionFromAgent || '').trim()
      const prompt = String(v.prompt || '').trim()
      check(prompt.length > 0, '创建唤醒 Hook 必须填写唤醒时的行动备忘 prompt')
      const spec: Dict = Array.isArray(v.spec)
        ? { all: v.spec }
        : (v.spec && typeof v.spec === 'object' ? (v.spec as Dict) : {})

      let dryRunResult: Dict = { valid: true }
      let initialBarTime = 0
      let initialQuotePx: number | null = null

      if (kind !== 'order') {
        const expr = this.specToExpr(kind, spec)!
        const { evalInput, latestClosedBarTime } = await this.buildEvalInput(
          env,
          accountKey,
          sym,
          iv,
          null,
          expr,
          Date.now(),
          kind === 'price' ? Boolean(v.onBarClose) : v.onBarClose !== false,
        )
        const evaluated = evaluateHookExpr(expr, evalInput)
        dryRunResult = { matchedNow: evaluated.hit, details: evaluated.details, quote: evalInput.quote }
        initialBarTime = v.onBarClose !== false && kind !== 'price' ? latestClosedBarTime : 0
        initialQuotePx = evalInput.quote.markPrice > 0 ? evalInput.quote.markPrice : null
      } else {
        check(
          spec.orderId || spec.clientOrderId || spec.planId || sym,
          'order 类型 Hook 需指定 planId / orderId / clientOrderId 或 symbol',
        )
        if (spec.planId) {
          const plan = this.plans.getPlan(String(spec.planId))
          check(plan && plan.env === env && plan.accountKey === accountKey, `未找到当前环境下的交易计划: ${String(spec.planId)}`)
        }
      }

      const priority: HookPriority =
        kind === 'order'
          ? 'TRADE'
          : (['CRITICAL', 'TRADE', 'SIGNAL', 'RESEARCH'].includes(String(v.priority || '').toUpperCase())
              ? (String(v.priority).toUpperCase() as HookPriority)
              : 'SIGNAL')

      const expiresSec = v.expiresInSec != null ? Number(v.expiresInSec) : null
      if (expiresSec != null) check(Number.isFinite(expiresSec) && expiresSec >= 10, 'expiresInSec 至少 10 秒')

      const now = Date.now()
      const record: QuantHookRecord = {
        id: 'hk_' + randomUUID().replaceAll('-', '').slice(0, 14),
        env,
        accountKey,
        sessionId,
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
        createdAt: now,
        updatedAt: now,
      }
      this.ensurePinForHook(record)
      this.saveHook(record)
      return { hook: record, dryRun: dryRunResult }
    }

    if (action === 'pause' || action === 'resume' || action === 'remove') {
      const h = this.getHook(String(v.id || ''))
      check(h, '未找到指定 Hook')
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

  listHooks(filter: { env?: string; accountKey?: string; status?: string; symbol?: string; limit?: number } = {}): QuantHookRecord[] {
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
    const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''
    const limit = filter.limit ?? 100
    return this.store.db
      .prepare(`SELECT * FROM quant_hooks ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit)
      .map((r) => this.rowToHook(r))
  }

  listOutbox(filter: { status?: string; limit?: number } = {}): OutboxItem[] {
    const limit = filter.limit ?? 50
    const rows = filter.status
      ? this.store.db.prepare('SELECT * FROM hook_outbox WHERE status=? ORDER BY created_at DESC LIMIT ?').all(filter.status, limit)
      : this.store.db.prepare('SELECT * FROM hook_outbox ORDER BY created_at DESC LIMIT ?').all(limit)
    return rows.map((r: any) => ({
      id: String(r.id),
      messageId: String(r.message_id || ''),
      env: r.env === 'live' ? 'live' : 'paper',
      accountKey: String(r.account_key),
      sessionId: String(r.session_id),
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
      const targets: Array<{ symbol: string; clientOrderId?: string; orderId?: string; isAlgo?: boolean }> = []
      if (s.planId) {
        const plan = this.plans.getPlan(String(s.planId))
        if (plan) {
          if (plan.entryClientId) targets.push({ symbol: plan.symbol, clientOrderId: plan.entryClientId, orderId: plan.entryOrderId || undefined, isAlgo: false })
          if (plan.slClientId) targets.push({ symbol: plan.symbol, clientOrderId: plan.slClientId, orderId: plan.slOrderId || undefined, isAlgo: true })
          if (plan.tpClientId) targets.push({ symbol: plan.symbol, clientOrderId: plan.tpClientId, orderId: plan.tpOrderId || undefined, isAlgo: true })
          if (plan.closeClientId) targets.push({ symbol: plan.symbol, clientOrderId: plan.closeClientId, orderId: plan.closeOrderId || undefined, isAlgo: false })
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
      if (s.orderId && String(s.orderId) !== ev.orderId) continue
      if (s.clientOrderId && String(s.clientOrderId) !== ev.clientOrderId) continue
      if (s.planId) {
        const plan = this.plans.getPlan(String(s.planId))
        if (!plan) continue
        const ownedClientIds = [plan.entryClientId, plan.slClientId, plan.tpClientId, plan.closeClientId].filter(Boolean)
        const ownedOrderIds = [plan.entryOrderId, plan.slOrderId, plan.tpOrderId, plan.closeOrderId].filter(Boolean)
        const matchCid = Boolean(ev.clientOrderId && ownedClientIds.includes(ev.clientOrderId))
        const matchOid = Boolean(ev.orderId && ownedOrderIds.includes(ev.orderId))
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
      if (!h.once && now - h.lastTriggeredAt < h.cooldownSec * 1000) continue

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
        priority: 'TRADE',
        summary: `[订单 Hook] ${ev.symbol} ${ev.side} ${ev.status} · 数量 ${ev.executedQty}/${ev.origQty}`,
        detail: {
          hookId: h.id,
          planId: s.planId,
          prompt: h.prompt,
          orderEvent: ev,
        },
      })
    }
  }

  enqueuePlanNotice(notice: PlanWakeNotice) {
    this.enqueueWakeup({
      env: notice.env,
      accountKey: notice.accountKey,
      sessionId: notice.sessionId,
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

  /**
   * P1-8: Durable-first wakeup enqueueing.
   * Every wakeup (CRITICAL, TRADE, SIGNAL, RESEARCH) is persisted to SQLite `hook_outbox` IMMEDIATELY at 0ms
   * so process shutdowns or crashes during a coalesce window never lose an event.
   * Rapid non-CRITICAL events within `coalesceWindowMs` merge durably into the pending SQLite row.
   */
  noteActiveSession(sessionId?: string, env?: 'paper' | 'live', accountKey?: string) {
    const sid = String(sessionId || '').trim()
    if (!sid) return
    const ctx = env && accountKey ? { env, accountKey } : this.currentEnvContext()
    this.store.set(`lastActiveSession:${ctx.env}:${ctx.accountKey}`, sid)
    this.store.set('lastActiveSession:any', sid)
    try {
      const bound = this.store.db
        .prepare(
          `UPDATE hook_outbox SET session_id=? WHERE status='pending' AND session_id='' AND env=? AND account_key=?`,
        )
        .run(sid, ctx.env, ctx.accountKey)
      if (Number(bound.changes ?? 0) > 0) {
        void this.processOutbox()
      }
    } catch {}
  }

  resolveTargetSessionId(env: 'paper' | 'live', accountKey: string, explicitSessionId?: string): string {
    const archivedRaw = this.hostCtx?.get?.('workspaceRegistry')?.archivedSessionIds
    const archived = new Set<string>(Array.isArray(archivedRaw) ? archivedRaw.map(String) : [])
    const isUsable = (s?: string | null): s is string => Boolean(s && s.trim() && !archived.has(s.trim()))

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
           WHERE env=? AND account_key=? AND session_id != '' AND status='active'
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
           WHERE env=? AND account_key=? AND session_id != ''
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
    if (args.priority === 'CRITICAL') {
      this.notifyDesktop?.(args.summary)
      this.insertOutboxRow(args.env, args.accountKey, targetSessionId, args.priority, [args.summary], [args.detail], now, now)
      if (targetSessionId) void this.processOutbox(now)
      return
    }

    const rank: Record<HookPriority, number> = { CRITICAL: 4, TRADE: 3, SIGNAL: 2, RESEARCH: 1 }
    const deferBusy =
      (args.priority === 'SIGNAL' || args.priority === 'RESEARCH') && this.isSessionBusy(targetSessionId)
    if ((this.coalesceWindowMs > 0 || deferBusy) && targetSessionId) {
      const pending = deferBusy
        ? (this.store.db
            .prepare(
              `SELECT * FROM hook_outbox
               WHERE status='pending' AND attempts=0 AND env=? AND account_key=? AND session_id=?
                 AND priority IN ('SIGNAL', 'RESEARCH')
               ORDER BY created_at DESC LIMIT 1`,
            )
            .get(args.env, args.accountKey, targetSessionId) as any)
        : (this.store.db
            .prepare(
              `SELECT * FROM hook_outbox
               WHERE status='pending' AND attempts=0 AND env=? AND account_key=? AND session_id=? AND next_retry_at > ?
               ORDER BY created_at DESC LIMIT 1`,
            )
            .get(args.env, args.accountKey, targetSessionId, now) as any)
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
        summaries.push(args.summary)
        items.push(args.detail)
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
        return
      }
    }

    if (!this.checkAndConsumeDailyBudget(args.priority)) return

    const deliverAt = this.coalesceWindowMs > 0 && targetSessionId ? now + this.coalesceWindowMs : now
    this.insertOutboxRow(args.env, args.accountKey, targetSessionId, args.priority, [args.summary], [args.detail], now, deliverAt)

    if (!targetSessionId) return
    if (this.coalesceWindowMs <= 0) {
      void this.processOutbox(now)
      return
    }
    const bucketKey = `${args.env}:${args.accountKey}:${targetSessionId}`
    if (!this.coalesceTimers.has(bucketKey)) {
      const timer = setTimeout(() => {
        this.coalesceTimers.delete(bucketKey)
        void this.processOutbox(Date.now())
      }, this.coalesceWindowMs)
      timer.unref?.()
      this.coalesceTimers.set(bucketKey, timer)
    }
  }

  private insertOutboxRow(
    env: 'paper' | 'live',
    accountKey: string,
    sessionId: string,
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
        `INSERT INTO hook_outbox (id, message_id, env, account_key, session_id, priority, summary, payload, items_json, summaries_json, status, attempts, next_retry_at, last_error, created_at, delivered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, '', ?, ?)`,
      )
      .run(
        id,
        messageId,
        env,
        accountKey,
        sessionId,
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
      priority,
      summary: summary.slice(0, 120),
      status: initialStatus,
      createdAt: now,
      deliveredAt,
    })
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
        for (const h of activeHooks) {
          if (h.expiresAt && now >= h.expiresAt) {
            h.status = 'expired'
            this.ensurePinForHook(h)
            this.saveHook(h)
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
            const { evalInput, latestClosedBarTime, latestClosedBarEnd } = await this.buildEvalInput(
              h.env,
              h.accountKey,
              h.symbol,
              h.interval,
              h.lastQuotePrice,
              expr,
              now,
              h.onBarClose,
            )
            // Section V #7: Re-fetch hook after async network I/O so a removed/paused hook is NEVER resurrected!
            const latest = this.getHook(h.id)
            if (!latest || latest.status !== 'active') continue
            if (evalInput.quote.markPrice > 0) latest.lastQuotePrice = evalInput.quote.markPrice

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
                priority: latest.priority,
                summary: `[行情 Hook] ${latest.symbol} (${latest.interval}) 条件命中 · 标记价 ${evalInput.quote.markPrice}`,
                detail: {
                  hookId: latest.id,
                  kind: latest.kind,
                  symbol: latest.symbol,
                  interval: latest.interval,
                  prompt: latest.prompt,
                  quote: evalInput.quote,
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
      }

      await this.processOutbox(now)
    } finally {
      this.ticking = false
    }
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

  async processOutbox(now = Date.now()): Promise<void> {
    if (this.deliveringOutbox || !this.hostCtx) return
    const due = this.store.db
      .prepare(
        `SELECT * FROM hook_outbox
         WHERE status='pending' AND next_retry_at <= ?
         ORDER BY CASE priority WHEN 'CRITICAL' THEN 0 WHEN 'TRADE' THEN 1 WHEN 'SIGNAL' THEN 2 ELSE 3 END ASC, created_at ASC
         LIMIT 20`,
      )
      .all(now) as any[]
    if (!due.length) return

    this.deliveringOutbox = true
    try {
      for (const row of due) {
        const id = String(row.id)
        const rowEnv = row.env === 'live' ? 'live' : 'paper'
        let sessionId = String(row.session_id || '')
        if (!sessionId) {
          sessionId = this.resolveTargetSessionId(rowEnv, String(row.account_key || ''))
          if (!sessionId) {
            continue
          }
          this.store.db.prepare(`UPDATE hook_outbox SET session_id=? WHERE id=?`).run(sessionId, id)
        }

        // P1-2: Never deliver non-CRITICAL notifications across a switched/inactive trading environment!
        const rowPrio = String(row.priority || 'SIGNAL') as HookPriority
        const curMode = this.risk.config.mode
        const expectedAccKey =
          curMode === 'live' ? 'live:uid:' + (this.risk.config.boundLiveUid || 'unbound') : 'paper:default'
        if (
          rowPrio !== 'CRITICAL' &&
          (curMode === 'manual' || rowEnv !== curMode || String(row.account_key || '') !== expectedAccKey)
        ) {
          this.store.db
            .prepare(
              `UPDATE hook_outbox SET status='paused_env', last_error='交易环境已切换，取消跨环境唤醒投递' WHERE id=?`,
            )
            .run(id)
          continue
        }

        const archivedIds: string[] = this.hostCtx.get?.('workspaceRegistry')?.archivedSessionIds ?? []
        if (Array.isArray(archivedIds) && archivedIds.includes(sessionId)) {
          this.store.db
            .prepare(`UPDATE hook_outbox SET status='paused_archived', last_error='目标会话已归档' WHERE id=?`)
            .run(id)
          continue
        }

        let messageId = String(row.message_id || '')
        if (!messageId) {
          messageId = randomUUID()
          this.store.db.prepare(`UPDATE hook_outbox SET message_id=? WHERE id=?`).run(messageId, id)
        }

        try {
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
            continue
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
            agent.followup(message)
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

          const deliveredAt = Date.now()
          this.store.db
            .prepare(`UPDATE hook_outbox SET status='delivered', delivered_at=?, last_error='' WHERE id=?`)
            .run(deliveredAt, id)
        } catch (err) {
          const attempts = Number(row.attempts ?? 0) + 1
          const errText = String((err as Error).message || err).slice(0, 300)
          if (attempts >= 12) {
            this.store.db
              .prepare(`UPDATE hook_outbox SET status='dead_letter', attempts=?, last_error=? WHERE id=?`)
              .run(attempts, errText, id)
          } else {
            const backoffMs = Math.min(60_000, 1500 * 2 ** Math.min(6, attempts - 1))
            this.store.db
              .prepare(`UPDATE hook_outbox SET status='pending', attempts=?, next_retry_at=?, last_error=? WHERE id=?`)
              .run(attempts, Date.now() + backoffMs, errText, id)
          }
        }
      }
    } finally {
      this.deliveringOutbox = false
    }
  }

  shutdown() {
    for (const t of this.coalesceTimers.values()) clearTimeout(t)
    this.coalesceTimers.clear()
    for (const key of this.activePins.values()) {
      try {
        this.feeds.unpinDetail(key)
      } catch {}
    }
    this.activePins.clear()
  }
}
