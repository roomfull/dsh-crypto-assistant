import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { Decimal as D } from 'decimal.js'
import type { Dict } from '../shared/model'
import { stats } from './backtest'
import { requireOK, type Side } from './rules'
import { createHash, randomUUID } from 'node:crypto'

export type Fill = {
  symbol: string
  id: string
  orderId: string
  time: number
  side: 'BUY' | 'SELL'
  positionSide: string
  price: number
  qty: number
  commission: number | null
  asset: string
  realized: number | null
}
export type Charge = { symbol: string; time: number; asset: string; income: number; id: string }

function ident(x: any) {
  if (typeof x === 'number' && !Number.isSafeInteger(x)) return ''
  const id = String(x ?? '')
  return /^\d+$/.test(id) ? id : ''
}

export function quoteAssetOf(symbol: string) {
  const base = symbol.split('_')[0]
  return ['USDT', 'USDC', 'FDUSD', 'BFUSD', 'BUSD', 'BNB', 'BTC', 'ETH'].find((q) => base.endsWith(q)) || 'USDT'
}

export function normalizeFill(r: Dict): Fill | undefined {
  const o = r.e === 'ORDER_TRADE_UPDATE' ? r.o : null
  if (r.e && (!o || o.x !== 'TRADE')) return
  const id = ident(o ? o.t : (r.id ?? r.tradeId)),
    orderId = ident(o ? o.i : r.orderId)
  const time = +(o ? (o.T ?? r.T) : r.time),
    qty = +(o ? o.l : r.qty),
    price = +(o ? o.L : r.price),
    side = o ? o.S : r.side,
    symbol = o ? o.s : r.symbol
  const c = o ? o.n : r.commission,
    net = o ? o.rp : r.realizedPnl
  if (
    !id ||
    !orderId ||
    !symbol ||
    !['BUY', 'SELL'].includes(side) ||
    !Number.isSafeInteger(time) ||
    time < Date.UTC(2017, 0) ||
    !Number.isFinite(qty * price) ||
    qty <= 0 ||
    price <= 0
  )
    return
  return {
    id,
    orderId,
    time,
    qty,
    price,
    symbol,
    side,
    positionSide: (o ? o.ps : r.positionSide) || 'BOTH',
    commission: c != null && Number.isFinite(+c) ? +c : null,
    asset: (o ? o.N : r.commissionAsset) || '',
    realized: net != null && Number.isFinite(+net) ? +net : null,
  }
}

export type Trade = {
  key: string
  start: number
  end?: number
  symbol: string
  quote: string
  side: Side
  qty: number
  gross: number
  fees: number
  extraFees: Record<string, number>
  funding: number
  net: number
  issues: string[]
  fills: Fill[]
}

