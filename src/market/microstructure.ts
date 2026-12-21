import type { Market } from '../shared/model'

export type AbsorptionSignal = 'BULLISH_ABSORPTION' | 'BEARISH_ABSORPTION' | 'NONE'
export type SweepRejectionSignal =
  | 'BULLISH_SWEEP_REJECTION'
  | 'BEARISH_SWEEP_REJECTION'
  | 'NONE'
  | 'INSUFFICIENT_DATA'
export type FlowToxicityState = 'NORMAL' | 'TOXIC_DUMP' | 'TOXIC_SQUEEZE'

export type MicrostructureSnapshot = {
  symbol: string
  market: Market
  asOf: number
  live: boolean
  tradeStreamLive: boolean
  warmupSec: number
  tradeWarmupSec: number
  lastTradePrice: number | null
  lastTradeTs: number
  tradeEpochAt: number
  epochSlotCount5m: number
  epochTakerBuyRatio5m: number | null
  epochDisplacementBps5m: number | null
  epochDrawdownFromHighBps5m: number | null
  epochBounceFromLowBps5m: number | null
  bidPrice: number | null
  askPrice: number | null
  midPrice: number | null
  spreadBps: number | null
  microprice: number | null
  depthMicroprice: number | null
  microSkewBps: number | null
  depthImbalance5: number | null
  ofi10sUsdt: number
  ofi1mUsdt: number
  ofi5mUsdt: number
  ofiNorm1m: number | null
  ofiNorm5m: number | null
  cvd1mUsdt: number
  cvd5mUsdt: number
  cvd15mUsdt: number
  takerBuyRatio1m: number | null
  takerBuyRatio5m: number | null
  takerBuyRatio15m: number | null
  velocityBps5s: number
  displacementBps5m: number
  impactBpsPer100k5m: number | null
  absorptionReady: boolean
  absorption: AbsorptionSignal
  rawAbsorption5m: AbsorptionSignal
  sweepRejection15m: SweepRejectionSignal
  high15mPrice: number | null
  low15mPrice: number | null
  drawdownFromHighBps15m: number | null
  bounceFromLowBps15m: number | null
  vpin: number | null
  vpinBuckets: number
  flowToxicity: FlowToxicityState
  vwap1h: number | null
  vwap4h: number | null
  vwap1hDistBps: number | null
  poc1h: number | null
  val1h: number | null
  vah1h: number | null
}

type OfiSecSlot = {
  sec: number
  netQuote: number
  grossQuote: number
}

type TradeSecSlot = {
  sec: number
  buyQuote: number
  sellQuote: number
  firstPrice: number
  lastPrice: number
  highPrice: number
  lowPrice: number
  count: number
}

type MinuteProfileSlot = {
  min: number
  sumQuote: number
  sumBase: number
  bins: Map<number, number>
}

type VpinBucket = {
  buyQuote: number
  sellQuote: number
}

type SymbolMicroState = {
  firstEventAt: number
  lastEventAt: number
  bboTs: number
  bidPrice: number
  bidQty: number
  askPrice: number
  askQty: number
  depthTs: number
  depthMicroprice: number | null
  depthImbalance5: number | null
  lastTradePrice: number
  lastTradeTs: number
  tradeEpochAt: number
  ofiRing: OfiSecSlot[]
  tradeRing: TradeSecSlot[]
  minuteRing: MinuteProfileSlot[]
  vpinBucketSize: number
  vpinBuckets: VpinBucket[]
  curBucketBuy: number
  curBucketSell: number
  seenTradeIds: Set<string>
  seenTradeQueue: string[]
}

const OFI_RING_SIZE = 300 // 5m at 1s resolution
const TRADE_RING_SIZE = 900 // 15m at 1s resolution
const MINUTE_RING_SIZE = 240 // 4h at 1m resolution
const MAX_VPIN_BUCKETS = 20
const SEEN_TRADE_IDS_CAP = 512
const LOG_BIN_STEP = 0.001 // 10 bps logarithmic price bin for scale-free Volume Profile POC/VAL/VAH

function roundNum(val: number | null, digits = 4): number | null {
  if (val == null || !Number.isFinite(val)) return null
  const f = 10 ** digits
  return Math.round(val * f) / f
}

function priceToBin(price: number): number {
  return Math.round(Math.log(price) / LOG_BIN_STEP)
}

function binToPrice(bin: number): number {
  return Math.exp(bin * LOG_BIN_STEP)
}

function defaultVpinBucketSize(symbol: string): number {
  const s = symbol.toUpperCase()
  if (s.startsWith('BTC')) return 250_000
  if (s.startsWith('ETH')) return 150_000
  if (s.startsWith('SOL') || s.startsWith('BNB')) return 60_000
  return 25_000
}

export class MicrostructureEngine {
  private states = new Map<string, SymbolMicroState>()

  private key(market: Market, symbol: string): string {
    return `${market}:${symbol.trim().toUpperCase()}`
  }

