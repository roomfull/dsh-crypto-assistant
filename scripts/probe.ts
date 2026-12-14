import WebSocket from 'ws'
import { createHash } from 'node:crypto'
import { callbackFor, clientIdentity, discovery, endpoint } from '../src/host/mcp'
import { parseNews, cms, rss } from '../src/host/news'
import { http, spotBase, umBase } from '../src/market/feeds'
function stream(url: string) {
  return new Promise<string>((resolve, reject) => {
    const ws = new WebSocket(url, { handshakeTimeout: 7500 })
    const timeout = setTimeout(() => {
      ws.terminate()
      reject(Error('等待行情超时'))
    }, 10500)
    ws.on('message', (b) => {
      const r = JSON.parse(b.toString())
      resolve('推送 ' + r.e)
      ws.terminate()
    })
    ws.on('error', (e) => reject(e))
    ws.on('close', () => {
      clearTimeout(timeout)
      reject(Error('连接已关闭'))
    })
  })
}
const jobs: Record<string, Promise<unknown>> = {
  'OAuth 授权发现': discovery().then((d) => ({
    issuer: d.issuer,
    pkce: d.code_challenge_methods_supported,
    metadata: d.client_id_metadata_document_supported,
    registration: !!d.registration_endpoint,
    grants: d.grant_types_supported,
  })),
  'Codex 客户端文档': fetch(clientIdentity.id, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
    .then((r) => r.json())
    .then((doc: any) =>
      doc.redirect_uris?.includes('http://127.0.0.1/callback') &&
      doc.token_endpoint_auth_method === 'none'
        ? '回环回调与公共客户端已声明'
        : '文档缺少回环回调或公共客户端声明',
    ),
  '借用身份授权入口': discovery().then(async (meta) => {
    const url = new URL(meta.authorization_endpoint)
    url.search = new URLSearchParams({
      client_id: clientIdentity.id,
      response_type: 'code',
      redirect_uri: callbackFor(51999),
      resource: endpoint,
      state: 'probe',
      code_challenge: createHash('sha256').update('probe').digest('base64url'),
      code_challenge_method: 'S256',
    }).toString()
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) })
    await r.body?.cancel()
    return (
      'HTTP ' +
      r.status +
      (r.headers.get('x-amzn-waf-action') ? ' · WAF ' + r.headers.get('x-amzn-waf-action') : '') +
      '（仅探测可达性，不代表币安接受此身份）'
    )
  }),
  '现货 REST': http(spotBase + '/api/v3/klines?symbol=BTCUSDT&interval=15m&limit=500').then(
    (d) => d.length + ' 根',
  ),
  '永续 REST': http(umBase + '/fapi/v1/time').then((d) => d.serverTime),
  '现货 WebSocket': stream('wss://data-stream.binance.vision/ws/btcusdt@kline_1m'),
  '永续 WebSocket': stream('wss://fstream.binance.com/market/ws/btcusdt@markPrice@1s'),
  PANews: fetch(rss, { signal: AbortSignal.timeout(10000) })
    .then((r) => r.text())
    .then((r) => parseNews(r, true).length + ' 条'),
  币安公告: fetch(cms, { headers: { 'Accept-Language': 'zh-CN' }, signal: AbortSignal.timeout(10000) })
    .then((r) => r.text())
    .then((r) => parseNews(r, false).length + ' 条'),
}
await Promise.all(
  Object.entries(jobs).map(async ([k, p]) => {
    try {
      console.log(k, await p)
    } catch (e) {
      console.log(k, '不可用 ·', (e as Error).message)
    }
  }),
)
