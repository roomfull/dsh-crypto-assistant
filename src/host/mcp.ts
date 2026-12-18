import { detectLimit, type RequestLimits } from '../shared/requestLimits'
import { diagnostic, toolTimeout, transportError } from './diagnostic'
import { H2FetchPool } from './h2Transport'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  ElicitRequestSchema,
  ToolListChangedNotificationSchema,
  type ElicitResult,
} from '@modelcontextprotocol/sdk/types.js'
import {
  NativeToolCatalog,
  discoverTools,
  decode,
  rejected,
  ExchangeError,
  sanitizeMessage,
  type Tool,
} from './catalog'
import { SubmissionExpired, type Binding } from './rules'
import Ajv from 'ajv'
import { copyLogin, launch, type Vault } from './native'
import { type Dict } from '../shared/model'
import pkg from '../../package.json' with { type: 'json' }

/**
 * 默认内置客户端标识仅用于本地 MCP 协议兼容性联调测试；
 * 用户可在「设置」中替换为自有 OAuth 客户端元数据 URL 与本地回环回调地址。
 */
export const clientIdentity = {
  id: 'https://chatgpt.com/oauth/codex/client.json',
  host: '127.0.0.1',
  port: 0, // 0 = 由系统分配随机空闲端口
  path: '/callback',
} as const
export const callbackFor = (port: number, path: string = clientIdentity.path) =>
  `http://${clientIdentity.host}:${port}${path}`

export type OauthConfig = {
  custom: boolean
  metadataUrl: string
  callbackUrl: string
  id: string
  host: '127.0.0.1'
  port: number
  path: string
}

export function parseOauthConfig(raw?: { metadataUrl?: unknown; callbackUrl?: unknown }): OauthConfig {
  const metadataUrl = typeof raw?.metadataUrl === 'string' ? raw.metadataUrl.trim() : ''
  const callbackUrl = typeof raw?.callbackUrl === 'string' ? raw.callbackUrl.trim() : ''
  let id: string = clientIdentity.id
  if (metadataUrl) {
    if (metadataUrl.length > 512 || /\s/.test(metadataUrl))
      throw Error('客户端元数据地址须为有效的 HTTPS 链接')
    let parsed: URL
    try {
      parsed = new URL(metadataUrl)
    } catch {
      throw Error('客户端元数据地址须为有效的 HTTPS 链接')
    }
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.hash ||
      !parsed.hostname
    )
      throw Error('客户端元数据地址须为有效的 HTTPS 链接')
    id = parsed.href
  }
  let port: number = clientIdentity.port
  let path: string = clientIdentity.path
  if (callbackUrl) {
    const match = /^http:\/\/127\.0\.0\.1(?::(\d+))?(\/[^\s?#]*)?$/.exec(callbackUrl)
    if (!match || callbackUrl.length > 256)
      throw Error('本地回调地址须为 http://127.0.0.1[:端口]/路径')
    if (match[1] !== undefined) {
      const p = Number(match[1])
      if (!Number.isSafeInteger(p) || p < 1024 || p > 65535)
        throw Error('本地回调端口须在 1024 至 65535 之间，或省略以使用随机空闲端口')
      port = p
    } else {
      port = 0
    }
    path = match[2] || '/callback'
  }
  return {
    custom: Boolean(metadataUrl || callbackUrl),
    metadataUrl: metadataUrl ? id : '',
    callbackUrl: callbackUrl ? `http://127.0.0.1${port ? ':' + port : ''}${path}` : '',
    id,
    host: '127.0.0.1',
    port,
    path,
  }
}
const unsupported = '币安暂不支持此 Agent（3346001）'
const isUnsupported = (value: unknown) => /^3346001(?:-[a-z0-9]+)?$/i.test(String(value))
const authError = (value: unknown) =>
  /invalid_client|unauthorized_client/i.test(String(value))
    ? '币安未接受此客户端身份'
    : /invalid_redirect_uri/i.test(String(value))
      ? '币安未接受本地回调地址'
      : /invalid_grant/i.test(String(value))
        ? '授权码或回调地址未被接受'
        : undefined
type LoginAction = (url: string) => void | Promise<void>
const clientInfo = { name: pkg.name, version: pkg.version }
export const endpoint = 'https://agent.binance.com/mcp/agentic'
const issuer = 'https://agent.binance.com'
const secret = () => randomBytes(32).toString('base64url')
const accept = 'application/json, text/event-stream'

const isHttps = (u: unknown) => {
  if (typeof u !== 'string' || !u) return false
  try {
    const parsed = new URL(u)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
  } catch {
    return false
  }
}

function tokenAccountId(token?: string): string | undefined {
  if (typeof token !== 'string') return
  const parts = token.split('.')
  if (parts.length !== 3) return
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    for (const k of ['uid', 'userId', 'user_id', 'binanceUid', 'sub']) {
      const v = payload?.[k]
      if ((typeof v === 'string' || Number.isSafeInteger(v)) && /^[1-9]\d{3,24}$/.test(String(v)))
        return String(v)
    }
  } catch {}
}

