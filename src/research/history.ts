import {
  detectLimit,
  limitedError,
  RequestLimits,
  responseFailure,
  type PublicAccess,
} from '../shared/requestLimits'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync, statSync, existsSync, copyFileSync, constants, realpathSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { periods, market, period, symbol, type Dict } from '../shared/model'
import { parseBars, type Bar } from '../market/analysis'
import { requireOK } from './rules'
import { fundingExpiry, type Metric, type Funding } from './engine'

export const day = 86400000
const month = (t: number, n = 0) => {
  const d = new Date(t)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)
}
export function step(i: string) {
  return periods[period(i)] * 1000
}
export function floor(t: number, i: string) {
  const off = i === '1w' ? 4 * day : 0
  return Math.floor((t - off) / step(i)) * step(i) + off
}
export const dateKey = (ts: number) => new Date(ts).toISOString().slice(0, 10)
export type Kind = 'klines' | 'metrics' | 'fundingRate' | 'markPriceKlines'
export type Source = { market: 'spot' | 'um'; symbol: string; interval: string; kind: Kind }
export type Retention = { match: Partial<Source>; years: 1 | 3 | 5 | 'all' | 'date'; since?: number }
export type Settings = { dir: string; gib: number; policies: Retention[]; enabled: boolean; plans: Source[] }

export function initialSettings(home: string): Settings {
  return { dir: join(home, 'market-data'), gib: 20, policies: [], enabled: false, plans: [] }
}
export const researchSymbol = (s: unknown) => symbol(typeof s === 'string' ? s.trim() : s)
export function source(v: Dict): Source {
  const kind = v.kind ?? 'klines',
    m = market(v.market)
  requireOK(
    ['klines', 'markPriceKlines', 'metrics', 'fundingRate'].includes(kind) &&
      (m === 'um' || kind === 'klines'),
    '不支持的数据类型',
  )
  return {
    market: m,
    symbol: researchSymbol(v.symbol),
    kind,
    interval: kind === 'metrics' ? '5m' : kind === 'fundingRate' ? 'event' : period(v.interval ?? '15m'),
  }
}
export const key = (s: Source) => [s.market, s.symbol, s.kind, s.interval].join(':')
export function keepSince(s: Source, cfg: Settings, watch: string[], now = Date.now()) {
  const rule = cfg.policies.find((p) => Object.entries(p.match).every(([k, v]) => v === (s as Dict)[k]))
  const n =
    rule?.years ??
    (['BTCUSDT', 'ETHUSDT'].includes(s.symbol) ? 5 : watch.includes(s.market + ':' + s.symbol) ? 3 : 0)
  if (n === 'date') return rule!.since!
  if (n === 'all') return s.market === 'spot' ? Date.UTC(2017, 6) : Date.UTC(2019, 8)
  if (!n) return now - 7 * day
  const d = new Date(now)
  d.setUTCFullYear(d.getUTCFullYear() - n)
  return d.getTime()
}
export function validateSettings(cfg: Settings) {
  requireOK(isAbsolute(cfg.dir) && cfg.dir.length < 1024, '需要绝对目录')
  requireOK(Number.isFinite(cfg.gib) && cfg.gib >= 0.01 && cfg.gib <= 100000, '容量上限无效')
  requireOK(Array.isArray(cfg.policies) && Array.isArray(cfg.plans), '配置无效')
  for (const p of cfg.policies) {
    requireOK(
      [1, 3, 5, 'all', 'date'].includes(p.years) &&
        (p.years !== 'date' ||
          (Number.isSafeInteger(p.since) && p.since! >= Date.UTC(2017, 0) && p.since! <= Date.now())),
      '保存日期无效',
    )
    requireOK(
      Object.keys(p.match).every((k) => ['symbol', 'market', 'interval', 'kind'].includes(k)),
      '保存范围无效',
    )
    if (p.match.symbol) symbol(p.match.symbol)
    if (p.match.market) market(p.match.market)
    if (p.match.interval && p.match.interval !== 'event') period(p.match.interval)
    if (p.match.kind) source({ market: 'um', symbol: 'BTCUSDT', kind: p.match.kind })
  }
  cfg.plans = cfg.plans.map(source)
  return cfg
}

const ms = (n: number) => (n > 1e14 ? Math.floor(n / 1000) : n)
export type Point = Bar | Metric | Funding
export const timestamp = (p: Point) => ('ts' in p ? p.ts : p.time * 1000)

