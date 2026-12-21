import * as http2 from 'node:http2'
import * as net from 'node:net'
import type { Readable } from 'node:stream'
import * as tls from 'node:tls'
import * as zlib from 'node:zlib'

const initialGlobalFetch = globalThis.fetch

const FORBIDDEN_H2_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'host',
])

function matchesNoProxy(url: URL, rawNoProxy: string): boolean {
  const host = url.hostname.toLowerCase()
  const port = url.port || (url.protocol === 'https:' ? '443' : '80')
  for (const token of rawNoProxy.split(',')) {
    const entry = token.trim().toLowerCase()
    if (!entry) continue
    if (entry === '*') return true
    let entryHostRaw = entry
    let entryPort = ''
    if (entry.startsWith('[')) {
      const end = entry.indexOf(']')
      if (end !== -1) {
        entryHostRaw = entry.slice(0, end + 1)
        const rest = entry.slice(end + 1)
        if (rest.startsWith(':')) entryPort = rest.slice(1)
      }
    } else {
      const idx = entry.lastIndexOf(':')
      if (idx > -1 && !entry.slice(0, idx).includes(':')) {
        entryHostRaw = entry.slice(0, idx)
        entryPort = entry.slice(idx + 1)
      }
    }
    if (entryPort && entryPort !== port) continue
    const cleanEntry = entryHostRaw.replace(/^\./, '')
    if (!cleanEntry) continue
    if (host === cleanEntry || host.endsWith('.' + cleanEntry)) return true
  }
  return false
}

function shouldBypassForEnvProxy(url: URL): boolean {
  if (process.env.NODE_USE_ENV_PROXY !== '1') return false
  const proxy = (
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy ||
    ''
  ).trim()
  if (!proxy) return false
  const noProxy = (process.env.NO_PROXY || process.env.no_proxy || '').trim()
  if (noProxy && matchesNoProxy(url, noProxy)) return false
  return true
}

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const NON_H2_CACHE_TTL_MS = 30 * 60_000
export const H2_INITIAL_STREAM_WINDOW_BYTES = 2 * 1024 * 1024
export const H2_LOCAL_SESSION_WINDOW_BYTES = 4 * 1024 * 1024

export type H2PoolOptions = {
  pingIntervalMs?: number
  pingTimeoutMs?: number
  connectTimeoutMs?: number
  initialWindowSize?: number
  localWindowSize?: number
  tlsOptions?: tls.ConnectionOptions
  /** Used in unit tests to exercise H2 transport even if globalThis.fetch was mocked elsewhere. */
  ignoreGlobalFetchMock?: boolean
}

type ManagedSession = {
  origin: string
  session: http2.ClientHttp2Session
  socket: tls.TLSSocket
  pingTimer?: NodeJS.Timeout
  pingWatchdog?: NodeJS.Timeout
  activeStreams: number
  evicted: boolean
  adjustStreams: (delta: number) => void
  evict: (graceful?: boolean) => void
}

type DialResult = { kind: 'h2'; managed: ManagedSession } | { kind: 'h1' }

function makeAbortError(signal?: AbortSignal | null): unknown {
  if (signal?.reason !== undefined) return signal.reason
  return new DOMException('The operation was aborted.', 'AbortError')
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(makeAbortError(signal))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(makeAbortError(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort)
        resolve(val)
      },
      (err) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      },
    )
  })
}

function serializeBody(
  body: RequestInit['body'],
): { ok: true; buffer: Buffer | null; inferredContentType?: string } | { ok: false } {
  if (body == null) return { ok: true, buffer: null }
  if (typeof body === 'string') {
    return { ok: true, buffer: Buffer.from(body, 'utf8'), inferredContentType: 'text/plain;charset=UTF-8' }
  }
  if (body instanceof URLSearchParams) {
    return {
      ok: true,
      buffer: Buffer.from(body.toString(), 'utf8'),
      inferredContentType: 'application/x-www-form-urlencoded;charset=UTF-8',
    }
  }
  if (Buffer.isBuffer(body)) return { ok: true, buffer: body }
  if (body instanceof Uint8Array) {
    return { ok: true, buffer: Buffer.from(body.buffer, body.byteOffset, body.byteLength) }
  }
  if (body instanceof ArrayBuffer) return { ok: true, buffer: Buffer.from(body) }
  return { ok: false }
}

/**
 * Native HTTP/2 multiplexed connection pool with single-flight ALPN negotiation,
 * 25s H2 PING keep-alive watchdog, and zero-byte-guaranteed pre-handshake / refused-stream retry.
 */
