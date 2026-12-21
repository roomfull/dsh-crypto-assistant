import test from 'node:test'
import assert from 'node:assert/strict'
import { MicrostructureEngine } from '../src/market/microstructure'
import { evaluateHookExpr, validateHookExpr } from '../src/host/hookDsl'

test('MicrostructureEngine: Stoikov Microprice、5档加权盘口失衡与 Cont-Kukanov-Stoikov OFI 方向与归一化', () => {
  const eng = new MicrostructureEngine()
  const t0 = 1_797_650_000_000

  // Initial BBO: Bid 100.00 x 10, Ask 100.10 x 90 -> ask queue 9x thicker, Stoikov microprice skews toward bid (100.01)
  eng.onBookTicker('um', 'SOLUSDC', 100.0, 10, 100.1, 90, t0)
  let snap = eng.snapshot('um', 'SOLUSDC', t0)
  assert.equal(snap.midPrice, 100.05)
  assert.ok(snap.microprice != null && Math.abs(snap.microprice - 100.01) < 1e-5)
  assert.ok(snap.microSkewBps != null && snap.microSkewBps < -3.5)

  // Bid queue replenishment (+50 at 100.00) and Ask cancellation (-60 at 100.10) -> strongly positive OFI
  eng.onBookTicker('um', 'SOLUSDC', 100.0, 60, 100.1, 30, t0 + 1200)
  // Bid steps up to 100.05 x 40 -> positive OFI
  eng.onBookTicker('um', 'SOLUSDC', 100.05, 40, 100.1, 30, t0 + 2400)
  snap = eng.snapshot('um', 'SOLUSDC', t0 + 2500)
  assert.ok(snap.ofi10sUsdt > 0)
  assert.ok(snap.ofi1mUsdt > 0)
  assert.equal(snap.ofiNorm1m, 1) // 100% positive OFI events

  // Multi-level depth20 update with heavier top-5 bid notional
  eng.onDepth(
    'um',
    'SOLUSDC',
    [
      [100.05, 80],
      [100.04, 120],
      [100.03, 150],
    ],
    [
      [100.1, 10],
      [100.11, 15],
      [100.12, 20],
    ],
    t0 + 3000,
  )
  snap = eng.snapshot('um', 'SOLUSDC', t0 + 3000)
  assert.ok(snap.depthImbalance5 != null && snap.depthImbalance5 > 0.7)
  assert.ok(snap.depthMicroprice != null && snap.depthMicroprice > 100.08)
  assert.ok(snap.microSkewBps != null && snap.microSkewBps > 0)
})

test('MicrostructureEngine: CVD 多窗口聚合、努力与结果吸收识别（BULLISH_ABSORPTION）及 1h VWAP/POC', () => {
  const eng = new MicrostructureEngine()
  const t0 = 1_797_650_100_000

  // Cold-start bar seeding sets VWAP & bucket calibration
  eng.seedFromBars(
    'um',
    'ETHUSDC',
    Array.from({ length: 30 }, (_, i) => ({
      time: t0 - (30 - i) * 60_000,
      open: 1550,
      high: 1552,
      low: 1548,
      close: 1550,
      volume: 100,
      quoteVolume: 155_000,
    })),
    t0,
  )

  // Heavy aggressive market selling (isBuyerMaker = true -> seller is aggressor) absorbed at 1550.0 with resting bid OFI replenishment
  eng.onBookTicker('um', 'ETHUSDC', 1550.0, 50, 1550.1, 20, t0 + 1000)
  for (let i = 0; i < 20; i++) {
    // Aggressive sell of 5 ETH @ 1550.0
    eng.onAggTrade('um', 'ETHUSDC', 1550.0, 5, true, t0 + 2000 + i * 1000)
    // Small aggressive buy of 1 ETH @ 1550.05
    eng.onAggTrade('um', 'ETHUSDC', 1550.05, 1, false, t0 + 2500 + i * 1000)
    // Passive bid refills back to 55 ETH
    eng.onBookTicker('um', 'ETHUSDC', 1550.0, 55, 1550.1, 20, t0 + 2800 + i * 1000)
  }

  const snap = eng.snapshot('um', 'ETHUSDC', t0 + 25_000)
  assert.ok(snap.cvd5mUsdt < -100_000)
  assert.ok(snap.takerBuyRatio5m != null && snap.takerBuyRatio5m < 0.2)
  assert.ok(Math.abs(snap.displacementBps5m) < 2)
  assert.equal(snap.absorption, 'BULLISH_ABSORPTION')
  assert.ok(snap.vwap1h != null && Math.abs(snap.vwap1h - 1550) < 2)
  assert.ok(snap.poc1h != null && Math.abs(snap.poc1h - 1550) < 3)
  assert.ok(snap.val1h != null && snap.vah1h != null && snap.val1h <= snap.poc1h! && snap.poc1h! <= snap.vah1h)
})

