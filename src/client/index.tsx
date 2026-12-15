import React, { useState, useEffect, useRef } from 'react'
import { PairList } from './mobile'
import { defaults, newsKeyword } from '../shared/model'
import {
  Sun,
  Moon,
  ChartCandlestick,
  SlidersHorizontal,
  ChevronRight,
  RotateCw,
  Star,
  Bell,
} from 'lucide-react'
import { type Dict, intervalLabel, periods, msg } from '../shared/model'
import { type Context, Wait, Options, api, useData, fmt, signed, tone, time, compact } from './shared'
import { ResearchPanel } from './research'
import { Quotes } from './quotes'
import { Account, Trade, Settings } from './trading'
import { Tasks, ChatCards } from './cards'
import { Interaction } from './fields'
import style from './panel.css'

const pages: Record<string, React.FC<Context>> = {
  市场: (ctx) => (ctx.m === 'cm' ? <PairList ctx={ctx} /> : <Board {...ctx} />),
  行情: Quotes,
  资讯: News,
  账户: Account,
  交易: Trade,
  提醒: Alerts,
  策略研究: ResearchPanel,
  设置: Settings,
}
function Board({ m, go, rev, run, nav }: Context) {
  const [view, V] = useState('volume'),
    [q, Q] = useState<string>(nav.q || ''),
    [quote, setQuote] = useState(nav.quote || 'USDT'),
    [limit, setLimit] = useState(60),
    [window, W] = useState('5'),
    [min, M] = useState('0')
  const [filter, F] = useState<string>(nav.q || '')
  const all = !!filter.trim() || view === 'watch' || quote === 'all'
  useEffect(() => setLimit(60), [filter, view, window, min, quote])
  useEffect(() => {
    const id = setTimeout(() => F(q), 220)
    return () => clearTimeout(id)
  }, [q])
  const sort =
    view === 'watch'
      ? 'volume'
      : view === 'fall'
        ? 'change'
        : view === 'p' || view === 'v'
          ? view + window
          : view
  const { data: d, error } = useData(
    'market_overview',
    {
      market: m,
      sort,
      limit,
      quote,
      asc: view === 'fall',
      q: filter,
      favorites: view === 'watch',
      minVolume: min,
    },
    3500,
    rev,
  )
  const total = d ? d.up + d.down : 0
  return (
    <>
      <div className="between">
        <h3>市场全景</h3>
        <small>
          {d?.live ? '● 实时流' : '快照'} · {time(d?.asOf)}
        </small>
      </div>
      {d?.partial && (
        <div className="warn">
          REST · {d.error}。以下为公开推送，覆盖范围随更新变化，历史数据和交易规则可能缺失。
        </div>
      )}
      <Wait error={error || (!d?.partial && d?.error)} ready={d?.asOf}>
        <div className="bench">
          {d?.bench.map((r: Dict) => (
            <button key={r.symbol} onClick={() => go('行情', { symbol: r.symbol })}>
              <span>
                {r.symbol.slice(0, -4)} <small>/ USDT</small>
              </span>
              <b>{fmt(r.price)}</b>
              <span className={tone(r.change)}>
                {signed(r.change)} <small>24h</small>
              </span>
              {r.mark && (
                <small style={{ gridColumn: '1 / -1' }}>
                  标记 {fmt(r.mark.markPrice, 4)} · 费率{' '}
                  {r.mark.lastFundingRate ? fmt(+r.mark.lastFundingRate * 100, 5) + '%' : '—'}
                </small>
              )}
            </button>
          ))}
        </div>
        {total > 0 && (
          <>
            <div className="between">
              <span className="pos">上涨 {d.up}</span>
              <small>24 小时涨跌分布</small>
              <span className="neg">下跌 {d.down}</span>
            </div>
            <div className="ratio">
              <i style={{ width: (d.up / total) * 100 + '%' }} />
            </div>
          </>
        )}
      </Wait>
      <div className="row">
        <input
          aria-label="搜索交易对"
          placeholder="搜索交易对"
          value={q}
          onChange={(e) => Q(e.target.value)}
        />
        <select aria-label="最低成交额" value={min} onChange={(e) => M(e.target.value)}>
          <option value="0">全部成交额</option>
          <option value="1000000">≥ 100 万</option>
          <option value="10000000">≥ 1000 万</option>
          <option value="100000000">≥ 1 亿</option>
        </select>
      </div>
      {!filter.trim() && view !== 'watch' && (
        <Options items={{ USDT: 'USDT 计价', all: '全部计价' }} value={quote} onChange={setQuote} />
      )}
      {all && <small>成交额按各自计价币统计，未折算汇率。</small>}
      <Options
        value={view}
        items={{
          volume: '成交额',
          watch: '自选',
          change: '涨幅',
          fall: '跌幅',
          p: '短时',
          v: '放量',
          ...(m === 'um' ? { oiChange: '持仓量' } : {}),
        }}
        onChange={V}
      />
      {['p', 'v'].includes(view) && (
        <Options items={{ '1': '1 分钟', '5': '5 分钟', '15': '15 分钟' }} value={window} onChange={W} />
      )}
      {d && (
        <>
          <div className="between">
            <small>
              覆盖 {d.covered} / {d.total} ·{' '}
              {view === 'oiChange' ? '5 分钟 OI 变化' : view === 'v' ? '与前一等长窗口比较' : '按成交额筛选'}
            </small>
            <small>{all ? '全部计价' : 'USDT'}</small>
          </div>
          <div className="list">
            <div className="ticker title">
              <span />
              <span>交易对</span>
              <span>最新价</span>
              <span>
                {view === 'volume'
                  ? '成交额'
                  : view === 'v'
                    ? '放量'
                    : view === 'oiChange'
                      ? 'OI 变化'
                      : view === 'p'
                        ? '涨跌幅'
                        : '24h'}
              </span>
            </div>
            {d.rows.map((r: Dict) => {
              const change = ['watch', 'fall'].includes(view) ? r.change : r[sort]
              return (
                <div className="ticker" key={r.symbol}>
                  <button
                    aria-label={'自选 ' + r.symbol}
                    className="star"
                    onClick={() => run(() => api('watch', { market: m, symbol: r.symbol }))}
                  >
                    <Star
                      size={15}
                      fill={r.favorite ? '#dda726' : 'none'}
                      color={r.favorite ? '#dda726' : 'currentColor'}
                    />
                  </button>
                  <button className="trow" onClick={() => go('行情', { symbol: r.symbol })}>
                    <span>
                      <b>{all ? r.symbol : r.symbol.replace(/USDT$/, '')}</b>
                      <small>{view === 'volume' ? signed(r.change) : compact(r.volume)}</small>
                    </span>
                    <span>{fmt(r.price)}</span>
                    <span className={view === 'volume' ? '' : tone(change)}>
                      {view === 'volume'
                        ? compact(change)
                        : view === 'v'
                          ? fmt(change, 2) + '×'
                          : signed(change)}
                    </span>
                  </button>
                </div>
              )
            })}
          </div>
          {d.rows.length < d.covered && (
            <button onClick={() => setLimit((n) => n + 60)}>加载更多交易对</button>
          )}
          {!d.rows.length && !d.error && (
            <p className="quiet">
              {view === 'watch'
                ? '点击交易对旁的星标添加自选。'
                : d.total
                  ? '尚在积累完整时间窗口，缺失数据不参与排名。'
                  : '没有匹配的交易对'}
            </p>
          )}
        </>
      )}
    </>
  )
}
function News({ rev, nav }: Context) {
  const [q, Q] = useState<string>(nav.q || ''),
    [n, more] = useState(60),
    [src, S] = useState('')
  useEffect(() => more(60), [q, src])
  const keyword = newsKeyword(q)
  const { data: d, error } = useData('market_news', {}, 60000, rev)
  const rows: Dict[] =
    d?.rows.filter((r: Dict) => r.source.includes(src) && r.title.toUpperCase().includes(keyword)) || []
  return (
    <>
      <div className="between">
        <h3>新闻快讯</h3>
        <a href="https://www.binance.com/zh-CN/support/announcement" target="_blank" rel="noreferrer">
          公告中心 ↗
        </a>
      </div>
      <input placeholder="筛选币种或关键词" value={q} onChange={(e) => Q(e.target.value)} />
      <Options value={src} items={{ '': '全部', 币安: '币安公告', PANews: 'PANews' }} onChange={S} />
      <Wait ready={d} error={error || d?.errors?.join(' · ')}>
        {rows.slice(0, n).map((r) => (
          <a className="news" href={r.url} target="_blank" rel="noopener noreferrer" key={String(r.id)}>
            <small>
              {time(r.ts, true)}　·　{r.source}
            </small>
            <span>{r.title} ↗</span>
          </a>
        ))}
        {rows.length > n && <button onClick={() => more((n) => n + 60)}>加载更多资讯</button>}
        {!rows.length && <p className="quiet">无匹配的资讯</p>}
      </Wait>
    </>
  )
}
function Alerts({ m, s, run, status, go }: Context) {
  const [tab, setTab] = useState<'hooks' | 'alerts'>('hooks')
  const [rule, R] = useState('above'),
    [threshold, T] = useState('')
  const qMode = status.quant?.mode || 'manual'
  const plans: Dict[] = status.quantSummary?.activePlans ?? []
  const hooks: Dict[] = status.quantSummary?.hooks ?? []
  const outbox: Dict[] = status.quantSummary?.outbox ?? []
  const sessionTokens: Dict[] = status.quantSummary?.sessionTokens ?? []

  return (
    <>
      <div className="between">
        <h3>提醒与唤醒</h3>
        <small>
          {qMode === 'live' ? '● AI 实盘 UM' : qMode === 'paper' ? '● AI 模拟盘' : '手动模式'}
        </small>
      </div>
      <Options
        value={tab}
        items={{ hooks: 'AI 唤醒与计划', alerts: '桌面价格提醒' }}
        onChange={(v) => setTab(v as 'hooks' | 'alerts')}
      />
      {tab === 'hooks' ? (
        <div className="bnStack">
          {qMode === 'manual' && (
            <div className="card">
              <small>当前为「手动确认」模式。如需运行零 Token 盯盘与自主交易计划，可在设置中切换至模拟盘或实盘。</small>
              <button className="sub" onClick={() => go('设置', {})}>
                前往设置
              </button>
            </div>
          )}
          <div className="between">
            <b>活跃交易计划 · {plans.length}</b>
            {qMode !== 'manual' && (
              <button
                className="sub"
                onClick={() => run(() => api('trade_plan', { action: 'reconcile' }), '已完成计划与持仓对账')}
              >
                立即对账
              </button>
            )}
          </div>
          {!plans.length && <small className="quiet">当前环境下暂无运行中的交易计划</small>}
          {plans.map((p) => (
            <div className="card bnStack" key={p.planId}>
              <div className="between">
                <b>
                  {p.symbol} · {p.side} ({p.leverage}×)
                </b>
                <span className="bnTag">{p.status}</span>
              </div>
              <small>
                策略 {p.strategyId}@{p.strategyVersion} · 成交 {p.filledQty}/{p.targetQty} @{' '}
                {p.avgEntryPrice || p.entryPrice || '市价'}
              </small>
              <small>
                止损保护 {p.stopLossPrice}
                {p.takeProfitPrice ? ` · 止盈 ${p.takeProfitPrice}` : ''} · MFE {fmt(p.mfeUsdt, 2)} / MAE{' '}
                {fmt(p.maeUsdt, 2)}
              </small>
              {p.lastError && <small className="warn">{p.lastError}</small>}
              <div className="row">
                {Number(p.filledQty) > Number(p.closedQty) ? (
                  <button
                    onClick={() =>
                      run(() => api('trade_plan', { action: 'close', planId: p.planId, reason: 'MANUAL_PANEL_CLOSE' }), '已执行平仓')
                    }
                  >
                    市价平仓
                  </button>
                ) : (
                  <button
                    className="sub"
                    onClick={() =>
                      run(() => api('trade_plan', { action: 'cancel', planId: p.planId, reason: 'MANUAL_PANEL_CANCEL' }), '已撤销未成交入场单')
                    }
                  >
                    撤销挂单
                  </button>
                )}
              </div>
            </div>
          ))}

          <b>零 Token 唤醒哨兵 (Hooks) · {hooks.filter((h) => h.status === 'active').length} 盯盘中</b>
          {!hooks.length && <small className="quiet">Agent 尚未注册唤醒 Hook</small>}
          {hooks.map((h) => (
            <div className="card bnStack" key={h.id}>
              <div className="between">
                <b>
                  {h.symbol} · {h.kind.toUpperCase()} ({h.interval})
                </b>
                <span className="bnTag">{h.status}</span>
              </div>
              <small>{h.prompt}</small>
              {h.lastEvalDetail && <small className="quiet">最近求值: {h.lastEvalDetail}</small>}
              <div className="row">
                {h.status === 'active' ? (
                  <button className="sub" onClick={() => run(() => api('hook_manage', { action: 'pause', id: h.id }))}>
                    暂停
                  </button>
                ) : h.status === 'paused' ? (
                  <button className="sub" onClick={() => run(() => api('hook_manage', { action: 'resume', id: h.id }))}>
                    恢复
                  </button>
                ) : null}
                <button className="sub" onClick={() => run(() => api('hook_manage', { action: 'remove', id: h.id }))}>
                  移除
                </button>
              </div>
            </div>
          ))}

          {sessionTokens.length > 0 && (
            <div className="card bnStack">
              <b>会话上下文遥测（仅软提示，不拦截唤醒）</b>
              {sessionTokens.map((t) => {
                const used = t.pressureTokens ?? t.totalTokens ?? 0
                return (
                  <small key={t.sessionId}>
                    会话 {String(t.sessionId).slice(0, 8)} · ~{fmt(used, 0)} Tokens
                    {t.contextWindow ? ` / ${fmt(t.contextWindow, 0)} (${t.ratioPct ?? '?'}%)` : ''}
                    {t.ratioPct != null && t.ratioPct >= 75 ? ' · 建议空闲时 /compact' : ''}
                  </small>
                )
              })}
            </div>
          )}

          {outbox.length > 0 && (
            <details>
              <summary>最近唤醒投递队列 ({outbox.length})</summary>
              {outbox.map((o) => (
                <div className="line" key={o.id}>
                  <small>
                    [{o.status}] {time(o.createdAt, true)} · {o.summary}
                  </small>
                </div>
              ))}
            </details>
          )}
        </div>
      ) : (
        <>
          <small>仅在 DSH 运行、数据有效时监控。首次采样建立基准，价格穿越后发送桌面通知。</small>
          <div className="row">
            <select value={rule} onChange={(e) => R(e.target.value)}>
              {Object.entries(intervalLabel).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
            <input value={threshold} inputMode="decimal" placeholder="阈值" onChange={(e) => T(e.target.value)} />
          </div>
          <button
            className="accent"
            disabled={!threshold}
            onClick={() =>
              run(async () => {
                await api('alert_manage', { action: 'add', market: m, symbol: s, rule, threshold })
                T('')
              }, '提醒已保存')
            }
          >
            为 {s} 添加提醒
          </button>
          {status.alerts?.map((a: Dict) => (
            <div className="between line" key={a.id}>
              <span>
                {a.symbol} · {a.market === 'um' ? '合约' : '现货'}
                <br />
                {(intervalLabel as Dict)[a.rule]} {a.threshold}
                <br />
                <small>
                  {a.fired
                    ? (['above', 'below'].includes(a.rule) ? '上次触发，继续监测 ' : '已触发 ') +
                      time(a.fired, true)
                    : '等待触发'}
                </small>
              </span>
              <button onClick={() => run(() => api('alert_manage', { action: 'remove', id: a.id }))}>删除</button>
            </div>
          ))}
        </>
      )}
    </>
  )
}
export function Panel({ initial = '' }: { initial?: string }) {
  const [theme, setTheme] = useState('')
  const [nav, setNav] = useState<Dict>({ market: 'um', symbol: 'BTCUSDT', page: '市场', interval: '15m' })
  const [rev, refresh] = useState(0),
    [toast, T] = useState(''),
    [search, Q] = useState(''),
    [busy, B] = useState(false)
  const [flash, showFlash] = useState('')
  useEffect(() => {
    if (!flash) return
    const timer = window.setTimeout(() => showFlash(''), 5500)
    return () => window.clearTimeout(timer)
  }, [flash])
  const seen = useRef(Date.now())
  const [notice, announce] = useState('')
  const { data: status, error } = useData('status', {}, 4000, rev)
  useEffect(() => {
    const fired = status?.alerts?.filter((a: Dict) => a.fired > seen.current)
    if (!fired?.length) return
    seen.current = Math.max(...fired.map((a: Dict) => a.fired))
    announce(
      fired
        .map(
          (a: Dict) =>
            (a.recovered ? '行情恢复时发现已越线 · ' : '') +
            a.symbol +
            ' ' +
            (intervalLabel as Dict)[a.rule] +
            ' ' +
            a.threshold,
        )
        .join(' · '),
    )
  }, [status])
  useEffect(() => {
    if (!initial) return
    const opts = Object.fromEntries(new URLSearchParams(initial))
    if (Object.hasOwn(pages, opts.page)) {
      Q('')
      T('')
      setNav({
        navId: opts.navId,
        q: opts.q,
        quote: opts.quote,
        market: opts.market === 'cm' ? 'cm' : opts.market === 'spot' ? 'spot' : 'um',
        edit: opts.edit === '1',
        symbol: opts.symbol || defaults[opts.market] || 'BTCUSDT',
        page: opts.page,
        interval: Object.hasOwn(periods, opts.interval) ? opts.interval : '15m',
        id: opts.id,
        jobId: opts.jobId,
        model: opts.model,
        scope: opts.scope,
        higher: opts.higher,
        direction: opts.direction,
        tab: opts.tab,
      })
    }
  }, [initial])
  const go = (page: string, options: Dict = {}) => {
    T('')
    Q('')
    setNav((n) => {
      const target = options.market ?? n.market
      const market = target === 'cm' && !['交易', '账户', '市场', '设置'].includes(page) ? 'um' : target
      const symbol =
        market !== n.market || (page === '交易' && !['账户', '行情', '交易'].includes(n.page))
          ? status?.recent?.[market]?.[0] || defaults[market]
          : n.symbol
      return {
        ...n,
        page,
        market,
        symbol,
        id: '',
        jobId: '',
        q: '',
        quote: '',
        intent: '',
        side: '',
        entry: '',
        edit: false,
        name: '',
        directory: false,
        ref: '',
        tab: '',
        ...options,
      }
    })
  }
  const run = async (fn: () => Promise<any>, label = '') => {
    B(true)
    T('')
    try {
      await fn()
      T(label)
    } catch (e) {
      T(msg(e))
    } finally {
      B(false)
      refresh((n) => n + 1)
    }
  }
  const page = nav.page,
    View = pages[page]
  const trialInput = useRef<Dict>()
  const ctx: Context = {
    trialInput,
    m: nav.market,
    s: nav.symbol,
    status: status || {},
    go,
    nav,
    run,
    rev,
    flash: showFlash,
  }
  return (
    <section className="bna" data-theme={theme}>
      <style>{style}</style>
      <div className="bnwrap">
        <header>
          <div className="between">
            <div className="brand">
              <span className="brandIcon">
                <ChartCandlestick size={17} />
              </span>
              币圈助手
            </div>
            <div className="row">
              <button className="sub" onClick={() => go('设置')}>
                <i className={status?.connected ? 'dot ok' : 'dot'} />
                {status?.renewing
                  ? '授权续期中'
                  : status?.connected
                    ? 'Agentic'
                    : status?.vault?.configured && !status.vault.unlocked
                      ? '解锁账户'
                      : '账户未连接'}
              </button>
              <button
                className="icon"
                aria-label="切换明暗主题"
                onClick={() =>
                  setTheme(
                    (theme ||
                      (window.matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light')) ===
                      'dark'
                      ? 'light'
                      : 'dark',
                  )
                }
              >
                {theme === 'dark' ? <Moon size={15} /> : <Sun size={15} />}
              </button>
              <button aria-label="刷新" className="icon" onClick={() => refresh((n) => n + 1)}>
                <RotateCw size={14} />
              </button>
              <button className="icon" aria-label="连接设置" onClick={() => go('设置')}>
                <SlidersHorizontal size={16} />
              </button>
            </div>
          </div>
          <nav>
            {Object.keys(pages)
              .slice(0, 7)
              .map((k) => (
                <button aria-current={page === k ? 'page' : undefined} key={k} onClick={() => go(k)}>
                  {k === '策略研究' ? '研究' : k}
                  {k === '提醒' &&
                    status?.alerts?.some((a: Dict) => !a.fired || ['above', 'below'].includes(a.rule)) && (
                      <i className="dot ok" />
                    )}
                </button>
              ))}
          </nav>
          {flash && (
            <button className="feedback304" role="status" onClick={() => showFlash('')}>
              {flash}　×
            </button>
          )}
        </header>
        <main>
          {!['设置', '资讯'].includes(page) && (
            <div className="between">
              <Options
                items={
                  ['交易', '账户', '市场'].includes(page)
                    ? { spot: '现货', um: 'U 本位', cm: '币本位' }
                    : { spot: '现货', um: '永续' }
                }
                value={nav.market}
                onChange={(market) => go(page, { market })}
              />
              {page === '交易' ? (
                <small>Agentic · {status?.account?.slice(-8) || '未连接'}</small>
              ) : page !== '市场' ? (
                <form
                  className="pair"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (search) go(page, { symbol: search.toUpperCase() })
                  }}
                >
                  <input
                    placeholder={nav.symbol}
                    aria-label="交易对代码"
                    value={search}
                    onChange={(e) => Q(e.target.value.trim())}
                  />
                  <button aria-label="选择交易对">
                    <ChevronRight size={15} />
                  </button>
                </form>
              ) : (
                <small>{nav.market === 'cm' ? 'USD' : '币安'}</small>
              )}
            </div>
          )}
          {status?.refreshError && <div className="warn">{status.refreshError}</div>}
          {status?.interaction && (
            <Interaction item={status.interaction} key={status.interaction.id} ctx={ctx} />
          )}
          {((status?.hasTaskHistory && ['账户', '交易'].includes(page)) ||
            status?.tasks?.some((t: Dict) => t.active || t.live || ['账户', '交易'].includes(page))) && (
            <Tasks ctx={ctx} key={status.account} />
          )}
          {notice && (
            <button
              className="warn"
              role="alert"
              onClick={() => {
                announce('')
                go('提醒')
              }}
            >
              <Bell size={15} /> {notice} · 查看提醒
            </button>
          )}
          {(toast || error) && (
            <button className="warn" role="status" onClick={() => T('')}>
              {toast || error}
            </button>
          )}
          {busy && (
            <div className="progressline" role="status">
              处理中…
            </div>
          )}
          {(!error || status) && (
            <View
              {...ctx}
              key={[
                page,
                nav.market,
                nav.navId,
                nav.symbol,
                nav.id,
                nav.edit,
                nav.directory,
                nav.name,
                nav.side,
                nav.intent,
                nav.tab,
                nav.interval,
                status?.account,
              ].join('/')}
            />
          )}
        </main>
      </div>
    </section>
  )
}
const ID = 'dsh-crypto-assistant'
export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight']
function lastAddress(snap: any, turn?: number) {
  const n = turn ?? snap.timeline?.turnOrder?.at(-1)
  if (!n) return ''
  for (const key of [...snap.locations.getTurn(n)].reverse()) {
    const meta = snap.nodes.get(key)?.data?.root?.meta
    if (meta?.binanceAddress) return String(meta.binanceAddress)
  }
  return ''
}
function Access({ open, useChat, useSession }: Dict) {
  const running = useSession?.((s: Dict) => !!s.running)
  const previous = useRef(false)
  const latest = useChat?.((s: any) => lastAddress(s))
  useEffect(() => {
    if (previous.current && !running && latest && !new URLSearchParams(latest).get('id')) open(latest)
    previous.current = running
  }, [running, latest])
  return (
    <button
      type="button"
      title="打开币圈助手"
      aria-label="打开币圈助手"
      style={{
        color: 'inherit',
        background: 'transparent',
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        cursor: 'pointer',
        padding: '4px 7px',
        border: '1px solid color-mix(in srgb,currentColor 18%,transparent)',
        borderRadius: 7,
        fontSize: 12,
      }}
      onClick={() => open('')}
    >
      <ChartCandlestick size={15} />
      币圈
    </button>
  )
}
function Tab(props: Dict) {
  const info = props.useTabInfo?.()
  return <Panel initial={info?.tab?.navigation?.params?.query || ''} />
}
function Turn({ useChat, turn, open }: Dict) {
  const value = useChat?.((s: any) => {
    const n = typeof turn === 'number' ? turn : turn?.turn
    const ids = new Set<string>()
    if (n != null)
      for (const k of s.locations.getTurn(n)) {
        const addr = s.nodes.get(k)?.data?.root?.meta?.binanceAddress
        const id = addr && new URLSearchParams(addr).get('id')
        if (id) ids.add(id)
      }
    return JSON.stringify({ ids: [...ids], query: lastAddress(s, n) })
  })
  const { ids, query } = JSON.parse(value || '{"ids":[]}')
  if (ids.length)
    return (
      <section className="bna bnChat">
        <style>{style}</style>
        <ChatCards ids={ids} open={open} />
      </section>
    )
  return query ? (
    <button type="button" onClick={() => open(query)}>
      在币圈侧栏查看
    </button>
  ) : null
}
export function apply(ctx: any) {
  let navigationId = 0
  const link = (sessionId: string) => ({
    open: (query: string) => {
      if (query) {
        const params = new URLSearchParams(query)
        params.set('navId', String(++navigationId))
        query = params.toString()
      }
      return ctx.sidebarRight.openResourceIn(
        sessionId,
        'dsh-resource://crypto-assistant/' + encodeURIComponent(sessionId) + '/panel',
        { params: { query } },
      )
    },
  })
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: ID,
        kind: 'crypto-assistant',
        patterns: ['dsh-resource://crypto-assistant/**'],
        title: () => '币圈助手',
        guide: [
          {
            id: 'crypto',
            order: 15,
            title: () => '币圈助手',
            description: () => '实时行情、资讯与手动交易',
            icon: ChartCandlestick,
          },
        ],
      }),
    '币圈侧栏',
  )
  for (const [slot, component] of [
    ['sidebar.right.pane.tab', Tab],
    ['sidebar.right.pane.tab.title', () => <span>币圈助手</span>],
  ] as const) {
    ctx.effect(
      () => ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, key: ID }, component)),
      slot,
    )
  }
  for (const [slot, component] of [
    ['conversation.session.header.utilities', Access],
    ['conversation.chat.turnTail', Turn],
  ] as const) {
    ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, id: ID, inject: link }, component))
  }
}
