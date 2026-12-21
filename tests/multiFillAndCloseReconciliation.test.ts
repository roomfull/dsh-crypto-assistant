import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/host/store'
import { Feeds } from '../src/market/feeds'
import { RiskGuard } from '../src/host/riskGuard'
import { LiveUmGateway } from '../src/host/autoGateway'
import { WorkspaceMirror } from '../src/host/workspaceMirror'
import { TradePlanManager } from '../src/host/tradePlan'
import { PushNotifier } from '../src/host/pushNotifier'
import { parseUmStreamOrderEvent } from '../src/host/fillRecorder'
import { NativeToolCatalog, type Tool } from '../src/host/catalog'
import type { Gateway } from '../src/host/rules'

const allCatalogTools: Tool[] = JSON.parse(readFileSync(new URL('./catalog-2.1.json', import.meta.url), 'utf8'))
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const BNB_SEVEN_FILLS = [
  { id: 195729835, price: '431.930', qty: '0.02', quoteQty: '8.63860', realizedPnl: '-0.02120000', commission: '0.00345544' },
  { id: 195729836, price: '431.930', qty: '0.43', quoteQty: '185.72990', realizedPnl: '-0.45580000', commission: '0.07429196' },
  { id: 195729837, price: '431.940', qty: '0.02', quoteQty: '8.63880', realizedPnl: '-0.02140000', commission: '0.00345552' },
  { id: 195729838, price: '431.950', qty: '0.02', quoteQty: '8.63900', realizedPnl: '-0.02160000', commission: '0.00345560' },
  { id: 195729839, price: '431.960', qty: '0.02', quoteQty: '8.63920', realizedPnl: '-0.02180000', commission: '0.00345568' },
  { id: 195729840, price: '431.970', qty: '0.02', quoteQty: '8.63940', realizedPnl: '-0.02200000', commission: '0.00345576' },
  { id: 195729841, price: '431.980', qty: '0.48', quoteQty: '207.35040', realizedPnl: '-0.53280000', commission: '0.08294016' },
]

function buildBnbWsPayloads(orderId: number, clientOrderId: string) {
  let cumQty = 0
  let cumQuote = 0
  return BNB_SEVEN_FILLS.map((f, idx) => {
    cumQty = Number((cumQty + Number(f.qty)).toFixed(4))
    cumQuote = Number((cumQuote + Number(f.quoteQty)).toFixed(8))
    // Authentic Binance UM Futures ORDER_TRADE_UPDATE truncates `o.ap` to symbol price precision (5 decimals) and has NO `o.Z` field!
    const cumAvg5 = (cumQuote / cumQty).toFixed(5)
    const isLast = idx === BNB_SEVEN_FILLS.length - 1
    return {
      e: 'ORDER_TRADE_UPDATE',
      T: 1797604217687,
      E: 1797604217687,
      o: {
        s: 'BNBUSDC',
        c: clientOrderId,
        S: 'BUY',
        o: 'MARKET',
        f: 'GTC',
        q: '1.01',
        p: '0',
        ap: cumAvg5,
        sp: '0',
        x: 'TRADE',
        X: isLast ? 'FILLED' : 'PARTIALLY_FILLED',
        i: orderId,
        l: f.qty,
        z: cumQty.toFixed(2),
        L: f.price,
        n: f.commission,
        N: 'USDC',
        T: 1797604217687,
        t: f.id,
        R: true,
        ps: 'SHORT',
        rp: f.realizedPnl,
      },
    }
  })
}

function setupLiveBnbHarness(
  t: test.TestContext,
  opts: { tradeListAvailable: boolean; queryAvgAvailable: boolean; coalesceMs?: number },
) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-multifill-bnb-'))
  mkdirSync(join(dir, 'strategies', 'um-discretionary-short'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 'um-discretionary-short', 'v8.md'), '# v8\n')
  const store = new Store(join(dir, 'assistant.sqlite'))
  const feeds = new Feeds(store, async () => [])
  const barkPushes: any[] = []
  const push = new PushNotifier(store, {
    coalesceMs: opts.coalesceMs ?? 40,
    fetchImpl: (async (_url: any, init?: any) => {
      barkPushes.push(JSON.parse(String(init?.body || '{}')))
      return new Response(JSON.stringify({ code: 200, message: 'success' }), { status: 200 })
    }) as any,
  })
  push.updateFromPanel({
    enabled: true,
    endpoint: 'https://api.day.app/AbCdEfGhIjKlMnOpQrStUv',
    includePaper: false,
  })

  t.after(() => {
    push.shutdown()
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const uid = '1300089358'
  store.bindUID('acct-bnb', uid)
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      symbolWhitelist: ['BNBUSDC', 'ETHUSDC', 'SOLUSDC'],
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 20,
      maxSymbolExposureUsdt: 1000,
      maxTotalExposureUsdt: 2000,
      maxDailyLossUsdt: 50,
      cooldownMs: 0,
      workspacePath: dir,
    },
    { connected: true, uid },
  )

  const catalog = new NativeToolCatalog(allCatalogTools)
  let markPrice = '429.34702538'
  let bidPrice = '429.31'
  let askPrice = '429.32'
  let posAmt = '0'
  let posEntry = '0'
  const algoOrders = new Map<number, any>()
  const regularOrders = new Map<number, any>()
  let nextAlgoId = 3000002583062111
  let lastCloseOrderId = 6199219720

  const api: Gateway & { ready?: boolean } = {
    account: 'acct-bnb',
    ready: true,
    writable: true,
    catalog,
    async read(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: true }
      if (tool === 'futures_usds.getCurrentMultiAssetsMode') return { multiAssetsMargin: false }
      if (tool === 'futures_usds.futuresAccountBalanceV3') {
        return [{ asset: 'USDC', balance: '250.00000000', availableBalance: '250.00000000' }]
      }
      if (tool === 'futures_usds.positionInformationV3') {
        if (Number(posAmt) !== 0 && (!args.symbol || args.symbol === 'BNBUSDC')) {
          return [
            {
              symbol: 'BNBUSDC',
              positionSide: 'SHORT',
              positionAmt: posAmt,
              entryPrice: posEntry,
              markPrice,
              unRealizedProfit: '0',
              leverage: '5',
            },
          ]
        }
        return []
      }
      if (tool === 'futures_usds.currentAllOpenOrders') return []
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return [...algoOrders.values()]
      if (tool === 'futures_usds.getIncomeHistory') return []
      if (tool === 'futures_usds.symbolConfiguration') {
        return [{ symbol: args.symbol, leverage: 5, marginType: 'CROSSED' }]
      }
      if (tool === 'futures_usds.symbolOrderBookTicker') {
        return { symbol: args.symbol, bidPrice, askPrice, time: Date.now() }
      }
      if (tool === 'futures_usds.markPrice') {
        return { symbol: args.symbol, markPrice, lastFundingRate: '0', time: Date.now() }
      }
      if (tool === 'futures_usds.exchangeInformation') {
        return {
          symbols: [
            {
              symbol: 'BNBUSDC',
              quoteAsset: 'USDC',
              marginAsset: 'USDC',
              filters: [
                { filterType: 'LOT_SIZE', stepSize: '0.01', minQty: '0.01' },
                { filterType: 'PRICE_FILTER', tickSize: '0.01' },
                { filterType: 'MIN_NOTIONAL', notional: '5' },
              ],
            },
          ],
        }
      }
      if (tool === 'futures_usds.accountTradeList') {
        if (!opts.tradeListAvailable) throw new Error('accountTradeList temporary timeout')
        if (Number(args.orderId) === lastCloseOrderId) {
          return BNB_SEVEN_FILLS.map((f) => ({
            symbol: 'BNBUSDC',
            id: f.id,
            orderId: lastCloseOrderId,
            side: 'BUY',
            price: f.price,
            qty: f.qty,
            realizedPnl: f.realizedPnl,
            quoteQty: f.quoteQty,
            commission: f.commission,
            commissionAsset: 'USDC',
            time: 1797604217687,
            positionSide: 'SHORT',
          }))
        }
        return []
      }
      if (tool === 'futures_usds.queryOrder') {
        const ord = regularOrders.get(Number(args.orderId))
        if (!ord) return null
        if (Number(args.orderId) === lastCloseOrderId && opts.queryAvgAvailable) {
          return { ...ord, avgPrice: '431.95574', cumQuote: '436.27530' }
        }
        return ord
      }
      if (tool === 'futures_usds.queryAlgoOrder') {
        return algoOrders.get(Number(args.algoId)) || null
      }
      return []
    },
    async invoke(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.newOrder') {
        if (args.side === 'SELL' && args.positionSide === 'SHORT') {
          const entryOrd = {
            symbol: 'BNBUSDC',
            orderId: 6199132441,
            clientOrderId: args.newClientOrderId,
            side: 'SELL',
            positionSide: 'SHORT',
            type: 'LIMIT',
            status: 'FILLED',
            origQty: '1.01',
            executedQty: '1.01',
            avgPrice: '430.87',
            price: '430.87',
            updateTime: 1797603876894,
          }
          posAmt = '-1.01'
          posEntry = '430.87'
          regularOrders.set(6199132441, entryOrd)
          return entryOrd
        }
        // Close MARKET BUY order: synchronously returns FILLED with avgPrice="0.00000" and cumQuote="0.00000"!
        posAmt = '0'
        const closeAck = {
          symbol: 'BNBUSDC',
          orderId: lastCloseOrderId,
          clientOrderId: args.newClientOrderId,
          side: 'BUY',
          positionSide: 'SHORT',
          type: 'MARKET',
          status: 'FILLED',
          origQty: String(args.quantity),
          executedQty: String(args.quantity),
          avgPrice: '0.00000',
          cumQuote: '0.00000',
          price: '0',
          updateTime: 1797604217687,
        }
        regularOrders.set(lastCloseOrderId, closeAck)
        return closeAck
      }
      if (tool === 'futures_usds.newAlgoOrder') {
        const aid = nextAlgoId++
        const algo = {
          algoId: aid,
          clientAlgoId: args.clientAlgoId,
          symbol: args.symbol,
          side: args.side,
          positionSide: args.positionSide,
          type: args.type,
          algoStatus: 'NEW',
          quantity: String(args.quantity),
          actualQty: '0',
          actualPrice: '0',
          triggerPrice: String(args.triggerPrice),
          updateTime: Date.now(),
        }
        algoOrders.set(aid, algo)
        return algo
      }
      if (tool === 'futures_usds.cancelAlgoOrder') {
        const aid = Number(args.algoId)
        const existing = algoOrders.get(aid)
        algoOrders.delete(aid)
        return { ...(existing || {}), algoId: aid, algoStatus: 'CANCELED' }
      }
      return {}
    },
  }

  const live = new LiveUmGateway(api, store, feeds, risk)
  const mirror = new WorkspaceMirror(store, () => risk.config.workspacePath)
  const plans = new TradePlanManager(store, risk, mirror, () => live)
  plans.onPushEvent = (ev) => push.handlePlanEvent(ev)

  return {
    dir,
    store,
    plans,
    barkPushes,
    accountKey: `live:uid:${uid}`,
    setCloseQuote(mk: string, bid: string, ask: string) {
      markPrice = mk
      bidPrice = bid
      askPrice = ask
    },
    markExchangeFlat(filledAlgoId?: number) {
      posAmt = '0'
      if (filledAlgoId != null) algoOrders.delete(filledAlgoId)
    },
    lastCloseOrderId,
  }
}

