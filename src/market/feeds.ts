import { detectLimit, requestLimits, responseFailure, type RequestLimits } from '../shared/requestLimits'
import { H2FetchPool } from '../host/h2Transport'
import { venueFor } from '../shared/orders'
import { displayRules, readRules, type Gateway } from '../host/rules'
import WebSocket from 'ws'
import { market, period, symbol, pct, msg, type Market, type Ticker, type Dict } from '../shared/model'
import { parseBars, type Bar } from './analysis'
import { MicrostructureEngine } from './microstructure'
import type { Store } from '../host/store'

export const spotBase = 'https://data-api.binance.vision',
  umBase = 'https://fapi.binance.com'
const spotFallbackBases = ['https://api1.binance.com', 'https://api3.binance.com', 'https://api4.binance.com']
const roots = { spot: spotBase + '/api/v3', um: umBase + '/fapi/v1' }
const minute = 60000

export function slimPublicRestUrl(target: string): string {
  if (target.endsWith('/api/v3/exchangeInfo')) {
    return `${target}?symbolStatus=TRADING&showPermissionSets=false`
  }
  if (target.endsWith('/api/v3/ticker/24hr')) {
    return `${target}?symbolStatus=TRADING`
  }
  return target
}

export function publicRestTimeoutMs(target: string, isPrimary: boolean): number {
  const isBulkTable = /\/(?:api\/v3|fapi\/v1|dapi\/v1)\/(?:exchangeInfo|ticker\/24hr)$/.test(target)
  if (isBulkTable) return isPrimary ? 8000 : 4000
  return isPrimary ? 5000 : 3500
}

export function responseError(code: number) {
  return code === 451
    ? 'HTTP 451 · 当前网络或地区不支持该端点'
    : code === 429 || code === 418
      ? '请求受限，等待恢复'
      : '行情接口 HTTP ' + code
}

const marketH2Pool = new H2FetchPool()

async function fetchJsonOnce(url: string, timeoutMs = 9500) {
  const res = await marketH2Pool.fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) {
    const err = await responseFailure(res)
    err.message = responseError(res.status)
    throw err
  }
  const result = (await res.json()) as any
  if (result?.code < 0)
    throw Object.assign(Error('币安未返回该交易对数据 ' + result.code), {
      code: result.code,
      msg: result.msg,
    })
  return result
}

export async function http(url: string, limits?: RequestLimits) {
  const targets = [url]
  if (url.startsWith(spotBase + '/api/v3/'))
    targets.push(...spotFallbackBases.map((base) => base + url.slice(spotBase.length)))
  let first: unknown
  for (const target of targets) {
    limits?.before(target)
    const wireUrl = slimPublicRestUrl(target)
    try {
      return await fetchJsonOnce(wireUrl, publicRestTimeoutMs(target, target === url))
    } catch (e: any) {
      if (detectLimit(e) || e.status < 500 || e.code < 0) throw e
      first ??= e
    }
  }
  throw first
}

class Socket {
  ws?: WebSocket
  timer?: NodeJS.Timeout
  idle?: NodeJS.Timeout
  done = false
  backoff = 1200
  last = 0
  constructor(
    private url: string,
    private streams: string[],
    private onData: (packet: any) => void,
    private onOpen?: () => void,
  ) {
    this.start()
  }
  start() {
    if (this.done) return
    const ws = (this.ws = new WebSocket(this.url, { handshakeTimeout: 9000, maxPayload: 8 * 1024 * 1024 }))
    ws.on('open', () => {
      if (this.streams.length) ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: this.streams, id: 1 }))
      this.onOpen?.()
      this.timer = setTimeout(() => ws.terminate(), 23 * 3600_000)
      const connected = Date.now()
      this.idle = setInterval(() => {
        if (Date.now() - Math.max(this.last, connected) > 90000) ws.terminate()
      }, 30000)
    })
    ws.on('message', (data) => {
      try {
        const event = JSON.parse(data.toString())
        if (event.error || event.code) {
          ws.terminate()
          return
        }
        if (Object.hasOwn(event, 'result')) return
        this.last = Date.now()
        this.backoff = 1200
        this.onData(event.data ?? event)
      } catch {
        /* ignore malformed or partial frames */
      }
    })
    ws.on('error', () => ws.terminate())
    ws.on('close', () => {
      clearInterval(this.idle)
      clearTimeout(this.timer)
      this.last = 0
      if (!this.done) {
        this.timer = setTimeout(() => this.start(), this.backoff + Math.random() * 400)
        this.backoff = Math.min(60000, this.backoff * 2)
      }
    })
  }
  close() {
    this.done = true
    clearInterval(this.idle)
    clearTimeout(this.timer)
    this.ws?.terminate()
  }
}

type Minute = { ts: number; price: number; volume: number }
export function movements(list: Minute[], now = Date.now()) {
  const a = list.at(-1)
  const out: Dict = {}
  if (!a || a.ts < now - minute * 2.2) return out
  for (const n of [1, 5, 15]) {
    const old = list.find((b) => b.ts === a.ts - minute * n)
    if (old) out['p' + n] = pct(a.price, old.price)
    const window = list.filter((x) => x.ts > a.ts - 2 * n * minute)
    if (window.length === 2 * n) {
      const sum = (arr: Minute[]) => arr.reduce((s, b) => s + b.volume, 0)
      const previous = sum(window.slice(0, n))
      if (previous > 0) out['v' + n] = sum(window.slice(n)) / previous
    }
  }
  return out
}

export function rank(rows: Dict[], v: Dict) {
  const sort = ['change', 'volume', 'p1', 'p5', 'p15', 'v1', 'v5', 'v15', 'oiChange', 'symbol'].includes(
    v.sort,
  )
    ? v.sort
    : 'volume'
  const filter = String(v.q || '')
    .trim()
    .toUpperCase()
  const matches = rows.filter(
    (r) => r.symbol.includes(filter) && r.volume >= Number(v.minVolume || 0) && (!v.favorites || r.favorite),
  )
  const covered = matches.filter((r) => r[sort] != null)
  const sorted = covered.sort(
    (a, b) => (v.asc ? -1 : 1) * (sort === 'symbol' ? a.symbol.localeCompare(b.symbol) : b[sort] - a[sort]),
  )
  return {
    rows: Number.isSafeInteger(v.limit) && v.limit > 0 ? sorted.slice(0, v.limit) : sorted,
    covered: covered.length,
    total: matches.length,
    up: matches.filter((r) => r.change > 0).length,
    down: matches.filter((r) => r.change < 0).length,
  }
}

