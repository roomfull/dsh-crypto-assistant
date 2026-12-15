import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/host/store'
import { PaperUmGateway, type QuoteProvider } from '../src/host/paperUm'
import { Feeds } from '../src/market/feeds'

const quote: QuoteProvider = (symbol) => ({
  symbol,
  markPrice: 1000,
  bidPrice: 999,
  askPrice: 1001,
  lastPrice: 1000,
  quoteTs: Date.now(),
  stepSize: '0.001',
  tickSize: '0.1',
  minQty: '0.001',
  minNotional: 5,
})

for (const withFees of [false, true]) {
  test(`Paper 升级旧 update_time 委托表（${withFees ? 19 : 17} 列），保留历史并支持再次启动、挂单和撤单`, async (t) => {
    const store = new Store(':memory:')
    const feeds = new Feeds(store, async () => [])
    t.after(() => {
      feeds.stop()
      store.close()
    })
    store.db.exec(`
      CREATE TABLE paper_um_orders (
        account_key TEXT NOT NULL, order_id TEXT PRIMARY KEY, client_order_id TEXT NOT NULL,
        symbol TEXT NOT NULL, is_algo INTEGER NOT NULL, side TEXT NOT NULL, position_side TEXT NOT NULL,
        type TEXT NOT NULL, status TEXT NOT NULL, orig_qty TEXT NOT NULL, executed_qty TEXT NOT NULL,
        avg_price TEXT NOT NULL, price TEXT NOT NULL, stop_price TEXT NOT NULL, reduce_only INTEGER NOT NULL,
        created_at INTEGER NOT NULL, update_time INTEGER NOT NULL
      );
      INSERT INTO paper_um_orders VALUES (
        'paper:default','1001','legacy','ETHUSDT',0,'SELL','BOTH','LIMIT','FILLED',
        '0.1','0.1','1020','1020','0',0,1700000000000,1700000001234
      );
    `)
    if (withFees) {
      store.db.exec(`
        ALTER TABLE paper_um_orders ADD COLUMN fee_usdt TEXT NOT NULL DEFAULT '0';
        ALTER TABLE paper_um_orders ADD COLUMN realized_pnl TEXT NOT NULL DEFAULT '0';
        UPDATE paper_um_orders SET fee_usdt='0.02', realized_pnl='1.25';
      `)
    }
    const symbol = 'ETHUSDT'
    const gateway = new PaperUmGateway(store, feeds, quote)
    const order = await gateway.placeEntryOrder({
      symbol,
      clientOrderId: 'new-limit',
      side: 'SELL',
      positionSide: 'BOTH',
      type: 'LIMIT',
      price: '1020',
      quantity: '0.1',
    })
    assert.equal(order.status, 'NEW')
    const restarted = new PaperUmGateway(store, feeds, quote)
    const old = await restarted.queryOrder({ symbol, clientOrderId: 'legacy' })
    assert.equal(old?.updateTime, 1700000001234)
    assert.equal(old?.feeUsdt, withFees ? '0.02' : '0')
    assert.equal(old?.realizedPnl, withFees ? '1.25' : '0')
    await restarted.cancelOrder({ symbol, orderId: order.orderId })
    const canceled = await restarted.queryOrder({ symbol, clientOrderId: 'new-limit' })
    assert.equal(canceled?.status, 'CANCELED')
    assert.ok(canceled && canceled.updateTime >= order.updateTime)
  })
}

const oldPositions = `
  CREATE TABLE paper_um_positions (
    account_key TEXT NOT NULL, symbol TEXT NOT NULL, side TEXT NOT NULL, qty TEXT NOT NULL,
    entry_price REAL NOT NULL, leverage INTEGER NOT NULL, mfe_usdt REAL NOT NULL DEFAULT 0,
    mae_usdt REAL NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (account_key,symbol)
  );
`

function legacyFixture(t: test.TestContext) {
  const store = new Store(':memory:')
  const feeds = new Feeds(store, async () => [])
  t.after(() => {
    feeds.stop()
    store.close()
  })
  store.db.exec(oldPositions)
  let mark = 1000
  const boot = () =>
    new PaperUmGateway(store, feeds, (symbol) => ({
      symbol,
      markPrice: mark,
      bidPrice: mark - 1,
      askPrice: mark + 1,
      lastPrice: mark,
      quoteTs: Date.now(),
      stepSize: '0.001',
      tickSize: '0.1',
      minQty: '0.001',
      minNotional: 5,
    }))
  return {
    db: store.db,
    boot,
    cross: () => {
      mark = 1040
    },
  }
}

