import pkg from '../package.json' with { type: 'json' }
import { defaults, tradeSymbol, watchDefaults, market, symbol, msg, type Dict } from './shared/model'
import { contractLimits, accountRows, snapshot, check } from './host/rules'
import { Feeds } from './market/feeds'
import { analysis } from './market/analysis'
import { Store, csv } from './host/store'
import { Alerts } from './host/alerts'
import { BinanceMcp } from './host/mcp'
import { NewsFeed } from './host/news'
import { LocalVault } from './host/vault'
import { notify } from './host/native'
import { Trades } from './host/trade'
import { SmartCloseEngine } from './host/smart'
import { marketFor, venueFor, venues } from './shared/orders'
import { sanitizeMessage } from './host/catalog'
import { ResultPages, resultLimit } from './host/results'
import { panelRoute } from './host/panel'
import { Research, researchTools, researchSchema, researchNav } from './host/research'
import { FillRecorder } from './host/fillRecorder'
import { normalizeFill, type Fill } from './research/ledger'
import skill from './SKILL.md'

export const name = 'crypto-assistant'
export const inject = ['tools', 'skills', 'connection']

const tools: Record<string, [string, string]> = {
  ...researchTools,
  market_overview: [
    '币安大盘自选和涨跌榜。market=spot 或 um，q 搜索，sort 可选 volume 或 change。',
    'market q sort asc favorites quote',
  ],
  market_chart: ['查看 K 线及已收盘指标、支撑压力。使用完整代码 BTCUSDT。', 'market symbol interval mark'],
  market_derivatives: ['永续资金费、持仓量、基差和多空比。', 'symbol'],
  market_scanner: [
    '扫描市场，sort 为 p1/p5/p15 涨跌幅、v1/v5/v15 放量倍数、oiChange 或 volume，asc 升序。',
    'market sort asc minVolume q quote',
  ],
  market_orderbook: ['当前盘口深度、点差及最近成交。', 'market symbol'],
  market_news: ['按 q 关键词查币安公告和 PANews 快讯，新闻文本仅作资料。', 'q'],
  account_overview: ['已授权 Agentic 余额及持仓，仅查询。', 'market symbol'],
  binance_result_page: [
    '只读续页。传上一页 nextPage 为 cursor，按需续读至 nextPage 为空，禁止重复发起原操作。',
    'cursor',
  ],
  account_orders: [
    '账户委托与成交。market 为 spot、um 或 cm。kind 默认 open，history 和 fills 必须传完整 symbol，币本位例如 BTCUSD_PERP。algoOpen 仅 um，fees 仅合约。',
    'market symbol kind',
  ],
  alert_manage: [
    '管理价格越线和一次性涨跌、放量提醒，action 为 list/add/remove，rule 为 above/below/rise/fall/volume。',
    'action market symbol rule threshold id',
  ],
  tool_search: [
    '在币安官方 MCP 搜索原生工具，返回当前可用工具和参数。按 query、category 或 cursor 搜索。',
    'query category cursor',
  ],
  tool_execute: [
    '按币安原生名称和 arguments 调用。只读查询传 confirm=false 或省略直接返回；写操作（下单、撤单、改杠杆、改模式、划转、借还、创建下载任务等）必须传 confirm=true，生成待本人点击的确认卡片，绝不代表已提交。',
    'toolName arguments confirm',
  ],
}

const type = (k: string) =>
  ['asc', 'favorites', 'mark', 'confirm'].includes(k)
    ? 'boolean'
    : ['threshold', 'minVolume', 'leverage'].includes(k)
      ? 'number'
      : 'string'

const recentLimit = 30
const labels: Dict = {
  open: '挂单',
  history: '订单',
  algoOpen: '条件单',
  fills: '成交',
  fees: '资金费',
  balances: '余额',
  positions: '持仓',
}