  private getOrCreate(market: Market, symbol: string, now: number): SymbolMicroState {
    const sym = symbol.trim().toUpperCase()
    const k = `${market}:${sym}`
    let st = this.states.get(k)
    if (!st) {
      st = {
        firstEventAt: now,
        lastEventAt: now,
        bboTs: 0,
        bidPrice: 0,
        bidQty: 0,
        askPrice: 0,
        askQty: 0,
        depthTs: 0,
        depthMicroprice: null,
        depthImbalance5: null,
        lastTradePrice: 0,
        lastTradeTs: 0,
        tradeEpochAt: 0,
        ofiRing: Array.from({ length: OFI_RING_SIZE }, () => ({ sec: 0, netQuote: 0, grossQuote: 0 })),
        tradeRing: Array.from({ length: TRADE_RING_SIZE }, () => ({
          sec: 0,
          buyQuote: 0,
          sellQuote: 0,
          firstPrice: 0,
          lastPrice: 0,
          highPrice: 0,
          lowPrice: 0,
          count: 0,
        })),
        minuteRing: Array.from({ length: MINUTE_RING_SIZE }, () => ({
          min: 0,
          sumQuote: 0,
          sumBase: 0,
          bins: new Map(),
        })),
        vpinBucketSize: defaultVpinBucketSize(sym),
        vpinBuckets: [],
        curBucketBuy: 0,
        curBucketSell: 0,
        seenTradeIds: new Set(),
        seenTradeQueue: [],
      }
      this.states.set(k, st)
    }
    return st
  }

  /**
   * Cont, Kukanov & Stoikov (2014) Order Flow Imbalance (OFI) + Stoikov (2018) Top-of-Book Microprice
   */
  onBookTicker(
    market: Market,
    symbol: string,
    bidPrice: number,
    bidQty: number,
    askPrice: number,
    askQty: number,
    ts = Date.now(),
  ): void {
    if (
      !Number.isFinite(bidPrice) ||
      !Number.isFinite(askPrice) ||
      !Number.isFinite(bidQty) ||
      !Number.isFinite(askQty) ||
      bidPrice <= 0 ||
      askPrice < bidPrice ||
      bidQty < 0 ||
      askQty < 0
    ) {
      return
    }
    const eventTs = Number.isFinite(ts) && ts > 0 ? ts : Date.now()
    const st = this.getOrCreate(market, symbol, eventTs)
    if (st.bboTs > 0 && eventTs < st.bboTs) return

    if (st.bboTs > 0 && eventTs - st.bboTs <= 15_000 && st.bidPrice > 0 && st.askPrice >= st.bidPrice) {
      let deltaBid = 0
      if (bidPrice > st.bidPrice) deltaBid = bidQty
      else if (bidPrice === st.bidPrice) deltaBid = bidQty - st.bidQty
      else deltaBid = -st.bidQty

      let deltaAsk = 0
      if (askPrice < st.askPrice) deltaAsk = askQty
      else if (askPrice === st.askPrice) deltaAsk = askQty - st.askQty
      else deltaAsk = -st.askQty

      const mid = (bidPrice + askPrice) / 2
      const netOfiQuote = (deltaBid - deltaAsk) * mid
      const grossOfiQuote = (Math.abs(deltaBid) + Math.abs(deltaAsk)) * mid
      if (grossOfiQuote > 0) {
        const sec = Math.floor(eventTs / 1000)
        const idx = ((sec % OFI_RING_SIZE) + OFI_RING_SIZE) % OFI_RING_SIZE
        const slot = st.ofiRing[idx]
        if (slot.sec !== sec) {
          slot.sec = sec
          slot.netQuote = 0
          slot.grossQuote = 0
        }
        slot.netQuote += netOfiQuote
        slot.grossQuote += grossOfiQuote
      }
    }

    st.bboTs = eventTs
    st.bidPrice = bidPrice
    st.bidQty = bidQty
    st.askPrice = askPrice
    st.askQty = askQty
    st.lastEventAt = Math.max(st.lastEventAt, eventTs)
  }

  /**
   * Multi-level Depth20 update: computes 5-level exponentially weighted microprice & queue imbalance,
   * and updates BBO when fresher than bookTicker.
   */
  onDepth(
    market: Market,
    symbol: string,
    bids: Array<[string | number, string | number]>,
    asks: Array<[string | number, string | number]>,
    ts = Date.now(),
  ): void {
    if (!Array.isArray(bids) || !Array.isArray(asks) || !bids.length || !asks.length) return
    const eventTs = Number.isFinite(ts) && ts > 0 ? ts : Date.now()
    const b0p = Number(bids[0]?.[0])
    const b0q = Number(bids[0]?.[1])
    const a0p = Number(asks[0]?.[0])
    const a0q = Number(asks[0]?.[1])
    if (!(b0p > 0 && a0p >= b0p && b0q >= 0 && a0q >= 0)) return

    const st = this.getOrCreate(market, symbol, eventTs)
    if (eventTs >= st.bboTs) {
      this.onBookTicker(market, symbol, b0p, b0q, a0p, a0q, eventTs)
    }

    // Top-5 exponential decay weights: [1.0, 0.65, 0.42, 0.27, 0.18]
    const weights = [1.0, 0.65, 0.42, 0.27, 0.18]
    let wBidNotional = 0
    let wAskNotional = 0
    const levels = Math.min(5, bids.length, asks.length)
    for (let i = 0; i < levels; i++) {
      const bp = Number(bids[i][0])
      const bq = Number(bids[i][1])
      const ap = Number(asks[i][0])
      const aq = Number(asks[i][1])
      if (bp > 0 && bq > 0) wBidNotional += weights[i] * bp * bq
      if (ap > 0 && aq > 0) wAskNotional += weights[i] * ap * aq
    }
    const totalW = wBidNotional + wAskNotional
    if (totalW > 0) {
      st.depthImbalance5 = (wBidNotional - wAskNotional) / totalW
      st.depthMicroprice = (b0p * wAskNotional + a0p * wBidNotional) / totalW
      st.depthTs = eventTs
    }
    st.lastEventAt = Math.max(st.lastEventAt, eventTs)
  }

