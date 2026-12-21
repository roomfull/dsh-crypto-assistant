import WebSocket from 'ws'
import type { BinanceMcp } from './mcp'
import type { Research } from './research'
import type { Store } from './store'
import { accountRows, rows } from './rules'
import { normalizeFill, type Fill, type Charge } from '../research/ledger'
import { day } from '../research/history'
import { requireOK } from '../research/rules'
import { msg, type Dict } from '../shared/model'
import { sanitizeMessage } from './catalog'
import { resolveOrderCommissionUsdt, type UmOrderEvent } from './autoGateway'

export type UmAccountBalanceDelta = {
  asset: string
  walletBalance: string
  balanceChange: string
}

export type UmAccountUpdateEvent = {
  accountKey: string
  reason: string
  symbols: string[]
  eventTime: number
  multiAssetsMargin?: boolean
  balanceDeltas?: UmAccountBalanceDelta[]
}

export function parseUmStreamAccountUpdate(e: Dict, accountKey: string): UmAccountUpdateEvent | null {
  if (!e || typeof e !== 'object') return null
  if (e.e === 'ACCOUNT_UPDATE') {
    const a = e.a && typeof e.a === 'object' ? e.a : {}
    const rawPositions = Array.isArray(a.P) ? a.P : []
    const rawBalances = Array.isArray(a.B) ? a.B : []
    const symbols = [...new Set<string>(rawPositions.map((p: any) => String(p?.s || '')).filter(Boolean))]
    const balanceDeltas: UmAccountBalanceDelta[] = []
    for (const b of rawBalances) {
      const asset = String(b?.a || '').trim().toUpperCase()
      const bc = String(b?.bc ?? '0').trim()
      const wb = String(b?.wb ?? '0').trim()
      if (asset && Number.isFinite(Number(bc)) && Number(bc) !== 0) {
        balanceDeltas.push({ asset, walletBalance: wb, balanceChange: bc })
      }
    }
    return {
      accountKey,
      reason: String(a.m || 'UPDATE'),
      symbols,
      eventTime: Number(e.T ?? e.E ?? Date.now()),
      ...(balanceDeltas.length ? { balanceDeltas } : {}),
    }
  }
  if (e.e === 'ACCOUNT_CONFIG_UPDATE') {
    const ai = e.ai && typeof e.ai === 'object' ? e.ai : null
    const ac = e.ac && typeof e.ac === 'object' ? e.ac : null
    const hasMulti = ai != null && [true, false, 'true', 'false'].includes(ai.j)
    const multiAssetsMargin = hasMulti ? String(ai.j) === 'true' : undefined
    const symbols = ac?.s ? [String(ac.s)] : []
    if (!hasMulti && !symbols.length) return null
    return {
      accountKey,
      reason: hasMulti ? 'MULTI_ASSETS_MODE_CHANGE' : 'ACCOUNT_CONFIG_UPDATE',
      symbols,
      eventTime: Number(e.T ?? e.E ?? Date.now()),
      ...(multiAssetsMargin !== undefined ? { multiAssetsMargin } : {}),
    }
  }
  return null
}

