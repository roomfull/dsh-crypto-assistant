import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { Feeds, selectMinuteStreamPairs } from '../src/market/feeds'
import { RiskGuard } from '../src/host/riskGuard'
import { LiveUmGateway } from '../src/host/autoGateway'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { parseUmStreamAccountUpdate, parseUmStreamOrderEvent } from '../src/host/fillRecorder'
import { NativeToolCatalog, type Tool } from '../src/host/catalog'
import type { Gateway } from '../src/host/rules'
import { History, initialSettings } from '../src/research/history'
import { researchSchema, researchTools } from '../src/host/research'
import { Assistant } from '../src/host/assistant'
import { newsKeyword } from '../src/shared/model'

const allCatalogTools: Tool[] = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))

test('[USDC-1] 单资产模式纯 USDC 账户（0 USDT + 38.8307 USDC）：快照明细、BTCUSDT 本地预检拦截与 BTCUSDC 全生命周期手续费归集', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-usdc-single-'))
  mkdirSync(join(dir, 'strategies', 'usdc-alpha'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'usdc-alpha', 'v1.md'), '# usdc-alpha v1\n')
  const store = new Store(join(dir, 'usdc.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  store.bindUID('acct-usdc', '88001122')
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      symbolWhitelist: ['BTCUSDT', 'BTCUSDC'],
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 15,
      maxSymbolExposureUsdt: 200,
      maxTotalExposureUsdt: 400,
      maxDailyLossUsdt: 15,
      cooldownMs: 0,
      workspacePath: dir,
    },
    { connected: true, uid: '88001122' },
  )

  const catalog = new NativeToolCatalog(allCatalogTools)
  let newOrderCalls = 0
  let currentPosAmt = '0'
  const algoOrders: any[] = []

  const api: Gateway & { ready?: boolean } = {
    account: 'acct-usdc',
    ready: true,
    writable: true,
    catalog,
    async read(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: false }
      if (tool === 'futures_usds.getCurrentMultiAssetsMode') return { multiAssetsMargin: false }
      if (tool === 'futures_usds.futuresAccountBalanceV3') {
        return [
          { asset: 'USDT', balance: '0.00000000', availableBalance: '0.00000000' },
          { asset: 'USDC', balance: '38.83070000', availableBalance: '38.83070000' },
          { asset: 'BNFCR', balance: '0.00000000', availableBalance: '0.00000000' },
        ]
      }
      if (tool === 'futures_usds.positionInformationV3') {
        if (currentPosAmt !== '0' && (!args.symbol || args.symbol === 'BTCUSDC')) {
          return [
            {
              symbol: 'BTCUSDC',
              positionSide: 'BOTH',
              positionAmt: currentPosAmt,
              entryPrice: '96000',
              markPrice: '96000',
              unRealizedProfit: '0',
              leverage: '3',
            },
          ]
        }
        return []
      }
      if (tool === 'futures_usds.currentAllOpenOrders') return []
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return algoOrders
      if (tool === 'futures_usds.getIncomeHistory') return []
      if (tool === 'futures_usds.symbolConfiguration') {
        return [{ symbol: args.symbol, leverage: 3, marginType: 'CROSSED' }]
      }
      if (tool === 'futures_usds.symbolOrderBookTicker') {
        return { symbol: args.symbol, bidPrice: '95999.5', askPrice: '96000.5', time: Date.now() }
      }
      if (tool === 'futures_usds.markPrice') {
        return { symbol: args.symbol, markPrice: '96000', lastFundingRate: '0.00005', time: Date.now() }
      }
      if (tool === 'futures_usds.exchangeInformation') {
        return {
          symbols: [
            {
              symbol: 'BTCUSDT',
              quoteAsset: 'USDT',
              marginAsset: 'USDT',
              filters: [
                { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
                { filterType: 'PRICE_FILTER', tickSize: '0.1' },
                { filterType: 'MIN_NOTIONAL', notional: '5' },
              ],
            },
            {
              symbol: 'BTCUSDC',
              quoteAsset: 'USDC',
              marginAsset: 'USDC',
              filters: [
                { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
                { filterType: 'PRICE_FILTER', tickSize: '0.1' },
                { filterType: 'MIN_NOTIONAL', notional: '5' },
              ],
            },
          ],
        }
      }
      return []
    },
    async invoke(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.newOrder') {
        newOrderCalls++
        currentPosAmt = String(args.quantity)
        return {
          symbol: args.symbol,
          orderId: 9001,
          clientOrderId: args.newClientOrderId,
          side: args.side,
          positionSide: args.positionSide,
          type: args.type,
          status: 'FILLED',
          origQty: String(args.quantity),
          executedQty: String(args.quantity),
          avgPrice: '96000',
          updateTime: Date.now(),
        }
      }
      if (tool === 'futures_usds.newAlgoOrder') {
        const ord = {
          algoId: 7001,
          clientAlgoId: args.clientAlgoId,
          symbol: args.symbol,
          side: args.side,
          positionSide: args.positionSide,
          type: args.type,
          algoStatus: 'NEW',
          quantity: String(args.quantity),
          triggerPrice: String(args.triggerPrice),
          updateTime: Date.now(),
        }
        algoOrders.push(ord)
        return ord
      }
      return {}
    },
  }

  const liveGw = new LiveUmGateway(api, store, feeds, risk)
  const mirror = new WorkspaceMirror(store, () => dir)
  const plans = new TradePlanManager(store, risk, mirror, () => liveGw)

  // 1) Global snapshot aggregates 38.8307 USDC while exposing per-asset breakdown
  const globalSnap = await liveGw.getAccountSnapshot()
  assert.equal(globalSnap.multiAssetsMargin, false)
  assert.equal(globalSnap.equityUsdt, 38.8307)
  assert.equal(globalSnap.availableUsdt, 38.8307)
  assert.equal(globalSnap.assets?.USDT?.availableBalance, 0)
  assert.equal(globalSnap.assets?.USDC?.availableBalance, 38.8307)

  // 2) Symbol-scoped snapshots reflect exact per-symbol settlement margin pool in Single-Asset Mode
  const usdcSnap = await liveGw.getAccountSnapshot('BTCUSDC')
  assert.equal(usdcSnap.marginAsset, 'USDC')
  assert.equal(usdcSnap.availableUsdt, 38.8307)

  const usdtSnap = await liveGw.getAccountSnapshot('BTCUSDT')
  assert.equal(usdtSnap.marginAsset, 'USDT')
  assert.equal(usdtSnap.availableUsdt, 0)

  // 2b) Assistant.dispatchTradePlan(status) emits marginModeNotice when whitelist only contains *USDT while funds are in USDC
  const prevHome1 = process.env.DSH_HOME
  process.env.DSH_HOME = join(dir, 'home1')
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome1 === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome1
  })
  app.risk = risk
  app.liveUm = liveGw
  app.plans = plans
  risk.updateFromPanel({ symbolWhitelist: ['BTCUSDT', 'ETHUSDT'] }, { connected: true, uid: '88001122' })
  const statusMismatch = await app.dispatchTradePlan({ action: 'status' })
  assert.match(String(statusMismatch.marginModeNotice || ''), /单资产保证金模式.*38\.83 USDC/)

  risk.updateFromPanel({ symbolWhitelist: ['BTCUSDC', 'ETHUSDC'] }, { connected: true, uid: '88001122' })
  const statusMatched = await app.dispatchTradePlan({ action: 'status' })
  assert.equal(statusMatched.marginModeNotice, undefined)

  risk.updateFromPanel({ symbolWhitelist: ['BTCUSDT', 'BTCUSDC'] }, { connected: true, uid: '88001122' })

  // 3) Attempting to open BTCUSDT in Single-Asset Mode when USDT=0 is blocked locally BEFORE newOrder RPC
  await assert.rejects(
    plans.openPlan({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.001',
      stopLossPrice: 94500,
      strategyId: 'usdc-alpha',
      thesis: 'should fail pre-check on USDT margin',
    }),
    /单资产保证金预检拦截.*BTCUSDT 需使用 USDT 作为保证金.*38\.83 USDC/,
  )
  assert.equal(newOrderCalls, 0, 'Must not send newOrder to Binance when single-asset margin pre-check fails')

  // 4) Opening BTCUSDC succeeds using the 38.8307 USDC pool (~32 USDC initial margin at 3x for 0.001 BTC @ 96000)
  const opened = await plans.openPlan({
    symbol: 'BTCUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.001',
    stopLossPrice: 94500,
    strategyId: 'usdc-alpha',
    thesis: 'open BTCUSDC with USDC margin',
  })
  assert.equal(newOrderCalls, 1)
  assert.equal(opened.status, 'PROTECTED')

  // 5) Stream ORDER_TRADE_UPDATE with USDC and BNFCR / BNB commissions are accurately captured in plan.feeUsdt
  const entryWsEvent = parseUmStreamOrderEvent(
    {
      e: 'ORDER_TRADE_UPDATE',
      T: Date.now(),
      o: {
        s: 'BTCUSDC',
        i: 9001,
        c: opened.entryClientId,
        S: 'BUY',
        ps: 'BOTH',
        o: 'MARKET',
        X: 'FILLED',
        x: 'TRADE',
        t: 50001,
        q: '0.001',
        z: '0.001',
        ap: '96000',
        n: '0.0384',
        N: 'USDC',
        rp: '0',
      },
    },
    liveGw.accountKey(),
  )
  assert.ok(entryWsEvent)
  assert.equal(entryWsEvent.feeUsdt, '0.0384')
  await plans.handleOrderEvent(entryWsEvent)
  assert.equal(plans.getPlan(opened.planId)?.feeUsdt, 0.0384)

  const bnfcrEv = parseUmStreamOrderEvent(
    {
      e: 'ORDER_TRADE_UPDATE',
      T: Date.now(),
      o: {
        s: 'BTCUSDC',
        i: 9002,
        c: 'dshC_demo',
        S: 'SELL',
        ps: 'BOTH',
        o: 'MARKET',
        X: 'FILLED',
        x: 'TRADE',
        t: 50002,
        q: '0.001',
        z: '0.001',
        ap: '96500',
        n: '0.0193',
        N: 'BNFCR',
        rp: '0.5',
      },
    },
    liveGw.accountKey(),
  )
  assert.equal(bnfcrEv?.feeUsdt, '0.0193')

  const bnbEv = parseUmStreamOrderEvent(
    {
      e: 'ORDER_TRADE_UPDATE',
      T: Date.now(),
      o: {
        s: 'BTCUSDT',
        i: 9003,
        c: 'dshC_bnb',
        S: 'SELL',
        ps: 'BOTH',
        o: 'MARKET',
        X: 'FILLED',
        x: 'TRADE',
        t: 50003,
        q: '0.001',
        z: '0.001',
        ap: '96500',
        n: '0.0001',
        N: 'BNB',
        rp: '0',
      },
    },
    liveGw.accountKey(),
    (asset) => (asset === 'BNB' ? 620 : 0),
  )
  assert.equal(bnbEv?.feeUsdt, '0.062')
})