test('Paper 早期持仓表直接升级，保留旧仓，限价单成交后再次启动不重复入账', async (t) => {
  const { db, boot, cross } = legacyFixture(t)
  db.exec(
    "INSERT INTO paper_um_positions VALUES ('paper:default','BTCUSDT','LONG','0.02',900,2,6,-3,1700000001234)",
  )
  const paper = boot()
  const old = db.prepare('SELECT * FROM paper_um_positions').get()!
  assert.equal(old.created_at, 1700000001234)
  assert.equal(old.qty, '0.02')
  assert.equal(old.mfe_usdt, 6)
  assert.equal(old.last_funding_ts, 0)
  const symbol = 'ETHUSDT'
  const order = await paper.placeEntryOrder({
    symbol,
    clientOrderId: 'limit',
    side: 'SELL',
    positionSide: 'BOTH',
    type: 'LIMIT',
    price: '1020',
    quantity: '0.1',
  })
  assert.equal(order.status, 'NEW')
  cross()
  await paper.tick()
  const restarted = boot()
  await restarted.tick()
  assert.equal((await restarted.queryOrder({ symbol, orderId: order.orderId }))?.status, 'FILLED')
  const p = db.prepare('SELECT qty,created_at FROM paper_um_positions WHERE symbol=?').get(symbol)!
  assert.equal(p.qty, '0.1')
  assert.ok(Number(p.created_at) > 0)
  assert.equal(db.prepare('SELECT count(*) n FROM paper_um_realized').get()?.n, 1)
  assert.equal(
    db.prepare("SELECT version FROM crypto_schema_versions WHERE component='paper_um'").get()?.version,
    2,
  )
})

test('Paper 成交末步失败会撤销 FILLING、仓位、费用和余额，下一次只成交一次', async (t) => {
  const { db, boot, cross } = legacyFixture(t)
  const paper = boot()
  const symbol = 'ETHUSDT'
  const entry = await paper.placeEntryOrder({
    symbol,
    clientOrderId: 'retry',
    side: 'SELL',
    positionSide: 'BOTH',
    type: 'LIMIT',
    price: '1020',
    quantity: '0.1',
  })
  const balance = () => db.prepare('SELECT balance_usdt FROM paper_um_account').get()?.balance_usdt
  const initial = balance()
  const events: string[] = []
  paper.onOrderEvent = (ev) => {
    events.push(ev.status)
  }
  db.exec(
    "CREATE TRIGGER fail_record BEFORE INSERT ON paper_um_realized BEGIN SELECT RAISE(ABORT,'forced ledger error'); END",
  )
  cross()
  await assert.rejects(paper.tick(), /forced ledger error/)
  assert.equal((await paper.queryOrder({ symbol, orderId: entry.orderId }))?.status, 'NEW')
  assert.equal(db.prepare('SELECT count(*) n FROM paper_um_positions').get()?.n, 0)
  assert.equal(balance(), initial)
  assert.deepEqual(events, [])
  db.exec('DROP TRIGGER fail_record')
  await paper.tick()
  await paper.tick()
  assert.deepEqual(events, ['FILLED'])
  assert.equal(db.prepare('SELECT count(*) n FROM paper_um_realized').get()?.n, 1)
  assert.equal(balance(), Number(initial) - 0.0204)
})

test('Paper 迁移失败指出缺列，回滚结构和版本，已登记的版本也校验字段', (t) => {
  const { db, boot } = legacyFixture(t)
  db.exec('ALTER TABLE paper_um_positions DROP COLUMN entry_price')
  assert.throws(boot, /paper_um.*paper_um_positions.*entry_price/)
  assert.equal(
    db.prepare("SELECT 1 FROM pragma_table_info('paper_um_positions') WHERE name='created_at'").get(),
    undefined,
  )
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='crypto_schema_versions'").get(), undefined)
  db.exec('ALTER TABLE paper_um_positions ADD COLUMN entry_price REAL NOT NULL DEFAULT 0')
  boot()
  db.exec('ALTER TABLE paper_um_positions DROP COLUMN qty')
  assert.throws(boot, /paper_um_positions.*qty/)
  db.exec("UPDATE crypto_schema_versions SET version=999 WHERE component='paper_um'")
  assert.throws(boot, /不支持的数据库版本 999/)
})
