import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import type { Store } from './store'

export interface Vault {
  get(k: string): Promise<any>
  save(k: string, v: unknown): Promise<void>
  erase(k: string): Promise<void>
}

const pref = 'credentials.v1'
const aad = Buffer.from('dsh-crypto-assistant/' + pref)
const changed = '本地凭据口令已变更，请重新解锁'
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (err, key) =>
      err ? reject(Error('无法生成本地密钥，请检查可用内存')) : resolve(key),
    )
  })

// salt | IV | authentication tag | encrypted JSON. Only ciphertext enters SQLite.
function seal(key: Buffer, salt: Buffer, data: Record<string, unknown>) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(aad)
  const buf = Buffer.from(JSON.stringify(data))
  try {
    const encrypted = Buffer.concat([cipher.update(buf), cipher.final()])
    return Buffer.concat([salt, iv, cipher.getAuthTag(), encrypted]).toString('base64')
  } finally {
    buf.fill(0)
  }
}

function unseal(key: Buffer, raw: Buffer) {
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(16, 28))
    decipher.setAAD(aad)
    decipher.setAuthTag(raw.subarray(28, 44))
    const buf = decipher.update(raw.subarray(44))
    try {
      decipher.final()
      return JSON.parse(buf.toString())
    } finally {
      buf.fill(0)
    }
  } catch {
    throw Error('解锁口令错误或本地凭据已损坏，原数据未修改')
  }
}

export class LocalVault implements Vault {
  private session?: { key: Buffer; salt: Buffer; encoded: string }
  private working = false
  private closed = false
  constructor(private store: Store) {}
  private read() {
    const row = this.store.db.prepare('SELECT v FROM prefs WHERE k=?').get(pref)
    if (!row) return
    try {
      const encoded: unknown = JSON.parse(String(row.v))
      if (typeof encoded === 'string') return encoded
    } catch {}
    throw Error('本地凭据格式损坏，原数据未修改')
  }
  private syncSession() {
    if (!this.session || this.closed) throw Error('请在设置中先解锁本地凭据')
    const latest = this.read()
    if (!latest) throw Error(changed)
    if (latest !== this.session.encoded) {
      const raw = Buffer.from(latest, 'base64')
      if (raw.length < 46 || raw.toString('base64') !== latest || !raw.subarray(0, 16).equals(this.session.salt))
        throw Error(changed)
      unseal(this.session.key, raw)
      this.session.encoded = latest
    }
    return this.session
  }
  state() {
    return {
      configured: !!this.store.db.prepare('SELECT 1 FROM prefs WHERE k=?').get(pref),
      unlocked: !!this.session,
    }
  }
  async unlock(password: string, create: boolean) {
    if (this.closed || this.working || this.session) throw Error('解锁状态已改变，请刷新')
    const old = this.read()
    if (create !== (old === undefined)) throw Error('本地凭据状态已改变，请刷新')
    if (
      typeof password !== 'string' ||
      !password.trim() ||
      password.length > 512 ||
      (create && [...password.trim()].length < 6)
    )
      throw Error('请设置至少 6 位的解锁口令')
    const raw = old === undefined ? undefined : Buffer.from(old, 'base64')
    if (raw && (raw.length < 46 || raw.toString('base64') !== old))
      throw Error('本地凭据格式损坏，原数据未修改')
    const salt = raw?.subarray(0, 16) ?? randomBytes(16)
    this.working = true
    let key: Buffer | undefined
    try {
      key = await derive(password, salt)
      if (this.closed) throw Error('插件已退出')
      if (raw) unseal(key, raw)
      const encoded = old ?? seal(key, salt, {})
      if (create) {
        const res = this.store.db
          .prepare('INSERT OR IGNORE INTO prefs(k,v) VALUES (?,?)')
          .run(pref, JSON.stringify(encoded))
        if (!res.changes) throw Error('本地凭据状态已改变，请刷新')
      } else {
        const current = this.read()
        if (!current) throw Error(changed)
        if (current !== old) {
          const latestRaw = Buffer.from(current, 'base64')
          if (latestRaw.length < 46 || !latestRaw.subarray(0, 16).equals(salt)) throw Error(changed)
          unseal(key, latestRaw)
          this.session = { key, salt, encoded: current }
          key = undefined
          return
        }
      }
      this.session = { key, salt, encoded }
      key = undefined
    } finally {
      key?.fill(0)
      this.working = false
    }
  }
  private data() {
    const { key, encoded } = this.syncSession()
    return unseal(key, Buffer.from(encoded, 'base64'))
  }
  async get(k: string) {
    const data = this.data()
    return Object.hasOwn(data, k) ? data[k] : undefined
  }
  async save(k: string, v: unknown) {
    if (!['oauth', 'announcement'].includes(k)) throw Error('凭据类型无效')
    for (let attempt = 0; attempt < 3; attempt++) {
      const session = this.syncSession()
      const data = unseal(session.key, Buffer.from(session.encoded, 'base64'))
      if (v === undefined) delete data[k]
      else data[k] = v
      const encoded = seal(session.key, session.salt, data)
      const res = this.store.db
        .prepare('UPDATE prefs SET v=? WHERE k=? AND v=?')
        .run(JSON.stringify(encoded), pref, JSON.stringify(session.encoded))
      if (res.changes) {
        session.encoded = encoded
        return
      }
    }
    throw Error('本地凭据并发更新频繁，请重试')
  }
  async erase(k: string) {
    await this.save(k, undefined)
  }
  close() {
    this.closed = true
    this.session?.key.fill(0)
    this.session = undefined
  }
}