export function updateQuote(events: Map<string, any>, pair: string, e: Dict) {
  if (e.s !== pair) return
  if (e.c) events.set('tick', { lastPrice: e.c, priceChangePercent: e.P, ts: e.E })
  if (e.e === 'markPriceUpdate' && Number.isFinite(+e.p) && +e.p > 0 && +e.E >= (events.get('mark')?.ts ?? 0))
    events.set('mark', { markPrice: e.p, lastFundingRate: e.r, nextFundingTime: e.T, ts: e.E })
}

type Cache = { at: number; until: number; promise: Promise<any> }
type Detail = { socket: Socket; at: number; events: Map<string, any> }

export function selectMinuteStreamPairs(m: Market, symbols: Dict[], watch: string[]): string[] {
  const fav = new Set(
    watch
      .filter((k) => k.startsWith(m + ':'))
      .map((k) => k.slice(m.length + 1)),
  )
  return symbols
    .filter((r) =>
      m === 'um'
        ? ['USDT', 'USDC'].includes(r.quoteAsset) || fav.has(r.symbol)
        : r.quoteAsset === 'USDT' || fav.has(r.symbol),
    )
    .map((r) => r.symbol)
    .sort()
}

export class Feeds {
  private cache = new Map<string, Cache>()
  private bgBlocked = new Map<string, { until: number; reason: string }>()
  private sockets: Record<Market, Socket[]> = { spot: [], um: [] }
  private started: Record<Market, boolean> = { spot: false, um: false }
  private quotes: Record<Market, Map<string, string>> = { spot: new Map(), um: new Map() }
  private tick: Record<Market, Map<string, Ticker>> = { spot: new Map(), um: new Map() }
  private minutes = new Map<string, Minute[]>()
  private oi = new Map<string, { ts: number; value: number }[]>()
  private details = new Map<string, Detail>()
  private marks = new Map<string, Dict>()
  private latestTicker = { spot: 0, um: 0 }
  private eligible: Record<Market, Set<string> | undefined> = { spot: undefined, um: undefined }
  private updated = { spot: 0, um: 0 }
  private timer?: NodeJS.Timeout
  private universe = { spot: '', um: '' }
  private queue: string[] = []
  private cycleStart = 0
  private batchSize = 3
  private nextScan = 0
  private scanning = false
  private done = false
  private pinnedDetails = new Map<string, number>()
  private oiFullDemandUntil = 0
  private oiQueueFullMode = false
  private priorityUmSymbolsProvider?: () => Iterable<string>
  private priorityMicroUniverse = ''
  private priorityMicroSockets: Socket[] = []
  readonly micro = new MicrostructureEngine()
  onRealtimeTick?: (ev: {
    market: Market
    symbol: string
    markPrice?: number
    lastPrice?: number
    bidPrice?: number
    askPrice?: number
    ts: number
  }) => void
  readonly errors = { spot: '', um: '' }
  constructor(
    private store: Store,
    private getData: (url: string) => Promise<any> = http,
  ) {}
  setPriorityUmSymbolsProvider(provider: () => Iterable<string>) {
    this.priorityUmSymbolsProvider = provider
  }
  async get(url: string, ttl = 3000, background = false) {
    const limits = requestLimits(this.store)
    const host = new URL(url).host,
      now = Date.now(),
      entry = this.cache.get(url)
    if (entry && entry.until > now) {
      limits.count(entry.until === Infinity ? 'merged' : 'hit')
      return entry.promise
    }
    if (background) {
      const block = this.bgBlocked.get(host)
      if (block && block.until > now) throw Object.assign(Error(block.reason), { status: 451 })
    }
    const read = async () => {
      if (this.getData === http) return http(url, limits)
      limits.before(url)
      return this.getData(url)
    }
    const promise = read()
      .then((result) => {
        if (this.cache.get(url) === item) item.until = Date.now() + ttl
        return result
      })
      .catch((e: any) => {
        if (this.cache.get(url) === item) this.cache.delete(url)
        const limit = detectLimit(e)
        if (limit) limits.limited(url, limit)
        if (e.status === 451) this.bgBlocked.set(host, { until: Date.now() + 120000, reason: msg(e) })
        throw e
      })
    const item = { at: now, until: Infinity, promise }
    this.cache.set(url, item)
    if (this.cache.size > 600) for (const [k, val] of this.cache) if (val.until < now) this.cache.delete(k)
    return promise
  }
  evictCache(prefixOrSubstring: string) {
    for (const k of this.cache.keys()) {
      if (k.includes(prefixOrSubstring)) this.cache.delete(k)
    }
  }
  pinDetail(m: Market, s: string, i = '15m', mark = false): string {
    const mkt = market(m),
      sym = symbol(s),
      iv = period(i),
      useMark = mkt === 'um' && !!mark
    const key = [mkt, sym, iv, useMark].join(':')
    const prev = this.pinnedDetails.get(key) ?? 0
    if (prev === 0 && this.pinnedDetails.size >= 24) {
      throw Error('后台常驻 K 线订阅已达上限 (24)，请先清理旧的唤醒 Hook')
    }
    this.pinnedDetails.set(key, prev + 1)
    if (mkt === 'um' && !this.oi.has(sym)) {
      this.nextScan = Math.min(this.nextScan, Date.now())
    }
    if (!this.done) {
      if (!this.timer) this.timer = setInterval(() => this.maintain(), 1000)
      this.detail(mkt, sym, iv, useMark)
    }
    return key
  }
  unpinDetail(key: string) {
    const cur = this.pinnedDetails.get(key) ?? 0
    if (cur <= 1) this.pinnedDetails.delete(key)
    else this.pinnedDetails.set(key, cur - 1)
  }
  isDetailPinned(key: string): boolean {
    return (this.pinnedDetails.get(key) ?? 0) > 0
  }
  private ensureDetailSlot() {
    let unpinnedCount = 0
    for (const k of this.details.keys()) if (!this.isDetailPinned(k)) unpinnedCount++
    if (unpinnedCount < 15) return
    let oldestKey = ''
    let oldestAt = Infinity
    for (const [k, d] of this.details) {
      if (this.isDetailPinned(k)) continue
      if (d.at < oldestAt) {
        oldestAt = d.at
        oldestKey = k
      }
    }
    if (oldestKey) {
      this.details.get(oldestKey)?.socket.close()
      this.details.delete(oldestKey)
    }
  }
  async info(m: Market, background = false) {
    const data = await this.get(roots[m] + '/exchangeInfo', 900000, background)
    return (data.symbols as Dict[]).filter(
      (x) => (x.status ?? x.contractStatus) === 'TRADING' && (m === 'spot' || x.contractType === 'PERPETUAL'),
    )
  }
  private addMinute(k: string, item: Minute) {
    const list = this.minutes.get(k) ?? []
    if (list.at(-1)?.ts === item.ts) list.pop()
    if (!list.length || list.at(-1)!.ts < item.ts) list.push(item)
    this.minutes.set(k, list.slice(-32))
  }
  private base(m: Market, kind = 'market') {
    return m === 'spot' ? 'wss://data-stream.binance.vision/ws' : 'wss://fstream.binance.com/' + kind + '/ws'
  }
  private addTicker(m: Market, r: any) {
    const s = r.symbol ?? r.s,
      p = +(r.lastPrice ?? r.c),
      ts = +(r.closeTime ?? r.E)
    if (!p || !ts || (this.tick[m].get(s)?.ts ?? 0) > ts) return
    this.tick[m].set(s, {
      symbol: s,
      price: p,
      volume: +(r.quoteVolume ?? r.q),
      change: Number(r.priceChangePercent ?? r.P ?? pct(p, +r.o) ?? 0),
      high: +(r.highPrice ?? r.h),
      low: +(r.lowPrice ?? r.l),
      ts,
    })
  }
  private emitRealtimeTick(
    m: Market,
    sym: string,
    patch: { markPrice?: number; lastPrice?: number; bidPrice?: number; askPrice?: number; ts?: number },
  ) {
    if (!this.onRealtimeTick) return
    const bbo = this.micro.peekBbo(m, sym, 10_000)
    const mk = m === 'um' ? Number(this.marks.get(sym)?.markPrice ?? 0) : 0
    const tk = Number(this.tick[m].get(sym)?.price ?? 0)
    try {
      this.onRealtimeTick({
        market: m,
        symbol: sym,
        markPrice: patch.markPrice ?? (mk > 0 ? mk : undefined),
        lastPrice: patch.lastPrice ?? (tk > 0 ? tk : undefined),
        bidPrice: patch.bidPrice ?? bbo?.bidPrice,
        askPrice: patch.askPrice ?? bbo?.askPrice,
        ts: patch.ts || Date.now(),
      })
    } catch {}
  }
  private syncPriorityMicroStreams() {
    if (this.done || !this.started.um) return
    const fav = this.store.get<string[]>('watch', ['spot:BTCUSDT', 'spot:ETHUSDT', 'um:BTCUSDT', 'um:ETHUSDT'])
    const syms = [...this.collectPriorityUmSymbols(fav)]
      .filter((s) => !this.eligible.um || this.eligible.um.has(s))
      .sort()
      .slice(0, 16)
    const sig = syms.join(',')
    if (!syms.length || sig === this.priorityMicroUniverse) return
    this.priorityMicroUniverse = sig
    for (const s of this.priorityMicroSockets.splice(0)) s.close()
    // Binance fstream splits orderbook (@bookTicker/@depth20) onto /public/ws and trades (@aggTrade) onto /market/ws
    this.priorityMicroSockets.push(
      new Socket(
        this.base('um', 'public'),
        syms.flatMap((s) => {
          const low = s.toLowerCase()
          return [low + '@bookTicker', low + '@depth20@500ms']
        }),
        (e) => {
          const sym = String(e?.s || '').toUpperCase()
          if (!sym) return
          const ts = Number(e.T || e.E || Date.now())
          const bids = e.bids ?? (Array.isArray(e.b) ? e.b : null)
          const asks = e.asks ?? (Array.isArray(e.a) ? e.a : null)
          if (Array.isArray(bids) && bids.length && Array.isArray(asks) && asks.length) {
            this.micro.onDepth('um', sym, bids, asks, ts)
            const b0 = Number(bids[0]?.[0]),
              a0 = Number(asks[0]?.[0])
            if (b0 > 0 && a0 >= b0) {
              this.emitRealtimeTick('um', sym, { bidPrice: b0, askPrice: a0, ts })
            }
            return
          }
          const bp = Number(e.b),
            bq = Number(e.B),
            ap = Number(e.a),
            aq = Number(e.A)
          if (bp > 0 && ap >= bp) {
            this.micro.onBookTicker('um', sym, bp, bq, ap, aq, ts)
            this.emitRealtimeTick('um', sym, { bidPrice: bp, askPrice: ap, ts })
          }
        },
      ),
      new Socket(
        this.base('um', 'market'),
        syms.map((s) => s.toLowerCase() + '@aggTrade'),
        (e) => {
          const sym = String(e?.s || '').toUpperCase()
          if (!sym || e?.e !== 'aggTrade') return
          const px = Number(e.p),
            qty = Number(e.q),
            ts = Number(e.T || e.E || Date.now())
          if (px > 0 && qty > 0) {
            this.micro.onAggTrade('um', sym, px, qty, Boolean(e.m), ts, e.a)
            this.emitRealtimeTick('um', sym, { lastPrice: px, ts })
          }
        },
      ),
    )
  }
  private listen(m: Market) {
    this.sockets[m].push(
      new Socket(this.base(m), ['!miniTicker@arr'], (batch) => {
        if (!Array.isArray(batch)) return
        for (const r of batch) {
          if (!r.s || !(this.eligible[m]?.has(r.s) ?? (m === 'spot' || /^[^_]+USD[TC]$/.test(r.s)))) continue
          this.addTicker(m, r)
          this.latestTicker[m] = Math.max(this.latestTicker[m], +r.E || 0)
          if (m === 'um' && +r.c > 0) {
            this.emitRealtimeTick('um', r.s, { lastPrice: +r.c, ts: +r.E || Date.now() })
          }
        }
      }),
    )
    if (m === 'um') {
      this.sockets.um.push(
        new Socket(this.base(m), ['!markPrice@arr@1s'], (batch) => {
          if (!Array.isArray(batch)) return
          for (const r of batch)
            if (r.s && r.e === 'markPriceUpdate' && +r.p > 0) {
              this.marks.set(r.s, {
                symbol: r.s,
                markPrice: r.p,
                indexPrice: r.i,
                lastFundingRate: r.r,
                nextFundingTime: r.T,
                time: r.E,
              })
              this.emitRealtimeTick('um', r.s, { markPrice: +r.p, ts: +r.E || Date.now() })
            }
        }),
      )
      this.syncPriorityMicroStreams()
    }
  }
  currentMark(s: string) {
    const mark = this.marks.get(s)
    return mark && Math.abs(Date.now() - mark.time) < 12000 ? mark : undefined
  }
  async liveQuote(s: string) {
    await this.start('um')
    return { ticker: this.item('um', s), mark: this.currentMark(s) }
  }
  async refresh(m: Market, background = false) {
    try {
      const [symbols, rows] = await Promise.all([
        this.info(m, background),
        this.get(roots[m] + '/ticker/24hr', 14000, background),
      ])
      if (this.done) return
      const eligible = (this.eligible[m] = new Set<string>(symbols.map((r) => r.symbol)))
      this.quotes[m] = new Map(symbols.map((r) => [r.symbol, r.quoteAsset]))
      for (const r of rows) if (eligible.has(r.symbol)) this.addTicker(m, r)
      for (const key of this.tick[m].keys()) if (!eligible.has(key)) this.tick[m].delete(key)
      const pairs = selectMinuteStreamPairs(m, symbols, this.store.get<string[]>('watch', []))
      this.updated[m] = Date.now()
      this.errors[m] = ''
      if (!this.started[m] || this.universe[m] === pairs.join()) return
      this.universe[m] = pairs.join()
      this.sockets[m].splice(m === 'um' ? 2 : 1).forEach((x) => x.close())
      const feed = (e: any) => {
        if (e.k?.x) this.addMinute(m + e.s, { ts: e.k.t, price: +e.k.c, volume: +e.k.q })
      }
      for (let i = 0; i < pairs.length; i += 150)
        this.sockets[m].push(
          new Socket(
            this.base(m),
            pairs.slice(i, i + 150).map((s) => s.toLowerCase() + '@kline_1m'),
            feed,
          ),
        )
    } catch (e: any) {
      const keepWarmState =
        background &&
        this.updated[m] > 0 &&
        Date.now() - this.updated[m] < 300_000 &&
        this.isStreamHealthy(m) &&
        !e?.localLimit &&
        !detectLimit(e) &&
        Number(e?.status) !== 451
      if (!keepWarmState) {
        this.errors[m] = msg(e)
      }
      throw e
    }
  }
  async start(m: Market) {
    if (this.started[m]) return
    this.started[m] = true
    this.listen(m)
    this.refreshing[m] = Date.now()
    if (!this.timer) this.timer = setInterval(() => this.maintain(), 1000)
    for (const r of this.store.db
      .prepare('SELECT * FROM samples WHERE market=? AND ts>? ORDER BY ts')
      .all(m, Date.now() - 32 * minute)) {
      const k = m + r.symbol
      this.addMinute(k, { ts: Number(r.ts), price: Number(r.price), volume: Number(r.volume) })
    }
    await this.refresh(m).catch(() => {})
  }
  private saved = 0
  private refreshing = { spot: 0, um: 0 }
  private isStreamHealthy(m: Market, now = Date.now()) {
    return this.sockets[m].length > 0 && this.sockets[m].every((s) => now - s.last < 45000)
  }
  private maintain() {
    const now = Date.now()
    for (const [k, d] of this.details)
      if (!this.isDetailPinned(k) && now - d.at > 25000) {
        d.socket.close()
        this.details.delete(k)
      }
    for (const m of ['spot', 'um'] as const) {
      if (!this.started[m]) continue
      const healthy = this.isStreamHealthy(m, now)
      if (now - this.refreshing[m] > (this.errors[m] ? 60000 : healthy ? 120000 : 15000)) {
        this.refreshing[m] = now
        void this.refresh(m, true).catch(() => {})
      }
      if (now - this.saved >= minute) {
        const groups = new Map<number, Dict[]>()
        for (const s of this.tick[m].keys()) {
          const a = this.minutes.get(m + s)?.at(-1)
          if (!a || a.ts < now - 3 * minute) continue
          const batch = groups.get(a.ts) ?? []
          batch.push({ ...a, symbol: s })
          groups.set(a.ts, batch)
        }
        for (const [ts, rows] of groups) this.store.samples(m, ts, rows)
      }
    }
    if (now - this.saved >= minute) this.saved = now
    if (this.started.um) this.syncPriorityMicroStreams()
    if (
      this.started.um &&
      !this.errors.um &&
      this.updated.um &&
      !this.scanning &&
      this.tick.um.size &&
      now >= this.nextScan
    )
      void this.scanOI()
  }
  private collectPriorityUmSymbols(watchList: string[]): Set<string> {
    const out = new Set<string>(['BTCUSDT', 'ETHUSDT'])
    for (const item of watchList) {
      if (typeof item === 'string' && item.startsWith('um:')) {
        const s = item.slice(3).trim().toUpperCase()
        if (s) out.add(s)
      }
    }
    for (const key of this.pinnedDetails.keys()) {
      const [mkt, sym] = key.split(':')
      if (mkt === 'um' && sym) out.add(sym)
    }
    for (const key of this.details.keys()) {
      const [mkt, sym] = key.split(':')
      if (mkt === 'um' && sym) out.add(sym)
    }
    if (this.priorityUmSymbolsProvider) {
      try {
        for (const raw of this.priorityUmSymbolsProvider()) {
          const s = String(raw || '').trim().toUpperCase()
          if (s) out.add(s)
        }
      } catch {}
    }
    return out
  }
  private async scanOI() {
    this.scanning = true
    let rerunFullImmediately = false
    try {
      const now = Date.now()
      const fullMode = now < this.oiFullDemandUntil
      const fav = this.store.get<string[]>('watch', [
        'spot:BTCUSDT',
        'spot:ETHUSDT',
        'um:BTCUSDT',
        'um:ETHUSDT',
      ])
      if (this.queue.length && this.oiQueueFullMode !== fullMode) {
        this.queue = []
      }
      if (!this.queue.length) {
        this.cycleStart = now
        this.oiQueueFullMode = fullMode
        const prioritySet = fullMode ? null : this.collectPriorityUmSymbols(fav)
        this.queue = [...this.tick.um.values()]
          .filter((r) => {
            const quoteOk = this.quotes.um.has(r.symbol)
              ? ['USDT', 'USDC'].includes(this.quotes.um.get(r.symbol)!)
              : /USD[TC]$/.test(r.symbol)
            if (!quoteOk) return false
            return fullMode || !prioritySet || prioritySet.has(r.symbol)
          })
          .sort(
            (a, b) =>
              Number(fav.includes('um:' + b.symbol)) - Number(fav.includes('um:' + a.symbol)) ||
              b.volume - a.volume,
          )
          .map((r) => r.symbol)
        this.batchSize = fullMode
          ? Math.max(1, Math.ceil(this.queue.length / 235))
          : Math.max(1, Math.min(4, this.queue.length || 1))
      }
      if (!this.queue.length) {
        if (!fullMode && Date.now() < this.oiFullDemandUntil) {
          this.nextScan = 0
          rerunFullImmediately = true
        } else {
          this.nextScan = Math.max(this.nextScan, this.cycleStart + 300000)
        }
        return
      }
      const batch = this.queue.splice(0, this.batchSize)
      await Promise.all(
        batch.map(async (s) => {
          if (this.done) return
          try {
            const r = await this.get(
              umBase + '/fapi/v1/openInterest?symbol=' + encodeURIComponent(s),
              45000,
              true,
            )
            const list = (this.oi.get(s) || []).filter((x) => x.ts > r.time - 8 * minute)
            list.push({ ts: +r.time, value: +r.openInterest })
            this.oi.set(s, list)
          } catch (e: any) {
            const delay = e?.status === 451 ? 120000 : e?.delay ? e.delay * 1000 : 15000
            this.nextScan = Math.max(this.nextScan, Date.now() + delay)
          }
        }),
      )
      if (!fullMode && Date.now() < this.oiFullDemandUntil) {
        this.queue = []
        this.nextScan = 0
        rerunFullImmediately = true
      } else if (!this.queue.length) {
        this.nextScan = Math.max(this.nextScan, this.cycleStart + 300000)
      }
    } finally {
      this.scanning = false
      if (rerunFullImmediately && !this.done && !this.errors.um && this.tick.um.size) {
        void this.scanOI()
      }
    }
  }
  item(m: Market, s: string) {
    const r = this.tick[m].get(s)
    if (!r || (!this.eligible[m] && Math.abs(Date.now() - r.ts) > 45000)) return null
    const data: Dict = { ...r, ...movements(this.minutes.get(m + s) ?? []) }
    const list = this.oi.get(s) || [],
      cur = list.at(-1),
      before = list.findLast((x) => x.ts <= (cur?.ts ?? 0) - 280000)
    if (m === 'um') data.mark = this.currentMark(s)
    if (m === 'um' && cur && Date.now() - cur.ts < 370000) {
      data.oi = cur.value
      data.oiTime = cur.ts
      if (before && cur.ts - before.ts < 365000) data.oiChange = pct(cur.value, before.value)
    }
    return data
  }
  async overview(v: Dict) {
    const m = market(v.market)
    if (m === 'um' && v.sort === 'oiChange') {
      const wasFull = Date.now() < this.oiFullDemandUntil
      this.oiFullDemandUntil = Date.now() + 15 * minute
      if (!wasFull) {
        this.queue = []
        this.nextScan = 0
      }
    }
    await this.start(m)
    if (
      m === 'um' &&
      v.sort === 'oiChange' &&
      !this.scanning &&
      !this.errors.um &&
      this.tick.um.size &&
      !this.done
    ) {
      void this.scanOI()
    }
    if (!this.updated[m] && !this.errors[m]) await this.refresh(m).catch(() => {})
    if (!this.updated[m] && !this.latestTicker[m] && !v.stream) {
      for (let i = 0; i < 30 && !this.latestTicker[m] && !this.done; i++)
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
    const watch = this.store.get<string[]>('watch', [
      'spot:BTCUSDT',
      'spot:ETHUSDT',
      'um:BTCUSDT',
      'um:ETHUSDT',
    ])
    const targetQuote = ['USDT', 'USDC', 'all'].includes(String(v.quote || '')) ? String(v.quote) : 'USDT'
    const all = targetQuote === 'all' || v.favorites || !!String(v.q || '').trim()
    const rows = [...this.tick[m].keys()]
      .filter((s) =>
        all || (this.quotes[m].has(s) ? this.quotes[m].get(s) === targetQuote : s.endsWith(targetQuote)),
      )
      .map((s) => this.item(m, s))
      .filter((r): r is Dict => !!r)
      .map((r) => ({
        ...r,
        quote: this.quotes[m].get(r.symbol),
        favorite: watch.includes(m + ':' + r.symbol),
      }))
    return {
      ...rank(rows, v),
      watch,
      bench: ['BTCUSDT', 'ETHUSDT'].map((s) => this.item(m, s)).filter(Boolean),
      error: this.errors[m],
      partial: !!this.errors[m] && !!this.latestTicker[m],
      asOf: Math.max(this.updated[m], this.latestTicker[m]),
      live: Date.now() - (this.sockets[m][0]?.last || 0) < 12000,
    }
  }
  private detail(m: Market, s: string, i: string, mark = false) {
    const key = [m, s, i, mark].join(':')
    if (!this.details.has(key) && !this.done) {
      this.ensureDetailSlot()
      const name = s.toLowerCase()
      const events = new Map<string, any>()
      const klinePath =
        roots[m] +
        (mark ? '/markPriceKlines' : '/klines') +
        '?symbol=' +
        encodeURIComponent(s) +
        '&interval=' +
        i +
        '&limit=500'
      const socket = new Socket(
        this.base(m),
        [
          name + (mark ? '@markPriceKline_' : '@kline_') + i,
          name + '@aggTrade',
          ...(m === 'um' ? [name + '@markPrice@1s'] : []),
        ],
        (e) => {
          if (e.k) {
            const k = e.k
            events.set('kTime', Date.now())
            const parsed = parseBars([[k.t, k.o, k.h, k.l, k.c, k.v, k.T, k.q, 0, 0, k.Q]])[0]
            if (parsed) {
              parsed.forming = !Boolean(k.x)
              events.set('k', parsed)
              if (k.x) {
                events.set('lastClosedK', { ...parsed, forming: false })
              }
            }
          }
          if (e.p && e.e === 'markPriceUpdate') {
            events.set('mark', e)
            if (+e.p > 0) this.emitRealtimeTick(m, s, { markPrice: +e.p, ts: +(e.E || Date.now()) })
          }
          if (e.e === 'aggTrade') {
            events.set('trade', e)
            if (+e.p > 0 && +e.q > 0) {
              const ts = +(e.T || e.E || Date.now())
              this.micro.onAggTrade(m, s, +e.p, +e.q, Boolean(e.m), ts)
              this.emitRealtimeTick(m, s, { lastPrice: +e.p, ts })
            }
          }
        },
        () => {
          // Evict cached REST klines upon WS open/reconnect so any missed closed bars are backfilled cleanly
          this.cache.delete(klinePath)
        },
      )
      this.details.set(key, { at: Date.now(), events, socket })
    }
    const d = this.details.get(key)
    if (d) d.at = Date.now()
    return d
  }
  async chart(v: Dict) {
    const m = market(v.market),
      s = symbol(v.symbol),
      i = period(v.interval || '15m'),
      mark = m === 'um' && !!v.mark
    const end = v.end ? Number(v.end) : undefined
    const path =
      roots[m] +
      (mark ? '/markPriceKlines' : '/klines') +
      '?symbol=' +
      encodeURIComponent(s) +
      '&interval=' +
      i +
      '&limit=500' +
      (end ? '&endTime=' + end : '')
    const prev = this.details.get([m, s, i, mark].join(':'))
    const ttl = end ? 600000 : prev && Date.now() - prev.socket.last < 5000 ? 15000 : 4000
    let raw = await this.get(path, ttl)
    let cachedAt = this.cache.get(path)?.at ?? Date.now()
    let bars = parseBars(raw)
    if (!bars.length) throw Error('无可用 K 线')

    // Aligned A1: Never treat a pre-close cached REST snapshot as closed simply because local Date.now() crossed last.end!
    if (!end && cachedAt <= bars.at(-1)!.end && Date.now() > bars.at(-1)!.end) {
      this.cache.delete(path)
      raw = await this.get(path, ttl)
      cachedAt = this.cache.get(path)?.at ?? Date.now()
      bars = parseBars(raw)
      if (!bars.length) throw Error('无可用 K 线')
    }
    if (!end) {
      for (const b of bars) {
        if (b.end >= cachedAt) b.forming = true
      }
    }

    const d = !end && v.stream ? this.detail(m, s, i, mark) : undefined
    const k = (d && Date.now() - (d.events.get('kTime') || 0) < 8000 ? d.events.get('k') : undefined) as
      Bar | undefined
    if (k && k.time >= bars.at(-1)!.time) {
      if (k.time === bars.at(-1)!.time) {
        bars[bars.length - 1] = { ...k }
        if (k.forming && Date.now() > k.end) {
          this.cache.delete(path)
        }
      } else if (k.time * 1000 === bars.at(-1)!.end + 1) {
        const sealedPrev = d?.events.get('lastClosedK') as Bar | undefined
        if (sealedPrev && sealedPrev.time === bars.at(-1)!.time) {
          bars[bars.length - 1] = { ...sealedPrev, forming: false }
        } else if (bars.at(-1)!.forming) {
          this.cache.delete(path)
          const freshRaw = await this.get(path, ttl)
          const freshAt = this.cache.get(path)?.at ?? Date.now()
          const freshBars = parseBars(freshRaw)
          if (freshBars.length) {
            for (const b of freshBars) {
              if (b.end >= freshAt) b.forming = true
            }
            bars = freshBars
          }
        }
        if (k.time > bars.at(-1)!.time) bars.push({ ...k })
        else if (k.time === bars.at(-1)!.time) bars[bars.length - 1] = { ...k }
      } else {
        this.cache.delete(path)
      }
    }
    if (bars.length) this.micro.seedFromBars(m, s, bars)
    return { bars, live: !!k, mark: d?.events.get('mark')?.p }
  }
  peekTapeBook(m: string, pair: string): { askPrice?: string; bidPrice?: string } | undefined {
    const mkt = market(m)
    const fastBbo = this.micro.peekBbo(mkt, pair, 10_000)
    if (fastBbo) {
      return { bidPrice: String(fastBbo.bidPrice), askPrice: String(fastBbo.askPrice) }
    }
    const book = this.details.get(`${m}:${pair}:depth`)?.events.get('book')
    if (!book || !(Math.abs(Date.now() - Number(book.T || 0)) < 10_000)) return undefined
    const askPrice = book.asks?.[0]?.[0]
    const bidPrice = book.bids?.[0]?.[0]
    return askPrice || bidPrice ? { askPrice, bidPrice } : undefined
  }
  private async publicData(m: string, path: string, args: Dict, ttl: number, api: Gateway, method: string) {
    const root = m === 'cm' ? 'https://dapi.binance.com/dapi/v1' : roots[market(m)]
    const url = root + '/' + path + (Object.keys(args).length ? '?' + new URLSearchParams(args) : '')
    try {
      return await this.get(url, ttl)
    } catch (e) {
      // Never dump high-frequency depth or 80-weight full-market ticker24hr polls onto the authenticated MCP gateway!
      const venue = venueFor(m)
      if (
        (e as any)?.localLimit ||
        detectLimit(e) ||
        !api.account ||
        path !== 'exchangeInfo' ||
        (api as any).isRateLimited?.(Date.now(), venue)
      )
        throw e
      const key = 'fallback:' + url
      const prev = this.fallback.get(key)
      if (prev && Date.now() - prev.ts < ttl) return prev.data
      const data = api.read(venue + '.' + method, args).catch((err) => {
        if (this.fallback.get(key)?.data === data) this.fallback.delete(key)
        throw err
      })
      this.fallback.set(key, { ts: Date.now(), data })
      if (this.fallback.size > 90) this.fallback.delete(this.fallback.keys().next().value!)
      return data
    }
  }
  private fallback = new Map<string, { ts: number; data: Promise<any> }>()
  async preview(m: string, pair: string, api: Gateway) {
    const spot = m === 'spot'
    let result = await this.publicData(
      m,
      'exchangeInfo',
      {},
      300000,
      api,
      spot ? 'exchangeInfo' : 'exchangeInformation',
    )
    if (spot && (!Array.isArray(result?.symbols) || !result.symbols.some((x: Dict) => x?.symbol === pair))) {
      result = await this.publicData('spot', 'exchangeInfo', { symbol: pair }, 300000, api, 'exchangeInfo')
    }
    const { s, f } = readRules(result, pair)
    return { ...displayRules(venueFor(m), pair, s, f), account: '', preview: true }
  }
  async pairs(m: string, api: Gateway) {
    const spot = m === 'spot'
    const [info, ticks] = await Promise.all([
      this.publicData(m, 'exchangeInfo', {}, 300000, api, spot ? 'exchangeInfo' : 'exchangeInformation'),
      this.publicData(
        m,
        'ticker/24hr',
        {},
        12000,
        api,
        spot ? 'ticker24hr' : 'ticker24hrPriceChangeStatistics',
      ).catch(() => []),
    ])
    const t = new Map<string, Dict>(Array.isArray(ticks) ? ticks.map((r: Dict) => [r.symbol, r]) : [])
    return info.symbols
      .filter((x: Dict) => (x.status ?? x.contractStatus) === 'TRADING' && x.isSpotTradingAllowed !== false)
      .map((x: Dict) => {
        const r = t.get(x.symbol)
        return {
          symbol: x.symbol,
          quote: x.quoteAsset,
          base: x.baseAsset,
          price: r?.lastPrice,
          change: r?.priceChangePercent == null ? null : +r.priceChangePercent,
          volume: m === 'cm' ? Number(r?.volume) * Number(x.contractSize) : Number(r?.quoteVolume),
        }
      })
      .sort((a: Dict, b: Dict) => (b.volume || 0) - (a.volume || 0))
  }
  async tape(m: 'spot' | 'um' | 'cm', pair: string, api: Gateway) {
    if (!this.timer && !this.done) this.timer = setInterval(() => this.maintain(), 1000)
    const key = m + ':' + pair + ':depth',
      spot = m === 'spot',
      cm = m === 'cm'
    const stream = (
      id: string,
      kind: string,
      topics: string[],
      on: (x: Dict, events: Map<string, any>) => void,
    ) => {
      if (!this.done && !this.details.has(id)) {
        this.ensureDetailSlot()
        const events = new Map<string, any>()
        const socket = new Socket(
          cm ? 'wss://dstream.binance.com/ws' : this.base(m, kind),
          topics.map((t) => pair.toLowerCase() + '@' + t),
          (e) => on(e, events),
        )
        this.details.set(id, { socket, events, at: Date.now() })
      }
      const d = this.details.get(id)
      if (d) d.at = Date.now()
      return d?.events
    }
    const depth = stream(key, 'public', ['depth20'], (e, events) => {
      const bids = e.bids ?? e.b,
        asks = e.asks ?? e.a
      if (Array.isArray(bids) && bids.length && Array.isArray(asks) && asks.length) {
        const ts = Number(e.T || e.E || Date.now())
        events.set('book', { bids, asks, T: ts })
        if (m === 'spot' || m === 'um') this.micro.onDepth(m, pair, bids, asks, ts)
      }
    })?.get('book')
    const quotes = stream(
      key + ':quote',
      'market',
      spot ? ['ticker'] : ['ticker', 'markPrice@1s'],
      (e, events) => updateQuote(events, pair, e),
    )
    const fresh = (ts: number) => Math.abs(Date.now() - ts) < 5000
    const start = Date.now()
    const [d, r, f] = await Promise.all([
      fresh(depth?.T)
        ? depth
        : this.publicData(
            m,
            'depth',
            { symbol: pair, limit: 20 },
            1900,
            api,
            spot ? 'depth' : 'orderBook',
          ).then((x) => {
            if (!x.T) {
              const k = 'asOf'
              x[k] ??= start
            }
            return x
          }),
      fresh(quotes?.get('tick')?.ts)
        ? quotes!.get('tick')
        : this.publicData(
            m,
            'ticker/24hr',
            { symbol: pair },
            5000,
            api,
            spot ? 'ticker24hr' : 'ticker24hrPriceChangeStatistics',
          ).catch(() => null),
      spot
        ? null
        : fresh(quotes?.get('mark')?.ts)
          ? quotes!.get('mark')
          : this.publicData(
              m,
              'premiumIndex',
              { symbol: pair },
              6000,
              api,
              cm ? 'indexPriceAndMarkPrice' : 'markPrice',
            ).catch(() => null),
    ])
    const one = (x: any) => (Array.isArray(x) ? x.find((t) => t.symbol === pair) : x)
    const tick = one(r),
      mark = one(f)
    return {
      symbol: pair,
      bids: d.bids,
      asks: d.asks,
      ts: d.T ?? d.asOf,
      last: tick?.lastPrice,
      change: tick?.priceChangePercent == null ? null : +tick.priceChangePercent,
      mark: mark?.markPrice,
      rate: mark?.lastFundingRate,
      next: mark?.nextFundingTime,
    }
  }
  async book(v: Dict) {
    const m = market(v.market),
      pair = symbol(v.symbol),
      s = encodeURIComponent(pair)
    const key = m + ':' + s + ':depth'
    if (!this.details.has(key) && !this.done) {
      this.ensureDetailSlot()
      const events = new Map<string, any>()
      const socket = new Socket(this.base(m, 'public'), [pair.toLowerCase() + '@depth20'], (e) => {
        const bids = e.bids ?? e.b,
          asks = e.asks ?? e.a
        if (Array.isArray(asks) && asks.length && Array.isArray(bids) && bids.length) {
          const ts = Number(e.T || e.E || Date.now())
          events.set('book', { bids, asks, T: ts })
          this.micro.onDepth(m, pair, bids, asks, ts)
        }
      })
      this.details.set(key, { socket, events, at: Date.now() })
    }
    const d = this.details.get(key)
    if (d) d.at = Date.now()
    const live = d?.events.get('book')
    const fresh = !!live && Math.abs(Date.now() - live.T) < 4000
    const [depth, trades] = await Promise.all([
      fresh ? live : this.get(roots[m] + '/depth?symbol=' + s + '&limit=20', 2200),
      this.get(roots[m] + '/trades?symbol=' + s + '&limit=20', 2500),
    ])
    if (!fresh && Array.isArray(depth?.bids) && Array.isArray(depth?.asks)) {
      this.micro.onDepth(m, pair, depth.bids, depth.asks, Number(depth.T || Date.now()))
    }
    const preSnap = this.micro.snapshot(m, pair)
    if (preSnap.vwap1h == null) {
      const mins = this.minutes.get(m + pair)
      if (mins?.length) {
        this.micro.seedFromBars(
          m,
          pair,
          mins.map((x) => ({
            time: x.ts,
            open: x.price,
            high: x.price,
            low: x.price,
            close: x.price,
            volume: x.price > 0 ? x.volume / x.price : 0,
            quoteVolume: x.volume,
          })),
        )
      }
    }
    if (preSnap.takerBuyRatio5m == null && Array.isArray(trades)) {
      for (const tr of trades) {
        if (+tr.price > 0 && +tr.qty > 0) {
          this.micro.onAggTrade(
            m,
            pair,
            +tr.price,
            +tr.qty,
            Boolean(tr.isBuyerMaker),
            Number(tr.time || Date.now()),
            tr.id ?? tr.a,
          )
        }
      }
    }
    const buys = trades
      .filter((r: any) => !r.isBuyerMaker)
      .reduce((n: number, r: any) => n + Number(r.qty), 0)
    return {
      live: fresh,
      bids: depth.bids,
      asks: depth.asks,
      spread: Number(depth.asks[0]?.[0]) - Number(depth.bids[0]?.[0]),
      buys,
      sells: trades.reduce((n: number, r: any) => n + Number(r.qty), 0) - buys,
      trades: [...trades].reverse(),
      microstructure: this.micro.snapshot(m, pair),
      asOf: depth.T || trades.at(-1)?.time,
    }
  }
  async derivatives(v: Dict) {
    const pair = symbol(v.symbol)
    const s = encodeURIComponent(pair)
    const validPeriods = new Set(['5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d'])
    const rawPeriod = String(v.period ?? '').trim()
    const period = validPeriods.has(rawPeriod) ? rawPeriod : '5m'
    const rawLimit = Number(v.limit)
    const limit = Number.isFinite(rawLimit) && v.limit !== undefined && v.limit !== ''
      ? Math.min(96, Math.max(4, Math.trunc(rawLimit)))
      : 24
    void this.start('um')
    const paths: Dict = {
      premium: '/fapi/v1/premiumIndex',
      oi: '/fapi/v1/openInterest',
      funding: '/fapi/v1/fundingRate',
      oiHist: '/futures/data/openInterestHist',
      global: '/futures/data/globalLongShortAccountRatio',
      accounts: '/futures/data/topLongShortAccountRatio',
      positions: '/futures/data/topLongShortPositionRatio',
      taker: '/futures/data/takerlongshortRatio',
      future: '/fapi/v1/ticker/price',
      spot: '/ticker/price',
    }
    const data: Dict = { errors: {}, period, limit }
    await Promise.all(
      Object.entries(paths).map(async ([k, p]) => {
        try {
          data[k] = await this.get(
            (k === 'spot' ? roots.spot : umBase) +
              p +
              '?symbol=' +
              s +
              (p.startsWith('/futures') ? `&period=${period}&limit=${limit}` : k === 'funding' ? '&limit=8' : ''),
            p.startsWith('/futures') || k === 'funding' ? 60000 : 12000,
          )
        } catch (e) {
          data.errors[k] = msg(e)
        }
      }),
    )
    if (!data.premium && !this.currentMark(pair)) {
      for (let i = 0; i < 25 && !this.currentMark(pair) && !this.done; i++)
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
    if (this.currentMark(pair)) {
      data.premium = this.currentMark(pair)
      data.source = 'markPriceUpdate'
      delete data.errors.premium
    }
    const tick = this.item('um', pair)
    if (!data.future && tick && Math.abs(Date.now() - tick.ts) < 15000) data.future = tick
    if (data.spot?.price && data.future?.price) data.basis = pct(+data.future.price, +data.spot.price)
    if (!data.premium && !data.oi && !data.oiHist) throw Error(data.errors.premium || '缺少合约数据')
    return data
  }
  stop() {
    this.done = true
    clearInterval(this.timer)
    this.priorityMicroSockets.splice(0).forEach((w) => w.close())
    Object.values(this.sockets)
      .flat()
      .forEach((w) => w.close())
    this.details.forEach((d) => d.socket.close())
    marketH2Pool.resetSessions()
  }
}