export function parseUmStreamOrderEvent(
  e: Dict,
  accountKey: string,
  resolveUsdPrice?: (asset: string) => number,
): UmOrderEvent | null {
  if (!e || typeof e !== 'object') return null
  if (e.e === 'ORDER_TRADE_UPDATE' && e.o && typeof e.o === 'object') {
    const o = e.o
    const ot = String(o.ot || o.o || '')
    const isAlgo = Boolean(
      o.si || ['STOP_MARKET', 'TAKE_PROFIT_MARKET', 'STOP', 'TAKE_PROFIT', 'TRAILING_STOP_MARKET'].includes(ot),
    )
    return {
      env: 'live',
      accountKey,
      symbol: String(o.s || ''),
      orderId: String(isAlgo && o.si ? o.si : (o.i ?? '')),
      clientOrderId: String(o.c ?? ''),
      isAlgo,
      side: o.S === 'SELL' ? 'SELL' : 'BUY',
      positionSide: (['LONG', 'SHORT'].includes(String(o.ps)) ? o.ps : 'BOTH') as 'BOTH' | 'LONG' | 'SHORT',
      orderType: String(o.o || ot),
      status: String(o.X || 'NEW').toUpperCase() as UmOrderEvent['status'],
      origQty: String(o.q ?? '0'),
      executedQty: String(o.z ?? o.l ?? '0'),
      avgPrice: Number(o.ap) > 0 ? String(o.ap) : String(o.L ?? '0'),
      price: String(o.p ?? '0'),
      stopPrice: String(o.sp ?? '0'),
      reduceOnly: Boolean(o.R),
      realizedPnl: String(o.rp ?? '0'),
      feeUsdt: resolveOrderCommissionUsdt(o.n, o.N, resolveUsdPrice),
      eventTime: Number(e.T ?? e.E ?? Date.now()),
      ...(o.t != null && Number(o.t) > 0 ? { tradeId: String(o.t) } : {}),
      ...(o.x != null ? { executionType: String(o.x) } : {}),
      ...(o.l != null && Number(o.l) > 0 ? { lastFilledQty: String(o.l) } : {}),
      ...(o.L != null && Number(o.L) > 0 ? { lastFilledPrice: String(o.L) } : {}),
      ...(o.rp != null ? { hasExplicitPnl: true } : {}),
      ...(o.f != null ? { timeInForce: String(o.f).toUpperCase() } : {}),
      ...(typeof o.m === 'boolean' ? { isMaker: o.m } : {}),
    }
  }
  if (e.e === 'ALGO_UPDATE' && e.o && typeof e.o === 'object') {
    const o = e.o
    return {
      env: 'live',
      accountKey,
      symbol: String(o.s || ''),
      orderId: String(o.aid ?? ''),
      clientOrderId: String(o.caid ?? ''),
      isAlgo: true,
      side: o.S === 'SELL' ? 'SELL' : 'BUY',
      positionSide: (['LONG', 'SHORT'].includes(String(o.ps)) ? o.ps : 'BOTH') as 'BOTH' | 'LONG' | 'SHORT',
      orderType: String(o.o || 'STOP_MARKET'),
      status: String(o.X || 'NEW').toUpperCase() as UmOrderEvent['status'],
      origQty: String(o.q ?? '0'),
      executedQty: String(o.aq ?? (o.X === 'FILLED' ? (o.q ?? '0') : '0')),
      avgPrice: Number(o.ap) > 0 ? String(o.ap) : '0',
      price: String(o.p ?? '0'),
      stopPrice: String(o.tp ?? '0'),
      reduceOnly: Boolean(o.R ?? true),
      realizedPnl: '0',
      feeUsdt: '0',
      isMaker: false,
      eventTime: Number(e.T ?? e.E ?? Date.now()),
    }
  }
  return null
}
export async function fillWindow(
  read: (args: Dict) => Promise<Dict[]>,
  pair: string,
  from: number,
  to: number,
): Promise<Fill[]> {
  const a = await read({ symbol: pair, startTime: from, endTime: to - 1, limit: 1000 })
  if (a.length >= 1000) {
    requireOK(to - from > 1, '同毫秒成交过多，请核对交易记录')
    const mid = Math.floor((from + to) / 2)
    return [...(await fillWindow(read, pair, from, mid)), ...(await fillWindow(read, pair, mid, to))]
  }
  const out: Fill[] = []
  for (const r of a) {
    const f = normalizeFill(r)
    if (f && f.symbol === pair && f.time >= from && f.time < to) out.push(f)
  }
  return out
}
type Gap = { from: number; to: number; reason: string }
function gapLabels(gaps: Gap[]) {
  const date = (ms: number) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10)
  return gaps.map(({ from, to, reason }) => date(from) + ' 至 ' + date(to - 1) + ' · ' + reason)
}
export type FillRecorderOptions = {
  wsBaseUrl?: string
  pingIntervalMs?: number
  pongTimeoutMs?: number
  initialBackoffMs?: number
  maxBackoffMs?: number
  stableResetMs?: number
}

