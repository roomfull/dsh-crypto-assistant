import { setTimeout as sleep } from 'node:timers/promises'
import { writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { hash } from '../../src/host/catalog'
import { check, type Gateway } from '../../src/host/rules'
import { diagnostic } from '../../src/host/diagnostic'
import { Store, dataDir } from '../../src/host/store'
import { fetchReport, parseReport, ReportError, type ReportWindow, type ReportKind } from './reportFile'
import type { Dict } from '../../src/shared/model'
export const week = 7 * 86400000
const batchKey = 'reportTrial:20261213:once'
const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,100}$/.test(id)
const runtime = {
  now: Date.now,
  wait: async (ms: number, signal: AbortSignal) => {
    await sleep(ms, undefined, { signal })
  },
  async server() {
    const response = await fetch('https://fapi.binance.com/fapi/v1/time', {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    check(response.ok, '无法获取币安时间')
    return Number(((await response.json()) as Dict).serverTime)
  },
  download: fetchReport,
  publish(summary: unknown) {
    const dest = join(dataDir(), 'reports-3.0.2.json')
    writeFileSync(dest + '.tmp', JSON.stringify(summary, null, 2), { mode: 0o600 })
    renameSync(dest + '.tmp', dest)
  },
}
const markets = ['um', 'cm'] as const
export const reportDefs = markets.flatMap((market) =>
  (['Order', 'Trade', 'Transaction'] as const).map((kind, i) => {
    const cm = market === 'cm',
      ns = cm ? 'futures_coin.' : 'futures_usds.',
      n = (cm ? 9 : 15) + i
    const code = (num: number) => market.toUpperCase() + '-' + String(num).padStart(3, '0')
    return {
      market,
      kind,
      caseId: code(n),
      linkId: code(n + 3),
      label: (cm ? '币本位' : 'U 本位') + ' · ' + ['订单历史', '成交历史', '资金流水'][i],
      request: ns + 'getDownloadIdForFutures' + kind + 'History',
      link: ns + 'getFutures' + kind + (i !== 1 ? 'History' : '') + 'DownloadLinkById',
    }
  }),
)
type Row = (typeof reportDefs)[number] & {
  requestVersion: string
  linkVersion: string
  id?: string
  tried?: number
  due: number
  checks: number
  phase: string
  note?: string
  done?: boolean
  status?: string
  lastCheck?: number
  gotLink?: boolean
  linkAt?: number
  downloaded?: boolean
  downloadedAt?: number
  parsed?: ReturnType<typeof parseReport>
  reuse?: boolean
  attemptedAt?: number
  receivedAt?: number
}
type Batch = ReportWindow & { owner: string; rows: Row[]; nextRequest: number; note: string }
type Backend = Gateway & {
  reportLink: (name: string, id: string, account: string, version?: string) => Promise<Dict>
}
export function candidates(store: Store, account: string, name: string, range: ReportWindow) {
  const rows = store.db
    .prepare(
      `SELECT json_extract(detail,'$.result.downloadId') id
    FROM journal WHERE kind='操作' AND json_extract(detail,'$.account')=? AND json_extract(detail,'$.name')=?
    AND json_extract(detail,'$.args.startTime')<=? AND json_extract(detail,'$.args.endTime')>=?
    AND json_type(detail,'$.result.downloadId')='text' ORDER BY ts DESC`,
    )
    .all(account, name, range.startTime, range.endTime)
  return [...new Set(rows.map((x) => x.id).filter(validId))]
}
function summary(b: Batch) {
  return {
    startTime: b.startTime,
    endTime: b.endTime,
    note: b.note,
    used: b.rows.filter((r) => r.tried).length,
    rows: b.rows.map(({ id, due, ...r }) => ({ ...r, hasId: !!id })),
  }
}
export class ReportTrial {
  private job?: Promise<void>
  private abort?: AbortController
  constructor(
    private api: Backend,
    private store: Store,
    private blocked: () => boolean,
    private env = runtime,
  ) {}
  get running() {
    return !!this.job
  }
  get view() {
    const b = this.store.get<Batch | undefined>(batchKey, undefined)
    return !this.api.account
      ? undefined
      : b && b.owner !== hash(this.api.account)
        ? { other: true }
        : { running: this.running, ...(b ? summary(b) : { rows: reportDefs, used: 0 }) }
  }
  pause() {
    this.abort?.abort()
  }
  async close() {
    this.pause()
    await this.job
  }
  start(account: string, action: 'run' | 'resume' | 'fetch' | 'files', caseId?: string) {
    check(
      this.api.writable && account && this.api.account === account && !this.running && !this.blocked(),
      '请核对连接及进行中的任务',
    )
    const previous = this.store.get<Batch | null>(batchKey, null)
    check(!previous || previous.owner === hash(account), '本轮已绑定其他授权')
    check(
      action === 'run' ? !previous : !!previous && ['resume', 'fetch', 'files'].includes(action),
      '本轮已启动或操作无效',
    )
    if (action === 'files')
      check(
        previous?.rows.some((r) => r.id && !r.parsed?.valid),
        '没有待补下载的编号',
      )
    if (action === 'fetch')
      check(
        previous?.rows.some((r) => r.caseId === caseId && r.id),
        '缺少有效编号',
      )
    this.abort = new AbortController()
    const signal = this.abort.signal
    this.job = this.run(
      account,
      previous,
      signal,
      action === 'fetch' ? caseId : action === 'files' ? 'files' : undefined,
    )
      .catch(() => {
        this.message = '报表任务中断，请检查连接、服务器时间及本地存储'
      })
      .finally(() => {
        this.job = undefined
      })
    return true
  }
  message = ''
  private save(b: Batch) {
    this.store.set(batchKey, b)
    this.env.publish(summary(b))
  }
  private reserve(b: Batch, r: Row) {
    this.store.db.exec('BEGIN IMMEDIATE')
    try {
      const current = this.store.get<Batch | null>(batchKey, null)
      check(
        current?.owner === b.owner &&
          current.endTime === b.endTime &&
          !current.rows.find((x) => x.caseId === r.caseId)?.tried &&
          !r.tried &&
          !r.id,
        '申请已登记',
      )
      // Separate immutable marker prevents a stale batch snapshot from re-enabling an issued request.
      this.store.db
        .prepare('INSERT INTO prefs(k,v) VALUES(?,?)')
        .run(batchKey + ':sent:' + r.caseId, JSON.stringify(this.env.now()))
      r.tried = 1
      r.attemptedAt = this.env.now()
      r.phase = '申请已登记 · 待核实'
      b.nextRequest = this.env.now() + 65000
      this.store.set(batchKey, b)
      this.store.db.exec('COMMIT')
    } catch (e) {
      this.store.db.exec('ROLLBACK')
      throw e
    }
  }
  private async run(account: string, previous: Batch | null, signal: AbortSignal, only?: string) {
    this.message = ''
    const { now } = this.env
    const active = () =>
      !signal.aborted && !this.blocked() && this.api.account === account && this.api.writable
    let b = previous
    if (!b) {
      const endTime = await this.env.server()
      check(
        Number.isSafeInteger(endTime) && Math.abs(now() - endTime) < 120000 && active(),
        '币安服务器时间或连接异常',
      )
      const range = { endTime, startTime: endTime - week + 1 }
      const rows = reportDefs.map((d) => {
        const t = this.api.catalog.get(d.request),
          u = this.api.catalog.get(d.link)
        check(!t.internal && !u.internal, '报表工具发生变更')
        this.api.catalog.prepare(d.request, range)
        return { ...d, requestVersion: d.request, linkVersion: d.link, due: 0, checks: 0, phase: '待核对' }
      })
      b = { ...range, rows, owner: hash(account), nextRequest: 0, note: '' }
      this.store.db.prepare('INSERT INTO prefs(k,v) VALUES(?,?)').run(batchKey, JSON.stringify(b))
    }
    const deadline = now() + 30 * 60000
    const work =
      only === 'files'
        ? b.rows.filter((r) => r.id && !r.parsed?.valid)
        : only
          ? b.rows.filter((r) => r.caseId === only)
          : b.rows
    const skip = new Set<Row>()
    for (const r of work) {
      if (only) {
        r.done = false
        r.due = 0
        r.note = ''
        r.phase = '待补下载'
        // A later failed query does not invalidate a previous successful stage.
        // Keep only aggregate evidence. The signed URL is never persisted.
      }
      if (r.tried && !r.id) {
        r.done = true
        r.phase = '申请未确认 · 禁止重发'
      }
    }
    b.note = only ? '仅重新查询、下载及解析' : '执行中'
    this.save(b)
    while (active() && now() < deadline) {
      const candidatesNow = work.filter((r) => !r.done && !skip.has(r))
      if (!candidatesNow.length) {
        b.note = skip.size ? '部分待核实 · 可继续查询' : '本次处理结束'
        this.save(b)
        return
      }
      const r = candidatesNow.sort((x, y) => x.due - y.due)[0]
      if (r.due > now()) {
        await this.env.wait(Math.min(5000, r.due - now()), signal).catch(() => {})
        continue
      }
      const t = this.api.catalog.get(r.request),
        u = this.api.catalog.get(r.link)
      if (t.internal || u.internal) {
        b.note = '目录已变化，暂停'
        this.save(b)
        return
      }
      let step = '查询'
      try {
        if (!r.id && !only && !r.tried) {
          const existing = candidates(this.store, account, r.request, b)
          for (const id of existing) {
            if (!active()) break
            const state = await this.api.reportLink(r.link, id, account, r.linkVersion)
            if (state.downloadId !== id) throw new ReportError('编号不匹配')
            if (expired(state, now())) continue
            r.id = id
            r.reuse = true
            r.phase = '复用编号'
            break
          }
          if (!active()) break
          if (!r.id) {
            if (b.nextRequest > now()) {
              r.due = b.nextRequest
              continue
            }
            step = '申请'
            const args = { startTime: b.startTime, endTime: b.endTime }
            this.reserve(b, r)
            const reply = await this.api.invoke(r.request, args, {
              account,
              timeoutMs: 90000,
            })
            if (!validId(reply?.downloadId)) throw new ReportError('无有效编号')
            r.id = reply.downloadId
            r.receivedAt = now()
            r.phase = '已取得编号'
            this.save(b)
            r.due = now() + 5000
            continue
          }
        }
        if (!r.id || !active()) break
        step = '查询'
        r.checks++
        r.lastCheck = now()
        const state = await this.api.reportLink(r.link, r.id, account, r.linkVersion)
        if (!active()) break
        if (state.downloadId !== r.id) throw new ReportError('编号不匹配')
        r.note = ''
        if (expired(state, now())) throw new ReportError('下载已过期')
        if (state.status === 'processing') {
          r.status = 'processing'
          r.phase = '文件生成中'
          r.due = now() + Math.min(60000, 5000 * 2 ** Math.min(4, r.checks - 1))
        } else {
          if (state.status !== 'completed') throw new ReportError('文件状态待核实')
          r.status = 'completed'
          if (typeof state.url !== 'string' || !state.url) throw new ReportError('已生成但未提供文件')
          r.gotLink = true
          r.linkAt = now()
          r.phase = '下载中'
          this.save(b)
          step = '下载'
          const file = await this.env.download(state.url, signal)
          if (!active()) break
          r.downloaded = true
          r.downloadedAt = now()
          delete r.parsed
          step = '解析'
          const parsed = parseReport(file, r.kind, r.market, b)
          r.parsed = parsed
          r.done = true
          r.phase = !parsed.valid ? '数据需核实' : parsed.rows ? '解析通过' : '有效空表'
        }
      } catch (e) {
        const d = diagnostic(e)
        r.note = e instanceof ReportError ? d.rawError : d.reason + '\n' + d.rawError
        r.phase = step === '申请' ? '申请未确认 · 禁止重发' : step + '未完成'
        if (step === '申请' && r.tried) r.done = true
        skip.add(r)
        if (
          ['限流', '权限不足'].includes(d.status) ||
          [d.code, d.httpStatus].some((code) => ['418', '429', '451'].includes(code))
        ) {
          b.note = '额度、限流或授权受限，暂停'
          this.save(b)
          return
        }
      }
      this.save(b)
    }
    b.note = '已暂停 · 保留原时间范围和编号'
    this.save(b)
  }
}
function expired(state: Dict, now: number) {
  return (
    String(state.isExpired).toLowerCase() === 'true' ||
    (Number(state.expirationTimestamp) > 0 && Number(state.expirationTimestamp) <= now)
  )
}
