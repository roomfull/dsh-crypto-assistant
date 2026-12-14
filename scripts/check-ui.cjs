// Optional browser integration test. Only local fixtures are permitted.
const { chromium } = require('playwright')
const { buildSync } = require('esbuild')
const assert = require('node:assert/strict')
const tools = [
  ...require('../tests/native-tools.json'),
  require('../tests/catalog-2.1.json').find((t) => t.name === 'spot.sorOrderTest'),
]
const policy = require('../src/host/reviewed.json')
const code = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
 import React from 'react'
 import {createRoot} from 'react-dom/client'
 import {Panel,apply} from './src/client/index'
 const slots={}
 apply({
   effect:fn=>fn(),
   sidebarRightTabs:{register(){}},
   sidebarRight:{openResourceIn:(_,__,{params})=>root.render(<Panel initial={params.query}/>)},
   slots:{register:({name,inject},comp)=>{
     slots[name]=comp
     if(inject) window.navigate=inject('demo').open
   },inject:(_,fn)=>fn()}
 })
 const Turn=slots['conversation.chat.turnTail']
 const root=createRoot(document.querySelector('#root'))
 window.panel=()=>root.render(<Panel initial="page=交易&market=spot&symbol=BTCUSDC"/>)
 window.account=()=>root.render(<Panel initial="page=账户&market=um&symbol=BTCUSDT"/>)
 window.chat=()=>root.render(<Turn turn={1} useChat={f=>f({locations:{getTurn:()=>['one','two']},nodes:new Map(['one','two'].map(k=>[k,{data:{root:{meta:{binanceAddress:'id='+k}}}}]))})} open={()=>{}}/>)
 window.panel()
