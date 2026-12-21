import { detectLimit } from '../shared/requestLimits'
import { Decimal as D } from 'decimal.js'
import { type Dict } from '../shared/model'
import { bookTool, positionTool, truthy, type Venue, venueFor } from '../shared/orders'
import type { NativeToolCatalog } from './catalog'

export type Binding = { account?: string; submitBy?: number; timeoutMs?: number; autonomous?: boolean }
export class SubmissionExpired extends Error {}

export interface Gateway {
  account: string
  catalog: NativeToolCatalog
  writable: boolean
  ensureAuthorization?: (duration?: number) => Promise<void>
  canCover?: (duration: number) => boolean
  cleanup?: (name: string, args: Dict, binding: Binding) => Promise<any>
  read: (tool: string, args?: Dict, timeoutMs?: number) => Promise<any>
  invoke: (name: string, args: Dict, binding?: Binding) => Promise<any>
}

export function check(value: any, error: string): asserts value {
  if (!value) throw Error(error)
}

export function rows(v: any, keys: string[] = []): Dict[] {
  if (Array.isArray(v)) return v
  for (const k of keys) if (Array.isArray(v?.[k])) return v[k]
  throw Error('无法验证币安返回的明细')
}

export function select(v: any, symbol: string) {
  const row = Array.isArray(v) ? v.find((t) => t.symbol === symbol) : v
  check(row?.symbol === symbol, '未返回对应交易对')
  return row as Dict
}

export function number(v: any, zero = false) {
  const n = new D(v)
  check(n.isFinite() && (zero ? n.gte(0) : n.gt(0)), '缺少有效数量或价格')
  return n
}

export async function accountRows(api: Gateway, m: string, kind: string, s?: string) {
  const v = venueFor(m),
    args = s ? { symbol: s } : {}
  if (kind === 'balances') {
    const r = await api.read(
      v === 'spot'
        ? 'spot.getAccount'
        : v === 'futures_coin'
          ? 'futures_coin.futuresAccountBalance'
          : 'futures_usds.futuresAccountBalanceV3',
      v === 'spot' ? { omitZeroBalances: true } : {},
    )
    return rows(r, ['balances', 'assets'])
  }
  if (kind === 'positions' && v !== 'spot')
    return rows(await api.read(positionTool(v), v === 'futures_coin' ? {} : args), ['positions'])
  if (kind === 'open')
    return rows(await api.read(v === 'spot' ? 'spot.getOpenOrders' : v + '.currentAllOpenOrders', args), [
      'orders',
    ])
  if (kind === 'algoOpen' && v === 'futures_usds')
    return rows(await api.read('futures_usds.currentAllAlgoOpenOrders', args), ['orders'])
  if (kind === 'history' || kind === 'fills') check(s, '查询历史订单或成交必须提供完整交易对 symbol')
  if (kind === 'history') return rows(await api.read(v + '.allOrders', args), ['orders'])
  if (kind === 'fills')
    return rows(await api.read(v === 'spot' ? 'spot.myTrades' : v + '.accountTradeList', args), ['trades'])
  if (kind === 'fees' && v !== 'spot')
    return rows(await api.read(v + '.getIncomeHistory', { ...args, incomeType: 'FUNDING_FEE' }), ['income'])
  throw Error('不支持此查询')
}

const conditionTypes = new Set([
  'STOP',
  'STOP_MARKET',
  'TAKE_PROFIT',
  'TAKE_PROFIT_MARKET',
  'TRAILING_STOP_MARKET',
])

function dormantProtection(o: Dict) {
  if (o.status != null && o.status !== 'NEW') return false
  if (truthy(o.triggered) || +o.triggerTime > 0 || +o.actualOrderId > 0) return false
  if (o.type && !conditionTypes.has(o.type)) return false
  const whole = truthy(o.closePosition) && number(o.origQty, true).isZero()
  if (whole && (o.type || !o.origType || conditionTypes.has(o.origType)))
    return o.executedQty == null || number(o.executedQty, true).isZero()
  return o.status === 'NEW' && conditionTypes.has(o.type) && number(o.executedQty, true).isZero()
}