export async function discovery(request: typeof fetch = fetch) {
  const options = { signal: AbortSignal.timeout(10000) }
  const probe = await request(endpoint, {
    ...options,
    method: 'POST',
    headers: { accept, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 1,
      jsonrpc: '2.0',
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo,
      },
    }),
  })
  const resource = probe.headers.get('www-authenticate')?.match(/resource_metadata="([^"]+)"/)?.[1]
  await probe.body?.cancel()
  if (probe.status !== 401 || !isHttps(resource))
    throw Error('MCP 授权发现失败，HTTP ' + probe.status)
  const info = (await (await request(resource!, options)).json()) as Dict
  const authServer = Array.isArray(info.authorization_servers) && isHttps(info.authorization_servers[0])
    ? String(info.authorization_servers[0]).replace(/\/$/, '')
    : issuer
  const meta = (await (
    await request(authServer + '/.well-known/oauth-authorization-server', options)
  ).json()) as Dict
  if (
    !meta.code_challenge_methods_supported?.includes('S256') ||
    ![meta.authorization_endpoint, meta.token_endpoint].every(isHttps)
  )
    throw Error('币安 OAuth 元数据校验失败')
  return meta
}

class OAuthError extends Error {}
const earlyExpiry = 30_000

type Grant = {
  access_token: string
  refresh_token?: string
  until: number
  client_id: string
  account: string
}

export type RateLimitBucket = 'spot' | 'futures_usds' | 'futures_coin'

export function rateLimitBucketFor(toolOrVenue?: string): RateLimitBucket {
  const k = String(toolOrVenue || '').trim()
  if (k === 'um' || k === 'futures_usds' || k.startsWith('futures_usds.')) return 'futures_usds'
  if (k === 'cm' || k === 'futures_coin' || k.startsWith('futures_coin.')) return 'futures_coin'
  return 'spot'
}

export class BinanceMcp {
  account = ''
  private grant?: Grant
  // A rotated grant may already be saved while the new directory is still loading.
  private staged?: Grant
  private renewal?: NodeJS.Timeout
  private retryAfter = 0
  private renewalError = ''
  private inFlight = new Map<Client, number>()
  catalog = new NativeToolCatalog()
  private meta = false
  private syncing?: Promise<void>
  private lastRefresh = 0
  private refreshError = ''
  private revision = 0
  onAccountUID?: (account: string, uid: unknown) => void
  onReady?: () => void
  readonly interactions = new Map<string, { view: Dict; finish: (r: ElicitResult) => void }>()
  onFailure?: (record: Dict) => void
  readonly recent = new Map<string, Dict>()
  private rateLimits = new Map<RateLimitBucket, { until: number; reason: string }>()

  get rateLimitedUntil(): number {
    let max = 0
    for (const e of this.rateLimits.values()) if (e.until > max) max = e.until
    return max
  }

  set rateLimitedUntil(v: number) {
    if (!(v > 0)) {
      this.rateLimits.clear()
      return
    }
    for (const [k, e] of this.rateLimits) {
      this.rateLimits.set(k, { ...e, until: v })
    }
  }

  private activeRateLimitEntry(now = Date.now(), toolOrVenue?: string): { bucket: RateLimitBucket; until: number; reason: string } | null {
    if (toolOrVenue) {
      const bucket = rateLimitBucketFor(toolOrVenue)
      const entry = this.rateLimits.get(bucket)
      return entry && now < entry.until ? { bucket, ...entry } : null
    }
    let latest: { bucket: RateLimitBucket; until: number; reason: string } | null = null
    for (const [bucket, entry] of this.rateLimits) {
      if (now < entry.until && (!latest || entry.until > latest.until)) {
        latest = { bucket, ...entry }
      }
    }
    return latest
  }

  isRateLimited(now = Date.now(), toolOrVenue?: string): boolean {
    return this.activeRateLimitEntry(now, toolOrVenue) !== null
  }

  rateLimitInfo(now = Date.now(), toolOrVenue?: string) {
    const entry = this.activeRateLimitEntry(now, toolOrVenue)
    return {
      active: entry !== null,
      bucket: entry?.bucket ?? '',
      until: entry ? entry.until : 0,
      remainingMs: entry ? Math.max(0, entry.until - now) : 0,
      reason: entry ? entry.reason : '',
    }
  }