export class FillRecorder {
  private epoch = 0
  private ws?: WebSocket
  private timer?: NodeJS.Timeout
  private renew?: NodeJS.Timeout
  private pingTimer?: NodeJS.Timeout
  private reconnectTimer?: NodeJS.Timeout
  private connecting = false
  private backoffMs: number
  private readonly wsBaseUrl: string
  private readonly pingIntervalMs: number
  private readonly pongTimeoutMs: number
  private readonly initialBackoffMs: number
  private readonly maxBackoffMs: number
  private readonly stableResetMs: number
  private connected = ''
  private syncing = false
  private queued?: {
    days?: number
    range?: { from: number; to: number }
    resolve: () => void
    reject: (e: unknown) => void
  }
  private buffer: Fill[] = []
  private flushTimer?: NodeJS.Timeout
  private pairs = new Set<string>()
  state: Dict = { stream: false }
  onOrderEvent?: (ev: UmOrderEvent) => void
  onAccountUpdate?: (ev: UmAccountUpdateEvent) => void
  constructor(
    private api: BinanceMcp,
    private research: Research,
    private store: Store,
    private paused: () => boolean,
    private resolveUsdPrice?: (asset: string) => number,
    opts: FillRecorderOptions = {},
  ) {
    this.wsBaseUrl = opts.wsBaseUrl ?? 'wss://fstream.binance.com/private/ws/'
    this.pingIntervalMs = opts.pingIntervalMs ?? 25_000
    this.pongTimeoutMs = opts.pongTimeoutMs ?? 65_000
    this.initialBackoffMs = opts.initialBackoffMs ?? 2_500
    this.maxBackoffMs = opts.maxBackoffMs ?? 60_000
    this.stableResetMs = opts.stableResetMs ?? 15_000
    this.backoffMs = this.initialBackoffMs
  }
  private valid(n: number) {
    return (
      n === this.epoch &&
      this.connected &&
      this.connected === this.api.account &&
      this.api.ready &&
      !this.paused()
    )
  }
  start() {
    if (this.connected === this.api.account && this.timer) return
    this.stop()
    this.connected = this.api.account
    this.backoffMs = this.initialBackoffMs
    this.state.gaps = gapLabels(
      this.store.get('gaps:fillCursor:' + this.store.ledgerAccount(this.connected), []),
    )
    const n = this.epoch
    const tick = () => {
      if (!this.valid(n)) {
        this.ws?.terminate()
        return
      }
      if ((this.api as any).isRateLimited?.(Date.now(), 'futures_usds')) return
      if (!this.ws && !this.connecting && !this.reconnectTimer) void this.connect(n)
      void this.sync()
    }
    this.timer = setInterval(tick, 120000)
    this.timer.unref()
    setImmediate(tick)
  }
  private scheduleReconnect(n: number) {
    if (!this.valid(n) || this.ws || this.connecting || this.reconnectTimer) return
    const now = Date.now()
    const rateLimited = Boolean((this.api as any).isRateLimited?.(now, 'futures_usds'))
    const rlRetryMs = rateLimited
      ? Number(this.api.rateLimitInfo?.(now, 'futures_usds')?.remainingMs ?? 0)
      : 0
    const jitter = Math.floor(Math.random() * Math.min(400, Math.max(50, this.backoffMs * 0.2)))
    const delay = rateLimited
      ? Math.max(this.backoffMs, rlRetryMs + 250)
      : Math.min(this.maxBackoffMs, this.backoffMs) + jitter
    if (!rateLimited) {
      this.backoffMs = Math.min(this.maxBackoffMs, this.backoffMs * 2)
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      if (!this.valid(n)) return
      if ((this.api as any).isRateLimited?.(Date.now(), 'futures_usds')) {
        this.scheduleReconnect(n)
        return
      }
      if (!this.ws && !this.connecting) void this.connect(n)
    }, delay)
    this.reconnectTimer.unref()
  }
  private async connect(n: number) {
    if (this.connecting || this.ws || !this.valid(n)) return
    if ((this.api as any).isRateLimited?.(Date.now(), 'futures_usds')) {
      this.scheduleReconnect(n)
      return
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
    }
    this.connecting = true
    try {
      const key = await this.api.userStream()
      if (!this.valid(n)) {
        this.connecting = false
        return
      }
      const ws = (this.ws = new WebSocket(this.wsBaseUrl + key, {
        handshakeTimeout: 12000,
        maxPayload: 1024 * 1024,
      }))
      this.connecting = false
      let openedAt = 0
      let lastAliveAt = Date.now()
      const noteAlive = () => {
        const ts = Date.now()
        lastAliveAt = ts
        if (openedAt > 0 && ts - openedAt >= this.stableResetMs) {
          this.backoffMs = this.initialBackoffMs
        }
      }
      ws.on('open', () => {
        if (!this.valid(n) || this.ws !== ws) {
          ws.terminate()
          return
        }
        openedAt = Date.now()
        lastAliveAt = openedAt
        this.state.stream = true
        clearInterval(this.pingTimer)
        this.pingTimer = setInterval(() => {
          if (!this.valid(n) || this.ws !== ws) {
            ws.terminate()
            return
          }
          const ts = Date.now()
          if (ts - lastAliveAt > this.pongTimeoutMs) {
            ws.terminate()
            return
          }
          if (openedAt > 0 && ts - openedAt >= this.stableResetMs) {
            this.backoffMs = this.initialBackoffMs
          }
          try {
            if (ws.readyState === WebSocket.OPEN) ws.ping()
          } catch {
            ws.terminate()
          }
        }, this.pingIntervalMs)
        this.pingTimer.unref()
      })
      ws.on('ping', () => {
        if (this.ws === ws) noteAlive()
      })
      ws.on('pong', () => {
        if (this.ws === ws) noteAlive()
      })
      ws.on('message', (data) => {
        if (!this.valid(n)) {
          ws.terminate()
          return
        }
        noteAlive()
        try {
          const e = JSON.parse(data.toString())
          if (e.e === 'listenKeyExpired') {
            ws.terminate()
            return
          }
          const uid = this.store.uid(this.api.account)
          const accountKey = 'live:uid:' + (uid || 'unbound')
          const acctUpdate = parseUmStreamAccountUpdate(e, accountKey)
          if (acctUpdate) {
            try {
              this.onAccountUpdate?.(acctUpdate)
            } catch {}
          }
          const streamOrder = parseUmStreamOrderEvent(e, accountKey, this.resolveUsdPrice)
          if (streamOrder) {
            try {
              this.onOrderEvent?.(streamOrder)
            } catch {}
          }
          const f = normalizeFill(e)
          if (f) this.accept([f])
        } catch {
          /* An incomplete push will be reconciled by the read-only history. */
        }
      })
      ws.on('error', () => ws.terminate())
      ws.on('close', () => {
        if (this.ws !== ws) return
        this.ws = undefined
        this.state.stream = false
        clearInterval(this.renew)
        this.renew = undefined
        clearInterval(this.pingTimer)
        this.pingTimer = undefined
        if (openedAt > 0 && Date.now() - openedAt >= this.stableResetMs) {
          this.backoffMs = this.initialBackoffMs
        }
        this.scheduleReconnect(n)
      })
      this.renew = setInterval(async () => {
        if (!this.valid(n)) {
          ws.terminate()
          return
        }
        try {
          const renewed = await this.api.userStream(true)
          if (renewed && renewed !== key) ws.terminate()
        } catch {
          ws.terminate()
        }
      }, 30 * 60000)
      this.renew.unref()
    } catch {
      this.connecting = false
      if (this.valid(n)) {
        this.state.stream = false
        this.scheduleReconnect(n)
      }
    }
  }
  accept(fills: Fill[]) {
    if (!this.valid(this.epoch) || !fills.length) return
    for (const f of fills) {
      this.pairs.add(f.symbol)
      this.buffer.push(f)
    }
    if (this.flushTimer) return
    const n = this.epoch
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined
      if (!this.valid(n)) return
      const batch = this.buffer.splice(0)
      void this.research.quick('ingest', { fills: batch, charges: [] }).catch(() => {
        if (this.valid(n)) this.state.error = '成交待对账补录'
      })
    }, 250)
  }
  async sync(days?: number, range?: { from: number; to: number }): Promise<void> {
    const n = this.epoch
    if (!this.valid(n)) return
    const manual = !!range || !!days
    if (!manual && (this.api as any).isRateLimited?.(Date.now(), 'futures_usds')) return
    if (this.syncing) {
      if (!manual) return
      return new Promise<void>((resolve, reject) => {
        this.queued?.resolve()
        this.queued = { days, range, resolve, reject }
      })
    }
    this.syncing = true
    this.state.syncing = true
    const pending = this.pairs
    this.pairs = new Set()
    try {
      const tag = 'fillCursor:' + this.store.ledgerAccount(this.connected),
        now = Date.now(),
        prev = this.store.get<Dict>(tag, {})
      const end = Math.min(now, range?.to ?? now)
      const start = range?.from ?? (days ? now - days * day : prev.time ? prev.time - 120000 : now - 7 * day)
      if (manual) {
        this.state.notice =
          start < now - 90 * day
            ? '所选起点早于约 90 天，超出币安资金流水接口保留期的时段仅能同步已知交易对成交'
            : ''
      }
      const gaps: Gap[] = []
      for (const gap of this.store.get<Gap[]>('gaps:' + tag, [])) {
        if (gap.from < start) gaps.push({ ...gap, to: Math.min(gap.to, start) })
        if (gap.to > end) gaps.push({ ...gap, from: Math.max(gap.from, end) })
      }
      let failed = ''
      const assertCurrent = () => requireOK(this.valid(n), '授权已切换')
      const read = async (name: string, args: Dict, keys: string[]) => {
        assertCurrent()
        const data = await this.api.read('futures_usds.' + name, args)
        assertCurrent()
        return rows(data, keys)
      }
      const positions = await accountRows(this.api, 'um', 'positions').catch((error) => {
        assertCurrent()
        gaps.push({ from: start, to: end, reason: sanitizeMessage(msg(error)) })
        this.store.set('gaps:' + tag, gaps)
        this.state.gaps = gapLabels(gaps)
        throw error
      })
      assertCurrent()
      const seeds = [...pending, ...positions.filter((p) => Number(p.positionAmt)).map((p) => p.symbol)]
      let covered = prev.from && start <= prev.time ? Math.min(start, prev.from) : start
      for (let from = start; from < end; from += 7 * day) {
        const until = Math.min(from + 7 * day, end)
        const symbols = new Set(seeds)
        try {
          const charges: Charge[] = []
          const seenPages = new Set<string>()
          for (let p = 1; p <= 1000; p++) {
            const a = await read(
              'getIncomeHistory',
              { startTime: from, endTime: until - 1, limit: 1000, page: p },
              ['income'],
            )
            if (a.length === 1000) {
              const signature = JSON.stringify([a[0].tranId, a[0].time, a.at(-1)?.tranId, a.at(-1)?.time])
              requireOK(!seenPages.has(signature), '资金流水重复分页，暂不可核实')
              seenPages.add(signature)
            }
            for (const r of a) {
              if (r.symbol) symbols.add(r.symbol)
              if (r.incomeType !== 'FUNDING_FEE') continue
              if (
                r.tranId == null ||
                !r.symbol ||
                !Number.isFinite(+r.income) ||
                !(+r.time >= from && +r.time < until)
              )
                continue
              charges.push({
                symbol: r.symbol,
                id: [r.symbol, r.time, String(r.tranId)].join(':'),
                income: +r.income,
                time: +r.time,
                asset: r.asset,
              })
            }
            if (a.length < 1000) break
            requireOK(p < 1000, '资金流水超出单次同步范围')
          }
          for (const pair of symbols) {
            const fills = await fillWindow(
              (args) => read('accountTradeList', args, ['trades']),
              pair,
              from,
              until,
            )
            assertCurrent()
            if (fills.length) await this.research.quick('ingest', { fills, charges: [] })
          }
          if (charges.length) await this.research.quick('ingest', { fills: [], charges })
          assertCurrent()
        } catch (e) {
          assertCurrent()
          failed = sanitizeMessage(msg(e))
          for (const pair of symbols) this.pairs.add(pair)
          gaps.push({ from, to: until, reason: failed })
          covered = until
        }
      }
      assertCurrent()
      const anchor = {
        time: now - 1,
        from: covered,
        positions: positions.map((p) => ({
          symbol: p.symbol,
          positionSide: p.positionSide,
          positionAmt: p.positionAmt,
        })),
      }
      // A present-day position cannot anchor a historical end date.
      if (end === now && covered < now) {
        await this.research.quick('ingest', { fills: [], charges: [], anchor })
        assertCurrent()
      }
      if (!manual && covered < end) this.store.set(tag, { time: now, from: covered })
      this.store.set('gaps:' + tag, gaps)
      this.state.gaps = gapLabels(gaps)
      this.state.last = now
      this.state.error = failed
    } catch (e) {
      if (n === this.epoch) {
        for (const pair of pending) this.pairs.add(pair)
        this.state.error = sanitizeMessage(msg(e))
      }
    } finally {
      if (n === this.epoch) {
        this.syncing = false
        this.state.syncing = false
        const next = this.queued
        if (next) {
          this.queued = undefined
          if (this.valid(n)) void this.sync(next.days, next.range).then(next.resolve, next.reject)
          else next.resolve()
        }
      }
    }
  }
  stop() {
    this.epoch++
    this.connected = ''
    this.connecting = false
    this.backoffMs = this.initialBackoffMs
    this.syncing = false
    this.queued?.resolve()
    this.queued = undefined
    clearInterval(this.timer)
    this.timer = undefined
    clearInterval(this.renew)
    this.renew = undefined
    clearInterval(this.pingTimer)
    this.pingTimer = undefined
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
    clearTimeout(this.flushTimer)
    this.flushTimer = undefined
    this.buffer = []
    this.pairs.clear()
    this.state = { stream: false }
    this.ws?.terminate()
    this.ws = undefined
  }
}