  /**
   * Aggregated Trade stream: updates 1s CVD/velocity ring, 1m Rolling VWAP/POC profile, and Easley-Lopez de Prado VPIN buckets.
   * Note Binance aggTrade `isBuyerMaker === true` means the SELLER crossed the spread (aggressive sell).
   */
  onAggTrade(
    market: Market,
    symbol: string,
    price: number,
    qty: number,
    isBuyerMaker: boolean,
    ts = Date.now(),
    tradeId?: string | number,
  ): void {
    if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) return
    const eventTs = Number.isFinite(ts) && ts > 0 ? ts : Date.now()
    const st = this.getOrCreate(market, symbol, eventTs)
    if (tradeId != null && tradeId !== '') {
      const tid = String(tradeId)
      if (st.seenTradeIds.has(tid)) return
      st.seenTradeIds.add(tid)
      st.seenTradeQueue.push(tid)
      if (st.seenTradeQueue.length > SEEN_TRADE_IDS_CAP) {
        const oldest = st.seenTradeQueue.shift()
        if (oldest !== undefined) st.seenTradeIds.delete(oldest)
      }
    }
    const quoteVol = price * qty
    const isAggBuy = !isBuyerMaker

    // 1. 1-second trade ring (15m rolling CVD & 5s velocity)
    const sec = Math.floor(eventTs / 1000)
    const tIdx = ((sec % TRADE_RING_SIZE) + TRADE_RING_SIZE) % TRADE_RING_SIZE
    const tSlot = st.tradeRing[tIdx]
    if (tSlot.sec !== sec) {
      tSlot.sec = sec
      tSlot.buyQuote = 0
      tSlot.sellQuote = 0
      tSlot.firstPrice = price
      tSlot.lastPrice = price
      tSlot.highPrice = price
      tSlot.lowPrice = price
      tSlot.count = 0
    }
    if (isAggBuy) tSlot.buyQuote += quoteVol
    else tSlot.sellQuote += quoteVol
    if (tSlot.count === 0) {
      tSlot.firstPrice = price
      tSlot.highPrice = price
      tSlot.lowPrice = price
    } else {
      if (price > tSlot.highPrice) tSlot.highPrice = price
      if (price < tSlot.lowPrice) tSlot.lowPrice = price
    }
    tSlot.lastPrice = price
    tSlot.count += 1

    // 2. 1-minute rolling VWAP & Volume Profile (4h rolling)
    const min = Math.floor(eventTs / 60_000)
    const mIdx = ((min % MINUTE_RING_SIZE) + MINUTE_RING_SIZE) % MINUTE_RING_SIZE
    const mSlot = st.minuteRing[mIdx]
    if (mSlot.min !== min) {
      mSlot.min = min
      mSlot.sumQuote = 0
      mSlot.sumBase = 0
      mSlot.bins.clear()
    }
    mSlot.sumQuote += quoteVol
    mSlot.sumBase += qty
    const bin = priceToBin(price)
    mSlot.bins.set(bin, (mSlot.bins.get(bin) ?? 0) + quoteVol)

    // 3. Volume-clock VPIN bucket filling
    this.recalibrateVpinBucketIfNeeded(st, min)
    let rem = quoteVol
    const cap = Math.max(1_000, st.vpinBucketSize)
    // Cap loop iterations to avoid pathological micro-bucket bursts
    let guard = 0
    while (rem > 0 && guard < 32) {
      guard++
      const curFill = st.curBucketBuy + st.curBucketSell
      const space = Math.max(0, cap - curFill)
      if (rem >= space && space > 0) {
        if (isAggBuy) st.curBucketBuy += space
        else st.curBucketSell += space
        st.vpinBuckets.push({ buyQuote: st.curBucketBuy, sellQuote: st.curBucketSell })
        if (st.vpinBuckets.length > MAX_VPIN_BUCKETS) {
          st.vpinBuckets.splice(0, st.vpinBuckets.length - MAX_VPIN_BUCKETS)
        }
        st.curBucketBuy = 0
        st.curBucketSell = 0
        rem -= space
      } else {
        if (isAggBuy) st.curBucketBuy += rem
        else st.curBucketSell += rem
        rem = 0
      }
    }