  private limits?: RequestLimits
  useLimits(limits: RequestLimits) {
    this.limits = limits
    for (const bucket of ['spot', 'futures_usds', 'futures_coin'] as const) {
      const limit = limits.active('mcp:' + bucket)
      if (limit)
        this.rateLimits.set(bucket, {
          until: limit.until,
          reason: limit.status === 418 ? '币安 IP 封禁' : '币安 MCP 请求受限',
        })
    }
  }
  private noteRateLimitFromDiagnostic(info: Dict, now = Date.now(), toolOrVenue?: string) {
    const limit = detectLimit(info, 45_000, now)
    if (!limit) return
    const bucket = rateLimitBucketFor(toolOrVenue)
    this.limits?.block('mcp:' + bucket, limit)
    if ((this.rateLimits.get(bucket)?.until ?? 0) >= limit.until) return
    const label = bucket === 'futures_usds' ? 'U本位合约' : bucket === 'futures_coin' ? '币本位合约' : '现货'
    this.rateLimits.set(bucket, {
      until: limit.until,
      reason:
        label +
        (limit.status === 418
          ? ' MCP IP 封禁 (418)'
          : ' MCP 请求权重受限 (' + (limit.code ?? limit.status) + ')'),
    })
  }

  private assertReadNotRateLimited(now = Date.now(), toolOrVenue?: string) {
    const entry = this.activeRateLimitEntry(now, toolOrVenue)
    if (!entry) return
    this.limits?.count('blocked')
    const recoverStr = new Date(entry.until).toLocaleTimeString('zh-CN', { hour12: false })
    const bucketLabel =
      entry.bucket === 'futures_usds' ? 'U本位合约' : entry.bucket === 'futures_coin' ? '币本位合约' : '现货'
    throw Object.assign(
      new ExchangeError(
        '-1003',
        `币安${bucketLabel} MCP 限流保护冷却中（预计 ${recoverStr} 恢复），已暂停该通道只读轮询`,
        false,
        entry.reason,
      ),
      { localLimit: true },
    )
  }

  private async ask(params: Dict, signal?: AbortSignal): Promise<ElicitResult> {
    const id = randomUUID()
    const url = params.mode === 'url' ? new URL(params.url) : undefined
    if (url && (url.protocol !== 'https:' || url.username || url.password))
      throw Error('无法验证交互地址')
    const schema = params.requestedSchema
    return new Promise((resolve) => {
      const timeout = setTimeout(() => finish({ action: 'cancel' }), 180_000)
      timeout.unref?.()
      const finish = (v: ElicitResult) => {
        clearTimeout(timeout)
        if (!this.interactions.delete(id)) return
        resolve(v)
      }
      if (signal?.aborted) {
        clearTimeout(timeout)
        resolve({ action: 'cancel' })
        return
      }
      signal?.addEventListener('abort', () => finish({ action: 'cancel' }), { once: true })
      this.interactions.set(id, {
        view: { id, message: sanitizeMessage(String(params.message ?? '')), url: url?.href, schema },
        finish,
      })
    })
  }

  answer(v: Dict) {
    const pending = this.interactions.get(v.id)
    if (!pending || !['accept', 'decline', 'cancel'].includes(v.action)) throw Error('验证请求已失效')
    if (
      v.action === 'accept' &&
      pending.view.schema &&
      !new Ajv({ strict: false, coerceTypes: true, ownProperties: true }).validate(
        pending.view.schema,
        v.content,
      )
    )
      throw Error('请核对验证表单')
    pending.finish({
      action: v.action,
      ...(v.action === 'accept' && pending.view.schema ? { content: v.content } : {}),
    })
    return true
  }