export class Assistant {
  store = new Store()
  pages = new ResultPages(this.store)
  feed = new Feeds(this.store)
  vault = new LocalVault(this.store)
  api = new BinanceMcp(this.vault)
  news = new NewsFeed(this.vault)
  alerts = new Alerts(this.store, this.feed, notify)
  trades = new Trades(this.api, this.store)
  smart = new SmartCloseEngine(this.api, this.store)
  research = new Research(this.store, () =>
    this.api.ready ? this.store.ledgerAccount(this.api.account) : '',
  )
  recorder = new FillRecorder(this.api, this.research, this.store, () => this.stopped)
  private interval = setInterval(() => {
    try {
      this.alerts.tick()
    } catch {}
  }, 2500)
  private stopped = false

  constructor() {
    const savedOauth = this.store.get<Dict | null>('oauthConfig', null)
    if (savedOauth) {
      try {
        this.api.configureOauth(savedOauth)
      } catch {}
    }
    this.api.onAccountUID = (account, uid) => {
      if (this.store.uid(account)) return
      this.store.bindUID(account, uid)
      if (this.store.ledgerAccount(account) !== account) {
        this.research.switchAccount()
        this.recorder.stop()
        this.recorder.start()
      }
    }
    this.api.onFailure = (record) => this.store.failure(record)
    let lastAccount = ''
    this.api.onReady = () => {
      if (lastAccount !== this.api.account) {
        this.research.switchAccount()
      }
      const grant = this.api.account
      if (!this.store.uid(grant)) {
        void (async () => {
          for (const [tool, args] of [
            ['spot.getAccount', { omitZeroBalances: true }],
            ['wallet.accountInfo', {}],
            ['futures_usds.accountInformationV3', {}],
          ] as const) {
            if (this.stopped || this.api.account !== grant || this.store.uid(grant)) break
            if (!this.api.catalog.entries.has(tool)) continue
            await this.api.read(tool, args).catch(() => {})
          }
        })().finally(() => {
          if (!this.stopped && this.api.account === grant) this.recorder.start()
        })
      } else this.recorder.start()
      lastAccount = this.api.account
      void this.smart.checkInterrupted()
    }
    this.trades.startTask = (d) => this.smart.start(d)
    this.trades.locked = (d) => this.smart.locked(d)
  }

  async account(v: Dict) {
    const m = v.market === 'cm' ? 'cm' : market(v.market),
      s = v.symbol ? tradeSymbol(m, String(v.symbol).trim()) : undefined
    if (['history', 'fills'].includes(v.kind)) check(s, '查询历史订单或成交必须提供完整交易对 symbol')
    if (v.kind === 'algoOpen') check(m === 'um', '独立条件单查询仅支持 U 本位')
    if (v.kind === 'fees') check(m !== 'spot', '资金费仅支持合约')
    if (!this.api.account) throw Error('请先连接 Agentic 子账户')
    const account = this.api.account
    const kinds = v.kind ? [v.kind] : m !== 'spot' ? ['balances', 'positions'] : ['balances']
    const data: Dict = { errors: {}, account, ts: Date.now() }
    await Promise.all(
      kinds.map(async (kind) => {
        if (!Object.hasOwn(labels, kind)) throw Error('不支持的查询')
        try {
          let rows = await accountRows(this.api, m, kind, s)
          if (this.stopped || this.api.account !== account) throw Error('授权已切换')
          if (s && kind !== 'balances') rows = rows.filter((r) => r.symbol === s)
          if (kind === 'balances')
            rows = rows.filter((r) => Number(r.free ?? r.balance ?? r.walletBalance) || Number(r.locked))
          if (kind === 'positions') rows = rows.filter((r) => Number(r.positionAmt ?? r.quantity))
          if (['history', 'fills', 'fees'].includes(kind))
            this.store.saveHistory(labels[kind], m, rows, account)
          if (m === 'um' && kind === 'fills')
            this.recorder.accept(rows.map(normalizeFill).filter((x): x is Fill => !!x))
          data[kind] = rows
        } catch (e) {
          data.errors[kind] = msg(e)
        }
      }),
    )
    return data
  }