test('[MultiFill-1A] 1:1 复现 BNB 同毫秒 7 笔市价平仓：HTTP avgPrice=0 经 accountTradeList 即时回填，迟到 7 条 WS 零重计', async (t) => {
  const h = setupLiveBnbHarness(t, { tradeListAvailable: true, queryAvgAvailable: true, coalesceMs: 35 })

  const opened = await h.plans.openPlan({
    symbol: 'BNBUSDC',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '1.01',
    stopLossPrice: 431.98,
    takeProfitPrice: 428.34,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v8',
    thesis: '22:15 BNB 空单试错',
  })
  assert.equal(opened.status, 'PROTECTED')
  assert.equal(opened.avgEntryPrice, 430.87)

  // Lagging markPrice at 22:30:17.437 while orderbook sweeps 431.93..431.98
  h.setCloseQuote('431.266259', '431.92', '431.93')
  const closed = await h.plans.closePlan({
    planId: opened.planId,
    type: 'MARKET',
    reason: '22:30 收复 431.07 主动全平',
  })

  assert.equal(closed.status, 'CLOSED')
  assert.equal(closed.avgExitPrice, 431.955743)
  assert.equal(closed.realizedPnl, -1.0966)
  assert.equal(closed.feeUsdt, 0.17451)
  assert.ok(closed.maeUsdt <= -1.0966)

  // 15ms later: all 7 WS ORDER_TRADE_UPDATE frames arrive after plan is already CLOSED
  const wsFrames = buildBnbWsPayloads(h.lastCloseOrderId, closed.closeClientId)
  for (const frame of wsFrames) {
    const ev = parseUmStreamOrderEvent(frame, h.accountKey)
    assert.ok(ev)
    await h.plans.handleOrderEvent(ev!)
  }
  await wait(70)

  const afterWs = h.plans.getPlan(opened.planId)!
  assert.equal(afterWs.avgExitPrice, 431.955743)
  assert.equal(afterWs.realizedPnl, -1.0966)
  assert.equal(afterWs.feeUsdt, 0.17451, '7 WS events must not double-count hydrated fees or introduce 0.174511 drift')
  assert.equal(Number((afterWs.realizedPnl - afterWs.feeUsdt).toFixed(6)), -1.27111)

  const mirrored = readFileSync(join(h.dir, 'records', 'trades.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  assert.equal(mirrored.length, 1)
  assert.equal(mirrored[0].avgExitPrice, 431.955743)
  assert.equal(mirrored[0].realizedPnl, -1.0966)
  assert.equal(mirrored[0].feeUsdt, 0.17451)

  // Exactly 1 open push + 1 close push, with exact close price & net PnL
  assert.equal(h.barkPushes.length, 2)
  assert.match(String(h.barkPushes[1].body), /431\.955743/)
  assert.match(String(h.barkPushes[1].body), /-1\.2711 USDC/)
})

test('[MultiFill-1B] 极端回查全超时兜底：closePlan 暂以 markPrice(431.266259) 落库 CLOSED 后，15ms 迟到 7 条 WS 就地自愈校准 SQLite、trades.jsonl 与 Bark 推送', async (t) => {
  const h = setupLiveBnbHarness(t, { tradeListAvailable: false, queryAvgAvailable: false, coalesceMs: 60 })

  const opened = await h.plans.openPlan({
    symbol: 'BNBUSDC',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '1.01',
    stopLossPrice: 431.98,
    takeProfitPrice: 428.34,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v8',
    thesis: '回查全断由 WS 自愈',
  })
  await wait(80) // flush open push first

  h.setCloseQuote('431.266259', '431.92', '431.93')
  const tempClosed = await h.plans.closePlan({
    planId: opened.planId,
    type: 'MARKET',
    reason: '断网暂走 fallback 等待 WS 自愈',
  })
  // Temporarily holds unverified markPrice fallback before WS arrives
  assert.equal(tempClosed.status, 'CLOSED')
  assert.equal(tempClosed.avgExitPrice, 431.266259)
  assert.equal(tempClosed.realizedPnl, -0.400222)

  // 15ms later (within 60ms Bark coalesce window): 7 WS ORDER_TRADE_UPDATE frames arrive!
  const wsFrames = buildBnbWsPayloads(h.lastCloseOrderId, tempClosed.closeClientId)
  for (const frame of wsFrames) {
    const ev = parseUmStreamOrderEvent(frame, h.accountKey)!
    await h.plans.handleOrderEvent(ev)
  }
  await wait(100)

  const healed = h.plans.getPlan(opened.planId)!
  assert.equal(healed.avgExitPrice, 431.955743)
  assert.equal(healed.realizedPnl, -1.0966)
  assert.equal(healed.feeUsdt, 0.17451)
  assert.equal(healed.maeUsdt, -1.0966)

  const mirrored = readFileSync(join(h.dir, 'records', 'trades.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  assert.equal(mirrored[0].avgExitPrice, 431.955743)
  assert.equal(mirrored[0].realizedPnl, -1.0966)
  assert.equal(mirrored[0].feeUsdt, 0.17451)

  // Coalesced Bark push absorbed the 15ms-late WS self-heal and sent the real -1.2711 USDC!
  assert.equal(h.barkPushes.length, 2)
  assert.match(String(h.barkPushes[1].body), /431\.955743/)
  assert.match(String(h.barkPushes[1].body), /-1\.2711 USDC/)
})

test('[MultiFill-2, 3 & 4] SL 同毫秒双分片 (PARTIALLY_FILLED+FILLED) 完整累加 o.rp/o.n、ALGO_UPDATE 先关单后到手续费校准、以及丢前 6 片 WS 仅到末片 FILLED 仍按累计 o.ap 算准全量损益', async (t) => {
  const h = setupLiveBnbHarness(t, { tradeListAvailable: false, queryAvgAvailable: false, coalesceMs: 0 })

  // Case 2: Multi-slice STOP_MARKET (PARTIALLY_FILLED 0.50 + FILLED 0.51 = 1.01)
  const p2 = await h.plans.openPlan({
    symbol: 'BNBUSDC',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '1.01',
    stopLossPrice: 431.98,
    takeProfitPrice: 428.34,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v8',
    thesis: 'SL 同毫秒两笔分片',
  })
  const slAlgoId = Number(p2.slOrderId)

  // Slice 1: PARTIALLY_FILLED 0.50 @ 431.97 (rp = -0.55, fee = 0.086394)
  await h.plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: 1797604300000,
        o: {
          s: 'BNBUSDC',
          c: p2.slClientId,
          si: slAlgoId,
          i: 99001,
          S: 'BUY',
          o: 'MARKET',
          ot: 'STOP_MARKET',
          q: '1.01',
          ap: '431.97',
          sp: '431.98',
          x: 'TRADE',
          X: 'PARTIALLY_FILLED',
          l: '0.50',
          z: '0.50',
          L: '431.97',
          n: '0.086394',
          N: 'USDC',
          t: 880001,
          R: true,
          ps: 'SHORT',
          rp: '-0.55',
        },
      },
      h.accountKey,
    )!,
  )
  const midP2 = h.plans.getPlan(p2.planId)!
  assert.equal(midP2.status, 'PROTECTED', 'SL order still executing must not be torn down mid-millisecond')
  assert.equal(midP2.slOrderId, String(slAlgoId))
  assert.equal(midP2.closedQty, '0.5')

  // Slice 2: FILLED cumulative 1.01, slice 0.51 @ 431.99 -> authentic UM `o.ap` truncated to 5 decimals ("431.98010"), no `o.Z`!
  await h.plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: 1797604300000,
        o: {
          s: 'BNBUSDC',
          c: p2.slClientId,
          si: slAlgoId,
          i: 99001,
          S: 'BUY',
          o: 'MARKET',
          ot: 'STOP_MARKET',
          q: '1.01',
          ap: '431.98010',
          sp: '431.98',
          x: 'TRADE',
          X: 'FILLED',
          l: '0.51',
          z: '1.01',
          L: '431.99',
          n: '0.08812596',
          N: 'USDC',
          t: 880002,
          R: true,
          ps: 'SHORT',
          rp: '-0.5712',
        },
      },
      h.accountKey,
    )!,
  )
  const finP2 = h.plans.getPlan(p2.planId)!
  assert.equal(finP2.status, 'CLOSED')
  assert.equal(finP2.avgExitPrice, 431.980099)
  assert.equal(finP2.realizedPnl, -1.1212, 'Must sum both SL slices (-0.55 + -0.5712), never just last slice -0.5712')
  assert.equal(finP2.feeUsdt, 0.17452, 'Must sum both SL fees (0.086394 + 0.08812596)')
  h.markExchangeFlat(slAlgoId)

  // Case 3: ALGO_UPDATE / reconcile closes SL first with avgPrice='0' (stopPrice fallback 431.98) & fee=0, wiping slOrderId;
  // 5ms later ORDER_TRADE_UPDATE arrives with actual fill price 432.02 & fee 0.174536 -> upgrades CLOSED plan!
  const p3 = await h.plans.openPlan({
    symbol: 'BNBUSDC',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '1.01',
    stopLossPrice: 431.98,
    takeProfitPrice: 428.34,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v8',
    thesis: 'ALGO_UPDATE 早于 ORDER_TRADE_UPDATE',
  })
  const p3SlAlgoId = p3.slOrderId
  const p3SlCid = p3.slClientId
  await h.plans.handleOrderEvent({
    env: 'live',
    accountKey: h.accountKey,
    symbol: 'BNBUSDC',
    orderId: p3SlAlgoId,
    clientOrderId: p3SlCid,
    isAlgo: true,
    side: 'BUY',
    positionSide: 'SHORT',
    orderType: 'STOP_MARKET',
    status: 'FILLED',
    origQty: '1.01',
    executedQty: '1.01',
    avgPrice: '0',
    price: '0',
    stopPrice: '431.98',
    reduceOnly: true,
    realizedPnl: '0',
    feeUsdt: '0',
    eventTime: 1797604400000,
  })
  const preHealP3 = h.plans.getPlan(p3.planId)!
  assert.equal(preHealP3.status, 'CLOSED')
  assert.equal(preHealP3.slOrderId, '', 'slOrderId wiped on close')
  assert.equal(preHealP3.avgExitPrice, 431.98)
  assert.equal(preHealP3.feeUsdt, 0)

  // Late ORDER_TRADE_UPDATE referencing wiped algoId via o.si
  await h.plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: 1797604400005,
        o: {
          s: 'BNBUSDC',
          c: '',
          si: Number(p3SlAlgoId),
          i: 99002,
          S: 'BUY',
          o: 'MARKET',
          ot: 'STOP_MARKET',
          q: '1.01',
          ap: '432.02',
          sp: '431.98',
          x: 'TRADE',
          X: 'FILLED',
          l: '1.01',
          z: '1.01',
          L: '432.02',
          n: '0.17453608',
          N: 'USDC',
          t: 880003,
          R: true,
          ps: 'SHORT',
          rp: '-1.1615',
        },
      },
      h.accountKey,
    )!,
  )
  const postHealP3 = h.plans.getPlan(p3.planId)!
  assert.equal(postHealP3.avgExitPrice, 432.02)
  assert.equal(postHealP3.realizedPnl, -1.1615)
  assert.equal(postHealP3.feeUsdt, 0.174536)
  h.markExchangeFlat(Number(p3SlAlgoId))

  // Case 4: Dropped WS slices 1..6 — only 7th frame arrives (o.z='1.01', o.l='0.48', 5-dec o.ap='431.95574', o.rp='-0.5328', no o.Z)
  const p4 = await h.plans.openPlan({
    symbol: 'BNBUSDC',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '1.01',
    stopLossPrice: 431.98,
    takeProfitPrice: 428.34,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v8',
    thesis: 'WS 丢前6片仅到末片',
  })
  const p4SlAlgoId = Number(p4.slOrderId)
  const seventhFrameOnly = buildBnbWsPayloads(99003, p4.slClientId)[6]
  ;(seventhFrameOnly.o as any).si = p4SlAlgoId
  ;(seventhFrameOnly.o as any).ot = 'STOP_MARKET'
  const parsedSeventh = parseUmStreamOrderEvent(seventhFrameOnly, h.accountKey)!
  assert.equal(parsedSeventh.cumQuote, undefined, 'UM ORDER_TRADE_UPDATE must never fabricate o.Z / cumQuote')
  await h.plans.handleOrderEvent(parsedSeventh)
  const finP4 = h.plans.getPlan(p4.planId)!
  assert.equal(finP4.status, 'CLOSED')
  assert.equal(finP4.avgExitPrice, 431.95574)
  assert.equal(
    finP4.realizedPnl,
    -1.096597,
    'When earlier WS slices were dropped, must fall back to cumulative 5-dec o.ap over full 1.01 qty instead of partial 0.48 o.rp (-0.5328)',
  )
})

