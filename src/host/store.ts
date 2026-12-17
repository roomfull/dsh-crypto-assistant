import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, appendFileSync, statSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { market, symbol, positive, intervalLabel, type Alert, type Dict } from '../shared/model'

const maxErrorLogBytes = 2 * 1024 * 1024

export function dataDir() {
  const dir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'data', 'crypto-assistant')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

function parseTimestamp(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw >= 1e9 && raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw)
  }
  if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw)
    if (Number.isFinite(n)) return n >= 1e9 && n < 1e11 ? Math.round(n * 1000) : Math.round(n)
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return NaN
}

export class Store {
  db: DatabaseSync
  closed = false
  constructor(path = join(dataDir(), 'assistant.sqlite')) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS prefs (k TEXT PRIMARY KEY,v TEXT);
 CREATE TABLE IF NOT EXISTS account_uid(grant TEXT PRIMARY KEY,uid TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS journal (id TEXT PRIMARY KEY,ts INTEGER, kind TEXT, market TEXT, symbol TEXT, detail TEXT);
 CREATE INDEX IF NOT EXISTS recent ON journal(ts DESC);
 CREATE INDEX IF NOT EXISTS journalAccount ON journal(json_extract(detail,'$.account'),ts DESC,id DESC);
 CREATE INDEX IF NOT EXISTS taskHistory ON journal(json_extract(detail,'$.account'),ts DESC,id DESC) WHERE kind='智能平仓';
 CREATE TABLE IF NOT EXISTS samples(market TEXT,symbol TEXT,ts INTEGER,price REAL,volume REAL,oi REAL,PRIMARY KEY(market,symbol,ts));`)
  }
  uid(account: string): string | undefined {
    if (!account) return
    return this.db.prepare('SELECT uid FROM account_uid WHERE grant=?').get(account)?.uid as
      string | undefined
  }
  bindUID(account: string, value: unknown) {
    if (
      !account ||
      !(typeof value === 'string' || Number.isSafeInteger(value)) ||
      !/^[1-9]\d*$/.test(String(value))
    )
      return
    this.db.prepare('INSERT OR IGNORE INTO account_uid VALUES (?,?)').run(account, String(value))
  }
  owner(account: string) {
    const uid = this.uid(account)
    return uid ? 'uid:' + uid : account
  }
  // Keep existing ledger keys intact when authorization is renewed.
  ledgerAccount(account: string) {
    const uid = this.uid(account)
    return uid
      ? String(
          this.db.prepare('SELECT grant FROM account_uid WHERE uid=? ORDER BY rowid LIMIT 1').get(uid)
            ?.grant ?? account,
        )
      : account
  }
  sameOwner(a: string, b: string) {
    return !!a && !!b && (a === b || this.owner(a) === this.owner(b))
  }
  failure(record: Dict, log: 'mcp-errors.jsonl' | 'request-stats.jsonl' = 'mcp-errors.jsonl') {
    const file = join(dataDir(), log)
    try {
      const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0
      if (size >= maxErrorLogBytes) renameSync(file, file + '.1')
    } catch {}
    appendFileSync(file, JSON.stringify(record) + '\n', { mode: 0o600 })
  }
  get<T>(k: string, initial: T): T {
    const row = this.db.prepare('SELECT v FROM prefs WHERE k=?').get(k)
    return row ? JSON.parse(String(row.v)) : initial
  }
  set(k: string, v: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO prefs VALUES (?,?)').run(k, JSON.stringify(v))
    return v
  }
  get alerts() {
    return this.get<Alert[]>('alerts', [])
  }
  alert(v: Dict) {
    const list = this.alerts
    if (v.action === 'list') return list
    if (v.action === 'remove')
      return this.set(
        'alerts',
        list.filter((a) => a.id !== v.id),
      )
    if (v.action !== 'add' || !Object.hasOwn(intervalLabel, v.rule)) throw Error('提醒类型无效')
    const a: Alert = {
      id: randomUUID(),
      market: market(v.market),
      symbol: symbol(v.symbol),
      threshold: positive(v.threshold),
      rule: v.rule,
      created: Date.now(),
    }
    return this.set('alerts', [a, ...list])
  }
  log(kind: string, m: string, s: string, detail: Dict, id = randomUUID() as string, ts = Date.now()) {
    this.db
      .prepare('INSERT OR REPLACE INTO journal VALUES (?,?,?,?,?,?)')
      .run(id, ts, kind, m, s, JSON.stringify(detail))
  }
  saveHistory(kind: string, m: string, rows: Dict[], account: string) {
    const ledger = this.ledgerAccount(account)
    for (const r of rows) {
      const time = parseTimestamp(r.time ?? r.updateTime ?? r.createTime ?? r.timestamp)
      if (!Number.isSafeInteger(time) || time < Date.UTC(2017, 0)) continue
      const s = String(r.symbol || '')
      const rid = (kind === '订单' ? r.orderId : (r.tradeId ?? r.id ?? r.tranId)) ?? JSON.stringify(r)
      const key = createHash('sha256')
        .update(JSON.stringify([ledger, kind, m, s, rid]))
        .digest('hex')
      this.log(kind, m, s, { ...r, account }, key, time)
    }
  }
  hasTaskHistory(account: string) {
    return !!account && this.records({ kind: '智能平仓' }, 1, account).length > 0
  }
  recordPage(v: Dict, account = '') {
    const pageSize = 100
    const all = this.records(v, pageSize + 1, account)
    const rows = all.slice(0, pageSize)
    const last = rows.at(-1)
    return { rows, next: all.length > pageSize ? { ts: last!.ts, id: last!.id } : undefined }
  }
  records(v: Dict = {}, limit = -1, account = ''): Dict[] {
    const s = String(v.symbol || '').toUpperCase(),
      m = v.market || '',
      from = Number(v.from || 0),
      end = Number(v.to || 9e15),
      kind = v.kind || ''
    return this.db
      .prepare(
        `SELECT journal.*,u.uid FROM journal LEFT JOIN account_uid u ON u.grant=json_extract(detail,'$.account') WHERE ts>=? AND ts<? AND (?='' OR symbol=?) AND (?='' OR market=?) AND (?='' OR kind=?) AND (ts < ? OR (ts = ? AND id < ?))
        AND (?='' OR json_extract(detail,'$.account')=? OR u.uid=? OR (kind='提醒' AND json_extract(detail,'$.account') IS NULL))
        ORDER BY ts DESC, id DESC LIMIT ?`,
      )
      .all(
        from,
        end,
        s,
        s,
        m,
        m,
        kind,
        kind,
        v.before?.ts ?? end,
        v.before?.ts ?? end,
        v.before?.id ?? '',
        account,
        account,
        this.uid(account) ?? null,
        limit,
      )
      .map((r) => ({ ...r, detail: JSON.parse(String(r.detail)) }))
  }
  samples(m: string, ts: number, rows: Dict[]) {
    const add = this.db.prepare('INSERT OR REPLACE INTO samples VALUES (?,?,?,?,?,?)')
    this.db.exec('BEGIN')
    try {
      for (const r of rows) add.run(m, r.symbol, ts, r.price, r.volume, r.oi ?? null)
      this.db.prepare('DELETE FROM samples WHERE ts < ?').run(ts - 3600000)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  close() {
    this.closed = true
    this.db.close()
  }
}

export function csv(rows: Dict[]) {
  const quote = (v: any) => {
    let s = String(v ?? '')
    if (/^[\s]*[=+@-]/.test(s) && !/^[-+]?\d+(\.\d+)?$/.test(s)) s = "'" + s
    return '"' + s.replaceAll('"', '""') + '"'
  }
  return (
    '\uFEFF' +
    [
      [
        '时间 UTC',
        '币安 UID',
        '事件',
        '市场',
        '交易对',
        '方向',
        '数量',
        '成交价',
        '手续费',
        '费用币种',
        '资金费',
        '状态',
        '明细',
      ],
      ...rows.map((r) => {
        const d = r.detail
        return [
          new Date(r.ts).toISOString(),
          r.uid ?? '',
          r.kind,
          r.market,
          r.symbol,
          d.side,
          d.qty ?? d.quantity ?? d.executedQty,
          d.price ?? d.avgPrice,
          d.commission,
          d.commissionAsset,
          d.income,
          d.status,
          JSON.stringify(d),
        ]
      }),
    ]
      .map((r) => r.map(quote).join(','))
      .join('\r\n')
  )
}
