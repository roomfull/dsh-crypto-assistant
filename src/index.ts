import { defaults, msg, type Dict } from './shared/model'
import { marketFor } from './shared/orders'
import { sanitizeMessage } from './host/catalog'
import { panelRoute } from './host/panel'
import { researchTools, researchSchema, researchNav } from './host/research'
import { Assistant, hookManageSchema, tradePlanSchema } from './host/assistant'
import skill from './SKILL.md'

export { Assistant }
export const name = 'crypto-assistant'
export const inject = ['tools', 'skills', 'connection']

const tools: Record<string, [string, string]> = {
  ...researchTools,
  market_overview: [
    '币安大盘自选和涨跌榜。market=spot 或 um，q 搜索，sort 可选 volume 或 change。',
    'market q sort asc favorites quote',
  ],
  market_chart: [
    '查看 K 线及已收盘指标、支撑压力与机械状态摘要 regime（有记忆迟滞状态 trending/ranging/transition、ADX14/+DI/-DI、CHOP14 震荡指数、NATR%14、ATR 止损缓冲参考及前 24 根固定基准箱体分位 box24）。使用完整代码 BTCUSDT；默认返回完整历史 K 线，传 tailLimit（如 24）可仅截取最近 N 根 K 线明细（指标、regime 与支撑压力仍按全量历史计算）。',
    'market symbol interval mark tailLimit',
  ],
  market_derivatives: [
    '永续资金费、持仓量、基差和多空比。period 可选 5m/15m/30m/1h/2h/4h/6h/12h/1d（默认 5m），limit 默认 24（范围 4..96）。',
    'symbol period limit',
  ],
  market_scanner: [
    '扫描市场，sort 为 p1/p5/p15 涨跌幅、v1/v5/v15 放量倍数、oiChange 或 volume，asc 升序。',
    'market sort asc minVolume q quote',
  ],
  market_orderbook: ['当前盘口深度、点差、最近成交及实时微观订单流指标（Microprice/OFI/CVD吸收/VPIN毒性/VWAP/POC）。', 'market symbol'],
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
    '管理价格越线和一次性涨跌、放量桌面提醒，action 为 list/add/remove，rule 为 above/below/rise/fall/volume。',
    'action market symbol rule threshold id',
  ],
  hook_manage: [
    '管理零 Token 会话事件唤醒 Hook。挂单后或未到入场条件时设定本地触发器并休眠；传入 planId 可绑定至指定在途计划（1 planId = 1 专属驻留管单 Subagent 零排队直投，计划结清自动过期），省略 planId 则归属主会话统筹；可选传 episode（或 spec.episode）在本地按连续成交世代记录进区->区内同向吸收->收回/先撤销的事件时间证据链。action 为 create/list/get/pause/resume/remove/dry_run；kind 为 order/price/indicator/dsl。',
    'action id planId kind symbol interval priority onBarClose once cooldownSec expiresInSec prompt spec episode status sessionId allEnvs',
  ],
  trade_plan: [
    'AI 自主交易（仅 U 本位永续 um）与客观决策记录唯一受控正门，受侧栏「交易授权模式（手动确认 / Paper 模拟盘 / Live 实盘）」与硬风控总控。同一 (symbol, side) 仅允许 1 个未结清计划；action 为 status/open/add/modify_protection/close/cancel_close/cancel/reconcile/list/log_decision/log_experiment/list_decisions/list_experiments。open 必填 symbol、side(LONG/SHORT)、stopLossPrice、strategyId、thesis 及数量或金额，原生支持 SMART_GTX 动态贴盘追价、entryZone 区间梯队单、trigger+entryBand 触发激活均价带、cancelIf 毫秒级本币/跨币自动撤单护栏与 toxicityShield 瀑布毒性避险；成交瞬间由本地毫秒级自动挂设止损单；平仓 close 支持 MARKET / LIMIT / SMART_GTX。',
    'action planId symbol side entryType execMode entryPrice worstPrice chaseWaitSec maxChases iocFallback marketFallback cancelIf trigger entryBand entryZone toxicityShield quantity quoteUsdt marginUsdt riskUsdt closePct leverage stopLossPrice takeProfitPrice timeInForce unfilledTimeoutSec wakeOnFill strategyId strategyVersion thesis decision reason marketSnapshot candidateVersion baseVersion hypothesis inSampleMetrics outOfSampleMetrics paperMetrics verdict notes afterSeq closedAfter closedAfterPlanId activeOnly limit',
  ],
  tool_search: [
    '在币安官方 MCP 搜索原生工具，返回当前可用工具和参数。按 query、category 或 cursor 搜索。',
    'query category cursor',
  ],
  tool_execute: [
    '按币安原生名称和 arguments 调用。经核实的只读查询传 confirm=false 或省略直接返回；一切写操作及未标注新工具永远生成待本人点击的确认卡片，绝不自动提交（AI 自主交易请走唯一正门 trade_plan）。',
    'toolName arguments confirm',
  ],
}

