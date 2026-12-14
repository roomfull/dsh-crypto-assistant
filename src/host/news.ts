import WebSocket from 'ws'
import { XMLParser } from 'fast-xml-parser'
import { createHmac, randomBytes } from 'node:crypto'
import { newsKeyword, type News, type Dict } from '../shared/model'
import type { Vault } from './native'

export const rss = 'https://www.panewslab.com/rss.xml?lang=zh&type=NEWS'
export const cms =
  'https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=20'

export function parseNews(text: string, pa: boolean): News[] {
  let items: News[]
  if (pa) {
    if (/<!DOCTYPE/i.test(text)) throw Error('无效的快讯源')
    const entries = new XMLParser({ processEntities: false }).parse(text)?.rss?.channel?.item ?? []
    items = [entries].flat().filter(Boolean).map((a: any) => ({
      id: a.guid || a.link,
      url: a.link,
      ts: Date.parse(a.pubDate),
      source: 'PANews',
      title: String(a.title),
    }))
  } else {
    items = (JSON.parse(text)?.data?.catalogs ?? [])
      .flatMap((c: any) => c.articles || [])
      .map((a: any) => ({
        id: a.code,
        title: a.title,
        ts: a.releaseDate,
        source: '币安',
        url: 'https://www.binance.com/zh-CN/support/announcement/detail/' + encodeURIComponent(a.code),
      }))
  }
  return items.filter(
    (a) => a.title && a.ts && typeof a.url === 'string' && /^https:\/\/([a-z0-9-]+\.)*(panewslab|binance)\.com\//i.test(a.url),
  )
}

export class NewsFeed {
  private rows = new Map<string, News[]>()
  private nextByKey = new Map<string, number>()
  private pending?: Promise<void>
  private live?: WebSocket
  private retry?: NodeJS.Timeout
  private ping?: NodeJS.Timeout
  private stopped = false
  private generation = 0
  status = '未启用'
  errors: string[] = []
  constructor(private vault: Vault) {}
  async list(v: Dict = {}) {
    const now = Date.now()
    const sources = [
      { key: '币安公告', url: cms, pa: false },
      { key: 'PANews', url: rss, pa: true },
    ]
    const due = sources.filter((s) => now > (this.nextByKey.get(s.key) ?? 0))
    if (due.length && !this.pending) {
      const activeErrors = new Map<string, string>()
      this.pending = Promise.all(
        due.map(async ({ key, url, pa }) => {
          try {
            const res = await fetch(url, {
              headers: { 'Accept-Language': 'zh-CN' },
              signal: AbortSignal.timeout(9500),
            })
            if (!res.ok) throw Error()
            const items = parseNews(await res.text(), pa)
            if (!items.length) throw Error()
            this.rows.set(key, items)
            this.nextByKey.set(key, Date.now() + 60000)
          } catch {
            // Do not lock failed sources for 60s; allow immediate retry on next manual refresh.
            this.nextByKey.delete(key)
            activeErrors.set(key, key + '暂时不可用，保留已有缓存')
          }
        }),
      ).then(() => {
        this.errors = [...activeErrors.values()]
        this.pending = undefined
      })
    }
    await this.pending
    const k = newsKeyword(v.q)
    const seen = new Set<string>()
    const rows = [...this.rows.values()]
      .flat()
      .sort((a, b) => b.ts - a.ts)
      .filter((a) => {
        const id = a.title.trim().toLowerCase()
        if (seen.has(id) || !a.title.toUpperCase().includes(k) || (v.source && !a.source.includes(v.source)))
          return false
        seen.add(id)
        return true
      })
    return { rows, errors: this.errors, status: this.status }
  }
  async configure(key: string, secret: string) {
    if (!key || !secret || key.length > 512 || secret.length > 512) throw Error('请填写独立的只读 HMAC 凭据')
    await this.vault.save('announcement', { key, secret })
    this.stop()
    this.stopped = false
    await this.connect()
  }
  async connect() {
    const generation = ++this.generation
    const credentials = await this.vault.get('announcement')
    if (!credentials || this.stopped || this.generation !== generation) return
    this.status = '公告流连接中'
    const q =
      'random=' +
      randomBytes(12).toString('hex') +
      '&topic=com_announcement_en&recvWindow=10000&timestamp=' +
      Date.now()
    const signature = createHmac('sha256', credentials.secret).update(q).digest('hex')
    const socket = (this.live = new WebSocket(
      'wss://api.binance.com/sapi/wss?' + q + '&signature=' + signature,
      { headers: { 'X-MBX-APIKEY': credentials.key }, handshakeTimeout: 9000 },
    ))
    socket.on('open', () => {
      if (generation !== this.generation) return
      this.status = '英文公告已连接'
      this.ping = setInterval(() => socket.ping(), 25000)
    })
    socket.on('message', (raw) => {
      try {
        const event = JSON.parse(String(raw))
        if (event.type !== 'DATA' || event.topic !== 'com_announcement_en') return
        const a = JSON.parse(event.data)
        if (typeof a.title === 'string')
          this.rows.set(
            'ws',
            [
              {
                id: 'ws' + a.publishDate,
                title: a.title,
                source: '币安 · 实时',
                url: 'https://www.binance.com/en/support/announcement',
                ts: Number(a.publishDate),
              },
              ...(this.rows.get('ws') || []),
            ].slice(0, 80),
          )
      } catch {}
    })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      if (this.stopped || this.generation !== generation) return
      clearInterval(this.ping)
      this.status = '公告流已中断'
      this.retry = setTimeout(
        () =>
          this.connect().catch(() => {
            this.status = '本地凭据不可用'
          }),
        60000,
      )
    })
  }
  stop() {
    this.generation++
    this.stopped = true
    this.live?.terminate()
    clearInterval(this.ping)
    clearTimeout(this.retry)
    this.status = '未启用'
  }
}