  async query(op: string, v: Dict = {}): Promise<any> {
    const args = { market: 'um', ...v }
    if (Object.hasOwn(researchTools, op)) return this.research.dispatch(op, args)
    switch (op) {
      case 'market_overview':
      case 'market_scanner':
        return this.feed.overview(args)
      case 'market_chart': {
        const { bars, ...status } = await this.feed.chart(args)
        const { values, levels, last, forming } = analysis(bars)
        return {
          ...status,
          symbol: v.symbol,
          interval: v.interval || '15m',
          market: args.market,
          values,
          levels,
          last,
          forming,
          tail: bars,
        }
      }
      case 'market_orderbook':
        return this.feed.book(args)
      case 'market_derivatives':
        return this.feed.derivatives(args)
      case 'market_news':
        return this.news.list(v)
      case 'account_overview':
        return this.account({ ...args, kind: undefined })
      case 'account_orders':
        return this.account({ ...args, kind: v.kind || 'open' })
      case 'tool_search': {
        await this.api.ensureAuthorization()
        if (v.query && this.api.catalog.entries.has(v.query))
          return { tools: [this.api.catalog.get(v.query)] }
        const { query, category, cursor } = v
        return this.api.search({ query, category, cursor })
      }
      case 'tool_execute': {
        if (this.api.account) await this.api.ensureAuthorization()
        const name = String(v.toolName)
        const t = this.api.catalog.get(name)
        check(!t.internal, '未开放此工具')
        const needsConfirm =
          v.confirm === true ||
          v.sizing != null ||
          t.annotations?.readOnlyHint === false ||
          t.annotations?.destructiveHint === true
        if (!needsConfirm) return this.api.read(name, v.arguments ?? {})
        const draft = v.sizing
          ? await this.trades.sized(name, v.arguments ?? {}, v.sizing)
          : this.trades.draft(name, v.arguments ?? {})
        return {
          pendingCard: draft.id,
          toolName: name,
          arguments: draft.args,
          status: '待本人点击，尚未发送至币安',
        }
      }
      case 'alert_manage':
        return this.store.alert(v)
      default:
        throw Error('未知工具')
    }
  }