export class H2FetchPool {
  private readonly sessions = new Map<string, ManagedSession>()
  private readonly connecting = new Map<string, Promise<DialResult>>()
  private readonly pendingSockets = new Set<tls.TLSSocket>()
  private readonly nonH2Origins = new Map<string, number>()
  private readonly pingIntervalMs: number
  private readonly pingTimeoutMs: number
  private readonly connectTimeoutMs: number
  private readonly initialWindowSize: number
  private readonly localWindowSize: number
  private readonly tlsOptions?: tls.ConnectionOptions
  private readonly ignoreGlobalFetchMock: boolean
  private closed = false
  private resetEpoch = 0
  tlsHandshakes = 0
  pingSuccessCount = 0

  readonly fetch: typeof globalThis.fetch = (input, init) => this.request(input, init)

  constructor(opts: H2PoolOptions = {}) {
    this.pingIntervalMs = opts.pingIntervalMs ?? 25_000
    this.pingTimeoutMs = opts.pingTimeoutMs ?? 8_000
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 12_000
    this.initialWindowSize = opts.initialWindowSize ?? H2_INITIAL_STREAM_WINDOW_BYTES
    this.localWindowSize = opts.localWindowSize ?? H2_LOCAL_SESSION_WINDOW_BYTES
    this.tlsOptions = opts.tlsOptions
    this.ignoreGlobalFetchMock = opts.ignoreGlobalFetchMock === true
  }

  get activeOrigins(): number {
    return this.sessions.size
  }

  async request(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    if (!this.ignoreGlobalFetchMock && globalThis.fetch !== initialGlobalFetch) {
      return globalThis.fetch(input, init)
    }
    if (this.closed || (typeof Request !== 'undefined' && input instanceof Request)) {
      return globalThis.fetch(input, init)
    }
    let url: URL
    try {
      url = input instanceof URL ? new URL(input.href) : new URL(String(input))
    } catch {
      return globalThis.fetch(input, init)
    }
    if (url.protocol !== 'https:' || shouldBypassForEnvProxy(url)) {
      return globalThis.fetch(input, init)
    }
    const nonH2Until = this.nonH2Origins.get(url.origin)
    if (nonH2Until && nonH2Until > Date.now()) {
      return globalThis.fetch(input, init)
    }
    const bodyCheck = serializeBody(init?.body)
    if (!bodyCheck.ok) {
      return globalThis.fetch(input, init)
    }
    return this.executeWithSafeRetry(url, init, 0)
  }