  private conn?: Client
  private connecting?: Promise<Client>
  private server?: Server
  private expiry?: NodeJS.Timeout
  private generation = 0
  private pending?: { url: string; until: number; redirect: string }
  private exchanging = false
  private oauthConfig: OauthConfig = parseOauthConfig()
  message = '未登录'
  oauthSettings() {
    return {
      custom: this.oauthConfig.custom,
      metadataUrl: this.oauthConfig.metadataUrl,
      callbackUrl: this.oauthConfig.callbackUrl,
    }
  }
  configureOauth(raw?: { metadataUrl?: unknown; callbackUrl?: unknown }) {
    const next = parseOauthConfig(raw)
    const changed =
      next.id !== this.oauthConfig.id ||
      next.port !== this.oauthConfig.port ||
      next.path !== this.oauthConfig.path
    if (changed && (this.account || this.connecting || this.exchanging || this.pending))
      throw Error('请先断开当前授权或取消登录，再修改 OAuth 客户端配置')
    this.oauthConfig = next
    return this.oauthSettings()
  }
  private h2Pool?: H2FetchPool
  private readonly request: typeof fetch
  constructor(
    private vault: Vault,
    request?: typeof fetch,
    private open: LoginAction = launch,
    private copy: LoginAction = copyLogin,
  ) {
    if (request) {
      this.request = request
    } else {
      const pool = (this.h2Pool = new H2FetchPool())
      this.request = pool.fetch
    }
  }
  get interaction() {
    return this.interactions.values().next().value?.view
  }
  canCover(duration: number) {
    return (
      !!this.conn &&
      !!this.grant &&
      this.grant.until > Date.now() + (duration > 0 ? earlyExpiry + duration : 0)
    )
  }
  get ready() {
    return this.canCover(0)
  }
  async ensureAuthorization(duration = 0) {
    if (this.canCover(duration)) return
    const account = this.account
    if (!account || !this.grant || this.pending) throw Error('请先恢复有效的 MCP 授权')
    if (this.ready && !this.grant.refresh_token && !this.staged)
      throw Error('授权剩余时间不足，请重新登录或缩短任务时限')
    if (Date.now() < this.retryAfter && !this.connecting) throw Error(this.renewalError)
    await this.connect(duration)
    if (account !== this.account || !this.canCover(duration))
      throw Error('授权剩余时间不足以覆盖任务与收尾，请缩短时限或恢复授权')
  }
  private scheduleRenewal(grant: Grant, overrideDelayMs?: number) {
    clearTimeout(this.renewal)
    if (!grant.refresh_token) return
    const remaining = grant.until - Date.now()
    const lead = Math.min(300_000, Math.max(earlyExpiry + 5000, remaining / 5))
    const delay = overrideDelayMs ?? Math.max(5000, remaining - lead)
    this.renewal = setTimeout(
      () => {
        if (this.grant !== grant && this.staged !== grant) return
        if (overrideDelayMs == null && grant.until - Date.now() > lead) this.scheduleRenewal(grant)
        else void this.connect(lead).catch(() => {})
      },
      Math.min(Math.max(1000, delay), 2147483647),
    )
    this.renewal.unref()
  }
  get writable() {
    return this.ready && !this.pending
  }
  prepare(name: string, args: Dict) {
    return this.catalog.prepare(name, args)
  }
  state() {
    const renewing = !!this.connecting && !!this.grant
    const expired = this.grant && !this.ready && this.grant.until <= Date.now() + earlyExpiry
    const message = renewing
      ? '正在恢复或续期授权'
      : expired
        ? this.renewalError ||
          (this.grant!.until <= Date.now() ? '授权已过期，请恢复授权' : '授权即将到期，请恢复授权')
        : this.ready && this.renewalError
          ? '已连接 · ' + this.renewalError
          : this.message
    return {
      account: this.account,
      connected: this.ready,
      pending: !!this.pending,
      loginUntil: this.pending?.until,
      exchanging: this.exchanging,
      renewing,
      message,
      until: this.grant?.until,
      count: this.catalog.entries.size,
      revision: this.revision,
      syncing: !!this.syncing,
      lastRefresh: this.lastRefresh,
      refreshError: this.refreshError,
      interaction: this.interaction,
      rateLimit: this.rateLimitInfo(),
    }
  }
  private hold(client: Client) {
    this.inFlight.set(client, (this.inFlight.get(client) ?? 0) + 1)
    return () => {
      const left = this.inFlight.get(client)! - 1
      if (left) this.inFlight.set(client, left)
      else {
        this.inFlight.delete(client)
        if (client !== this.conn) void client.close().catch(() => {})
      }
    }
  }
  async search(args: Dict) {
    if (!this.ready) await this.ensureAuthorization()
    const c = this.conn,
      epoch = this.generation
    if (!c) throw Error('请先恢复授权')
    if (!this.meta) {
      const list = [...this.catalog.entries.values()].filter(
        (t) =>
          !t.internal &&
          (!args.category || t.name.startsWith(args.category + '.')) &&
          (!args.query ||
            (t.name + ' ' + (t.description ?? '')).toLowerCase().includes(String(args.query).toLowerCase())),
      )
      const start = Number(args.cursor ?? 0)
      if (!Number.isSafeInteger(start) || start < 0) throw Error('无效分页')
      return {
        tools: list.slice(start),
      }
    }
    const release = this.hold(c)
    try {
      const result = decode(await c.callTool({ name: 'tool_search', arguments: args }))
      if (epoch !== this.generation || !this.conn || !Array.isArray(result.tools))
        throw Error('搜索结果不可用')
      return {
        tools: result.tools.map((v: Tool) => ({
          ...v,
          readOnly: this.catalog.entries.get(v.name)?.readOnly ?? false,
        })),
        nextCursor: result.nextCursor,
      }
    } finally {
      release()
    }
  }
  private async load(client: Client) {
    const result = await discoverTools({
      listTools: async (cursor) => client.listTools({ cursor }, { timeout: 16000 }),
      search: async (args) =>
        decode(
          await client.callTool({ name: 'tool_search', arguments: args }, undefined, { timeout: 18000 }),
        ),
    })
    return {
      catalog: new NativeToolCatalog(result.tools),
      meta: result.useMeta,
    }
  }
  private install({ catalog, meta }: { catalog: NativeToolCatalog; meta: boolean }) {
    this.catalog = catalog
    this.meta = meta
    this.lastRefresh = Date.now()
    this.refreshError = ''
    this.revision++
    this.message = '已连接 · ' + catalog.entries.size + ' 个业务工具'
  }
  refresh() {
    if (this.syncing) return this.syncing
    const client = this.conn
    if (!client || !this.ready) throw Error('请先恢复授权')
    const sync = this.load(client)
      .then((value) => {
        if (this.conn === client) this.install(value)
      })
      .catch((e) => {
        if (this.conn === client)
          this.refreshError = '目录更新失败，继续使用原目录 · ' + sanitizeMessage(String(e))
        throw Error(this.refreshError || '连接发生变化')
      })
      .finally(() => {
        if (this.syncing === sync) this.syncing = undefined
      })
    return (this.syncing = sync)
  }
  private async exchange(meta: Dict, id: string, args: Dict, account: string) {
    const r = await this.request(meta.token_endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ client_id: id, resource: endpoint, ...args }),
    })
    const raw = await r.text()
    let token: Dict | null = null
    try {
      token = JSON.parse(raw)
    } catch {}
    const failureText = (reason: string) =>
      new OAuthError(
        reason +
          ' · HTTP ' +
          r.status +
          '\n' +
          sanitizeMessage(
            raw,
            [args.code, args.code_verifier, args.refresh_token, token?.access_token, token?.refresh_token],
            true,
          ),
      )
    const failure = token?.error ?? token?.code
    if (isUnsupported(failure)) throw failureText(unsupported)
    if (!r.ok || !token) throw failureText(authError(failure) || '币安授权失败，请检查客户端登记及回调地址')
    if (!token.access_token || !/^bearer$/i.test(token.token_type || 'Bearer'))
      throw failureText('币安未签发有效授权')
    return {
      access_token: token.access_token,
      refresh_token: token.refresh_token ?? args.refresh_token,
      client_id: id,
      until: Date.now() + (Number(token.expires_in) || 3600) * 1000,
      account,
    } as Grant
  }
  async login(action: 'open' | 'copy' = 'open') {
    if (this.account || this.connecting || this.exchanging) throw Error('账户已连接或正在授权')
    if (this.pending && Date.now() >= this.pending.until) this.cancelLogin()
    if (!this.pending) await this.prepareLogin()
    const session = this.pending
    if (!session) throw Error('本次登录已结束')
    if (action === 'copy') await this.copy(session.url)
    else await this.open(session.url)
    return this.state()
  }
  private async prepareLogin() {
    const generation = this.generation
    const meta = await discovery(this.request)
    if (generation !== this.generation || this.pending || this.account || this.connecting)
      throw Error('登录状态已改变，请刷新后重试')
    this.stop()
    const epoch = this.generation,
      identity = this.oauthConfig,
      verifier = secret(),
      state = secret()
    let port = 0
    const server = (this.server = createServer(async (req, res) => {
      const link = new URL(req.url || '/', 'http://' + identity.host)
      const respond = (status: number, body: string) => {
        // A subsequent login may bind the same port immediately. Don't reuse this listener's socket.
        res.writeHead(status, {
          Connection: 'close',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'Content-Type': 'text/plain;charset=utf-8',
        })
        res.end(body)
      }
      if (
        req.headers.host !== identity.host + ':' + port ||
        link.pathname !== identity.path ||
        req.method !== 'GET' ||
        link.searchParams.get('state') !== state ||
        !this.pending ||
        Date.now() >= this.pending.until ||
        epoch !== this.generation
      ) {
        respond(400, '回调无效')
        return
      }
      const redirect = this.pending.redirect
      this.finishLogin()
      const code = link.searchParams.get('code')
      const error = link.searchParams.get('error') || link.searchParams.get('error_code')
      const isRejected = isUnsupported(error) || isUnsupported(code)
      if (isRejected || !code || error) {
        this.message = isRejected ? unsupported : authError(error) || '用户取消或授权被拒绝'
        respond(400, this.message)
        return
      }
      this.exchanging = true
      this.message = '正在确认授权'
      try {
        const grant = await this.exchange(
          meta,
          identity.id,
          { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect },
          randomUUID(),
        )
        if (epoch !== this.generation) throw Error()
        await this.vault.save('oauth', grant)
        if (epoch !== this.generation) {
          await this.vault.erase('oauth')
          throw Error()
        }
        this.grant = grant
        this.account = grant.account
        const jwtUid = tokenAccountId(grant.access_token)
        if (jwtUid) {
          try {
            this.onAccountUID?.(grant.account, jwtUid)
          } catch {}
        }
        respond(200, '授权已收到。请回到 DSH 核对可用工具和账户。')
        void this.connect().catch(() => {})
      } catch (e) {
        const known = [
          unsupported,
          '币安未接受此客户端身份',
          '币安未接受本地回调地址',
          '授权码或回调地址未被接受',
        ]
        const reason =
          e instanceof OAuthError || (e instanceof Error && known.includes(e.message))
            ? e.message
            : '授权失败，请核对客户端登记和本地凭据状态'
        if (epoch === this.generation) this.message = reason
        respond(400, reason)
      } finally {
        if (epoch === this.generation) this.exchanging = false
      }
    }))
    await new Promise<void>((resolve, reject) => {
      server.once('error', () => {
        if (epoch === this.generation) this.finishLogin()
        reject(Error('授权回调端口不可用'))
      })
      server.listen(identity.port, identity.host, resolve)
    })
    if (epoch !== this.generation) throw Error('本次登录已结束')
    const address = server.address() as AddressInfo | null
    if (!address || typeof address === 'string') {
      this.finishLogin()
      throw Error('授权回调端口不可用')
    }
    port = address.port
    const redirect = callbackFor(port, identity.path)
    const url = new URL(meta.authorization_endpoint)
    url.search = new URLSearchParams({
      client_id: identity.id,
      response_type: 'code',
      redirect_uri: redirect,
      resource: endpoint,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }).toString()
    this.pending = { url: url.toString(), until: Date.now() + 300000, redirect }
    this.message = '等待浏览器授权'
    this.expiry = setTimeout(() => {
      this.finishLogin()
      this.message = '未收到授权回调，链接已过期'
    }, 300000)
  }
  private finishLogin() {
    this.pending = undefined
    clearTimeout(this.expiry)
    this.server?.close()
    this.server = undefined
  }
  async connect(duration = 0) {
    if (this.pending) throw Error('请先完成或取消当前登录')
    if (this.conn && this.canCover(duration)) return this.conn
    if (!this.connecting) {
      const attempt = this.openClient(this.generation, duration).finally(() => {
        if (this.connecting === attempt) this.connecting = undefined
      })
      this.connecting = attempt
    }
    return this.connecting
  }
  private async openClient(epoch: number, duration: number) {
    const client = new Client(clientInfo, { capabilities: { elicitation: { form: {}, url: {} } } })
    client.setRequestHandler(ElicitRequestSchema, (r, extra) => this.ask(r.params, extra.signal))
    const refresh = () => {
      if (this.conn === client && this.ready) void this.refresh().catch(() => {})
    }
    client.setNotificationHandler(ToolListChangedNotificationSchema, refresh)
    try {
      if (!this.conn) this.message = '正在从本地加密存储恢复授权'
      let grant: Grant | undefined = this.staged ?? this.grant ?? (await this.vault.get('oauth'))
      if (epoch !== this.generation) throw Error()
      if (!this.conn) this.message = '正在连接官方 MCP 并同步工具'
      if (!grant) throw Error('请在设置中连接官方 MCP')
      if (grant.client_id !== this.oauthConfig.id) {
        throw Error('客户端身份已变更，请重新连接')
      }
      if (grant.until <= Date.now() + (duration > 0 ? earlyExpiry + duration : 0)) {
        if (!grant.refresh_token) throw Error('授权剩余时间不足，请重新登录或缩短任务时限')
        const meta = await discovery(this.request)
        if (epoch !== this.generation || !meta.grant_types_supported?.includes('refresh_token'))
          throw Error('授权无法续期，请重新登录')
        grant = await this.exchange(
          meta,
          grant.client_id,
          { grant_type: 'refresh_token', refresh_token: grant.refresh_token },
          grant.account,
        )
        if (epoch !== this.generation) throw Error()
        await this.vault.save('oauth', grant)
        if (epoch !== this.generation) throw Error()
        this.staged = grant
      }
      if (epoch !== this.generation) throw Error()
      const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
        requestInit: { headers: { Authorization: 'Bearer ' + grant.access_token } },
        // The SDK normally discards Retry-After when converting non-2xx replies.
        fetch: async (url, init) => {
          const res = await this.request(url, init)
          if (res.status === 429 || res.status === 418) {
            const body = await res.text().catch(() => '')
            throw Object.assign(Error('HTTP ' + res.status + ' ' + body), {
              status: res.status,
              headers: res.headers,
            })
          }
          return res
        },
      })
      await client.connect(transport, { timeout: 16000 })
      const directory = await this.load(client)
      if (epoch !== this.generation) throw Error()
      if (grant.until <= Date.now()) throw Error('授权有效期不足，请恢复授权')
      const previous = this.conn
      this.grant = grant
      this.staged = undefined
      this.renewalError = ''
      this.retryAfter = 0
      this.account = grant.account
      const jwtUid = tokenAccountId(grant.access_token)
      if (jwtUid) {
        try {
          this.onAccountUID?.(grant.account, jwtUid)
        } catch {}
      }
      this.conn = client
      this.syncing = undefined
      if (previous && !this.inFlight.has(previous)) void previous.close().catch(() => {})
      this.scheduleRenewal(grant)
      this.install(directory)
      this.onReady?.()
      client.onclose = () => {
        if (this.conn === client) {
          this.conn = undefined
          this.resetCatalog()
          this.message = '连接中断，请重新连接'
        }
      }
      return client
    } catch (e) {
      await client.close().catch(() => {})
      if (epoch !== this.generation) throw Error('授权已切换')
      const reason = /^(授权|请在设置中|客户端身份已变更|本地凭据)/.test(String((e as Error).message))
        ? (e as Error).message
        : '连接失败，请核对币安授权、网络及客户端兼容性\n' +
          diagnostic(e, [this.grant?.access_token, this.grant?.refresh_token]).rawError
      const activeGrant = this.staged ?? this.grant
      if (activeGrant) {
        this.renewalError = '续期失败 · ' + reason
        this.retryAfter = Date.now() + 10_000
        if (activeGrant.refresh_token && !/invalid_grant|无法续期/.test(String((e as Error).message)))
          this.scheduleRenewal(activeGrant, 20_000)
      }
      if (!this.conn) this.message = reason
      throw Error(reason)
    }
  }
  private resetCatalog() {
    clearTimeout(this.renewal)
    this.syncing = undefined
    this.lastRefresh = 0
    this.refreshError = ''
    for (const item of this.interactions.values()) item.finish({ action: 'cancel' })
    this.catalog = new NativeToolCatalog()
    this.revision++
    this.recent.clear()
  }
  async read(name: string, args: Dict = {}, timeoutMs?: number) {
    this.assertReadNotRateLimited(Date.now(), name)
    if (!this.ready && this.grant) await this.ensureAuthorization()
    const entry = this.catalog.get(name)
    if (entry.internal) throw Error('未开放此工具')
    if (!entry.readOnly) throw Error('非只读工具禁止直调，请通过确认卡片执行 · ' + name)
    return this.call(name, args, timeoutMs ? { account: this.account, timeoutMs } : undefined, false, true)
  }
  // Private stream lifecycle is not exposed through the native-tool gateway.
  async userStream(keep = false): Promise<string> {
    this.assertReadNotRateLimited(Date.now(), 'futures_usds')
    const name = keep ? 'futures_usds.keepaliveUserDataStream' : 'futures_usds.startUserDataStream'
    const client = this.conn,
      epoch = this.generation
    const entry = this.catalog.get(name)
    if (!client || !this.ready || !entry.internal) throw Error('账户推送不可用')
    const args = this.prepare(name, {})
    const request = this.meta
      ? { name: 'tool_execute', arguments: { toolName: name, arguments: args } }
      : { name, arguments: args }
    const release = this.hold(client)
    try {
      this.limits?.count('futures_usds', name)
      const reply = await client.callTool(request, undefined, { timeout: 15000 })
      if (epoch !== this.generation || !this.ready) throw Error('授权已变更')
      const key = decode(reply)?.listenKey
      if (keep && !key) return ''
      if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{12,256}$/.test(key)) throw Error()
      return key
    } catch (e) {
      const info = diagnostic(e, [this.grant?.access_token, this.grant?.refresh_token])
      this.noteRateLimitFromDiagnostic(
        { ...info, headers: (e as any)?.headers ?? (e as any)?.response?.headers },
        Date.now(),
        name,
      )
      throw transportError({ ...info, reason: '账户推送不可用 · ' + info.reason })
    } finally {
      release()
    }
  }
  async invoke(name: string, args: Dict, binding?: Binding) {
    if (!this.ready) await this.ensureAuthorization()
    return this.call(name, args, binding, false, false)
  }
  // Only reconciliation of a pre-existing smart child can use the final safety window.
  async cleanup(name: string, args: Dict, binding: Binding) {
    if (
      !/^futures_(coin|usds)\.(cancelOrder|queryOrder)$/.test(name) ||
      !args.origClientOrderId ||
      binding.account !== this.account
    )
      throw Error('平仓子单或授权不符')
    if (!this.conn || !this.grant || this.grant.until <= Date.now()) await this.ensureAuthorization()
    return this.call(name, args, binding, true, name.endsWith('.queryOrder'))
  }
  private async call(name: string, args: Dict, binding?: Binding, cleanup = false, readOnlyCall = false) {
    const client = this.conn,
      epoch = this.generation
    if (!client || !this.grant || this.grant.until <= Date.now() || (!cleanup && !this.ready))
      throw Error('请先恢复有效的 MCP 授权')
    const t = this.catalog.get(name)
    if (readOnlyCall || t.readOnly) this.assertReadNotRateLimited(Date.now(), name)
    if (t.internal) throw Error('未开放此工具')
    if (cleanup && (this.pending || binding?.account !== this.account))
      throw Error('授权或连接变更，请重新核对')
    if (!readOnlyCall && ((!cleanup && !this.writable) || (binding?.account && binding.account !== this.account)))
      throw Error('授权或连接变更，请重新核对')
    const parameters = this.prepare(name, args)
    const known = [this.grant.access_token, this.grant.refresh_token]
    const request = this.meta
      ? { name: 'tool_execute', arguments: { toolName: name, arguments: parameters } }
      : { name, arguments: parameters }
    const ts = Date.now()
    if (binding?.submitBy != null && ts > binding.submitBy)
      throw new SubmissionExpired('已超过提交时限，未发送委托')
    const release = this.hold(client)
    const timeout = binding?.timeoutMs ?? toolTimeout(name)
    let headers: Headers | Record<string, string> | undefined
    let httpStatus: string | undefined
    const send = () => {
      this.limits?.count(rateLimitBucketFor(name), name)
      return client.callTool(request, undefined, { timeout })
    }
    try {
      let raw
      try {
        raw = await send()
      } catch (e: any) {
        headers = e?.headers ?? e?.response?.headers
        httpStatus = e?.status ?? e?.statusCode ?? e?.response?.status
        if (e?.code === -32042 && e?.data?.elicitations?.length) {
          if (binding?.autonomous) {
            for (const challenge of e.data.elicitations) {
              void this.ask({ ...challenge, mode: 'url' }, AbortSignal.timeout(180_000)).catch(() => {})
            }
            const err = transportError({
              ...diagnostic(e, known),
              reason: '币安要求额外验证 · -32042，已冻结自主新开仓并通知本人确认',
            })
            ;(err as any).mcpCode = -32042
            throw err
          }
          let accepted = true
          for (const challenge of e.data.elicitations) {
            const res = await this.ask({ ...challenge, mode: 'url' }, AbortSignal.timeout(180_000))
            if (res.action !== 'accept') {
              accepted = false
              break
            }
          }
          if (accepted && (readOnlyCall || t.readOnly)) {
            this.assertReadNotRateLimited(Date.now(), name)
            raw = await send()
          } else {
            const err = transportError({
              ...diagnostic(e, known),
              reason: accepted
                ? '已完成币安额外验证 · 请再次点击提交以发送操作'
                : '币安要求额外验证 · -32042，未自动重发',
            })
            ;(err as any).mcpCode = -32042
            throw err
          }
        } else {
          const info = diagnostic(e, known)
          if (e?.code === -32042 || info.businessCode === '-32042') {
            const err = transportError({
              ...info,
              reason: '币安要求额外验证 · -32042，未自动重发',
            })
            ;(err as any).mcpCode = -32042
            throw err
          }
          if (info.businessCode && rejected(info.businessCode, info.rawError))
            throw new ExchangeError(info.businessCode, info.reason, true, info.rawError)
          throw transportError(info)
        }
      }
      if (epoch !== this.generation || !this.conn) throw Error('授权发生变化')
      const result = decode(raw, known)
      if (
        result?.uid != null &&
        /^(spot\.getAccount|wallet\.accountInfo|futures_(usds|coin)\.accountInformation)/.test(name)
      ) {
        try {
          this.onAccountUID?.(this.account, result.uid)
        } catch {}
      }
      if (
        timeout === 12_000 &&
        Date.now() - ts >= 6000 &&
        Date.now() - ts <= 12_000 &&
        /^futures_usds\.(futuresAccountBalanceV3|positionInformationV3|currentAll(?:Algo)?OpenOrders|getCurrent(?:Position|MultiAssets)Mode)$/.test(
          name,
        )
      )
        this.limits?.count('slowAccount')
      this.recent.set(name, { ts, ms: Date.now() - ts, status: '返回成功' })
      return result
    } catch (e) {
      const diag = diagnostic(e, known)
      if (!(e as any)?.localLimit)
        this.noteRateLimitFromDiagnostic(
          { ...diag, headers, httpStatus: httpStatus ?? diag.httpStatus },
          Date.now(),
          name,
        )
      if (readOnlyCall && /请求超时|timeout|timed out/i.test(diag.reason + ' ' + diag.rawError))
        this.limits?.count('timeout')
      try {
        this.onFailure?.({ ts, ms: Date.now() - ts, name, ...diag })
      } catch {}
      if (epoch === this.generation)
        this.recent.set(name, { ts, ms: Date.now() - ts, status: sanitizeMessage(String(e)) })
      throw e
    } finally {
      release()
    }
  }
  cancelLogin() {
    if (!this.pending) return
    this.stop()
    this.message = '已取消登录'
  }
  stop() {
    this.generation++
    this.exchanging = false
    this.connecting = undefined
    this.finishLogin()
    void this.conn?.close().catch(() => {})
    this.conn = undefined
    this.grant = undefined
    this.staged = undefined
    this.renewalError = ''
    this.retryAfter = 0
    for (const c of this.inFlight.keys()) void c.close().catch(() => {})
    this.h2Pool?.resetSessions()
    this.account = ''
    this.resetCatalog()
    this.message = '未连接'
  }
  async disconnect() {
    this.stop()
    await this.vault.erase('oauth')
  }
}
