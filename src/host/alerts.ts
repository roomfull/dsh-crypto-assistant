import type { Store } from './store'
import type { Feeds } from '../market/feeds'
import { intervalLabel, marketName, type Alert, type Dict } from '../shared/model'

const recurring = (a: Alert) => a.rule === 'above' || a.rule === 'below'
const cooldownMs = 15_000

export function matches(a: Alert, r: Dict, prev?: number, now = Date.now()) {
  if (!r.ts || Math.abs(now - r.ts) > 45000 || (a.fired && !recurring(a))) return false
  const t = a.threshold
  switch (a.rule) {
    case 'above':
      return a.armed !== false && prev != null && prev < t && r.price >= t
    case 'below':
      return a.armed !== false && prev != null && prev > t && r.price <= t
    case 'rise':
      return r.p5 >= t
    case 'fall':
      return r.p5 <= -t
    case 'volume':
      return r.v5 >= t
  }
}

export class Alerts {
  private prices = new Map<string, { price: number; ts: number; stale?: boolean }>()
  constructor(
    private store: Store,
    private data: Feeds,
    private notify: (s: string) => void,
  ) {}
  tick(now = Date.now()) {
    const list = this.store.alerts
    let changed = false
    for (const a of list) {
      if (a.fired && !recurring(a)) continue
      void this.data.start(a.market)
      const r = this.data.item(a.market, a.symbol)
      let prev = this.prices.get(a.id)
      if (!prev && a.lastPrice != null && a.lastTs != null) {
        prev = { price: a.lastPrice, ts: a.lastTs, stale: Math.abs(now - a.lastTs) > 45000 }
        this.prices.set(a.id, prev)
      }
      if (!r?.ts || Math.abs(r.ts - now) > 45000) {
        if (prev) prev.stale = true
        continue
      }
      if (recurring(a) && a.armed === false) {
        const rearmed =
          now - (a.fired ?? 0) >= cooldownMs &&
          (a.rule === 'above' ? r.price < a.threshold : r.price > a.threshold)
        if (rearmed) {
          a.armed = true
          changed = true
        }
      }
      if (matches(a, r, prev?.price, now)) {
        const recovered = prev && (prev.stale || r.ts - prev.ts > 45000)
        a.fired = now
        a.recovered = !!recovered
        if (recurring(a)) a.armed = false
        changed = true
        const text =
          (recovered ? '行情恢复时发现已越线 · ' : '') +
          marketName[a.market] +
          ' ' +
          a.symbol +
          ' · ' +
          intervalLabel[a.rule] +
          ' ' +
          a.threshold +
          ' · 当前 ' +
          r.price
        this.store.log('提醒', a.market, a.symbol, { text })
        this.notify(text)
      }
      if (recurring(a)) {
        const firstSample = a.lastPrice == null
        const sideShifted =
          a.lastPrice != null &&
          (a.lastPrice < a.threshold) !== (r.price < a.threshold)
        this.prices.set(a.id, { price: r.price, ts: r.ts })
        a.lastPrice = r.price
        a.lastTs = r.ts
        if (firstSample || sideShifted) changed = true
      }
    }
    for (const id of this.prices.keys()) if (!list.some((a) => a.id === id)) this.prices.delete(id)
    if (changed) this.store.set('alerts', list)
  }
}