    if (st.tradeEpochAt <= 0 || (st.lastTradeTs > 0 && eventTs - st.lastTradeTs >= 30_000)) {
      st.tradeEpochAt = eventTs
    }
    st.lastTradePrice = price
    st.lastTradeTs = Math.max(st.lastTradeTs, eventTs)
    st.lastEventAt = Math.max(st.lastEventAt, eventTs)
  }

  /**
   * Warm-starts 1h/4h VWAP, POC/VAL/VAH, and VPIN bucket sizing from historical 1m/15m bars
   * when no prior live stream history exists for that minute.
   */
  seedFromBars(
    market: Market,
    symbol: string,
    bars: Array<{
      time: number // seconds or ms
      open: number
      high: number
      low: number
      close: number
      volume?: number
      quoteVolume?: number
    }>,
    now = Date.now(),
  ): void {
    if (!Array.isArray(bars) || !bars.length) return
    const st = this.getOrCreate(market, symbol, now)
    let total1hQuote = 0
    const cutoff1hMin = Math.floor(now / 60_000) - 60
    const cutoff4hMin = Math.floor(now / 60_000) - MINUTE_RING_SIZE

    for (const b of bars) {
      const tsMs = b.time > 1e11 ? b.time : b.time * 1000
      const min = Math.floor(tsMs / 60_000)
      if (min <= cutoff4hMin) continue
      const typicalPx = (b.high + b.low + b.close) / 3
      const vol = Number(b.volume ?? 0)
      if (!(typicalPx > 0 && vol >= 0)) continue
      const qVol = b.quoteVolume && b.quoteVolume > 0 ? b.quoteVolume : typicalPx * vol
      if (min > cutoff1hMin) total1hQuote += qVol

      const mIdx = ((min % MINUTE_RING_SIZE) + MINUTE_RING_SIZE) % MINUTE_RING_SIZE
      const slot = st.minuteRing[mIdx]
      // Never overwrite real live aggTrade buckets with coarse bar approximations
      if (slot.min === min && slot.sumBase > 0) continue
      slot.min = min
      slot.sumQuote = qVol
      slot.sumBase = vol
      slot.bins.clear()
      const bin = priceToBin(typicalPx)
      slot.bins.set(bin, qVol)
    }

    if (total1hQuote > 50_000 && st.vpinBuckets.length === 0) {
      st.vpinBucketSize = Math.max(5_000, total1hQuote / 50)
    }
  }

  private recalibrateVpinBucketIfNeeded(st: SymbolMicroState, currentMin: number) {
    // Only recalibrate cleanly at bucket boundaries when at least 30m of minute data is available
    if (st.curBucketBuy + st.curBucketSell > 0) return
    let mins = 0
    let quote1h = 0
    for (const m of st.minuteRing) {
      if (m.min > currentMin - 60 && m.min <= currentMin && m.sumQuote > 0) {
        mins++
        quote1h += m.sumQuote
      }
    }
    if (mins >= 20 && quote1h > 25_000) {
      const extrapolated1h = (quote1h / mins) * 60
      st.vpinBucketSize = Math.max(5_000, extrapolated1h / 50)
    }
  }

  peekBbo(market: Market, symbol: string, maxAgeMs = 10_000, now = Date.now()): { bidPrice: number; askPrice: number; ts: number } | undefined {
    const st = this.states.get(this.key(market, symbol))
    if (!st || st.bboTs <= 0 || Math.abs(now - st.bboTs) > maxAgeMs || !(st.bidPrice > 0 && st.askPrice >= st.bidPrice)) {
      return undefined
    }
    return { bidPrice: st.bidPrice, askPrice: st.askPrice, ts: st.bboTs }
  }

  snapshot(market: Market, symbol: string, now = Date.now()): MicrostructureSnapshot {
    const sym = symbol.trim().toUpperCase()
    const st = this.states.get(this.key(market, sym))
    if (!st) {
      return {
        symbol: sym,
        market,
        asOf: 0,
        live: false,
        tradeStreamLive: false,
        warmupSec: 0,
        tradeWarmupSec: 0,
        lastTradePrice: null,
        lastTradeTs: 0,
        tradeEpochAt: 0,
        epochSlotCount5m: 0,
        epochTakerBuyRatio5m: null,
        epochDisplacementBps5m: null,
        epochDrawdownFromHighBps5m: null,
        epochBounceFromLowBps5m: null,
        bidPrice: null,
        askPrice: null,
        midPrice: null,
        spreadBps: null,
        microprice: null,
        depthMicroprice: null,
        microSkewBps: null,
        depthImbalance5: null,
        ofi10sUsdt: 0,
        ofi1mUsdt: 0,
        ofi5mUsdt: 0,
        ofiNorm1m: null,
        ofiNorm5m: null,
        cvd1mUsdt: 0,
        cvd5mUsdt: 0,
        cvd15mUsdt: 0,
        takerBuyRatio1m: null,
        takerBuyRatio5m: null,
        takerBuyRatio15m: null,
        velocityBps5s: 0,
        displacementBps5m: 0,
        impactBpsPer100k5m: null,
        absorptionReady: false,
        absorption: 'NONE',
        rawAbsorption5m: 'NONE',
        sweepRejection15m: 'INSUFFICIENT_DATA',
        high15mPrice: null,
        low15mPrice: null,
        drawdownFromHighBps15m: null,
        bounceFromLowBps15m: null,
        vpin: null,
        vpinBuckets: 0,
        flowToxicity: 'NORMAL',
        vwap1h: null,
        vwap4h: null,
        vwap1hDistBps: null,
        poc1h: null,
        val1h: null,
        vah1h: null,
      }
    }

    const curSec = Math.floor(now / 1000)
    const curMin = Math.floor(now / 60_000)
    const live = now - st.lastEventAt < 12_000
    const tradeStreamLive =
      st.lastTradeTs > 0 && now - st.lastTradeTs < 30_000 && st.lastTradeTs <= now + 5_000
    const warmupSec = Math.max(0, Math.floor((now - st.firstEventAt) / 1000))
    const tradeWarmupSec =
      tradeStreamLive && st.tradeEpochAt > 0 && now >= st.tradeEpochAt
        ? Math.floor((now - st.tradeEpochAt) / 1000)
        : 0
    const epochStartSec = st.tradeEpochAt > 0 ? Math.floor(st.tradeEpochAt / 1000) : Infinity

    // 1. BBO & Stoikov Microprice (strictly require <15s freshness matching depthMicroprice!)
    const hasFreshBbo =
      st.bboTs > 0 && now - st.bboTs < 15_000 && st.bboTs <= now + 5_000 && st.bidPrice > 0 && st.askPrice >= st.bidPrice
    const bidPrice = hasFreshBbo ? st.bidPrice : null
    const askPrice = hasFreshBbo ? st.askPrice : null
    const midPrice = hasFreshBbo ? (st.bidPrice + st.askPrice) / 2 : st.lastTradePrice > 0 ? st.lastTradePrice : null
    const spreadBps =
      hasFreshBbo && midPrice && midPrice > 0 ? ((st.askPrice - st.bidPrice) / midPrice) * 10_000 : null

    let microprice: number | null = null
    if (hasFreshBbo) {
      const qSum = st.bidQty + st.askQty
      microprice = qSum > 0 ? (st.bidPrice * st.askQty + st.askPrice * st.bidQty) / qSum : midPrice
    }
    const hasFreshDepth = st.depthTs > 0 && now - st.depthTs < 15_000
    const depthMicroprice = hasFreshDepth ? st.depthMicroprice : null
    const depthImbalance5 = hasFreshDepth ? st.depthImbalance5 : null
    const effMicro = depthMicroprice ?? microprice
    const microSkewBps =
      effMicro != null && midPrice != null && midPrice > 0 ? ((effMicro - midPrice) / midPrice) * 10_000 : null

    // 2. Cont-Kukanov-Stoikov OFI windows (10s, 1m, 5m)
    let ofi10s = 0
    let ofi1m = 0
    let ofi1mGross = 0
    let ofi5m = 0
    let ofi5mGross = 0
    for (const slot of st.ofiRing) {
      if (slot.sec <= 0 || slot.sec > curSec) continue
      const age = curSec - slot.sec
      if (age < 300) {
        ofi5m += slot.netQuote
        ofi5mGross += slot.grossQuote
        if (age < 60) {
          ofi1m += slot.netQuote
          ofi1mGross += slot.grossQuote
          if (age < 10) {
            ofi10s += slot.netQuote
          }
        }
      }
    }
    const ofiNorm1m = ofi1mGross > 0 ? ofi1m / ofi1mGross : null
    const ofiNorm5m = ofi5mGross > 0 ? ofi5m / ofi5mGross : null

    // 3. Multi-window CVD, Taker Ratios, 5s Velocity & 5m Absorption
    let buy1m = 0,
      sell1m = 0,
      buy5m = 0,
      sell5m = 0,
      buy15m = 0,
      sell15m = 0
    let earliest5sSec = Infinity,
      earliest5sPx = 0,
      latest5sSec = -1,
      latest5sPx = 0
    let earliest5mSec = Infinity,
      earliest5mPx = 0,
      latest5mSec = -1,
      latest5mPx = 0
    let epochBuy5m = 0,
      epochSell5m = 0,
      epoch5mSlotCount = 0,
      epochEarliest5mSec = Infinity,
      epochEarliest5mPx = 0,
      epochLatest5mSec = -1,
      epochLatest5mPx = 0,
      epochHigh5mPx = 0,
      epochLow5mPx = Infinity
    let high15mPx = 0,
      high15mSec = -1,
      low15mPx = Infinity,
      low15mSec = -1
    const active15mSlots: TradeSecSlot[] = []

    for (const slot of st.tradeRing) {
      if (slot.sec <= 0 || slot.sec > curSec || slot.count <= 0) continue
      const age = curSec - slot.sec
      if (age < 900) {
        active15mSlots.push(slot)
        buy15m += slot.buyQuote
        sell15m += slot.sellQuote
        const sHigh = slot.highPrice > 0 ? slot.highPrice : Math.max(slot.firstPrice, slot.lastPrice)
        const sLow = slot.lowPrice > 0 ? slot.lowPrice : Math.min(slot.firstPrice, slot.lastPrice)
        // Only track 15m sweep extremes within the current unbroken (<30s gap) trade-stream epoch
        if (slot.sec >= epochStartSec) {
          // Tie-break to the MOST RECENT touch of the extreme so re-testing the peak resets post-peak tracking
          if (sHigh > high15mPx || (sHigh === high15mPx && slot.sec > high15mSec)) {
            high15mPx = sHigh
            high15mSec = slot.sec
          }
          if (sLow < low15mPx || (sLow === low15mPx && slot.sec > low15mSec)) {
            low15mPx = sLow
            low15mSec = slot.sec
          }
        }
        if (age < 300) {
          buy5m += slot.buyQuote
          sell5m += slot.sellQuote
          if (slot.sec < earliest5mSec) {
            earliest5mSec = slot.sec
            earliest5mPx = slot.firstPrice
          }
          if (slot.sec > latest5mSec) {
            latest5mSec = slot.sec
            latest5mPx = slot.lastPrice
          }
          if (slot.sec >= epochStartSec) {
            epochBuy5m += slot.buyQuote
            epochSell5m += slot.sellQuote
            epoch5mSlotCount += 1
            if (sHigh > epochHigh5mPx) epochHigh5mPx = sHigh
            if (sLow < epochLow5mPx) epochLow5mPx = sLow
            if (slot.sec < epochEarliest5mSec) {
              epochEarliest5mSec = slot.sec
              epochEarliest5mPx = slot.firstPrice
            }
            if (slot.sec > epochLatest5mSec) {
              epochLatest5mSec = slot.sec
              epochLatest5mPx = slot.lastPrice
            }
          }
          if (age < 60) {
            buy1m += slot.buyQuote
            sell1m += slot.sellQuote
            if (age <= 5) {
              if (slot.sec < earliest5sSec) {
                earliest5sSec = slot.sec
                earliest5sPx = slot.firstPrice
              }
              if (slot.sec > latest5sSec) {
                latest5sSec = slot.sec
                latest5sPx = slot.lastPrice
              }
            }
          }
        }
      }
    }

    const refNowPx = midPrice ?? (latest5mPx > 0 ? latest5mPx : null)
    const velocityBps5s =
      earliest5sPx > 0 && (latest5sPx > 0 || refNowPx)
        ? (((refNowPx ?? latest5sPx) - earliest5sPx) / earliest5sPx) * 10_000
        : 0
    const displacementBps5m =
      earliest5mPx > 0 && (latest5mPx > 0 || refNowPx)
        ? (((refNowPx ?? latest5mPx) - earliest5mPx) / earliest5mPx) * 10_000
        : 0
    const epochDisplacementBps5m =
      epochEarliest5mPx > 0 && (epochLatest5mPx > 0 || refNowPx)
        ? (((refNowPx ?? epochLatest5mPx) - epochEarliest5mPx) / epochEarliest5mPx) * 10_000
        : 0
    const epochDrawdownFromHighBps5m =
      epochHigh5mPx > 0 && refNowPx != null && refNowPx > 0
        ? Math.max(0, ((epochHigh5mPx - refNowPx) / epochHigh5mPx) * 10_000)
        : 0
    const epochBounceFromLowBps5m =
      epochLow5mPx < Infinity && epochLow5mPx > 0 && refNowPx != null && refNowPx > 0
        ? Math.max(0, ((refNowPx - epochLow5mPx) / epochLow5mPx) * 10_000)
        : 0

    const cvd1mUsdt = buy1m - sell1m
    const cvd5mUsdt = buy5m - sell5m
    const cvd15mUsdt = buy15m - sell15m
    const tot1m = buy1m + sell1m
    const tot5m = buy5m + sell5m
    const tot15m = buy15m + sell15m
    const takerBuyRatio1m = tot1m > 0 ? buy1m / tot1m : null
    const takerBuyRatio5m = tot5m > 0 ? buy5m / tot5m : null
    const takerBuyRatio15m = tot15m > 0 ? buy15m / tot15m : null

    const absCvd5m = Math.abs(cvd5mUsdt)
    const impactBpsPer100k5m = absCvd5m >= 10_000 ? (Math.abs(displacementBps5m) / absCvd5m) * 100_000 : null

    // Absorption detection: strictly uses ONLY the current unbroken trade-stream epoch (`slot.sec >= epochStartSec`)
    // so pre-blackout volume/direction can NEVER pollute post-reconnect absorption classification!
    // Consumers MUST check `absorptionReady === true` before treating `absorption` as available evidence.
    const minAbsVol5m = Math.max(15_000, st.vpinBucketSize * 0.5)
    const epochTot5m = epochBuy5m + epochSell5m
    const epochTakerBuyRatio5m = epochTot5m > 0 ? epochBuy5m / epochTot5m : null
    const absorptionReady =
      live &&
      tradeStreamLive &&
      tradeWarmupSec >= 10 &&
      epoch5mSlotCount >= 5 &&
      epochTot5m >= minAbsVol5m &&
      epochTakerBuyRatio5m != null &&
      epochEarliest5mPx > 0 &&
      refNowPx != null &&
      refNowPx > 0

    let absorption: AbsorptionSignal = 'NONE'
    let rawAbsorption5m: AbsorptionSignal = 'NONE'
    if (absorptionReady && epochTakerBuyRatio5m != null) {
      if (
        epochTakerBuyRatio5m <= 0.42 &&
        epochDisplacementBps5m >= -8 &&
        (ofiNorm1m == null || ofiNorm1m >= -0.15)
      ) {
        rawAbsorption5m = 'BULLISH_ABSORPTION'
        if (epochDrawdownFromHighBps5m <= 8) {
          absorption = 'BULLISH_ABSORPTION'
        }
      } else if (
        epochTakerBuyRatio5m >= 0.58 &&
        epochDisplacementBps5m <= 8 &&
        (ofiNorm1m == null || ofiNorm1m <= 0.15)
      ) {
        rawAbsorption5m = 'BEARISH_ABSORPTION'
        if (epochBounceFromLowBps5m <= 8) {
          absorption = 'BEARISH_ABSORPTION'
        }
      }
    }

    // Two-stage 15m Sweep & Rejection telemetry using strictly disjoint [extremeSec - 180, extremeSec] vs (extremeSec, curSec] windows.
    // All 15m extreme/drawdown/bounce outputs share a SINGLE unbroken readiness gate (`tradeWarmupSec >= 60` & `>= 6` unbroken trade seconds).
    const epoch15mSlots = active15mSlots.filter((s) => s.sec >= epochStartSec)
    const ready15m =
      live &&
      tradeStreamLive &&
      tradeWarmupSec >= 60 &&
      epoch15mSlots.length >= 6 &&
      high15mPx > 0 &&
      low15mPx < Infinity &&
      low15mPx > 0 &&
      refNowPx != null &&
      refNowPx > 0
    const rawDrawdown15mBps = ready15m
      ? Math.max(0, ((high15mPx - refNowPx!) / high15mPx) * 10_000)
      : null
    const rawBounce15mBps = ready15m
      ? Math.max(0, ((refNowPx! - low15mPx) / low15mPx) * 10_000)
      : null

    let sweepRejection15m: SweepRejectionSignal = 'INSUFFICIENT_DATA'
    if (ready15m) {
      epoch15mSlots.sort((a, b) => a.sec - b.sec)
      const minLegVol = Math.max(10_000, st.vpinBucketSize * 0.35)
      const hasNoStreamBlackout = (fromSec: number, toSec: number): boolean => {
        let prevSec = fromSec
        for (const s of epoch15mSlots) {
          if (s.sec < fromSec || s.sec > toSec) continue
          if (s.sec - prevSec >= 30) return false
          prevSec = s.sec
        }
        return toSec - prevSec < 30
      }

      let bearishSweepOk = false
      if (
        high15mSec >= curSec - 720 &&
        high15mSec <= curSec - 5 &&
        rawDrawdown15mBps != null &&
        rawDrawdown15mBps >= 10 &&
        (ofiNorm1m == null || ofiNorm1m <= 0.1) &&
        hasNoStreamBlackout(high15mSec, curSec)
      ) {
        let runupBuy = 0,
          runupTot = 0,
          runupSecs = 0
        let postBuy = 0,
          postTot = 0,
          postSecs = 0
        for (const s of epoch15mSlots) {
          if (s.sec >= high15mSec - 180 && s.sec <= high15mSec) {
            runupBuy += s.buyQuote
            runupTot += s.buyQuote + s.sellQuote
            runupSecs++
          } else if (s.sec > high15mSec && s.sec <= curSec) {
            postBuy += s.buyQuote
            postTot += s.buyQuote + s.sellQuote
            postSecs++
          }
        }
        if (
          runupSecs >= 3 &&
          postSecs >= 2 &&
          runupTot >= minLegVol &&
          postTot >= minLegVol &&
          runupBuy / runupTot >= 0.52 &&
          postBuy / postTot <= 0.45
        ) {
          bearishSweepOk = true
        }
      }

      let bullishSweepOk = false
      if (
        low15mSec >= curSec - 720 &&
        low15mSec <= curSec - 5 &&
        rawBounce15mBps != null &&
        rawBounce15mBps >= 10 &&
        (ofiNorm1m == null || ofiNorm1m >= -0.1) &&
        hasNoStreamBlackout(low15mSec, curSec)
      ) {
        let rundownBuy = 0,
          rundownTot = 0,
          rundownSecs = 0
        let postBuy = 0,
          postTot = 0,
          postSecs = 0
        for (const s of epoch15mSlots) {
          if (s.sec >= low15mSec - 180 && s.sec <= low15mSec) {
            rundownBuy += s.buyQuote
            rundownTot += s.buyQuote + s.sellQuote
            rundownSecs++
          } else if (s.sec > low15mSec && s.sec <= curSec) {
            postBuy += s.buyQuote
            postTot += s.buyQuote + s.sellQuote
            postSecs++
          }
        }
        if (
          rundownSecs >= 3 &&
          postSecs >= 2 &&
          rundownTot >= minLegVol &&
          postTot >= minLegVol &&
          rundownBuy / rundownTot <= 0.48 &&
          postBuy / postTot >= 0.55
        ) {
          bullishSweepOk = true
        }
      }

      if (bearishSweepOk && bullishSweepOk) {
        sweepRejection15m =
          high15mSec >= low15mSec ? 'BEARISH_SWEEP_REJECTION' : 'BULLISH_SWEEP_REJECTION'
      } else if (bearishSweepOk) {
        sweepRejection15m = 'BEARISH_SWEEP_REJECTION'
      } else if (bullishSweepOk) {
        sweepRejection15m = 'BULLISH_SWEEP_REJECTION'
      } else {
        sweepRejection15m = 'NONE'
      }
    }

    // 4. VPIN & Flow Toxicity classification
    let vpinSumImb = 0
    let vpinSumTot = 0
    for (const b of st.vpinBuckets) {
      vpinSumImb += Math.abs(b.buyQuote - b.sellQuote)
      vpinSumTot += b.buyQuote + b.sellQuote
    }
    const curPartial = st.curBucketBuy + st.curBucketSell
    if (curPartial >= st.vpinBucketSize * 0.35) {
      vpinSumImb += Math.abs(st.curBucketBuy - st.curBucketSell)
      vpinSumTot += curPartial
    }
    const effectiveBuckets = st.vpinBuckets.length + (curPartial >= st.vpinBucketSize * 0.35 ? 1 : 0)
    const vpin = effectiveBuckets >= 3 && vpinSumTot > 0 ? vpinSumImb / vpinSumTot : null

    let flowToxicity: FlowToxicityState = 'NORMAL'
    const strongSellFlow =
      (vpin != null && vpin >= 0.72 && (takerBuyRatio1m ?? 0.5) < 0.35 && velocityBps5s <= -12) ||
      (velocityBps5s <= -35 && (takerBuyRatio1m ?? 0.5) < 0.38 && (ofiNorm1m == null || ofiNorm1m <= -0.35))
    const strongBuyFlow =
      (vpin != null && vpin >= 0.72 && (takerBuyRatio1m ?? 0.5) > 0.65 && velocityBps5s >= 12) ||
      (velocityBps5s >= 35 && (takerBuyRatio1m ?? 0.5) > 0.62 && (ofiNorm1m == null || ofiNorm1m >= 0.35))
    if (strongSellFlow) flowToxicity = 'TOXIC_DUMP'
    else if (strongBuyFlow) flowToxicity = 'TOXIC_SQUEEZE'

    // 5. Rolling 1h & 4h VWAP + 1h Volume Profile (POC / VAL / VAH covering 70% value area)
    let sumQ1h = 0,
      sumB1h = 0,
      sumQ4h = 0,
      sumB4h = 0
    const aggBins1h = new Map<number, number>()
    for (const mSlot of st.minuteRing) {
      if (mSlot.min <= 0 || mSlot.min > curMin || mSlot.sumBase <= 0) continue
      const ageMin = curMin - mSlot.min
      if (ageMin < 240) {
        sumQ4h += mSlot.sumQuote
        sumB4h += mSlot.sumBase
        if (ageMin < 60) {
          sumQ1h += mSlot.sumQuote
          sumB1h += mSlot.sumBase
          for (const [bin, qv] of mSlot.bins) {
            aggBins1h.set(bin, (aggBins1h.get(bin) ?? 0) + qv)
          }
        }
      }
    }

    const vwap1h = sumB1h > 0 ? sumQ1h / sumB1h : null
    const vwap4h = sumB4h > 0 ? sumQ4h / sumB4h : null
    const vwap1hDistBps =
      vwap1h != null && vwap1h > 0 && refNowPx != null && refNowPx > 0
        ? ((refNowPx - vwap1h) / vwap1h) * 10_000
        : null

    let poc1h: number | null = null
    let val1h: number | null = null
    let vah1h: number | null = null
    if (aggBins1h.size > 0 && sumQ1h > 0) {
      const sortedBins = [...aggBins1h.entries()].sort((a, b) => a[0] - b[0])
      let maxIdx = 0
      for (let i = 1; i < sortedBins.length; i++) {
        if (sortedBins[i][1] > sortedBins[maxIdx][1]) maxIdx = i
      }
      poc1h = binToPrice(sortedBins[maxIdx][0])
      let covered = sortedBins[maxIdx][1]
      const target70 = sumQ1h * 0.7
      let lo = maxIdx
      let hi = maxIdx
      while (covered < target70 && (lo > 0 || hi < sortedBins.length - 1)) {
        const nextLoVol = lo > 0 ? sortedBins[lo - 1][1] : -1
        const nextHiVol = hi < sortedBins.length - 1 ? sortedBins[hi + 1][1] : -1
        if (nextHiVol >= nextLoVol && hi < sortedBins.length - 1) {
          hi++
          covered += sortedBins[hi][1]
        } else if (lo > 0) {
          lo--
          covered += sortedBins[lo][1]
        }
      }
      val1h = binToPrice(sortedBins[lo][0])
      vah1h = binToPrice(sortedBins[hi][0])
    }

    return {
      symbol: sym,
      market,
      asOf: st.lastEventAt,
      live,
      tradeStreamLive,
      warmupSec,
      tradeWarmupSec,
      lastTradePrice: tradeStreamLive && st.lastTradePrice > 0 ? roundNum(st.lastTradePrice, 6) : null,
      lastTradeTs: st.lastTradeTs > 0 ? st.lastTradeTs : 0,
      tradeEpochAt: tradeStreamLive && st.tradeEpochAt > 0 ? st.tradeEpochAt : 0,
      epochSlotCount5m: tradeStreamLive ? epoch5mSlotCount : 0,
      epochTakerBuyRatio5m: tradeStreamLive && epoch5mSlotCount > 0 ? roundNum(epochTakerBuyRatio5m, 4) : null,
      epochDisplacementBps5m:
        tradeStreamLive && epoch5mSlotCount > 0 && epochEarliest5mPx > 0
          ? roundNum(epochDisplacementBps5m, 2)
          : null,
      epochDrawdownFromHighBps5m:
        tradeStreamLive && epoch5mSlotCount > 0 && epochHigh5mPx > 0 && refNowPx != null && refNowPx > 0
          ? roundNum(epochDrawdownFromHighBps5m, 2)
          : null,
      epochBounceFromLowBps5m:
        tradeStreamLive &&
        epoch5mSlotCount > 0 &&
        epochLow5mPx < Infinity &&
        epochLow5mPx > 0 &&
        refNowPx != null &&
        refNowPx > 0
          ? roundNum(epochBounceFromLowBps5m, 2)
          : null,
      bidPrice: roundNum(bidPrice, 6),
      askPrice: roundNum(askPrice, 6),
      midPrice: roundNum(midPrice, 6),
      spreadBps: roundNum(spreadBps, 3),
      microprice: roundNum(microprice, 6),
      depthMicroprice: roundNum(depthMicroprice, 6),
      microSkewBps: roundNum(microSkewBps, 3),
      depthImbalance5: roundNum(depthImbalance5, 4),
      ofi10sUsdt: Math.round(ofi10s),
      ofi1mUsdt: Math.round(ofi1m),
      ofi5mUsdt: Math.round(ofi5m),
      ofiNorm1m: roundNum(ofiNorm1m, 4),
      ofiNorm5m: roundNum(ofiNorm5m, 4),
      cvd1mUsdt: Math.round(cvd1mUsdt),
      cvd5mUsdt: Math.round(cvd5mUsdt),
      cvd15mUsdt: Math.round(cvd15mUsdt),
      takerBuyRatio1m: roundNum(takerBuyRatio1m, 4),
      takerBuyRatio5m: roundNum(takerBuyRatio5m, 4),
      takerBuyRatio15m: roundNum(takerBuyRatio15m, 4),
      velocityBps5s: roundNum(velocityBps5s, 2) ?? 0,
      displacementBps5m: roundNum(displacementBps5m, 2) ?? 0,
      impactBpsPer100k5m: roundNum(impactBpsPer100k5m, 3),
      absorptionReady,
      absorption,
      rawAbsorption5m,
      sweepRejection15m,
      high15mPrice: ready15m ? roundNum(high15mPx, 6) : null,
      low15mPrice: ready15m ? roundNum(low15mPx, 6) : null,
      drawdownFromHighBps15m: roundNum(rawDrawdown15mBps, 2),
      bounceFromLowBps15m: roundNum(rawBounce15mBps, 2),
      vpin: roundNum(vpin, 4),
      vpinBuckets: effectiveBuckets,
      flowToxicity,
      vwap1h: roundNum(vwap1h, 6),
      vwap4h: roundNum(vwap4h, 6),
      vwap1hDistBps: roundNum(vwap1hDistBps, 2),
      poc1h: roundNum(poc1h, 6),
      val1h: roundNum(val1h, 6),
      vah1h: roundNum(vah1h, 6),
    }
  }
}
