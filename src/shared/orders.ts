import { Decimal } from 'decimal.js'
import type { Dict } from './model'
export const testTools = ['spot.orderTest', 'futures_usds.testOrder', 'spot.sorOrderTest']
export type Venue = 'spot' | 'futures_usds' | 'futures_coin'
export const venues = { spot: '现货', futures_usds: 'U 本位', futures_coin: '币本位' }
export const venueFor = (m: string): Venue =>
  m === 'cm' ? 'futures_coin' : m === 'um' ? 'futures_usds' : 'spot'
export const marketFor = (v: string) => (v === 'futures_coin' ? 'cm' : v === 'futures_usds' ? 'um' : v)
export const positionTool = (v: Venue) =>
  v === 'futures_coin' ? 'futures_coin.positionInformation' : 'futures_usds.positionInformationV3'
export const cancelTool = (v: string) =>
  v === 'spot' ? 'spot.deleteOrder' : v === 'margin' ? 'margin.marginAccountCancelOrder' : v + '.cancelOrder'

export const truthy = (v: unknown) => v === true || String(v).toLowerCase() === 'true'

export const isSingleCancel = (name: string) =>
  /\.(?:cancelOrder|deleteOrder|cancelAlgoOrder|marginAccountCancelOrder|cancelLimitOrder|deleteOrderList|marginAccountCancelOco)$/.test(
    name,
  )

export const isOrderTool = (name: string) =>
  /\.(?:newOrder|newAlgoOrder|sorOrder|placeLimitOrder|orderOco|orderList(?:Oco|Oto|Otoco|Opo|Opoco)|marginAccountNew(?:Order|Oco|Oto|Otoco))$/.test(
    name,
  )

export const finishWindowMs = 15_000
export const smartDuration = (options: SmartOptions) =>
  options.timeout * 1000 + (options.marketFinish ? finishWindowMs : 0)

export const smartDefaults = { wait: 5, chases: 3, timeout: 30, marketFinish: false }
export type SmartOptions = typeof smartDefaults
export function smartOptions(x: Dict): SmartOptions {
  for (const k of ['wait', 'chases', 'timeout'])
    if (!Number.isSafeInteger(x[k]) || x[k] < (k === 'chases' ? 0 : 1))
      throw Error('请填写有效的等待时间、追价次数和总时限')
  if (x.timeout > 2147483 || x.wait > 2147483 || typeof x.marketFinish !== 'boolean')
    throw Error('请核对智能平仓设置')
  return { wait: x.wait, chases: x.chases, timeout: x.timeout, marketFinish: x.marketFinish }
}
export type Sizing = { available: string; step: string; unit: string; source: string }
export const decimalInput = (x: unknown) =>
  /^\d+(?:\.\d*)?(?:e[+-]?\d+)?$/i.test(String(x)) && Number.isFinite(Number(x)) && Number(x) > 0