test('MicrostructureEngine: VPIN 等量桶订单流毒性与瀑布急杀 TOXIC_DUMP 识别 + HookDSL 集成', () => {
  const eng = new MicrostructureEngine()
  const t0 = 1_797_650_200_000

  // Seed moderate 1h volume so VPIN bucket size is ~10,000 USDC
  eng.seedFromBars(
    'um',
    'SOLUSDC',
    Array.from({ length: 30 }, (_, i) => ({
      time: t0 - (30 - i) * 60_000,
      open: 60,
      high: 60.1,
      low: 59.9,
      close: 60,
      volume: 150,
      quoteVolume: 9_000,
    })),
    t0,
  )

  // Unidirectional aggressive sell cascade from 60.00 down to 59.65 (-58 bps in 4 seconds)
  for (let i = 0; i < 10; i++) {
    const px = 60.0 - i * 0.04
    eng.onBookTicker('um', 'SOLUSDC', px - 0.01, 5, px + 0.01, 80, t0 + i * 400)
    eng.onAggTrade('um', 'SOLUSDC', px, 200, true, t0 + i * 400 + 100)
  }

  const snap = eng.snapshot('um', 'SOLUSDC', t0 + 4000)
  assert.ok(snap.vpin != null && snap.vpin > 0.85)
  assert.ok(snap.velocityBps5s < -40)
  assert.equal(snap.flowToxicity, 'TOXIC_DUMP')

  // Verify HookDSL can validate and evaluate microstructure scalar fields directly
  const expr = {
    all: [
      { left: 'vpin', op: 'gte' as const, right: 0.72 },
      { left: 'ofiNorm1m', op: 'lt' as const, right: -0.2 },
    ],
  }
  validateHookExpr(expr)
  const evalRes = evaluateHookExpr(expr, {
    symbol: 'SOLUSDC',
    quote: {
      lastPrice: snap.midPrice!,
      markPrice: snap.midPrice!,
      bidPrice: snap.bidPrice!,
      askPrice: snap.askPrice!,
      microprice: snap.microprice,
      microSkewBps: snap.microSkewBps,
      ofiNorm1m: snap.ofiNorm1m,
      ofiNorm5m: snap.ofiNorm5m,
      takerBuyRatio1m: snap.takerBuyRatio1m,
      takerBuyRatio5m: snap.takerBuyRatio5m,
      vpin: snap.vpin,
      vwap1h: snap.vwap1h,
      vwap1hDistBps: snap.vwap1hDistBps,
    },
    closedBars: [],
  })
  assert.equal(evalRes.hit, true)
})

test('[P2 Regression] MicrostructureEngine: BBO >15s 断流自动失效（拒绝输出陈旧 microprice）与 onAggTrade tradeId 幂等去重', () => {
  const eng = new MicrostructureEngine()
  const t0 = 1_797_650_300_000

  eng.onBookTicker('um', 'SOLUSDC', 60.0, 80, 60.02, 10, t0)
  const freshSnap = eng.snapshot('um', 'SOLUSDC', t0 + 5_000)
  assert.equal(freshSnap.live, true)
  assert.ok(freshSnap.microprice != null)

  // 16s later with no new bookTicker -> BBO is stale, microprice & microSkewBps must become null and live === false!
  const staleSnap = eng.snapshot('um', 'SOLUSDC', t0 + 16_000)
  assert.equal(staleSnap.live, false)
  assert.equal(staleSnap.bidPrice, null)
  assert.equal(staleSnap.microprice, null)
  assert.equal(staleSnap.microSkewBps, null)

  // Duplicate REST /trades replay with same tradeId must NOT double-count CVD, VWAP, or VPIN volume!
  eng.onAggTrade('um', 'SOLUSDC', 60.0, 10, false, t0 + 17_000, 'tr_1001')
  const afterFirst = eng.snapshot('um', 'SOLUSDC', t0 + 17_100)
  assert.equal(afterFirst.cvd1mUsdt, 600)

  eng.onAggTrade('um', 'SOLUSDC', 60.0, 10, false, t0 + 17_000, 'tr_1001')
  eng.onAggTrade('um', 'SOLUSDC', 60.0, 10, false, t0 + 17_000, 1001 === 1001 ? 'tr_1001' : '')
  const afterDup = eng.snapshot('um', 'SOLUSDC', t0 + 17_200)
  assert.equal(afterDup.cvd1mUsdt, 600)
})

