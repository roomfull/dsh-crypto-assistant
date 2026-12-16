// Offline browser test. Uses the same optional Playwright setup as check-ui.cjs.
const { chromium } = require('playwright')
const { buildSync } = require('esbuild')
const assert = require('node:assert/strict')
const path = require('node:path')

const bundle = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import {Panel} from './src/client/index'
      createRoot(document.querySelector('#root')).render(<Panel initial="page=提醒&market=um" />)
    `,
  },
  write: false,
  bundle: true,
  loader: { '.css': 'text' },
  define: { 'process.env.NODE_ENV': '"production"' },
}).outputFiles[0].text

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true })
  try {
    const page = await browser.newPage({
      viewport: { width: 360, height: 870 },
      colorScheme: 'light',
      offline: true,
    })
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => errors.push('network ' + r.url()))
    await page.setContent('<style>html,body,#root{height:100%;margin:0}</style><div id="root"></div>')
    await page.evaluate((version) => {
      const now = Date.now()
      const base = {
        status: 'active',
        symbol: 'BTCUSDT',
        kind: 'dsl',
        interval: '5m',
        triggerCount: 3,
        onBarClose: true,
        id: 'hk_example_01',
        priority: 'SIGNAL',
        cooldownSec: 60,
        sessionId: 'session-demo-1234567890',
        spec: { left: 'close', op: 'gt', right: 0 },
        lastTriggeredAt: now - 90000,
        createdAt: now - 1000000,
        prompt: '复查 BTC 和 ETH 的量价与结构变化。优先检查在途订单，按需调整下一次观察时间。',
        lastEvalDetail: '44,781.2 > 0 → true',
        once: false,
        expiresAt: null,
      }
      const zone = {
        ...base,
        id: 'hk_example_02',
        symbol: 'ETHUSDT',
        kind: 'price',
        interval: '1m',
        once: true,
        onBarClose: false,
        spec: { rule: 'leave_zone', min: 1394.2, max: 1402.73 },
        triggerCount: 0,
        lastTriggeredAt: 0,
        expiresAt: now + 480000,
        prompt: '观察价格离开区间后能否延续。',
        lastEvalDetail: '1,396.50 位于区间内',
      }
      window.hooks = [
        base,
        zone,
        ...['triggered', 'expired', 'triggered'].map((status, i) => ({ ...base, status, id: 'old-' + i })),
      ]
      window.calls = []
      window.fetch = async (_, options) => {
        const { op, args } = JSON.parse(options.body)
        if (op === 'status') {
          if (window.fail) throw Error('模拟连接失败')
          return Response.json({
            value: {
              version,
              connected: true,
              quant: { mode: 'paper' },
              quantSummary: {
                hooks: window.hooks,
                hookHistoryCount:
                  window.total ?? window.hooks.filter((h) => ['triggered', 'expired'].includes(h.status)).length,
              },
            },
          })
        }
        if (op === 'hook_manage') {
          window.calls.push(args)
          const h = window.hooks.find((h) => h.id === args.id)
          h.status = { pause: 'paused', resume: 'active', remove: 'removed' }[args.action]
          window.hooks = window.hooks.filter((h) => h.status !== 'removed')
        }
        return Response.json({ value: {} })
      }
    }, require('../package.json').version)
    await page.addScriptTag({ content: bundle })
    const list = page.locator('.hookList')
    const active = list.locator(':scope > article')
    const groups = list.locator('details')
    const paused = groups.first(),
      history = groups.last()
    const refresh = async () => page.getByRole('button', { name: '刷新', exact: true }).click()
    const overflow = async () =>
      assert.equal(
        await list.evaluate((el) =>
          [el, ...el.querySelectorAll('*')].some((n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 1),
        ),
        false,
      )
    const preview = async (name) => {
      if (process.env.HOOK_PREVIEW_DIR)
        await page.screenshot({ path: path.join(process.env.HOOK_PREVIEW_DIR, 'hooks-' + name + '.png') })
    }
    await list.getByText('2 个运行中').waitFor()
    assert.equal(await active.count(), 2)
    assert.equal(await list.locator('.hookCard:visible').count(), 2)
    assert.equal(await list.locator('details[open]').count(), 0)
    await overflow()
    await preview('light')
    await page.getByRole('button', { name: '切换明暗主题' }).click()
    await page.setViewportSize({ width: 420, height: 870 })
    await overflow()
    await preview('dark')
    await page.setViewportSize({ width: 360, height: 870 })
    await active.first().getByText('详细信息').click()
    await history.locator('summary').click()
    await page.evaluate(() => {
      window.hooks[0].triggerCount = 4
    })
    await active.first().getByText('已触发 4 次').waitFor() // Actual 4s refresh
    await active.first().getByText('hk_example_01').waitFor()
    assert.equal(await history.locator('article:visible').count(), 3)
    await overflow()
    await history.locator('summary').click()
    await active.first().getByText('详细信息').click()
    await active.first().getByText('暂停').click()
    await list.getByText('1 个运行中').waitFor()
    await paused.locator('summary').click()
    await paused.getByText('恢复').waitFor()
    await preview('paused')
    await paused.getByText('恢复').click()
    await list.getByText('2 个运行中').waitFor()
    await page.evaluate(() => {
      window.fail = true
    })
    await refresh()
    await list.getByRole('alert').waitFor()
    assert.equal(await active.count(), 2)
    assert.equal(await active.first().getByText('暂停').isDisabled(), true)
    await page.evaluate(() => {
      window.fail = false
      window.hooks[1].status = 'triggered'
    })
    await refresh()
    await list.getByText('1 个运行中').waitFor()
    await history.locator('summary').click()
    await history.getByText('ETHUSDT').waitFor()
    await history.getByText('移除').first().click()
    await history.locator('summary span').getByText('3', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.calls), [
      { action: 'pause', id: 'hk_example_01' },
      { action: 'resume', id: 'hk_example_01' },
      { action: 'remove', id: 'hk_example_02' },
    ])
    await page.evaluate(() => {
      const h = window.hooks[0]
      h.status = 'expired'
      h.spec = { all: [{ key: 'macd' }, { key: 'trend' }] }
      h.prompt = 'x'.repeat(1200)
      window.hooks = Array.from({ length: 30 }, (_, i) => ({ ...h, id: 'history-' + i }))
      window.total = 73
    })
    await refresh()
    await list.getByText('暂无运行中的监控').waitFor()
    await list.getByText('显示最近 30 条，共 73 条').waitFor()
    await history.getByText('自定义组合条件').first().waitFor()
    await history.getByText('详细信息').first().click()
    await overflow()
    assert.deepEqual(errors, [])
    console.log('Hook panel: offline refresh, actions, transitions, overflow and both themes passed')
  } finally {
    await browser.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
