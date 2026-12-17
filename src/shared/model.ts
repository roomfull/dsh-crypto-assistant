export type Market = 'spot' | 'um'
export type Dict = Record<string, any>
export const periods = {
  '1m': 60,
  '3m': 180,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  '1w': 604800,
}
export const market = (m: unknown): Market => {
  if (m === 'spot' || m === 'um') return m
  throw Error('请选择现货或 U 本位永续')
}
export function symbol(s: unknown) {
  const v = String(s || '')
    .trim()
    .toUpperCase()
  if (!/^[\p{Script=Han}A-Z0-9_]{2,48}$/u.test(v)) throw Error('请输入完整交易对，例如 BTCUSDT')
  return v
}
export function period(s: unknown): keyof typeof periods {
  if (!Object.hasOwn(periods, String(s))) throw Error('周期无效')
  return s as keyof typeof periods
}
export const marketName = { um: 'U 本位永续', spot: '现货' }
export const watchDefaults = ['spot:BTCUSDT', 'spot:ETHUSDT', 'um:BTCUSDT', 'um:ETHUSDT']
export const newsKeyword = (q: unknown) =>
  String(q || '')
    .trim()
    .toUpperCase()
    .replace(/^(.+)USD[TC]$/, '$1')
export const defaults: Dict = { spot: 'BTCUSDC', um: 'BTCUSDT', cm: 'BTCUSD_PERP' }
export function tradeSymbol(m: string, value: unknown) {
  if (!Object.hasOwn(defaults, m)) throw Error('市场无效')
  return symbol(value)
}
export const route = '/api/dsh-crypto/v1'
export const title = '币圈助手'
export const validNumber = (n: unknown) => typeof n === 'number' && Number.isFinite(n)
export const msg = (e: unknown) => (e instanceof Error ? e.message : '请求失败')
export const positive = (v: unknown) => {
  const n = Number(v)
  if (!(n > 0 && Number.isFinite(n))) throw Error('请输入有效的正数')
  return n
}
export const pct = (current: number, previous: number) =>
  previous > 0 ? (current / previous - 1) * 100 : null
export type Ticker = {
  symbol: string
  price: number
  change: number
  volume: number
  ts: number
  high: number
  low: number
}
export type News = { id: string; title: string; url: string; source: string; ts: number }
export type Alert = {
  id: string
  market: Market
  symbol: string
  rule: 'above' | 'below' | 'rise' | 'fall' | 'volume'
  threshold: number
  created: number
  fired?: number
  recovered?: boolean
  lastPrice?: number
  lastTs?: number
  armed?: boolean
}
export const intervalLabel = {
  above: '价格上穿',
  below: '价格下穿',
  rise: '5 分钟上涨 %',
  fall: '5 分钟下跌 %',
  volume: '5 分钟放量倍数',
}