test('[v3.3.2 Synthetic] MicrostructureEngine: 多空极值回撤/反弹 >8bp 抑制假吸收（复现 46992.6→46946 看跌针 9.92bp 边界）及两阶段无重叠 sweepRejection15m 对称验证', () => {
  // 1) Synthetic Bearish Pin-Bar: BTC 46934 -> 46992.6 -> 46946.0 (drawdown = 9.91645 bp > 8 bp, < 10 bp)
  const engShort = new MicrostructureEngine()
  const t0 = 1_797_727_500_000
  engShort.onBookTicker('um', 'BTCUSDC', 46933.9, 5, 46934.1, 5, t0)
  engShort.onAggTrade('um', 'BTCUSDC', 46934.0, 0.5, false, t0 + 1_000)
  // Warmup >60s, spike to 46992.6 with buyer effort
  for (let s = 10; s <= 40; s += 10) {
    engShort.onAggTrade('um', 'BTCUSDC', 46970 + s * 0.5, 1.2, false, t0 + s * 1_000)
  }
  engShort.onAggTrade('um', 'BTCUSDC', 46992.6, 1.5, false, t0 + 65_000)
  // Heavy aggressive selling slams BTC down to 46946.0 (overall 5m takerBuyRatio <= 0.42, net 5m displacement +2.56bp >= -8bp)
  for (let s = 70; s <= 95; s += 5) {
    engShort.onAggTrade('um', 'BTCUSDC', 46946.0, 2.5, true, t0 + s * 1_000)
  }
  engShort.onBookTicker('um', 'BTCUSDC', 46945.95, 8, 46946.05, 8, t0 + 96_000)
  const pinSnap = engShort.snapshot('um', 'BTCUSDC', t0 + 96_500)
  assert.ok(pinSnap.takerBuyRatio5m != null && pinSnap.takerBuyRatio5m <= 0.42)
  assert.ok(pinSnap.displacementBps5m >= -8)
  assert.equal(
    pinSnap.absorption,
    'NONE',
    '9.92bp drawdown off 46992.6 peak MUST suppress false BULLISH_ABSORPTION',
  )
  assert.equal(
    pinSnap.rawAbsorption5m,
    'BULLISH_ABSORPTION',
    'rawAbsorption5m preserves unguarded legacy 5m classification for side-by-side diagnostics',
  )
  assert.equal(
    pinSnap.sweepRejection15m,
    'NONE',
    '9.9165bp (< 10bp threshold) must NOT prematurely claim BEARISH_SWEEP_REJECTION',
  )

  // Drop further to 46940.0 (11.19bp >= 10bp) with seller dominance -> BEARISH_SWEEP_REJECTION fires!
  engShort.onAggTrade('um', 'BTCUSDC', 46940.0, 2.0, true, t0 + 102_000)
  engShort.onBookTicker('um', 'BTCUSDC', 46939.9, 4, 46940.1, 12, t0 + 102_500)
  const bearSweepSnap = engShort.snapshot('um', 'BTCUSDC', t0 + 103_000)
  assert.equal(bearSweepSnap.sweepRejection15m, 'BEARISH_SWEEP_REJECTION')
  assert.equal(bearSweepSnap.high15mPrice, 46992.6)
  assert.ok(bearSweepSnap.drawdownFromHighBps15m != null && bearSweepSnap.drawdownFromHighBps15m >= 11)

  // 2) Synthetic Bullish Pin-Bar & Two-Stage Cross-5m Sweep Reclaim (LONG symmetry)
  const engLong = new MicrostructureEngine()
  engLong.onBookTicker('um', 'SOLUSDC', 59.0, 50, 59.02, 50, t0)
  // First test >8bp bounce off spike low suppressing false BEARISH_ABSORPTION
  engLong.onAggTrade('um', 'SOLUSDC', 59.01, 50, true, t0 + 1_000)
  engLong.onAggTrade('um', 'SOLUSDC', 58.95, 100, true, t0 + 20_000) // spike low 58.95
  for (let s = 30; s <= 75; s += 5) {
    // Aggressive buying lifts price back to 59.005 (+9.33bp bounce off 58.95 > 8bp, net 5m displacement -0.85bp <= 8bp)
    engLong.onAggTrade('um', 'SOLUSDC', 59.005, 80, false, t0 + s * 1_000)
  }
  engLong.onBookTicker('um', 'SOLUSDC', 59.0, 50, 59.01, 50, t0 + 76_000)
  const bullPinSnap = engLong.snapshot('um', 'SOLUSDC', t0 + 76_500)
  assert.ok(bullPinSnap.takerBuyRatio5m != null && bullPinSnap.takerBuyRatio5m >= 0.58)
  assert.equal(
    bullPinSnap.absorption,
    'NONE',
    '9.33bp bounce off 58.95 spike low MUST suppress false BEARISH_ABSORPTION',
  )

  // Now simulate two-stage cross-5m sweep down to 58.48 (seller effort) followed by buyer reclaim to 58.75 (+46.17bp)
  const engLong2 = new MicrostructureEngine()
  engLong2.onBookTicker('um', 'SOLUSDC', 58.8, 40, 58.82, 40, t0)
  for (let s = 60; s <= 240; s += 20) {
    const px = 58.75 - ((s - 60) / 180) * 0.27 // 58.75 -> 58.48
    engLong2.onAggTrade('um', 'SOLUSDC', Number(px.toFixed(3)), 140, true, t0 + s * 1_000)
  }
  // Post-trough buyer reclaim across next 5m bar (t0 + 260s .. 540s, unbroken <30s cadence)
  for (let s = 260; s <= 540; s += 20) {
    const px = 58.55 + ((s - 260) / 280) * 0.2 // 58.55 -> 58.75
    engLong2.onAggTrade('um', 'SOLUSDC', Number(px.toFixed(3)), 140, false, t0 + s * 1_000)
  }
  engLong2.onBookTicker('um', 'SOLUSDC', 58.74, 90, 58.76, 30, t0 + 545_000)
  const bullSweepSnap = engLong2.snapshot('um', 'SOLUSDC', t0 + 546_000)
  assert.equal(bullSweepSnap.sweepRejection15m, 'BULLISH_SWEEP_REJECTION')
  assert.equal(bullSweepSnap.low15mPrice, 58.48)
  assert.ok(bullSweepSnap.bounceFromLowBps15m != null && bullSweepSnap.bounceFromLowBps15m > 45)
})