  private async executeWithSafeRetry(url: URL, init: RequestInit | undefined, redirectCount: number): Promise<Response> {
    const method = (init?.method ?? 'GET').toUpperCase()
    const idempotent = method === 'GET' || method === 'HEAD'
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.executeOnce(url, init, redirectCount)
      } catch (err: any) {
        if (attempt > 0 || this.closed || init?.signal?.aborted) throw err
        const zeroBytesGuaranteed = Boolean(err?.__preTlsHandshake || err?.__zeroBytesProcessed)
        const idempotentPreHeaderReset = Boolean(idempotent && err?.__beforeResponseHeaders)
        if (!zeroBytesGuaranteed && !idempotentPreHeaderReset) throw err
      }
    }
    throw Error('Unreachable H2 retry state')
  }

  private async executeOnce(url: URL, init: RequestInit | undefined, redirectCount: number): Promise<Response> {
    if (init?.signal?.aborted) throw makeAbortError(init.signal)
    const bodyRes = serializeBody(init?.body)
    if (!bodyRes.ok) return globalThis.fetch(url, init)

    const dial = await raceWithSignal(this.acquireOrigin(url), init?.signal)
    if (dial.kind === 'h1') {
      return globalThis.fetch(url, init)
    }
    const managed = dial.managed
    const method = (init?.method ?? 'GET').toUpperCase()
    const headersObj = new Headers(init?.headers)
    if (bodyRes.buffer && bodyRes.inferredContentType && !headersObj.has('content-type')) {
      headersObj.set('content-type', bodyRes.inferredContentType)
    }
    const acceptHeader = headersObj.get('accept') || ''
    if (!headersObj.has('accept-encoding') && !acceptHeader.includes('text/event-stream')) {
      headersObj.set('accept-encoding', 'gzip, deflate, br')
    }

    const outgoing: http2.OutgoingHttpHeaders = {
      ':method': method,
      ':path': (url.pathname || '/') + url.search,
      ':scheme': 'https',
      ':authority': url.host,
    }
    for (const [rawKey, value] of headersObj.entries()) {
      const k = rawKey.toLowerCase()
      if (k.startsWith(':') || FORBIDDEN_H2_HEADERS.has(k)) continue
      if (k === 'te') {
        if (value.trim().toLowerCase() !== 'trailers') continue
        outgoing[k] = 'trailers'
        continue
      }
      outgoing[k] = value
    }
    if (bodyRes.buffer && outgoing['content-length'] == null) {
      outgoing['content-length'] = String(bodyRes.buffer.byteLength)
    }

    let req: http2.ClientHttp2Stream
    try {
      if (managed.evicted || managed.session.closed || managed.session.destroyed) {
        managed.evict()
        throw Object.assign(Error('HTTP/2 session closed before request dispatch'), {
          code: 'ERR_HTTP2_INVALID_SESSION',
          __zeroBytesProcessed: true,
        })
      }
      req = managed.session.request(outgoing, {
        endStream: !bodyRes.buffer || bodyRes.buffer.byteLength === 0,
      })
    } catch (e: any) {
      managed.evict()
      if (e && typeof e === 'object') e.__zeroBytesProcessed = true
      throw e
    }

    managed.adjustStreams(1)
    let streamReleased = false
    const releaseStream = () => {
      if (streamReleased) return
      streamReleased = true
      managed.adjustStreams(-1)
    }
    req.once('close', releaseStream)

    if (bodyRes.buffer && bodyRes.buffer.byteLength > 0) {
      req.end(bodyRes.buffer)
    }

    const response = await new Promise<Response>((resolve, reject) => {
      let headersReceived = false
      let streamController: ReadableStreamDefaultController<Uint8Array> | null = null
      let pendingBodyError: unknown = null
      let bodyDone = false
      let cleanRemoteEnd = false
      let sourceStream: Readable = req

      req.once('end', () => {
        // Note: In Node `http2`, when `HEADERS` + short `DATA(END_STREAM)` arrive in one TLS record while the JS thread
        // is busy, nghttp2 marks the individual stream `req.closed = true` (`NGHTTP2_NO_ERROR`) before `Readable` finishes
        // draining buffered chunks to `'end'`. Check `req.aborted`, `req.rstCode`, and `managed.session` health instead!
        if (
          !req.aborted &&
          (!req.rstCode || req.rstCode === http2.constants.NGHTTP2_NO_ERROR) &&
          !managed.evicted &&
          !managed.session.closed &&
          !managed.session.destroyed
        ) {
          cleanRemoteEnd = true
        }
      })

      const hasStreamTruncation = () =>
        Boolean(
          !cleanRemoteEnd ||
            req.aborted ||
            (req.rstCode && req.rstCode !== http2.constants.NGHTTP2_NO_ERROR),
        )

      const makeTruncationError = (detail: string, cause?: unknown) =>
        Object.assign(Error(`fetch failed: ${detail} (ECONNRESET)`), {
          code: 'ECONNRESET',
          ...(cause ? { cause } : {}),
        })

      const finishBodyError = (err: unknown) => {
        if (bodyDone) return
        bodyDone = true
        pendingBodyError = err
        cleanupAbort()
        if (sourceStream !== req && !sourceStream.destroyed) {
          sourceStream.destroy()
        }
        releaseStream()
        try {
          streamController?.error(err)
        } catch {}
      }

      const onAbort = () => {
        const abortErr = makeAbortError(init?.signal)
        if (!req.closed && !req.destroyed) {
          try {
            req.close(http2.constants.NGHTTP2_CANCEL)
          } catch {}
        }
        if (sourceStream !== req && !sourceStream.destroyed) {
          sourceStream.destroy()
        }
        releaseStream()
        if (!headersReceived) {
          cleanupAbort()
          reject(abortErr)
        } else {
          finishBodyError(abortErr)
        }
      }

      const cleanupAbort = () => {
        init?.signal?.removeEventListener('abort', onAbort)
      }

      if (init?.signal) {
        if (init.signal.aborted) {
          onAbort()
          return
        }
        init.signal.addEventListener('abort', onAbort, { once: true })
      }

      req.on('error', (err: any) => {
        if (!headersReceived) {
          cleanupAbort()
          releaseStream()
          const rst = req.rstCode
          const code = String(err?.code || '')
          if (
            rst === http2.constants.NGHTTP2_REFUSED_STREAM ||
            (!req.sentHeaders &&
              (code === 'ERR_HTTP2_GOAWAY_SESSION' || code === 'ERR_HTTP2_INVALID_SESSION'))
          ) {
            err.__zeroBytesProcessed = true
          }
          err.__beforeResponseHeaders = true
          if (managed.session.closed || managed.session.destroyed) {
            managed.evict()
          }
          reject(
            Object.assign(Error(`fetch failed: ${err?.message || String(err)}`), {
              cause: err,
              code: err?.code,
              __zeroBytesProcessed: err?.__zeroBytesProcessed,
              __beforeResponseHeaders: true,
            }),
          )
        } else {
          finishBodyError(
            makeTruncationError(
              `HTTP/2 response stream error mid-body (${err?.message || String(err)}, rstCode=${req.rstCode})`,
              err,
            ),
          )
        }
      })

      req.once('aborted', () => {
        if (headersReceived && !bodyDone) {
          finishBodyError(makeTruncationError(`HTTP/2 response stream aborted mid-body (rstCode=${req.rstCode})`))
        }
      })

      req.once('close', () => {
        if (!headersReceived) {
          cleanupAbort()
          releaseStream()
          const rst = req.rstCode
          const err: any = Object.assign(
            Error(`fetch failed: HTTP/2 stream closed before response headers (rstCode=${rst})`),
            {
              code: 'ECONNRESET',
              __beforeResponseHeaders: true,
              __zeroBytesProcessed: rst === http2.constants.NGHTTP2_REFUSED_STREAM || !req.sentHeaders,
            },
          )
          reject(err)
        } else if (!bodyDone && hasStreamTruncation()) {
          finishBodyError(
            makeTruncationError(`HTTP/2 stream closed before end of response body (rstCode=${req.rstCode})`),
          )
        }
      })

      req.once('response', (resHeaders) => {
        headersReceived = true
        const status = Number(resHeaders[':status'] ?? 200)
        const headers = new Headers()
        for (const [k, v] of Object.entries(resHeaders)) {
          if (k.startsWith(':') || v == null) continue
          if (Array.isArray(v)) {
            for (const item of v) headers.append(k, String(item))
          } else {
            headers.append(k, String(v))
          }
        }

        if (NULL_BODY_STATUSES.has(status) || method === 'HEAD') {
          bodyDone = true
          cleanupAbort()
          req.resume()
          const nullRes = new Response(null, { status, headers })
          Object.defineProperty(nullRes, 'url', { value: url.href, configurable: true })
          Object.defineProperty(nullRes, 'redirected', { value: redirectCount > 0, configurable: true })
          resolve(nullRes)
          return
        }

        const encoding = (headers.get('content-encoding') || '').trim().toLowerCase()
        if (encoding === 'gzip' || encoding === 'x-gzip') {
          const gunzip = zlib.createGunzip()
          req.pipe(gunzip)
          sourceStream = gunzip
          headers.delete('content-encoding')
          headers.delete('content-length')
        } else if (encoding === 'deflate') {
          const inflate = zlib.createInflate()
          req.pipe(inflate)
          sourceStream = inflate
          headers.delete('content-encoding')
          headers.delete('content-length')
        } else if (encoding === 'br') {
          const brotli = zlib.createBrotliDecompress()
          req.pipe(brotli)
          sourceStream = brotli
          headers.delete('content-encoding')
          headers.delete('content-length')
        }

        if (sourceStream !== req) {
          sourceStream.on('error', (zErr) => finishBodyError(zErr))
        }

        const webStream = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller
            if (pendingBodyError !== null) {
              try {
                controller.error(pendingBodyError)
              } catch {}
              return
            }
            sourceStream.on('data', (chunk: Buffer) => {
              if (bodyDone) return
              try {
                controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))
                if ((controller.desiredSize ?? 1) <= 0) {
                  sourceStream.pause()
                }
              } catch {}
            })
            sourceStream.once('end', () => {
              if (bodyDone) return
              if (hasStreamTruncation()) {
                finishBodyError(
                  makeTruncationError(`HTTP/2 response body truncated (rstCode=${req.rstCode})`),
                )
                return
              }
              bodyDone = true
              cleanupAbort()
              releaseStream()
              try {
                controller.close()
              } catch {}
            })
          },
          pull() {
            sourceStream.resume()
          },
          cancel() {
            bodyDone = true
            cleanupAbort()
            if (sourceStream !== req && !sourceStream.destroyed) {
              sourceStream.destroy()
            }
            if (!req.closed && !req.destroyed) {
              try {
                req.close(http2.constants.NGHTTP2_CANCEL)
              } catch {}
            }
            releaseStream()
          },
        })

        const res = new Response(webStream, { status, headers })
        Object.defineProperty(res, 'url', { value: url.href, configurable: true })
        Object.defineProperty(res, 'redirected', { value: redirectCount > 0, configurable: true })
        resolve(res)
      })
    })

    const redirectMode = init?.redirect ?? 'follow'
    if (REDIRECT_STATUSES.has(response.status)) {
      const loc = response.headers.get('location')
      if (redirectMode === 'error') {
        await response.body?.cancel().catch(() => {})
        throw new TypeError('Unexpected redirect')
      }
      if (redirectMode === 'follow' && loc) {
        await response.body?.cancel().catch(() => {})
        if (redirectCount >= 5) {
          throw new TypeError('Too many redirects')
        }
        const nextUrl = new URL(loc, url)
        const nextHeaders = new Headers(init?.headers)
        let nextMethod = method
        let nextBody = init?.body
        if (
          response.status === 303 ||
          ((response.status === 301 || response.status === 302) && method !== 'GET' && method !== 'HEAD')
        ) {
          nextMethod = 'GET'
          nextBody = undefined
          nextHeaders.delete('content-length')
          nextHeaders.delete('content-type')
        }
        if (nextUrl.origin !== url.origin) {
          nextHeaders.delete('authorization')
          nextHeaders.delete('cookie')
        }
        const nextInit: RequestInit = {
          ...init,
          method: nextMethod,
          body: nextBody,
          headers: nextHeaders,
        }
        if (nextUrl.protocol !== 'https:') {
          return globalThis.fetch(nextUrl, nextInit)
        }
        return this.executeWithSafeRetry(nextUrl, nextInit, redirectCount + 1)
      }
    }

    return response
  }

  private acquireOrigin(url: URL): Promise<DialResult> {
    const origin = url.origin
    const existing = this.sessions.get(origin)
    if (existing && !existing.evicted && !existing.session.closed && !existing.session.destroyed) {
      return Promise.resolve({ kind: 'h2', managed: existing })
    }
    if (existing) existing.evict()

    const pending = this.connecting.get(origin)
    if (pending) return pending

    const epoch = this.resetEpoch
    const task = this.dialOrigin(url, epoch).finally(() => {
      if (this.connecting.get(origin) === task) {
        this.connecting.delete(origin)
      }
    })
    this.connecting.set(origin, task)
    return task
  }

  private dialOrigin(url: URL, epoch: number): Promise<DialResult> {
    const origin = url.origin
    const port = url.port ? Number(url.port) : 443
    const hostname = url.hostname.replace(/^\[|\]$/g, '')

    return new Promise<DialResult>((resolve, reject) => {
      let settled = false
      let secureConnected = false

      const socket = tls.connect({
        host: hostname,
        port,
        servername: net.isIP(hostname) ? undefined : hostname,
        ALPNProtocols: ['h2', 'http/1.1'],
        ...this.tlsOptions,
      })
      this.pendingSockets.add(socket)
      socket.setNoDelay(true)
      socket.setKeepAlive(true, 15_000)

      const connectTimer = setTimeout(() => {
        this.pendingSockets.delete(socket)
        if (settled) return
        settled = true
        socket.destroy()
        reject(
          Object.assign(Error(`fetch failed: TLS connect timeout (${this.connectTimeoutMs}ms) to ${origin}`), {
            code: 'UND_ERR_CONNECT_TIMEOUT',
            __preTlsHandshake: !secureConnected,
            __beforeResponseHeaders: true,
          }),
        )
      }, this.connectTimeoutMs)
      connectTimer.unref?.()

      socket.once('error', (err: any) => {
        this.pendingSockets.delete(socket)
        clearTimeout(connectTimer)
        if (settled) return
        settled = true
        socket.destroy()
        reject(
          Object.assign(Error(`fetch failed: ${err?.message || String(err)}`), {
            cause: err,
            code: err?.code || 'ECONNRESET',
            __preTlsHandshake: !secureConnected,
            __beforeResponseHeaders: true,
          }),
        )
      })

      socket.once('close', () => {
        this.pendingSockets.delete(socket)
        clearTimeout(connectTimer)
        if (settled) return
        settled = true
        reject(
          Object.assign(Error('fetch failed: Client network socket disconnected before secure TLS connection was established'), {
            code: 'ECONNRESET',
            __preTlsHandshake: !secureConnected,
            __beforeResponseHeaders: true,
          }),
        )
      })

      socket.once('secureConnect', () => {
        this.pendingSockets.delete(socket)
        secureConnected = true
        clearTimeout(connectTimer)
        if (settled) return

        if (this.closed || epoch !== this.resetEpoch) {
          settled = true
          socket.destroy()
          reject(
            Object.assign(Error('fetch failed: H2FetchPool session reset during TLS handshake'), {
              code: 'ECONNRESET',
              __preTlsHandshake: true,
              __beforeResponseHeaders: true,
            }),
          )
          return
        }

        this.tlsHandshakes++

        if (socket.alpnProtocol !== 'h2') {
          settled = true
          socket.destroy()
          this.nonH2Origins.set(origin, Date.now() + NON_H2_CACHE_TTL_MS)
          resolve({ kind: 'h1' })
          return
        }

        const session = http2.connect(origin, {
          createConnection: () => socket,
          settings: {
            initialWindowSize: this.initialWindowSize,
          },
        })
        session.once('connect', () => {
          try {
            if (!session.closed && !session.destroyed && this.localWindowSize > 65_535) {
              session.setLocalWindowSize(this.localWindowSize)
            }
          } catch {}
        })

        const managed: ManagedSession = {
          origin,
          session,
          socket,
          activeStreams: 0,
          evicted: false,
          adjustStreams: (delta: number) => {
            const prev = managed.activeStreams
            managed.activeStreams = Math.max(0, prev + delta)
            if (prev === 0 && managed.activeStreams > 0) {
              try {
                socket.ref()
                session.ref()
              } catch {}
            } else if (prev > 0 && managed.activeStreams === 0) {
              try {
                session.unref()
                socket.unref()
              } catch {}
            }
          },
          evict: (graceful = false) => {
            if (managed.evicted) return
            managed.evicted = true
            if (this.sessions.get(origin) === managed) {
              this.sessions.delete(origin)
            }
            if (managed.pingTimer) clearInterval(managed.pingTimer)
            if (managed.pingWatchdog) clearTimeout(managed.pingWatchdog)
            managed.pingTimer = undefined
            managed.pingWatchdog = undefined
            try {
              if (graceful) {
                if (!session.closed && !session.destroyed) session.close()
              } else {
                if (!session.destroyed) session.destroy()
                if (!socket.destroyed) socket.destroy()
              }
            } catch {}
          },
        }

        // Start idle in unref state until a stream uses the session.
        try {
          session.unref()
          socket.unref()
        } catch {}

        session.on('error', () => managed.evict(false))
        session.on('close', () => managed.evict(false))
        session.on('goaway', () => managed.evict(true))
        session.on('frameError', () => managed.evict(false))

        let pingInFlight = false
        managed.pingTimer = setInterval(() => {
          if (managed.evicted || session.closed || session.destroyed) {
            managed.evict(false)
            return
          }
          if (pingInFlight) return
          pingInFlight = true
          managed.pingWatchdog = setTimeout(() => {
            pingInFlight = false
            managed.evict(false)
          }, this.pingTimeoutMs)
          managed.pingWatchdog.unref?.()
          try {
            const sent = session.ping((err) => {
              if (managed.pingWatchdog) {
                clearTimeout(managed.pingWatchdog)
                managed.pingWatchdog = undefined
              }
              pingInFlight = false
              if (err) managed.evict(false)
              else this.pingSuccessCount++
            })
            if (!sent) {
              if (managed.pingWatchdog) {
                clearTimeout(managed.pingWatchdog)
                managed.pingWatchdog = undefined
              }
              pingInFlight = false
            }
          } catch {
            if (managed.pingWatchdog) {
              clearTimeout(managed.pingWatchdog)
              managed.pingWatchdog = undefined
            }
            pingInFlight = false
            managed.evict(false)
          }
        }, this.pingIntervalMs)
        managed.pingTimer.unref?.()

        this.sessions.set(origin, managed)
        settled = true
        resolve({ kind: 'h2', managed })
      })
    })
  }

  close() {
    this.closed = true
    this.resetSessions()
  }

  resetSessions() {
    this.resetEpoch++
    this.connecting.clear()
    for (const sock of [...this.pendingSockets]) {
      try {
        sock.destroy()
      } catch {}
    }
    this.pendingSockets.clear()
    for (const managed of [...this.sessions.values()]) {
      managed.evict(false)
    }
    this.sessions.clear()
  }
}