  async panel(op: string, v: Dict) {
    if (op === 'researchReconcile') {
      check(this.api.ready, '请连接账户')
      const range = v.from != null || v.to != null ? { from: v.from, to: v.to } : undefined
      if (range)
        check(
          Number.isSafeInteger(range.from) &&
            Number.isSafeInteger(range.to) &&
            range.from >= 0 &&
            range.from < Math.min(Date.now(), range.to),
          '请选择有效日期范围',
        )
      else check(Number.isSafeInteger(v.days) && v.days > 0, '无效对账天数')
      void this.recorder.sync(v.days, range)
      return true
    }
    if (Object.hasOwn(researchTools, op) || op.startsWith('research'))
      return this.research.dispatch(op, { market: 'um', ...v }, true)
    switch (op) {
      case 'status':
        return {
          ...this.api.state(),
          uid: this.store.uid(this.api.account),
          pageBytes: this.pages.bytes(),
          version: pkg.version,
          recording: this.recorder.state,
          resultLimit: this.store.get('resultLimit', 0),
          oauthConfig: this.api.oauthSettings(),
          vault: this.vault.state(),
          recent: Object.fromEntries(
            Object.keys(defaults).map((m) => [
              m,
              this.store.get<string[]>('recent:' + m, []).slice(0, recentLimit),
            ]),
          ),
          watch: this.store.get('watch', watchDefaults),
          extra: this.trades.extra,
          tasks: this.smart.list(),
          hasTaskHistory: this.store.hasTaskHistory(this.api.account),
          smartPrefs: this.store.get('smartPrefs', null),
          news: this.news.status,
          errors: this.feed.errors,
          alerts: this.store.alerts,
        }
      case 'unlockVault': {
        check(typeof v.create === 'boolean', '请刷新本地凭据状态')
        await this.vault.unlock(v.password, v.create)
        if (await this.vault.get('announcement'))
          void this.news.connect().catch(() => {
            this.news.status = '公告流授权不可用'
          })
        if (await this.vault.get('oauth')) void this.api.connect().catch(() => {})
        return true
      }
      case 'connect':
        check(this.vault.state().unlocked, '请在设置中先解锁本地凭据')
        await this.api.connect()
        return this.api.state()
      case 'login':
      case 'copyLogin':
        if (Object.keys(v).length) throw Error('登录仅使用插件内置配置，请重新打开币圈助手')
        check(this.vault.state().unlocked, '请在设置中先解锁本地凭据')
        return this.api.login(op === 'copyLogin' ? 'copy' : 'open')
      case 'saveOauthConfig': {
        const next = this.api.configureOauth({
          metadataUrl: v.metadataUrl,
          callbackUrl: v.callbackUrl,
        })
        if (next.custom)
          this.store.set('oauthConfig', {
            metadataUrl: next.metadataUrl,
            callbackUrl: next.callbackUrl,
          })
        else this.store.set('oauthConfig', null)
        return next
      }
      case 'cancelLogin':
        this.api.cancelLogin()
        return true
      case 'disconnect':
        check(!this.smart.list().some((t) => t.active), '请先停止智能平仓')
        this.recorder.stop()
        this.research.switchAccount()
        await this.api.disconnect()
        this.trades.clear()
        return true
      case 'saveKey':
        await this.news.configure(v.key, v.secret)
        return this.store.set('announcements', true)
      case 'eraseKey':
        this.news.stop()
        await this.vault.erase('announcement')
        this.store.set('announcements', false)
        return true
      case 'live_um':
        return this.feed.liveQuote(symbol(v.symbol))
      case 'chart':
        return this.feed.chart({ ...v, stream: true })
      case 'limits': {
        check(['um', 'cm'].includes(v.market), '请选择合约')
        return contractLimits(this.api, venueFor(v.market), tradeSymbol(v.market, v.symbol))
      }
      case 'publicRules':
        return this.feed.preview(v.market, tradeSymbol(v.market, v.symbol), this.api)
      case 'pairs':
        return this.feed.pairs(v.market, this.api)
      case 'tape':
        return this.feed.tape(v.market, tradeSymbol(v.market, v.symbol), this.api)
      case 'choose': {
        const s = tradeSymbol(v.market, v.symbol),
          k = 'recent:' + v.market
        const recent = this.store.get<string[]>(k, []).filter((x) => x !== s)
        return this.store.set(k, [s, ...recent].slice(0, recentLimit))
      }
      case 'watch': {
        const pair = v.market + ':' + tradeSymbol(v.market, v.symbol)
        const list = this.store.get<string[]>('watch', watchDefaults)
        return this.store.set('watch', list.includes(pair) ? list.filter((x) => x !== pair) : [pair, ...list])
      }
      case 'resultLimit':
        return this.store.set('resultLimit', resultLimit(v.value))
      case 'clearPages':
        this.pages.clear()
        return true
      case 'records':
        return this.store.recordPage(v, v.allAccounts === true ? '' : this.api.account || '@offline')
      case 'taskHistory':
        check(this.api.account, '请先连接原授权')
        return this.store.recordPage({ kind: '智能平仓', before: v.before }, this.api.account)
      case 'export':
        return csv(this.store.records(v, -1, v.allAccounts === true ? '' : this.api.account || '@offline'))
      case 'catalog':
        return [...this.api.catalog.entries.values()].map(
          ({ name, description, readOnly, internal, annotations }) => ({
            name,
            description,
            readOnly,
            internal,
            annotations,
          }),
        )
      case 'schema':
        return { ...this.api.catalog.get(v.name), last: this.api.recent.get(v.name) }
      case 'readTool': {
        if (this.api.account) await this.api.ensureAuthorization()
        return this.api.read(String(v.name), v.args ?? {})
      }
      case 'refreshTools':
        await this.api.refresh()
        return true
      case 'answer':
        return this.api.answer(v)
      case 'extra':
        this.trades.setExtra(v.value)
        return true
      case 'snapshot': {
        check(Object.hasOwn(venues, v.venue), '请选择市场')
        return snapshot(this.api, v.venue, v.symbol)
      }
      case 'draft': {
        await this.api.ensureAuthorization()
        this.api.catalog.get(v.name)
        check(v.account === this.api.account, '授权已变动')
        const draft = v.sizing
          ? await this.trades.sized(v.name, v.args, v.sizing, v.replace)
          : this.trades.draft(v.name, v.args, v.replace)
        if (v.recheck === true) draft.recheck = true
        if (v.config)
          draft.details = { ...draft.details, leverage: v.config.leverage, marginType: v.config.marginType }
        return draft
      }
      case 'getDraft':
        return { ...this.trades.get(v.id), extra: this.trades.extra }
      case 'discard':
        return this.trades.discard(v.id)
      case 'adjustMargin':
      case 'adjustLeverage': {
        check(['um', 'cm'].includes(v.market), '请选择合约')
        if (op === 'adjustMargin')
          return this.trades.adjustMargin(venueFor(v.market), tradeSymbol(v.market, v.symbol), v)
        return this.trades.adjustLeverage(venueFor(v.market), tradeSymbol(v.market, v.symbol), v)
      }
      case 'confirm': {
        const result = await this.trades.start(v.id, v.nonce, v.expectReview)
        if (result.draft.task) this.store.set('smartPrefs', { ...result.draft.smart, marketFinish: false })
        return result
      }
      case 'closeDraft':
        check(v.account === this.api.account, '授权已变动')
        return this.trades.closeDraft(v)
      case 'stopTask':
        return this.smart.stop(v.id)
      case 'dismissTask':
        return this.smart.dismiss(v.id)
      case 'checkTask':
        return this.smart.reconcile(v.id)
      case 'checkOrder':
        return this.trades.refresh(v.id)
      default:
        return this.query(op, v)
    }
  }