test('[v3.3.2 Regression] 盘口 onDepth 活跃但 aggTrade 逐笔成交流断流时：tradeStreamLive=false、返回 INSUFFICIENT_DATA 且 HookDSL 对 null 安全不命中', () => {
  const eng = new MicrostructureEngine()
  const t0 = 1_797_728_000_000

  // Seed normal trades across 90s warmup
  for (let s = 0; s <= 90; s += 15) {
    const px = s <= 45 ? 1550 + s * 0.15 : 1556.75 - (s - 45) * 0.12
    eng.onAggTrade('um', 'ETHUSDC', px, 35, s <= 45 ? false : true, t0 + s * 1_000)
    eng.onBookTicker('um', 'ETHUSDC', px - 0.05, 30, px + 0.05, 30, t0 + s * 1_000)
  }

  // At t0 + 95s, both BBO and tradeStream are live -> drawdownFromHighBps15m is numeric and HookDSL hits!
  const activeSnap = eng.snapshot('um', 'ETHUSDC', t0 + 95_000)
  assert.equal(activeSnap.live, true)
  assert.equal(activeSnap.tradeStreamLive, true)
  assert.equal(activeSnap.sweepRejection15m, 'BEARISH_SWEEP_REJECTION')
  assert.ok(activeSnap.drawdownFromHighBps15m != null && activeSnap.drawdownFromHighBps15m >= 30)

  const dslExpr = {
    all: [
      { left: 'drawdownFromHighBps15m', op: 'gte' as const, right: 20 },
      { left: 'bounceFromLowBps15m', op: 'gte' as const, right: 0 },
    ],
  }
  validateHookExpr(dslExpr)
  const hitWhenLive = evaluateHookExpr(dslExpr, {
    symbol: 'ETHUSDC',
    quote: {
      lastPrice: activeSnap.midPrice!,
      markPrice: activeSnap.midPrice!,
      drawdownFromHighBps15m: activeSnap.drawdownFromHighBps15m,
      bounceFromLowBps15m: activeSnap.bounceFromLowBps15m,
    },
    closedBars: [],
  })
  assert.equal(hitWhenLive.hit, true)

  // 45 seconds later (t0 + 136s): onDepth keeps updating (simulating market_orderbook REST/WS depth refresh),
  // so `live === true`, while `aggTrade` has stalled for 46s (> 30s threshold)!
  eng.onDepth('um', 'ETHUSDC', [[1551.2, 20]], [[1551.3, 20]], t0 + 136_000)
  const stalledTradeSnap = eng.snapshot('um', 'ETHUSDC', t0 + 136_200)
  assert.equal(stalledTradeSnap.live, true, 'Depth stream is still fresh')
  assert.equal(stalledTradeSnap.tradeStreamLive, false, 'Trade stream stall MUST be detected independently')
  assert.equal(stalledTradeSnap.sweepRejection15m, 'INSUFFICIENT_DATA')
  assert.equal(stalledTradeSnap.drawdownFromHighBps15m, null)
  assert.equal(stalledTradeSnap.bounceFromLowBps15m, null)
  assert.equal(stalledTradeSnap.absorption, 'NONE')

  const missWhenNull = evaluateHookExpr(dslExpr, {
    symbol: 'ETHUSDC',
    quote: {
      lastPrice: stalledTradeSnap.midPrice!,
      markPrice: stalledTradeSnap.midPrice!,
      drawdownFromHighBps15m: stalledTradeSnap.drawdownFromHighBps15m,
      bounceFromLowBps15m: stalledTradeSnap.bounceFromLowBps15m,
    },
    closedBars: [],
  })
  assert.equal(missWhenNull.hit, false, 'Null microstructure drawdown on stalled trade stream must NOT match >= 20')

  // Reconnect with a SINGLE trade at t0 + 137s after the 47s blackout:
  // `tradeStreamLive` recovers, BUT unbroken trade epoch resets (`tradeWarmupSec < 60` & old pre-outage 1556.75 peak purged)!
  eng.onAggTrade('um', 'ETHUSDC', 1550.5, 40, true, t0 + 137_000)
  eng.onBookTicker('um', 'ETHUSDC', 1550.45, 20, 1550.55, 20, t0 + 137_000)
  const singleTradeAfterReconnect = eng.snapshot('um', 'ETHUSDC', t0 + 137_500)
  assert.equal(singleTradeAfterReconnect.tradeStreamLive, true)
  assert.equal(singleTradeAfterReconnect.tradeWarmupSec, 0)
  assert.equal(singleTradeAfterReconnect.sweepRejection15m, 'INSUFFICIENT_DATA')
  assert.equal(singleTradeAfterReconnect.high15mPrice, null)
  assert.equal(singleTradeAfterReconnect.drawdownFromHighBps15m, null)
  assert.equal(singleTradeAfterReconnect.bounceFromLowBps15m, null)
  const missAfterSingleReconnectTrade = evaluateHookExpr(dslExpr, {
    symbol: 'ETHUSDC',
    quote: {
      lastPrice: singleTradeAfterReconnect.midPrice!,
      markPrice: singleTradeAfterReconnect.midPrice!,
      drawdownFromHighBps15m: singleTradeAfterReconnect.drawdownFromHighBps15m,
      bounceFromLowBps15m: singleTradeAfterReconnect.bounceFromLowBps15m,
    },
    closedBars: [],
  })
  assert.equal(
    missAfterSingleReconnectTrade.hit,
    false,
    '1 trade after reconnect MUST NOT resurrect pre-outage peak or fire HookDSL before 60s & 6-slot warmup!',
  )

  // Also verify cold-start 5s (<60s warmup) AND 61s with only 5 trade-seconds (<6 slots) both keep drawdown/bounce null!
  const engSparse = new MicrostructureEngine()
  for (const s of [0, 2, 4]) {
    engSparse.onAggTrade('um', 'ETHUSDC', 1560 - s * 2, 50, s === 0 ? false : true, t0 + s * 1_000)
    engSparse.onBookTicker('um', 'ETHUSDC', 1551.9, 20, 1552.1, 20, t0 + s * 1_000)
  }
  const snap5s = engSparse.snapshot('um', 'ETHUSDC', t0 + 5_000)
  assert.equal(snap5s.sweepRejection15m, 'INSUFFICIENT_DATA')
  assert.equal(snap5s.drawdownFromHighBps15m, null, '5s cold start MUST keep drawdownFromHighBps15m null')
  assert.equal(snap5s.bounceFromLowBps15m, null, '5s cold start MUST keep bounceFromLowBps15m null')

  // Advance to 61s with exactly 5 distinct trade seconds ([0, 20, 40, 50, 60] -> length=5 < 6)
  const engFiveSlots = new MicrostructureEngine()
  for (const [idx, s] of [0, 20, 40, 50, 60].entries()) {
    const px = idx < 3 ? 1560 : 1553
    engFiveSlots.onAggTrade('um', 'ETHUSDC', px, 60, idx >= 3, t0 + s * 1_000)
    engFiveSlots.onBookTicker('um', 'ETHUSDC', px - 0.1, 20, px + 0.1, 20, t0 + s * 1_000)
  }
  const snap61sFiveSlots = engFiveSlots.snapshot('um', 'ETHUSDC', t0 + 61_000)
  assert.equal(snap61sFiveSlots.tradeWarmupSec, 61)
  assert.equal(snap61sFiveSlots.sweepRejection15m, 'INSUFFICIENT_DATA')
  assert.equal(snap61sFiveSlots.drawdownFromHighBps15m, null, 'Only 5 trade-seconds MUST keep drawdown null')
  assert.equal(snap61sFiveSlots.bounceFromLowBps15m, null, 'Only 5 trade-seconds MUST keep bounce null')

  // Recheck Counterexample #1: Pre-blackout 5m absorption (continuous sells / continuous buys / no prior trades)
  // MUST NOT leak into post-reconnect 1-trade snapshot (`0.01 ETH @ 1550` at t0+137s after last trade at t0+90s);
  // all 3 pre-blackout histories must report `absorptionReady === false` and `absorption === 'NONE'`,
  // and only classify BULLISH_ABSORPTION / BEARISH_ABSORPTION after fresh unbroken epoch evidence accumulates!
  for (const preMode of ['sell', 'buy', 'none'] as const) {
    const engAbs = new MicrostructureEngine()
    engAbs.onBookTicker('um', 'ETHUSDC', 1549.95, 40, 1550.05, 40, t0)
    if (preMode !== 'none') {
      const isSellerAgg = preMode === 'sell'
      for (let s = 0; s <= 90; s += 5) {
        engAbs.onAggTrade('um', 'ETHUSDC', 1550.0, 8, isSellerAgg, t0 + s * 1_000)
        engAbs.onBookTicker('um', 'ETHUSDC', 1549.95, 40, 1550.05, 40, t0 + s * 1_000)
      }
      const preSnap = engAbs.snapshot('um', 'ETHUSDC', t0 + 91_000)
      assert.equal(preSnap.absorptionReady, true)
      assert.equal(preSnap.absorption, preMode === 'sell' ? 'BULLISH_ABSORPTION' : 'BEARISH_ABSORPTION')
    }

    // Stall trade stream for 45s while BBO stays live at t0 + 135s
    engAbs.onBookTicker('um', 'ETHUSDC', 1549.95, 40, 1550.05, 40, t0 + 135_000)
    const stallSnap = engAbs.snapshot('um', 'ETHUSDC', t0 + 135_000)
    assert.equal(stallSnap.tradeStreamLive, false)
    assert.equal(stallSnap.absorptionReady, false)
    assert.equal(stallSnap.absorption, 'NONE')

    // Reconnect with a SINGLE tiny 0.01 ETH aggressive buy at t0 + 137s ($15.50 notional)
    engAbs.onAggTrade('um', 'ETHUSDC', 1550.0, 0.01, false, t0 + 137_000)
    engAbs.onBookTicker('um', 'ETHUSDC', 1549.95, 40, 1550.05, 40, t0 + 137_000)
    const postOneTrade = engAbs.snapshot('um', 'ETHUSDC', t0 + 137_000)
    assert.equal(postOneTrade.tradeStreamLive, true)
    assert.equal(
      postOneTrade.absorptionReady,
      false,
      `[${preMode}] 1 tiny reconnect trade MUST mark absorptionReady=false`,
    )
    assert.equal(
      postOneTrade.absorption,
      'NONE',
      `[${preMode}] pre-blackout 5m trades MUST NOT leak into post-reconnect absorption!`,
    )
    assert.equal(postOneTrade.rawAbsorption5m, 'NONE')

    // Now accumulate sufficient fresh unbroken post-reconnect evidence (>=10s, >=5 slots, >=75k USDC on ETH)
    const targetDir = preMode === 'buy' ? 'BULLISH_ABSORPTION' : 'BEARISH_ABSORPTION'
    const postIsSellerAgg = targetDir === 'BULLISH_ABSORPTION'
    for (let s = 139; s <= 155; s += 2) {
      engAbs.onAggTrade('um', 'ETHUSDC', 1550.0, 8, postIsSellerAgg, t0 + s * 1_000)
      engAbs.onBookTicker('um', 'ETHUSDC', 1549.95, 40, 1550.05, 40, t0 + s * 1_000)
    }
    const recoveredSnap = engAbs.snapshot('um', 'ETHUSDC', t0 + 156_000)
    assert.equal(recoveredSnap.absorptionReady, true)
    assert.equal(recoveredSnap.absorption, targetDir)
  }
})