export async function positions(
  api: Gateway,
  v: Venue,
  symbol: string,
  exclude?: string,
  timeoutMs?: number,
  umMode?: () => Promise<boolean>,
): Promise<Dict> {
  check(v !== 'spot', '请选择合约市场')
  const [mode, p, orders] = await Promise.all([
    v === 'futures_usds' && umMode
      ? umMode().then((dualSidePosition) => ({ dualSidePosition }))
      : api.read(v + '.getCurrentPositionMode', {}, timeoutMs),
    api.read(positionTool(v), v === 'futures_coin' ? {} : { symbol }, timeoutMs),
    api.read(v + '.currentAllOpenOrders', { symbol }, timeoutMs).catch(() => []),
  ])
  const hedge =
    [false, true, 'true', 'false'].includes(mode?.dualSidePosition) &&
    String(mode.dualSidePosition) === 'true'
  const list = rows(p, ['positions']).filter(
    (x) => x.symbol === symbol && (!hedge || x.positionSide !== 'BOTH' || +x.positionAmt !== 0),
  )
  const open = rows(orders, ['orders']).filter(
    (x) => x.symbol === symbol && (!exclude || x.clientOrderId !== exclude),
  )
  const closable: Dict = { LONG: '0', SHORT: '0' },
    held: Dict = {},
    maxOpen: Dict = {}
  for (const r of list) {
    for (const [dir, key] of [
      ['LONG', 'maxOpenLongQty'],
      ['SHORT', 'maxOpenShortQty'],
    ])
      if (r[key] != null) {
        try {
          maxOpen[dir] = number(r[key], true).toFixed()
        } catch {}
      }
    const amt = new D(r.positionAmt ?? 0)
    if (!amt.isFinite() || amt.isZero()) continue
    const dir = amt.gt(0) ? 'LONG' : 'SHORT'
    if (hedge && r.positionSide && r.positionSide !== dir) continue
    held[dir] = {
      qty: amt.abs().toFixed(),
      entry: r.entryPrice,
      updated: r.updateTime,
      leverage: r.leverage,
      margin: r.marginType,
    }
    const used = open
      .filter((o) => o.side === (dir === 'LONG' ? 'SELL' : 'BUY') && (!hedge || o.positionSide === dir))
      .filter((o) => v !== 'futures_coin' || !dormantProtection(o))
      .reduce<D>(
        (sum, o) => sum.plus(D.max(0, number(o.origQty, true).minus(number(o.executedQty ?? 0, true)))),
        new D(0),
      )
    closable[dir] = D.max(0, amt.abs().minus(used)).toFixed()
  }
  return { hedge, held, closable, maxOpen, config: configValues(list) }
}

function configValues(rows: Dict[]) {
  const leverages = [
    ...new Set(rows.map((x) => Number(x.leverage)).filter((n) => Number.isSafeInteger(n) && n > 0)),
  ]
  const modes = [
    ...new Set(
      rows
        .map((x) =>
          String(x.marginType)
            .toUpperCase()
            .replace(/^CROSS$/, 'CROSSED'),
        )
        .filter((x) => ['CROSSED', 'ISOLATED'].includes(x)),
    ),
  ]
  return {
    leverage: leverages.length === 1 ? leverages[0] : leverages[0],
    marginType: modes.length === 1 ? modes[0] : modes[0],
  }
}

export async function contractConfig(api: Gateway, v: Venue, symbol: string, timeoutMs?: number) {
  const cm = v === 'futures_coin'
  const raw = await api.read(
    cm ? positionTool(v) : v + '.symbolConfiguration',
    cm ? {} : { symbol },
    timeoutMs,
  )
  const list = Array.isArray(raw) ? raw : (raw?.positions ?? [raw])
  return configValues(list.filter((r: Dict) => r?.symbol === symbol))
}

export async function contractLimits(api: Gateway, v: Venue, symbol: string) {
  const cm = v === 'futures_coin'
  const [res, pos] = await Promise.all([
    api.read(v + (cm ? '.notionalBracketForSymbol' : '.notionalAndLeverageBrackets'), { symbol }),
    api.read(positionTool(v), cm ? {} : { symbol }).catch(() => []),
  ])
  const entry = select(res, symbol)
  const exposure = rows(pos, ['positions'])
    .filter((p) => p.symbol === symbol && +p.positionAmt !== 0)
    .reduce<D>((sum, p) => {
      const amount = new D(p.positionAmt).abs()
      return sum.add(
        cm
          ? amount
          : p.notional != null
            ? new D(p.notional).abs()
            : p.markPrice != null
              ? amount.mul(number(p.markPrice, true))
              : new D(0),
      )
    }, new D(0))
  const tiers = rows(entry.brackets ?? [])
    .map((b) => ({
      max: Number(b.initialLeverage),
      cap: String(cm ? (b.qtyCap ?? '') : (b.notionalCap ?? '')),
    }))
    .filter((b) => b.max > 0)
  const eligible = tiers.filter((b) => exposure.isZero() || !+b.cap || exposure.lte(b.cap))
  const pool = eligible.length ? eligible : tiers
  return { tiers, max: pool.length ? Math.max(...pool.map((x) => x.max)) : 125 }
}

const infoCache = new WeakMap<Gateway, Map<string, { until: number; promise: Promise<Dict> }>>()
const infoTtlMs = 300_000

export async function marketInfo(api: Gateway, v: Venue, symbol: string) {
  let perApi = infoCache.get(api)
  if (!perApi) {
    perApi = new Map()
    infoCache.set(api, perApi)
  }
  const cacheKey = v === 'spot' ? `spot:${symbol}` : v
  const now = Date.now()
  let cached = perApi.get(cacheKey)
  if (!cached || cached.until <= now) {
    const promise = (
      v === 'spot' ? api.read('spot.exchangeInfo', { symbol }, 8_000) : api.read(v + '.exchangeInformation', {}, 8_000)
    ).catch((e) => {
      if (perApi!.get(cacheKey)?.promise === promise) perApi!.delete(cacheKey)
      throw e
    })
    cached = { until: now + infoTtlMs, promise }
    perApi.set(cacheKey, cached)
  }
  const result = await cached.promise
  return readRules(result, symbol)
}