export function reconstruct(
  fills: Fill[],
  fees: Charge[],
  anchor?: { time: number; positions: Dict[]; from: number },
) {
  const groups = new Map<string, Fill[]>()
  for (const f of fills) {
    const k = f.symbol + ':' + f.positionSide
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(f)
  }
  const trades: Trade[] = []
  for (const group of groups.values()) {
    group.sort((a, b) => a.time - b.time || a.id.length - b.id.length || a.id.localeCompare(b.id))
    const first = group[0]
    const quote = quoteAssetOf(first.symbol)
    const sign = (x: Fill) => (x.side === 'BUY' ? 1 : -1)
    let at = new D(0)
    const reliable = anchor && first.time >= anchor.from
    if (reliable) {
      const current = anchor.positions.find(
        (x) => x.symbol === first.symbol && x.positionSide === first.positionSide,
      )
      at = new D(current?.positionAmt ?? 0)
      for (const x of group) if (x.time <= anchor!.time) at = at.minus(new D(x.qty).times(sign(x)))
    }
    let pos: Trade | undefined
    function open(f: Fill, d: number): Trade {
      return {
        key: [f.symbol, f.positionSide, f.id, d].join(':'),
        start: f.time,
        symbol: f.symbol,
        quote,
        side: (d === 1 ? 'long' : 'short') as Side,
        qty: 0,
        gross: 0,
        fees: 0,
        extraFees: {} as Record<string, number>,
        funding: 0,
        net: 0,
        issues: [] as string[],
        fills: [] as Fill[],
      }
    }
    if (!at.isZero()) pos = open(first, at.gt(0) ? 1 : -1)
    for (const f of group) {
      const d = sign(f),
        size = new D(f.qty)
      // When no prior position is inferred from anchor but Binance explicitly reports realizedPnl on a reducing fill, treat it as closing an earlier position directly.
      if (at.isZero() && !pos && f.realized != null && f.realized !== 0) {
        const direct = open(f, -d)
        const fee = f.commission ?? 0
        if (fee !== 0) {
          if (!f.asset || f.asset === quote) direct.fees += fee
          else direct.extraFees[f.asset] = (direct.extraFees[f.asset] || 0) + fee
        }
        direct.gross += f.realized
        direct.end = f.time
        direct.fills.push({ ...f })
        trades.push(direct)
        continue
      }
      let remaining = size
      while (remaining.gt(0)) {
        const closing = at.mul(d).lt(0),
          take = closing ? D.min(remaining, at.abs()) : remaining
        if (!pos) pos = open(f, d)
        const share = take.div(size).toNumber()
        const fee = f.commission == null ? null : f.commission * share
        pos.fills.push({ ...f, qty: take.toNumber(), commission: fee, realized: closing ? f.realized : 0 })
        if (fee != null && fee !== 0) {
          if (!f.asset || f.asset === quote) pos.fees += fee
          else pos.extraFees[f.asset] = (pos.extraFees[f.asset] || 0) + fee
        }
        if (closing && f.realized != null) {
          pos.gross += f.realized
        }
        remaining = remaining.minus(take)
        at = at.plus(take.mul(d))
        pos.qty = at.abs().toNumber()
        if (at.isZero()) {
          pos.end = f.time
          trades.push(pos)
          pos = undefined
        }
      }
    }
    if (pos) trades.push(pos)
  }
  for (const f of fees) {
    const owners = trades.filter(
      (t) => t.symbol === f.symbol && t.start < f.time && (!t.end || t.end >= f.time),
    )
    if (owners.length >= 1 && Number.isFinite(f.income)) {
      const share = f.income / owners.length
      for (const owner of owners) {
        if (!f.asset || f.asset === owner.quote) owner.funding += share
      }
    }
  }
  for (const t of trades) {
    t.net = t.gross + t.funding - t.fees
  }
  return trades.sort((a, b) => (a.end ?? Infinity) - (b.end ?? Infinity))
}

function sumExtraFees(list: { extraFees?: Record<string, number> }[]) {
  const out: Record<string, number> = {}
  for (const t of list) {
    for (const [asset, amt] of Object.entries(t.extraFees ?? {})) {
      if (Number.isFinite(amt) && amt !== 0) out[asset] = (out[asset] || 0) + amt
    }
  }
  return out
}

