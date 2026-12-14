// Exercise the built worker and owner-only panel together in an isolated DSH profile.
const fs = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { buildSync } = require('esbuild')
const { DatabaseSync } = require('node:sqlite')
const root = fs.mkdtempSync(join(tmpdir(), 'research-ui-'))
process.env.DSH_HOME = root
const code = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `import React from 'react'
import {createRoot} from 'react-dom/client'
import {Panel} from './src/client/index'
const view=createRoot(document.getElementById('root'))
window.openTab=query=>view.render(<Panel initial={query}/>)
window.openTab('page=策略研究&tab=score&market=spot&symbol=BTCUSDT')
`,
  },
  bundle: true,
  write: false,
  loader: { '.css': 'text' },
  define: { 'process.env.NODE_ENV': '"production"' },
}).outputFiles[0].text
async function run() {
  let route, dispose
  const tools = new Map()
  const plugin = await import('../lib/index.js')
  plugin.apply({
    on: (e, fn) => (dispose = fn),
    tools: { register: (t) => tools.set(t.name, t) },
    skills: { register() {} },
    connection: { fetch: { register: (r) => (route = r) } },
  })
  const call = async (op, args = {}) => {
    const r = await route.fetch(
      new Request('http://local' + route.path, {
        method: 'POST',
        headers: { host: 'localhost', 'content-type': 'application/json', 'x-dsh-crypto': '1' },
        body: JSON.stringify({ op, args }),
      }),
    )
    const d = await r.json()
    if (d.error) throw Error(d.error)
    return d.value
  }
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN })
  try {
    const info = await call('market_history')
    const file = join(info.cfg.dir, 'binance-market-v1.sqlite')
    const db = new DatabaseSync(file)
    const add = db.prepare('INSERT INTO series VALUES (?,?,?)')
    db.exec('BEGIN')
    for (const [i, w] of [
      ['15m', 900000],
      ['4h', 14400000],
    ]) {
      const end = Math.floor(Date.now() / w) * w
      for (let j = i === '15m' ? 9200 : 920; j > 0; j--) {
        const t = end - j * w,
          close = 50 + 2 * Math.sin(j / 6) + Math.cos(j / 21)
        add.run(
          'spot:BTCUSDT:klines:' + i,
          t,
          JSON.stringify({
            time: t / 1000,
            end: t + w - 1,
            open: close - 0.05,
            high: close + 0.25,
            low: close - 0.3,
            close,
            volume: 5,
            quote: 200,
            buy: 135,
          }),
        )
      }
    }
    db.exec('COMMIT')
    db.close()
    const page = await browser.newPage({
      viewport: { width: 360, height: 940 },
      colorScheme: 'dark',
      offline: true,
    })
    page.setDefaultTimeout(8000)
    const errors = [],
      called = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('request', (r) => errors.push('unexpected ' + r.url()))
    await page.exposeFunction('rpc', async (v) => {
      called.push([v.op, v.args.action])
      try {
        return { value: await call(v.op, v.args) }
      } catch (e) {
        return { error: e.message }
      }
    })
    await page.setContent('<style>body{padding:0;margin:0}#root{height:100vh}</style><div id="root"></div>')
    await page.evaluate(() => {
      window.fetch = async (_, init) => {
        const x = await window.rpc(JSON.parse(init.body))
        return new Response(JSON.stringify(x), {
          status: x.error ? 400 : 200,
          headers: { 'content-type': 'application/json' },
        })
      }
    })
    await page.addScriptTag({ content: code })
    const click = async (name) => page.getByRole('button', { name, exact: true }).first().click()
    const seen = async (s) => page.getByText(s, { exact: false }).first().waitFor()
    const width = async () => {
      assert.equal(await page.locator('.bna').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), true)
    }
    try {
      await seen('当前组合还没有评分记录')
      assert.ok(!called.some(([op, a]) => op === 'market_score' && a !== 'last'))
      await click('重新计算')
      await seen('1 / 1 完整')
      await seen('内置模型对比')
      await width()
      if (process.env.RESEARCH_SHOTS)
        await page.screenshot({ path: join(process.env.RESEARCH_SHOTS, 'score.png') })
      await click('结构分析')
      await click('分析结构')
      await seen('结构事件')
      await page.locator('.chart canvas').first().waitFor()
      await width()
      if (process.env.RESEARCH_SHOTS)
        await page.screenshot({ path: join(process.env.RESEARCH_SHOTS, 'smc.png') })
      await click('策略库')
      await click('校验规则')
      await seen('配置校验通过')
      await click('保存新版本')
      await seen('已保存 ·')
      await click('评分模型')
      await click('保存新版本')
      await seen('已保存 ·')
      await click('历史回测')
      await click('30天')
      await click('运行回测')
      await seen('权益曲线')
      await width()
      if (process.env.RESEARCH_SHOTS)
        await page.screenshot({ path: join(process.env.RESEARCH_SHOTS, 'report.png') })
      await click('历史数据')
      await click('预估下载')
      await seen('开始同步并加入每日增量')
      await width()
      await click('实盘复盘')
      await seen('连接 Agentic 后可复盘')
      await click('评分排行')
      await seen('1 / 1 完整')
      const result = JSON.parse(
        (
          await tools.get('market_score').execute({
            market: 'spot',
            symbol: 'BTCUSDT',
            scope: 'single',
            interval: '15m',
            higher: '4h',
            action: 'last',
          })
        ).text,
      )
      assert.equal(result.covered, 1)
      assert.equal((await call('strategy_library')).versions.length, 2)
      assert.equal((await call('strategy_library')).reports.length, 1)
      const [{ id }] = (await call('strategy_library')).reports
      const reopen = async () => {
        const list = page.locator('.rs-panel > details')
        if (!(await list.evaluate((e) => e.open))) await list.locator('summary').click()
        await list.locator('.rs-box').filter({ hasText: '回测 · 完成' }).getByText('查看任务').click()
        await seen('权益曲线')
      }
      await reopen()
      await click('评分排行')
      await seen('1 / 1 完整')
      await reopen()
      // A stale address from a previous installation may still point a backtest at Scores.
      await page.evaluate(
        (id) => window.openTab('page=策略研究&tab=score&market=spot&symbol=BTCUSDT&jobId=' + id),
        id,
      )
      await seen('该任务没有评分数据')
      await click('打开回测报告')
      await seen('权益曲线')
      // These copies exist only in SQLite, just as after a plugin restart.
      const saved = new DatabaseSync(join(info.cfg.dir, '..', 'research.sqlite'))
      saved.exec(`INSERT INTO reports SELECT 'saved-' || kind, kind, ts, ref, payload
                  FROM reports WHERE kind IN ('smc','backtest')`)
      saved.close()
      for (const [name, id, title] of [
        ['strategy_performance', 'saved-backtest', '权益曲线'],
        ['research_job', 'saved-smc', '结构事件'],
        ['research_job', 'saved-backtest', '权益曲线'],
      ]) {
        await click('评分排行')
        await seen('1 / 1 完整')
        const { address } = await tools.get(name).execute({ id })
        await page.evaluate((address) => window.openTab(address), address)
        await seen(title)
      }
      assert.deepEqual(errors, [])
      console.log(
        'Research UI OK · independent workers, manual scoring, SMC, archive preview, rules, simulation, account gating',
      )
    } catch (e) {
      console.error(errors, await page.locator('body').innerText(), called.slice(-12))
      throw e
    }
  } finally {
    await browser.close()
    await dispose()
    fs.rmSync(root, { recursive: true, force: true })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
