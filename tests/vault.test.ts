import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Store } from '../src/host/store'
import { LocalVault } from '../src/host/vault'
import { loginURL, desktopCommand } from '../src/host/native'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('本地凭据加密、重启解锁、并发保护及错口令不覆盖', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-vault-'))
  const db = join(tmp, 'assistant.sqlite')
  let store = new Store(db)
  t.after(() => {
    store.close()
    rmSync(tmp, { recursive: true, force: true })
  })
  const password = randomUUID(),
    oauth = { value: randomUUID() },
    announcement = { key: randomUUID() }
  const vault = new LocalVault(store)
  const raw = () => store.get<string>('credentials.v1', '')
  store.set('watch', ['um:BTCUSDT'])
  await assert.rejects(vault.save('oauth', oauth), /解锁/)
  await assert.rejects(vault.unlock('123', true), /6 位/)
  const job = vault.unlock(password, true)
  await assert.rejects(vault.unlock(password, true), /状态/)
  await job
  await vault.save('oauth', oauth)
  const first = raw()
  await vault.save('oauth', oauth)
  assert.notEqual(raw(), first)
  await vault.save('announcement', announcement)
  const saved = raw()
  vault.close()
  await assert.rejects(vault.get('oauth'), /解锁/)
  store.close()
  store = new Store(db)
  for (const value of [password, oauth.value, announcement.key]) assert.ok(!readFileSync(db).includes(value))
  const next = new LocalVault(store)
  assert.deepEqual(next.state(), { configured: true, unlocked: false })
  await assert.rejects(next.unlock(password, true), /状态/)
  await assert.rejects(next.unlock(randomUUID(), false), /口令错误/)
  assert.equal(raw(), saved)
  await next.unlock(password, false)
  assert.deepEqual(await next.get('oauth'), oauth)
  assert.deepEqual(await next.get('announcement'), announcement)
  const other = new LocalVault(store)
  await other.unlock(password, false)
  await next.erase('oauth')
  assert.equal(await next.get('oauth'), undefined)
  assert.deepEqual(await next.get('announcement'), announcement)
  await other.save('oauth', oauth)
  assert.deepEqual(await next.get('oauth'), oauth)
  assert.deepEqual(await next.get('announcement'), announcement)
  assert.deepEqual(store.get('watch', []), ['um:BTCUSDT'])
  next.close()
  other.close()
  const damaged = Buffer.from(raw(), 'base64')
  damaged[34] ^= 1
  store.db
    .prepare("UPDATE prefs SET v=? WHERE k='credentials.v1'")
    .run(JSON.stringify(damaged.toString('base64')))
  await assert.rejects(new LocalVault(store).unlock(password, false), /损坏/)
  assert.equal(raw(), damaged.toString('base64'))
})
test('Windows 与 macOS 桌面指令固定，登录链接仅允许官方 HTTPS 地址', () => {
  for (const op of ['open', 'copy', 'notify'] as const) {
    assert.match(desktopCommand(op, 'win32')[0], /powershell\.exe$/)
    assert.match(desktopCommand(op, 'darwin')[0], /\/usr\/bin\//)
  }
  const valid = 'https://accounts.binance.com/authorize?request=fixture'
  const mirror = 'https://accounts.binance.info/authorize?request=fixture'
  assert.equal(loginURL(valid), valid)
  assert.equal(loginURL(mirror), mirror)
  for (const url of [
    'http://accounts.binance.com/a?b',
    'https://user:pass@accounts.binance.com/a?b',
    'https://accounts.binance.com@invalid/a?b',
    valid + '#bad',
    valid + '\n',
  ])
    assert.throws(() => loginURL(url))
})

test('新口令六个字符可用，五个字符需补足，重新启动仍要解锁', async (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const a = new LocalVault(db)
  await assert.rejects(a.unlock('12345', true), /6 位/)
  await a.unlock('123456', true)
  a.close()
  const b = new LocalVault(db)
  assert.equal(b.state().unlocked, false)
  await b.unlock('123456', false)
  assert.ok(b.state().unlocked)
  b.close()
})