export function readRules(result: Dict, symbol: string) {
  const s = select(result?.symbols, symbol)
  const list = Array.isArray(s.filters) ? s.filters : []
  const f: Dict = Object.fromEntries(list.filter((x: Dict) => x?.filterType).map((x: Dict) => [x.filterType, x]))
  f.LOT_SIZE ??= {}
  f.PRICE_FILTER ??= {}
  return { s, f }
}

export function displayRules(v: Venue, symbol: string, s: Dict, f: Dict) {
  return {
    venue: v,
    symbol,
    ts: Date.now(),
    unit: v === 'futures_coin' ? '张' : s.baseAsset,
    base: s.baseAsset,
    quote: s.quoteAsset,
    contractSize: s.contractSize,
    marginAsset: s.marginAsset ?? (v === 'futures_coin' ? s.baseAsset : s.quoteAsset),
    minQty: f.LOT_SIZE.minQty,
    minMarketQty: f.MARKET_LOT_SIZE?.minQty,
    minNotional: f.NOTIONAL?.minNotional ?? f.MIN_NOTIONAL?.minNotional ?? f.MIN_NOTIONAL?.notional,
    applyMinToMarket: f.NOTIONAL?.applyMinToMarket ?? f.MIN_NOTIONAL?.applyToMarket,
    quoteMarket: s.quoteOrderQtyMarketAllowed !== false,
    step: f.LOT_SIZE.stepSize,
    marketStep: f.MARKET_LOT_SIZE?.stepSize,
    tick: f.PRICE_FILTER.tickSize,
    quoteStep: new D(10).pow(-(s.quoteAssetPrecision ?? s.quotePrecision ?? 8)).toFixed(),
  }
}

export type SnapshotOverrides = {
  rules?: () => Promise<{ s: Dict; f: Dict } | undefined>
  book?: () => Promise<Dict | undefined>
  spotAccount?: () => Promise<Dict>
}

export async function snapshot(
  api: Gateway,
  v: Venue,
  symbol: string,
  overrides?: SnapshotOverrides,
): Promise<Dict> {
  const account = api.account
  const um = v === 'futures_usds'
  const publicFailure = (e: unknown) => {
    if ((e as any)?.localLimit || detectLimit(e)) throw e
    return undefined
  }
  const resolveRules = async () => {
    if (overrides?.rules) {
      const pub = await overrides.rules().catch(publicFailure)
      if (pub?.s && pub?.f) return pub
    }
    return marketInfo(api, v, symbol)
  }
  const resolveBook = async () => {
    if (overrides?.book) {
      const pubBook = await overrides.book().catch(publicFailure)
      if (pubBook?.askPrice || pubBook?.bidPrice) return { symbol, ...pubBook }
    }
    return api.read(bookTool(v), { symbol }).catch(() => undefined)
  }
  const [{ s, f }, book, info, config, funds, multi] = await Promise.all([
    resolveRules(),
    resolveBook(),
    v === 'spot'
      ? overrides?.spotAccount
        ? overrides.spotAccount()
        : api.read('spot.getAccount', { omitZeroBalances: true })
      : positions(api, v, symbol),
    um ? contractConfig(api, v, symbol).catch(() => undefined) : undefined,
    v === 'spot' ? [] : accountRows(api, v === 'futures_coin' ? 'cm' : 'um', 'balances').catch(() => []),
    um ? api.read(v + '.getCurrentMultiAssetsMode').catch(() => undefined) : undefined,
  ])
  const quote = Array.isArray(book) ? book.find((x) => x.symbol === symbol) : book
  const b = quote?.symbol === symbol ? quote : {}
  check(account === api.account, '授权已变动')
  const out: Dict = { ...displayRules(v, symbol, s, f), account, ask: b.askPrice, bid: b.bidPrice }
  if (v !== 'spot')
    return {
      ...out,
      ...info,
      ...(config ?? info.config),
      multi: multi?.multiAssetsMargin == null ? undefined : truthy(multi.multiAssetsMargin),
      freeMargin: funds.find((r) => r.asset === out.marginAsset)?.availableBalance,
    }
  const balances = rows(info, ['balances'])
  return {
    ...out,
    ...(info?.staleAccountNotice ? { staleAccountNotice: String(info.staleAccountNotice) } : {}),
    freeBase: balances.find((x) => x.asset === s.baseAsset)?.free ?? '0',
    freeQuote: balances.find((x) => x.asset === s.quoteAsset)?.free ?? '0',
    quoteStep: new D(10).pow(-(s.quoteAssetPrecision ?? s.quotePrecision ?? 8)).toFixed(),
  }
}
