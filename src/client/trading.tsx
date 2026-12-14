import React, { useState, useEffect } from 'react'
import { ExternalLink, ShieldCheck, Download, Copy, Check } from 'lucide-react'
import { type Dict } from '../shared/model'
import { CloseActions, CancelButton } from './cards'
import { caption } from './fields'
import { venueFor } from '../shared/orders'
export { Trade } from './ticket'
import {
  type Context,
  KV,
  Wait,
  Login,
  Options,
  api,
  useData,
  useRecords,
  fmt,
  time,
  problems,
} from './shared'
function Unlock({ create, run }: { create: boolean; run: Context['run'] }) {
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const mismatch = create && repeat !== password
  const disabled = busy || !password.trim() || (create && ([...password.trim()].length < 6 || mismatch))
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (disabled) return
    setBusy(true)
    setPassword('')
    setRepeat('')
    try {
      await run(() => api('unlockVault', { password, create }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="card vault22" autoComplete="off" onSubmit={submit}>
      <b>{create ? '设置本地解锁口令' : '解锁本地凭据'}</b>
      <small>
        {create
          ? '口令用于加密这台设备上的币安授权和可选公告凭据。请妥善保存，忘记口令将无法解密。旧版钥匙串内容不会读取或迁移，设置后请重新授权。'
          : '解锁后自动尝试恢复已保存的授权。本次运行只需解锁一次。'}
      </small>
      <label>
        解锁口令
        <input
          type="password"
          autoComplete="off"
          placeholder={create ? '至少 6 位，请使用独立长口令' : '输入本地口令'}
          maxLength={512}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {create && (
        <label>
          再次输入口令
          <input
            type="password"
            autoComplete="off"
            maxLength={512}
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
          />
        </label>
      )}
      {mismatch && repeat && <small className="neg">两次输入的口令不一致</small>}
      <button className="accent" type="submit" disabled={disabled}>
        {busy ? '正在解锁…' : create ? '创建并解锁' : '解锁并恢复授权'}
      </button>
      <small>口令仅在本机输入。查看公开行情和试算保证金无需解锁。</small>
    </form>
  )
}
function ResultSettings({ limit, run, bytes }: { limit: number; bytes: number; run: Context['run'] }) {
  const [limited, setLimited] = useState(!!limit)
  const [size, setSize] = useState(String(limit || 64000))
  const value = limited ? Number(size) : 0
  const invalid = limited && (!Number.isSafeInteger(value) || value < 256)
  return (
    <div className="card bnStack">
      <b>模型工具返回</b>
      <Options
        items={{ all: '不限制', pages: '自定义每页字符数' }}
        value={limited ? 'pages' : 'all'}
        onChange={(mode) => setLimited(mode === 'pages')}
      />
      {limited && (
        <label>
          每页字符数
          <input type="number" min={256} step={1} value={size} onChange={(e) => setSize(e.target.value)} />
        </label>
      )}
      <small>
        {invalid
          ? '请填写不少于 256 的整数。'
          : limited
            ? '超过上限时自动分页，结果保留在本机，直到手动清除。'
            : '完整返回本次查询结果。超大结果可能超过模型上下文或被 DSH 压缩。'}
      </small>
      <button
        disabled={invalid || limit === value}
        onClick={() => run(() => api('resultLimit', { value }), '已保存模型工具返回设置')}
      >
        保存返回设置
      </button>
      <div className="between">
        <small>
          分页缓存 ·{' '}
          {bytes >= 1048576
            ? (bytes / 1048576).toFixed(2) + ' MiB'
            : bytes >= 1024
              ? (bytes / 1024).toFixed(1) + ' KiB'
              : bytes + ' B'}
        </small>
        <button
          className="sub"
          disabled={!bytes}
          onClick={() => run(() => api('clearPages'), '分页缓存已清除')}
        >
          清除缓存
        </button>
      </div>
      <small>只清除工具分页结果，不影响交易记录、历史订单或账户配置。</small>
    </div>
  )
}
function OAuthClientSettings({
  config,
  active,
  run,
}: {
  config?: { custom?: boolean; metadataUrl?: string; callbackUrl?: string }
  active: boolean
  run: Context['run']
}) {
  const [metadataUrl, setMetadataUrl] = useState(config?.metadataUrl || '')
  const [callbackUrl, setCallbackUrl] = useState(config?.callbackUrl || '')
  useEffect(() => {
    setMetadataUrl(config?.metadataUrl || '')
    setCallbackUrl(config?.callbackUrl || '')
  }, [config?.metadataUrl, config?.callbackUrl])
  const trimmedMeta = metadataUrl.trim()
  const trimmedCb = callbackUrl.trim()
  const unchanged =
    trimmedMeta === (config?.metadataUrl || '') && trimmedCb === (config?.callbackUrl || '')
  return (
    <div className="card bnStack">
      <div className="between">
        <b>OAuth 客户端标识</b>
        <small>{config?.custom ? '自定义配置' : '内置测试配置'}</small>
      </div>
      <small>
        内置默认标识仅用于本地 MCP 协议兼容性联调测试，未获交易所独立授权且随时可能受限；日常自用请替换为自有客户端元数据 HTTPS 地址。修改前需先断开当前授权或取消进行中的登录。
      </small>
      <label>
        客户端元数据 URL（HTTPS）
        <input
          type="url"
          autoComplete="off"
          disabled={active}
          placeholder="https://example.com/oauth/client.json（留空使用内置测试默认）"
          value={metadataUrl}
          onChange={(e) => setMetadataUrl(e.target.value)}
        />
      </label>
      <label>
        本地回环回调地址（可选）
        <input
          type="text"
          autoComplete="off"
          disabled={active}
          placeholder="默认 http://127.0.0.1/callback（自动空闲端口）"
          value={callbackUrl}
          onChange={(e) => setCallbackUrl(e.target.value)}
        />
      </label>
      {active && <small>当前已连接或正在登录，如需修改客户端标识请先断开或取消登录。</small>}
      <div className="row">
        <button
          disabled={active || unchanged}
          onClick={() =>
            run(
              () => api('saveOauthConfig', { metadataUrl: trimmedMeta, callbackUrl: trimmedCb }),
              trimmedMeta || trimmedCb ? '已保存自定义 OAuth 客户端配置' : '已恢复内置测试配置',
            )
          }
        >
          保存客户端配置
        </button>
        {config?.custom && (
          <button
            className="sub"
            disabled={active}
            onClick={() =>
              run(async () => {
                await api('saveOauthConfig', { metadataUrl: '', callbackUrl: '' })
                setMetadataUrl('')
                setCallbackUrl('')
              }, '已恢复内置测试配置')
            }
          >
            恢复默认测试配置
          </button>
        )}
      </div>
    </div>
  )
}
export function Settings({ status, run, go }: Context) {
  const unlocked = status.vault?.unlocked
  const [working, setWorking] = useState(''),
    [copiedUntil, setCopiedUntil] = useState(0),
    [key, K] = useState(''),
    [secret, P] = useState('')
  const login = async (op: 'login' | 'copyLogin' | 'cancelLogin' | 'connect') => {
    setWorking(op)
    setCopiedUntil(0)
    try {
      await run(async () => {
        const result = await api(op)
        if (op === 'copyLogin') setCopiedUntil(result.loginUntil || 0)
      })
    } finally {
      setWorking('')
    }
  }
  useEffect(() => {
    if (!copiedUntil) return
    const timer = window.setTimeout(() => setCopiedUntil(0), 3500)
    return () => clearTimeout(timer)
  }, [copiedUntil])

  const copied = !!copiedUntil && status.loginUntil === copiedUntil
  return (
    <>
      <h3>
        <ShieldCheck size={17} /> 官方 MCP 授权
      </h3>
      {!status.vault ? (
        <small>正在读取本地凭据状态…</small>
      ) : !unlocked ? (
        <Unlock key={String(status.vault.configured)} create={!status.vault.configured} run={run} />
      ) : (
        <div className="card">
          <small>本地凭据已解锁 · 退出后自动锁定</small>
          <div className="between">
            <b>Agentic 子账户</b>
            <small role="status">{status.message}</small>
          </div>
          {status.account ? (
            <p>
              本次授权 · {status.account.slice(-8)}　{time(status.until, true)} 到期
            </p>
          ) : status.exchanging ? (
            <p>正在向币安确认本次授权，请稍候。</p>
          ) : status.pending ? (
            <p>
              请在本机浏览器完成授权。链接将于{' '}
              {new Date(status.loginUntil).toLocaleTimeString('zh-CN', { hour12: false })} 失效，请勿转发。
            </p>
          ) : (
            <p>可直接登录或复制链接到本机浏览器。链接有效期为 5 分钟，请勿转发。</p>
          )}
          <div className="row loginActions">
            {!status.account && !status.exchanging && (
              <>
                <button className="accent" disabled={!!working} onClick={() => login('login')}>
                  {working === 'login' ? '正在打开…' : status.pending ? '在浏览器打开' : '使用币安账户登录'}
                </button>
                <button
                  className="copyLogin"
                  disabled={!!working}
                  onClick={() => login('copyLogin')}
                  aria-live="polite"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {working === 'copyLogin' ? '正在复制…' : copied ? '已复制登录链接' : '复制登录链接'}
                </button>
              </>
            )}
            {status.pending && (
              <button disabled={!!working} onClick={() => login('cancelLogin')}>
                取消登录
              </button>
            )}
            {!status.connected && !status.renewing && !status.pending && !status.exchanging && (
              <button disabled={!!working} onClick={() => login('connect')}>
                恢复授权
              </button>
            )}
            {status.account && (
              <button
                onClick={() => run(() => api('disconnect'), '本地授权已清除，请在币安管理页撤销远端授权')}
              >
                断开
              </button>
            )}
          </div>
          {!status.account && !status.exchanging && (
            <>
              <small>只在 accounts.binance.com 授权。首次建议仅选账户查询。</small>

              <small>
                {status.oauthConfig?.custom
                  ? '当前使用自定义 OAuth 客户端元数据配置。'
                  : '当前使用内置测试兼容标识（授权页可能显示第三方客户端名称），仅供本地协议联调测试，自用请在下方替换为自有客户端配置。'}
              </small>
            </>
          )}
        </div>
      )}
      <OAuthClientSettings
        config={status.oauthConfig}
        active={Boolean(status.account || status.pending || status.exchanging)}
        run={run}
      />
      <ResultSettings
        bytes={status.pageBytes ?? 0}
        key={status.resultLimit}
        limit={status.resultLimit ?? 0}
        run={run}
      />
      <div className="card">
        <div className="between">
          <b>MCP 原生工具 · {status.count ?? 0}</b>
          <button
            className="sub"
            disabled={!status.connected}
            onClick={() => go('交易', { directory: true })}
          >
            浏览目录
          </button>
        </div>
        <small>
          版本 {status.version} · 官方分页发现 · 上次同步{' '}
          {status.lastRefresh ? time(status.lastRefresh, true) : '—'}
        </small>
        <label className="bnSwitch">
          <input
            type="checkbox"
            checked={status.extra !== false}
            onChange={(e) => {
              const value = e.target.checked
              void run(() => api('extra', { value }))
            }}
          />
          下单二次确认
        </label>
        <small>控制聊天和侧栏的下单复核框。关闭后仍需本人点击提交。单笔撤单始终单击执行。</small>
      </div>
      <h3>数据连接</h3>
      <p>
        现货　{status.errors?.spot || '公开行情 · 按需连接'}
        <br />
        永续　{status.errors?.um || '公开行情 · 按需连接'}
      </p>
      <details>
        <summary>可选 · 公告流密钥　{status.news}</summary>
        <p>仅用于英文公告订阅，请使用关闭交易、转账和提现的独立只读 HMAC 密钥。公开资讯无需密钥。</p>
        {!unlocked ? (
          <small>请先在上方解锁本地凭据。</small>
        ) : (
          <>
            <label>
              API Key
              <input type="password" autoComplete="off" value={key} onChange={(e) => K(e.target.value)} />
            </label>
            <label>
              Secret
              <input type="password" autoComplete="off" value={secret} onChange={(e) => P(e.target.value)} />
            </label>
            <div className="row">
              <button
                disabled={!key || !secret}
                onClick={() =>
                  run(async () => {
                    await api('saveKey', { key, secret })
                    P('')
                    K('')
                  }, '公告凭据已在本地加密保存')
                }
              >
                加密保存
              </button>
              <button onClick={() => run(() => api('eraseKey'), '公告凭据已删除')}>清除</button>
            </div>
          </>
        )}
      </details>
      <a
        target="_blank"
        rel="noreferrer"
        href="https://developers.binance.com/zh-CN/docs/agent-native/mcp-server/agentic"
      >
        币安授权说明 <ExternalLink size={12} />
      </a>
    </>
  )
}
function Records(ctx: Context) {
  const { m, run, rev, status } = ctx
  const [from, F] = useState(''),
    [to, T] = useState(''),
    [s, S] = useState(''),
    [kind, K] = useState('')
  const [scope, Scope] = useState<string>(m)
  const [allAccounts, All] = useState(false)
  const filter = {
    allAccounts,
    account: status.account,
    uid: status.uid,
    market: scope,
    symbol: s,
    kind,
    from: from ? Date.parse(from + 'T00:00:00+08:00') : 0,
    to: to ? Date.parse(to + 'T00:00:00+08:00') + 86400000 : undefined,
  }
  const { data, error, more } = useRecords('records', filter, rev)
  return (
    <>
      <Options
        items={{ current: status.uid ? '当前账户 · UID ' + status.uid : '当前账户', all: '全部账户' }}
        value={allAccounts ? 'all' : 'current'}
        onChange={(v) => All(v === 'all')}
      />
      {!status.uid && (
        <small>尚未取得 UID，当前仅显示本次授权的记录。归属不明的旧记录可在全部账户中查看。</small>
      )}
      <select aria-label="记录业务" value={scope} onChange={(e) => Scope(e.target.value)}>
        {Object.entries({
          '': '全部业务',
          spot: '现货',
          um: 'U 本位',
          cm: '币本位',
          margin: '杠杆',
          convert: '闪兑',
          wallet: '钱包',
        }).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <div className="two">
        <label>
          起始日期
          <input type="date" value={from} onChange={(e) => F(e.target.value)} />
        </label>
        <label>
          结束日期
          <input type="date" value={to} onChange={(e) => T(e.target.value)} />
        </label>
      </div>
      <div className="row">
        <input placeholder="全部交易对" value={s} onChange={(e) => S(e.target.value.toUpperCase())} />
        <select value={kind} onChange={(e) => K(e.target.value)}>
          {['', '操作', '智能平仓', '平仓子单', '订单', '成交', '资金费', '提醒'].map((k) => (
            <option key={k} value={k}>
              {k || '全部记录'}
            </option>
          ))}
        </select>
        <button
          onClick={() =>
            run(async () => {
              const text = await api('export', filter)
              const link = document.createElement('a')
              link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
              link.download = 'binance-' + m + '-' + Date.now() + '.csv'
              link.click()
              setTimeout(() => URL.revokeObjectURL(link.href), 5000)
            })
          }
        >
          <Download size={14} /> CSV
        </button>
      </div>
      <small>北京时间 · 仅含本地已同步数据和操作日志。可逐页加载，CSV 导出全部匹配项。</small>
      <Wait ready={data} error={error}>
        {data?.length === 0 && <p>暂无记录</p>}
        {data?.map((r: Dict) => {
          const d = r.detail
          const operation = r.kind === '操作'
          const unsent = operation && d.phase === '提交前校验失败'
          const label = unsent ? '未发送' : d.status === '待核实' ? '结果未确认' : d.status || d.side
          return (
            <details key={r.id}>
              <summary>
                {allAccounts && <small>{r.uid ? 'UID ' + r.uid : '未确认归属'} · </small>}
                {r.kind}　{r.symbol}　{label} <small>{time(r.ts, true)}</small>
              </summary>
              {operation && d.name && <b>{caption(d.name)}</b>}
              {operation && d.error && <div>{d.error}</div>}
              {operation &&
                !unsent &&
                d.name &&
                (['order', 'cancel'].includes(d.kind ?? d.policy) || d.details?.change) &&
                !d.task &&
                d.status !== '待本人确认' &&
                (d.account === status.account || (!!r.uid && r.uid === status.uid)) && (
                  <button onClick={() => run(() => api('checkOrder', { id: r.id }))}>
                    {d.details?.change ? '回查设置' : '回查委托'}
                  </button>
                )}
              <details>
                <summary>原始详情</summary>
                <pre>{JSON.stringify(d, null, 2)}</pre>
              </details>
            </details>
          )
        })}
        {more}
      </Wait>
    </>
  )
}
function orderPrices(r: Dict) {
  const positive = (n: unknown) => Number.isFinite(Number(n)) && Number(n) > 0
  const trigger = [r.triggerPrice, r.stopPrice].find(positive)
  const price = positive(r.price),
    avg = positive(r.avgPrice)
  return {
    ...(trigger != null ? { 触发价: fmt(trigger, 12) } : {}),
    ...(price ? { [r.qty != null && r.origQty == null ? '成交价' : '委托价']: fmt(r.price, 12) } : {}),
    ...(avg ? { 成交均价: fmt(r.avgPrice, 12) } : {}),
    ...(trigger == null && !price && !avg ? { 价格: '—' } : {}),
  }
}
export function Account(ctx: Context & { inline?: boolean }) {
  const inline = !!ctx.inline
  const { s, m, status, nav, rev, go } = ctx
  const [kind, K] = useState(inline ? (m === 'spot' ? 'balances' : 'positions') : nav.tab || 'base')
  const base = kind === 'base'
  const { data: d, error } = useData(
    kind === 'records' || !status.connected ? '' : base ? 'account_overview' : 'account_orders',
    { market: m, ...(base ? {} : { symbol: s, kind }) },
    base || kind === 'open' ? 14000 : 60000,
    rev,
  )
  const open = useData(
    inline && kind !== 'open' && status.connected ? 'account_orders' : '',
    { market: m, symbol: s, kind: 'open' },
    30000,
    rev,
  )
  const conditions = useData(
    inline && kind !== 'algoOpen' && m === 'um' && status.connected ? 'account_orders' : '',
    { market: m, symbol: s, kind: 'algoOpen' },
    30000,
    rev,
  )
  const held = useData(
    inline && m !== 'spot' && kind !== 'positions' && status.connected ? 'account_orders' : '',
    { market: m, symbol: s, kind: 'positions' },
    30000,
    rev,
  )
  const label = (k: string, text: string, cache: Dict) =>
    text + ((kind === k ? d : cache.data)?.[k] ? ' (' + (kind === k ? d : cache.data)[k].length + ')' : '')
  const rows = base ? [...(d?.positions || []), ...(d?.balances || [])] : d?.[kind] || []
  return (
    <>
      <Options
        value={kind}
        items={
          inline
            ? {
                ...(m === 'spot'
                  ? { balances: '持有资产' }
                  : { positions: label('positions', '持有仓位', held) }),
                open: label('open', '当前委托', open),
                ...(m === 'um' ? { algoOpen: label('algoOpen', '条件单', conditions) } : {}),
                fills: '成交记录',
              }
            : {
                base: '资产持仓',
                open: '委托',
                ...(m === 'um'
                  ? { algoOpen: '条件单', fees: '资金费' }
                  : m === 'cm'
                    ? { fees: '资金费' }
                    : {}),
                history: '订单',
                fills: '成交',
                records: '本地记录',
              }
        }
        onChange={K}
      />
      {kind === 'records' ? (
        <Records {...ctx} />
      ) : !status.connected ? (
        <Login {...ctx} />
      ) : (
        <>
          {!inline && (
            <div className="between">
              <b>Agentic · {status.account?.slice(-8)}</b>
              <small>快照 {time(d?.ts)}</small>
            </div>
          )}
          <Wait ready={d} error={error || problems(d)}>
            {!rows.length && !problems(d) && <p>当前查询未返回明细</p>}
            {rows.map((r: Dict, i: number) => (
              <div
                key={
                  [m, status.account, r.symbol, r.asset, r.positionSide, r.orderId, r.algoId, r.id].join(
                    '/',
                  ) + (!base ? i : '')
                }
                className="card"
              >
                <div className="between">
                  <b>
                    {r.symbol || r.asset} {r.side || ''}
                  </b>
                  <small>{r.status || r.algoStatus || time(r.time, true)}</small>
                </div>
                <KV
                  values={
                    kind === 'fees'
                      ? { 金额: fmt(r.income), 资产: r.asset }
                      : r.asset
                        ? {
                            可用: fmt(r.free ?? r.availableBalance),
                            总量: fmt(r.walletBalance ?? r.balance ?? +r.free + +r.locked),
                          }
                        : r.positionAmt != null
                          ? {
                              持仓: fmt(r.positionAmt),
                              入场价: fmt(r.entryPrice),
                              未实现盈亏: fmt(r.unRealizedProfit ?? r.unrealizedProfit),
                              标记价: fmt(r.markPrice),
                              参考强平价: fmt(r.liquidationPrice),
                              杠杆: r.leverage,
                            }
                          : {
                              数量: fmt(r.origQty ?? r.qty ?? r.quantity),
                              ...orderPrices(r),
                              成交: fmt(r.executedQty ?? r.qty),
                              手续费: fmt(r.commission),
                            }
                  }
                />
                <details>
                  <summary>详情</summary>
                  <pre>{JSON.stringify(r, null, 2)}</pre>
                </details>
                {r.positionAmt != null && <CloseActions ctx={ctx} row={r} />}
                {['open', 'algoOpen'].includes(kind) && (
                  <CancelButton
                    row={r}
                    venue={venueFor(m)}
                    account={status.account}
                    refresh={(result) => {
                      ctx.flash(
                        r.symbol + ' · 撤单 ' + result.status + (result.error ? ' · ' + result.error : ''),
                      )
                      void ctx.run(async () => {})
                    }}
                  />
                )}
              </div>
            ))}
          </Wait>
        </>
      )}
    </>
  )
}