test('[MultiFill-5] 多腿变成本 (减仓 -> 加仓 -> 终态迟到均价升级) 保持第一腿锁定损益无污染，且 cumQuote/executedQty 直接折算均价', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-multileg-heal-'))
  mkdirSync(join(dir, 'strategies', 's-leg'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 's-leg', 'v1.md'), '# s-leg v1\n')
  const store = new Store(join(dir, 'assistant.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const uid = '99008877'
  store.bindUID('acct-leg', uid)
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      symbolWhitelist: ['ETHUSDC'],
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 50,
      maxSymbolExposureUsdt: 5000,
      maxTotalExposureUsdt: 5000,
      maxDailyLossUsdt: 100,
      cooldownMs: 0,
      workspacePath: dir,
    },
    { connected: true, uid },
  )

  const catalog = new NativeToolCatalog(allCatalogTools)
  let markPrice = '1400.00'
  let posQty = '0'
  let posEntry = '0'
  const algoOrders = new Map<number, any>()
  const regularOrders = new Map<number, any>()
  let nextAlgoId = 70001
  let nextOrdId = 80001
  let nextCloseCumQuote: string | undefined = '710.00000000' // Leg 1: 0.5 @ 1420 via cumQuote while avgPrice='0.00000'!
  let lastCloseOid = 0

  const api: Gateway & { ready?: boolean } = {
    account: 'acct-leg',
    ready: true,
    writable: true,
    catalog,
    async read(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: true }
      if (tool === 'futures_usds.getCurrentMultiAssetsMode') return { multiAssetsMargin: false }
      if (tool === 'futures_usds.futuresAccountBalanceV3') {
        return [{ asset: 'USDC', balance: '1000.00', availableBalance: '1000.00' }]
      }
      if (tool === 'futures_usds.positionInformationV3') {
        if (Number(posQty) > 0) {
          return [
            {
              symbol: 'ETHUSDC',
              positionSide: 'LONG',
              positionAmt: posQty,
              entryPrice: posEntry,
              markPrice,
              unRealizedProfit: '0',
              leverage: '3',
            },
          ]
        }
        return []
      }
      if (tool === 'futures_usds.currentAllOpenOrders') return []
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return [...algoOrders.values()]
      if (tool === 'futures_usds.getIncomeHistory') return []
      if (tool === 'futures_usds.symbolConfiguration') return [{ symbol: 'ETHUSDC', leverage: 3 }]
      if (tool === 'futures_usds.symbolOrderBookTicker') {
        return { symbol: 'ETHUSDC', bidPrice: markPrice, askPrice: markPrice, time: Date.now() }
      }
      if (tool === 'futures_usds.markPrice') {
        return { symbol: 'ETHUSDC', markPrice, time: Date.now() }
      }
      if (tool === 'futures_usds.queryOrder') {
        return regularOrders.get(Number(args.orderId)) || null
      }
      if (tool === 'futures_usds.exchangeInformation') {
        return {
          symbols: [
            {
              symbol: 'ETHUSDC',
              quoteAsset: 'USDC',
              marginAsset: 'USDC',
              filters: [
                { filterType: 'LOT_SIZE', stepSize: '0.01', minQty: '0.01' },
                { filterType: 'PRICE_FILTER', tickSize: '0.01' },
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
        const oid = nextOrdId++
        if (args.side === 'BUY') {
          const px = String(args.price || markPrice)
          const oldQ = Number(posQty)
          const addQ = Number(args.quantity)
          const newQ = Number((oldQ + addQ).toFixed(4))
          posEntry = oldQ > 0 ? ((oldQ * Number(posEntry) + addQ * Number(px)) / newQ).toFixed(6) : px
          posQty = String(newQ)
          const entryAck = {
            symbol: 'ETHUSDC',
            orderId: oid,
            clientOrderId: args.newClientOrderId,
            side: 'BUY',
            positionSide: 'LONG',
            type: args.type,
            status: 'FILLED',
            origQty: String(args.quantity),
            executedQty: String(args.quantity),
            avgPrice: px,
            price: px,
            updateTime: Date.now(),
          }
          regularOrders.set(oid, entryAck)
          return entryAck
        }
        // SELL reduce order
        lastCloseOid = oid
        const remQ = Math.max(0, Number((Number(posQty) - Number(args.quantity)).toFixed(4)))
        posQty = String(remQ)
        const closeAck = {
          symbol: 'ETHUSDC',
          orderId: oid,
          clientOrderId: args.newClientOrderId,
          side: 'SELL',
          positionSide: 'LONG',
          type: 'MARKET',
          status: 'FILLED',
          origQty: String(args.quantity),
          executedQty: String(args.quantity),
          avgPrice: '0.00000',
          ...(nextCloseCumQuote ? { cumQuote: nextCloseCumQuote } : { cumQuote: '0.00000' }),
          price: '0',
          updateTime: Date.now(),
        }
        regularOrders.set(oid, closeAck)
        return closeAck
      }
      if (tool === 'futures_usds.newAlgoOrder') {
        const aid = nextAlgoId++
        const algo = {
          algoId: aid,
          clientAlgoId: args.clientAlgoId,
          symbol: 'ETHUSDC',
          side: args.side,
          positionSide: 'LONG',
          type: args.type,
          algoStatus: 'NEW',
          quantity: String(args.quantity),
          actualQty: '0',
          actualPrice: '0',
          triggerPrice: String(args.triggerPrice),
          updateTime: Date.now(),
        }
        algoOrders.set(aid, algo)
        return algo
      }
      if (tool === 'futures_usds.cancelAlgoOrder') {
        algoOrders.delete(Number(args.algoId))
        return { algoId: Number(args.algoId), algoStatus: 'CANCELED' }
      }
      return {}
    },
  }

  const live = new LiveUmGateway(api, store, feeds, risk)
  const mirror = new WorkspaceMirror(store, () => risk.config.workspacePath)
  const plans = new TradePlanManager(store, risk, mirror, () => live)

  // Open 1.00 ETH @ 1400 -> Leg 1 closes 50% (0.50) where avgPrice='0.00000' but cumQuote='710.00' (exact 1420 -> +10 USDC)
  const opened = await plans.openPlan({
    symbol: 'ETHUSDC',
    side: 'LONG',
    entryType: 'LIMIT',
    entryPrice: 1400,
    quantity: '1.00',
    stopLossPrice: 1380,
    strategyId: 's-leg',
    thesis: 'Multi-leg cumQuote + late WS upgrade',
  })
  markPrice = '1415.00'
  const afterLeg1 = await plans.closePlan({ planId: opened.planId, closePct: 50 })
  assert.equal(afterLeg1.avgExitPrice, 1420, 'normalizeOrder must derive 1420 from cumQuote 710 / 0.50')
  assert.equal(afterLeg1.realizedPnl, 10, 'Leg 1 locked PnL = (1420 - 1400) * 0.50 = +10')

  // Scale in +0.50 @ 1440 -> remaining 1.00 open has Markovian avgEntryPrice = (0.5*1400 + 0.5*1440)/1.0 = 1420
  markPrice = '1440.00'
  const afterAdd = await plans.addPlan({
    planId: opened.planId,
    entryType: 'LIMIT',
    entryPrice: 1440,
    quantity: '0.50',
    stopLossPrice: 1405,
  })
  assert.equal(afterAdd.avgEntryPrice, 1420)

  // Leg 2 closes full 1.00 while BOTH avgPrice='0' and cumQuote='0' (temporary fallback markPrice=1450 -> temp Leg 2 PnL +30, total +40)
  nextCloseCumQuote = undefined
  markPrice = '1450.00'
  const tempClosed = await plans.closePlan({ planId: opened.planId })
  assert.equal(tempClosed.status, 'CLOSED')
  assert.equal(tempClosed.realizedPnl, 40)

  // Late WS upgrades Leg 2's fill price from unverified 1450 -> verified 1460 (Leg 2 PnL = (1460 - 1420)*1.00 = +40, total = 10 + 40 = +50;
  // total avgExitPrice across 1.50 closed = (0.50*1420 + 1.00*1460) / 1.50 = 2170 / 1.50 = 1446.666667)
  await plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: Date.now(),
        o: {
          s: 'ETHUSDC',
          c: tempClosed.closeClientId,
          i: lastCloseOid,
          S: 'SELL',
          o: 'MARKET',
          q: '1.00',
          ap: '1460.00',
          x: 'TRADE',
          X: 'FILLED',
          l: '1.00',
          z: '1.00',
          L: '1460.00',
          n: '0.584',
          N: 'USDC',
          t: 990099,
          R: true,
          ps: 'LONG',
          rp: '40.00',
        },
      },
      `live:uid:${uid}`,
    )!,
  )

  const healed = plans.getPlan(opened.planId)!
  assert.equal(healed.realizedPnl, 50, 'Leg 1 (+10) + upgraded Leg 2 (+40) = +50 exact without cross-leg distortion')
  assert.equal(healed.avgExitPrice, 1446.666667)
  assert.equal(healed.feeUsdt, 0.584)
})