export class Ledger {
  db: DatabaseSync
  constructor(home: string) {
    this.db = new DatabaseSync(join(home, 'research.sqlite'))
    this.db.exec(`PRAGMA busy_timeout=5000;PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,kind TEXT,name TEXT,ts INTEGER,config TEXT);
 CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,kind TEXT,ts INTEGER,ref TEXT,payload TEXT);
 CREATE INDEX IF NOT EXISTS reports_ref ON reports(ref,ts);
 CREATE INDEX IF NOT EXISTS reports_score_ref ON reports(ref COLLATE NOCASE,ts) WHERE kind='score';
 CREATE TABLE IF NOT EXISTS fills(account TEXT,sym TEXT,id TEXT,ts INTEGER,v TEXT,snap TEXT, PRIMARY KEY(account,sym,id));
 CREATE TABLE IF NOT EXISTS charges(account TEXT,id TEXT,v TEXT,PRIMARY KEY(account,id));
 CREATE TABLE IF NOT EXISTS snapshots(account TEXT,id TEXT,ts INTEGER,v TEXT,PRIMARY KEY(account,id));
 CREATE TABLE IF NOT EXISTS assigned(account TEXT,k TEXT,ts INTEGER,version TEXT,PRIMARY KEY(account,k));
 CREATE TABLE IF NOT EXISTS corrections(account TEXT,k TEXT,ts INTEGER,version TEXT);
 CREATE TABLE IF NOT EXISTS anchors(account TEXT PRIMARY KEY,v TEXT);`)
  }
  close() {
    this.db.close()
  }
  versions(ts = Date.now()) {
    return this.db
      .prepare('SELECT * FROM versions WHERE ts<=? ORDER BY ts DESC,rowid DESC')
      .all(ts)
      .map((x) => ({
        id: String(x.id),
        kind: String(x.kind),
        name: String(x.name),
        ts: Number(x.ts),
        config: JSON.parse(String(x.config)),
      }))
  }
  save(kind: string, name: string, config: Dict) {
    const id = randomUUID(),
      ts = Date.now()
    this.db.prepare('INSERT INTO versions VALUES(?,?,?,?,?)').run(id, kind, name, ts, JSON.stringify(config))
    return { id, ts, kind, name, config }
  }
  saveReport(id: string, kind: string, ref: string, result: Dict) {
    this.db
      .prepare('INSERT OR REPLACE INTO reports VALUES(?,?,?,?,?)')
      .run(id, kind, Date.now(), ref, JSON.stringify(result))
  }
  report(id?: string, ref?: string) {
    const r = id
      ? this.db.prepare('SELECT * FROM reports WHERE id=?').get(id)
      : this.db.prepare('SELECT * FROM reports WHERE ref=? ORDER BY ts DESC LIMIT 1').get(ref!)
    return r ? { ...JSON.parse(String(r.payload)), id: r.id, ts: r.ts, op: r.kind } : null
  }
  lastScore(refs: string[], interval: string, higher: string) {
    const query = this.db.prepare(
      `SELECT id FROM reports WHERE kind='score' AND ref COLLATE NOCASE IN (${refs.map(() => '?').join(',')})
       ORDER BY ts DESC, rowid DESC`,
    )
    for (const row of query.iterate(...refs)) {
      const result = this.report(String(row.id))
      if (result?.interval === interval && result.higher === higher) return result
    }
    return null
  }
  ingest(account: string, fills: Fill[], charges: Charge[], anchor?: Dict) {
    requireOK(account, '请连接账户')
    const put = this.db.prepare(
      'INSERT INTO fills VALUES(?,?,?,?,?,NULL) ON CONFLICT(account,sym,id) DO UPDATE SET v=excluded.v',
    )
    const fee = this.db.prepare('INSERT OR REPLACE INTO charges VALUES(?,?,?)')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const f of fills) put.run(account, f.symbol, f.id, f.time, JSON.stringify(f))
      for (const c of charges) fee.run(account, c.id, JSON.stringify(c))
      if (anchor)
        this.db.prepare('INSERT OR REPLACE INTO anchors VALUES(?,?)').run(account, JSON.stringify(anchor))
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  pending(account: string) {
    return this.db
      .prepare('SELECT v FROM fills WHERE account=? AND snap IS NULL ORDER BY ts DESC LIMIT 250')
      .all(account)
      .map((r) => JSON.parse(String(r.v)) as Fill)
  }
  attach(account: string, f: Fill, id: string, v?: Dict) {
    if (v)
      this.db
        .prepare('INSERT OR REPLACE INTO snapshots VALUES(?,?,?,?)')
        .run(account, id, Date.now(), JSON.stringify(v))
    this.db
      .prepare('UPDATE fills SET snap=? WHERE account=? AND sym=? AND id=?')
      .run(id, account, f.symbol, f.id)
  }
  snapshot(account: string, id: string) {
    const row = this.db.prepare('SELECT v FROM snapshots WHERE account=? AND id=?').get(account, id)
    return row ? JSON.parse(String(row.v)) : null
  }
  snapshotKey(f: Fill, cutoffs: unknown) {
    return createHash('sha256')
      .update(JSON.stringify([f.symbol, f.orderId, f.side, cutoffs]))
      .digest('hex')
  }
  assign(account: string, key: string, version: string) {
    requireOK(account && typeof key === 'string' && typeof version === 'string', '缺少交易或版本')
    requireOK(
      !version || this.versions().some((v) => v.kind === 'strategy' && v.id === version),
      '策略版本不存在',
    )
    const ts = Date.now()
    this.db.prepare('INSERT INTO corrections VALUES(?,?,?,?)').run(account, key, ts, version)
    this.db.prepare('INSERT OR REPLACE INTO assigned VALUES(?,?,?,?)').run(account, key, ts, version)
  }
  performance(account: string, args: Dict) {
    requireOK(account, '请连接当前 Agentic 账户')
    const rows = this.db.prepare('SELECT v,snap FROM fills WHERE account=? ORDER BY ts').all(account)
    const charges = this.db
      .prepare('SELECT v FROM charges WHERE account=?')
      .all(account)
      .map((r) => JSON.parse(String(r.v)))
    const snapById = new Map<string, string>()
    const fills: Fill[] = rows.map((r) => {
      const f = JSON.parse(String(r.v))
      if (r.snap) snapById.set(f.symbol + ':' + f.id, String(r.snap))
      return f
    })
    const assigned = new Map(
      this.db
        .prepare('SELECT * FROM assigned WHERE account=?')
        .all(account)
        .map((x) => [x.k, x.version]),
    )
    const anchor = JSON.parse(
      String(this.db.prepare('SELECT v FROM anchors WHERE account=?').get(account)?.v || 'null'),
    )
    const trades = reconstruct(fills, charges, anchor ?? undefined)
      .filter(
        (t) =>
          (!args.symbol || args.symbol === t.symbol) &&
          (!args.from || t.start >= args.from) &&
          (!args.to || t.start < args.to),
      )
      .map((t) => {
        const snaps = t.fills.map((x) => snapById.get(t.symbol + ':' + x.id) ?? null)
        return { ...t, snaps, version: assigned.get(t.key) || '' }
      })
    const closed = trades.filter((t) => t.end != null)
    const group = (list: typeof trades) => {
      const quotes = [...new Set(list.map((x) => x.quote))]
      return {
        ...stats(list),
        extraFees: sumExtraFees(list),
        ...(quotes.length > 1 ? { net: null, profitFactor: null, expectancy: null, payoff: null } : {}),
        byQuote: Object.fromEntries(
          quotes.map((q) => {
            const sub = list.filter((t) => t.quote === q)
            return [q, { ...stats(sub), extraFees: sumExtraFees(sub) }]
          }),
        ),
      }
    }
    const versions = this.versions().filter((v) => v.kind === 'strategy')
    const offset = Math.max(0, Number(args.offset) || 0)
    const forVersion = (list: typeof trades) =>
      args.version ? list.filter((x) => x.version === args.version) : list
    const visible = forVersion(trades)
    const closedVisible = forVersion(closed)
    const attributed = closedVisible.filter((t) => t.version)
    return {
      // Without version filter, summarize all closed trades directly by realizedPnl; also provide attributedSummary for attributed-only view.
      summary: group(args.version ? attributed : closedVisible),
      attributedSummary: group(attributed),
      coverage: anchor ? { from: anchor.from, to: anchor.time } : null,
      openCount: visible.length - closedVisible.length,
      unverified: visible.length - closedVisible.length,
      unassigned: closedVisible.length - attributed.length,
      versions: versions.map((v) => ({ ...v, summary: group(closed.filter((t) => t.version === v.id)) })),
      total: visible.length,
      offset,
      trades: visible
        .reverse()
        .slice(offset, offset + 30)
        .map((t) => ({ ...t, candidates: t.snaps[0] ? this.snapshot(account, t.snaps[0])?.candidates : [] })),
    }
  }
}