export type SizeUnit = 'margin' | 'quote' | 'quantity'
export type SizeRequest = {
  unit: SizeUnit | 'percent'
  value: string
  leverage?: number
  marginType?: string
  expectedQty?: string
}
const Dec = Decimal.clone({ precision: 42 })
export class PositionSizer {
  static previewInitial(s: Dict, a: Dict, input: SizeRequest) {
    if (
      !['futures_usds', 'futures_coin'].includes(s.venue) ||
      isExit(a) ||
      !Number.isSafeInteger(s.leverage) ||
      s.leverage < 1 ||
      input.unit === 'percent'
    )
      return
    try {
      const { order, issue, targetInitial } = this.calculate(s, a, input)
      const initial = issue ? targetInitial : order.initial
      if (initial && order.target && order.amount)
        return {
          initial,
          amount: issue ? order.target : order.amount,
          price: order.price,
          targetOnly: !!issue,
        }
    } catch {
      return
    }
  }
  static convert(s: Dict, a: Dict, input: SizeRequest) {
    const { order, issue } = this.calculate(s, a, input)
    if (order.params.quantity != null && !decimalInput(order.params.quantity))
      throw Error(issue || '换算数量为零')
    return { ...order, warning: issue }
  }
  private static calculate(s: Dict, a: Dict, input: SizeRequest) {
    const cm = s.venue === 'futures_coin',
      spot = s.venue === 'spot',
      market = a.type === 'MARKET',
      closing = isExit(a)
    if (input.unit === 'percent') {
      if (!decimalInput(input.value) || +input.value > 100) throw Error('比例必须大于 0 且不超过 100')
      const unit = spot && market && a.side === 'BUY' && s.quoteMarket !== false ? 'quote' : 'quantity'
      const value = this.inputFromPercent(s, a, unit, +input.value)
      if (!value || !+value) throw Error('无可靠可用量或低于最小步长')
      input = { ...input, unit, value }
    }
    if (!['margin', 'quote', 'quantity'].includes(input.unit) || !decimalInput(input.value))
      throw Error('请输入有效的金额或数量')
    if (input.unit === 'margin' && (spot || closing)) throw Error('仅合约开仓可填初始保证金')
    const price = market ? (a.side === 'BUY' ? s.ask : s.bid) : a.price
    if (
      spot &&
      market &&
      a.side === 'BUY' &&
      input.unit === 'quote' &&
      s.quoteMarket !== false &&
      (!decimalInput(price) || !decimalInput(s.step))
    ) {
      return {
        issue: '无法估算成交数量，按手填计价金额提交',
        targetInitial: undefined,
        order: {
          quantity: undefined,
          params: { quoteOrderQty: String(input.value) },
          target: input.value,
          amount: input.value,
          price: undefined,
          initial: undefined,
          minimum: undefined,
        },
      }
    }
    if (
      input.unit === 'quantity' &&
      ((!decimalInput(price) && market) || !decimalInput(market && +s.marketStep > 0 ? s.marketStep : s.step))
    ) {
      if (!market && !decimalInput(price)) throw Error('请输入委托价格')
      return {
        issue: !decimalInput(price) ? '未取得报价，按手填数量提交' : '无法核对数量步长',
        targetInitial: undefined,
        order: {
          quantity: String(input.value),
          params: { quantity: String(input.value) },
          target: undefined,
          amount: undefined,
          price: undefined,
          initial: undefined,
          minimum: undefined,
        },
      }
    }
    if (!decimalInput(price)) throw Error(market ? '盘口已过期，请刷新' : '请输入委托价格')
    const step = market && +s.marketStep > 0 ? s.marketStep : s.step
    if (!decimalInput(step) || (cm && !decimalInput(s.contractSize))) throw Error('交易规则或合约面值缺失')
    const lev = +(s.leverage ?? input.leverage)
    if (input.unit === 'margin' && !Number.isSafeInteger(lev)) throw Error('请先核对当前杠杆')
    if (input.unit === 'margin' && !(lev > 0)) throw Error('杠杆不可用')
    const px = new Dec(price),
      per = cm ? new Dec(s.contractSize) : px,
      value = new Dec(input.value)
    const target =
      input.unit === 'quantity'
        ? value.times(per)
        : input.unit === 'margin'
          ? value.times(lev).times(cm ? px : 1)
          : value
    const direct = spot && a.side === 'BUY' && market && input.unit === 'quote' && s.quoteMarket !== false
    const qty = input.unit === 'quantity' ? value : target.div(per).div(step).floor().times(step)
    let issue =
      input.unit === 'quantity' && !value.mod(step).isZero() ? '数量步长 ' + step + ' ' + s.unit : ''
    const actual = direct ? target : qty.times(per)
    const margin = (amount: Decimal) =>
      !spot && lev > 0
        ? amount
            .div(lev)
            .div(cm ? px : 1)
            .toDecimalPlaces(12, Dec.ROUND_CEIL)
            .toFixed()
        : undefined
    const minNotional = closing || (market && s.applyMinToMarket === false) ? 0 : s.minNotional || 0
    const minQty = Dec.max(
      step,
      s.minQty || 0,
      market ? s.minMarketQty || 0 : 0,
      new Dec(minNotional).div(per),
    )
      .div(step)
      .ceil()
      .times(step)
    const minimum = direct
      ? Dec.max(minNotional, Dec.max(step, s.minQty || 0, s.minMarketQty || 0).times(per))
      : minQty.times(per)
    const minInput =
      input.unit === 'quantity'
        ? minQty
        : input.unit === 'margin'
          ? minimum.div(lev).div(cm ? px : 1)
          : minimum
    const unit = input.unit === 'quantity' ? s.unit : input.unit === 'margin' ? s.marginAsset : s.quote
    const minimumText = minInput.toDecimalPlaces(12, Dec.ROUND_CEIL).toFixed() + ' ' + unit
    if (actual.lt(minimum) || (!direct && qty.lt(minQty))) issue ||= '最低需 ' + minimumText + '，未增加数量'
    if (direct && s.quoteStep && !value.mod(s.quoteStep).isZero()) issue ||= '计价金额步长 ' + s.quoteStep
    return {
      issue,
      targetInitial: issue ? margin(target) : undefined,
      order: {
        target: target.toFixed(),
        amount: actual.toFixed(),
        minimum: minimumText,
        unit,
        quantity: qty.toFixed(),
        price: px.toFixed(),
        initial: margin(actual),
        params: direct ? { quoteOrderQty: value.toFixed() } : { quantity: qty.toFixed() },
      },
    }
  }
  static inputFromPercent(s: Dict, a: Dict, unit: SizeUnit, percent: number) {
    const closing = isExit(a),
      cm = s.venue === 'futures_coin'
    const price = a.type === 'MARKET' ? (a.side === 'BUY' ? s.ask : s.bid) : a.price
    const step = a.type === 'MARKET' && +s.marketStep > 0 ? s.marketStep : s.step
    if (!decimalInput(price) || !decimalInput(step)) return
    if (s.venue === 'spot' && a.side === 'BUY' && unit === 'quote' && s.freeQuote != null) {
      return this.size(
        { available: s.freeQuote, step: s.quoteStep || '0.00000001', unit: s.quote, source: '余额' },
        percent,
      ).quantity
    }
    const available =
      s.venue === 'spot'
        ? a.side === 'SELL'
          ? s.freeBase
          : s.freeQuote != null
            ? new Dec(s.freeQuote).div(price).toFixed()
            : undefined
        : closing
          ? s.closable?.[a.side === 'SELL' ? 'LONG' : 'SHORT']
          : s.maxOpen?.[a.side === 'BUY' ? 'LONG' : 'SHORT']
    if (available == null || (cm && !decimalInput(s.contractSize))) return
    const qty = this.size({ available, step, unit: s.unit, source: '可用数量' }, percent).quantity
    if (unit === 'quantity') return qty
    const quote = new Dec(qty).times(cm ? s.contractSize : price)
    if (unit === 'quote') return quote.toFixed()
    if (+s.leverage > 0)
      return quote
        .div(s.leverage)
        .div(cm ? price : 1)
        .toDecimalPlaces(14, Dec.ROUND_DOWN)
        .toFixed()
  }
  static size(basis: Sizing | undefined, percent: number) {
    if (!basis || !Number.isFinite(percent) || percent < 0 || percent > 100)
      throw Error('无可靠的可用数量或比例无效')
    const { available, step } = basis
    if (!decimalInput(step) || !Number.isFinite(+available) || +available < 0) throw Error('无法确认可用数量')
    const quantity = new Decimal(available).mul(percent).div(100).div(step).floor().mul(step).toFixed()
    return { ...basis, percent, quantity }
  }
  static basis(snapshot: Dict, args: Dict, closing: boolean): Sizing | undefined {
    const { venue, base, freeBase, freeQuote, step, unit, marketStep } = snapshot
    const increment = args.type === 'MARKET' && +marketStep > 0 ? marketStep : step
    if (!increment) return
    if (venue === 'spot') {
      if (args.side === 'SELL' && freeBase != null)
        return { available: freeBase, step: increment, unit: base, source: '可用余额' }
      if (args.side === 'BUY' && freeQuote != null) {
        if (args.type === 'MARKET' && snapshot.quoteStep)
          return {
            available: freeQuote,
            step: snapshot.quoteStep,
            unit: snapshot.quote,
            source: '可用计价余额',
          }
        if (decimalInput(args.price))
          return {
            available: new Decimal(freeQuote).div(args.price).toFixed(),
            step: increment,
            unit: base,
            source: '可用余额 ÷ 委托价',
          }
      }
      return
    }
    const side = closing ? (args.side === 'SELL' ? 'LONG' : 'SHORT') : args.side === 'BUY' ? 'LONG' : 'SHORT'
    const available = closing ? snapshot.closable?.[side] : snapshot.maxOpen?.[side]
    if (available != null)
      return { available, step: increment, unit, source: closing ? '可平数量' : '交易所可开量' }
  }
}
export function exitParams(side: 'LONG' | 'SHORT', hedge: boolean) {
  return {
    side: side === 'LONG' ? 'SELL' : 'BUY',
    positionSide: hedge ? side : 'BOTH',
    ...(!hedge ? { reduceOnly: 'true' } : {}),
  }
}
export const isExit = (a: Dict) =>
  truthy(a?.reduceOnly) ||
  truthy(a?.closePosition) ||
  (a?.positionSide === 'LONG' && a?.side === 'SELL') ||
  (a?.positionSide === 'SHORT' && a?.side === 'BUY')
export const bookTool = (v: Venue) => (v === 'spot' ? 'spot.tickerBookTicker' : v + '.symbolOrderBookTicker')
export const terminal = (s: string) =>
  [
    'FILLED',
    'EXPIRED',
    'EXPIRED_IN_MATCH',
    'CANCELED',
    'CANCELLED',
    'REJECTED',
    'FINISHED',
    'ALL_DONE',
  ].includes(s)