test('[MultiFill-6] 撤换已部分成交的在途 LIMIT 平仓单 (closePlan 改单 / addPlan 清理 / 看门狗削峰 / 紧急平仓)：迟到 WS 零二次累加平仓量与损益', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-rotated-limit-close-'))
  mkdirSync(join(dir, 'strategies', 's-rot'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 's-rot', 'v1.md'), '# s-rot v1\n')
  const store = new Store(join(dir, 'assistant.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const uid = '77889900'
  store.bindUID('acct-rot', uid)
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      symbolWhitelist: ['BNBUSDC', 'ETHUSDC'],
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 50,
      maxSymbolExposureUsdt: 5000,
      maxTotalExposureUsdt: 5000,
      maxDailyLossUsdt: 100,
      aiDecisionTimeoutSec: 60,
      cooldownMs: 0,
      workspacePath: dir,
    },
    { connected: true, uid },
  )

  const catalog = new NativeToolCatalog(allCatalogTools)
  let bnbMark = '430.00'
  let bnbPosAmt = '0'
  let bnbEntry = '430.87'
  const algoOrders = new Map<number, any>()
  const regularOrders = new Map<number, any>()
  const byClientId = new Map<string, number>()
  let nextAlgoId = 91001
  let nextOrdId = 92001

  const api: Gateway & { ready?: boolean } = {
    account: 'acct-rot',
    ready: true,
    writable: true,
    catalog,
    async read(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: true }
      if (tool === 'futures_usds.getCurrentMultiAssetsMode') return { multiAssetsMargin: false }
      if (tool === 'futures_usds.futuresAccountBalanceV3') {
        return [{ asset: 'USDC', balance: '2000.00', availableBalance: '2000.00' }]
      }
      if (tool === 'futures_usds.positionInformationV3') {
        if (Number(bnbPosAmt) !== 0 && (!args.symbol || args.symbol === 'BNBUSDC')) {
          return [
            {
              symbol: 'BNBUSDC',
              positionSide: 'SHORT',
              positionAmt: bnbPosAmt,
              entryPrice: bnbEntry,
              markPrice: bnbMark,
              unRealizedProfit: '0',
              leverage: '5',
            },
          ]
        }
        return []
      }
      if (tool === 'futures_usds.currentAllOpenOrders') {
        return [...regularOrders.values()].filter((o) => ['NEW', 'PARTIALLY_FILLED'].includes(o.status))
      }
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return [...algoOrders.values()]
      if (tool === 'futures_usds.getIncomeHistory') return []
      if (tool === 'futures_usds.symbolConfiguration') return [{ symbol: 'BNBUSDC', leverage: 5 }]
      if (tool === 'futures_usds.symbolOrderBookTicker') {
        return { symbol: 'BNBUSDC', bidPrice: bnbMark, askPrice: bnbMark, time: Date.now() }
      }
      if (tool === 'futures_usds.markPrice') return { symbol: 'BNBUSDC', markPrice: bnbMark, time: Date.now() }
      if (tool === 'futures_usds.queryOrder') {
        const id = args.orderId ? Number(args.orderId) : byClientId.get(String(args.origClientOrderId || ''))
        return id ? regularOrders.get(id) || null : null
      }
      if (tool === 'futures_usds.queryAlgoOrder') return algoOrders.get(Number(args.algoId)) || null
      if (tool === 'futures_usds.exchangeInformation') {
        return {
          symbols: [
            {
              symbol: 'BNBUSDC',
              quoteAsset: 'USDC',
              marginAsset: 'USDC',
              filters: [
                { filterType: 'LOT_SIZE', stepSize: '0.01', minQty: '0.01' },
                { filterType: 'PRICE_FILTER', tickSize: '0.01' },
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
        const oid = nextOrdId++
        const cid = String(args.newClientOrderId)
        byClientId.set(cid, oid)
        if (args.side === 'SELL' && args.positionSide === 'SHORT') {
          const px = String(args.price || bnbMark)
          const prevAbs = Math.abs(Number(bnbPosAmt))
          const addQ = Number(args.quantity)
          const nextAbs = Number((prevAbs + addQ).toFixed(4))
          bnbEntry = prevAbs > 0 ? ((prevAbs * Number(bnbEntry) + addQ * Number(px)) / nextAbs).toFixed(6) : px
          bnbPosAmt = String(-nextAbs)
          const ord = {
            symbol: 'BNBUSDC',
            orderId: oid,
            clientOrderId: cid,
            side: 'SELL',
            positionSide: 'SHORT',
            type: args.type,
            status: 'FILLED',
            origQty: String(args.quantity),
            executedQty: String(args.quantity),
            avgPrice: px,
            price: px,
            updateTime: Date.now(),
          }
          regularOrders.set(oid, ord)
          return ord
        }
        // BUY reduce order: LIMIT stays working ('NEW') initially; MARKET fills immediately
        if (args.type === 'LIMIT') {
          const ord = {
            symbol: 'BNBUSDC',
            orderId: oid,
            clientOrderId: cid,
            side: 'BUY',
            positionSide: 'SHORT',
            type: 'LIMIT',
            status: 'NEW',
            origQty: String(args.quantity),
            executedQty: '0',
            avgPrice: '0',
            price: String(args.price),
            updateTime: Date.now(),
          }
          regularOrders.set(oid, ord)
          return ord
        }
        const remAbs = Math.max(0, Number((Math.abs(Number(bnbPosAmt)) - Number(args.quantity)).toFixed(4)))
        bnbPosAmt = remAbs > 0 ? String(-remAbs) : '0'
        const mktOrd = {
          symbol: 'BNBUSDC',
          orderId: oid,
          clientOrderId: cid,
          side: 'BUY',
          positionSide: 'SHORT',
          type: 'MARKET',
          status: 'FILLED',
          origQty: String(args.quantity),
          executedQty: String(args.quantity),
          avgPrice: bnbMark,
          price: '0',
          updateTime: Date.now(),
        }
        regularOrders.set(oid, mktOrd)
        return mktOrd
      }
      if (tool === 'futures_usds.cancelOrder') {
        const id = args.orderId ? Number(args.orderId) : byClientId.get(String(args.origClientOrderId || ''))
        const existing = id ? regularOrders.get(id) : null
        if (!existing) throw Object.assign(new Error('Unknown order sent.'), { code: '-2011' })
        const canceled = { ...existing, status: 'CANCELED', updateTime: Date.now() }
        regularOrders.set(existing.orderId, canceled)
        return canceled
      }
      if (tool === 'futures_usds.newAlgoOrder') {
        const aid = nextAlgoId++
        const algo = {
          algoId: aid,
          clientAlgoId: args.clientAlgoId,
          symbol: 'BNBUSDC',
          side: args.side,
          positionSide: 'SHORT',
          type: args.type,
          algoStatus: 'NEW',
          quantity: String(args.quantity),
          actualQty: '0',
          actualPrice: '0',
          triggerPrice: String(args.triggerPrice),
          updateTime: Date.now(),
        }
        algoOrders.set(aid, algo)
        return algo
      }
      if (tool === 'futures_usds.cancelAlgoOrder') {
        algoOrders.delete(Number(args.algoId))
        return { algoId: Number(args.algoId), algoStatus: 'CANCELED' }
      }
      return {}
    },
  }

  const live = new LiveUmGateway(api, store, feeds, risk)
  const mirror = new WorkspaceMirror(store, () => risk.config.workspacePath)
  const plans = new TradePlanManager(store, risk, mirror, () => live)
  const accountKey = `live:uid:${uid}`

  // Open 1.00 BNB SHORT @ 430.87
  const opened = await plans.openPlan({
    symbol: 'BNBUSDC',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '1.00',
    stopLossPrice: 435.0,
    strategyId: 's-rot',
    thesis: 'Partial LIMIT close rotation test',
  })

  // 6A: Place LIMIT close #1 for 1.00 @ 429.87 -> partially fills 0.40 @ 429.87 on exchange while WS lags ->
  // immediately call closePlan(LIMIT @ 428.87) to re-price remaining 0.60!
  const afterLim1 = await plans.closePlan({ planId: opened.planId, type: 'LIMIT', price: 429.87 })
  const lim1Cid = afterLim1.closeClientId
  const lim1Oid = Number(afterLim1.closeOrderId)
  regularOrders.set(lim1Oid, {
    ...regularOrders.get(lim1Oid),
    status: 'PARTIALLY_FILLED',
    executedQty: '0.40',
    avgPrice: '429.87',
    cumQuote: '171.94800',
  })
  bnbPosAmt = '-0.60'

  const afterLim2 = await plans.closePlan({ planId: opened.planId, type: 'LIMIT', price: 428.87 })
  const lim2Cid = afterLim2.closeClientId
  const lim2Oid = Number(afterLim2.closeOrderId)
  assert.notEqual(lim2Cid, lim1Cid)
  assert.equal(afterLim2.closedQty, '0.4')
  assert.equal(afterLim2.realizedPnl, 0.4, '(430.87 - 429.87) * 0.40 = +0.40')

  // Delayed WS ORDER_TRADE_UPDATE for rotated LIMIT close #1 arrives! Must NOT double-count closedQty or realizedPnl!
  await plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: Date.now(),
        o: {
          s: 'BNBUSDC',
          c: lim1Cid,
          i: lim1Oid,
          S: 'BUY',
          o: 'LIMIT',
          q: '1.00',
          p: '429.87',
          ap: '429.87000',
          x: 'TRADE',
          X: 'PARTIALLY_FILLED',
          l: '0.40',
          z: '0.40',
          L: '429.87',
          n: '0.0343896',
          N: 'USDC',
          t: 770001,
          R: true,
          ps: 'SHORT',
          rp: '0.40',
        },
      },
      accountKey,
    )!,
  )
  const afterLateWs1 = plans.getPlan(opened.planId)!
  assert.equal(afterLateWs1.closedQty, '0.4', 'Late WS on rotated LIMIT close #1 must not double-count 0.40')
  assert.equal(afterLateWs1.realizedPnl, 0.4, 'Late WS on rotated LIMIT close #1 must not double-count +0.40 PnL')
  assert.equal(afterLateWs1.feeUsdt, 0.03439, 'Late WS commission on rotated LIMIT close #1 is still claimed once')

  // 6B: LIMIT close #2 partially fills 0.20 @ 428.87 (+0.40 PnL) and expires/cancels on exchange before WS arrives ->
  // addPlan(+0.40 @ 430.87) settles & clears closeClientId -> delayed WS for LIMIT close #2 arrives!
  regularOrders.set(lim2Oid, {
    ...regularOrders.get(lim2Oid),
    status: 'EXPIRED',
    executedQty: '0.20',
    avgPrice: '428.87',
    cumQuote: '85.77400',
  })
  bnbPosAmt = '-0.40'
  bnbMark = '430.87'
  const afterAdd = await plans.addPlan({
    planId: opened.planId,
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '0.40',
    stopLossPrice: 435.0,
  })
  assert.equal(afterAdd.closedQty, '0.6')
  assert.equal(afterAdd.realizedPnl, 0.8, '0.40 + (430.87 - 428.87)*0.20 = +0.80')

  await plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: Date.now(),
        o: {
          s: 'BNBUSDC',
          c: lim2Cid,
          i: lim2Oid,
          S: 'BUY',
          o: 'LIMIT',
          q: '0.60',
          p: '428.87',
          ap: '428.87000',
          x: 'TRADE',
          X: 'PARTIALLY_FILLED',
          l: '0.20',
          z: '0.20',
          L: '428.87',
          n: '0.0171548',
          N: 'USDC',
          t: 770002,
          R: true,
          ps: 'SHORT',
          rp: '0.40',
        },
      },
      accountKey,
    )!,
  )
  const afterLateWs2 = plans.getPlan(opened.planId)!
  assert.equal(afterLateWs2.closedQty, '0.6', 'Late WS after addPlan close-cleanup must not double-count 0.20')
  assert.equal(afterLateWs2.realizedPnl, 0.8, 'Late WS after addPlan close-cleanup must not double-count +0.40 PnL')
  assert.equal(afterLateWs2.feeUsdt, 0.051545, 'Order 1 (0.034390) + Order 2 (0.017155) = 0.051545')

  // 6C: Watchdog expiry cleanup of a partially-filled LIMIT close #3 (0.20 @ 429.87 -> +0.20 PnL), followed by late WS!
  const afterLim3 = await plans.closePlan({ planId: opened.planId, type: 'LIMIT', price: 429.87 })
  const lim3Cid = afterLim3.closeClientId
  const lim3Oid = Number(afterLim3.closeOrderId)
  regularOrders.set(lim3Oid, {
    ...regularOrders.get(lim3Oid),
    status: 'PARTIALLY_FILLED',
    executedQty: '0.20',
    avgPrice: '429.87',
    cumQuote: '85.97400',
  })
  bnbPosAmt = '-0.60'
  store.db
    .prepare(`UPDATE quant_plans SET risk_decision_deadline_at=?, risk_breach_reason='TEST_BREACH' WHERE plan_id=?`)
    .run(Date.now() - 1000, opened.planId)
  await (plans as any).enforceExpiredRiskWatchdog(opened.planId, live, Date.now())

  const afterWd = plans.getPlan(opened.planId)!
  assert.equal(afterWd.closeClientId, '')
  assert.equal(afterWd.closedQty, '0.8')
  assert.equal(afterWd.realizedPnl, 1, '0.80 + (430.87 - 429.87)*0.20 = +1.00')

  await plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: Date.now(),
        o: {
          s: 'BNBUSDC',
          c: lim3Cid,
          i: lim3Oid,
          S: 'BUY',
          o: 'LIMIT',
          q: '0.80',
          p: '429.87',
          ap: '429.87000',
          x: 'TRADE',
          X: 'PARTIALLY_FILLED',
          l: '0.20',
          z: '0.20',
          L: '429.87',
          n: '0.0171948',
          N: 'USDC',
          t: 770003,
          R: true,
          ps: 'SHORT',
          rp: '0.20',
        },
      },
      accountKey,
    )!,
  )
  const afterLateWs3 = plans.getPlan(opened.planId)!
  assert.equal(afterLateWs3.closedQty, '0.8', 'Late WS after watchdog close-cleanup must not double-count 0.20')
  assert.equal(afterLateWs3.realizedPnl, 1, 'Late WS after watchdog close-cleanup must not double-count +0.20 PnL')

  // 6D: retryEmergencyClose cancels partially-filled LIMIT close #4 (0.20 @ 429.87 -> +0.20 PnL), flattens remaining 0.40 @ 430.87 (0 PnL),
  // and delayed WS for LIMIT close #4 arrives after plan is CLOSED!
  const afterLim4 = await plans.closePlan({ planId: opened.planId, type: 'LIMIT', price: 429.87 })
  const lim4Cid = afterLim4.closeClientId
  const lim4Oid = Number(afterLim4.closeOrderId)
  regularOrders.set(lim4Oid, {
    ...regularOrders.get(lim4Oid),
    status: 'PARTIALLY_FILLED',
    executedQty: '0.20',
    avgPrice: '429.87',
    cumQuote: '85.97400',
  })
  bnbPosAmt = '-0.40'
  bnbMark = '430.87'
  store.db.prepare(`UPDATE quant_plans SET status='EMERGENCY_CLOSING' WHERE plan_id=?`).run(opened.planId)
  await (plans as any).retryEmergencyClose(opened.planId, live, false)

  const afterEmg = plans.getPlan(opened.planId)!
  assert.equal(afterEmg.status, 'CLOSED')
  assert.equal(afterEmg.closedQty, '1.4')
  assert.equal(afterEmg.realizedPnl, 1.2, '1.00 + 0.20 (from lim4) + 0 (from emg 0.40 @ 430.87) = +1.20')

  await plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: Date.now(),
        o: {
          s: 'BNBUSDC',
          c: lim4Cid,
          i: lim4Oid,
          S: 'BUY',
          o: 'LIMIT',
          q: '0.60',
          p: '429.87',
          ap: '429.87000',
          x: 'TRADE',
          X: 'PARTIALLY_FILLED',
          l: '0.20',
          z: '0.20',
          L: '429.87',
          n: '0.0171948',
          N: 'USDC',
          t: 770004,
          R: true,
          ps: 'SHORT',
          rp: '0.20',
        },
      },
      accountKey,
    )!,
  )
  const afterLateWs4 = plans.getPlan(opened.planId)!
  assert.equal(afterLateWs4.closedQty, '1.4', 'Late WS after retryEmergencyClose must not alter closedQty')
  assert.equal(afterLateWs4.realizedPnl, 1.2, 'Late WS after retryEmergencyClose must not double-count +0.20 PnL')
})