`,
  },
  bundle: true,
  write: false,
  loader: { '.css': 'text' },
  define: { 'process.env.NODE_ENV': '"production"' },
}).outputFiles[0].text
async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true })
  try {
    const page = await browser.newPage({
      viewport: { width: 360, height: 980 },
      colorScheme: 'dark',
      offline: true,
    })
    page.setDefaultTimeout(4500)
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('request', (r) => {
      throw Error('Unexpected network ' + new URL(r.url()).origin)
    })
    const account = '演示账户'
    const template = {
      name: 'spot.newOrder',
      account,
      policy: 'order',
      status: '待本人确认',
      args: {
        symbol: 'BTCUSDC',
        side: 'BUY',
        type: 'LIMIT',
        price: 26050,
        quantity: 0.00025,
        timeInForce: 'GTC',
      },
    }
    const drafts = { one: { ...template, id: 'one' }, two: { ...template, id: 'two' } }
    const writes = [],
      sized = [],
      testWrites = []
    let connected = true,
      missing = false,
      unlocked = false,
      configured = false
    const changes = []
    let cmLeverage = 10
    let pageBytes = 512
    const marginChanges = []
    let numLimits = 0

    let releaseMode,
      releaseHistory,
      historyCount = 0,
      resultLimit = 0
    const modeGate = new Promise((r) => (releaseMode = r)),
      historyGate = new Promise((r) => (releaseHistory = r))
    drafts.edit = {
      ...template,
      id: 'edit',
      name: 'futures_usds.newOrder',
      args: { ...template.args, symbol: 'BTCUSDT', positionSide: 'LONG' },
    }
    const rawError = 'uid=424242 email=demo@example.test\n' + 'x'.repeat(1500) + '\n原始报错结尾'
    await page.exposeFunction('mock', async ({ op, args }) => {
      switch (op) {
        case 'clearPages':
          pageBytes = 0
          return true
        case 'adjustMargin':
          marginChanges.push(args)
          return { status: '修改失败（未确认）' }
        case 'auditIssues':
          return [
            {
              name: 'margin.getAllCrossMarginPairs',
              status: '异常',
              attempts: [
                {
                  status: '异常',
                  rawError,
                  rpcCode: '-32603',
                  businessCode: '-1130',
                  httpStatus: '400',
                  ms: 42,
                },
              ],
            },
          ]
        case 'status':
          return {
            pageBytes,
            uid: '9527',
            resultLimit,
            version: require('../package.json').version,
            vault: { configured: configured || connected, unlocked: unlocked || connected },
            watch: ['spot:BTCUSDC', 'um:BTCUSDT'],
            connected,
            extra: true,
            account: connected ? account : '',
            revision: 1,
            count: tools.length,
          }
        case 'schema':
          return {
            name: args.name,
            ...tools.find((t) => t.name === args.name),
            version: 'fixture',
            policy: policy[args.name].policy,
          }
        case 'catalog':
          return tools.map((t) => ({ name: t.name, policy: policy[t.name].policy }))
        case 'account_overview':
          return {
            account,
            ts: Date.now(),
            balances: [],
            positions: [
              {
                symbol: 'BTCUSDT',
                positionSide: 'BOTH',
                positionAmt: '0.02',
                entryPrice: '45000',
                markPrice: '48000',
                leverage: 2,
              },
            ],
          }
        case 'market_news':
          return {
            rows: ['USDT', 'Other news'].map((title, id) => ({ title, source: '币安', ts: Date.now(), id })),
          }
        case 'chart': {
          if (args.end) {
            historyCount++
            await historyGate
          }
          const start = args.end ? 1 : 100
          const bars = Array.from({ length: 100 }, (_, i) => {
            const time = 1700000000 + 900 * (i + start)
            return {
              time,
              end: time * 1000 + 899999,
              open: 7e-7,
              high: 7.4e-7,
              low: 6.9e-7,
              close: 7.2e-7,
              volume: 10,
            }
          })
          return { bars: args.end ? [...bars.reverse(), bars[0]] : bars }
        }
        case 'resultLimit':
          return (resultLimit = args.value)
        case 'tape': {
          if (args.symbol === 'ABCUSDT')
            return {
              symbol: args.symbol,
              ts: Date.now(),
              asks: [['0.00000072', '10']],
              bids: [['0.00000070', '10']],
              last: '0.00000071',
            }
          const top = 50000,
            levels = (dir) =>
              Array.from({ length: 8 }, (_, i) => [
                (top + dir * (i + (dir > 0 ? 0 : 1)) * 0.1).toFixed(1),
                String([0.845, 0.173, 1.238, 0.472, 0.21, 0.019, 0.492, 1.038][dir === 1 ? 7 - i : i]),
              ])
          return {
            symbol: args.symbol,
            ts: Date.now(),
            asks: levels(1),
            bids: levels(-1),
            mark: args.market === 'spot' ? undefined : 49999.8,
            last: 50000,
            change: 3.1,
            rate: -0.000031,
            next: Date.now() + 7 * 3600 * 1000,
          }
        }
        case 'pairs':
          return ['BTCUSDC', 'ETHUSDC', 'ETHUSDT'].map((symbol, i) => ({
            symbol,
            base: symbol.slice(0, 3),
            quote: symbol.slice(3),
            price: i ? 1682 : 50000,
            change: 3.1,
          }))
        case 'choose':
          return true
        case 'account_orders':
          if (args.kind === 'history' && args.market === 'cm')
            return {
              account,
              ts: Date.now(),
              history: [
                {
                  symbol: args.symbol,
                  type: 'MARKET',
                  status: 'FILLED',
                  price: '0',
                  avgPrice: '400',
                  executedQty: '1',
                },
                {
                  symbol: args.symbol,
                  type: 'STOP_MARKET',
                  status: 'NEW',
                  price: '0',
                  stopPrice: '250',
                  origQty: '2',
                },
              ],
              errors: {},
            }
          return { account, ts: Date.now(), [args.kind]: [], errors: {} }
        case 'unlockVault':
          assert.equal(args.create, !configured)
          assert.ok(args.password)
          configured = unlocked = true
          return true
        case 'limits':
          numLimits++
          return { max: 75 }
        case 'publicRules':
          if (args.venue !== 'spot') {
            const cm = args.venue === 'futures_coin'
            return {
              preview: true,
              account: '',
              ts: Date.now(),
              venue: args.venue,
              symbol: args.symbol,
              base: 'BTC',
              unit: cm ? '张' : 'BTC',
              quote: cm ? 'USD' : 'USDT',
              marginAsset: cm ? 'BTC' : 'USDT',
              step: cm ? '1' : '0.001',
              minQty: cm ? '1' : '0.001',
              contractSize: cm ? 100 : undefined,
            }
          }
          return {
            account: '',
            ts: Date.now(),
            venue: 'spot',
            symbol: args.symbol,
            base: 'BTC',
            unit: 'BTC',
            quote: 'USDC',
            step: '0.00001',
            minQty: '0.00001',
            minNotional: 5,
          }
        case 'snapshot':
          if (args.symbol === 'BTCUSDT' && drafts.edit.waiting) {
            await modeGate
            return {
              ...args,
              ts: Date.now(),
              account,
              hedge: true,
              closable: { LONG: 2, SHORT: 2 },
              maxOpen: {},
              unit: 'BTC',
              base: 'BTC',
              quote: 'USDT',
              tick: 1e-8,
              step: 1,
            }
          }
          if (args.venue === 'futures_coin')
            return {
              ts: Date.now(),
              account,
              venue: args.venue,
              symbol: args.symbol,
              base: 'BTC',
              quote: 'USD',
              hedge: false,
              tick: '0.1',
              unit: '张',
              step: '1',
              minQty: '1',
              marginAsset: 'BTC',
              contractSize: 100,
              freeMargin: '.02',
              held: {},
              leverage: cmLeverage,
              marginType: 'ISOLATED',
            }

          if (args.venue === 'futures_usds')
            return {
              ts: Date.now(),
              account,
              venue: args.venue,
              symbol: args.symbol,
              hedge: false,
              base: 'BTC',
              quote: 'USDT',
              marginAsset: 'USDT',
              marginType: 'CROSSED',
              held: {},
              leverage: missing ? undefined : 5,
              multi: true,
              freeMargin: '10',
              minQty: '0.001',
              tick: '0.1',
              unit: 'BTC',
              step: '0.001',
              closable: { LONG: '0.02', SHORT: '0' },
              maxOpen: {},
              bid: 48000,
              ask: 48001,
            }
          return {
            account,
            ts: Date.now(),
            venue: 'spot',
            symbol: args.symbol,
            base: 'BTC',
            unit: 'BTC',
            quoteStep: '0.00000001',
            minQty: '0.00001',
            minNotional: '5',
            quote: 'USDC',
            bid: 48000,
            ask: 48001,
            step: '0.00001',
            freeQuote: '10',
            freeBase: '0',
          }
        case 'adjustLeverage':
          changes.push(args)
          assert.equal(args.account, account)
          assert.equal(args.version, 'fixture')
          assert.equal(args.preview.hedge, false)
          if (args.market === 'cm') {
            cmLeverage = args.leverage
            return { status: '设置已核实' }
          }
          return { status: '修改失败（未确认）', details: { observed: 5 } }
        case 'records':
          return {
            rows: [
              {
                id: 'unsent',
                kind: '操作',
                market: 'um',
                symbol: 'BTCUSDT',
                ts: Date.now(),
                detail: { name: 'futures_usds.newOrder', status: '待本人确认', phase: '提交前校验失败' },
              },
            ],
          }
        case 'draft':
          if (args.sizing && args.sizing.unit !== 'percent') {
            sized.push(args)
            const test = ['spot.orderTest', 'spot.sorOrderTest', 'futures_usds.testOrder'].includes(args.name)
            return (drafts.quick = {
              ...template,
              id: 'quick',
              name: args.name,
              policy: test ? 'write' : 'order',
              args: args.args,
              sizing: args.sizing,
              details: { test },
            })
          }
          return (drafts.manual = { ...template, id: 'manual', args: args.args })
        case 'getDraft':
          return drafts[args.id]
        case 'confirm': {
          const draft = drafts[args.id]
          if (!args.nonce) return { draft, review: { nonce: 'test', until: Date.now() + 120000 } }
          if (draft.details?.test) {
            testWrites.push(draft.name)
            return { draft: { ...draft, status: '已返回' } }
          }
          writes.push(args.id)
          draft.status = 'FILLED'
          return { draft }
        }
        case 'market_overview':
          return { rows: [], bench: [] }
        default:
          throw Error('No mock ' + op)
      }
    })
    await page.setContent('<style>html,body,#root{height:100%;margin:0}</style><div id="root"></div>')
    await page.addScriptTag({
      content:
        'window.fetch=async (_,options)=>Response.json({value:await window.mock(JSON.parse(options.body))})',
    })
    await page.addScriptTag({ content: code })
    const byText = (t) => page.getByText(t, { exact: true })
    const screenshot = (name) =>
      process.env.SCREENSHOT_DIR
        ? page.screenshot({ path: process.env.SCREENSHOT_DIR + '/' + name + '.png' })
        : Promise.resolve()
    const amount = page.getByLabel('下单金额或数量'),
      price = page.getByLabel('委托价格')
    await amount.fill('10')
    await byText('0.0002 BTC').waitFor()
    await page.locator('.sheet21').click({ position: { x: 1, y: 1 } })

    await screenshot('spot-dark')
    await page.locator('.order21').click()
    await byText('请核对本次操作').waitFor()
    assert.equal(sized.at(-1).sizing.unit, 'quote')
    assert.equal(sized.at(-1).sizing.expectedQty, '0.0002')
    await byText('返回').click()
    await page.getByLabel('委托类型').selectOption('MARKET')
    await byText('75%').click()
    assert.equal(await amount.inputValue(), '7.5')
    await page.getByLabel('委托类型').selectOption('LIMIT')
    await page.locator('.pairTitle button').first().click()
    await page.getByLabel('搜索完整交易对').fill('ETH')
    await screenshot('pairs')
    await page.getByLabel('收起选择器').click()
    const official = async (name) => {
      const label = byText(name === 'spot.sorOrderTest' ? 'SOR 测试单' : '测试单')
      if (!(await label.isVisible())) await byText('高级 · 原生工具与测试单').click()
      await label.click()
      await page.getByText(name, { exact: false }).first().waitFor()
      await amount.fill('10')
      await byText('复核官方测试单').click()
      await byText('确认发送测试单').waitFor()
      assert.equal(sized.at(-1).name, name)
      await byText('确认发送测试单').click()
      await byText('官方测试单 · 已返回').waitFor()
    }
    await official('spot.orderTest')
    await official('spot.sorOrderTest')
    await byText('U 本位').click()
    await amount.fill('10')
    await byText('0.001 BTC').waitFor()
    await screenshot('um-dark-narrow')
    await page.getByLabel('切换明暗主题').click()
    await screenshot('um-light-narrow')
    await page.setViewportSize({ width: 580, height: 1080 })
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    await screenshot('um-light-wide')
    await page.getByLabel('切换明暗主题').click()
    await screenshot('um-dark-wide')
    await official('futures_usds.testOrder')
    assert.deepEqual(testWrites, ['spot.orderTest', 'spot.sorOrderTest', 'futures_usds.testOrder'])
    assert.equal(sized.at(-1).sizing.unit, 'margin')
    const principal = page.locator('.left21 > .principal22 b')
    const multiple = page.locator('.multiple22')
    const times = page.getByLabel('杠杆倍数')
    await multiple.click()
    await page.getByLabel('杠杆倍数').waitFor()
    await times.fill('76')
    assert.equal(await byText('确认调整').isDisabled(), true)
    await times.fill('11')
    await page.getByLabel('增加杠杆').click()
    assert.equal(await times.inputValue(), '12')
    await screenshot('leverage')
    await byText('确认调整').click()
    await page.getByText(/杠杆修改失败.*5×/).waitFor()
    assert.equal(changes.length, 1)
    assert.equal(changes[0].leverage, 12)
    assert.equal(changes[0].preview.from, 5)
    assert.equal(changes[0].market, 'um')
    assert.equal(await byText('请核对本次操作').count(), 0)
    assert.equal(await multiple.textContent(), '5×')
    await screenshot('leverage-failure')
    await page.locator('.feedback304').click()
    await byText('币本位').click()
    await amount.fill('0.001')
    await byText('5 张').waitFor()
    await screenshot('cm-dark')
    assert.match(await principal.textContent(), /0.001 BTC/)
    await multiple.click()
    await times.fill('20')
    await page.keyboard.press('Escape')
    assert.equal(await multiple.textContent(), '10×')
    assert.equal(changes.length, 1)
    await multiple.click()
    await times.fill('20')
    await byText('确认调整').click()
    await page.getByLabel('调整杠杆 20×').waitFor()
    assert.equal(changes.length, 2)
    assert.equal(changes[1].market, 'cm')
    await page.locator('.feedback304').click()
    await byText('逐仓').click()
    await page.locator('dialog').getByText('全仓', { exact: true }).click()
    await byText('确认切换').click()
    await page.getByText(/保证金模式修改失败/).waitFor()
    assert.equal(marginChanges.length, 1)
    assert.equal(await byText('请核对本次操作').count(), 0)
    await page.locator('.feedback304').click()
    await page.setViewportSize({ width: 340, height: 720 })
    await byText('U 本位').click()
    await page.getByLabel('刷新', { exact: true }).click()
    assert.equal(await byText('手动核实').count(), 0)
    await byText('账户').click()
    await byText('本地记录').click()
    await page.getByText(/BTCUSDT.*未发送/).waitFor()
    await page.getByPlaceholder('全部交易对').fill('ETHUSDT')
    await byText('全部账户').click()
    await byText('当前账户 · UID 9527').click()
    assert.equal(await byText('手动核实').count(), 0)
    missing = true
    await byText('交易').click()
    await byText('U 本位').click()
    await amount.fill('10')
    await page.getByLabel('试算杠杆 5×').waitFor()
    assert.ok(await page.locator('.order21').first().isDisabled())
    missing = false
    await page.getByLabel('刷新', { exact: true }).click()
    await page.getByLabel('调整杠杆 5×').waitFor()
    assert.equal(await amount.inputValue(), '10')
    await byText('现货').click()
    await page.setViewportSize({ width: 360, height: 980 })
    await byText('高级 · 原生工具与测试单').click()
    await byText('完整参数').click()
    await page.locator('[aria-label=price]').fill('26050')
    await byText('75%').click()
    assert.equal(await page.locator('[aria-label=quantity]').inputValue(), '0.00028')
    await screenshot('form')
    const width = () =>
      page
        .locator('.bna')
        .first()
        .evaluate((el) => el.scrollWidth - el.clientWidth)
    assert.ok((await width()) <= 1)
    await page.locator('.bnSubmit').click()
    await byText('请核对本次操作').waitFor()
    await screenshot('review')
    assert.equal(writes.length, 0)
    await byText('返回').click()
    assert.equal(await page.locator('[aria-label=price]').inputValue(), '26050')
    await page.locator('.bnSubmit').click()
    await byText('确认提交').click()
    await byText('FILLED').waitFor()
    assert.deepEqual(writes, ['manual'])
    await page.getByText(/^原生工具 ·/).click()
    await page.locator('[type=search]').fill('spot.newOrder')
    await byText('spot.newOrder').waitFor()
    await screenshot('tools')
    assert.ok((await width()) <= 1)
    await page.evaluate(() => window.chat())
    await byText('提交').first().waitFor()
    assert.equal(await byText('提交').count(), 2)
    await screenshot('cards')
    await byText('提交').last().click()
    await byText('确认提交').click()
    await byText('FILLED').waitFor()
    assert.deepEqual(writes, ['manual', 'two'])
    await page.evaluate(() => window.account())
    await byText('智能平仓').click()
    await byText('50%').click()
    assert.equal(await page.getByLabel('平仓数量').inputValue(), '0.01')
    assert.equal(await page.getByRole('checkbox').isChecked(), false)
    await page.getByRole('checkbox').check()
    await byText('智能平仓').click()
    await byText('智能平仓').click()
    assert.equal(await page.getByRole('checkbox').isChecked(), false)
    await screenshot('close')
    assert.ok((await width()) <= 1)
    await byText('止盈止损').click()
    await page.locator('[aria-label=triggerPrice]').waitFor()
    await byText('卖出平多').waitFor()
    await page.getByPlaceholder('例如 5').fill('5')
    await byText('换算触发价').click()
    assert.equal(await page.locator('[aria-label=triggerPrice]').inputValue(), '42750')
    await screenshot('protect')
    assert.deepEqual(writes, ['manual', 'two'])
    connected = false
    await page.evaluate(() => window.chat())
    await page.locator('.bnChat').waitFor({ state: 'attached' })
    await page.evaluate(() => window.panel())
    await byText('连接账户后交易').waitFor()
    await amount.fill('10')
    await byText('0.0002 BTC').waitFor()
    assert.equal(await page.locator('.order21').count(), 0)
    await byText('连接账户后交易').waitFor()
    const before = numLimits
    await byText('U 本位').click()
    await amount.fill('10')
    assert.match(await principal.textContent(), /10 USDT/)
    await page.getByLabel('下单单位').selectOption('quote')
    await amount.fill('120')
    await multiple.click()
    await page.getByRole('button', { name: '20×', exact: true }).click()
    assert.equal(await times.inputValue(), '20')
    await times.fill('12')
    await page.getByLabel('减少杠杆').click()
    assert.equal(await times.inputValue(), '11')
    await page.getByLabel('增加杠杆').click()
    await screenshot('trial-picker')
    await byText('确认试算').click()
    assert.match(await principal.textContent(), /8.3333 USDT/)
    await price.fill('40000')
    assert.match(await principal.textContent(), /10 USDT/)
    await screenshot('trial-principal')
    await page.getByLabel('切换明暗主题').click()
    await multiple.click()
    await screenshot('trial-light')
    await page.keyboard.press('Escape')
    await page.getByLabel('切换明暗主题').click()
    await amount.fill('10')
    await byText('理论本金').waitFor()
    await page.getByText(/最低需 40 USDT/).waitFor()
    await byText('币本位').click()
    await page.getByLabel('下单单位').selectOption('quantity')
    await amount.fill('5')
    assert.match(await principal.textContent(), /0.002 BTC/)
    await multiple.click()
    await page.getByLabel('选择杠杆').press('ArrowRight')
    assert.equal(await times.inputValue(), '6')
    await page.keyboard.press('Escape')
    assert.equal(numLimits, before)
    connected = true
    await page.getByLabel('刷新', { exact: true }).click()
    await page.getByLabel('调整杠杆 20×').waitFor()
    assert.equal(await amount.inputValue(), '5')
    assert.equal(await page.getByLabel('下单单位').inputValue(), 'quantity')
    connected = false
    await page.getByLabel('刷新', { exact: true }).click()
    await byText('连接账户后交易').waitFor()
    assert.equal(changes.length, 2)
    assert.deepEqual(writes, ['manual', 'two'])
    assert.ok((await width()) <= 1)
    await page.getByLabel('连接设置').click()
    await byText('创建并解锁').waitFor()
    await screenshot('vault-setup')
    await page.getByLabel('解锁口令', { exact: true }).fill('test-only-fixture')
    await page.getByLabel('再次输入口令').fill('mismatch')
    assert.ok(await byText('创建并解锁').isDisabled())
    await page.getByLabel('再次输入口令').fill('test-only-fixture')
    await byText('创建并解锁').click()
    await byText('使用币安账户登录').waitFor()
    unlocked = false
    await page.getByLabel('刷新', { exact: true }).click()
    await byText('解锁并恢复授权').waitFor()
    await screenshot('vault-locked')
    await page.getByLabel('解锁口令', { exact: true }).fill('test-only-fixture')
    await byText('解锁并恢复授权').click()
    await byText('使用币安账户登录').waitFor()
    await byText('自定义每页字符数').click()
    const save = byText('保存返回设置')
    await page.getByLabel('每页字符数', { exact: true }).fill('255')
    assert.ok(await save.isDisabled())
    await page.getByLabel('每页字符数', { exact: true }).fill('4096')
    await save.click()
    await byText('已保存模型工具返回设置').waitFor()
    assert.equal(resultLimit, 4096)
    connected = true
    await page.getByLabel('刷新', { exact: true }).click()
    await byText('清除缓存').click()
    await byText('分页缓存已清除').waitFor()
    assert.equal(pageBytes, 0)
    assert.equal(await page.getByText(/历史报表 · 最近 7 天/).count(), 0)
    await byText('只读异常和缺参 · 逐项查看').click()
    await page.getByText(/异常 · getAllCrossMarginPairs/).click()
    await byText('原始报错 · 仅隐藏凭据').click()
    await byText('MCP -32603 · 业务 -1130 · HTTP 400').waitFor()
    const original = page.locator('pre').filter({ hasText: '原始报错结尾' })
    assert.equal(await original.textContent(), rawError)
    assert.ok((await width()) <= 1)
    await byText('只读异常和缺参 · 逐项查看').click()
    await page.getByText(/待审批与受限用例 · 78 项/).click()
    await page.getByPlaceholder('编号、工具或用途').fill('UM-014')
    await byText('futures_usds.futuresTradfiPerpsContract').waitFor()
    assert.equal(await byText('打开单项表单 · 不提交').count(), 0)
    await page.getByText(/待审批与受限用例 · 78 项/).click()
    assert.equal(await byText('生成预览，不下单').count(), 0)
    const navigate = (q) => page.evaluate((q) => window.navigate(q), q)
    const dest = 'page=账户&market=cm&tab=history'
    await navigate(dest)
    await byText('成交均价').waitFor()
    await byText('400').first().waitFor()
    await byText('触发价').waitFor()
    await byText('250').first().waitFor()
    await byText('BTCUSD_PERP').first().waitFor()
    await byText('资讯').click()
    await page.getByPlaceholder('筛选币种或关键词').fill('USDT')
    await page.getByText(/USDT ↗/).waitFor()
    assert.doesNotMatch(await page.locator('main').innerText(), /Other news/)
    await navigate(dest)
    await byText('成交均价').waitFor()
    drafts.edit.waiting = true
    await navigate('page=交易&market=um&symbol=BTCUSDT&edit=1&id=edit')
    await byText('平仓').waitFor()
    assert.ok(await byText('平仓').isDisabled())
    releaseMode()
    await byText('平仓').click()
    await byText('卖出平多').click()
    await page.getByText(/positionSide LONG · reduceOnly 未发送/).waitFor()
    await navigate('page=交易&market=spot&symbol=ABCUSDT')
    const bid = page.locator('button.level.pos').first()
    await bid.waitFor()
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('input')).some((x) => x.value === '0.00000072'),
    )
    await bid.click()
    assert.equal(await price.inputValue(), '0.0000007')
    await page.evaluate(() => {
      const real = CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        if (text === '0.00000072') window.chartLabel = true
        return real.call(this, text, ...args)
      }
    })
    await navigate('page=行情&market=spot&symbol=ABCUSDT')
    await page.waitForFunction(() => window.chartLabel)
    await byText('加载历史').evaluate((b) => {
      b.click()
      b.click()
    })
    await byText('正在加载历史…').waitFor()
    assert.ok(await byText('正在加载历史…').isDisabled())
    releaseHistory()
    await byText('加载历史').waitFor()
    assert.equal(historyCount, 1)
    assert.ok(await page.locator('.chart').isVisible())
    assert.deepEqual(writes, ['manual', 'two'])
    assert.deepEqual(errors, [])
    console.log(
      'Offline UI OK · manual, ratio, review, native directory, two chat cards, smart close, protection',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