// Accept authentic exchange bars (including non-aligned post-maintenance candles), only filtering NaN/corrupt values.
function sanitizePoint(p: Point): Point | null {
  const t = timestamp(p)
  if (!Number.isFinite(t) || t < Date.UTC(2015, 0) || t > Date.now() + 2 * day) return null
  if ('open' in p) {
    if (
      ![p.open, p.high, p.low, p.close, p.end].every(Number.isFinite) ||
      p.low <= 0 ||
      p.high < Math.max(p.open, p.close, p.low) ||
      p.low > Math.min(p.open, p.close) ||
      p.end < p.time * 1000
    )
      return null
    return {
      ...p,
      volume: Number.isFinite(p.volume) && p.volume! >= 0 ? p.volume : 0,
      quote: Number.isFinite(p.quote) && p.quote! >= 0 ? p.quote : 0,
      buy: Number.isFinite(p.buy) && p.buy! >= 0 ? p.buy : 0,
    }
  }
  if ('rate' in p) {
    if (!Number.isFinite(p.rate) || (p.hours != null && (!Number.isFinite(p.hours) || p.hours < 0))) return null
    return p
  }
  if (
    typeof p.oi !== 'number' ||
    !Number.isFinite(p.oi) ||
    p.oi < 0 ||
    typeof p.ratio !== 'number' ||
    !Number.isFinite(p.ratio) ||
    p.ratio <= 0
  )
    return null
  return p
}

export function archiveRows(s: Source, zip: Uint8Array, sha: string) {
  requireOK(
    /^[\da-f]{64}$/i.test(sha) && createHash('sha256').update(zip).digest('hex') === sha.toLowerCase(),
    '归档校验失败',
  )
  let uncompressed = 0
  const files = Object.values(
    unzipSync(zip, {
      filter: (f) => {
        uncompressed += f.originalSize
        return /\.csv$/i.test(f.name) && uncompressed <= 128 * 1024 * 1024
      },
    }),
  )
  requireOK(files.length === 1, '归档内容不正确')
  const lines = strFromU8(files[0]).trim().split(/\r?\n/)
  if (lines.length && !/^\d/.test(lines[0])) lines.shift()
  const rows: Point[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    const a = line.split(',')
    let point: Point | null = null
    if (s.kind === 'metrics') {
      if (a[1] && a[1] !== s.symbol) continue
      if (!a[2] || !a[6] || +a[6] <= 0) continue
      point = sanitizePoint({ ts: Date.parse(a[0].replace(' ', 'T') + 'Z'), oi: +a[2], ratio: +a[6] })
    } else if (s.kind === 'fundingRate') {
      point = sanitizePoint({ ts: ms(+a[0]), hours: +a[1] || undefined, rate: +a[2] })
    } else {
      const bar = parseBars([[ms(+a[0]), ...a.slice(1, 6), ms(+a[6]), ...a.slice(7)]])[0]
      if (bar) point = sanitizePoint(bar)
    }
    if (point) rows.push(point)
  }
  return rows
}

export function archiveURL(s: Source, t: number, daily: boolean) {
  const date = dateKey(t).slice(0, daily ? 10 : 7),
    part = ['metrics', 'fundingRate'].includes(s.kind) ? s.kind : s.interval
  const pair = encodeURIComponent(s.symbol)
  return (
    'https://data.binance.vision/data/' +
    (s.market === 'um' ? 'futures/um' : 'spot') +
    '/' +
    (daily ? 'daily' : 'monthly') +
    '/' +
    s.kind +
    '/' +
    pair +
    '/' +
    (part === s.interval ? part + '/' : '') +
    pair +
    '-' +
    part +
    '-' +
    date +
    '.zip'
  )
}

const file = 'binance-market-v1.sqlite'
export function moveStore(from: string, to: string) {
  mkdirSync(to, { recursive: true })
  if (!existsSync(from) || realpathSync(from) === realpathSync(to)) return
  const a = join(from, file),
    b = join(to, file)
  requireOK(!existsSync(b), '目标已存在行情库，请选择新目录')
  if (!existsSync(a)) return
  const db = new DatabaseSync(a)
  try {
    const status = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
    requireOK(!status?.busy, '行情库正在使用')
  } finally {
    db.close()
  }
  copyFileSync(a, b, constants.COPYFILE_EXCL)
  const dest = new DatabaseSync(b, { readOnly: true })
  try {
    requireOK(dest.prepare('PRAGMA quick_check').get()?.quick_check === 'ok', '复制校验失败')
  } finally {
    dest.close()
  }
}