test('[MultiFill-7] accountTradeList limit=1000 且分片未收齐 (totQty < executedQty) 时严禁分子分母错配或锁死均价，自动回退 queryOrder 或 WS 自愈', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-partial-tradelist-'))
  mkdirSync(join(dir, 'strategies', 's-ptl'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 's-ptl', 'v1.md'), '# s-ptl\n')
  const store = new Store(join(dir, 'assistant.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const uid = '55667788'
  store.bindUID('acct-ptl', uid)
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      symbolWhitelist: ['BNBUSDC'],
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 50,
      maxSymbolExposureUsdt: 5000,
      maxTotalExposureUsdt: 5000,
      maxDailyLossUsdt: 100,
      cooldownMs: 0,
      workspacePath: dir,
    },
    { connected: true, uid },
  )

  const catalog = new NativeToolCatalog(allCatalogTools)
  let markPrice = '431.266259'
  let posAmt = '0'
  let queryHasCumQuote = true
  let observedTradeListLimit = 0
  const algoOrders = new Map<number, any>()
  const regularOrders = new Map<number, any>()
  let nextOrdId = 65001

  const api: Gateway & { ready?: boolean } = {
    account: 'acct-ptl',
    ready: true,
    writable: true,
    catalog,
    async read(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: true }
      if (tool === 'futures_usds.getCurrentMultiAssetsMode') return { multiAssetsMargin: false }
      if (tool === 'futures_usds.futuresAccountBalanceV3') {
        return [{ asset: 'USDC', balance: '1000.00', availableBalance: '1000.00' }]
      }
      if (tool === 'futures_usds.positionInformationV3') {
        if (Number(posAmt) !== 0) {
          return [
            {
              symbol: 'BNBUSDC',
              positionSide: 'SHORT',
              positionAmt: posAmt,
              entryPrice: '430.87',
              markPrice,
              unRealizedProfit: '0',
              leverage: '5',
            },
          ]
        }
        return []
      }
      if (tool === 'futures_usds.currentAllOpenOrders') return []
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return [...algoOrders.values()]
      if (tool === 'futures_usds.getIncomeHistory') return []
      if (tool === 'futures_usds.symbolConfiguration') return [{ symbol: 'BNBUSDC', leverage: 5 }]
      if (tool === 'futures_usds.symbolOrderBookTicker') {
        return { symbol: 'BNBUSDC', bidPrice: '431.92', askPrice: '431.93', time: Date.now() }
      }
      if (tool === 'futures_usds.markPrice') return { symbol: 'BNBUSDC', markPrice, time: Date.now() }
      if (tool === 'futures_usds.accountTradeList') {
        observedTradeListLimit = Number(args.limit || 0)
        // Return ONLY first 3 of 7 slices (totQty = 0.47 < executedQty = 1.01, totQuote = 203.0073)!
        return BNB_SEVEN_FILLS.slice(0, 3).map((f) => ({
          symbol: 'BNBUSDC',
          id: f.id,
          orderId: args.orderId,
          side: 'BUY',
          price: f.price,
          qty: f.qty,
          realizedPnl: f.realizedPnl,
          quoteQty: f.quoteQty,
          commission: f.commission,
          commissionAsset: 'USDC',
          time: 1797604217687,
          positionSide: 'SHORT',
        }))
      }
      if (tool === 'futures_usds.queryOrder') {
        const ord = regularOrders.get(Number(args.orderId))
        if (!ord) return null
        return queryHasCumQuote ? { ...ord, avgPrice: '431.95574', cumQuote: '436.27530' } : ord
      }
      if (tool === 'futures_usds.exchangeInformation') {
        return {
          symbols: [
            {
              symbol: 'BNBUSDC',
              quoteAsset: 'USDC',
              marginAsset: 'USDC',
              filters: [
                { filterType: 'LOT_SIZE', stepSize: '0.01', minQty: '0.01' },
                { filterType: 'PRICE_FILTER', tickSize: '0.01' },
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
        const oid = nextOrdId++
        if (args.side === 'SELL') {
          posAmt = '-1.01'
          const ord = {
            symbol: 'BNBUSDC',
            orderId: oid,
            clientOrderId: args.newClientOrderId,
            side: 'SELL',
            positionSide: 'SHORT',
            type: 'LIMIT',
            status: 'FILLED',
            origQty: '1.01',
            executedQty: '1.01',
            avgPrice: '430.87',
            price: '430.87',
            updateTime: Date.now(),
          }
          regularOrders.set(oid, ord)
          return ord
        }
        posAmt = '0'
        const closeOrd = {
          symbol: 'BNBUSDC',
          orderId: oid,
          clientOrderId: args.newClientOrderId,
          side: 'BUY',
          positionSide: 'SHORT',
          type: 'MARKET',
          status: 'FILLED',
          origQty: '1.01',
          executedQty: '1.01',
          avgPrice: '0.00000',
          cumQuote: '0.00000',
          price: '0',
          updateTime: Date.now(),
        }
        regularOrders.set(oid, closeOrd)
        return closeOrd
      }
      if (tool === 'futures_usds.newAlgoOrder') {
        const aid = nextOrdId++
        const algo = {
          algoId: aid,
          clientAlgoId: args.clientAlgoId,
          symbol: 'BNBUSDC',
          side: args.side,
          positionSide: 'SHORT',
          type: args.type,
          algoStatus: 'NEW',
          quantity: String(args.quantity),
          actualQty: '0',
          actualPrice: '0',
          triggerPrice: String(args.triggerPrice),
          updateTime: Date.now(),
        }
        algoOrders.set(aid, algo)
        return algo
      }
      if (tool === 'futures_usds.cancelAlgoOrder') {
        algoOrders.delete(Number(args.algoId))
        return { algoId: Number(args.algoId), algoStatus: 'CANCELED' }
      }
      return {}
    },
  }

  const live = new LiveUmGateway(api, store, feeds, risk)
  const mirror = new WorkspaceMirror(store, () => risk.config.workspacePath)
  const plans = new TradePlanManager(store, risk, mirror, () => live)
  const accountKey = `live:uid:${uid}`

  // 7A: Incomplete accountTradeList (0.47 < 1.01) falls through to queryOrder (cumQuote='436.27530') -> exact 431.955743!
  const pA = await plans.openPlan({
    symbol: 'BNBUSDC',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '1.01',
    stopLossPrice: 435.0,
    strategyId: 's-ptl',
    thesis: 'Partial tradeList fallback to queryOrder',
  })
  const closedA = await plans.closePlan({ planId: pA.planId, type: 'MARKET' })
  assert.equal(observedTradeListLimit, 1000, 'accountTradeList must request limit=1000')
  assert.equal(closedA.avgExitPrice, 431.955743, 'Must NEVER divide partial 203.0073 cumQuote by full 1.01 executedQty')
  assert.equal(closedA.realizedPnl, -1.0966)

  // 7B: Incomplete accountTradeList (0.47 < 1.01) AND queryOrder avgPrice=0 -> leaves price_verified=0 so 7 WS frames heal to 431.955743!
  queryHasCumQuote = false
  const pB = await plans.openPlan({
    symbol: 'BNBUSDC',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '1.01',
    stopLossPrice: 435.0,
    strategyId: 's-ptl',
    thesis: 'Partial tradeList + queryOrder=0 healed by WS',
  })
  const tempB = await plans.closePlan({ planId: pB.planId, type: 'MARKET' })
  assert.equal(tempB.avgExitPrice, 431.266259, 'Temporary markPrice fallback with price_verified=0')
  for (const frame of buildBnbWsPayloads(Number(tempB.closeOrderId), tempB.closeClientId)) {
    await plans.handleOrderEvent(parseUmStreamOrderEvent(frame, accountKey)!)
  }
  const healedB = plans.getPlan(pB.planId)!
  assert.equal(healedB.avgExitPrice, 431.955743)
  assert.equal(healedB.realizedPnl, -1.0966)
  assert.equal(healedB.feeUsdt, 0.17451)
})

test('[MultiFill-8] Migration #3 边界：v2 停机升级瞬间存在分批减仓 + 第二笔 PARTIALLY_FILLED 在途单，按子单自身 cum_quote/exec_qty 独立回填 credited_pnl 零漏算', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mig3-inflight-'))
  mkdirSync(join(dir, 'strategies', 's-mig'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 's-mig', 'v1.md'), '# s-mig\n')
  const store = new Store(join(dir, 'assistant.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const uid = '33445566'
  store.bindUID('acct-mig', uid)
  const accountKey = `live:uid:${uid}`
  const now = Date.now()

  // Seed authentic v2 schema BEFORE TradePlanManager runs Migration #3 (`v2 -> v3`)!
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS crypto_schema_versions (component TEXT PRIMARY KEY, version INTEGER NOT NULL);
    INSERT INTO crypto_schema_versions (component, version) VALUES ('plans', 2);

    CREATE TABLE quant_plans (
      plan_id TEXT PRIMARY KEY,
      env TEXT NOT NULL,
      account_key TEXT NOT NULL,
      session_id TEXT NOT NULL,
      manager_session_id TEXT NOT NULL DEFAULT '',
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      leverage INTEGER NOT NULL,
      hedge_mode INTEGER NOT NULL,
      status TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      entry_price REAL,
      target_qty TEXT NOT NULL,
      filled_qty TEXT NOT NULL DEFAULT '0',
      closed_qty TEXT NOT NULL DEFAULT '0',
      avg_entry_price REAL NOT NULL DEFAULT 0,
      avg_exit_price REAL NOT NULL DEFAULT 0,
      stop_loss_price REAL NOT NULL,
      take_profit_price REAL,
      entry_client_id TEXT UNIQUE NOT NULL,
      entry_order_id TEXT NOT NULL DEFAULT '',
      entry_base_filled_qty TEXT NOT NULL DEFAULT '0',
      entry_base_open_qty TEXT NOT NULL DEFAULT '0',
      entry_base_avg_price REAL NOT NULL DEFAULT 0,
      entry_order_exec_qty TEXT NOT NULL DEFAULT '0',
      entry_order_avg_price REAL NOT NULL DEFAULT 0,
      entry_order_fee_usdt REAL NOT NULL DEFAULT 0,
      sl_client_id TEXT NOT NULL DEFAULT '',
      sl_order_id TEXT NOT NULL DEFAULT '',
      sl_covered_qty TEXT NOT NULL DEFAULT '0',
      tp_client_id TEXT NOT NULL DEFAULT '',
      tp_order_id TEXT NOT NULL DEFAULT '',
      tp_covered_qty TEXT NOT NULL DEFAULT '0',
      close_client_id TEXT NOT NULL DEFAULT '',
      close_order_id TEXT NOT NULL DEFAULT '',
      close_filled_qty TEXT NOT NULL DEFAULT '0',
      close_base_closed_qty TEXT NOT NULL DEFAULT '0',
      close_base_avg_exit_price REAL NOT NULL DEFAULT 0,
      close_fee_usdt REAL NOT NULL DEFAULT 0,
      pending_cancel_orders TEXT NOT NULL DEFAULT '[]',
      reconcile_misses INTEGER NOT NULL DEFAULT 0,
      unfilled_timeout_sec INTEGER NOT NULL DEFAULT 1800,
      expires_at INTEGER,
      wake_on_fill INTEGER NOT NULL DEFAULT 1,
      strategy_id TEXT NOT NULL,
      strategy_version TEXT NOT NULL,
      strategy_hash TEXT NOT NULL,
      memory_hash TEXT NOT NULL,
      model_id TEXT NOT NULL,
      thesis TEXT NOT NULL,
      market_snapshot TEXT NOT NULL,
      realized_pnl REAL NOT NULL DEFAULT 0,
      fee_usdt REAL NOT NULL DEFAULT 0,
      mfe_usdt REAL NOT NULL DEFAULT 0,
      mae_usdt REAL NOT NULL DEFAULT 0,
      close_reason TEXT NOT NULL DEFAULT '',
      closed_day TEXT NOT NULL DEFAULT '',
      closed_at INTEGER,
      last_error TEXT NOT NULL DEFAULT '',
      last_protected_at INTEGER NOT NULL DEFAULT 0,
      last_exposure_add_at INTEGER NOT NULL DEFAULT 0,
      risk_decision_deadline_at INTEGER NOT NULL DEFAULT 0,
      risk_breach_reason TEXT NOT NULL DEFAULT '',
      cost_verify_pending INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE quant_plan_orders (
      account_key TEXT NOT NULL,
      client_order_id TEXT NOT NULL,
      order_id TEXT NOT NULL DEFAULT '',
      plan_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      role TEXT NOT NULL,
      side TEXT NOT NULL,
      orig_qty TEXT NOT NULL DEFAULT '0',
      exec_qty TEXT NOT NULL DEFAULT '0',
      cum_quote TEXT NOT NULL DEFAULT '0',
      fee_usdt REAL NOT NULL DEFAULT 0,
      netted_qty TEXT NOT NULL DEFAULT '0',
      status TEXT NOT NULL DEFAULT 'NEW',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account_key, client_order_id)
    );
  `)

  // Plan: 1.00 ETH LONG @ 1000. Leg 1 (TRIM) closed 0.50 @ 1020 (+10). Leg 2 (CLOSE) is PARTIALLY_FILLED 0.20/0.50 @ 1030 (+6).
  // Total pre-upgrade closed_qty = '0.7', avg_exit_price = 716/0.7 = 1022.857143, realized_pnl = 16!
  store.db
    .prepare(
      `INSERT INTO quant_plans (
         plan_id, env, account_key, session_id, symbol, side, leverage, hedge_mode, status,
         entry_type, entry_price, target_qty, filled_qty, closed_qty, avg_entry_price, avg_exit_price,
         stop_loss_price, entry_client_id, entry_order_id, entry_order_exec_qty, entry_order_avg_price,
         sl_client_id, sl_order_id, sl_covered_qty, close_client_id, close_order_id, close_filled_qty,
         close_base_closed_qty, close_base_avg_exit_price, strategy_id, strategy_version, strategy_hash,
         memory_hash, model_id, thesis, market_snapshot, realized_pnl, fee_usdt, created_at, updated_at
       ) VALUES (
         'plan_mig_v2', 'live', ?, 'sess1', 'ETHUSDC', 'LONG', 3, 1, 'PROTECTED',
         'LIMIT', 1000, '1', '1', '0.7', 1000, 1022.857143,
         980, 'dshENT_m', '5001', '1', 1000,
         'dshSL_m', '5002', '0.3', 'dshCLS_leg2', '5004', '0.2',
         '0.5', 1020, 's-mig', 'v1', 'h1', 'h2', 'm1', 'mig test', '{}', 16, 0, ?, ?
       )`,
    )
    .run(accountKey, now, now)

  const insOrd = store.db.prepare(
    `INSERT INTO quant_plan_orders (
       account_key, client_order_id, order_id, plan_id, symbol, role, side,
       orig_qty, exec_qty, cum_quote, fee_usdt, netted_qty, status, created_at, updated_at
     ) VALUES (?, ?, ?, 'plan_mig_v2', 'ETHUSDC', ?, ?, ?, ?, ?, 0, '0', ?, ?, ?)`,
  )
  insOrd.run(accountKey, 'dshENT_m', '5001', 'ENTRY', 'BUY', '1', '1', '1000.00000000', 'FILLED', now, now)
  insOrd.run(accountKey, 'dshTRM_leg1', '5003', 'TRIM', 'SELL', '0.5', '0.5', '510.00000000', 'FILLED', now, now)
  insOrd.run(accountKey, 'dshCLS_leg2', '5004', 'CLOSE', 'SELL', '0.5', '0.2', '206.00000000', 'PARTIALLY_FILLED', now, now)

  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    { mode: 'live', symbolWhitelist: ['ETHUSDC'], maxLeverage: 5, workspacePath: dir },
    { connected: true, uid },
  )
  const catalog = new NativeToolCatalog(allCatalogTools)
  const api: Gateway & { ready?: boolean } = {
    account: 'acct-mig',
    ready: true,
    writable: true,
    catalog,
    async read() {
      return []
    },
    async invoke(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.cancelAlgoOrder') return { algoId: Number(args.algoId), algoStatus: 'CANCELED' }
      return {}
    },
  }
  const live = new LiveUmGateway(api, store, feeds, risk)
  const mirror = new WorkspaceMirror(store, () => risk.config.workspacePath)
  // Triggers Migration #3 (`v2 -> v3`)!
  const plans = new TradePlanManager(store, risk, mirror, () => live)

  const leg1Row = store.db
    .prepare(`SELECT credited_qty, credited_pnl FROM quant_plan_orders WHERE client_order_id='dshTRM_leg1'`)
    .get() as any
  const leg2Row = store.db
    .prepare(`SELECT credited_qty, credited_pnl FROM quant_plan_orders WHERE client_order_id='dshCLS_leg2'`)
    .get() as any
  assert.equal(leg1Row.credited_pnl, 10, 'Leg 1 (0.5 @ 1020 vs 1000) must backfill +10')
  assert.equal(leg2Row.credited_pnl, 6, 'In-flight Leg 2 (0.2 @ 1030 vs 1000) must backfill +6, NEVER plan-wide 16!')

  // Now Leg 2 finishes filling its remaining 0.30 @ 1030 (cumulative z='0.50', ap='1030.00')
  await plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: Date.now(),
        o: {
          s: 'ETHUSDC',
          c: 'dshCLS_leg2',
          i: 5004,
          S: 'SELL',
          o: 'LIMIT',
          q: '0.5',
          p: '1030',
          ap: '1030.00',
          x: 'TRADE',
          X: 'FILLED',
          l: '0.3',
          z: '0.5',
          L: '1030',
          n: '0.1236',
          N: 'USDC',
          t: 660001,
          R: true,
          ps: 'LONG',
          rp: '9.00',
        },
      },
      accountKey,
    )!,
  )

  const finalMigPlan = plans.getPlan('plan_mig_v2')!
  assert.equal(finalMigPlan.status, 'CLOSED')
  assert.equal(finalMigPlan.closedQty, '1')
  assert.equal(finalMigPlan.avgExitPrice, 1025, '(510 + 515) / 1.0 = 1025')
  assert.equal(finalMigPlan.realizedPnl, 25, 'Leg 1 (+10) + Leg 2 (+15) = +25 exact!')
  assert.equal(finalMigPlan.feeUsdt, 0.1236)
})

test('[MultiFill-9] 同步 FILLED 后顺序分片、逆序分片、重复旧分片与迟到 NEW：每次事件处理后 quant_plan_orders.status 均保持 FILLED 不回退，且按 tradeId 精确补齐全部财务指标', async (t) => {
  const h = setupLiveBnbHarness(t, { tradeListAvailable: false, queryAvgAvailable: false, coalesceMs: 0 })

  const readOrderRow = (cid: string) =>
    h.store.db
      .prepare(
        `SELECT status, exec_qty, cum_quote, fee_usdt, fee_exact, price_verified, credited_qty, credited_pnl, explicit_pnl_sum, explicit_pnl_qty, fill_quote_sum, fill_quote_qty
         FROM quant_plan_orders WHERE account_key=? AND client_order_id=?`,
      )
      .get(h.accountKey, cid) as any

  // === 9A: Synchronous FILLED (avgPrice=0) -> late NEW -> Sequential 7 slices -> Duplicate old PARTIALLY_FILLED slices ===
  const pSeq = await h.plans.openPlan({
    symbol: 'BNBUSDC',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '1.01',
    stopLossPrice: 431.98,
    takeProfitPrice: 428.34,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v8',
    thesis: 'Sync FILLED + sequential slices non-regression',
  })
  h.setCloseQuote('431.266259', '431.92', '431.93')
  const syncClosedSeq = await h.plans.closePlan({ planId: pSeq.planId, type: 'MARKET' })
  assert.equal(syncClosedSeq.status, 'CLOSED')
  assert.equal(readOrderRow(syncClosedSeq.closeClientId).status, 'FILLED')

  // Late NEW event arrives after synchronous FILLED
  await h.plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: 1797604217686,
        o: {
          s: 'BNBUSDC',
          c: syncClosedSeq.closeClientId,
          S: 'BUY',
          o: 'MARKET',
          q: '1.01',
          p: '0',
          ap: '0',
          x: 'NEW',
          X: 'NEW',
          i: h.lastCloseOrderId,
          l: '0',
          z: '0',
          L: '0',
          n: '0',
          N: 'USDC',
          t: 0,
          R: true,
          ps: 'SHORT',
          rp: '0',
        },
      },
      h.accountKey,
    )!,
  )
  assert.equal(readOrderRow(syncClosedSeq.closeClientId).status, 'FILLED', 'Late NEW must never downgrade FILLED')
  assert.equal(readOrderRow(syncClosedSeq.closeClientId).exec_qty, '1.01')

  // Sequential slices 1..7 (slices 1..6 carry X='PARTIALLY_FILLED')
  const seqFrames = buildBnbWsPayloads(h.lastCloseOrderId, syncClosedSeq.closeClientId)
  for (let i = 0; i < seqFrames.length; i++) {
    await h.plans.handleOrderEvent(parseUmStreamOrderEvent(seqFrames[i], h.accountKey)!)
    const rowAfter = readOrderRow(syncClosedSeq.closeClientId)
    assert.equal(rowAfter.status, 'FILLED', `Sequential slice #${i + 1} (${seqFrames[i].o.X}) must NOT downgrade FILLED`)
    assert.equal(rowAfter.exec_qty, '1.01', `Sequential slice #${i + 1} must NOT regress exec_qty`)
  }

  // Replay duplicate old PARTIALLY_FILLED slices (#1, #3, #6) + duplicate FILLED (#7)
  for (const dupIdx of [0, 2, 5, 6]) {
    await h.plans.handleOrderEvent(parseUmStreamOrderEvent(seqFrames[dupIdx], h.accountKey)!)
    const rowAfterDup = readOrderRow(syncClosedSeq.closeClientId)
    assert.equal(rowAfterDup.status, 'FILLED', `Duplicate slice #${dupIdx + 1} must NOT downgrade FILLED`)
    assert.equal(rowAfterDup.exec_qty, '1.01')
  }

  const finalSeqPlan = h.plans.getPlan(pSeq.planId)!
  const finalSeqOrd = readOrderRow(syncClosedSeq.closeClientId)
  assert.equal(finalSeqOrd.status, 'FILLED')
  assert.equal(finalSeqOrd.cum_quote, '436.27530000')
  assert.equal(finalSeqOrd.explicit_pnl_sum, -1.0966)
  assert.equal(finalSeqOrd.fee_usdt, 0.17451)
  assert.equal(finalSeqPlan.avgExitPrice, 431.955743)
  assert.equal(finalSeqPlan.realizedPnl, -1.0966)
  assert.equal(finalSeqPlan.feeUsdt, 0.17451)
  h.markExchangeFlat(Number(pSeq.slOrderId))

  // === 9B: Synchronous FILLED (avgPrice=0) -> Reverse-order slices (7 -> 6 -> ... -> 1) -> late NEW -> duplicate old slices ===
  const pRev = await h.plans.openPlan({
    symbol: 'BNBUSDC',
    side: 'SHORT',
    entryType: 'LIMIT',
    entryPrice: 430.87,
    quantity: '1.01',
    stopLossPrice: 431.98,
    takeProfitPrice: 428.34,
    strategyId: 'um-discretionary-short',
    strategyVersion: 'v8',
    thesis: 'Sync FILLED + reverse slices non-regression',
  })
  const revCloseOid = 6199299999
  const syncClosedRev = await h.plans.closePlan({ planId: pRev.planId, type: 'MARKET' })
  assert.equal(readOrderRow(syncClosedRev.closeClientId).status, 'FILLED')

  // Build authentic 7 slices with fresh tradeIds (295729835..295729841) and deliver strictly in REVERSE order (7..1)!
  const revFrames = buildBnbWsPayloads(revCloseOid, syncClosedRev.closeClientId).map((f, idx) => ({
    ...f,
    o: { ...f.o, t: 295729835 + idx },
  }))
  for (let i = revFrames.length - 1; i >= 0; i--) {
    await h.plans.handleOrderEvent(parseUmStreamOrderEvent(revFrames[i], h.accountKey)!)
    const rowAfterRev = readOrderRow(syncClosedRev.closeClientId)
    assert.equal(
      rowAfterRev.status,
      'FILLED',
      `Reverse-order slice #${i + 1} (${revFrames[i].o.X}) must NEVER downgrade status from FILLED`,
    )
    assert.equal(rowAfterRev.exec_qty, '1.01')
  }

  // Late NEW + duplicate old PARTIALLY_FILLED slice #2 after reverse completion
  await h.plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ORDER_TRADE_UPDATE',
        T: 1797604217680,
        o: {
          s: 'BNBUSDC',
          c: syncClosedRev.closeClientId,
          S: 'BUY',
          o: 'MARKET',
          q: '1.01',
          p: '0',
          ap: '0',
          x: 'NEW',
          X: 'NEW',
          i: revCloseOid,
          l: '0',
          z: '0',
          L: '0',
          n: '0',
          N: 'USDC',
          t: 0,
          R: true,
          ps: 'SHORT',
          rp: '0',
        },
      },
      h.accountKey,
    )!,
  )
  await h.plans.handleOrderEvent(parseUmStreamOrderEvent(revFrames[1], h.accountKey)!)

  const finalRevPlan = h.plans.getPlan(pRev.planId)!
  const finalRevOrd = readOrderRow(syncClosedRev.closeClientId)
  assert.equal(finalRevOrd.status, 'FILLED')
  assert.equal(finalRevOrd.cum_quote, '436.27530000')
  assert.equal(finalRevOrd.explicit_pnl_sum, -1.0966)
  assert.equal(finalRevOrd.fee_usdt, 0.17451)
  assert.equal(finalRevPlan.avgExitPrice, 431.955743)
  assert.equal(finalRevPlan.realizedPnl, -1.0966)
  assert.equal(finalRevPlan.feeUsdt, 0.17451)
})

