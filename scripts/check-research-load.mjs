// Isolated worker lifecycle and host responsiveness test. No user data or network.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
const tmp = mkdtempSync(join(tmpdir(), 'research-load-'))
process.env.DSH_HOME = tmp
const { apply } = await import('../lib/index.js')
const tools = new Map()
let route, dispose
apply({
  on: (k, v) => (dispose = v),
  tools: { register: (v) => tools.set(v.name, v) },
  skills: { register() {} },
  connection: { fetch: { register: (v) => (route = v) } },
})
const call = async (op, args = {}) => {
  const r = await route.fetch(
    new Request('http://local' + route.path, {
      method: 'POST',
      headers: { host: 'localhost', 'x-dsh-crypto': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ op, args }),
    }),
  )
  const x = await r.json()
  if (x.error) throw Error(x.error)
  return x.value
}
const tool = async (k, args) =>
  JSON.parse((await tools.get(k).execute(args, { agent: { id: 'local-research' } })).text)
async function timing() {
  const times = []
  for (let i = 0; i < 45; i++) {
    const before = performance.now()
    const result = await call('status')
    assert.equal(result.connected, false)
    const failed = await tools.get('tool_execute').execute({ toolName: 'spot.newOrder', arguments: {} })
    assert.ok(failed.text.includes('未提供'))
    times.push(performance.now() - before)
    await delay(3)
  }
  return times.sort((a, b) => a - b)[42].toFixed(2)
}
try {
  const cfg = (await call('market_history')).cfg
  const { example } = await tool('strategy_library', {})
  const db = new DatabaseSync(join(cfg.dir, 'binance-market-v1.sqlite'))
  const width = 900000,
    to = Math.floor(Date.now() / width) * width,
    from = to - 15000 * width
  const symbol = 'BTCUSDT',
    market = 'spot',
    interval = '15m',
    higher = '15m'
  db.exec('BEGIN IMMEDIATE')
  const add = db.prepare('INSERT INTO series VALUES(?,?,?)')
  for (let i = 0; i < 15600; i++) {
    const t = to - (15600 - i) * width
    const close = 100 + i * 0.001 + Math.sin(i / 6)
    add.run(
      'spot:BTCUSDT:klines:15m',
      t,
      JSON.stringify({
        time: t / 1000,
        end: t + width - 1,
        open: close - 0.05,
        high: close + 0.15,
        low: close - 0.15,
        close,
        volume: 10,
        quote: 1000,
        buy: 550,
      }),
    )
  }
  db.exec('COMMIT')
  db.close()
  const baseline = await timing()
  const params = { market, symbol, interval, higher, to }
  const a = await tool('strategy_backtest', {
    ...params,
    from,
    config: {
      ...example,
      higher,
      targets: [],
      all: [{ key: 'ma' }],
      sequence: [],
      exit: [{ key: 'ma', opposite: true }],
    },
  })
  const b = await tool('market_score', { ...params, scope: 'single', model: 'trend' })
  const c = await tool('market_history', { ...params, action: 'sync', from })
  const d = await tool('market_smc', params)
  const state = (job, action = 'get') => tool('research_job', { id: job.id, action })
  assert.equal((await state(c, 'pause')).state, 'paused')
  assert.ok(['queued', 'running'].includes((await state(c, 'resume')).state))
  assert.equal((await state(d, 'cancel')).state, 'cancelled')
  const parallel = await timing()
  for (const job of [a, b, c]) {
    let x
    for (let n = 0; n < 120; n++) {
      x = await state(job)
      if (x.state === 'done' || x.state === 'failed') break
      await delay(80)
    }
    assert.equal(x.state, 'done', x.error)
    if (job === c) assert.equal(x.result.incomplete, 0)
    if (job === b) assert.equal(x.result.covered, 1)
  }
  const again = await tool('market_score', { ...params, scope: 'single', model: 'trend' })
  assert.equal((await state(again, 'cancel')).state, 'cancelled')
  assert.equal(
    (await tool('market_score', { ...params, scope: 'single', model: 'trend', action: 'last' })).id,
    b.id,
  )
  console.log(
    '15,000 bars · independent workers and queue pause/resume/cancel OK · status plus offline order refusal p95 (ms)',
    { baseline, parallel },
  )
} finally {
  await dispose()
  rmSync(tmp, { recursive: true, force: true })
}