const type = (k: string) =>
  ['asc', 'favorites', 'mark', 'confirm', 'onBarClose', 'once', 'allEnvs', 'wakeOnFill', 'activeOnly'].includes(k)
    ? 'boolean'
    : [
        'threshold',
        'minVolume',
        'leverage',
        'cooldownSec',
        'expiresInSec',
        'entryPrice',
        'quantity',
        'quoteUsdt',
        'marginUsdt',
        'riskUsdt',
        'closePct',
        'stopLossPrice',
        'takeProfitPrice',
        'unfilledTimeoutSec',
        'afterSeq',
        'limit',
        'tailLimit',
        'waitMs',
      ].includes(k)
      ? 'number'
      : ['spec', 'episode', 'marketSnapshot', 'inSampleMetrics', 'outOfSampleMetrics', 'paperMetrics'].includes(k)
        ? 'object'
        : 'string'

export function apply(ctx: any) {
  const app = new Assistant()
  app.hooks.bindHostContext(ctx)
  ctx.on('dispose', () => app.close())
  ctx.skills.register({
    name: 'crypto-assistant',
    description:
      '查币安现货和永续行情、资讯、持仓、订单、提醒、零 Token 事件唤醒 Hook、U 本位自主交易计划、SMC、多因子评分、策略回测、历史数据和成交复盘及手动拟单。',
    source: 'bundled',
    invocation: { userInvocable: true, modelInvocable: true },
    content: skill,
  })
  ctx.connection.fetch.register(panelRoute((op, args) => app.panel(op, args)))
  for (const [key, [description, params]] of Object.entries(tools)) {
    const properties = Object.fromEntries(params.split(' ').map((k) => [k, { type: type(k) }]))
    if ('quote' in properties)
      Object.assign(properties.quote, {
        enum: ['USDT', 'USDC', 'all'],
        description: '默认 USDT，可选 USDC，all 为全部计价。搜索或自选自动包含其他计价。',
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
        : key === 'trade_plan'
          ? tradePlanSchema()
          : key === 'hook_manage'
            ? hookManageSchema()
            : key === 'tool_execute'
              ? {
                  type: 'object',
                  properties: {
                    toolName: { type: 'string' },
                    arguments: { type: 'object', additionalProperties: true },
                    confirm: {
                      type: 'boolean',
                      description:
                        '经核实的纯只读查询传 false 或省略直接返回数据；一切写操作及未标注新工具均生成待本人点击的确认卡片。AI 自主交易请改用 trade_plan。',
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
      async execute(
        args: Dict,
        exec?: {
          agent?: {
            id?: string
            name?: string
            session?: { id?: string }
            model?: { current?: () => { provider?: string; model?: string } | undefined }
          }
        },
      ) {
        try {
          const session = exec?.agent?.session?.id ?? exec?.agent?.id
          const mSel = exec?.agent?.model?.current?.()
          const modelId = mSel ? [mSel.provider, mSel.model].filter(Boolean).join('/') : undefined
          const account = app.api.account
          if (key === 'binance_result_page')
            return { text: app.pages.read(args.cursor, session, account), address: '' }
          const value = await app.query(key, args, { sessionId: session, modelId, callerAgent: exec?.agent })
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
                      : key === 'alert_manage' || key === 'hook_manage' || key === 'trade_plan'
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
            key === 'hook_manage' ||
            (key === 'trade_plan' && app.risk.config.mode !== 'live') ||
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
