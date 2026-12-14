import assert from 'node:assert/strict'
import test from 'node:test'
import { PositionSizer, exitParams } from '../src/shared/orders'
import { tradeSymbol } from '../src/shared/model'
import { contractLimits, contractConfig, marketInfo, type Gateway } from '../src/host/rules'
import type { Dict } from '../src/shared/model'

const base = {
  venue: 'futures_usds',
  leverage: 5,
  base: 'BTC',
  unit: 'BTC',
  step: '0.00001',
  marginAsset: 'USDT',
  quote: 'USDT',
  ask: '50000',
  bid: '49999.9',
}
const args = { side: 'BUY', type: 'LIMIT', price: '50000' }
const input = { unit: 'margin' as const, value: '10' }
test('保证金与交易步长独立计算，1× 至 20× 结果一致', () => {
  for (const [leverage, q] of [
    [1, '0.0002'],
    [5, '0.001'],
    [10, '0.002'],
    [20, '0.004'],
  ] as const) {
    const x = PositionSizer.convert({ ...base, leverage }, args, input)
    assert.equal(x.quantity, q)
    assert.equal(x.amount, String(leverage * 10))
    assert.equal(x.initial, '10')
  }
  const round = PositionSizer.convert({ ...base, step: '0.001' }, { ...args, price: '48000' }, input)
  assert.equal(round.amount, '48')
  assert.equal(round.target, '50')
  assert.equal(round.initial, '9.6')
  assert.match(PositionSizer.convert({ ...base, minNotional: '100' }, args, input).warning, /最低需 20 USDT/)
  assert.throws(() => PositionSizer.convert({ ...base, leverage: undefined }, args, input), /杠杆/)
})
test('现货市价买入用支付金额，卖出按基础币向下取整，只有需要换算时才依赖报价', () => {
  const spot = { ...base, venue: 'spot', freeQuote: '10', quoteStep: '0.00000001' }
  const m = { type: 'MARKET', side: 'BUY' }
  const req = { unit: 'quote' as const, value: '9.999' }
  assert.deepEqual(PositionSizer.convert(spot, m, req).params, { quoteOrderQty: '9.999' })
  assert.deepEqual(PositionSizer.convert(spot, { ...m, side: 'SELL' }, req).params, { quantity: '0.00019' })
  assert.deepEqual(PositionSizer.convert(spot, args, req).params, { quantity: '0.00019' })
  assert.equal(PositionSizer.inputFromPercent(spot, args, 'quote', 75), '7.5')
  assert.deepEqual(PositionSizer.convert({ ...spot, ask: undefined }, m, req).params, {
    quoteOrderQty: req.value,
  })
  assert.throws(
    () => PositionSizer.convert({ ...spot, bid: undefined }, { ...m, side: 'SELL' }, req),
    /盘口已过期/,
  )
  assert.throws(() => PositionSizer.convert(spot, args, input), /仅合约/)
})
test('币本位从真实面值换算张数，比例受可平量约束', () => {
  const cm = {
    ...base,
    venue: 'futures_coin',
    marginAsset: 'BTC',
    unit: '张',
    step: '1',
    contractSize: '100',
    quote: 'USD',
    closable: { LONG: '7' },
  }
  assert.equal(tradeSymbol('cm', 'btcusd_perp'), 'BTCUSD_PERP')
  assert.equal(tradeSymbol('cm', 'btcusd_261225'), 'BTCUSD_261225')
  const x = PositionSizer.convert(cm, args, { unit: 'margin', value: '0.001' })
  assert.equal(x.quantity, '2')
  assert.equal(x.target, '250')
  assert.equal(x.amount, '200')
  assert.equal(x.initial, '0.0008')
  assert.throws(() => PositionSizer.convert({ ...cm, contractSize: null }, args, input), /合约面值/)
  assert.equal(PositionSizer.inputFromPercent(cm, args, 'margin', 50), undefined)
  const close = { ...args, ...exitParams('LONG', false) }
  assert.equal(PositionSizer.inputFromPercent(cm, close, 'quantity', 50), '3')
  assert.equal(PositionSizer.convert(cm, close, { unit: 'percent', value: '50' }).quantity, '3')
  assert.equal(PositionSizer.inputFromPercent(cm, close, 'quote', 100), '700')
  assert.throws(() => PositionSizer.inputFromPercent(cm, close, 'quantity', 110), /比例无效/)
  assert.throws(() => PositionSizer.convert(cm, close, input), /仅合约/)
})
test('双向空仓读取配置、交割与中文币名兼容及交易规则缓存复用', async () => {
  let infoCalls = 0
  const api = {
    async read(n: string, a: Dict = {}) {
      if (n.endsWith('exchangeInformation')) {
        infoCalls++
        return {
          symbols: [
            { symbol: 'BTCUSD_PERP', contractStatus: 'TRADING', filters: [] },
            { symbol: 'BTCUSD_261225', contractStatus: 'TRADING', filters: [] },
          ],
        }
      }
      if (n.endsWith('getCurrentPositionMode')) return { dualSidePosition: true }
      if (n.endsWith('positionInformation'))
        return ['BOTH', 'LONG', 'SHORT'].map((positionSide) => ({
          positionSide,
          symbol: 'BTCUSD_PERP',
          positionAmt: 0,
          leverage: '7',
          marginType: 'cross',
        }))
      if (n.endsWith('currentAllOpenOrders')) return []
      if (n.endsWith('notionalBracketForSymbol'))
        return [{ symbol: a.symbol, brackets: [{ initialLeverage: 50 }] }]
      throw Error('意外调用')
    },
  } as Gateway
  const s = 'BTCUSD_PERP',
    v = 'futures_coin'
  assert.deepEqual(await contractConfig(api, v, s), { leverage: 7, marginType: 'CROSSED' })
  assert.equal((await contractLimits(api, v, s)).max, 50)
  await marketInfo(api, v, 'BTCUSD_PERP')
  await marketInfo(api, v, 'BTCUSD_261225')
  assert.equal(infoCalls, 1)
  assert.equal(tradeSymbol('um', 'btcusdt_261225'), 'BTCUSDT_261225')
  assert.equal(tradeSymbol('spot', '币安人生usdt'), '币安人生USDT')
})