test('[USDC-2] 联合保证金模式（multiAssetsMargin=true）防双倍累加，以及日亏熔断多资产（USDT+USDC+BNFCR+BNB）折算与 Fail-Closed 保护', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-usdc-multi-'))
  const store = new Store(join(dir, 'multi.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  store.bindUID('acct-multi', '99003344')
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      symbolWhitelist: ['BTCUSDT', 'BTCUSDC'],
      maxLeverage: 5,
      maxDailyLossUsdt: 15,
    },
    { connected: true, uid: '99003344' },
  )

  let bnbMarkPrice = '600'
  const now = Date.now()
  const catalog = new NativeToolCatalog(allCatalogTools)
  const api: Gateway & { ready?: boolean } = {
    account: 'acct-multi',
    ready: true,
    writable: true,
    catalog,
    async read(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: false }
      if (tool === 'futures_usds.getCurrentMultiAssetsMode') return { multiAssetsMargin: true }
      if (tool === 'futures_usds.futuresAccountBalanceV3') {
        // In Multi-Assets Mode with $10 margin used, per-asset availableBalance rows could sum > unified availableBalance
        return [
          { asset: 'USDT', balance: '20.00', availableBalance: '20.00', marginAvailable: true },
          { asset: 'USDC', balance: '30.00', availableBalance: '30.00', marginAvailable: true },
        ]
      }
      if (tool === 'futures_usds.accountInformationV3') {
        return {
          totalWalletBalance: '50.00',
          totalMarginBalance: '50.00',
          availableBalance: '40.00',
        }
      }
      if (tool === 'futures_usds.positionInformationV3') return []
      if (tool === 'futures_usds.currentAllOpenOrders') return []
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return []
      if (tool === 'futures_usds.getIncomeHistory') {
        return [
          { tranId: 1, incomeType: 'REALIZED_PNL', income: '-5.00', asset: 'USDT', time: now },
          { tranId: 2, incomeType: 'REALIZED_PNL', income: '-8.50', asset: 'USDC', time: now },
          { tranId: 3, incomeType: 'COMMISSION', income: '-0.30', asset: 'USDC', time: now },
          { tranId: 4, incomeType: 'COMMISSION', income: '-0.20', asset: 'BNFCR', time: now },
          { tranId: 5, incomeType: 'COMMISSION', income: '-0.002', asset: 'BNB', time: now }, // -0.002 * 600 = -1.20 USD
          { tranId: 6, incomeType: 'TRANSFER', income: '100.00', asset: 'USDC', time: now }, // Must be ignored
        ]
      }
      if (tool === 'futures_usds.markPrice' && args.symbol === 'BNBUSDT') {
        if (!bnbMarkPrice) throw new Error('BNB mark unavailable')
        return { symbol: 'BNBUSDT', markPrice: bnbMarkPrice, time: now }
      }
      if (tool === 'futures_usds.symbolPriceTicker') {
        if (!bnbMarkPrice) throw new Error('BNB ticker unavailable')
        return { symbol: args.symbol, price: bnbMarkPrice }
      }
      return []
    },
    async invoke() {
      return {}
    },
  }

  const liveGw = new LiveUmGateway(api, store, feeds, risk)
  const snap = await liveGw.getAccountSnapshot('BTCUSDT')
  assert.equal(snap.multiAssetsMargin, true)
  assert.equal(snap.equityUsdt, 50)
  assert.equal(snap.availableUsdt, 40, 'Multi-Assets Mode must use authoritative unified USD availableBalance without double-counting')
  // -5.00 - 8.50 - 0.30 - 0.20 - (0.002 * 600 = 1.20) = -15.20 USD
  assert.equal(snap.realizedTodayUsdt, -15.2)
  assert.equal(risk.isDailyLossTriggered(snap.dailyNetPnlUsdt), true)

  // Fail-closed verification when negative BNB fee exists and BNB price cannot be resolved
  liveGw.invalidateIncomeCache()
  bnbMarkPrice = ''
  await assert.rejects(
    liveGw.getAccountSnapshot(),
    /BNB 计价合约手续费.*无法获取 BNB 实时价格/,
  )
})

