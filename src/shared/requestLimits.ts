import type { Store } from '../host/store'

export type Limit = { status: number; until: number; code?: number; http?: number }
export function detectLimit(e: any, fallback = 60_000, now = Date.now()): Limit | undefined {
  if (e?.localLimit) return
  const raw = String(e?.rawError ?? e?.msg ?? e?.message ?? '')
  const status = [
    e?.httpStatus,
    e?.status,
    e?.statusCode,
    e?.response?.status,
    e?.code,
    e?.businessCode,
    raw.match(/(?:HTTP\s+|["']?(?:status|statusCode|httpStatus|code)["']?\s*[:=]\s*["']?)(418|429)\b/i)?.[1],
  ]
    .map(Number)
    .find((n) => n === 418 || n === 429)
  const weight =
    [e?.code, e?.businessCode].some((c) => Number(c) === -1003) ||
    /(?:^|[^\d])-1003\b|too many requests|too much request weight/i.test(raw)
  if (!status && !weight) return
  const ban = Number(raw.match(/banned until\s+(\d{10,16})/i)?.[1])
  const banMs = ban < 1e11 ? ban * 1000 : ban
  const headers = e?.headers ?? e?.response?.headers
  const retry =
    headers?.get?.('retry-after') ??
    headers?.['retry-after'] ??
    headers?.['Retry-After'] ??
    e?.retryAfter ??
    e?.delay ??
    raw.match(/retry[-_ ]?after["']?\s*[:=]\s*["']?(\d+)/i)?.[1]
  const seconds = Number(retry)
  const end = Number.isFinite(seconds)
    ? seconds > 1e12
      ? seconds
      : now + seconds * 1000
    : Date.parse(String(retry))
  const specified = Math.max(
    banMs > now && banMs < 8.64e15 ? banMs + 2000 : 0,
    Number.isFinite(end) && end > now && end < 8.64e15 ? end : 0,
  )
  return {
    status: status ?? 429,
    until: specified || now + (status === 418 ? 300_000 : fallback),
    ...(weight && { code: -1003 }),
    ...(status && { http: status }),
  }
}

export function limitedError(limit: Limit) {
  return Object.assign(
    Error(
      (limit.status === 418 ? '币安 IP 封禁' : '行情请求受限') +
        '，暂停至 ' +
        new Date(limit.until).toLocaleString('zh-CN'),
    ),
    limit,
    { localLimit: true },
  )
}

// Use the same market scope for Spot and its REST mirrors. Archives have a separate origin.
export function scope(url: string) {
  const u = new URL(url)
  return u.hostname === 'fapi.binance.com' ? 'um' : u.pathname.startsWith('/api/v3/') ? 'spot' : u.hostname
}

export interface PublicAccess {
  before(url: string): void | Promise<void>
  limited(url: string, limit: Limit): void
}

export async function responseFailure(res: Response) {
  const raw = await res.text().catch(() => '')
  let payload: any
  try {
    payload = JSON.parse(raw)
  } catch {}
  return Object.assign(Error('行情源 HTTP ' + res.status), {
    status: res.status,
    headers: res.headers,
    code: payload?.code,
    msg: payload?.msg ?? raw,
    retryAfter: payload?.retryAfter,
  })
}

const shared = new WeakMap<Store, RequestLimits>()
export function requestLimits(store: Store) {
  let limits = shared.get(store)
  if (!limits) {
    limits = new RequestLimits(store)
    shared.set(store, limits)
  }
  return limits
}

export class RequestLimits {
  private blocks = new Map<string, Limit>()
  private funding = { small: [] as number[], large: [] as number[] }
  private counts: Record<string, number> = {}
  private endpoints: Record<string, number> = {}
  constructor(private store?: Store) {
    for (const [key, value] of Object.entries(
      store?.get<Record<string, Limit>>('requestCooldowns', {}) ?? {},
    )) {
      if (value.until > Date.now()) this.blocks.set(key, value)
    }
  }
  count(key: string, endpoint?: string) {
    this.counts[key] = (this.counts[key] ?? 0) + 1
    if (endpoint) this.endpoints[endpoint] = (this.endpoints[endpoint] ?? 0) + 1
  }
  flush() {
    if (!Object.keys(this.counts).length) return
    const top = Object.entries(this.endpoints)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
    const record: Record<string, any> = { ts: Date.now(), ...this.counts, top }
    this.counts = {}
    this.endpoints = {}
    try {
      this.store?.failure(record, 'request-stats.jsonl')
    } catch {}
    return record
  }
  active(key: string, now = Date.now()) {
    const block = this.blocks.get(key)
    if (block && block.until > now) return block
  }
  block(key: string, limit: Limit) {
    if (limit.http) this.count('http' + limit.http)
    if (limit.code === -1003) this.count('binance-1003')
    if ((this.blocks.get(key)?.until ?? 0) >= limit.until) return
    this.blocks.set(key, limit)
    try {
      this.store?.set('requestCooldowns', Object.fromEntries(this.blocks))
    } catch {}
  }
  before(url: string, source = 'market') {
    const now = Date.now(),
      u = new URL(url)
    let block = this.active(scope(url), now)
    if (!block && /\/fapi\/v1\/funding(Rate|Info)$/.test(u.pathname)) {
      const large = u.pathname.endsWith('Rate') && Number(u.searchParams.get('limit')) > 200
      const times = large ? this.funding.large : this.funding.small
      while (times.length && times[0] <= now - 300_000) times.shift()
      if (times.length >= (large ? 100 : 500)) block = { status: 429, until: times[0] + 300_000 }
      else times.push(now)
    }
    if (block) {
      this.count('blocked')
      throw limitedError(block)
    }
    this.count(source, u.pathname.startsWith('/data/') ? 'archive' : u.pathname)
  }
  limited(url: string, limit: Limit) {
    this.block(scope(url), limit)
  }
}