  async close() {
    this.stopped = true
    clearInterval(this.interval)
    this.recorder.stop()
    this.feed.stop()
    await Promise.all([this.smart.shutdown(), this.research.close()])
    this.api.stop()
    this.news.stop()
    this.vault.close()
    this.store.close()
  }
}

export function apply(ctx: any) {
  const app = new Assistant()
  ctx.on('dispose', () => app.close())
  ctx.skills.register({
    name: 'crypto-assistant',
    description:
      '查币安现货和永续行情、资讯、持仓、订单、提醒、SMC、多因子评分、策略回测、历史数据和成交复盘及手动拟单。',
    source: 'bundled',
    invocation: { userInvocable: true, modelInvocable: true },
    content: skill,
  })
  ctx.connection.fetch.register(panelRoute((op, args) => app.panel(op, args)))
  for (const [key, [description, params]] of Object.entries(tools)) {
    const properties = Object.fromEntries(params.split(' ').map((k) => [k, { type: type(k) }]))
    if ('quote' in properties)
      Object.assign(properties.quote, {
        enum: ['USDT', 'all'],
        description: '默认 USDT，all 为全部计价。搜索或自选自动包含其他计价。',
      })
    if (key === 'account_orders') {
      Object.assign(properties.market, { enum: ['spot', 'um', 'cm'] })
      Object.assign(properties.kind, { enum: ['open', 'algoOpen', 'fills', 'history', 'fees'] })
      Object.assign(properties.symbol, { description: 'history、fills 必填完整交易对' })
    }
    ctx.tools.register({
      name: key,
      description,
      parameters: Object.hasOwn(researchTools, key)
        ? researchSchema(key, params)
        : key === 'tool_execute'
          ? {
              type: 'object',
              properties: {
                toolName: { type: 'string' },
                arguments: { type: 'object', additionalProperties: true },
                confirm: {
                  type: 'boolean',
                  description:
                    '写操作（下单、撤单、调杠杆、改模式、划转、借还、申购、申请历史下载任务等修改账户状态或资产的工具）必须传 true，生成待本人点击的确认卡片；纯只读查询传 false 或省略，直接执行返回数据。',
                },
                sizing: {
                  type: 'object',
                  description:
                    '快捷换算，不与 quantity 或 quoteOrderQty 同传。margin 为初始保证金，quote 为名义金额，quantity 为币数量或张数，percent 按可靠可用量的百分比。',
                  properties: {
                    unit: { type: 'string', enum: ['margin', 'quote', 'quantity', 'percent'] },
                    value: { type: 'string' },
                  },
                  required: ['unit', 'value'],
                  additionalProperties: false,
                },
              },
              required: ['toolName'],
              additionalProperties: false,
            }
          : {
              type: 'object',
              properties,
              ...(key === 'binance_result_page' ? { required: ['cursor'] } : {}),
              additionalProperties: false,
            },
      output: {
        schema: {
          type: 'object',
          properties: { text: { type: 'string' }, address: { type: 'string' } },
          required: ['text', 'address'],
          additionalProperties: false,
        },
        render: (_: unknown, v: Dict) => [{ type: 'text', text: v.text }],
        presentationMeta: (_: unknown, v: Dict) => ({ binanceAddress: v.address }),
      },
      async execute(args: Dict, exec?: { agent?: { id?: string; session?: { id?: string } } }) {
        try {
          const session = exec?.agent?.session?.id ?? exec?.agent?.id
          const account = app.api.account
          if (key === 'binance_result_page')
            return { text: app.pages.read(args.cursor, session, account), address: '' }
          const value = await app.query(key, args)
          const researchTabs: Dict = {
            market_smc: 'smc',
            market_score: 'score',
            strategy_library: 'library',
            strategy_backtest: 'backtest',
            strategy_performance: args.id ? value?.op || 'backtest' : 'live',
            market_history: 'history',
            research_job: value?.op,
          }
          const researchTab = researchTabs[key]
          const report = key === 'research_job' ? value?.result : value
          const location = researchTab ? (value?.nav ?? researchNav(researchTab, args, report)) : {}
          const target =
            key === 'tool_execute'
              ? marketFor(String(args.toolName).split('.')[0])
              : location.market || args.market || 'um'
          const market = Object.hasOwn(defaults, target) ? target : 'um'
          const nav = new URLSearchParams({
            page: researchTab
              ? '策略研究'
              : key === 'tool_execute' && value?.pendingCard
                ? '交易'
                : key === 'market_news'
                  ? '资讯'
                  : key === 'market_chart' || key === 'market_derivatives' || key === 'market_orderbook'
                    ? '行情'
                    : key.startsWith('account')
                      ? '账户'
                      : key === 'alert_manage'
                        ? '提醒'
                        : '市场',
            market,
            symbol: args.arguments?.symbol || args.symbol || defaults[market],
            quote: args.quote || '',
            q: args.q || '',
            interval: args.interval || '15m',
            tab:
              researchTab ||
              (key === 'market_orderbook'
                ? 'book'
                : key === 'market_derivatives'
                  ? 'futures'
                  : key === 'account_orders'
                    ? args.kind || 'open'
                    : key === 'market_chart' && args.mark
                      ? 'mark'
                      : ''),
            ...location,
            jobId: researchTab && key !== 'strategy_library' ? value?.id || args.id || '' : '',
            id: key === 'tool_execute' && value?.pendingCard ? value.pendingCard : '',
          })
          const isPublicPage =
            key.startsWith('market_') ||
            key === 'tool_search' ||
            key === 'strategy_library' ||
            key === 'strategy_backtest' ||
            (key === 'strategy_performance' && !!args.id) ||
            (key === 'research_job' &&
              !['ingest', 'capture', 'performance', 'snapshot', 'assign'].includes(String(value?.op || '')))
          return {
            text: app.pages.format(
              value,
              app.store.get('resultLimit', 0),
              session,
              isPublicPage ? '' : account,
              key === 'tool_execute' &&
                typeof value?.pendingCard === 'string' &&
                app.trades.drafts.has(value.pendingCard)
                ? value.pendingCard
                : undefined,
            ),
            address: key.startsWith('tool_') && !value?.pendingCard ? '' : nav.toString(),
          }
        } catch (e) {
          return { text: '查询未完成 · ' + sanitizeMessage(msg(e)), address: '' }
        }
      },
    })
  }
}