test('[USDC-3] 行情流、资讯关键词与研究全市场评分支持 quote="USDC"', async (t) => {
  assert.equal(newsKeyword(' btcusdc '), 'BTC')
  assert.equal(newsKeyword(' usdc '), 'USDC')

  const scoreSchema = researchSchema('market_score', researchTools.market_score[1])
  assert.deepEqual(scoreSchema.properties.quote.enum, ['USDT', 'USDC', 'all'])

  const store = new Store(':memory:')
  t.after(() => store.close())
  const symbols = [
    { symbol: 'BTCUSDT', status: 'TRADING', contractType: 'PERPETUAL', quoteAsset: 'USDT' },
    { symbol: 'BTCUSDC', status: 'TRADING', contractType: 'PERPETUAL', quoteAsset: 'USDC' },
    { symbol: 'ETHUSDC', status: 'TRADING', contractType: 'PERPETUAL', quoteAsset: 'USDC' },
  ]
  const feed = new Feeds(store, async (url) =>
    url.includes('/exchangeInfo')
      ? { symbols }
      : symbols.map((r, i) => ({ ...r, lastPrice: 100 + i, closeTime: Date.now(), quoteVolume: 5000 + i })),
  )
  t.mock.method(feed, 'start', async () => {})

  const usdtOnly = await feed.overview({ market: 'um', quote: 'USDT' })
  assert.deepEqual(usdtOnly.rows.map((r) => r.symbol), ['BTCUSDT'])

  const usdcOnly = await feed.overview({ market: 'um', quote: 'USDC' })
  assert.deepEqual(
    usdcOnly.rows.map((r) => r.symbol).sort(),
    ['BTCUSDC', 'ETHUSDC'],
  )

  const histDir = mkdtempSync(join(tmpdir(), 'dsh-usdc-hist-'))
  const hist = new History(
    initialSettings(histDir),
    [],
    () => {},
    (async () =>
      new Response(JSON.stringify({ symbols }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch,
  )
  t.after(() => {
    hist.close()
    rmSync(histDir, { recursive: true, force: true })
  })
  const usdcPairs = await hist.pairs('um', 'USDC')
  assert.deepEqual(usdcPairs.sort(), ['BTCUSDC', 'ETHUSDC'])

  // Spot 1m stream universe only subscribes USDT + starred watch symbols, while UM subscribes all USDT + USDC + watch
  const spotAndUmSymbols = [
    { symbol: 'BTCUSDT', quoteAsset: 'USDT' },
    { symbol: 'BTCUSDC', quoteAsset: 'USDC' },
    { symbol: 'ETHUSDC', quoteAsset: 'USDC' },
    { symbol: 'SOLFDUSD', quoteAsset: 'FDUSD' },
  ]
  assert.deepEqual(
    selectMinuteStreamPairs('um', spotAndUmSymbols, ['um:SOLFDUSD']),
    ['BTCUSDC', 'BTCUSDT', 'ETHUSDC', 'SOLFDUSD'],
  )
  assert.deepEqual(
    selectMinuteStreamPairs('spot', spotAndUmSymbols, ['spot:BTCUSDC']),
    ['BTCUSDC', 'BTCUSDT'],
  )
})

test('[USDC-4] ACCOUNT_CONFIG_UPDATE (e.ai.j) 实时刷新、getCurrentMultiAssetsMode 超时防误缓存 5m、并发 accountInformationV3 与回退扣减已用保证金', async (t) => {
  // 1) Binance ACCOUNT_CONFIG_UPDATE parses e.ai.j boolean accurately
  const cfgEvOn = parseUmStreamAccountUpdate(
    { e: 'ACCOUNT_CONFIG_UPDATE', E: 1700000001000, T: 1700000001000, ai: { j: true } },
    'live:uid:770011',
  )
  assert.equal(cfgEvOn?.reason, 'MULTI_ASSETS_MODE_CHANGE')
  assert.equal(cfgEvOn?.multiAssetsMargin, true)

  const cfgEvOff = parseUmStreamAccountUpdate(
    { e: 'ACCOUNT_CONFIG_UPDATE', E: 1700000002000, T: 1700000002000, ai: { j: false } },
    'live:uid:770011',
  )
  assert.equal(cfgEvOff?.reason, 'MULTI_ASSETS_MODE_CHANGE')
  assert.equal(cfgEvOff?.multiAssetsMargin, false)

  const dir = mkdtempSync(join(tmpdir(), 'dsh-usdc-review-'))
  const store = new Store(join(dir, 'review.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  store.bindUID('acct-rev', '770011')
  const risk = new RiskGuard(store)
  risk.updateFromPanel({ mode: 'live', maxLeverage: 5 }, { connected: true, uid: '770011' })

  let failMultiMode = true
  let failAcctInfo = false
  let multiModeReadCount = 0
  let inFlightCount = 0
  let maxConcurrentReads = 0
  const catalog = new NativeToolCatalog(allCatalogTools)

  const api: Gateway & { ready?: boolean } = {
    account: 'acct-rev',
    ready: true,
    writable: true,
    catalog,
    async read(tool: string) {
      inFlightCount++
      if (inFlightCount > maxConcurrentReads) maxConcurrentReads = inFlightCount
      await new Promise((r) => setTimeout(r, 12))
      try {
        if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: false }
        if (tool === 'futures_usds.getCurrentMultiAssetsMode') {
          multiModeReadCount++
          if (failMultiMode) throw new Error('Network timeout reading multiAssetsMargin')
          return { multiAssetsMargin: true }
        }
        if (tool === 'futures_usds.futuresAccountBalanceV3') {
          return [
            { asset: 'USDT', balance: '30.00', availableBalance: '30.00', marginAvailable: true },
            { asset: 'USDC', balance: '30.00', availableBalance: '30.00', marginAvailable: true },
            { asset: 'BNB', balance: '0.25', availableBalance: '0.25', marginAvailable: true },
          ]
        }
        if (tool === 'futures_usds.accountInformationV3') {
          if (failAcctInfo) throw new Error('accountInformationV3 temporary 503')
          return { totalWalletBalance: '60.00', totalMarginBalance: '60.00', availableBalance: '20.00' }
        }
        if (tool === 'futures_usds.positionInformationV3') {
          // $90 notional @ 3x = $30 initial margin used
          return [
            {
              symbol: 'BTCUSDT',
              positionSide: 'BOTH',
              positionAmt: '0.001',
              entryPrice: '90000',
              markPrice: '90000',
              unRealizedProfit: '0',
              leverage: '3',
            },
          ]
        }
        if (tool === 'futures_usds.currentAllOpenOrders') {
          // $30 notional @ 3x = $10 initial margin reserved
          return [
            {
              symbol: 'BTCUSDT',
              orderId: 101,
              clientOrderId: 'dshE_open',
              side: 'BUY',
              positionSide: 'BOTH',
              type: 'LIMIT',
              status: 'NEW',
              origQty: '0.001',
              executedQty: '0',
              price: '30000',
              reduceOnly: false,
            },
          ]
        }
        if (tool === 'futures_usds.currentAllAlgoOpenOrders') return []
        if (tool === 'futures_usds.getIncomeHistory') return []
        return []
      } finally {
        inFlightCount--
      }
    },
    async invoke() {
      return {}
    },
  }

  const liveGw = new LiveUmGateway(api, store, feeds, risk)

  // 2) First call hits transient timeout on getCurrentMultiAssetsMode -> must NOT cache false for 5m!
  const snapDuringTimeout = await liveGw.getAccountSnapshot()
  assert.equal(snapDuringTimeout.multiAssetsMargin, false)
  assert.equal(multiModeReadCount, 1)

  // Next call immediately retries getCurrentMultiAssetsMode and learns multiAssetsMargin = true!
  failMultiMode = false
  const snapRecovered = await liveGw.getAccountSnapshot()
  assert.equal(multiModeReadCount, 2, 'Transient timeout must NOT lock false in 5m cache!')
  assert.equal(snapRecovered.multiAssetsMargin, true)
  assert.equal(snapRecovered.availableUsdt, 20)

  // 3) Now that multiAssetsMargin=true is cached, next snapshot runs accountInformationV3 concurrently inside Promise.all
  maxConcurrentReads = 0
  const snapParallel = await liveGw.getAccountSnapshot()
  assert.equal(snapParallel.availableUsdt, 20)
  // futuresAccountBalanceV3 + positionInformationV3 + currentAllOpenOrders + currentAllAlgoOpenOrders + accountInformationV3 >= 5 parallel reads
  assert.ok(maxConcurrentReads >= 5, `Expected accountInformationV3 inside Promise.all (>=5 concurrent reads), got ${maxConcurrentReads}`)

  // 4) If cache expires and getCurrentMultiAssetsMode times out AGAIN, lastKnownMultiAssets preserves true;
  //    AND if accountInformationV3 also fails, fallback deducts ($30 position + $10 open order = $40 used margin) from $60 equity -> $20!
  liveGw.invalidateCaches()
  failMultiMode = true
  failAcctInfo = true
  const snapFallback = await liveGw.getAccountSnapshot()
  assert.equal(snapFallback.multiAssetsMargin, true, 'Transient timeout after verified true must preserve lastKnownMultiAssets=true')
  assert.equal(snapFallback.availableUsdt, 20, 'Fallback must deduct position + open-order initial margin ($60 - $40 = $20)')

  // 5) WS ACCOUNT_CONFIG_UPDATE (e.ai.j = false) flips mode to Single-Asset immediately in 0ms
  const prevHome4 = process.env.DSH_HOME
  process.env.DSH_HOME = join(dir, 'home4')
  const app = new Assistant()
  t.after(async () => {
    await app.close()
    if (prevHome4 === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome4
  })
  ;(app.api as any).account = 'acct-rev'
  app.store.bindUID('acct-rev', '770011')
  app.liveUm = liveGw
  app.recorder.onAccountUpdate?.(cfgEvOff!)
  const snapAfterWsOff = await liveGw.getAccountSnapshot('BTCUSDT')
  assert.equal(snapAfterWsOff.multiAssetsMargin, false)
})

test('[USDC-5] 单资产提示仅展示结算稳定币（过滤 BNB/BNFCR），且 addPlan 修改止损后二次复核单资产保证金', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-usdc-add-'))
  mkdirSync(join(dir, 'strategies', 'usdc-add'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'usdc-add', 'v1.md'), '# usdc-add v1\n')
  const store = new Store(join(dir, 'add.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  store.bindUID('acct-add', '660055')
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      symbolWhitelist: ['BTCUSDT', 'BTCUSDC'],
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 25,
      maxSymbolExposureUsdt: 500,
      maxTotalExposureUsdt: 500,
      maxDailyLossUsdt: 50,
      cooldownMs: 0,
      workspacePath: dir,
    },
    { connected: true, uid: '660055' },
  )

  let usdcAvail = '80.00'
  let addEntryOrderSent = false
  const algoOrders: any[] = []
  const catalog = new NativeToolCatalog(allCatalogTools)

  const api: Gateway & { ready?: boolean } = {
    account: 'acct-add',
    ready: true,
    writable: true,
    catalog,
    async read(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: false }
      if (tool === 'futures_usds.getCurrentMultiAssetsMode') return { multiAssetsMargin: false }
      if (tool === 'futures_usds.futuresAccountBalanceV3') {
        return [
          { asset: 'USDT', balance: '0', availableBalance: '0' },
          { asset: 'USDC', balance: '80.00', availableBalance: usdcAvail },
          { asset: 'BNB', balance: '0.50', availableBalance: '0.50' },
          { asset: 'BNFCR', balance: '5.00', availableBalance: '5.00' },
        ]
      }
      if (tool === 'futures_usds.positionInformationV3') {
        return [
          {
            symbol: 'BTCUSDC',
            positionSide: 'BOTH',
            positionAmt: '0.001',
            entryPrice: '96000',
            markPrice: '97000',
            unRealizedProfit: '1.0',
            leverage: '3',
          },
        ]
      }
      if (tool === 'futures_usds.currentAllOpenOrders') return []
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return algoOrders
      if (tool === 'futures_usds.getIncomeHistory') return []
      if (tool === 'futures_usds.symbolConfiguration') return [{ symbol: args.symbol, leverage: 3, marginType: 'CROSSED' }]
      if (tool === 'futures_usds.symbolOrderBookTicker') {
        return { symbol: args.symbol, bidPrice: '96999.5', askPrice: '97000.5', time: Date.now() }
      }
      if (tool === 'futures_usds.markPrice') {
        return { symbol: args.symbol, markPrice: '97000', lastFundingRate: '0.00005', time: Date.now() }
      }
      if (tool === 'futures_usds.exchangeInformation') {
        return {
          symbols: ['BTCUSDT', 'BTCUSDC'].map((s) => ({
            symbol: s,
            quoteAsset: s.endsWith('USDC') ? 'USDC' : 'USDT',
            marginAsset: s.endsWith('USDC') ? 'USDC' : 'USDT',
            filters: [
              { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
              { filterType: 'PRICE_FILTER', tickSize: '0.1' },
              { filterType: 'MIN_NOTIONAL', notional: '5' },
            ],
          })),
        }
      }
      return []
    },
    async invoke(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.newOrder') {
        if (args.newClientOrderId && String(args.newClientOrderId).startsWith('dshADD')) {
          addEntryOrderSent = true
        }
        return {
          symbol: args.symbol,
          orderId: 9100,
          clientOrderId: args.newClientOrderId,
          side: args.side,
          positionSide: args.positionSide,
          type: args.type,
          status: 'FILLED',
          origQty: String(args.quantity),
          executedQty: String(args.quantity),
          avgPrice: '96000',
          updateTime: Date.now(),
        }
      }
      if (tool === 'futures_usds.newAlgoOrder') {
        // Simulate USDC margin dropping while SL tightening RPC is in flight during addPlan!
        if (algoOrders.length >= 1) {
          usdcAvail = '5.00'
        }
        const ord = {
          algoId: 8000 + algoOrders.length,
          clientAlgoId: args.clientAlgoId,
          symbol: args.symbol,
          side: args.side,
          positionSide: args.positionSide,
          type: args.type,
          algoStatus: 'NEW',
          quantity: String(args.quantity),
          triggerPrice: String(args.triggerPrice),
          updateTime: Date.now(),
        }
        algoOrders.push(ord)
        return ord
      }
      if (tool === 'futures_usds.cancelAlgoOrder') {
        return { algoId: args.algoId, algoStatus: 'CANCELED' }
      }
      return {}
    },
  }

  const liveGw = new LiveUmGateway(api, store, feeds, risk)
  const mirror = new WorkspaceMirror(store, () => dir)
  const plans = new TradePlanManager(store, risk, mirror, () => liveGw)

  // 1) Error hint on BTCUSDT must ONLY list USDC (never BNB or BNFCR!)
  let rejectedMsg = ''
  try {
    await plans.openPlan({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryType: 'MARKET',
      quantity: '0.001',
      stopLossPrice: 95500,
      strategyId: 'usdc-add',
      thesis: 'verify BNB/BNFCR excluded from settlement hint',
    })
  } catch (e: any) {
    rejectedMsg = String(e?.message || e)
  }
  assert.match(rejectedMsg, /80\.00 USDC/)
  assert.doesNotMatch(rejectedMsg, /BNB|BNFCR/)

  // 2) Open BTCUSDC plan, then run addPlan with tightened SL while USDC margin drains mid-RPC -> 2nd pre-check blocks add!
  let posForOpen = true
  const origRead = api.read.bind(api)
  api.read = async (tool: string, args?: any) => {
    if (tool === 'futures_usds.positionInformationV3' && posForOpen) return []
    return origRead(tool, args)
  }
  const plan = await plans.openPlan({
    symbol: 'BTCUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '0.001',
    stopLossPrice: 94500,
    strategyId: 'usdc-add',
    thesis: 'initial BTCUSDC entry',
  })
  posForOpen = false
  assert.equal(plan.status, 'PROTECTED')

  await assert.rejects(
    plans.addPlan({
      planId: plan.planId,
      entryType: 'MARKET',
      quantity: '0.001',
      stopLossPrice: 95800, // Tightens SL -> triggers didUpdateProtection & second snapshot check!
    }),
    /单资产保证金预检拦截.*当前可用 5\.00 USDC/,
  )
  assert.equal(addEntryOrderSent, false, 'Post-protection-update margin pre-check must abort before sending dshADD order!')
})