test('[MultiFill-10] 全角色状态不回退与财务解耦核验 (ENTRY / ADD / CLOSE 部分减仓 / TRIM / EMG / SL / TP)：终态锁定 FILLED，逆序与重复分片均精确结算', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-all-roles-monotonic-'))
  mkdirSync(join(dir, 'strategies', 's-roles'), { recursive: true })
  writeFileSync(join(dir, 'strategies', 's-roles', 'v1.md'), '# s-roles\n')
  const store = new Store(join(dir, 'assistant.sqlite'))
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const uid = '11223344'
  store.bindUID('acct-roles', uid)
  const accountKey = `live:uid:${uid}`
  const risk = new RiskGuard(store)
  risk.updateFromPanel(
    {
      mode: 'live',
      symbolWhitelist: ['ETHUSDC', 'SOLUSDC'],
      maxLeverage: 5,
      maxRiskPerTradeUsdt: 100,
      maxSymbolExposureUsdt: 5000,
      maxTotalExposureUsdt: 8000,
      maxDailyLossUsdt: 200,
      aiDecisionTimeoutSec: 60,
      cooldownMs: 0,
      workspacePath: dir,
    },
    { connected: true, uid },
  )

  const catalog = new NativeToolCatalog(allCatalogTools)
  let ethMark = '1400.00'
  let ethPosQty = '0'
  let ethPosEntry = '1400.00'
  let solMark = '55.00'
  let solPosQty = '0'
  const algoOrders = new Map<number, any>()
  const regularOrders = new Map<number, any>()
  let nextOid = 31001
  let nextAid = 41001

  const api: Gateway & { ready?: boolean } = {
    account: 'acct-roles',
    ready: true,
    writable: true,
    catalog,
    async read(tool: string, args: Record<string, any> = {}) {
      if (tool === 'futures_usds.getCurrentPositionMode') return { dualSidePosition: true }
      if (tool === 'futures_usds.getCurrentMultiAssetsMode') return { multiAssetsMargin: false }
      if (tool === 'futures_usds.futuresAccountBalanceV3') {
        return [{ asset: 'USDC', balance: '3000.00', availableBalance: '3000.00' }]
      }
      if (tool === 'futures_usds.positionInformationV3') {
        const out: any[] = []
        if (Number(ethPosQty) > 0 && (!args.symbol || args.symbol === 'ETHUSDC')) {
          out.push({
            symbol: 'ETHUSDC',
            positionSide: 'LONG',
            positionAmt: ethPosQty,
            entryPrice: ethPosEntry,
            markPrice: ethMark,
            unRealizedProfit: '0',
            leverage: '3',
          })
        }
        if (Number(solPosQty) > 0 && (!args.symbol || args.symbol === 'SOLUSDC')) {
          out.push({
            symbol: 'SOLUSDC',
            positionSide: 'LONG',
            positionAmt: solPosQty,
            entryPrice: '55.00',
            markPrice: solMark,
            unRealizedProfit: '0',
            leverage: '3',
          })
        }
        return out
      }
      if (tool === 'futures_usds.currentAllOpenOrders') return []
      if (tool === 'futures_usds.currentAllAlgoOpenOrders') return [...algoOrders.values()]
      if (tool === 'futures_usds.getIncomeHistory') return []
      if (tool === 'futures_usds.symbolConfiguration') return [{ symbol: args.symbol, leverage: 3 }]
      if (tool === 'futures_usds.symbolOrderBookTicker') {
        const px = args.symbol === 'SOLUSDC' ? solMark : ethMark
        return { symbol: args.symbol, bidPrice: px, askPrice: px, time: Date.now() }
      }
      if (tool === 'futures_usds.markPrice') {
        const px = args.symbol === 'SOLUSDC' ? solMark : ethMark
        return { symbol: args.symbol, markPrice: px, time: Date.now() }
      }
      if (tool === 'futures_usds.queryOrder') return regularOrders.get(Number(args.orderId)) || null
      if (tool === 'futures_usds.queryAlgoOrder') return algoOrders.get(Number(args.algoId)) || null
      if (tool === 'futures_usds.exchangeInformation') {
        return {
          symbols: [
            {
              symbol: 'ETHUSDC',
              quoteAsset: 'USDC',
              marginAsset: 'USDC',
              filters: [
                { filterType: 'LOT_SIZE', stepSize: '0.01', minQty: '0.01' },
                { filterType: 'PRICE_FILTER', tickSize: '0.01' },
                { filterType: 'MIN_NOTIONAL', notional: '5' },
              ],
            },
            {
              symbol: 'SOLUSDC',
              quoteAsset: 'USDC',
              marginAsset: 'USDC',
              filters: [
                { filterType: 'LOT_SIZE', stepSize: '0.1', minQty: '0.1' },
                { filterType: 'PRICE_FILTER', tickSize: '0.01' },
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
        const oid = nextOid++
        const sym = String(args.symbol)
        // Return synchronous FILLED with avgPrice='0.00000' & cumQuote='0.00000' to force WS slice self-healing across all roles!
        if (args.side === 'BUY') {
          if (sym === 'ETHUSDC') ethPosQty = (Number(ethPosQty) + Number(args.quantity)).toFixed(2)
          else solPosQty = (Number(solPosQty) + Number(args.quantity)).toFixed(1)
        } else {
          if (sym === 'ETHUSDC') ethPosQty = Math.max(0, Number(ethPosQty) - Number(args.quantity)).toFixed(2)
          else solPosQty = Math.max(0, Number(solPosQty) - Number(args.quantity)).toFixed(1)
        }
        const ack = {
          symbol: sym,
          orderId: oid,
          clientOrderId: args.newClientOrderId,
          side: args.side,
          positionSide: 'LONG',
          type: args.type,
          status: 'FILLED',
          origQty: String(args.quantity),
          executedQty: String(args.quantity),
          avgPrice: '0.00000',
          cumQuote: '0.00000',
          price: '0',
          updateTime: Date.now(),
        }
        regularOrders.set(oid, ack)
        return ack
      }
      if (tool === 'futures_usds.newAlgoOrder') {
        const aid = nextAid++
        const algo = {
          algoId: aid,
          clientAlgoId: args.clientAlgoId,
          symbol: args.symbol,
          side: args.side,
          positionSide: 'LONG',
          type: args.type,
          algoStatus: 'NEW',
          quantity: String(args.quantity),
          actualQty: '0',
          actualPrice: '0',
          triggerPrice: String(args.triggerPrice),
          updateTime: Date.now(),
        }
        algoOrders.set(aid, algo)
        return algo
      }
      if (tool === 'futures_usds.cancelAlgoOrder') {
        algoOrders.delete(Number(args.algoId))
        return { algoId: Number(args.algoId), algoStatus: 'CANCELED' }
      }
      return {}
    },
  }

  const live = new LiveUmGateway(api, store, feeds, risk)
  const mirror = new WorkspaceMirror(store, () => risk.config.workspacePath)
  const plans = new TradePlanManager(store, risk, mirror, () => live)
  const getOrd = (cid: string) =>
    store.db
      .prepare(`SELECT role, status, exec_qty, cum_quote, fee_usdt, explicit_pnl_sum FROM quant_plan_orders WHERE account_key=? AND client_order_id=?`)
      .get(accountKey, cid) as any

  // 1) ENTRY role: sync FILLED (1.00 ETH, avgPrice=0 -> fallback 1400) -> reverse WS slices (FILLED 0.60@1402 -> PARTIALLY_FILLED 0.40@1397 -> NEW -> dup)
  const pEth = await plans.openPlan({
    symbol: 'ETHUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '1.00',
    stopLossPrice: 1360,
    takeProfitPrice: 1480,
    strategyId: 's-roles',
    thesis: 'ENTRY/ADD/CLOSE/TRIM/EMG monotonic test',
  })
  const entryCid = pEth.entryClientId
  const entryOid = Number(pEth.entryOrderId)
  assert.equal(getOrd(entryCid).status, 'FILLED')

  for (const evObj of [
    { X: 'FILLED', z: '1.00', l: '0.60', L: '1402.00', ap: '1400.00', n: '0.33648', t: 510002 },
    { X: 'PARTIALLY_FILLED', z: '0.40', l: '0.40', L: '1397.00', ap: '1397.00', n: '0.22352', t: 510001 },
    { X: 'NEW', z: '0', l: '0', L: '0', ap: '0', n: '0', t: 0 },
    { X: 'PARTIALLY_FILLED', z: '0.40', l: '0.40', L: '1397.00', ap: '1397.00', n: '0.22352', t: 510001 },
  ]) {
    await plans.handleOrderEvent(
      parseUmStreamOrderEvent(
        {
          e: 'ORDER_TRADE_UPDATE',
          T: Date.now(),
          o: {
            s: 'ETHUSDC',
            c: entryCid,
            i: entryOid,
            S: 'BUY',
            o: 'MARKET',
            q: '1.00',
            ap: evObj.ap,
            x: evObj.t ? 'TRADE' : 'NEW',
            X: evObj.X,
            l: evObj.l,
            z: evObj.z,
            L: evObj.L,
            n: evObj.n,
            N: 'USDC',
            t: evObj.t,
            R: false,
            ps: 'LONG',
          },
        },
        accountKey,
      )!,
    )
    assert.equal(getOrd(entryCid).status, 'FILLED', `ENTRY status must stay FILLED on ${evObj.X}`)
  }
  assert.equal(plans.getPlan(pEth.planId)!.avgEntryPrice, 1400, '(0.40*1397 + 0.60*1402)/1.00 = 1400 exact')
  assert.equal(plans.getPlan(pEth.planId)!.feeUsdt, 0.56)

  // 2) ADD role: sync FILLED (0.50 ETH, avgPrice=0 -> fallback 1410) -> sequential NEW -> PARTIALLY_FILLED 0.20@1430 -> FILLED 0.30@1430 -> dup
  ethMark = '1410.00'
  const afterAdd = await plans.addPlan({
    planId: pEth.planId,
    entryType: 'MARKET',
    quantity: '0.50',
    stopLossPrice: 1370,
  })
  const addCid = afterAdd.entryClientId
  const addOid = Number(afterAdd.entryOrderId)
  assert.equal(getOrd(addCid).role, 'ADD')
  assert.equal(getOrd(addCid).status, 'FILLED')

  for (const evObj of [
    { X: 'NEW', z: '0', l: '0', L: '0', ap: '0', n: '0', t: 0 },
    { X: 'PARTIALLY_FILLED', z: '0.20', l: '0.20', L: '1430.00', ap: '1430.00', n: '0.1144', t: 510011 },
    { X: 'FILLED', z: '0.50', l: '0.30', L: '1430.00', ap: '1430.00', n: '0.1716', t: 510012 },
    { X: 'PARTIALLY_FILLED', z: '0.20', l: '0.20', L: '1430.00', ap: '1430.00', n: '0.1144', t: 510011 },
  ]) {
    await plans.handleOrderEvent(
      parseUmStreamOrderEvent(
        {
          e: 'ORDER_TRADE_UPDATE',
          T: Date.now(),
          o: {
            s: 'ETHUSDC',
            c: addCid,
            i: addOid,
            S: 'BUY',
            o: 'MARKET',
            q: '0.50',
            ap: evObj.ap,
            x: evObj.t ? 'TRADE' : 'NEW',
            X: evObj.X,
            l: evObj.l,
            z: evObj.z,
            L: evObj.L,
            n: evObj.n,
            N: 'USDC',
            t: evObj.t,
            R: false,
            ps: 'LONG',
          },
        },
        accountKey,
      )!,
    )
    assert.equal(getOrd(addCid).status, 'FILLED', `ADD status must stay FILLED on ${evObj.X}`)
  }
  // Open 1.50 ETH avgEntryPrice = (1.00*1400 + 0.50*1430) / 1.50 = 1410
  assert.equal(plans.getPlan(pEth.planId)!.avgEntryPrice, 1410)

  // 3) Active-plan partial CLOSE (0.50 ETH) + TRIM (0.50 ETH) + EMG (0.50 ETH): all sync FILLED, followed by out-of-order PARTIALLY_FILLED & NEW!
  ethMark = '1420.00'
  const afterPartClose = await plans.closePlan({ planId: pEth.planId, quantity: '0.50', type: 'MARKET' })
  const partCloseCid = afterPartClose.closeClientId
  const partCloseOid = Number(afterPartClose.closeOrderId)
  assert.equal(afterPartClose.status, 'PROTECTED', 'Plan remains active after 0.50/1.50 partial close')
  assert.equal(getOrd(partCloseCid).status, 'FILLED')

  for (const evObj of [
    { X: 'NEW', z: '0', l: '0', L: '0', ap: '0', n: '0', rp: '0', t: 0 },
    { X: 'PARTIALLY_FILLED', z: '0.20', l: '0.20', L: '1425.00', ap: '1425.00', n: '0.114', rp: '3.00', t: 510021 },
    { X: 'FILLED', z: '0.50', l: '0.30', L: '1425.00', ap: '1425.00', n: '0.171', rp: '4.50', t: 510022 },
    { X: 'PARTIALLY_FILLED', z: '0.20', l: '0.20', L: '1425.00', ap: '1425.00', n: '0.114', rp: '3.00', t: 510021 },
  ]) {
    await plans.handleOrderEvent(
      parseUmStreamOrderEvent(
        {
          e: 'ORDER_TRADE_UPDATE',
          T: Date.now(),
          o: {
            s: 'ETHUSDC',
            c: partCloseCid,
            i: partCloseOid,
            S: 'SELL',
            o: 'MARKET',
            q: '0.50',
            ap: evObj.ap,
            x: evObj.t ? 'TRADE' : 'NEW',
            X: evObj.X,
            l: evObj.l,
            z: evObj.z,
            L: evObj.L,
            n: evObj.n,
            N: 'USDC',
            t: evObj.t,
            R: true,
            ps: 'LONG',
            rp: evObj.rp,
          },
        },
        accountKey,
      )!,
    )
    assert.equal(getOrd(partCloseCid).status, 'FILLED', `Active partial CLOSE status must stay FILLED on ${evObj.X}`)
  }

  // Force a watchdog TRIM (tighten maxRiskPerTradeUsdt to 10 while 1.00 ETH @ 1410 with SL 1370 has 40 risk -> trims 0.75 ETH!)
  risk.updateFromPanel({ maxRiskPerTradeUsdt: 10 }, { connected: true, uid })
  store.db
    .prepare(`UPDATE quant_plans SET risk_decision_deadline_at=?, risk_breach_reason='RISK_TEST' WHERE plan_id=?`)
    .run(Date.now() - 1000, pEth.planId)
  await (plans as any).enforceExpiredRiskWatchdog(pEth.planId, live, Date.now())
  const trimRow = store.db
    .prepare(`SELECT client_order_id, order_id, orig_qty, status FROM quant_plan_orders WHERE plan_id=? AND role='TRIM'`)
    .get(pEth.planId) as any
  assert.ok(trimRow)
  assert.equal(trimRow.status, 'FILLED')
  const trimTot = Number(trimRow.orig_qty)
  const trimS1 = 0.3
  const trimS2 = Number((trimTot - trimS1).toFixed(2))

  // Reverse slices (FILLED -> PARTIALLY_FILLED -> NEW -> dup) on TRIM order while plan is still active!
  for (const evObj of [
    {
      X: 'FILLED',
      z: trimTot.toFixed(2),
      l: trimS2.toFixed(2),
      L: '1430.00',
      ap: '1430.00',
      n: '0.2574',
      rp: (trimS2 * 20).toFixed(2),
      t: 510032,
    },
    {
      X: 'PARTIALLY_FILLED',
      z: trimS1.toFixed(2),
      l: trimS1.toFixed(2),
      L: '1430.00',
      ap: '1430.00',
      n: '0.1716',
      rp: (trimS1 * 20).toFixed(2),
      t: 510031,
    },
    { X: 'NEW', z: '0', l: '0', L: '0', ap: '0', n: '0', rp: '0', t: 0 },
  ]) {
    await plans.handleOrderEvent(
      parseUmStreamOrderEvent(
        {
          e: 'ORDER_TRADE_UPDATE',
          T: Date.now(),
          o: {
            s: 'ETHUSDC',
            c: trimRow.client_order_id,
            i: Number(trimRow.order_id),
            S: 'SELL',
            o: 'MARKET',
            q: trimTot.toFixed(2),
            ap: evObj.ap,
            x: evObj.t ? 'TRADE' : 'NEW',
            X: evObj.X,
            l: evObj.l,
            z: evObj.z,
            L: evObj.L,
            n: evObj.n,
            N: 'USDC',
            t: evObj.t,
            R: true,
            ps: 'LONG',
            rp: evObj.rp,
          },
        },
        accountKey,
      )!,
    )
    assert.equal(getOrd(trimRow.client_order_id).status, 'FILLED', `TRIM status must stay FILLED on ${evObj.X}`)
  }

  // Emergency close remaining ETH (`EMG` role) -> followed by late PARTIALLY_FILLED & NEW
  store.db.prepare(`UPDATE quant_plans SET status='EMERGENCY_CLOSING' WHERE plan_id=?`).run(pEth.planId)
  await (plans as any).retryEmergencyClose(pEth.planId, live, false)
  const emgRow = store.db
    .prepare(`SELECT client_order_id, order_id, orig_qty, status FROM quant_plan_orders WHERE plan_id=? AND role='EMG'`)
    .get(pEth.planId) as any
  assert.equal(emgRow.status, 'FILLED')
  const emgTot = Number(emgRow.orig_qty)
  const emgS1 = 0.1
  const emgS2 = Number((emgTot - emgS1).toFixed(2))
  for (const evObj of [
    {
      X: 'PARTIALLY_FILLED',
      z: emgS1.toFixed(2),
      l: emgS1.toFixed(2),
      L: '1440.00',
      ap: '1440.00',
      n: '0.0576',
      rp: (emgS1 * 30).toFixed(2),
      t: 510041,
    },
    {
      X: 'FILLED',
      z: emgTot.toFixed(2),
      l: emgS2.toFixed(2),
      L: '1440.00',
      ap: '1440.00',
      n: '0.0864',
      rp: (emgS2 * 30).toFixed(2),
      t: 510042,
    },
    { X: 'NEW', z: '0', l: '0', L: '0', ap: '0', n: '0', rp: '0', t: 0 },
  ]) {
    await plans.handleOrderEvent(
      parseUmStreamOrderEvent(
        {
          e: 'ORDER_TRADE_UPDATE',
          T: Date.now(),
          o: {
            s: 'ETHUSDC',
            c: emgRow.client_order_id,
            i: Number(emgRow.order_id),
            S: 'SELL',
            o: 'MARKET',
            q: emgTot.toFixed(2),
            ap: evObj.ap,
            x: evObj.t ? 'TRADE' : 'NEW',
            X: evObj.X,
            l: evObj.l,
            z: evObj.z,
            L: evObj.L,
            n: evObj.n,
            N: 'USDC',
            t: evObj.t,
            R: true,
            ps: 'LONG',
            rp: evObj.rp,
          },
        },
        accountKey,
      )!,
    )
    assert.equal(getOrd(emgRow.client_order_id).status, 'FILLED', `EMG status must stay FILLED on ${evObj.X}`)
  }
  const finalEth = plans.getPlan(pEth.planId)!
  const expectedEthPnl = Number((0.5 * 15 + trimTot * 20 + emgTot * 30).toFixed(6))
  assert.equal(finalEth.realizedPnl, expectedEthPnl, 'Partial CLOSE + TRIM + EMG self-healed PnL exact')

  // 4) SL & TP roles on SOLUSDC: reverse-order FILLED -> PARTIALLY_FILLED -> TRIGGERED -> NEW -> FINISHED -> dup!
  risk.updateFromPanel({ maxRiskPerTradeUsdt: 100 }, { connected: true, uid })
  const pSol = await plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '2.0',
    stopLossPrice: 53.0,
    takeProfitPrice: 58.0,
    strategyId: 's-roles',
    thesis: 'SL & TP reverse slice non-regression',
  })
  const tpCid = pSol.tpClientId
  const tpAid = Number(pSol.tpOrderId)

  // Slice 2 (FILLED) of TP arrives BEFORE Slice 1 (PARTIALLY_FILLED), followed by late TRIGGERED, NEW, and duplicate Slice 1!
  for (const rawEv of [
    {
      e: 'ORDER_TRADE_UPDATE',
      T: Date.now(),
      o: {
        s: 'SOLUSDC',
        c: tpCid,
        si: tpAid,
        i: 88010,
        S: 'SELL',
        o: 'MARKET',
        ot: 'TAKE_PROFIT_MARKET',
        q: '2.0',
        ap: '58.15000',
        sp: '58.00',
        x: 'TRADE',
        X: 'FILLED',
        l: '1.2',
        z: '2.0',
        L: '58.20',
        n: '0.027936',
        N: 'USDC',
        t: 520002,
        R: true,
        ps: 'LONG',
        rp: '3.84',
      },
    },
    {
      e: 'ORDER_TRADE_UPDATE',
      T: Date.now(),
      o: {
        s: 'SOLUSDC',
        c: tpCid,
        si: tpAid,
        i: 88010,
        S: 'SELL',
        o: 'MARKET',
        ot: 'TAKE_PROFIT_MARKET',
        q: '2.0',
        ap: '58.10000',
        sp: '58.00',
        x: 'TRADE',
        X: 'PARTIALLY_FILLED',
        l: '0.8',
        z: '0.8',
        L: '58.10',
        n: '0.018592',
        N: 'USDC',
        t: 520001,
        R: true,
        ps: 'LONG',
        rp: '2.48',
      },
    },
    {
      e: 'ALGO_UPDATE',
      T: Date.now(),
      o: {
        s: 'SOLUSDC',
        caid: tpCid,
        aid: tpAid,
        S: 'SELL',
        o: 'TAKE_PROFIT_MARKET',
        X: 'TRIGGERED',
        q: '2.0',
        aq: '0',
        ap: '0',
        tp: '58.00',
        ps: 'LONG',
      },
    },
    {
      e: 'ALGO_UPDATE',
      T: Date.now(),
      o: {
        s: 'SOLUSDC',
        caid: tpCid,
        aid: tpAid,
        S: 'SELL',
        o: 'TAKE_PROFIT_MARKET',
        X: 'NEW',
        q: '2.0',
        aq: '0',
        ap: '0',
        tp: '58.00',
        ps: 'LONG',
      },
    },
    {
      e: 'ORDER_TRADE_UPDATE',
      T: Date.now(),
      o: {
        s: 'SOLUSDC',
        c: tpCid,
        si: tpAid,
        i: 88010,
        S: 'SELL',
        o: 'MARKET',
        ot: 'TAKE_PROFIT_MARKET',
        q: '2.0',
        ap: '58.10000',
        sp: '58.00',
        x: 'TRADE',
        X: 'PARTIALLY_FILLED',
        l: '0.8',
        z: '0.8',
        L: '58.10',
        n: '0.018592',
        N: 'USDC',
        t: 520001,
        R: true,
        ps: 'LONG',
        rp: '2.48',
      },
    },
  ]) {
    await plans.handleOrderEvent(parseUmStreamOrderEvent(rawEv, accountKey)!)
    assert.equal(getOrd(tpCid).status, 'FILLED', `TP status must stay FILLED on ${(rawEv.o as any).X}`)
  }

  const finalSol = plans.getPlan(pSol.planId)!
  assert.equal(finalSol.status, 'CLOSED')
  // Weighted exit = (0.8 * 58.10 + 1.2 * 58.20) / 2.0 = (46.48 + 69.84) / 2.0 = 116.32 / 2.0 = 58.16!
  // Notice Slice 2 had mocked truncated ap='58.15000', yet reverse Slice 1 completion reconstructed exact 58.16 via o.l*o.L!
  assert.equal(finalSol.avgExitPrice, 58.16)
  assert.equal(finalSol.realizedPnl, 6.32, '3.84 + 2.48 = 6.32 exact')
  assert.equal(finalSol.feeUsdt, 0.046528, '0.027936 + 0.018592 = 0.046528 exact')

  // 5) SL role on SOLUSDC: ALGO_UPDATE(FILLED, avgPrice=0) closes first -> reverse ORDER_TRADE_UPDATE slices + late TRIGGERED / NEW / FINISHED!
  solPosQty = '0'
  algoOrders.clear()
  const pSolSl = await plans.openPlan({
    symbol: 'SOLUSDC',
    side: 'LONG',
    entryType: 'MARKET',
    quantity: '1.0',
    stopLossPrice: 53.0,
    takeProfitPrice: 58.0,
    strategyId: 's-roles',
    thesis: 'SL reverse slice non-regression',
  })
  const slCid = pSolSl.slClientId
  const slAid = Number(pSolSl.slOrderId)

  await plans.handleOrderEvent(
    parseUmStreamOrderEvent(
      {
        e: 'ALGO_UPDATE',
        T: Date.now(),
        o: {
          s: 'SOLUSDC',
          caid: slCid,
          aid: slAid,
          S: 'SELL',
          o: 'STOP_MARKET',
          X: 'FILLED',
          q: '1.0',
          aq: '1.0',
          ap: '0',
          tp: '53.00',
          ps: 'LONG',
        },
      },
      accountKey,
    )!,
  )
  assert.equal(getOrd(slCid).status, 'FILLED')

  for (const rawEv of [
    {
      e: 'ORDER_TRADE_UPDATE',
      T: Date.now(),
      o: {
        s: 'SOLUSDC',
        c: slCid,
        si: slAid,
        i: 88020,
        S: 'SELL',
        o: 'MARKET',
        ot: 'STOP_MARKET',
        q: '1.0',
        ap: '52.93000',
        sp: '53.00',
        x: 'TRADE',
        X: 'FILLED',
        l: '0.6',
        z: '1.0',
        L: '52.90',
        n: '0.012696',
        N: 'USDC',
        t: 530002,
        R: true,
        ps: 'LONG',
        rp: '-1.26',
      },
    },
    {
      e: 'ORDER_TRADE_UPDATE',
      T: Date.now(),
      o: {
        s: 'SOLUSDC',
        c: slCid,
        si: slAid,
        i: 88020,
        S: 'SELL',
        o: 'MARKET',
        ot: 'STOP_MARKET',
        q: '1.0',
        ap: '52.95000',
        sp: '53.00',
        x: 'TRADE',
        X: 'PARTIALLY_FILLED',
        l: '0.4',
        z: '0.4',
        L: '52.95',
        n: '0.008472',
        N: 'USDC',
        t: 530001,
        R: true,
        ps: 'LONG',
        rp: '-0.82',
      },
    },
    {
      e: 'ALGO_UPDATE',
      T: Date.now(),
      o: {
        s: 'SOLUSDC',
        caid: slCid,
        aid: slAid,
        S: 'SELL',
        o: 'STOP_MARKET',
        X: 'FINISHED',
        q: '1.0',
        aq: '1.0',
        ap: '0',
        tp: '53.00',
        ps: 'LONG',
      },
    },
    {
      e: 'ALGO_UPDATE',
      T: Date.now(),
      o: {
        s: 'SOLUSDC',
        caid: slCid,
        aid: slAid,
        S: 'SELL',
        o: 'STOP_MARKET',
        X: 'NEW',
        q: '1.0',
        aq: '0',
        ap: '0',
        tp: '53.00',
        ps: 'LONG',
      },
    },
  ]) {
    await plans.handleOrderEvent(parseUmStreamOrderEvent(rawEv, accountKey)!)
    assert.equal(getOrd(slCid).status, 'FILLED', `SL status must stay FILLED on ${(rawEv.o as any).X}`)
  }

  const finalSolSl = plans.getPlan(pSolSl.planId)!
  // Weighted exit = (0.4*52.95 + 0.6*52.90) / 1.0 = 21.18 + 31.74 = 52.92!
  assert.equal(finalSolSl.avgExitPrice, 52.92)
  assert.equal(finalSolSl.realizedPnl, -2.08, '-1.26 + -0.82 = -2.08 exact')
  assert.equal(finalSolSl.feeUsdt, 0.021168, '0.012696 + 0.008472 = 0.021168 exact')
})