test('本金显示按实际可下数量计算，小额显示理论值并提示最低金额', () => {
  const rules = { ...base, step: '0.001', minNotional: '50' }
  const limit = { ...args, price: '48000' }
  const byQuote = { unit: 'quote' as const, value: '120' }
  const calc = PositionSizer.previewInitial(rules, limit, byQuote)
  assert.deepEqual(calc, { amount: '96', price: '48000', initial: '19.2', targetOnly: false })
  assert.equal(PositionSizer.previewInitial({ ...rules, leverage: 12 }, limit, byQuote)?.initial, '8')
  assert.deepEqual(PositionSizer.previewInitial(rules, limit, input), {
    amount: '50',
    price: '48000',
    initial: '10',
    targetOnly: true,
  })
  assert.match(PositionSizer.convert(rules, limit, input).warning, /最低需 19.2 USDT/)
  assert.equal(PositionSizer.previewInitial({ ...rules, leverage: undefined }, limit, input), undefined)
  assert.equal(
    PositionSizer.previewInitial({ ...rules, ask: undefined }, { ...args, type: 'MARKET' }, byQuote),
    undefined,
  )
  assert.equal(
    PositionSizer.previewInitial(rules, { ...args, ...exitParams('SHORT', false) }, byQuote),
    undefined,
  )
  const coin = {
    ...rules,
    venue: 'futures_coin',
    contractSize: '100',
    unit: '张',
    step: '1',
    marginAsset: 'BTC',
    quote: 'USD',
  }
  assert.equal(PositionSizer.previewInitial(coin, args, { unit: 'quantity', value: '2' })?.initial, '0.0008')
  assert.equal(PositionSizer.previewInitial(coin, args, byQuote)?.initial, '0.0004')
})