type Notice = (label: string, done?: number, total?: number) => void
export class History {
  db: DatabaseSync
  readonly path: string
  constructor(
    public cfg: Settings,
    private watch: string[],
    private notify: Notice = () => {},
    private fetcher: typeof fetch = fetch,
    private access: PublicAccess = new RequestLimits(),
  ) {
    validateSettings(cfg)
    mkdirSync(cfg.dir, { recursive: true })
    this.path = join(cfg.dir, file)
    this.db = new DatabaseSync(this.path)
    this.db.exec(`PRAGMA busy_timeout=5000;PRAGMA auto_vacuum=INCREMENTAL;PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS series(k TEXT NOT NULL,t INTEGER NOT NULL,v TEXT NOT NULL,PRIMARY KEY(k,t)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS blocks(k TEXT,u TEXT,digest TEXT,checked INTEGER,PRIMARY KEY(k,u)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS usage(k TEXT PRIMARY KEY,at INTEGER);`)
  }
  close() {
    this.db.close()
  }
  get bytes() {
    return [this.path, this.path + '-wal'].reduce(
      (n, p) => n + (statSync(p, { throwIfNoEntry: false })?.size ?? 0),
      0,
    )
  }
  inventory() {
    const rows = this.db
      .prepare(
        'SELECT k,min(t) first,max(t) last,count(*) n,sum(length(v)+length(k)+16) bytes FROM series GROUP BY k',
      )
      .all()
      .map((r) => {
        const [market, symbol, kind, interval] = String(r.k).split(':')
        const expected =
          kind === 'fundingRate'
            ? undefined
            : Math.round((Number(r.last) - Number(r.first)) / step(interval)) + 1
        return {
          ...r,
          market,
          symbol,
          kind,
          interval,
          expected,
          coverage: expected ? Math.min(100, (Number(r.n) * 100) / expected) : null,
        }
      })
    return { rows, bytes: this.bytes, cfg: this.cfg }
  }
  purge(s: Source, before: number) {
    const k = key(s)
    const { changes } = this.db.prepare('DELETE FROM series WHERE k=? AND t<?').run(k, before)
    if (changes) this.db.prepare('DELETE FROM blocks WHERE k=?').run(k)
    this.db.exec('PRAGMA incremental_vacuum(4096)')
    return changes
  }
  prune(now = Date.now()) {
    for (const { k } of this.db.prepare('SELECT DISTINCT k FROM series').all()) {
      const [market, symbol, kind, interval] = String(k).split(':')
      const s = source({ market, symbol, kind, interval })
      const cutoff = keepSince(s, this.cfg, this.watch, now)
      const last = Number(this.db.prepare('SELECT at FROM usage WHERE k=?').get(String(k))?.at ?? 0)
      if (now - last < 3600000) continue
      this.purge(s, cutoff)
    }
  }
  write(s: Source, rows: Point[], url?: string, digest?: string) {
    const validRows = rows.map(sanitizePoint).filter((x): x is Point => x !== null)
    if (!validRows.length && !url) return
    const k = key(s),
      limit = this.cfg.gib * 1024 ** 3
    const space = () => {
      const n = (p: string) => Number(Object.values(this.db.prepare('PRAGMA ' + p).get()!)[0])
      return (n('page_count') - n('freelist_count')) * n('page_size')
    }
    if (space() + validRows.length * 200 > limit) this.prune()
    const add = this.db.prepare('INSERT OR REPLACE INTO series VALUES(?,?,?)')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const p of validRows) {
        add.run(k, Math.round(timestamp(p)), JSON.stringify(p))
      }
      if (url)
        this.db.prepare('INSERT OR REPLACE INTO blocks VALUES(?,?,?,?)').run(k, url, digest!, Date.now())
      this.db.prepare('INSERT OR REPLACE INTO usage VALUES(?,?)').run(k, Date.now())
      requireOK(space() <= limit, '行情容量不足，请清理或调整容量上限')
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  read(s: Source, from: number, to: number): Point[] {
    const rows: Point[] = []
    for (const row of this.db
      .prepare('SELECT v FROM series WHERE k=? AND t>=? AND t<? ORDER BY t')
      .iterate(key(s), from, to))
      rows.push(JSON.parse(String(row.v)))
    return rows
  }
  gaps(s: Source, from: number, to: number) {
    const out: { from: number; to: number }[] = []
    if (s.kind === 'fundingRate') {
      let t = from
      for (const r of this.read(s, from - 9 * 3600000, to) as Funding[]) {
        if (r.ts > t + 60000) out.push({ from: t, to: r.ts })
        t = Math.max(t, Math.floor(fundingExpiry(r) / 60000) * 60000)
      }
      if (t < to) out.push({ from: t, to })
      return out
    }
    let t = from
    const width = step(s.interval)
    for (const p of this.db
      .prepare('SELECT t FROM series WHERE k=? AND t>=? AND t<? ORDER BY t')
      .iterate(key(s), from, to)) {
      const next = Number(p.t)
      if (next > t) out.push({ from: t, to: next })
      t = Math.max(t, next + width)
    }
    if (t < to) out.push({ from: t, to })
    return out
  }
  private async request(url: string) {
    let last: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.access.before(url)
        const res = await this.fetcher(url, { signal: AbortSignal.timeout(18000) })
        if (!res.ok) throw await responseFailure(res)
        return res
      } catch (e: any) {
        const limit = detectLimit(e)
        if (limit) {
          this.access.limited(url, limit)
          throw limitedError(limit)
        }
        if (e.status && e.status < 500) throw e
        last = e
        await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 350))
      }
    }
    throw last
  }
  private async json(url: string) {
    const data = await (await this.request(url)).json()
    if (data?.code != null) {
      const limit = detectLimit(data)
      if (limit) {
        this.access.limited(url, limit)
        throw limitedError(limit)
      }
    }
    return data
  }
  async pairs(m: 'um' | 'spot', quote: string) {
    const url =
      m === 'um'
        ? 'https://fapi.binance.com/fapi/v1/exchangeInfo'
        : 'https://data-api.binance.vision/api/v3/exchangeInfo?symbolStatus=TRADING&showPermissionSets=false'
    const r = (await this.json(url)) as Dict
    return (r.symbols as Dict[])
      .filter(
        (x) =>
          (x.status ?? x.contractStatus) === 'TRADING' &&
          (m === 'spot' || x.contractType === 'PERPETUAL') &&
          (quote === 'all' || x.quoteAsset === (quote || 'USDT')),
      )
      .map((x) => symbol(x.symbol))
  }
  private async archive(s: Source, t: number, daily: boolean, recheck: boolean) {
    const url = archiveURL(s, t, daily)
    const old = this.db.prepare('SELECT * FROM blocks WHERE k=? AND u=?').get(key(s), url)
    if (old && (!recheck || Date.now() - Number(old.checked) < day)) return true
    try {
      const sha = (await (await this.request(url + '.CHECKSUM')).text()).trim().split(/\s+/)[0]
      if (old?.digest === sha) {
        this.db.prepare('UPDATE blocks SET checked=? WHERE k=? AND u=?').run(Date.now(), key(s), url)
        return true
      }
      const buffer = await (await this.request(url)).arrayBuffer()
      const rows = archiveRows(s, new Uint8Array(buffer), sha)
      this.write(s, rows, url, sha)
      return true
    } catch (e: any) {
      if ([404, 403].includes(e.status)) return false
      throw e
    }
  }
  private async rest(s: Source, from: number, to: number) {
    const um = s.market === 'um'
    const root = um ? 'https://fapi.binance.com/fapi/v1' : 'https://data-api.binance.vision/api/v3'
    const limit = s.kind === 'fundingRate' && to - from <= 200 * 3600000 ? 200 : 500
    const query = async (path: string, start: number, end: number, interval?: string) => {
      const params = new URLSearchParams({
        ...(s.kind === 'metrics' ? { period: '5m' } : {}),
        symbol: s.symbol,
        startTime: String(start),
        endTime: String(end - 1),
        limit: String(limit),
        ...(interval ? { interval } : {}),
      })
      const raw = await this.json(path + '?' + params)
      requireOK(Array.isArray(raw), '行情源未返回数组')
      return raw
    }
    for (let t = from; t < to;) {
      if (s.kind === 'metrics') {
        if (t < Date.now() - 30 * day) t = Math.max(t, floor(Date.now() - 30 * day, '5m') + 300000)
        if (t >= to) return
        const path = 'https://fapi.binance.com/futures/data/'
        const windowEnd = Math.min(to, t + limit * step('5m'))
        const oi = await query(path + 'openInterestHist', t, windowEnd)
        const ratio = await query(path + 'globalLongShortAccountRatio', t, windowEnd)
        const index = new Map(ratio.map((r) => [+r.timestamp, +r.longShortRatio]))
        const rows = oi
          .filter((r) => +r.timestamp >= t && +r.timestamp < windowEnd && index.has(+r.timestamp))
          .map((r) => ({ ts: +r.timestamp, oi: +r.sumOpenInterest, ratio: index.get(+r.timestamp)! }))
        if (rows.length) this.write(s, rows)
        t = windowEnd
      } else {
        let rows: Point[]
        if (s.kind === 'fundingRate') {
          rows = (await query(root + '/fundingRate', t, to)).map((r) => ({
            ts: +r.fundingTime,
            rate: +r.fundingRate,
            mark: +r.markPrice || undefined,
          }))
        } else
          rows = parseBars(await query(root + '/' + s.kind, t, to, s.interval)).filter(
            (b) => b.end < to && b.end < Date.now(),
          )
        rows = rows.filter((r) => timestamp(r) >= t && timestamp(r) < to)
        if (!rows.length) return
        if (s.kind === 'fundingRate') {
          const existing = this.read(s, t, timestamp(rows.at(-1)!) + 1) as Funding[]
          const intervals = new Map(existing.map((x) => [x.ts, x.hours]))
          for (const row of rows as Funding[]) if (intervals.get(row.ts)) row.hours = intervals.get(row.ts)
        }
        this.write(s, rows)
        if (rows.length < limit) return
        t = timestamp(rows.at(-1)!) + (s.kind === 'fundingRate' ? 1 : step(s.interval))
      }
      if (t < to) await new Promise((resolve) => setTimeout(resolve, 120))
    }
  }
  async ensure(s: Source, from: number, to: number, recheck = false) {
    const funding = s.kind === 'fundingRate'
    if (!funding) {
      from = floor(from, s.interval)
      to = floor(Math.min(Date.now(), to), s.interval)
    }
    if (to <= from) return []
    const recent = floor(Date.now(), '1d')
    const archives = 28 * day
    const initial = this.gaps(s, from, to)
    if (!initial.length && !recheck) return []
    const useArchive =
      s.kind === 'metrics'
        ? from < recent - 28 * day
        : (to - from >= archives &&
            (s.kind === 'fundingRate' || (to - from) / step(s.interval) > 500 || recheck)) ||
          from < recent - 90 * day
    if (useArchive) {
      const daily = s.kind === 'metrics'
      for (
        let t = daily ? floor(from, '1d') : month(from);
        t < to && t < recent;
        t = daily ? t + day : month(t, 1)
      ) {
        const end = daily ? t + day : month(t, 1)
        if (end > recent) break
        if (!recheck && !initial.some((g) => g.from < end && g.to > t)) continue
        if (t < (s.market === 'spot' ? Date.UTC(2017, 6) : Date.UTC(2019, 8))) continue
        this.notify(s.symbol + ' · ' + s.kind + ' ' + s.interval + ' · ' + dateKey(t))
        await this.archive(s, t, daily, recheck)
      }
    }
    if (useArchive && s.kind !== 'metrics' && s.kind !== 'fundingRate' && s.interval !== '1w') {
      for (const g of this.gaps(s, from, to)) {
        if (g.to - g.from < 500 * step(s.interval)) continue
        for (let t = floor(g.from, '1d'); t + day <= Math.min(recent, g.to); t += day) {
          if (t < month(recent, -1)) continue
          this.notify(s.symbol + ' · 按日补齐 ' + dateKey(t))
          await this.archive(s, t, true, recheck)
        }
      }
    }
    const missing = this.gaps(s, from, to)
    for (const gap of missing) {
      this.notify('补齐 ' + s.symbol + ' ' + s.kind + ' ' + dateKey(gap.from))
      await this.rest(s, gap.from, gap.to)
    }
    return this.gaps(s, from, to)
  }
  async fundingMarks(pair: string, events: Funding[], from: number, to: number) {
    const missing = events.filter((f) => !f.mark && f.ts >= from && f.ts < to)
    if (!missing.length) return
    const s = source({ market: 'um', symbol: pair, kind: 'markPriceKlines', interval: '1m' })
    const lookup = this.db.prepare('SELECT v FROM series WHERE k=? AND t=?')
    const fs = source({ market: 'um', symbol: pair, kind: 'fundingRate' })
    const known = this.db.prepare('SELECT v FROM series WHERE k=? AND t=?')
    try {
      await this.rest(fs, missing[0].ts, missing.at(-1)!.ts + 1)
    } catch (e: any) {
      if (e.status === 429 || e.status === 418) throw e
    }
    for (const f of missing) {
      const value = known.get(key(fs), f.ts)
      if (value) f.mark = JSON.parse(String(value.v)).mark
      if (f.mark) continue
      const row = lookup.get(key(s), floor(f.ts, '1m'))
      if (row) f.proxy = JSON.parse(String(row.v)).open
    }
  }
}
