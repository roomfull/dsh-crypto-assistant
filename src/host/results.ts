import { randomUUID } from 'node:crypto'
import type { Dict } from '../shared/model'
import { Store } from './store'

export function resultLimit(value: unknown): number {
  if (value === 0) return 0
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 256)
    throw Error('分页需至少 256 个字符以容纳续页信息，选择不限制可完整返回')
  return value
}

// A page contains a slice of one array, or one complete object property.
// Huge individual values use escaped, reversible fragments with a common path.
function paginate(value: any, text: string, id: string, limit: number, card?: string) {
  const pages: string[] = []
  const header = { nextPage: id + '.0000000000', ...(card ? { pendingCard: card } : {}) }
  const fits = (payload: Dict) => JSON.stringify({ ...header, ...payload }).length <= limit
  const emit = (payload: Dict) => {
    pages.push(JSON.stringify({ ...header, nextPage: id + '.' + (pages.length + 1), ...payload }))
  }
  const canFragment = (path: (string | number)[]) =>
    limit - JSON.stringify({ ...header, path, jsonPart: '', lastPart: false }).length >= 12
  const fragments = (json: string, path: (string | number)[]) => {
    const targetPath = canFragment(path) ? path : []
    const size = Math.max(
      6,
      limit - JSON.stringify({ ...header, path: targetPath, jsonPart: '', lastPart: false }).length,
    )
    let part = '',
      length = 0
    for (const ch of json) {
      const width = JSON.stringify(ch).length - 2
      if (part && length + width > size) {
        emit({ path: targetPath, jsonPart: part, lastPart: false })
        part = ''
        length = 0
      }
      part += ch
      length += width
    }
    emit({ path: targetPath, jsonPart: part, lastPart: true })
  }
  const add = (v: any, path: string[]) => {
    if (fits({ path, value: v })) return emit({ path, value: v })
    if (!Array.isArray(v) || !canFragment([...path, v.length])) return fragments(JSON.stringify(v), path)
    const empty = JSON.stringify({ ...header, path, offset: v.length, items: [] }).length
    let items: any[] = [],
      size = empty
    const flush = (end: number) => {
      if (items.length) emit({ path, offset: end - items.length, items })
      items = []
      size = empty
    }
    for (let i = 0; i < v.length; i++) {
      const row = JSON.stringify(v[i] ?? null)
      if (size + row.length + 1 > limit) flush(i)
      if (empty + row.length > limit) fragments(row, [...path, i])
      else {
        size += row.length + (items.length ? 1 : 0)
        items.push(v[i])
      }
    }
    flush(v.length)
  }
  // Use the serialized representation so omitted undefined properties stay omitted.
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(JSON.parse(text))
    if (entries.some(([key]) => !canFragment([key, Number.MAX_SAFE_INTEGER]))) fragments(text, [])
    else for (const [key, v] of entries) add(v, [key])
  } else add(value, [])
  const last = JSON.parse(pages.at(-1)!)
  pages[pages.length - 1] = JSON.stringify({ ...last, nextPage: null })
  return pages
}

export class ResultPages {
  private total = 0
  constructor(private store: Store = new Store(':memory:')) {
    store.db.exec(
      'CREATE TABLE IF NOT EXISTS result_pages(id TEXT, page INTEGER, grant TEXT, body TEXT, bytes INTEGER, PRIMARY KEY(id,page)) WITHOUT ROWID',
    )
    this.total = Number(store.db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM result_pages').get()?.n)
  }
  bytes() {
    return this.total
  }
  format(value: any, limit: number, _session: string | undefined, account: string, card?: string) {
    const text = JSON.stringify(value ?? null)
    if (!resultLimit(limit) || text.length <= limit) return text
    const id = randomUUID()
    const pages = paginate(value, text, id, limit, card)
    const db = this.store.db
    const insert = db.prepare('INSERT INTO result_pages VALUES(?,?,?,?,?)')
    db.exec('BEGIN')
    try {
      let added = 0
      pages.forEach((body, i) => {
        const bytes = Buffer.byteLength(body)
        insert.run(id, i, account, body, bytes)
        added += bytes
      })
      db.exec('COMMIT')
      this.total += added
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    return pages[0]
  }
  read(cursor: string, _session: string | undefined, account: string) {
    const match = /^([a-f0-9-]{36})\.(\d+)$/.exec(cursor)
    const row =
      match &&
      this.store.db
        .prepare('SELECT grant,body FROM result_pages WHERE id=? AND page=?')
        .get(match[1], Number(match[2]))
    const owner = row ? String(row.grant ?? '') : ''
    if (!row || (owner !== '' && owner !== account && !this.store.sameOwner(owner, account)))
      throw Error('续页已失效或不属于当前账户，请重新查询。不要重发写操作')
    return String(row.body)
  }
  clear() {
    this.store.db.exec('DELETE FROM result_pages')
    this.total = 0
  }
}