test('[v3.3.3 Alignment] 04:43 BTC 跨断流 61s 新世代吸收与滚动 5m 指标同屏无歧义对齐（epochTakerBuyRatio5m vs takerBuyRatio5m）', () => {
  const eng = new MicrostructureEngine()
  const t0 = 1_797_800_000_000

  // Phase 1 (t0 .. t0 + 120s): Heavy aggressive buying @ 46335 before a 35s stream gap
  for (let s = 0; s <= 120; s += 10) {
    eng.onAggTrade('um', 'BTCUSDC', 46335.0, 0.8, false, t0 + s * 1_000) // aggressive buy
    eng.onBookTicker('um', 'BTCUSDC', 46334.9, 5, 46335.1, 5, t0 + s * 1_000)
  }

  // Phase 2 (t0 + 156s .. t0 + 217s, 61s unbroken new epoch after 36s gap):
  // Heavy aggressive selling absorbed tightly at 46331.5..46332.0 (new epoch buy ratio ~0.20 <= 0.42,
  // while 5m rolling ring [t0..t0+217s] still includes Phase 1 buys so rolling takerBuyRatio5m > 0.43!)
  const newEpochStart = t0 + 156_000
  for (let s = 156; s <= 217; s += 5) {
    // Aggressive sell 0.9 BTC + small buy 0.22 BTC -> ~19.6% buy ratio in new epoch
    eng.onAggTrade('um', 'BTCUSDC', 46331.6, 0.9, true, t0 + s * 1_000)
    eng.onAggTrade('um', 'BTCUSDC', 46331.8, 0.22, false, t0 + s * 1_000 + 200)
    eng.onBookTicker('um', 'BTCUSDC', 46331.7, 12, 46331.9, 6, t0 + s * 1_000 + 300)
  }

  const snap = eng.snapshot('um', 'BTCUSDC', t0 + 217_500)
  assert.equal(snap.live, true)
  assert.equal(snap.tradeStreamLive, true)
  assert.equal(snap.tradeEpochAt, newEpochStart)
  assert.equal(snap.tradeWarmupSec, 61)
  assert.ok(snap.epochSlotCount5m >= 12)
  assert.equal(snap.lastTradePrice, 46331.8)
  assert.equal(snap.lastTradeTs, t0 + 216_200)

  // Rolling 5m includes Phase 1 buyers (> 0.42), whereas current unbroken epoch is <= 0.42 and matches absorption!
  assert.ok(snap.takerBuyRatio5m != null && snap.takerBuyRatio5m > 0.43, `expected rolling 5m > 0.43, got ${snap.takerBuyRatio5m}`)
  assert.ok(
    snap.epochTakerBuyRatio5m != null && snap.epochTakerBuyRatio5m <= 0.42,
    `expected epoch 5m <= 0.42, got ${snap.epochTakerBuyRatio5m}`,
  )
  assert.ok(snap.epochDisplacementBps5m != null && snap.epochDisplacementBps5m >= -8)
  assert.ok(snap.epochDrawdownFromHighBps5m != null && snap.epochDrawdownFromHighBps5m <= 8)
  assert.equal(snap.absorptionReady, true)
  assert.equal(snap.absorption, 'BULLISH_ABSORPTION')
})
